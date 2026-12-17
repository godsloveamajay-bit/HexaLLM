"""Server-side video generation via json2video.

Renders a short narrated picture video from a prompt using the json2video
reels API. Requires JSON2VIDEO_API_KEY.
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

# Map the UI's preset sizes to json2video reel formats.
_REEL_FORMAT = {
    "1280x720": "horizontal",
    "1920x1080": "horizontal",
    "720x1280": "vertical",
    "1080x1080": "square",
    "1080x1920": "vertical",
}

JSON2VIDEO_MODELS = {
    "json2video": "json2video (prompt → narrated video)",
}


class VideoRequest(BaseModel):
    prompt: str
    model: str = "json2video"
    seconds: int = 30
    size: str = "1280x720"


def _build_reel(prompt: str, seconds: int, size: str) -> dict:
    # A photo reel is written from the idea, then gets pictures, voice, music,
    # subtitles and a render. It produces an actual video instead of showing
    # the prompt as text on a plain background.
    duration = max(15, min(int(seconds), 90))
    return {
        "type": "photo",
        "idea": prompt.strip()[:4000],
        "language": "en",
        "format": _REEL_FORMAT.get(size, "horizontal"),
        "length": duration,
        "pictures": "auto",
        "style": "auto",
        "music": "auto",
        "subtitles": "none",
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
    reel = _build_reel(req.prompt, req.seconds, req.size)

    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post("https://api.json2video.com/v2/reels", headers=headers, json=reel)
            if resp.status_code not in (200, 201, 202):
                detail = resp.text[:300] or resp.reason_phrase
                if resp.status_code in (401, 403):
                    raise HTTPException(status_code=502, detail="json2video authentication failed (check JSON2VIDEO_API_KEY)")
                if resp.status_code == 402:
                    raise HTTPException(status_code=502, detail="json2video does not have enough credits (a photo reel costs 100)")
                if resp.status_code == 422:
                    raise HTTPException(status_code=502, detail=f"json2video rejected the video length: {detail}")
                raise HTTPException(status_code=502, detail=f"json2video: {detail}")

            data = resp.json() if resp.content else {}
            if data.get("success") is False:
                raise HTTPException(status_code=502, detail=f"json2video: {data.get('message') or 'request rejected'}")
            reel_info = data.get("reel") or {}
            reel_id = reel_info.get("id") or data.get("id")
            if not reel_id:
                raise HTTPException(status_code=502, detail="json2video did not return a reel id")

            # Photo reels usually finish in about 90 seconds. Stay below the
            # nginx proxy read timeout while allowing for slower renders.
            deadline = asyncio.get_running_loop().time() + 270
            last_status = "pending"
            while asyncio.get_running_loop().time() < deadline:
                await asyncio.sleep(3)
                status_resp = await client.get(
                    f"https://api.json2video.com/v2/reels/{reel_id}",
                    headers={"x-api-key": api_key},
                )
                if status_resp.status_code in (401, 403):
                    raise HTTPException(status_code=502, detail="json2video authentication failed (check JSON2VIDEO_API_KEY)")
                if status_resp.status_code == 404:
                    raise HTTPException(status_code=502, detail="json2video reel not found")
                if status_resp.status_code >= 400:
                    # transient upstream issue; keep polling until deadline
                    last_status = f"http {status_resp.status_code}"
                    continue

                payload = status_resp.json() if status_resp.content else {}
                info = payload.get("reel") or {}
                status = (info.get("status") or "").lower() or last_status
                last_status = status
                if status == "done":
                    video = info.get("video") or {}
                    url = video.get("url") or video.get("download_url")
                    if not url:
                        raise HTTPException(status_code=502, detail="json2video render finished but returned no video URL")
                    return {
                        "url": url,
                        "provider": "json2video",
                        "model": req.model,
                        "project": info.get("project") or reel_id,
                        "reel": reel_id,
                    }
                if status in ("error", "failed", "timeout"):
                    error = info.get("error") or {}
                    msg = error.get("message") or info.get("message") or f"render {status}"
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

