"""Sonora-inspired multi-provider catalog, high-res artwork lookup, NetEase lyrics, and Subsonic/Navidrome connector."""

from __future__ import annotations

import asyncio
import hashlib
import secrets
import time
from typing import Any
from urllib.parse import urlencode, urlparse

import httpx

_TIMEOUT = httpx.Timeout(8.0, connect=5.0)


async def search_deezer(query: str, limit: int = 16) -> dict[str, Any]:
    """Search Deezer's public catalog for tracks, albums, and artists (rich BPM/metadata + HD art)."""
    tracks: list[dict[str, Any]] = []
    albums: list[dict[str, Any]] = []
    artists: list[dict[str, Any]] = []
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        res_list = await asyncio.gather(
            client.get("https://api.deezer.com/search/track", params={"q": query, "limit": limit}),
            client.get("https://api.deezer.com/search/album", params={"q": query, "limit": 8}),
            client.get("https://api.deezer.com/search/artist", params={"q": query, "limit": 8}),
            return_exceptions=True,
        )
        r_tr, r_al, r_ar = [r if not isinstance(r, Exception) else None for r in res_list]

        try:
            if not r_tr:
                r_tr = await client.get("https://api.deezer.com/search/track", params={"q": query, "limit": limit})
            if r_tr and r_tr.status_code == 200:
                for item in r_tr.json().get("data", []):
                    dur = int(item.get("duration") or 0)
                    m, s = divmod(dur, 60)
                    tracks.append(
                        {
                            "videoId": "",
                            "deezerId": str(item.get("id", "")),
                            "title": item.get("title", "Untitled"),
                            "artist": (item.get("artist") or {}).get("name", "Unknown Artist"),
                            "album": (item.get("album") or {}).get("title", ""),
                            "duration": f"{m}:{s:02d}",
                            "durationSec": dur,
                            "thumbnail": (item.get("album") or {}).get("cover_xl")
                            or (item.get("album") or {}).get("cover_big")
                            or "",
                            "previewUrl": item.get("preview", ""),
                            "source": "deezer",
                        }
                    )
            if r_al and r_al.status_code == 200:
                for al in r_al.json().get("data", []):
                    albums.append(
                        {
                            "deezerAlbumId": str(al.get("id", "")),
                            "title": al.get("title", ""),
                            "artist": (al.get("artist") or {}).get("name", ""),
                            "thumbnail": al.get("cover_xl") or al.get("cover_big") or "",
                            "source": "deezer",
                        }
                    )
            if r_ar and r_ar.status_code == 200:
                for ar in r_ar.json().get("data", []):
                    artists.append(
                        {
                            "deezerArtistId": str(ar.get("id", "")),
                            "name": ar.get("name", ""),
                            "fans": ar.get("nb_fan", 0),
                            "thumbnail": ar.get("picture_xl") or ar.get("picture_big") or "",
                            "source": "deezer",
                        }
                    )
        except Exception:
            pass
    return {"tracks": tracks, "albums": albums, "artists": artists}


async def get_deezer_charts(limit: int = 16, country: str = "us") -> list[dict[str, Any]]:
    """Fetch Sonora global/regional charts (Deezer with Apple/iTunes Top Songs RSS fallback)."""
    cc = (country or "us").lower()
    if len(cc) != 2 or not cc.isalpha():
        cc = "us"
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        if cc == "us":
            try:
                resp = await client.get("https://api.deezer.com/chart/0/tracks", params={"limit": limit})
                if resp.status_code == 200:
                    items = resp.json().get("data", [])
                    if items:
                        out = []
                        for item in items:
                            dur = int(item.get("duration") or 0)
                            m, s = divmod(dur, 60)
                            out.append(
                                {
                                    "videoId": "",
                                    "deezerId": str(item.get("id", "")),
                                    "title": item.get("title", ""),
                                    "artist": (item.get("artist") or {}).get("name", ""),
                                    "album": (item.get("album") or {}).get("title", ""),
                                    "duration": f"{m}:{s:02d}",
                                    "durationSec": dur,
                                    "thumbnail": (item.get("album") or {}).get("cover_xl")
                                    or (item.get("album") or {}).get("cover_big")
                                    or "",
                                    "previewUrl": item.get("preview", ""),
                                    "source": "deezer",
                                }
                            )
                        return out
            except Exception:
                pass

        # Regional Apple / iTunes Top Songs RSS (supports us, jp, in, gb, kr, fr, es, de, br...)
        try:
            rss = await client.get(f"https://itunes.apple.com/{cc}/rss/topsongs/limit={max(2, limit)}/json")
            if rss.status_code == 200:
                raw_entries = (rss.json().get("feed") or {}).get("entry", [])
                if isinstance(raw_entries, dict):
                    raw_entries = [raw_entries]
                out = []
                for e in raw_entries[:limit]:
                    imgs = e.get("im:image") or []
                    art = (imgs[-1].get("label", "") if imgs else "").replace("170x170bb", "600x600bb")
                    out.append(
                        {
                            "videoId": "",
                            "itunesId": ((e.get("id") or {}).get("attributes") or {}).get("im:id", ""),
                            "title": (e.get("im:name") or {}).get("label", "Untitled"),
                            "artist": (e.get("im:artist") or {}).get("label", "Unknown Artist"),
                            "album": ((e.get("im:collection") or {}).get("im:name") or {}).get("label", ""),
                            "duration": "",
                            "durationSec": 0,
                            "thumbnail": art,
                            "source": "apple",
                        }
                    )
                return out
        except Exception:
            pass
    return []


