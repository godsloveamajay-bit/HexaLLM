"""Server-side video generation via json2video.

Renders a short narrated/text video from a prompt using the json2video
synchronous API. Requires JSON2VIDEO_API_KEY.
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
    api_key = settings.JSON2VIDEO_API_KEY
    if not api_key:
        raise HTTPException(status_code=503, detail="json2video API key not configured (set JSON2VIDEO_API_KEY)")

    headers = {"x-api-key": api_key, "Content-Type": "application/json"}
    movie = _build_movie(req.prompt, req.seconds, req.size)

    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post("https://api.json2video.com/v2/movies", headers=headers, json=movie)
        if resp.status_code not in (200, 201):
            raise HTTPException(status_code=502, detail=f"json2video: {resp.text[:300]}")
        data = resp.json()
        project = data.get("project")
        if not project:
            raise HTTPException(status_code=502, detail="json2video did not return a project id")

        # Poll for completion.
        url = None
        for _ in range(90):  # ~3 minutes max
            await asyncio.sleep(2)
            status_resp = await client.get(
                "https://api.json2video.com/v2/movies",
                headers={"x-api-key": api_key},
                params={"project": project},
            )
            if status_resp.status_code != 200:
                continue
            payload = status_resp.json() or {}
            movie_info = payload.get("movie") or {}
            status = (movie_info.get("status") or "").lower()
            if status == "done":
                url = movie_info.get("url")
                break
            if status in ("error", "failed"):
                msg = movie_info.get("message") or "render failed"
                raise HTTPException(status_code=502, detail=f"json2video: {msg}")

    if not url:
        raise HTTPException(status_code=504, detail="json2video render timed out")

    return {"url": url, "provider": "json2video", "model": "json2video", "project": project}

