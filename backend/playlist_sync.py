"""Zero-auth Spotify & YouTube / YouTube Music playlist synchronization service."""

from __future__ import annotations

import json
import re
from typing import Any

import httpx

from . import db, ytmusic_service

_TIMEOUT = httpx.Timeout(12.0, connect=6.0)


def parse_playlist_source(url_or_id: str) -> tuple[str, str, str]:
    """Detect ('spotify' | 'youtube', source_id, canonical_url) from user input."""
    raw = url_or_id.strip()
    sp_match = re.search(r"(?:open\.spotify\.com/playlist/|spotify:playlist:)([A-Za-z0-9]+)", raw)
    if sp_match:
        pid = sp_match.group(1)
        return "spotify", pid, f"https://open.spotify.com/playlist/{pid}"

    if "list=" in raw:
        pid = raw.split("list=", 1)[1].split("&", 1)[0].removeprefix("VL")
        return "youtube", pid, f"https://music.youtube.com/playlist?list={pid}"

    pid = raw.removeprefix("VL")
    return "youtube", pid, f"https://music.youtube.com/playlist?list={pid}"


async def fetch_spotify_playlist(playlist_id: str) -> dict[str, Any]:
    """Extract public Spotify playlist metadata and tracks via Spotify's embed SSR payload."""
    embed_url = f"https://open.spotify.com/embed/playlist/{playlist_id}"
    async with httpx.AsyncClient(timeout=_TIMEOUT, headers={"User-Agent": "Mozilla/5.0"}) as client:
        resp = await client.get(embed_url)
        resp.raise_for_status()

    match = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', resp.text)
    if not match:
        raise ValueError("Could not parse public Spotify playlist payload")

    data = json.loads(match.group(1))
    entity = (
        data.get("props", {})
        .get("pageProps", {})
        .get("state", {})
        .get("data", {})
        .get("entity", {})
    )
    if not entity or not entity.get("trackList"):
        raise ValueError("Spotify playlist is empty or private")

    cover_sources = (entity.get("coverArt") or {}).get("sources") or []
    cover_url = cover_sources[0].get("url", "") if cover_sources else ""

    tracks: list[dict[str, Any]] = []
    for item in entity.get("trackList", []):
        dur_ms = int(item.get("duration") or 0)
        dur_sec = dur_ms // 1000
        m, s = divmod(dur_sec, 60)
        uri = item.get("uri") or ""
        sp_id = uri.split(":")[-1] if uri else item.get("uid", "")
        preview = (item.get("audioPreview") or {}).get("url") or ""
        tracks.append(
            {
                "videoId": "",
                "spotifyId": sp_id,
                "title": item.get("title") or "Untitled",
                "artist": item.get("subtitle") or "Unknown Artist",
                "album": entity.get("name") or "Spotify",
                "duration": f"{m}:{s:02d}" if dur_sec else "",
                "durationSec": dur_sec,
                "thumbnail": cover_url,
                "previewUrl": preview,
                "source": "spotify",
            }
        )

    return {
        "playlistId": playlist_id,
        "title": entity.get("name") or "Spotify Playlist",
        "author": entity.get("subtitle") or "Spotify",
        "thumbnail": cover_url,
        "tracks": tracks,
    }


async def sync_playlist(url_or_id: str) -> dict[str, Any]:
    """Fetch and store a Spotify or YouTube Music playlist in SQLite for live syncing."""
    provider, source_id, canonical_url = parse_playlist_source(url_or_id)
    if provider == "spotify":
        pl = await fetch_spotify_playlist(source_id)
    else:
        pl = await ytmusic_service.get_yt_playlist(source_id, limit=150)

    return db.upsert_synced_playlist(
        provider=provider,
        source_id=source_id,
        source_url=canonical_url,
        title=pl.get("title") or "Synced Playlist",
        author=pl.get("author") or provider.title(),
        cover_url=pl.get("thumbnail") or "",
        tracks=pl.get("tracks") or [],
    )


async def refresh_all_synced_playlists() -> int:
    """Background sync helper: refresh linked Spotify & YouTube playlists."""
    count = 0
    for pl in db.list_synced_playlists():
        try:
            await sync_playlist(pl["sourceUrl"])
            count += 1
        except Exception:
            continue
    return count
