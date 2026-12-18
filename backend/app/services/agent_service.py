import re
import json
import time
import asyncio
import ipaddress
import socket
import subprocess
import tempfile
import os
import glob
import contextvars
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional
from urllib.parse import urljoin, urlparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

from .ollama_service import ollama


TOOL_DESCRIPTIONS = {
    "web_search": "Search the web for current information. Input: search query string.",
    "fetch_url": 'Fetch a public http(s) URL and return readable text. Input: URL string or JSON {"url": "..."}. Private/local addresses are blocked.',
    "get_time": 'Get the current date and time. Input: optional timezone name such as "UTC" or "America/New_York", or JSON {"timezone": "..."}.',
    "get_weather": 'Get current weather for a place. Input: place name or JSON {"location": "London", "units": "celsius|fahrenheit"}.',
    "code_exec": "Execute Python code and return stdout. Input: Python code string.",
    "bash_exec": "Run a bash shell command and return output. Input: bash command string.",
    "read_file": "Read a file's contents. Input: file path (workspace-relative or absolute).",
    "write_file": 'Write to a file. Input: JSON {"path": "...", "content": "..."}',
    "list_files": 'List files in a directory or glob pattern. Input: path or glob (e.g. "src/**/*.py"). Max 50 entries, depth limited to 2 levels.',
    "delegate": 'Delegate a subtask to a sub-agent. Input: JSON {"task": "...", "tools": ["web_search", ...]}. Returns the sub-agent\'s result with nested steps.',
}

SUBAGENT_MODEL = "qwen2.5:7b"
MAX_SUBAGENT_DEPTH = 3

AGENT_SYSTEM_PROMPT = """\
You are an autonomous AI agent. Complete tasks step by step using the tools below.

{tools}

STRICT OUTPUT FORMAT — every reply must be ONLY a JSON object, nothing else:
  To use a tool:  {{"thought": "<why>", "tool": "<name>", "input": "<input>"}}
  When finished:  {{"thought": "<why>", "tool": "done",   "input": "<final answer>"}}

No markdown. No explanation. No text outside the JSON object.
"""

FIX_PROMPT = (
    'Your last response was not valid JSON. '
    'Reply with ONLY a JSON object in this exact format:\n'
    '{"thought": "...", "tool": "<tool_name or done>", "input": "..."}'
)


# ── JSON extraction ────────────────────────────────────────────────────────

def _strip_think(text: str) -> str:
    """Remove <think>…</think> reasoning blocks emitted by reasoning models
    (deepseek-r1, qwen3, …). Their chain-of-thought often contains stray braces
    and example JSON that derail the parser, and it buries the real answer."""
    if not text:
        return ""
    text = re.sub(r'<think>.*?</think>', '', text, flags=re.DOTALL | re.IGNORECASE)
    # If only a closing tag survived (opening tag consumed mid-stream), keep
    # everything after the last one — that's where the real output lives.
    if '</think>' in text:
        text = text.rsplit('</think>', 1)[-1]
    return text.strip()


def _extract_json(text: str) -> Optional[dict]:
    """Try several strategies to pull a JSON object out of model output."""
    text = _strip_think(text).strip()

    # 1. Direct parse
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        pass

    # 2. Strip code fences
    stripped = re.sub(r'```(?:json)?\s*|\s*```', '', text).strip()
    try:
        return json.loads(stripped)
    except json.JSONDecodeError:
        pass

    # 3. Balanced-brace scan — finds the first complete {...} in the text
    start = text.find('{')
    if start != -1:
        depth = 0
        in_string = False
        escape = False
        for i, ch in enumerate(text[start:], start):
            if escape:
                escape = False
                continue
            if ch == '\\' and in_string:
                escape = True
                continue
            if ch == '"':
                in_string = not in_string
                continue
            if in_string:
                continue
            if ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start:i + 1])
                    except json.JSONDecodeError:
                        break

    return None


# ── Tools ──────────────────────────────────────────────────────────────────

async def _web_search(query: str) -> str:
    try:
        from duckduckgo_search import DDGS
        with DDGS() as ddgs:
            results = list(ddgs.text(query, max_results=5))
        if not results:
            return "No results found."
        return "\n\n".join(
            f"**{r['title']}**\n{r['body']}\nSource: {r['href']}" for r in results
        )
    except Exception as e:
        return f"Search error: {e}"


