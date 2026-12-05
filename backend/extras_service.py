"""Community & auxiliary services: LRCLIB synced lyrics, SponsorBlock, ReturnYouTubeDislike, Radio Browser."""

from __future__ import annotations

import re
from typing import Any

import httpx

_TIMEOUT = httpx.Timeout(8.0, connect=5.0)


def parse_lrc(lrc_text: str) -> list[dict[str, Any]]:
    """Parse standard LRC [mm:ss.xx] or [mm:ss:xx] lines into sorted {time, text} objects."""
    lines: list[dict[str, Any]] = []
    pattern = re.compile(r"\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]")
    for raw_line in lrc_text.splitlines():
        matches = list(pattern.finditer(raw_line))
        if not matches:
            continue
        lyric_text = pattern.sub("", raw_line).strip()
        for m in matches:
            minutes = int(m.group(1))
            seconds = int(m.group(2))
            frac = m.group(3) or "0"
            ms = int(frac.ljust(3, "0")[:3])
            t = minutes * 60 + seconds + ms / 1000.0
            lines.append({"time": round(t, 3), "text": lyric_text or "♪"})
    lines.sort(key=lambda x: x["time"])
    return lines


async def fetch_lrclib_lyrics(title: str, artist: str, album: str = "", duration: int = 0) -> dict[str, Any] | None:
    """Query LRCLIB for synced/plain lyrics matching BlazePod & SimpMusic."""
    params: dict[str, Any] = {"track_name": title, "artist_name": artist}
    if album:
        params["album_name"] = album
    if duration > 0:
        params["duration"] = duration

    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        try:
            resp = await client.get("https://lrclib.net/api/get", params=params)
            if resp.status_code == 404:
                # Fallback to search endpoint when exact match misses
                sresp = await client.get("https://lrclib.net/api/search", params={"q": f"{artist} {title}"})
                if sresp.status_code == 200:
                    arr = sresp.json()
                    if isinstance(arr, list) and arr:
                        data = arr[0]
                    else:
                        return None
                else:
                    return None
            elif resp.status_code == 200:
                data = resp.json()
            else:
                return None

            synced_raw = data.get("syncedLyrics") or ""
            plain_raw = data.get("plainLyrics") or ""
            if synced_raw.strip():
                return {
                    "synced": True,
                    "lines": parse_lrc(synced_raw),
                    "plain": plain_raw or synced_raw,
                    "source": "LRCLIB",
                }
            if plain_raw.strip():
                return {
                    "synced": False,
                    "lines": [],
                    "plain": plain_raw,
                    "source": "LRCLIB",
                }
        except Exception:
            return None
    return None


async def fetch_sponsorblock(video_id: str) -> list[dict[str, Any]]:
    """Fetch SponsorBlock music_offtopic / sponsor / intro / outro segments for a YouTube video."""
    url = "https://sponsor.ajay.app/api/skipSegments"
    params = [
        ("videoID", video_id),
        ("category", "music_offtopic"),
        ("category", "sponsor"),
        ("category", "intro"),
        ("category", "outro"),
    ]
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        try:
            resp = await client.get(url, params=params)
            if resp.status_code != 200:
                return []
            segments = resp.json()
            return [
                {
                    "category": seg.get("category", "music_offtopic"),
                    "start": float(seg["segment"][0]),
                    "end": float(seg["segment"][1]),
                    "uuid": seg.get("UUID", ""),
                }
                for seg in segments
                if isinstance(seg.get("segment"), list) and len(seg["segment"]) == 2
            ]
        except Exception:
            return []


async def fetch_return_youtube_dislike(video_id: str) -> dict[str, Any]:
    """Fetch community like/dislike/view counts from Return YouTube Dislike."""
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        try:
            resp = await client.get(f"https://returnyoutubedislikeapi.com/votes?videoId={video_id}")
            if resp.status_code == 200:
                d = resp.json()
                return {
                    "likes": d.get("likes", 0),
                    "dislikes": d.get("dislikes", 0),
                    "rating": round(float(d.get("rating", 0)), 2),
                    "viewCount": d.get("viewCount", 0),
                }
        except Exception:
            pass
    return {"likes": 0, "dislikes": 0, "rating": 0, "viewCount": 0}


