import asyncio
import json

from app.services import agent_service


def _register(client, email="a@example.com", username="auser", password="Pass123!"):
    r = client.post("/api/v1/auth/register", json={
        "email": email, "username": username, "password": password,
    })
    assert r.status_code in (200, 201), r.text
    return r.json()["access_token"]


def _auth(token):
    return {"Authorization": f"Bearer {token}"}


def test_agent_code_exec(client, monkeypatch):
    async def fake_llm(model, messages, system, usage=None, images=None):
        if any("Tool result" in str(m.get("content", "")) for m in messages):
            return json.dumps({"thought": "done", "tool": "done", "input": "The answer is 4"})
        return json.dumps({"thought": "run it", "tool": "code_exec", "input": "print(2+2)"})

    monkeypatch.setattr(agent_service, "_llm_call", fake_llm)
    token = _register(client)
    r = client.post("/api/v1/agents/run", headers=_auth(token), json={
        "task": "Use code_exec to print 2+2",
        "tools": ["code_exec"],
        "max_steps": 3,
        "model": "gemma3:27b",
    })
    assert r.status_code == 201, r.text
    data = r.json()
    assert data["status"] == "completed"
    assert "4" in (data.get("result") or "")


def test_realtime_tools_registered():
    for name in ("fetch_url", "get_time", "get_weather"):
        assert name in agent_service.TOOL_DESCRIPTIONS
        assert name in agent_service._TOOL_FUNCS


def test_get_time_returns_current_utc():
    out = asyncio.run(agent_service._get_time("UTC"))
    data = json.loads(out)
    assert data["timezone"] == "UTC"
    assert "T" in data["utc_iso"]
    assert data["unix"] > 0


def test_fetch_url_blocks_private_addresses():
    out = asyncio.run(agent_service._fetch_url("http://127.0.0.1/"))
    assert out.startswith("Fetch error")
    assert "non-public address" in out