_WEATHER_CODES = {
    0: "Clear sky",
    1: "Mainly clear",
    2: "Partly cloudy",
    3: "Overcast",
    45: "Fog",
    48: "Depositing rime fog",
    51: "Light drizzle",
    53: "Moderate drizzle",
    55: "Dense drizzle",
    56: "Light freezing drizzle",
    57: "Dense freezing drizzle",
    61: "Slight rain",
    63: "Moderate rain",
    65: "Heavy rain",
    66: "Light freezing rain",
    67: "Heavy freezing rain",
    71: "Slight snowfall",
    73: "Moderate snowfall",
    75: "Heavy snowfall",
    77: "Snow grains",
    80: "Slight rain showers",
    81: "Moderate rain showers",
    82: "Violent rain showers",
    85: "Slight snow showers",
    86: "Heavy snow showers",
    95: "Thunderstorm",
    96: "Thunderstorm with slight hail",
    99: "Thunderstorm with heavy hail",
}


def _tool_input(input_str: str) -> Dict[str, Any]:
    text = str(input_str or "").strip()
    if not text:
        return {}
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return {"value": text}
    if isinstance(parsed, dict):
        return parsed
    return {"value": text}


async def _get_time(input_str: str) -> str:
    data = _tool_input(input_str)
    zone_name = str(data.get("timezone") or data.get("tz") or data.get("value") or "UTC")
    try:
        tz = ZoneInfo(zone_name)
    except (ZoneInfoNotFoundError, ValueError) as e:
        return f"Time error: unknown timezone {zone_name!r} ({e})"
    now = datetime.now(tz)
    utc = datetime.now(timezone.utc)
    return json.dumps({
        "timezone": zone_name,
        "local_iso": now.isoformat(),
        "local_time": now.strftime("%Y-%m-%d %H:%M:%S %Z"),
        "weekday": now.strftime("%A"),
        "utc_iso": utc.isoformat(),
        "unix": int(utc.timestamp()),
    }, indent=2)


async def _get_weather(input_str: str) -> str:
    data = _tool_input(input_str)
    location = str(data.get("location") or data.get("city") or data.get("value") or "").strip()
    if not location:
        return "Weather error: provide a location, e.g. 'London' or JSON {\"location\": \"London\"}."
    units = str(data.get("units") or "celsius").lower()
    if units not in ("celsius", "fahrenheit"):
        return "Weather error: units must be 'celsius' or 'fahrenheit'."
    try:
        async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
            geo_resp = await client.get(
                "https://geocoding-api.open-meteo.com/v1/search",
                params={"name": location, "count": 1, "language": "en", "format": "json"},
            )
            geo_resp.raise_for_status()
            places = (geo_resp.json() or {}).get("results") or []
            if not places:
                return f"Weather: no location found for {location!r}."
            place = places[0]
            forecast_resp = await client.get(
                "https://api.open-meteo.com/v1/forecast",
                params={
                    "latitude": place["latitude"],
                    "longitude": place["longitude"],
                    "current": "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m",
                    "temperature_unit": units,
                    "wind_speed_unit": "mph" if units == "fahrenheit" else "kmh",
                    "timezone": "auto",
                },
            )
            forecast_resp.raise_for_status()
            forecast = forecast_resp.json() or {}
        current = forecast.get("current") or {}
        code = current.get("weather_code")
        name = ", ".join(filter(None, [
            place.get("name"), place.get("admin1"), place.get("country"),
        ]))
        return json.dumps({
            "location": name,
            "timezone": forecast.get("timezone"),
            "observed_at": current.get("time"),
            "weather": _WEATHER_CODES.get(code, f"Unknown code {code}"),
            "temperature": current.get("temperature_2m"),
            "temperature_unit": "°F" if units == "fahrenheit" else "°C",
            "feels_like": current.get("apparent_temperature"),
            "humidity_percent": current.get("relative_humidity_2m"),
            "precipitation_mm": current.get("precipitation"),
            "wind_speed": current.get("wind_speed_10m"),
            "wind_speed_unit": "mph" if units == "fahrenheit" else "km/h",
            "is_day": bool(current.get("is_day")),
            "source": "Open-Meteo",
        }, indent=2)
    except Exception as e:
        return f"Weather error: {e}"