async def translate_lines(lines: list[str], target_lang: str = "en") -> list[str]:
    """Translate lyric lines via public translate endpoint (zero-auth), preserving line alignment."""
    clean = [str(x or "").strip() for x in lines[:160]]
    if not clean or target_lang in ("", "off", "orig"):
        return clean

    lang_map = {"en": "en", "hi": "hi", "ja": "ja", "es": "es", "ko": "ko", "fr": "fr"}
    tl = lang_map.get(target_lang.lower(), "en")

    out: list[str] = []
    chunk_size = 35
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        for i in range(0, len(clean), chunk_size):
            batch = clean[i : i + chunk_size]
            joined = "\n".join(line if line else "♪" for line in batch)
            try:
                resp = await client.get(
                    "https://translate.googleapis.com/translate_a/single",
                    params={"client": "gtx", "sl": "auto", "tl": tl, "dt": "t", "q": joined},
                )
                if resp.status_code == 200:
                    payload = resp.json()
                    translated_blob = "".join(seg[0] for seg in (payload[0] or []) if seg and seg[0])
                    parts = translated_blob.splitlines()
                    for idx, orig in enumerate(batch):
                        tr = parts[idx].strip() if idx < len(parts) else orig
                        out.append(tr if tr else orig)
                    continue
            except Exception:
                pass
            out.extend(batch)
    return out


_FALLBACK_STATIONS = [
    {
        "stationuuid": "soma-groovesalad",
        "name": "SomaFM: Groove Salad",
        "country": "US",
        "tags": "ambient,chillout,downtempo",
        "bitrate": 128,
        "url_resolved": "https://ice1.somafm.com/groovesalad-128-mp3",
        "favicon": "",
    },
    {
        "stationuuid": "soma-defcon",
        "name": "SomaFM: DEF CON Radio",
        "country": "US",
        "tags": "electronic,industrial,techno",
        "bitrate": 128,
        "url_resolved": "https://ice1.somafm.com/defcon-128-mp3",
        "favicon": "",
    },
    {
        "stationuuid": "soma-lush",
        "name": "SomaFM: Lush",
        "country": "US",
        "tags": "electronic,vocal,chill",
        "bitrate": 128,
        "url_resolved": "https://ice1.somafm.com/lush-128-mp3",
        "favicon": "",
    },
    {
        "stationuuid": "soma-indiepop",
        "name": "SomaFM: Indie Pop Rocks!",
        "country": "US",
        "tags": "indie,rock,pop",
        "bitrate": 128,
        "url_resolved": "https://ice1.somafm.com/indiepop-128-mp3",
        "favicon": "",
    },
    {
        "stationuuid": "nightride-fm",
        "name": "Nightride FM Synthwave",
        "country": "US",
        "tags": "synthwave,retrowave,electronic",
        "bitrate": 192,
        "url_resolved": "https://stream.nightride.fm/nightride.mp3",
        "favicon": "",
    },
]


async def search_radio_stations(query: str = "", limit: int = 30) -> list[dict[str, Any]]:
    """Search global internet radio stations via Radio Browser for BLAZE.FM."""
    endpoint = "https://de1.api.radio-browser.info/json/stations/search"
    params = {
        "limit": limit,
        "hidebroken": "true",
        "order": "votes",
        "reverse": "true",
    }
    if query.strip():
        params["name"] = query.strip()
    else:
        params["tag"] = "music"

    async with httpx.AsyncClient(timeout=_TIMEOUT, headers={"User-Agent": "SimpPod/1.0"}) as client:
        try:
            resp = await client.get(endpoint, params=params)
            if resp.status_code == 200:
                rows = resp.json()
                stations = [
                    {
                        "stationuuid": r.get("stationuuid", ""),
                        "name": (r.get("name") or "Radio Station").strip(),
                        "country": r.get("countrycode") or r.get("country") or "",
                        "tags": r.get("tags") or "",
                        "bitrate": r.get("bitrate") or 0,
                        "url_resolved": r.get("url_resolved") or r.get("url") or "",
                        "favicon": r.get("favicon") or "",
                    }
                    for r in rows
                    if r.get("url_resolved") or r.get("url")
                ]
                if stations:
                    return stations
        except Exception:
            pass
    return _FALLBACK_STATIONS
