"""Encrypted authenticated playlist importers for YouTube Music, Spotify, and Apple Music."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import html as html_mod
import json
import re
import secrets
from typing import Any
from urllib.parse import urlencode

import httpx
from ytmusicapi import YTMusic

from . import db, security, ytmusic_service


def _parse_cookie_or_headers(raw: str) -> dict[str, str]:
    text = (raw or "").strip()
    if not text:
        raise ValueError("Paste request headers JSON or Cookie string")
    if text.startswith("{"):
        parsed = json.loads(text)
        if not isinstance(parsed, dict):
            raise ValueError("Headers must be a JSON object")
        headers = {str(k).lower(): str(v) for k, v in parsed.items()}
    else:
        headers = {}
        for line in text.splitlines():
            if ":" in line and not line.strip().lower().startswith("cookie="):
                k, v = line.split(":", 1)
                if k.strip().lower() in ("cookie", "authorization", "x-goog-authuser", "user-agent", "origin"):
                    headers[k.strip().lower()] = v.strip()
        if "cookie" not in headers:
            cookie_val = text.removeprefix("Cookie:").removeprefix("cookie:").strip()
            headers["cookie"] = cookie_val

    if "cookie" not in headers or not headers["cookie"].strip():
        raise ValueError("Cookie header is required for YouTube Music login")
    headers.setdefault("user-agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36")
    headers.setdefault("origin", "https://music.youtube.com")
    headers.setdefault("x-goog-authuser", "0")
    return headers


def _build_ytm_client(creds: dict[str, Any]) -> YTMusic:
    headers = creds.get("headers") or {}
    # ytmusicapi accepts raw JSON auth headers string cleanly
    auth_json = json.dumps(
        {
            "User-Agent": headers.get("user-agent", "Mozilla/5.0"),
            "Accept": "*/*",
            "Accept-Language": "en-US,en;q=0.9",
            "Content-Type": "application/json",
            "X-Goog-AuthUser": headers.get("x-goog-authuser", "0"),
            "Origin": "https://music.youtube.com",
            "Cookie": headers.get("cookie", ""),
        }
    )
    return YTMusic(auth=auth_json)


async def connect_ytmusic(cookie_or_headers: str, account_label: str = "YouTube Music") -> dict[str, Any]:
    headers = _parse_cookie_or_headers(cookie_or_headers)

    def _verify() -> list[dict[str, Any]]:
        ytm = _build_ytm_client({"headers": headers})
        return ytm.get_library_playlists(limit=10) or []

    await asyncio.to_thread(_verify)
    return db.save_service_connection(
        provider="ytmusic",
        creds_obj={"headers": headers},
        account_label=account_label or "YouTube Music",
        auth_mode="encrypted_headers",
        hint_source=headers.get("cookie", ""),
    )


async def fetch_ytmusic_playlists() -> list[dict[str, Any]]:
    conn = db.get_service_connection("ytmusic")
    if not conn:
        raise ValueError("Connect YouTube Music first")

    def _fetch() -> list[dict[str, Any]]:
        ytm = _build_ytm_client(conn["creds"])
        items = ytm.get_library_playlists(limit=50) or []
        out = []
        for p in items:
            pid = str(p.get("playlistId") or "").strip()
            if not pid:
                continue
            out.append(
                {
                    "id": pid,
                    "title": str(p.get("title") or "YouTube Playlist"),
                    "count": p.get("count") or "",
                    "thumbnail": ytmusic_service._pick_thumbnail(p.get("thumbnails")),
                    "provider": "ytmusic",
                }
            )
        return out

    return await asyncio.to_thread(_fetch)


async def import_ytmusic_playlist(playlist_id: str) -> dict[str, Any]:
    conn = db.get_service_connection("ytmusic")
    if not conn:
        raise ValueError("Connect YouTube Music first")

    def _fetch() -> dict[str, Any]:
        ytm = _build_ytm_client(conn["creds"])
        data = ytm.get_playlist(playlist_id, limit=250)
        tracks = []
        for raw in data.get("tracks", []):
            tr = ytmusic_service.normalize_track(raw)
            if tr:
                tracks.append(tr)
        return {
            "name": str(data.get("title") or "YouTube Music Playlist"),
            "tracks": tracks,
            "coverUrl": ytmusic_service._pick_thumbnail(data.get("thumbnails")) or (tracks[0]["thumbnail"] if tracks else ""),
            "provider": "ytmusic",
        }

    return await asyncio.to_thread(_fetch)


# ---------------------------------------------------------------------------
# Spotify OAuth 2.0 PKCE + Encrypted Token / sp_dc Connect
# ---------------------------------------------------------------------------


def build_spotify_pkce_url(client_id: str, redirect_uri: str) -> dict[str, str]:
    cid = security.sanitize_header_value(client_id, max_len=100)
    if not cid:
        raise ValueError("Spotify Client ID is required for OAuth PKCE")
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).decode("ascii").rstrip("=")
    state = secrets.token_urlsafe(32)
    db.save_oauth_state(
        state_id=state,
        provider="spotify",
        payload={"clientId": cid, "verifier": verifier, "redirectUri": redirect_uri},
        ttl_sec=600,
    )
    qs = urlencode(
        {
            "response_type": "code",
            "client_id": cid,
            "scope": "playlist-read-private playlist-read-collaborative user-library-read",
            "redirect_uri": redirect_uri,
            "state": state,
            "code_challenge_method": "S256",
            "code_challenge": challenge,
        }
    )
    return {"authUrl": f"https://accounts.spotify.com/authorize?{qs}", "state": state}


async def complete_spotify_pkce(code: str, state: str) -> dict[str, Any]:
    saved_state = db.pop_oauth_state(state_id=state, provider="spotify")
    if not saved_state:
        raise ValueError("Invalid or expired OAuth state")
    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0)) as client:
        tok_r = await client.post(
            "https://accounts.spotify.com/api/token",
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": saved_state["redirectUri"],
                "client_id": saved_state["clientId"],
                "code_verifier": saved_state["verifier"],
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        if tok_r.status_code != 200:
            raise ValueError(f"Spotify token exchange failed ({tok_r.status_code})")
        tok_data = tok_r.json()
        access_token = str(tok_data.get("access_token") or "")
        if not access_token:
            raise ValueError("Spotify returned empty access token")
        me_r = await client.get(
            "https://api.spotify.com/v1/me",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        me_name = me_r.json().get("display_name") or "Spotify User" if me_r.status_code == 200 else "Spotify User"
    return db.save_service_connection(
        provider="spotify",
        creds_obj={
            "accessToken": access_token,
            "refreshToken": tok_data.get("refresh_token", ""),
            "clientId": saved_state["clientId"],
        },
        account_label=str(me_name),
        auth_mode="oauth_pkce",
        hint_source=access_token,
    )


async def connect_spotify(token_or_cookie: str, account_label: str = "") -> dict[str, Any]:
    raw = (token_or_cookie or "").strip()
    if not raw:
        raise ValueError("Provide a Spotify Access Token or sp_dc cookie")
    access_token = raw
    sp_dc = ""
    mode = "bearer_token"

    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0), follow_redirects=True) as client:
        if raw.startswith("sp_dc=") or ("." not in raw and len(raw) > 40 and not raw.startswith("BQ")):
            sp_dc = raw.removeprefix("sp_dc=").strip()
            mode = "encrypted_cookie"
            tr = await client.get(
                "https://open.spotify.com/get_access_token?reason=transport&productType=web_player",
                headers={"Cookie": f"sp_dc={sp_dc}", "User-Agent": "Mozilla/5.0"},
            )
            if tr.status_code == 200 and tr.json().get("accessToken"):
                access_token = str(tr.json()["accessToken"])
            else:
                raise ValueError("Could not validate sp_dc session cookie with Spotify")

        me = await client.get(
            "https://api.spotify.com/v1/me",
            headers={"Authorization": f"Bearer {access_token}"},
        )
        if me.status_code != 200:
            raise ValueError(f"Spotify login verification failed ({me.status_code})")
        label = account_label.strip() or me.json().get("display_name") or me.json().get("id") or "Spotify Account"

    return db.save_service_connection(
        provider="spotify",
        creds_obj={"accessToken": access_token, "spDc": sp_dc},
        account_label=str(label),
        auth_mode=mode,
        hint_source=access_token,
    )


async def _get_spotify_headers() -> dict[str, str]:
    conn = db.get_service_connection("spotify")
    if not conn:
        raise ValueError("Connect Spotify first")
    creds = conn["creds"]
    token = str(creds.get("accessToken") or "")
    return {"Authorization": f"Bearer {token}"}


async def fetch_spotify_playlists() -> list[dict[str, Any]]:
    headers = await _get_spotify_headers()
    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0)) as client:
        r = await client.get("https://api.spotify.com/v1/me/playlists?limit=50", headers=headers)
        if r.status_code != 200:
            raise ValueError(f"Spotify playlist fetch failed ({r.status_code}); reconnect if token expired")
        items = r.json().get("items") or []
    out = [
        {
            "id": "__liked__",
            "title": "Liked Songs (Spotify)",
            "count": "",
            "thumbnail": "",
            "provider": "spotify",
        }
    ]
    for p in items:
        imgs = p.get("images") or []
        out.append(
            {
                "id": str(p.get("id") or ""),
                "title": str(p.get("name") or "Spotify Playlist"),
                "count": (p.get("tracks") or {}).get("total", ""),
                "thumbnail": imgs[0].get("url", "") if imgs else "",
                "provider": "spotify",
            }
        )
    return out


async def _resolve_tracks_batch(raw_tracks: list[dict[str, Any]]) -> list[dict[str, Any]]:
    sem = asyncio.Semaphore(6)

    async def _resolve_one(item: dict[str, Any]) -> dict[str, Any]:
        async with sem:
            vid = await ytmusic_service.resolve_video_id_for_track(item["title"], item["artist"])
        return {
            "videoId": vid or "",
            "title": item["title"],
            "artist": item["artist"],
            "album": item.get("album", ""),
            "duration": ytmusic_service._format_duration(int(item.get("durationSec") or 0)),
            "durationSec": int(item.get("durationSec") or 0),
            "thumbnail": item.get("thumbnail") or (f"https://i.ytimg.com/vi/{vid}/sddefault.jpg" if vid else ""),
            "source": "ytmusic" if vid else item.get("source", "catalog"),
        }

    return list(await asyncio.gather(*[_resolve_one(t) for t in raw_tracks[:60]]))


async def import_spotify_playlist(playlist_id: str) -> dict[str, Any]:
    headers = await _get_spotify_headers()
    title = "Spotify Playlist"
    cover_url = ""
    raw_items: list[dict[str, Any]] = []

    async with httpx.AsyncClient(timeout=httpx.Timeout(15.0)) as client:
        if playlist_id == "__liked__":
            title = "Liked Songs (Spotify)"
            r = await client.get("https://api.spotify.com/v1/me/tracks?limit=50", headers=headers)
            if r.status_code != 200:
                raise ValueError(f"Could not read Liked Songs ({r.status_code})")
            entries = r.json().get("items") or []
        else:
            if not security.is_safe_identifier(playlist_id):
                raise ValueError("Invalid Spotify playlist ID")
            pr = await client.get(f"https://api.spotify.com/v1/playlists/{playlist_id}", headers=headers)
            if pr.status_code != 200:
                raise ValueError(f"Could not read Spotify playlist ({pr.status_code})")
            pdata = pr.json()
            title = str(pdata.get("name") or title)
            imgs = pdata.get("images") or []
            cover_url = imgs[0].get("url", "") if imgs else ""
            entries = (pdata.get("tracks") or {}).get("items") or []

    for ent in entries:
        tr = ent.get("track") if isinstance(ent, dict) and "track" in ent else ent
        if not isinstance(tr, dict) or not tr.get("name"):
            continue
        artists = ", ".join(a.get("name", "") for a in (tr.get("artists") or []) if a.get("name")) or "Unknown Artist"
        alb = tr.get("album") or {}
        alb_imgs = alb.get("images") or []
        raw_items.append(
            {
                "title": str(tr["name"]),
                "artist": artists,
                "album": str(alb.get("name") or ""),
                "durationSec": int((tr.get("duration_ms") or 0) // 1000),
                "thumbnail": alb_imgs[0].get("url", "") if alb_imgs else cover_url,
                "source": "spotify",
            }
        )

    resolved = await _resolve_tracks_batch(raw_items)
    return {
        "name": title,
        "tracks": resolved,
        "coverUrl": cover_url or (resolved[0]["thumbnail"] if resolved else ""),
        "provider": "spotify",
    }


# ---------------------------------------------------------------------------
# Apple Music (Encrypted Media-User-Token / Library + Public URL Import)
# ---------------------------------------------------------------------------


async def connect_apple_music(
    media_user_token: str,
    developer_token: str = "",
    account_label: str = "Apple Music",
) -> dict[str, Any]:
    mut = security.sanitize_header_value(media_user_token, max_len=2048)
    dev = security.sanitize_header_value(developer_token, max_len=4096)
    if not mut:
        raise ValueError("Apple Music-User-Token is required")
    return db.save_service_connection(
        provider="apple",
        creds_obj={"mediaUserToken": mut, "developerToken": dev},
        account_label=account_label or "Apple Music",
        auth_mode="encrypted_musickit",
        hint_source=mut,
    )


async def fetch_apple_playlists() -> list[dict[str, Any]]:
    conn = db.get_service_connection("apple")
    if not conn:
        raise ValueError("Connect Apple Music first")
    creds = conn["creds"]
    mut = str(creds.get("mediaUserToken") or "")
    dev = str(creds.get("developerToken") or "")
    if not dev:
        raise ValueError("Apple Music Developer Token is needed for private Library listing, or paste any public music.apple.com playlist URL below.")
    headers = {"Authorization": f"Bearer {dev}", "Music-User-Token": mut}
    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0)) as client:
        r = await client.get("https://api.music.apple.com/v1/me/library/playlists?limit=50", headers=headers)
        if r.status_code != 200:
            raise ValueError(f"Apple Music returned HTTP {r.status_code}")
        items = r.json().get("data") or []
    out = []
    for p in items:
        attr = p.get("attributes") or {}
        art_url = ((attr.get("artwork") or {}).get("url") or "").replace("{w}", "600").replace("{h}", "600")
        out.append(
            {
                "id": str(p.get("id") or ""),
                "title": str(attr.get("name") or "Apple Playlist"),
                "count": "",
                "thumbnail": art_url,
                "provider": "apple",
            }
        )
    return out


async def import_apple_playlist(playlist_id_or_url: str) -> dict[str, Any]:
    raw_in = (playlist_id_or_url or "").strip()
    if raw_in.startswith("https://") or raw_in.startswith("http://"):
        safe_url = security.validate_public_https_url(raw_in, allowed_hosts=("music.apple.com",))
        async with httpx.AsyncClient(timeout=httpx.Timeout(15.0), follow_redirects=True) as client:
            r = await client.get(safe_url, headers={"User-Agent": "Mozilla/5.0"})
            if r.status_code != 200:
                raise ValueError(f"Could not fetch Apple Music page ({r.status_code})")
            page = r.text
        title_m = re.search(r"<title[^>]*>([^<]+)</title>", page, re.IGNORECASE)
        pl_title = html_mod.unescape(title_m.group(1).split(" - Apple Music")[0].strip()) if title_m else "Apple Music Playlist"
        # Extract track metadata from Apple Music SSR script JSON / meta tags cleanly
        song_pairs: list[dict[str, Any]] = []
        for m in re.finditer(r'"@type":"MusicRecording","name":"([^"]+)".*?"byArtist":\[\{"@type":"MusicGroup","name":"([^"]+)"', page):
            song_pairs.append({"title": html_mod.unescape(m.group(1)), "artist": html_mod.unescape(m.group(2)), "source": "apple"})
        if not song_pairs:
            # Fallback to JSON-LD or meta tags
            for m in re.finditer(r'class="songs-list-row__song-name[^"]*"[^>]*>([^<]+)<.*?class="songs-list-row__by-line[^"]*"[^>]*>([^<]+)<', page, re.S):
                song_pairs.append({"title": html_mod.unescape(m.group(1).strip()), "artist": html_mod.unescape(m.group(2).strip()), "source": "apple"})
        if not song_pairs:
            raise ValueError("Could not extract tracks from that Apple Music playlist URL (it may be private; use Music-User-Token + Developer Token instead)")
        resolved = await _resolve_tracks_batch(song_pairs)
        return {"name": pl_title, "tracks": resolved, "coverUrl": resolved[0]["thumbnail"] if resolved else "", "provider": "apple"}

    conn = db.get_service_connection("apple")
    if not conn:
        raise ValueError("Connect Apple Music first or paste a public music.apple.com URL")
    creds = conn["creds"]
    mut = str(creds.get("mediaUserToken") or "")
    dev = str(creds.get("developerToken") or "")
    if not dev:
        raise ValueError("Apple Developer Token missing for library playlist ID")
    headers = {"Authorization": f"Bearer {dev}", "Music-User-Token": mut}
    async with httpx.AsyncClient(timeout=httpx.Timeout(12.0)) as client:
        r = await client.get(f"https://api.music.apple.com/v1/me/library/playlists/{playlist_id_or_url}/tracks?limit=100", headers=headers)
        if r.status_code != 200:
            raise ValueError(f"Apple Music tracks error ({r.status_code})")
        items = r.json().get("data") or []
    raw_items = []
    for it in items:
        attr = it.get("attributes") or {}
        art_url = ((attr.get("artwork") or {}).get("url") or "").replace("{w}", "600").replace("{h}", "600")
        raw_items.append(
            {
                "title": str(attr.get("name") or "Untitled"),
                "artist": str(attr.get("artistName") or "Unknown Artist"),
                "album": str(attr.get("albumName") or ""),
                "durationSec": int((attr.get("durationInMillis") or 0) // 1000),
                "thumbnail": art_url,
                "source": "apple",
            }
        )
    resolved = await _resolve_tracks_batch(raw_items)
    return {"name": "Apple Music Playlist", "tracks": resolved, "coverUrl": resolved[0]["thumbnail"] if resolved else "", "provider": "apple"}
