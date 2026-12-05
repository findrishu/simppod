"""SimpMusic YouTube Music library & audio stream extraction service."""

from __future__ import annotations

import asyncio
import base64
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

from ytmusicapi import YTMusic
import yt_dlp

from . import db

try:
    import deno

    _bundled_deno = Path(getattr(sys, "_MEIPASS", "")) / ("deno.exe" if sys.platform == "win32" else "deno")
    _deno_path = str(_bundled_deno) if _bundled_deno.is_file() else deno.find_deno_bin()
    _JS_RUNTIMES: dict[str, Any] | None = {"deno": {"path": _deno_path}}
except (ImportError, OSError):
    _JS_RUNTIMES = None


def get_ytdlp_cookiefile() -> str | None:
    """Optionally write cookies from YTDLP_COOKIES_TXT / YTDLP_COOKIES_B64 env vars."""
    raw = os.environ.get("YTDLP_COOKIES_TXT", "").strip()
    if not raw:
        b64 = os.environ.get("YTDLP_COOKIES_B64", "").strip()
        if b64:
            try:
                raw = base64.b64decode(b64).decode("utf-8", errors="ignore").strip()
            except Exception:
                raw = ""
    if not raw:
        return None
    cookie_path = db.get_data_dir() / "ytdlp_cookies.txt"
    cookie_path.parent.mkdir(parents=True, exist_ok=True)
    if not cookie_path.exists() or cookie_path.read_text(encoding="utf-8", errors="ignore") != raw:
        cookie_path.write_text(raw, encoding="utf-8")
    return str(cookie_path)

_ytm = YTMusic()

# Cache extracted audio stream URLs briefly (YouTube URLs stay valid for hours, keep 45m)
_STREAM_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_STREAM_TTL_SEC = 45 * 60


def _upgrade_thumb_url(url: str) -> str:
    """Upgrade low-res Google/YouTube/Apple/Saavn cover URLs to crisp 600px HD."""
    if not url:
        return ""
    if "googleusercontent.com" in url:
        if re.search(r"=(?:w\d+-h\d+|s\d+)", url):
            return re.sub(r"=(?:w\d+-h\d+|s\d+)[^?]*", "=w600-h600-l95-rj", url)
        return url + ("&" if "?" in url else "") + "=w600-h600-l95-rj" if "=" not in url.split("/")[-1] else url
    if "i.ytimg.com" in url:
        return url.replace("/default.jpg", "/hq720.jpg").replace("/mqdefault.jpg", "/hq720.jpg").replace("/hqdefault.jpg", "/sddefault.jpg")
    return url


def _pick_thumbnail(thumbs: list[dict[str, Any]] | None) -> str:
    if not thumbs:
        return ""
    best = max(thumbs, key=lambda t: (t.get("width", 0) or 0) * (t.get("height", 0) or 0))
    return _upgrade_thumb_url(best.get("url", ""))


def _parse_duration(dur_str: str | int | None) -> int:
    if isinstance(dur_str, int):
        return dur_str
    if not dur_str or not isinstance(dur_str, str):
        return 0
    parts = [p for p in dur_str.strip().split(":") if p.isdigit()]
    if len(parts) == 2:
        return int(parts[0]) * 60 + int(parts[1])
    if len(parts) == 3:
        return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])
    return 0