async def get_deezer_album(album_id: str) -> dict[str, Any]:
    """Fetch full Deezer album tracklist & metadata."""
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        resp = await client.get(f"https://api.deezer.com/album/{album_id}")
        resp.raise_for_status()
        d = resp.json()
        cover = d.get("cover_xl") or d.get("cover_big") or ""
        album_title = d.get("title", "Album")
        tracks = []
        for idx, t in enumerate((d.get("tracks") or {}).get("data", []), start=1):
            dur = int(t.get("duration") or 0)
            m, s = divmod(dur, 60)
            tracks.append(
                {
                    "videoId": "",
                    "deezerId": str(t.get("id", "")),
                    "title": t.get("title", ""),
                    "artist": (t.get("artist") or {}).get("name", ""),
                    "album": album_title,
                    "trackNumber": idx,
                    "duration": f"{m}:{s:02d}",
                    "durationSec": dur,
                    "thumbnail": cover,
                    "previewUrl": t.get("preview", ""),
                    "source": "deezer",
                }
            )
        return {
            "deezerAlbumId": album_id,
            "title": album_title,
            "artist": (d.get("artist") or {}).get("name", ""),
            "year": (d.get("release_date") or "")[:4],
            "genre": ((d.get("genres") or {}).get("data") or [{}])[0].get("name", ""),
            "thumbnail": cover,
            "tracks": tracks,
            "source": "deezer",
        }