async def _validate_public_url(url: str) -> str:
    parsed = urlparse(url)
    host = (parsed.hostname or "").lower()
    if parsed.scheme not in ("http", "https") or not host:
        raise ValueError("only http(s) URLs with a hostname are allowed")
    if parsed.username or parsed.password:
        raise ValueError("URL credentials are not allowed")
    port = parsed.port or (443 if parsed.scheme == "https" else 80)
    if port not in (80, 443):
        raise ValueError("only ports 80 and 443 are allowed")
    if host in ("localhost", "metadata.google.internal") or host.endswith(".localhost"):
        raise ValueError("local addresses are not allowed")
    infos = await asyncio.to_thread(socket.getaddrinfo, host, port, 0, socket.SOCK_STREAM)
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (
            not ip.is_global
            or ip.is_loopback
            or ip.is_private
            or ip.is_link_local
            or ip.is_reserved
            or ip.is_multicast
            or ip.is_unspecified
        ):
            raise ValueError(f"non-public address not allowed: {ip}")
    return url


async def _fetch_url(input_str: str) -> str:
    data = _tool_input(input_str)
    url = str(data.get("url") or data.get("value") or "").strip()
    if not url:
        return "Fetch error: provide a public http(s) URL."
    try:
        async with httpx.AsyncClient(
            timeout=10,
            follow_redirects=False,
            trust_env=False,
            headers={"User-Agent": "HexaLLM"},
        ) as client:
            current = url
            for _ in range(5):
                current = await _validate_public_url(current)
                response = await client.get(current)
                location = response.headers.get("location")
                if response.status_code in (301, 302, 303, 307, 308) and location:
                    current = urljoin(current, location)
                    continue
                response.raise_for_status()
                content_type = response.headers.get("content-type", "")
                chunks = []
                total = 0
                async for chunk in response.aiter_bytes():
                    total += len(chunk)
                    if total > 200_000:
                        chunks.append(b"\n[truncated]")
                        break
                    chunks.append(chunk)
                text = b"".join(chunks).decode(response.encoding or "utf-8", errors="replace")
                if "html" in content_type.lower():
                    from bs4 import BeautifulSoup
                    text = BeautifulSoup(text, "html.parser").get_text(" ", strip=True)
                return f"URL: {current}\nStatus: {response.status_code}\n\n{text[:12000]}"
            return "Fetch error: too many redirects."
    except Exception as e:
        return f"Fetch error: {e}"


async def _code_exec(code: str) -> str:
    try:
        with tempfile.NamedTemporaryFile(mode="w", suffix=".py", delete=False) as f:
            f.write(code)
            tmp = f.name
        proc = subprocess.run(
            ["python3", tmp],
            capture_output=True, text=True, timeout=30,
        )
        os.unlink(tmp)
        out = proc.stdout or ""
        if proc.stderr:
            out += f"\nSTDERR:\n{proc.stderr}"
        return out or "(no output)"
    except subprocess.TimeoutExpired:
        return "Execution timed out (30 s limit)"
    except Exception as e:
        return f"Execution error: {e}"


async def _read_file(path: str) -> str:
    try:
        with open(path.strip()) as f:
            return f.read()[:4000]
    except Exception as e:
        return f"File read error: {e}"


async def _write_file(input_str: str) -> str:
    try:
        data = json.loads(input_str)
        path = data["path"]
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        with open(path, "w") as f:
            f.write(data["content"])
        return f"Written to {path}"
    except Exception as e:
        return f"File write error: {e}"


async def _bash_exec(cmd: str) -> str:
    try:
        proc = subprocess.run(
            ["bash", "-c", cmd],
            capture_output=True, text=True, timeout=30,
        )
        out = proc.stdout or ""
        if proc.stderr:
            out += f"\nSTDERR:\n{proc.stderr}"
        return out or "(no output)"
    except subprocess.TimeoutExpired:
        return "Bash command timed out (30 s limit)"
    except Exception as e:
        return f"Bash execution error: {e}"