def _format_duration(sec: int) -> str:
    if sec <= 0:
        return "0:00"
    m, s = divmod(sec, 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def normalize_track(item: dict[str, Any]) -> dict[str, Any] | None:
    """Normalize a ytmusicapi song/video/playlist track into SimpPod's canonical shape."""
    vid = item.get("videoId")
    if not vid:
        return None
    artists = item.get("artists") or []
    artist_names = ", ".join(a.get("name", "") for a in artists if a.get("name"))
    if not artist_names and item.get("author"):
        artist_names = str(item["author"])
    artist_id = next((a.get("id") for a in artists if a.get("id")), "")

    album_obj = item.get("album")
    album_name = album_obj.get("name", "") if isinstance(album_obj, dict) else (str(album_obj) if album_obj else "")
    album_id = album_obj.get("id", "") if isinstance(album_obj, dict) else ""

    dur_sec = item.get("duration_seconds") or _parse_duration(item.get("duration") or item.get("length"))
    dur_str = item.get("duration") or item.get("length") or _format_duration(int(dur_sec or 0))
    thumb = _pick_thumbnail(item.get("thumbnails") or item.get("thumbnail"))
    if not thumb:
        thumb = f"https://i.ytimg.com/vi/{vid}/sddefault.jpg"

    return {
        "videoId": vid,
        "title": item.get("title") or "Untitled",
        "artist": artist_names or "Unknown Artist",
        "artistId": artist_id,
        "album": album_name,
        "albumId": album_id,
        "duration": dur_str,
        "durationSec": int(dur_sec or 0),
        "thumbnail": thumb,
        "source": "ytmusic",
    }


_HOME_CACHE: dict[int, tuple[float, dict[str, Any]]] = {}
_HOME_TTL_SEC = 300


async def get_home_sections(limit: int = 6) -> dict[str, Any]:
    """Fetch SimpMusic-style Home shelves, Charts, and Moods from YouTube Music."""
    now = time.time()
    cached = _HOME_CACHE.get(limit)
    if cached and (now - cached[0]) < _HOME_TTL_SEC:
        return cached[1]

    def _fetch() -> dict[str, Any]:
        shelves: list[dict[str, Any]] = []
        try:
            home = _ytm.get_home(limit=limit)
            for sec in home:
                title = sec.get("title") or "Discover"
                items = []
                for raw in sec.get("contents", []):
                    if raw.get("videoId"):
                        tr = normalize_track(raw)
                        if tr:
                            items.append({"kind": "track", **tr})
                    elif raw.get("browseId"):
                        items.append(
                            {
                                "kind": "album" if str(raw.get("browseId", "")).startswith("MPRE") else "playlist",
                                "browseId": raw.get("browseId"),
                                "playlistId": raw.get("playlistId") or raw.get("browseId"),
                                "title": raw.get("title", ""),
                                "subtitle": raw.get("description") or raw.get("year") or "",
                                "thumbnail": _pick_thumbnail(raw.get("thumbnails")),
                            }
                        )
                if items:
                    shelves.append({"title": title, "items": items})
        except Exception:
            pass

        charts_tracks: list[dict[str, Any]] = []
        try:
            charts = _ytm.get_charts(country="ZZ")
            songs_block = charts.get("songs")
            videos_block = charts.get("videos")
            raw_chart_items: list[dict[str, Any]] = []
            if isinstance(songs_block, dict):
                raw_chart_items = songs_block.get("items", [])
            elif isinstance(songs_block, list):
                raw_chart_items = songs_block
            if not raw_chart_items:
                if isinstance(videos_block, dict):
                    raw_chart_items = videos_block.get("items", [])
                elif isinstance(videos_block, list):
                    raw_chart_items = videos_block

            for raw in raw_chart_items:
                if raw.get("videoId"):
                    tr = normalize_track(raw)
                    if tr:
                        charts_tracks.append(tr)
            # In newer ytmusicapi, charts['videos'] lists chart playlists (playlistId)
            if not charts_tracks and raw_chart_items:
                first_pl_id = next((x.get("playlistId") for x in raw_chart_items if x.get("playlistId")), None)
                if first_pl_id:
                    pl_data = _ytm.get_playlist(first_pl_id, limit=18)
                    for raw in pl_data.get("tracks", [])[:18]:
                        tr = normalize_track(raw)
                        if tr:
                            charts_tracks.append(tr)
        except Exception:
            pass

        moods: list[dict[str, Any]] = []
        try:
            cats = _ytm.get_mood_categories()
            mood_entries = cats.get("Moods & moments", []) or []
            genre_entries = cats.get("Genres", []) or []
            preferred_genres = {
                "Hindi", "Punjabi", "Pop", "Hip-hop", "Desi hip-hop", "Indie & alternative",
                "Dance & electronic", "R&B & soul", "Rock", "K-Pop", "African", "Arabic", "Bengali", "Bhojpuri",
            }
            for e in mood_entries[:8]:
                moods.append({"title": e.get("title", ""), "params": e.get("params", ""), "group": "Moods & moments"})
            prioritized = [e for e in genre_entries if e.get("title") in preferred_genres]
            rest = [e for e in genre_entries if e.get("title") not in preferred_genres]
            for e in (prioritized + rest)[:12]:
                moods.append({"title": e.get("title", ""), "params": e.get("params", ""), "group": "Genres"})
        except Exception:
            pass

        return {"shelves": shelves, "charts": charts_tracks, "moods": moods[:20]}

    data = await asyncio.to_thread(_fetch)
    if data.get("shelves") or data.get("charts") or data.get("moods"):
        _HOME_CACHE[limit] = (time.time(), data)
    return data


async def get_mood_browse(params: str = "", title: str = "") -> dict[str, list[dict[str, Any]]]:
    """Fetch playlists and songs for any YouTube Music mood or genre with resilient search fallback."""

    def _fetch() -> dict[str, list[dict[str, Any]]]:
        playlists: list[dict[str, Any]] = []
        tracks: list[dict[str, Any]] = []

        if params:
            try:
                raw = _ytm.get_mood_playlists(params) or []
                playlists = [
                    {
                        "kind": "playlist",
                        "browseId": p.get("playlistId", ""),
                        "playlistId": p.get("playlistId", ""),
                        "title": p.get("title", ""),
                        "subtitle": p.get("description") or p.get("author") or "YouTube Music",
                        "thumbnail": _pick_thumbnail(p.get("thumbnails")),
                    }
                    for p in raw
                    if p.get("playlistId")
                ][:24]
            except Exception:
                playlists = []

        query_term = (title or "").strip()
        if query_term:
            if not playlists:
                try:
                    raw_pl = _ytm.search(f"{query_term} music", filter="playlists", limit=18) or []
                    playlists = [
                        {
                            "kind": "playlist",
                            "browseId": p.get("browseId") or p.get("playlistId", ""),
                            "playlistId": (p.get("playlistId") or p.get("browseId") or "").removeprefix("VL"),
                            "title": p.get("title", ""),
                            "subtitle": p.get("author") or "YouTube Music",
                            "thumbnail": _pick_thumbnail(p.get("thumbnails")),
                        }
                        for p in raw_pl
                        if (p.get("playlistId") or p.get("browseId"))
                    ][:18]
                except Exception:
                    pass
            try:
                raw_songs = _ytm.search(f"{query_term} hits", filter="songs", limit=16) or []
                for item in raw_songs:
                    tr = normalize_track(item)
                    if tr:
                        tracks.append(tr)
            except Exception:
                pass

        return {"items": playlists, "tracks": tracks[:16]}

    return await asyncio.to_thread(_fetch)


async def get_mood_playlists(params: str, title: str = "") -> list[dict[str, Any]]:
    """Fetch playlists for a specific YouTube Music mood/genre."""
    res = await get_mood_browse(params=params, title=title)
    return res["items"]


async def search_ytmusic(query: str, filter_type: str | None = None, limit: int = 24) -> dict[str, Any]:
    """Search YouTube Music across songs, videos, albums, artists, playlists, with yt-dlp fallback."""

    def _run_ytm(f: str | None, lim: int) -> list[dict[str, Any]]:
        try:
            return _ytm.search(query, filter=f, limit=lim) if f else _ytm.search(query, limit=lim)
        except Exception:
            return []

    def _ytdlp_fallback(lim: int = 8) -> list[dict[str, Any]]:
        try:
            opts = {"quiet": True, "no_warnings": True, "extract_flat": True, "skip_download": True}
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(f"ytsearch{lim}:{query}", download=False)
            out = []
            for e in info.get("entries", []) or []:
                vid = e.get("id")
                if not vid:
                    continue
                dur = int(e.get("duration") or 0)
                out.append(
                    {
                        "videoId": vid,
                        "title": e.get("title") or "Untitled",
                        "artist": e.get("uploader") or e.get("channel") or "YouTube",
                        "artistId": "",
                        "album": "",
                        "albumId": "",
                        "duration": _format_duration(dur),
                        "durationSec": dur,
                        "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                        "source": "ytmusic",
                        "resultType": "video",
                    }
                )
            return out
        except Exception:
            return []

    if filter_type:
        raw_sets = [await asyncio.to_thread(_run_ytm, filter_type, limit)]
    else:
        raw_sets = list(
            await asyncio.gather(
                asyncio.to_thread(_run_ytm, "songs", 16),
                asyncio.to_thread(_run_ytm, "videos", 10),
                asyncio.to_thread(_run_ytm, "albums", 8),
                asyncio.to_thread(_run_ytm, "artists", 6),
                asyncio.to_thread(_run_ytm, "playlists", 6),
            )
        )

    seen_vids: set[str] = set()
    tracks: list[dict[str, Any]] = []
    albums: list[dict[str, Any]] = []
    artists: list[dict[str, Any]] = []
    playlists: list[dict[str, Any]] = []

    for results in raw_sets:
        for r in results:
            rtype = r.get("resultType")
            if rtype in ("song", "video") or r.get("videoId"):
                tr = normalize_track(r)
                if tr and tr["videoId"] not in seen_vids:
                    seen_vids.add(tr["videoId"])
                    tr["resultType"] = rtype or "song"
                    tracks.append(tr)
            elif rtype == "album":
                albums.append(
                    {
                        "browseId": r.get("browseId", ""),
                        "title": r.get("title", ""),
                        "artist": ", ".join(a.get("name", "") for a in (r.get("artists") or []) if a.get("name")),
                        "year": r.get("year", ""),
                        "thumbnail": _pick_thumbnail(r.get("thumbnails")),
                    }
                )
            elif rtype == "artist":
                artists.append(
                    {
                        "browseId": r.get("browseId", ""),
                        "name": r.get("artist") or r.get("title", ""),
                        "subscribers": r.get("subscribers", ""),
                        "thumbnail": _pick_thumbnail(r.get("thumbnails")),
                    }
                )
            elif rtype == "playlist":
                playlists.append(
                    {
                        "browseId": r.get("browseId", ""),
                        "playlistId": r.get("browseId", "").removeprefix("VL"),
                        "title": r.get("title", ""),
                        "author": r.get("author", "YouTube Music"),
                        "itemCount": r.get("itemCount", ""),
                        "thumbnail": _pick_thumbnail(r.get("thumbnails")),
                    }
                )

    if len(tracks) < 5:
        for yt_tr in await asyncio.to_thread(_ytdlp_fallback, 8):
            if yt_tr["videoId"] not in seen_vids:
                seen_vids.add(yt_tr["videoId"])
                tracks.append(yt_tr)

    return {"tracks": tracks, "albums": albums, "artists": artists, "playlists": playlists}


async def get_album(browse_id: str) -> dict[str, Any]:
    """Fetch full album metadata and tracklist."""

    def _fetch() -> dict[str, Any]:
        data = _ytm.get_album(browse_id)
        thumb = _pick_thumbnail(data.get("thumbnails"))
        artist_name = ", ".join(a.get("name", "") for a in (data.get("artists") or []) if a.get("name"))
        tracks = []
        for idx, raw in enumerate(data.get("tracks", []), start=1):
            tr = normalize_track(raw)
            if tr:
                if not tr["thumbnail"]:
                    tr["thumbnail"] = thumb
                if not tr["album"]:
                    tr["album"] = data.get("title", "")
                tr["albumId"] = browse_id
                tr["trackNumber"] = idx
                tracks.append(tr)
        return {
            "browseId": browse_id,
            "title": data.get("title", "Album"),
            "artist": artist_name,
            "year": data.get("year", ""),
            "trackCount": data.get("trackCount", len(tracks)),
            "duration": data.get("duration", ""),
            "thumbnail": thumb,
            "tracks": tracks,
        }

    return await asyncio.to_thread(_fetch)


async def get_artist(channel_id: str) -> dict[str, Any]:
    """Fetch artist profile, top songs, solo songs/singles, and albums."""

    def _fetch() -> dict[str, Any]:
        data = _ytm.get_artist(channel_id)
        artist_name = data.get("name", "Artist")
        songs = []
        solo_songs = []
        for raw in data.get("songs", {}).get("results", []):
            tr = normalize_track(raw)
            if tr:
                if not tr.get("artistId"):
                    tr["artistId"] = channel_id
                # Distinguish solo songs (single credited artist / no comma or feat) from collaborations
                art_str = tr.get("artist", "")
                is_solo = ("," not in art_str) and (" feat" not in art_str.lower()) and (" ft." not in art_str.lower())
                tr["isSolo"] = is_solo
                songs.append(tr)
                if is_solo:
                    solo_songs.append(tr)
        albums = [
            {
                "browseId": a.get("browseId", ""),
                "title": a.get("title", ""),
                "year": a.get("year", ""),
                "artist": artist_name,
                "kind": "album",
                "thumbnail": _pick_thumbnail(a.get("thumbnails")),
            }
            for a in data.get("albums", {}).get("results", [])
        ]
        singles = [
            {
                "browseId": a.get("browseId", ""),
                "title": a.get("title", ""),
                "year": a.get("year", ""),
                "artist": artist_name,
                "kind": "single",
                "thumbnail": _pick_thumbnail(a.get("thumbnails")),
            }
            for a in data.get("singles", {}).get("results", [])
        ]
        return {
            "channelId": channel_id,
            "name": artist_name,
            "description": data.get("description", ""),
            "subscribers": data.get("subscribers", ""),
            "thumbnail": _pick_thumbnail(data.get("thumbnails")),
            "songs": songs,
            "soloSongs": solo_songs or songs,
            "albums": albums,
            "singles": singles,
        }

    return await asyncio.to_thread(_fetch)


async def resolve_artist(name: str = "", channel_id: str = "") -> dict[str, Any]:
    """Resolve an artist by channelId or name and return full profile, albums, and solo/top songs."""
    cid = (channel_id or "").strip()
    clean_name = (name or "").split(",")[0].strip()

    if cid.startswith("UC"):
        try:
            return await get_artist(cid)
        except Exception:
            pass

    if clean_name:
        def _find_cid() -> str:
            hits = _ytm.search(clean_name, filter="artists", limit=5) or []
            for h in hits:
                bid = str(h.get("browseId") or "").strip()
                if bid.startswith("UC"):
                    return bid
            return ""

        found_cid = await asyncio.to_thread(_find_cid)
        if found_cid:
            try:
                return await get_artist(found_cid)
            except Exception:
                pass

    # Fallback: build rich artist profile directly from catalog searches
    query_name = clean_name or cid or "Artist"
    res = await search_ytmusic(query_name, limit=14)
    tracks = res.get("tracks") or []
    solo_songs = [
        {**tr, "isSolo": True}
        for tr in tracks
        if query_name.lower() in (tr.get("artist") or "").lower()
        and "," not in (tr.get("artist") or "")
    ]
    albums = res.get("albums") or []
    thumb = next((a.get("thumbnail") for a in (res.get("artists") or []) if a.get("thumbnail")), "")
    if not thumb and tracks:
        thumb = tracks[0].get("thumbnail", "")
    return {
        "channelId": cid,
        "name": query_name,
        "description": "",
        "subscribers": "",
        "thumbnail": thumb,
        "songs": tracks,
        "soloSongs": solo_songs or tracks,
        "albums": albums,
        "singles": [],
    }


async def get_yt_playlist(playlist_id: str, limit: int = 100) -> dict[str, Any]:
    """Fetch any public YouTube / YouTube Music playlist."""
    pid = playlist_id.strip()
    if "list=" in pid:
        pid = pid.split("list=", 1)[1].split("&", 1)[0]
    pid = pid.removeprefix("VL")

    def _fetch() -> dict[str, Any]:
        data = _ytm.get_playlist(pid, limit=limit)
        tracks = []
        for raw in data.get("tracks", []):
            tr = normalize_track(raw)
            if tr:
                tracks.append(tr)
        author_obj = data.get("author")
        author = author_obj.get("name", "") if isinstance(author_obj, dict) else str(author_obj or "YouTube Music")
        return {
            "playlistId": pid,
            "title": data.get("title", "Playlist"),
            "description": data.get("description") or "",
            "author": author,
            "thumbnail": _pick_thumbnail(data.get("thumbnails")) or (tracks[0]["thumbnail"] if tracks else ""),
            "tracks": tracks,
        }

    return await asyncio.to_thread(_fetch)


async def build_radio(video_ids: list[str], limit: int = 25) -> list[dict[str, Any]]:
    """SimpMusic Radio Builder: mix watch playlists from one or more seed tracks."""

    def _fetch() -> list[dict[str, Any]]:
        seen: set[str] = set()
        merged: list[dict[str, Any]] = []
        per_seed = max(8, limit // max(1, len(video_ids)))
        for vid in video_ids[:5]:
            try:
                wp = _ytm.get_watch_playlist(videoId=vid, radio=True, limit=per_seed + 5)
                for raw in wp.get("tracks", []):
                    tr = normalize_track(raw)
                    if tr and tr["videoId"] not in seen:
                        seen.add(tr["videoId"])
                        merged.append(tr)
            except Exception:
                continue
        return merged[:limit]

    return await asyncio.to_thread(_fetch)


async def get_ytm_lyrics(video_id: str) -> dict[str, Any] | None:
    """Fallback lyrics lookup via YouTube Music watch playlist browseId."""

    def _fetch() -> dict[str, Any] | None:
        wp = _ytm.get_watch_playlist(videoId=video_id, limit=1)
        lyrics_id = wp.get("lyrics")
        if not lyrics_id:
            return None
        lyr = _ytm.get_lyrics(lyrics_id)
        if not lyr:
            return None
        text = lyr.get("lyrics")
        if isinstance(text, list):
            lines = [{"time": int(x.get("start_time", 0)) / 1000.0, "text": x.get("text", "")} for x in text]
            return {"synced": True, "lines": lines, "plain": "\n".join(x["text"] for x in lines), "source": lyr.get("source", "YouTube Music")}
        if isinstance(text, str) and text.strip():
            return {"synced": False, "lines": [], "plain": text, "source": lyr.get("source", "YouTube Music")}
        return None

    return await asyncio.to_thread(_fetch)


_BOT_BLOCKED_UNTIL = 0.0
_TRACK_VID_CACHE: dict[str, tuple[float, str]] = {}
DEFAULT_PLAYER_CLIENTS: tuple[str | None, ...] = ("android", "android_vr", "tv_embedded", None)


def invalidate_cached_stream(video_id: str) -> None:
    """Drop a cached stream entry if upstream CDN rejects it."""
    _STREAM_CACHE.pop(video_id, None)


async def resolve_video_id_for_track(title: str, artist: str = "") -> str | None:
    """Resolve and cache a YouTube Music videoId for catalog/chart tracks without videoId."""
    key = f"{(title or '').strip().lower()}|{(artist or '').strip().lower()}"
    if not key.strip("|"):
        return None
    now = time.time()
    cached = _TRACK_VID_CACHE.get(key)
    if cached and (now - cached[0]) < 1800:
        return cached[1]
    clean_title = re.sub(r"\s*[\(\[](?:feat\.|ft\.|with|from\s)[^\)\]]*[\)\]]", "", title, flags=re.I).strip() or title
    primary_artist = (artist or "").split(",")[0].strip()
    query = f"{clean_title} {primary_artist}".strip()
    res = await search_ytmusic(query, filter_type="songs", limit=2)
    tracks = res.get("tracks") or []
    if not tracks:
        res = await search_ytmusic(query, limit=2)
        tracks = res.get("tracks") or []
    vid = tracks[0].get("videoId") if tracks else None
    if vid:
        _TRACK_VID_CACHE[key] = (now, vid)
    return vid


async def resolve_audio_stream(
    video_id: str,
    *,
    player_clients: tuple[str | None, ...] | None = None,
) -> dict[str, Any]:
    """Extract a playable YouTube audio stream, retrying alternate player clients."""
    global _BOT_BLOCKED_UNTIL
    now = time.time()
    cached = _STREAM_CACHE.get(video_id)
    if player_clients is None and cached and (now - cached[0]) < _STREAM_TTL_SEC:
        return cached[1]

    cookiefile = get_ytdlp_cookiefile()
    if os.environ.get("VERCEL") == "1" and not cookiefile and now < _BOT_BLOCKED_UNTIL:
        raise RuntimeError("YouTube requires cookies on serverless IP; using catalog fallback")

    def _extract() -> dict[str, Any]:
        global _BOT_BLOCKED_UNTIL
        last_error: Exception | None = None
        info = None
        used_client: str = "default"
        for player_client in player_clients or DEFAULT_PLAYER_CLIENTS:
            opts: dict[str, Any] = {
                "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio[protocol^=http]/bestaudio/best",
                "quiet": True,
                "no_warnings": True,
                "noplaylist": True,
                "skip_download": True,
            }
            if _JS_RUNTIMES:
                opts["js_runtimes"] = _JS_RUNTIMES
            if cookiefile:
                opts["cookiefile"] = cookiefile
            if player_client:
                opts["extractor_args"] = {"youtube": {"player_client": [player_client]}}
            try:
                with yt_dlp.YoutubeDL(opts) as ydl:
                    cand = ydl.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
                cand_url = (cand or {}).get("url") or (((cand or {}).get("requested_formats") or [{}])[-1].get("url"))
                if cand and cand_url and "manifest.googlevideo.com" not in cand_url:
                    info = cand
                    used_client = player_client or "default"
                    _BOT_BLOCKED_UNTIL = 0.0
                    break
            except Exception as exc:
                last_error = exc
                msg = str(exc).lower()
                if not cookiefile and ("not a bot" in msg or "sign in to confirm" in msg):
                    if os.environ.get("VERCEL") == "1":
                        _BOT_BLOCKED_UNTIL = time.time() + 180.0
                    break
        if not info:
            if last_error:
                raise last_error
            raise RuntimeError("YouTube did not return a playable audio format")
        stream_url = info.get("url")
        if not stream_url and info.get("requested_formats"):
            stream_url = info["requested_formats"][-1].get("url")
        result = {
            "url": stream_url,
            "ext": info.get("ext", "m4a"),
            "mime": (
                "video/mp4" if info.get("ext") == "mp4" and info.get("vcodec") not in (None, "none")
                else "audio/mp4" if info.get("ext") in ("m4a", "mp4")
                else "audio/webm" if info.get("ext") == "webm"
                else "audio/mpeg"
            ),
            "abr": info.get("abr"),
            "duration": info.get("duration") or 0,
            "http_headers": info.get("http_headers") or {},
            "player_client": used_client,
        }
        return result

    data = await asyncio.to_thread(_extract)
    if data.get("url"):
        _STREAM_CACHE[video_id] = (now, data)
    return data
