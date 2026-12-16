"""Server-side video generation via json2video.

Renders a short text video from a prompt using the json2video API.
Requires JSON2VIDEO_API_KEY.
"""
from __future__ import annotations

import asyncio

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from ..core.config import settings
from ..core.security import get_current_user
from ..models.user import User

router = APIRouter(prefix="/video", tags=["video"])

# Map the UI's preset sizes to json2video resolutions.
_RESOLUTION = {
    "1280x720": "hd",
    "1920x1080": "full-hd",
    "720x1280": "instagram-story",
    "1080x1080": "squared",
    "1080x1920": "instagram-story",
}

JSON2VIDEO_MODELS = {
    "json2video": "json2video (prompt → video)",
}


class VideoRequest(BaseModel):
    prompt: str
    model: str = "json2video"
    seconds: int = 8
    size: str = "1280x720"


def _build_movie(prompt: str, seconds: int, size: str) -> dict:
    resolution = _RESOLUTION.get(size, "full-hd")
    duration = max(2, min(int(seconds), 30))
    # A single scene: the prompt rendered as on-screen text. No media assets, so
    # it works with no stock/library dependency. Longer prompts are split into
    # lines for readability.
    words = prompt.strip().split()
    lines, line = [], ""
    for w in words:
        candidate = (line + " " + w).strip()
        if len(candidate) > 42 and line:
            lines.append(line)
            line = w
        else:
            line = candidate
    if line:
        lines.append(line)
    text = "\n".join(lines[:8]) or prompt.strip()[:200]
    return {
        "resolution": resolution,
        "scenes": [
            {
                "duration": duration,
                "background-color": "#0b0f19",
                "elements": [
                    {
                        "type": "text",
                        "text": text,
                        "duration": duration,
                    }
                ],
            }
        ],
    }


@router.get("/models")
async def list_video_models(current_user: User = Depends(get_current_user)):
    available = bool(settings.JSON2VIDEO_API_KEY)
    return {
        "json2video": [
            {"id": k, "name": v, "available": available}
            for k, v in JSON2VIDEO_MODELS.items()
        ],
        "provider": "json2video",
    }


@router.post("/generate")
async def generate_video(
    req: VideoRequest,
    current_user: User = Depends(get_current_user),
):
    if not (req.prompt or "").strip():
        raise HTTPException(status_code=400, detail="Prompt is required")
    if req.model not in JSON2VIDEO_MODELS:
        raise HTTPException(status_code=400, detail="Unsupported video model")
    api_key = settings.JSON2VIDEO_API_KEY
    if not api_key:
        raise HTTPException(status_code=503, detail="json2video API key not configured (set JSON2VIDEO_API_KEY)")

    headers = {"x-api-key": api_key, "Content-Type": "application/json"}
    movie = _build_movie(req.prompt, req.seconds, req.size)

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post("https://api.json2video.com/v2/movies", headers=headers, json=movie)
            if resp.status_code not in (200, 201):
                detail = resp.text[:300] or resp.reason_phrase
                if resp.status_code in (401, 403):
                    raise HTTPException(status_code=502, detail="json2video authentication failed (check JSON2VIDEO_API_KEY)")
                raise HTTPException(status_code=502, detail=f"json2video: {detail}")

            data = resp.json() if resp.content else {}
            if data.get("success") is False:
                raise HTTPException(status_code=502, detail=f"json2video: {data.get('message') or 'request rejected'}")
            project = data.get("project")
            if not project:
                raise HTTPException(status_code=502, detail="json2video did not return a project id")

            # Poll for completion. Keep total wait under typical proxy limits.
            deadline = asyncio.get_running_loop().time() + 150
            last_status = "pending"
            while asyncio.get_running_loop().time() < deadline:
                await asyncio.sleep(2)
                status_resp = await client.get(
                    "https://api.json2video.com/v2/movies",
                    headers={"x-api-key": api_key},
                    params={"project": project},
                )
                if status_resp.status_code in (401, 403):
                    raise HTTPException(status_code=502, detail="json2video authentication failed (check JSON2VIDEO_API_KEY)")
                if status_resp.status_code == 404:
                    raise HTTPException(status_code=502, detail="json2video project not found")
                if status_resp.status_code >= 400:
                    # transient upstream issue; keep polling until deadline
                    last_status = f"http {status_resp.status_code}"
                    continue

                payload = status_resp.json() if status_resp.content else {}
                movie_info = payload.get("movie") or {}
                status = (movie_info.get("status") or "").lower() or last_status
                last_status = status
                if status == "done":
                    url = movie_info.get("url")
                    if not url:
                        raise HTTPException(status_code=502, detail="json2video render finished but returned no video URL")
                    return {"url": url, "provider": "json2video", "model": req.model, "project": project}
                if status in ("error", "failed", "timeout"):
                    msg = movie_info.get("message") or f"render {status}"
                    raise HTTPException(status_code=502, detail=f"json2video: {msg}")

    except HTTPException:
        raise
    except httpx.TimeoutException:
        raise HTTPException(status_code=504, detail="json2video request timed out")
    except httpx.HTTPError as e:
        raise HTTPException(status_code=502, detail=f"json2video request failed: {e.__class__.__name__}")
    except ValueError:
        raise HTTPException(status_code=502, detail="json2video returned an invalid response")

    raise HTTPException(status_code=504, detail=f"json2video render timed out (last status: {last_status})")