async def _list_files(pattern: str) -> str:
    try:
        pattern = pattern.strip() or "."
        if os.path.isfile(pattern):
            return pattern
        if os.path.isdir(pattern):
            pattern = os.path.join(pattern, "**/*")
        matches = sorted(glob.glob(pattern, recursive=True))[:50]
        if not matches:
            return f"No files matching: {pattern}"
        lines = []
        for p in matches:
            if os.path.isdir(p):
                lines.append(f"📁 {p}/")
            else:
                size = os.path.getsize(p)
                lines.append(f"📄 {p}  ({size} bytes)")
        return "\n".join(lines)
    except Exception as e:
        return f"List files error: {e}"


_agent_ctx = contextvars.ContextVar('agent_ctx', default={})

async def _delegate_subagent(input_str: str) -> str:
    try:
        data = json.loads(input_str)
    except json.JSONDecodeError:
        data = {"task": input_str}
    task = data.get("task", input_str)
    tools = data.get("tools", ["web_search", "code_exec", "bash_exec"])
    max_sub_steps = data.get("max_steps", 5)

    ctx = _agent_ctx.get()
    depth = ctx.get("subagent_depth", 0) if ctx else 0
    actor = ctx.get("actor_user_id") if ctx else None
    sandbox = ctx.get("sandbox") if ctx else None
    max_depth = ctx.get("subagent_max_depth", MAX_SUBAGENT_DEPTH) if ctx else MAX_SUBAGENT_DEPTH
    model = ctx.get("subagent_model", SUBAGENT_MODEL) if ctx else SUBAGENT_MODEL

    if depth >= max_depth:
        return f"Sub-agent depth limit ({max_depth}) reached. Cannot delegate further."

    _agent_ctx.set({**ctx, "subagent_depth": depth + 1})
    try:
        result = await run_agent(
            task=task,
            model=model,
            tools=tools,
            max_steps=max_sub_steps,
            actor_user_id=actor,
            sandbox=sandbox,
            persona_prompt="You are a focused sub-agent. Complete the assigned subtask efficiently. Use tools as needed. Output only the final result without extra commentary.",
        )
    finally:
        _agent_ctx.set(ctx)

    rtext = result.get("result") or result.get("error") or "No result"
    steps = result.get("steps", [])
    steps_txt = "\n".join(
        f"  Step {s['step']}: {s.get('tool', '?')} → {(s.get('output') or '')[:300]}"
        for s in steps
    )
    return f"Sub-agent result: {rtext}\n\nSub-agent steps:\n{steps_txt}"


_TOOL_FUNCS = {
    "web_search": _web_search,
    "fetch_url": _fetch_url,
    "get_time": _get_time,
    "get_weather": _get_weather,
    "code_exec": _code_exec,
    "bash_exec": _bash_exec,
    "read_file": _read_file,
    "write_file": _write_file,
    "list_files": _list_files,
    "delegate": _delegate_subagent,
}


# ── Plugin tools ──────────────────────────────────────────────────────────

def _plugin_tool_subset(requested: List[str]) -> Dict[str, str]:
    """Descriptions for enabled plugin tools the caller asked for."""
    try:
        from .plugin_service import registry
        return {k: v for k, v in registry.tool_descriptions().items() if k in requested}
    except Exception:
        return {}


def _make_plugin_caller(tool_name: str, user_id: Optional[int] = None):
    """Adapter so a plugin tool matches the agent's `tool(input) -> str` shape."""
    from .plugin_service import PluginError, registry

    async def _call(input_str: str) -> str:
        raw = (input_str or "").strip()
        if not raw:
            args: Dict[str, Any] = {}
        else:
            try:
                parsed = json.loads(raw)
                args = parsed if isinstance(parsed, dict) else {"input": parsed}
            except (TypeError, ValueError):
                # A bare string, not JSON: bind it to the schema's argument.
                args = registry.coerce_string_args(tool_name, raw)
        try:
            return await registry.call(tool_name, args, user_id=user_id)
        except PluginRateLimited as e:
            # Surface the retry hint; the model can back off or give up.
            return f"Plugin rate limited ({e.scope}). Try again in {e.retry_after}s."
        except PluginError as e:
            return f"Plugin error: {e}"

    return _call


# ── Agent loop ─────────────────────────────────────────────────────────────

