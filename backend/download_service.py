"""Offline audio & artwork download manager for SimpPod."""

from __future__ import annotations

import asyncio
import mimetypes
import re
from pathlib import Path
from typing import Any

import httpx
import yt_dlp

from .ytmusic_service import DEFAULT_PLAYER_CLIENTS, _JS_RUNTIMES, get_ytdlp_cookiefile

from . import db, security

_MIME_MAP = {
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".webm": "audio/webm",
    ".opus": "audio/ogg",
    ".ogg": "audio/ogg",
    ".mp3": "audio/mpeg",
}


def get_downloads_dir() -> Path:
    """Root downloads folder alongside active SQLite DB folder."""
    d = db.DB_PATH.parent / "downloads"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_tracks_dir() -> Path:
    """Dedicated folder strictly for offline audio tracks."""
    d = get_downloads_dir() / "tracks"
    d.mkdir(parents=True, exist_ok=True)
    return d


def get_thumbnails_dir() -> Path:
    """Dedicated folder strictly for offline song thumbnails / album art."""
    d = get_downloads_dir() / "thumbnails"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _safe_id(video_id: str) -> str:
    return re.sub(r"[^A-Za-z0-9_-]", "_", video_id.strip())[:48]


def _download_audio_sync(video_id: str) -> tuple[Path, str, int]:
    if not security.is_valid_video_id(video_id):
        raise ValueError("Invalid track videoId")
    tracks_dir = get_tracks_dir()
    legacy_dir = get_downloads_dir()
    safe = _safe_id(video_id)
    for folder in (tracks_dir, legacy_dir):
        for existing in folder.glob(f"{safe}.*"):
            if existing.suffix.lower() in _MIME_MAP and existing.stat().st_size > 0:
                return existing, _MIME_MAP[existing.suffix.lower()], existing.stat().st_size

    outtmpl = str(tracks_dir / f"{safe}.%(ext)s")
    cookiefile = get_ytdlp_cookiefile()
    url = f"https://www.youtube.com/watch?v={video_id}"
    last_exc: Exception | None = None
    info: dict[str, Any] | None = None

    for player_client in DEFAULT_PLAYER_CLIENTS:
        opts: dict[str, Any] = {
            "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
            "outtmpl": outtmpl,
            "quiet": True,
            "no_warnings": True,
            "noplaylist": True,
            "nocheckcertificate": True,
        }
        if _JS_RUNTIMES:
            opts["js_runtimes"] = _JS_RUNTIMES
        if cookiefile:
            opts["cookiefile"] = cookiefile
        if player_client:
            opts["extractor_args"] = {"youtube": {"player_client": [player_client]}}
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=True)
            matches = [p for p in tracks_dir.glob(f"{safe}.*") if p.suffix.lower() in _MIME_MAP and p.stat().st_size > 0]
            if matches:
                break
        except Exception as exc:
            last_exc = exc
            msg = str(exc).lower()
            if not cookiefile and ("not a bot" in msg or "sign in to confirm" in msg):
                raise

    ext = (info or {}).get("ext") or "m4a"
    target = tracks_dir / f"{safe}.{ext}"
    if not target.exists() or target.stat().st_size == 0:
        matches = [p for p in tracks_dir.glob(f"{safe}.*") if p.suffix.lower() in _MIME_MAP and p.stat().st_size > 0]
        if not matches:
            if last_exc:
                raise last_exc
            raise FileNotFoundError(f"Downloaded file missing for {video_id}")
        target = matches[0]
    mime = _MIME_MAP.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "audio/mp4"
    return target, mime, target.stat().st_size


async def _cache_cover(video_id: str, thumb_url: str) -> str:
    thumbs_dir = get_thumbnails_dir()
    legacy_dir = get_downloads_dir()
    safe = _safe_id(video_id)
    cover_path = thumbs_dir / f"{safe}.jpg"
    if cover_path.exists() and cover_path.stat().st_size > 0:
        return str(cover_path)
    legacy_cover = legacy_dir / f"{safe}.jpg"
    if legacy_cover.exists() and legacy_cover.stat().st_size > 0:
        return str(legacy_cover)

    candidates = []
    if thumb_url and thumb_url.startswith("http"):
        try:
            candidates.append(security.validate_public_https_url(thumb_url, allow_http=False))
        except Exception:
            pass
    if security.is_valid_video_id(video_id):
        candidates.append(f"https://i.ytimg.com/vi/{video_id}/sddefault.jpg")
        candidates.append(f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg")

    for cand in candidates:
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(10.0, connect=5.0), follow_redirects=True) as client:
                resp = await client.get(cand)
                if resp.status_code == 200 and len(resp.content) > 200:
                    cover_path.write_bytes(resp.content)
                    return str(cover_path)
        except Exception:
            continue
    return ""


async def download_track_offline(track: dict[str, Any]) -> dict[str, Any]:
    """Download track audio and cover art for offline playback."""
    video_id = str(track.get("videoId") or "").strip()
    if not video_id:
        raise ValueError("Track has no videoId for offline download")

    file_path, mime_type, file_size = await asyncio.to_thread(_download_audio_sync, video_id)
    cover_path = await _cache_cover(video_id, str(track.get("thumbnail") or ""))

    return db.upsert_offline_track(
        video_id=video_id,
        title=str(track.get("title") or "Unknown Track"),
        artist=str(track.get("artist") or "Unknown Artist"),
        album=str(track.get("album") or ""),
        duration=str(track.get("duration") or "0:00"),
        duration_sec=int(track.get("durationSec") or 0),
        thumbnail=str(track.get("thumbnail") or ""),
        file_path=str(file_path),
        cover_path=cover_path,
        file_size=int(file_size),
        mime_type=mime_type,
    )


def resolve_local_audio_file(video_id: str) -> tuple[Path, str] | None:
    """Return local audio file path + mime type if this track is saved offline."""
    rec = db.get_offline_track(video_id)
    if rec:
        p = Path(rec["filePath"])
        for cand in (p, get_tracks_dir() / p.name):
            if cand.exists() and cand.is_file() and cand.stat().st_size > 0:
                return cand, rec["mimeType"]
    return None


def resolve_local_cover_file(video_id: str) -> Path | None:
    """Return local cached artwork file path if present."""
    rec = db.get_offline_track(video_id)
    if rec:
        raw_cover = rec.get("coverPath") or ""
        cands = []
        if raw_cover:
            p = Path(raw_cover)
            cands.extend([p, get_thumbnails_dir() / p.name])
        safe = _safe_id(video_id)
        cands.append(get_thumbnails_dir() / f"{safe}.jpg")
        for cand in cands:
            if cand.exists() and cand.is_file() and cand.stat().st_size > 0:
                return cand
    return None


def remove_offline_track(video_id: str) -> bool:
    """Delete downloaded audio & cover files and remove the SQLite record."""
    rec = db.get_offline_track(video_id)
    if rec:
        for key in ("filePath", "coverPath"):
            raw = rec.get(key)
            if raw:
                try:
                    Path(raw).unlink(missing_ok=True)
                except Exception:
                    pass
    return db.delete_offline_track(video_id)