async def search_itunes_catalog(query: str, limit: int = 16) -> list[dict[str, Any]]:
    """Search Apple / iTunes catalog across US and IN storefronts for global + Desi coverage."""
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        try:
            r_us, r_in = await asyncio.gather(
                client.get("https://itunes.apple.com/search", params={"term": query, "media": "music", "entity": "song", "country": "US", "limit": limit}),
                client.get("https://itunes.apple.com/search", params={"term": query, "media": "music", "entity": "song", "country": "IN", "limit": limit}),
                return_exceptions=True,
            )
            seen: set[str] = set()
            tracks: list[dict[str, Any]] = []
            for resp in (r_us, r_in):
                if isinstance(resp, Exception) or resp.status_code != 200:
                    continue
                for item in resp.json().get("results", []):
                    tid = str(item.get("trackId", ""))
                    if not tid or tid in seen:
                        continue
                    seen.add(tid)
                    dur = int((item.get("trackTimeMillis") or 0) // 1000)
                    m, s = divmod(dur, 60)
                    art = (item.get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
                    tracks.append(
                        {
                            "videoId": "",
                            "itunesId": tid,
                            "title": item.get("trackName", "Untitled"),
                            "artist": item.get("artistName", "Unknown Artist"),
                            "album": item.get("collectionName", ""),
                            "genre": item.get("primaryGenreName", ""),
                            "year": (item.get("releaseDate") or "")[:4],
                            "duration": f"{m}:{s:02d}",
                            "durationSec": dur,
                            "thumbnail": art,
                            "previewUrl": item.get("previewUrl", ""),
                            "source": "apple",
                        }
                    )
            return tracks[:limit]
        except Exception:
            return []


async def search_jiosaavn(query: str, limit: int = 12) -> list[dict[str, Any]]:
    """Search JioSaavn's free public JSON catalog (rich Bollywood/Punjabi/Indie/Global index)."""
    async with httpx.AsyncClient(timeout=_TIMEOUT, headers={"User-Agent": "Mozilla/5.0"}) as client:
        try:
            resp = await client.get(
                "https://www.jiosaavn.com/api.php",
                params={
                    "__call": "search.getResults",
                    "_format": "json",
                    "_marker": "0",
                    "cc": "in",
                    "includeMetaTags": "1",
                    "q": query,
                },
            )
            if resp.status_code != 200:
                return []
            tracks: list[dict[str, Any]] = []
            for item in (resp.json().get("results") or [])[:limit]:
                dur = int(item.get("duration") or 0)
                m, s = divmod(dur, 60)
                img = (item.get("image") or "").replace("150x150", "500x500")
                artist = item.get("singers") or item.get("primary_artists") or item.get("music") or "Unknown Artist"
                tracks.append(
                    {
                        "videoId": "",
                        "saavnId": str(item.get("id", "")),
                        "title": item.get("song") or "Untitled",
                        "artist": artist,
                        "album": item.get("album") or "",
                        "year": item.get("year") or "",
                        "duration": f"{m}:{s:02d}",
                        "durationSec": dur,
                        "thumbnail": img,
                        "source": "saavn",
                    }
                )
            return tracks
        except Exception:
            return []


async def lookup_hd_artwork(title: str, artist: str) -> str:
    """Sonora artwork fallback: query iTunes/Deezer for high-res square cover art."""
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        try:
            resp = await client.get(
                "https://itunes.apple.com/search",
                params={"term": f"{artist} {title}", "media": "music", "entity": "song", "limit": 1},
            )
            if resp.status_code == 200:
                res = resp.json().get("results", [])
                if res:
                    return (res[0].get("artworkUrl100") or "").replace("100x100bb", "600x600bb")
        except Exception:
            pass
    return ""


async def fetch_netease_lyrics(title: str, artist: str) -> dict[str, Any] | None:
    """Sonora lyric-sources fallback: query NetEase Cloud Music for synced LRC + translation."""
    headers = {"User-Agent": "Mozilla/5.0", "Referer": "https://music.163.com/"}
    async with httpx.AsyncClient(timeout=_TIMEOUT, headers=headers) as client:
        try:
            sresp = await client.get(
                "https://music.163.com/api/search/get",
                params={"s": f"{title} {artist}", "type": 1, "limit": 1},
            )
            if sresp.status_code != 200:
                return None
            songs = ((sresp.json().get("result") or {}).get("songs") or [])
            if not songs:
                return None
            song_id = songs[0].get("id")
            if not song_id:
                return None
            lresp = await client.get(
                "https://music.163.com/api/song/lyric",
                params={"id": song_id, "lv": 1, "tv": 1, "rv": 1},
            )
            if lresp.status_code != 200:
                return None
            lj = lresp.json()
            lrc_raw = (lj.get("lrc") or {}).get("lyric") or ""
            if lrc_raw.strip():
                return {"lrc": lrc_raw, "romanized": "", "source": "NetEase"}
        except Exception:
            return None
    return None


async def fetch_subsonic_tracks(server_url: str, username: str, password: str, query: str = "") -> list[dict[str, Any]]:
    """Sonora Subsonic/Navidrome connector: browse or search a user's personal Subsonic/Navidrome server."""
    base = server_url.strip().rstrip("/")
    if not base.startswith(("http://", "https://")):
        raise ValueError("Server URL must start with http:// or https://")

    salt = secrets.token_hex(4)
    token = hashlib.md5(f"{password}{salt}".encode("utf-8")).hexdigest()
    auth_params = {
        "u": username,
        "t": token,
        "s": salt,
        "v": "1.16.1",
        "c": "SimpPod",
        "f": "json",
    }

    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        if query.strip():
            resp = await client.get(f"{base}/rest/search3", params={**auth_params, "query": query, "songCount": 25})
            resp.raise_for_status()
            songs = ((resp.json().get("subsonic-response") or {}).get("searchResult3") or {}).get("song", [])
        else:
            resp = await client.get(f"{base}/rest/getRandomSongs", params={**auth_params, "size": 25})
            resp.raise_for_status()
            songs = ((resp.json().get("subsonic-response") or {}).get("randomSongs") or {}).get("song", [])

        tracks = []
        for s in songs:
            dur = int(s.get("duration") or 0)
            m, sec = divmod(dur, 60)
            stream_qs = urlencode({**auth_params, "id": s.get("id", "")})
            cover_id = s.get("coverArt") or ""
            cover_qs = urlencode({**auth_params, "id": cover_id, "size": 500}) if cover_id else ""
            tracks.append(
                {
                    "videoId": f"subsonic_{s.get('id', '')}",
                    "title": s.get("title", "Untitled"),
                    "artist": s.get("artist", "Unknown Artist"),
                    "album": s.get("album", ""),
                    "duration": f"{m}:{sec:02d}",
                    "durationSec": dur,
                    "thumbnail": f"{base}/rest/getCoverArt?{cover_qs}" if cover_qs else "",
                    "streamUrl": f"{base}/rest/stream?{stream_qs}",
                    "source": "subsonic",
                }
            )
        return tracks


_FALLBACK_AUDIO_HOSTS = (
    "audio-ssl.itunes.apple.com",
    "aac.saavncdn.com",
    "h.saavncdn.com",
    "preview.saavncdn.com",
)


def is_allowed_fallback_audio(url: str) -> bool:
    """Allow safe HTTPS CDN URLs for non-YouTube audio stream proxying."""
    try:
        parsed = urlparse(url.strip())
    except Exception:
        return False
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return (
        host in _FALLBACK_AUDIO_HOSTS
        or host.endswith(".saavncdn.com")
        or host.endswith(".jio.com")
        or host.endswith(".dzcdn.net")
        or host.endswith(".audius.co")
        or "audius" in host
    )


async def fetch_youtube_oembed_meta(video_id: str) -> tuple[str, str]:
    """Fetch public YouTube oEmbed title and channel without bot gating."""
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            resp = await client.get(
                "https://www.youtube.com/oembed",
                params={"url": f"https://www.youtube.com/watch?v={video_id}", "format": "json"},
            )
            if resp.status_code == 200:
                d = resp.json()
                return str(d.get("title") or ""), str(d.get("author_name") or "")
    except Exception:
        pass
    return "", ""


_FALLBACK_CACHE: dict[str, tuple[float, dict[str, str]]] = {}
_FALLBACK_TTL_SEC = 1800


def _decrypt_saavn_media_url(enc_b64: str) -> list[str]:
    """Decrypt JioSaavn DES-ECB signed media URL and return 320/160/96 kbps full-length MP4 variants."""
    import base64
    from Cryptodome.Cipher import DES

    raw = base64.b64decode(enc_b64.strip())
    dec = DES.new(b"38346591", DES.MODE_ECB).decrypt(raw)
    pad = dec[-1]
    if 1 <= pad <= 8:
        dec = dec[:-pad]
    base_url = dec.decode("utf-8").strip()
    if base_url.startswith("http://"):
        base_url = "https://" + base_url[7:]
    if not is_allowed_fallback_audio(base_url):
        return []
    urls: list[str] = []
    for br in ("_320.mp4", "_160.mp4", "_96.mp4"):
        cand = base_url.replace("_96.mp4", br).replace("_160.mp4", br)
        if cand not in urls:
            urls.append(cand)
    return urls


async def resolve_fallback_candidates(
    title: str = "",
    artist: str = "",
    preview_url: str = "",
    saavn_id: str = "",
) -> list[dict[str, str]]:
    """Resolve ordered fallback candidates: full-length public streams (Audius + JioSaavn 320kbps) first, then 30s previews."""
    import html as _html
    import re as _re

    raw_title = (title or "").strip()
    clean_title = _re.sub(
        r"\s*[\(\[](?:feat\.|ft\.|with|from\s|make my wish|official\s*(?:video|audio|music\s*video|lyric\s*video))[^\)\]]*[\)\]]",
        "",
        raw_title,
        flags=_re.I,
    ).strip() or raw_title
    clean_artist = (artist or "").split(",")[0].strip()
    has_preview = bool(preview_url and is_allowed_fallback_audio(preview_url))
    preview_entry: dict[str, str] | None = None
    if has_preview:
        pmime = "audio/mpeg" if ".mp3" in preview_url.lower() else "audio/mp4"
        preview_entry = {"url": preview_url.strip(), "mime": pmime, "source": "preview-url"}
    if not clean_title and not saavn_id.strip():
        return [preview_entry] if preview_entry else []

    query = f"{clean_title} {clean_artist}".strip()
    cache_key = f"{saavn_id.strip()}|{clean_title.lower()}|{clean_artist.lower()}"
    now = time.time()
    cached = _FALLBACK_CACHE.get(cache_key)
    if cached and (now - cached[0]) < _FALLBACK_TTL_SEC:
        items = list(cached[1]) if isinstance(cached[1], list) else [cached[1]]
        if preview_entry and not any(x.get("url") == preview_entry["url"] for x in items):
            items.append(preview_entry)
        return items

    artist_tokens = [tok for tok in _re.split(r"[^a-z0-9]+", clean_artist.lower()) if len(tok) >= 3]
    noise_tags = ("remix", "flip", "bootleg", "instrumental", "karaoke", "type beat", "cover", "mashup", "slowed", "reverb", "lofi")
    allowed_noise = {tag for tag in noise_tags if tag in raw_title.lower()}

    async def _search_saavn_full() -> list[dict[str, str]]:
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(6.0, connect=3.0), headers={"User-Agent": "Mozilla/5.0"}) as client:
                items_to_score: list[dict[str, Any]] = []
                if saavn_id.strip():
                    dr = await client.get(
                        "https://www.jiosaavn.com/api.php",
                        params={"__call": "song.getDetails", "cc": "in", "_marker": "0", "_format": "json", "pids": saavn_id.strip()},
                    )
                    if dr.status_code == 200:
                        det = (dr.json().get(saavn_id.strip()) or {})
                        if det.get("encrypted_media_url"):
                            for u in _decrypt_saavn_media_url(det["encrypted_media_url"]):
                                return [{"url": u, "mime": "audio/mp4", "source": "saavn"}]

                for search_q in ([query, clean_title] if clean_artist and clean_title else [query]):
                    r = await client.get(
                        "https://www.jiosaavn.com/api.php",
                        params={"__call": "search.getResults", "_format": "json", "_marker": "0", "cc": "in", "q": search_q},
                    )
                    if r.status_code == 200:
                        items_to_score = r.json().get("results") or []
                        if items_to_score:
                            break

                t_low = clean_title.lower()
                scored: list[tuple[int, list[dict[str, str]]]] = []
                for idx, item in enumerate(items_to_score[:6]):
                    dur = int(item.get("duration") or 0)
                    if dur and dur < 60:
                        continue
                    s_title = _html.unescape(str(item.get("song") or item.get("title") or "")).lower()
                    s_art = _html.unescape(
                        f"{item.get('singers') or ''} {item.get('primary_artists') or ''} {item.get('music') or ''}"
                    ).lower()
                    if any(tag in s_title and tag not in allowed_noise for tag in noise_tags):
                        continue
                    title_match = (t_low in s_title) or (s_title in t_low)
                    if not title_match:
                        # Soft token overlap fallback
                        t_toks = [w for w in _re.split(r"[^a-z0-9]+", t_low) if len(w) >= 3]
                        if not t_toks or sum(1 for w in t_toks if w in s_title) < max(1, len(t_toks) // 2):
                            continue
                    art_hits = sum(1 for tok in artist_tokens if tok in s_art)
                    if artist_tokens and art_hits == 0 and idx > 1:
                        continue
                    enc_url = str(item.get("encrypted_media_url") or (item.get("more_info") or {}).get("encrypted_media_url") or "")
                    if not enc_url and item.get("id"):
                        dr = await client.get(
                            "https://www.jiosaavn.com/api.php",
                            params={"__call": "song.getDetails", "cc": "in", "_marker": "0", "_format": "json", "pids": str(item["id"])},
                        )
                        if dr.status_code == 200:
                            enc_url = str((dr.json().get(str(item["id"])) or {}).get("encrypted_media_url") or "")
                    if not enc_url:
                        continue
                    urls = _decrypt_saavn_media_url(enc_url)
                    if urls:
                        score = (10 if title_match else 4) + art_hits * 5 - idx
                        scored.append((score, [{"url": u, "mime": "audio/mp4", "source": "saavn"} for u in urls]))
                if scored:
                    scored.sort(key=lambda pair: pair[0], reverse=True)
                    return scored[0][1]
        except Exception:
            pass
        return []

    async def _search_audius() -> dict[str, str] | None:
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(4.0, connect=2.5)) as client:
                r = await client.get(
                    "https://discoveryprovider.audius.co/v1/tracks/search",
                    params={"query": query, "app_name": "SimpPod", "limit": 5},
                )
                if r.status_code == 200:
                    candidates: list[tuple[int, dict[str, str]]] = []
                    t_low = clean_title.lower()
                    for tr in r.json().get("data") or []:
                        tid = tr.get("id")
                        if tr.get("is_streamable") is False:
                            continue
                        dur = int(tr.get("duration") or 0)
                        tr_title = (tr.get("title") or "").lower()
                        user_obj = tr.get("user") or {}
                        user_name = (user_obj.get("name") or "").lower()
                        user_handle = (user_obj.get("handle") or "").lower()
                        if not tid or (dur and dur < 60):
                            continue
                        if not (t_low in tr_title or tr_title in t_low):
                            continue
                        # Reject unofficial DJ flips, instrumentals, covers, and remixes unless requested
                        if any(tag in tr_title and tag not in allowed_noise for tag in noise_tags):
                            continue
                        # Require uploader profile itself to match requested artist so random bootlegs don't match
                        uploader_hay = f"{user_name} {user_handle}"
                        artist_ok = not artist_tokens or any(tok in uploader_hay for tok in artist_tokens)
                        if not artist_ok:
                            continue
                        score = (2 if user_obj.get("is_verified") else 1) + (1 if dur >= 120 else 0)
                        candidates.append(
                            (
                                score,
                                {
                                    "url": f"https://discoveryprovider.audius.co/v1/tracks/{tid}/stream?app_name=SimpPod",
                                    "mime": "audio/mpeg",
                                    "source": "audius",
                                },
                            )
                        )
                    if candidates:
                        candidates.sort(key=lambda pair: pair[0], reverse=True)
                        return candidates[0][1]
        except Exception:
            pass
        return None

    # Always resolve full-length JioSaavn & Audius streams BEFORE falling back to 30s Apple/Deezer previews
    saavn_hits, audius_hit = await asyncio.gather(
        _search_saavn_full(),
        _search_audius(),
        return_exceptions=True,
    )
    results: list[dict[str, str]] = []
    if isinstance(audius_hit, dict) and audius_hit.get("url"):
        results.append(audius_hit)
    if isinstance(saavn_hits, list) and saavn_hits:
        results.extend(saavn_hits)

    if has_preview:
        if preview_entry:
            results.append(preview_entry)
        if results:
            _FALLBACK_CACHE[cache_key] = (now, results)
        return results

    apple_hits, deezer_res = await asyncio.gather(
        search_itunes_catalog(query, limit=4),
        search_deezer(query, limit=4),
        return_exceptions=True,
    )

    if isinstance(apple_hits, list):
        for tr in apple_hits:
            pu = (tr.get("previewUrl") or "").strip()
            if pu:
                results.append({"url": pu, "mime": "audio/mp4", "source": "apple"})
                break
    if isinstance(deezer_res, dict):
        for tr in deezer_res.get("tracks") or []:
            pu = (tr.get("previewUrl") or "").strip()
            if pu:
                results.append({"url": pu, "mime": "audio/mpeg", "source": "deezer"})
                break
    if not any(x["source"] in ("apple", "deezer") for x in results) and clean_artist:
        for tr in await search_itunes_catalog(clean_title, limit=4):
            pu = (tr.get("previewUrl") or "").strip()
            if pu:
                results.append({"url": pu, "mime": "audio/mp4", "source": "apple"})
                break

    if results:
        _FALLBACK_CACHE[cache_key] = (now, results)
    return results


async def resolve_fallback_audio(
    title: str = "",
    artist: str = "",
    preview_url: str = "",
) -> dict[str, str] | None:
    """Resolve the top-priority fallback audio stream for callers expecting a single match."""
    cands = await resolve_fallback_candidates(title=title, artist=artist, preview_url=preview_url)
    return cands[0] if cands else None