async def _llm_call(model: str, messages: list, system: str, usage: Optional[Dict] = None, images: Optional[List[str]] = None) -> str:
    """Collect a full response from the streaming LLM. If `usage` is passed it is
    populated with prompt_tokens/completion_tokens for the call (LLMOps telemetry)."""
    text = ""
    async for chunk in ollama.chat_stream(model, messages, system_prompt=system, temperature=0.1, usage=usage, images=images):
        text += chunk
    return text


# Substrings that mark a tool output as a failure, so the flow debugger can show
# the node as ❌ Error rather than a green success.
_ERROR_MARKERS = ("error:", "timed out", "traceback", "unknown tool", "no results found")


def _tool_failed(output: str) -> bool:
    low = (output or "").lower()
    return any(m in low for m in _ERROR_MARKERS)


async def run_agent(
    task: str,
    model: str,
    tools: List[str],
    max_steps: int = 10,
    on_step=None,
    persona_prompt: Optional[str] = None,
    mcp_clients: Optional[List] = None,   # list of (server_name, MCPClient) tuples
    sandbox=None,                          # Optional[Sandbox] from sandbox_service
    dynamic_tools: Optional[Dict[str, Dict[str, Any]]] = None,  # name -> {"description", "func"}
    subagent_model: Optional[str] = None,  # model used by sub-agents (default: SUBAGENT_MODEL)
    subagent_max_depth: Optional[int] = None,  # max delegation depth (default: MAX_SUBAGENT_DEPTH)
    images: Optional[List[str]] = None,    # base64 images for the initial task message
    actor_user_id: Optional[int] = None,   # attributed on plugin tool calls (audit + quota)
) -> Dict[str, Any]:
    """Run an agent to completion. Wraps _run_agent_inner so the sub-agent
    delegation context (_agent_ctx) is always restored after the run, even on
    exception — otherwise a stale context leaks into the next run in the same
    task (stale depth → sub-agents spuriously refused)."""
    had_ctx = bool(_agent_ctx.get())
    owned_sandbox = sandbox is None
    if owned_sandbox:
        from .sandbox_service import Sandbox as _Sandbox
        sandbox = _Sandbox()
    try:
        return await _run_agent_inner(
            task, model, tools, max_steps, on_step, persona_prompt,
            mcp_clients, sandbox, dynamic_tools, subagent_model, subagent_max_depth,
            images, actor_user_id,
        )
    finally:
        if owned_sandbox:
            try:
                sandbox.cleanup()
            except Exception:
                pass
        if not had_ctx:
            _agent_ctx.set({})


async def _run_agent_inner(
    task: str,
    model: str,
    tools: List[str],
    max_steps: int = 10,
    on_step=None,
    persona_prompt: Optional[str] = None,
    mcp_clients: Optional[List] = None,   # list of (server_name, MCPClient) tuples
    sandbox=None,                          # Optional[Sandbox] from sandbox_service
    dynamic_tools: Optional[Dict[str, Dict[str, Any]]] = None,  # name -> {"description", "func"}
    subagent_model: Optional[str] = None,  # model used by sub-agents (default: SUBAGENT_MODEL)
    subagent_max_depth: Optional[int] = None,  # max delegation depth (default: MAX_SUBAGENT_DEPTH)
    images: Optional[List[str]] = None,    # base64 images for the initial task message
    actor_user_id: Optional[int] = None,   # attributed on plugin tool calls (audit + quota)
) -> Dict[str, Any]:
    # Initialize per-run agent context for sub-agent delegation tracking.
    # Only set when no context is active (a sub-agent call inherits the depth
    # its delegator set). Restoring happens in run_agent's finally.
    if not _agent_ctx.get():
        _agent_ctx.set({
            "subagent_model": subagent_model or SUBAGENT_MODEL,
            "subagent_max_depth": subagent_max_depth or MAX_SUBAGENT_DEPTH,
            "subagent_depth": 0,
            # Carried so a delegated sub-agent's plugin calls stay attributed
            # to the user who started the run, not left anonymous.
            "actor_user_id": actor_user_id,
            # Carried so delegated sub-agents reuse the parent's sandbox
            # instead of falling back to unsandboxed host tools.
            "sandbox": sandbox,
        })

    available = {k: TOOL_DESCRIPTIONS[k] for k in tools if k in TOOL_DESCRIPTIONS}
    if "delegate" not in available:
        available["delegate"] = TOOL_DESCRIPTIONS["delegate"]

    # Build sandbox-aware tool dispatch table
    tool_funcs = dict(_TOOL_FUNCS)
    if sandbox is not None:
        tool_funcs["code_exec"] = sandbox.execute_code
        tool_funcs["bash_exec"] = sandbox.execute_bash
        tool_funcs["write_file"] = sandbox.write_file
        tool_funcs["read_file"] = sandbox.read_file
        tool_funcs["list_files"] = sandbox.list_files

    # Inject human-approved, AI-generated tools (run sandboxed via their func)
    if dynamic_tools:
        for name, spec in dynamic_tools.items():
            available[name] = spec.get("description", name)
            tool_funcs[name] = spec["func"]

    # Inject tools contributed by enabled plugins. Only names the caller asked
    # for are exposed, so a plugin can't widen its own reach inside a run.
    plugin_tools = _plugin_tool_subset(tools)
    for name, desc in plugin_tools.items():
        if name not in available:
            available[name] = desc
            tool_funcs[name] = _make_plugin_caller(name, user_id=actor_user_id)

    # Inject MCP tools
    mcp_tool_map: Dict[str, Any] = {}  # "mcp__<server>__<tool>" -> callable
    if mcp_clients:
        for server_name, client in mcp_clients:
            if client.tools_cache:
                for t in client.tools_cache:
                    tname = t.get("name", "")
                    key = f"mcp__{server_name}__{tname}"
                    desc = t.get("description", tname)
                    available[key] = f"[MCP:{server_name}] {desc}"
                    async def _make_mcp_caller(c=client, n=tname):
                        async def _call(input_str):
                            import json as _json
                            try:
                                args = _json.loads(input_str)
                            except Exception:
                                args = {"input": input_str}
                            return await c.call_tool(n, args)
                        return _call
                    mcp_tool_map[key] = await _make_mcp_caller()

    tool_list = "\n".join(f"- {k}: {v}" for k, v in available.items())
    system = AGENT_SYSTEM_PROMPT.format(tools=tool_list)
    if persona_prompt:
        system = f"{persona_prompt}\n\n{system}"

    messages: List[Dict[str, str]] = [
        {"role": "user", "content": f"Complete this task: {task}"}
    ]
    steps: List[Dict] = []
    total_usage = {"prompt_tokens": 0, "completion_tokens": 0}

    def _track(call_usage: Dict, step_usage: Dict):
        for k in ("prompt_tokens", "completion_tokens"):
            v = int(call_usage.get(k, 0) or 0)
            step_usage[k] += v
            total_usage[k] += v

    for step_num in range(1, max_steps + 1):
        # ── Get LLM response, retry up to 3× on bad JSON ──────────────────
        parsed: Optional[dict] = None
        last_response = ""
        step_usage = {"prompt_tokens": 0, "completion_tokens": 0}
        t_start = time.monotonic()

        for attempt in range(3):
            call_usage: Dict = {}
            try:
                last_response = await asyncio.wait_for(
                    _llm_call(model, messages, system, call_usage,
                              images=images if (step_num == 1 and attempt == 0) else None),
                    timeout=120,
                )
            except asyncio.TimeoutError:
                last_response = ""
            _track(call_usage, step_usage)

            parsed = _extract_json(last_response)
            if parsed:
                break

            # Ask the model to fix its output (don't add to permanent history)
            fix_messages = messages + [
                {"role": "assistant", "content": last_response or "(no response)"},
                {"role": "user", "content": FIX_PROMPT},
            ]
            call_usage = {}
            try:
                last_response = await asyncio.wait_for(
                    _llm_call(model, fix_messages, system, call_usage),
                    timeout=60,
                )
            except asyncio.TimeoutError:
                last_response = ""
            _track(call_usage, step_usage)
            parsed = _extract_json(last_response)
            if parsed:
                break

        def _telemetry():
            return {
                "tokens": {
                    "prompt": step_usage["prompt_tokens"],
                    "completion": step_usage["completion_tokens"],
                    "total": step_usage["prompt_tokens"] + step_usage["completion_tokens"],
                },
                "duration_ms": int((time.monotonic() - t_start) * 1000),
            }

        if not parsed:
            # The model answered in prose instead of the JSON protocol — common
            # with chat-tuned and reasoning models. Rather than failing with no
            # output, accept the prose as the final answer (same pragmatic
            # "direct-prose acceptance" the CLI agent uses).
            cleaned = _strip_think(last_response).strip()
            if len(cleaned) >= 2:
                step = {
                    "step": step_num,
                    "thought": "",
                    "tool": "done",
                    "input": cleaned,
                    "output": cleaned,
                    "status": "completed",
                    **_telemetry(),
                }
                steps.append(step)
                if on_step:
                    await on_step(step)
                return {"steps": steps, "result": cleaned, "error": None, "usage": total_usage}

            # Truly empty (e.g. repeated timeouts) — record it and stop
            step = {
                "step": step_num,
                "thought": f"Model did not return usable output after retries. Raw: {last_response[:300]}",
                "tool": None,
                "input": None,
                "output": None,
                "status": "error",
                **_telemetry(),
            }
            steps.append(step)
            if on_step:
                await on_step(step)
            break

        # Add the valid assistant response to history
        messages.append({"role": "assistant", "content": last_response})

        tool_name: str = parsed.get("tool", "")
        tool_input: str = str(parsed.get("input", ""))
        thought: str = parsed.get("thought", "")

        step: Dict[str, Any] = {
            "step": step_num,
            "thought": thought,
            "tool": tool_name,
            "input": tool_input,
            "output": None,
            "status": "success",
            **_telemetry(),
        }

        # ── Done ───────────────────────────────────────────────────────────
        if tool_name == "done":
            step["output"] = tool_input
            step["status"] = "completed"
            steps.append(step)
            if on_step:
                await on_step(step)
            return {"steps": steps, "result": tool_input, "error": None, "usage": total_usage}

        # ── Execute tool ───────────────────────────────────────────────────
        if tool_name in tool_funcs and tool_name in available:
            try:
                output = await asyncio.wait_for(
                    tool_funcs[tool_name](tool_input),
                    timeout=60,
                )
            except asyncio.TimeoutError:
                output = f"Tool '{tool_name}' timed out after 60 s"
            except Exception as e:
                output = f"Tool '{tool_name}' error: {e}"
        elif tool_name in mcp_tool_map:
            try:
                output = await asyncio.wait_for(
                    mcp_tool_map[tool_name](tool_input),
                    timeout=60,
                )
            except asyncio.TimeoutError:
                output = f"MCP tool '{tool_name}' timed out after 60 s"
            except Exception as e:
                output = f"MCP tool error: {e}"
        else:
            known = ", ".join(available.keys()) or "none"
            output = f"Unknown tool '{tool_name}'. Available: {known}"

        step["output"] = output
        step["status"] = "error" if _tool_failed(output) else "success"
        steps.append(step)
        if on_step:
            await on_step(step)

        messages.append({"role": "user", "content": f"Tool result:\n{output}"})

    # Ran out of steps without an explicit "done". Don't return nothing —
    # ask the model for a best-effort answer from what it gathered so the
    # user always sees output.
    if steps:
        wrap_usage: Dict = {}
        try:
            summary = await asyncio.wait_for(
                _llm_call(
                    model,
                    messages + [{
                        "role": "user",
                        "content": (
                            "You have run out of steps. Using everything gathered above, "
                            "write the best final answer you can for the original task. "
                            "Answer in plain prose — no JSON, no tool calls."
                        ),
                    }],
                    persona_prompt or "You are a helpful assistant.",
                    wrap_usage,
                ),
                timeout=120,
            )
            summary = _strip_think(summary).strip()
        except asyncio.TimeoutError:
            summary = ""
        for k in ("prompt_tokens", "completion_tokens"):
            total_usage[k] += int(wrap_usage.get(k, 0) or 0)
        if summary:
            return {
                "steps": steps,
                "result": summary,
                "error": "Reached the step limit — answer synthesized from partial progress.",
                "usage": total_usage,
            }

    return {
        "steps": steps,
        "result": None,
        "error": "Reached max steps without completing the task.",
        "usage": total_usage,
    }
