"""SimpPod FastAPI backend: SimpMusic YTM library + audio stream proxy + Open Playlist Sharing + BlazePod UI."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from email.parser import BytesParser
from email.policy import default as email_default_policy
import html
import os
from pathlib import Path
import secrets
import socket
import sys
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import (
    account_import,
    backup_importer,
    broadcast_service,
    crypto_vault,
    db,
    download_service,
    extras_service,
    ml_recommender,
    playlist_sync,
    security,
    sonora_service,
    ytmusic_service,
)

ROOT_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))
FRONTEND_DIR = ROOT_DIR / "frontend"
VIDEOS_DIR = ROOT_DIR / "Videos" if (ROOT_DIR / "Videos").exists() else ROOT_DIR / "videos"
VERSION_FILE = ROOT_DIR / "VERSION"
APP_VERSION = VERSION_FILE.read_text(encoding="utf-8").strip() if VERSION_FILE.exists() else "1.1.0"
GITHUB_REPO = os.environ.get("SIMPPOD_GITHUB_REPO", "findrishu/simppod").strip()


async def _background_ml_and_sync_worker() -> None:
    """Continuously run scikit-learn taste training in the background and refresh synced playlists."""
    tick = 0
    while True:
        try:
            await asyncio.to_thread(ml_recommender.background_train_epoch)
            if tick > 0 and tick % 10 == 0:  # every ~5 mins refresh linked Spotify/YT playlists
                await playlist_sync.refresh_all_synced_playlists()
        except Exception:
            pass
        tick += 1
        await asyncio.sleep(30)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init_db()
    # Vercel Functions are request-driven; a resident worker cannot be relied on
    # to run between invocations. Keep periodic training/sync for desktop runs.
    worker = None
    if os.environ.get("VERCEL") != "1":
        worker = asyncio.create_task(_background_ml_and_sync_worker())
    try:
        yield
    finally:
        if worker is not None:
            worker.cancel()


app = FastAPI(title="SimpPod", description="SimpPod Music Streaming & Studio Audio Player", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|0\.0\.0\.0|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|.*\.vercel\.app)(:\d+)?$",
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "X-Backup-Filename", "X-Backup-Passphrase", "X-Admin-Token"],
)


@app.middleware("http")
async def _owasp_security_middleware(request: Request, call_next):
    path = request.url.path or ""
    client_ip = request.client.host if request.client else "unknown"

    # A01: Cross-origin CSRF protection for state-changing API routes
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and path.startswith("/api/"):
        origin = request.headers.get("origin")
        req_host = request.headers.get("x-forwarded-host") or request.headers.get("host")
        if origin and not security.is_allowed_mutating_origin(origin, req_host):
            security.audit("csrf_blocked", f"{request.method} {path} from {origin}", client_ip, "warn")
            return JSONResponse({"detail": "Cross-origin state mutation blocked"}, status_code=403)

    # A04: Sliding-window rate limit for auth, backup upload, and heavy catalog routes
    if path.startswith("/api/auth/") or path == "/api/playlists/import-backup":
        if not security.check_rate_limit("sensitive", client_ip, limit=30, window_sec=60):
            security.audit("rate_limit", f"{path}", client_ip, "warn")
            return JSONResponse({"detail": "Too many requests; retry shortly"}, status_code=429)

    response = await call_next(request)

    # A05: Security Headers
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin-allow-popups")
    if path in ("/player", "/", "/download") or path.startswith(("/share/", "/listen/")):
        response.headers.setdefault("Content-Security-Policy", security.build_csp_header())
    if path.startswith(("/api/auth/", "/api/security/", "/api/vault/", "/api/admin/")):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate"
    return response


class RadioRequest(BaseModel):
    videoIds: list[str] = Field(default_factory=list)
    limit: int = Field(default=25, ge=5, le=60)


class TrackPayload(BaseModel):
    videoId: str
    title: str
    artist: str = "Unknown Artist"
    album: str = ""
    duration: str = "0:00"
    durationSec: int = 0
    thumbnail: str = ""
    source: str = "ytmusic"


class SharePlaylistRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=100)
    description: str = Field(default="", max_length=300)
    author: str = Field(default="Community", max_length=60)
    coverUrl: str = ""
    tags: list[str] = Field(default_factory=list)
    tracks: list[dict[str, Any]] = Field(default_factory=list)
    isPublic: bool = True
    shareId: str | None = None


class ShareYtPlaylistRequest(BaseModel):
    playlistIdOrUrl: str
    author: str = Field(default="Community", max_length=60)
    isPublic: bool = True


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "app": "SimpPod", "version": APP_VERSION}


def _get_lan_ips() -> list[str]:
    ips: list[str] = []
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        sock.close()
        if ip and not ip.startswith("127."):
            ips.append(ip)
    except Exception:
        pass
    try:
        for ip in socket.gethostbyname_ex(socket.gethostname())[2]:
            if ip and not ip.startswith("127.") and ip not in ips and ":" not in ip:
                ips.append(ip)
    except Exception:
        pass
    return ips[:4]


@app.get("/api/app/info")
async def api_app_info(request: Request) -> dict[str, Any]:
    port = request.url.port or 8000
    lan_urls = [f"http://{ip}:{port}/player" for ip in _get_lan_ips()]
    return {
        "app": "SimpPod",
        "version": APP_VERSION,
        "githubRepo": GITHUB_REPO,
        "lanUrls": lan_urls,
        "platforms": ["windows", "android", "web"],
    }


def _ver_tuple(v: str) -> tuple[int, ...]:
    parts = []
    for x in (v or "").lstrip("vV").split("."):
        digits = "".join(ch for ch in x if ch.isdigit())
        if digits:
            parts.append(int(digits))
    return tuple(parts)


@app.get("/api/app/update-check")
async def api_app_update_check(repo: str = Query("")) -> dict[str, Any]:
    target_repo = (repo or GITHUB_REPO or "findrishu/simppod").strip().strip("/")
    default_dl_base = f"https://github.com/{target_repo}/releases/latest/download"
    base_resp = {
        "currentVersion": APP_VERSION,
        "latestVersion": APP_VERSION,
        "updateAvailable": False,
        "configured": bool(target_repo and "/" in target_repo),
        "releaseUrl": f"https://github.com/{target_repo}/releases",
        "windowsUrl": f"{default_dl_base}/SimpPod-Portable.exe",
        "windowsZipUrl": f"{default_dl_base}/SimpPod-Windows.zip",
        "androidUrl": f"{default_dl_base}/SimpPod-Android.apk",
    }
    if not target_repo or "/" not in target_repo:
        return base_resp

    url = f"https://api.github.com/repos/{target_repo}/releases/latest"
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8.0, connect=5.0), follow_redirects=True) as client:
            resp = await client.get(url, headers={"Accept": "application/vnd.github+json"})
            if resp.status_code == 200:
                data = resp.json()
                latest = str(data.get("tag_name") or APP_VERSION).lstrip("vV")
                assets = {str(a.get("name") or ""): str(a.get("browser_download_url") or "") for a in (data.get("assets") or [])}
                cur_t, lat_t = _ver_tuple(APP_VERSION), _ver_tuple(latest)
                return {
                    **base_resp,
                    "latestVersion": latest,
                    "updateAvailable": lat_t > cur_t if (lat_t and cur_t) else (latest != APP_VERSION),
                    "releaseUrl": data.get("html_url") or base_resp["releaseUrl"],
                    "windowsUrl": assets.get("SimpPod-Portable.exe") or base_resp["windowsUrl"],
                    "windowsZipUrl": assets.get("SimpPod-Windows.zip") or base_resp["windowsZipUrl"],
                    "androidUrl": assets.get("SimpPod-Android.apk") or base_resp["androidUrl"],
                    "notes": (data.get("body") or "")[:400],
                }
            # Fallback to VERSION file on main branch when no tagged Release exists yet
            raw = await client.get(f"https://raw.githubusercontent.com/{target_repo}/main/VERSION")
            if raw.status_code == 200:
                latest = raw.text.strip().lstrip("vV")
                cur_t, lat_t = _ver_tuple(APP_VERSION), _ver_tuple(latest)
                return {
                    **base_resp,
                    "latestVersion": latest or APP_VERSION,
                    "updateAvailable": bool(latest and (lat_t > cur_t if (lat_t and cur_t) else latest != APP_VERSION)),
                }
    except Exception:
        pass
    return base_resp


def _safe_http_url(raw: str) -> str:
    s = (raw or "").strip()
    return s if (s.startswith("https://") or s.startswith("http://")) else ""


def _load_admin_ads_overrides() -> dict[str, Any]:
    raw_enc = db.get_app_setting("admin_ads_config_enc")
    if raw_enc:
        try:
            data = crypto_vault.decrypt_json(raw_enc, context="admin-ads-config")
            if isinstance(data, dict):
                return data
        except Exception:
            pass
    return {}


def _load_site_config() -> dict[str, Any]:
    raw = db.get_app_setting("admin_site_config")
    base = {
        "announcementEnabled": False,
        "announcementText": "",
        "allowOpenSharing": True,
        "allowBroadcastCreation": True,
        "githubRepo": GITHUB_REPO,
    }
    if raw:
        try:
            import json as _j
            parsed = _j.loads(raw)
            if isinstance(parsed, dict):
                base.update(parsed)
        except Exception:
            pass
    return base


@app.get("/api/app/site-config")
async def api_public_site_config() -> dict[str, Any]:
    return _load_site_config()


@app.get("/api/ads/config")
async def api_ads_config() -> dict[str, Any]:
    """Return monetization config for Broadcast & Live Chat ad placements."""
    ov = _load_admin_ads_overrides()
    ad_client = str(ov.get("adClient") if "adClient" in ov else os.environ.get("SIMPPOD_AD_CLIENT", "")).strip()
    slot_lobby = str(ov.get("slotLobby") if "slotLobby" in ov else os.environ.get("SIMPPOD_AD_SLOT_BROADCAST", "")).strip()
    slot_chat = str(ov.get("slotChat") if "slotChat" in ov else os.environ.get("SIMPPOD_AD_SLOT_CHAT", "")).strip() or slot_lobby
    admob_app_id = str(ov.get("admobAppId") if "admobAppId" in ov else os.environ.get("SIMPPOD_ADMOB_APP_ID", "")).strip()
    admob_banner_id = str(ov.get("admobBannerId") if "admobBannerId" in ov else os.environ.get("SIMPPOD_ADMOB_BANNER_ID", "")).strip()
    sponsor_title = str(ov.get("sponsorTitle") if "sponsorTitle" in ov else os.environ.get("SIMPPOD_SPONSOR_TITLE", "")).strip()
    sponsor_text = str(ov.get("sponsorText") if "sponsorText" in ov else os.environ.get("SIMPPOD_SPONSOR_TEXT", "")).strip()
    sponsor_cta = str(ov.get("sponsorCta") if "sponsorCta" in ov else os.environ.get("SIMPPOD_SPONSOR_CTA", "Visit Sponsor")).strip() or "Visit Sponsor"
    sponsor_url = _safe_http_url(str(ov.get("sponsorUrl") if "sponsorUrl" in ov else os.environ.get("SIMPPOD_SPONSOR_URL", "")))
    sponsor_image = _safe_http_url(str(ov.get("sponsorImage") if "sponsorImage" in ov else os.environ.get("SIMPPOD_SPONSOR_IMAGE", "")))
    explicit = os.environ.get("SIMPPOD_ADS_ENABLED", "").strip().lower()

    has_network = bool(ad_client and (slot_lobby or slot_chat))
    has_sponsor = bool(sponsor_title and sponsor_url)
    has_admob = bool(admob_banner_id)
    configured = has_network or has_sponsor or has_admob
    enabled = bool(ov["enabled"]) if "enabled" in ov else (explicit not in ("0", "false", "no", "off"))
    provider = (
        os.environ.get("SIMPPOD_AD_PROVIDER", "").strip().lower()
        or ("adsense" if has_network else "sponsor" if has_sponsor else "admob" if has_admob else "ready")
    )
    return {
        "enabled": enabled,
        "configured": configured,
        "provider": provider,
        "adsense": {"client": ad_client, "slotLobby": slot_lobby, "slotChat": slot_chat} if has_network else None,
        "admob": {"appId": admob_app_id, "bannerId": admob_banner_id} if (admob_app_id or admob_banner_id) else None,
        "sponsor": {
            "title": sponsor_title,
            "text": sponsor_text,
            "cta": sponsor_cta,
            "url": sponsor_url,
            "image": sponsor_image,
        } if has_sponsor else None,
    }


class AdEventReq(BaseModel):
    placement: str = Field(..., min_length=1, max_length=40)
    eventType: str = Field(..., pattern="^(impression|click)$")
    provider: str = Field(default="sponsor", max_length=30)


@app.post("/api/ads/event")
async def api_record_ad_event(body: AdEventReq) -> dict[str, Any]:
    row = db.record_ad_event(body.placement, body.eventType, body.provider)
    return {"ok": True, "metric": row}


@app.get("/api/ads/stats")
async def api_ads_stats() -> dict[str, Any]:
    return {"stats": db.get_ad_stats()}


class AppRatingReq(BaseModel):
    raterId: str = Field(default="", max_length=64)
    stars: int = Field(..., ge=1, le=5)
    name: str = Field(default="Listener", max_length=40)
    comment: str = Field(default="", max_length=240)


@app.get("/api/ratings/summary")
async def api_ratings_summary() -> dict[str, Any]:
    return db.get_rating_summary()


@app.post("/api/ratings")
async def api_submit_rating(body: AppRatingReq) -> dict[str, Any]:
    return db.upsert_app_rating(
        rater_id=body.raterId,
        stars=body.stars,
        name=body.name,
        comment=body.comment,
    )


_ALLOWED_ART_HOSTS = (
    "i.ytimg.com",
    "lh3.googleusercontent.com",
    "yt3.googleusercontent.com",
    "is1-ssl.mzstatic.com",
    "c.saavncdn.com",
    "e-cdns-images.dzcdn.net",
    "i.scdn.co",
)


@app.get("/api/artwork-proxy")
async def api_artwork_proxy(request: Request, url: str = Query(...)) -> Response:
    """Proxy allowlisted album art with CORS headers for Adaptive ambient color sampling."""
    try:
        safe_url = security.validate_public_https_url(url, allowed_hosts=_ALLOWED_ART_HOSTS, allow_http=False)
    except ValueError as exc:
        client_ip = request.client.host if request.client else "unknown"
        security.audit("ssrf_blocked_art", str(exc), client_ip, "warn")
        raise HTTPException(status_code=400, detail="Unsupported artwork host") from exc
    async with httpx.AsyncClient(timeout=httpx.Timeout(6.0)) as client:
        r = await client.get(safe_url)
        if r.status_code != 200:
            raise HTTPException(status_code=404, detail="Artwork unavailable")
        return Response(
            content=r.content,
            media_type=security.sanitize_header_value(r.headers.get("content-type", "image/jpeg"), 64) or "image/jpeg",
            headers={"Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=86400"},
        )


@app.get("/api/home")
async def api_home(response: Response, limit: int = Query(default=6, ge=1, le=12)) -> dict[str, Any]:
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=600"
    return await ytmusic_service.get_home_sections(limit=limit)


@app.get("/api/moods")
async def api_mood_playlists(params: str = Query(""), title: str = Query("")) -> dict[str, Any]:
    return await ytmusic_service.get_mood_browse(params=params, title=title)


@app.get("/api/search")
async def api_search(
    q: str = Query(..., min_length=1),
    filter: str | None = Query(default=None),
    limit: int = Query(default=24, ge=1, le=50),
) -> dict[str, Any]:
    return await ytmusic_service.search_ytmusic(q, filter_type=filter, limit=limit)


@app.get("/api/album/{browse_id}")
async def api_album(browse_id: str) -> dict[str, Any]:
    try:
        return await ytmusic_service.get_album(browse_id)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Album not found: {exc}") from exc


class FollowArtistRequest(BaseModel):
    channelId: str = ""
    name: str
    thumbnail: str = ""
    subscribers: str = ""


def _attach_followed_flag(artist_data: dict[str, Any]) -> dict[str, Any]:
    followed = db.list_followed_artists()
    cid = (artist_data.get("channelId") or "").strip()
    name_low = (artist_data.get("name") or "").strip().lower()
    is_followed = any(
        (cid and f.get("channelId") == cid) or (name_low and f.get("name", "").lower() == name_low)
        for f in followed
    )
    return {**artist_data, "followed": is_followed}


@app.get("/api/artist-resolve")
async def api_artist_resolve(name: str = Query(""), channelId: str = Query("")) -> dict[str, Any]:
    if not name.strip() and not channelId.strip():
        raise HTTPException(status_code=400, detail="Artist name or channelId is required")
    try:
        data = await ytmusic_service.resolve_artist(name=name, channel_id=channelId)
        return _attach_followed_flag(data)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Artist not found: {exc}") from exc


@app.get("/api/artist/{channel_id}")
async def api_artist(channel_id: str, name: str = Query("")) -> dict[str, Any]:
    try:
        data = await ytmusic_service.resolve_artist(name=name, channel_id=channel_id)
        return _attach_followed_flag(data)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Artist not found: {exc}") from exc


@app.get("/api/artists/followed")
async def api_list_followed_artists() -> dict[str, Any]:
    return {
        "artists": db.list_followed_artists(),
        "favArtists": ml_recommender.get_profile().get("favArtists", []),
    }


@app.post("/api/artists/follow")
async def api_follow_artist(body: FollowArtistRequest) -> dict[str, Any]:
    saved = db.follow_artist(
        name=body.name,
        channel_id=body.channelId,
        thumbnail=body.thumbnail,
        subscribers=body.subscribers,
    )
    profile = ml_recommender.sync_followed_artist(saved["name"], follow=True)
    return {
        "artist": saved,
        "followedArtists": db.list_followed_artists(),
        "profile": profile,
    }


@app.post("/api/artists/unfollow")
async def api_unfollow_artist(body: FollowArtistRequest) -> dict[str, Any]:
    ok = db.unfollow_artist(name=body.name, channel_id=body.channelId)
    profile = ml_recommender.sync_followed_artist(body.name, follow=False)
    return {
        "ok": ok,
        "followedArtists": db.list_followed_artists(),
        "profile": profile,
    }


@app.get("/api/yt-playlist/{playlist_id}")
async def api_yt_playlist(playlist_id: str) -> dict[str, Any]:
    try:
        return await ytmusic_service.get_yt_playlist(playlist_id)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Playlist not found: {exc}") from exc


@app.post("/api/radio")
async def api_radio(body: RadioRequest) -> dict[str, Any]:
    if not body.videoIds:
        raise HTTPException(status_code=400, detail="Provide at least one videoId")
    tracks = await ytmusic_service.build_radio(body.videoIds, limit=body.limit)
    return {"tracks": tracks}


@app.post("/api/history")
async def api_record_history(track: TrackPayload) -> dict[str, bool]:
    db.record_play(track.model_dump())
    return {"ok": True}


@app.delete("/api/history")
async def api_clear_history() -> dict[str, Any]:
    removed = db.clear_play_history()
    return {"ok": True, "removed": removed}


@app.get("/api/replay-mix")
async def api_replay_mix(limit: int = Query(default=25, ge=1, le=50)) -> dict[str, Any]:
    return {"tracks": db.get_replay_mix(limit=limit)}


@app.get("/api/sponsorblock/{video_id}")
async def api_sponsorblock(video_id: str) -> dict[str, Any]:
    segments = await extras_service.fetch_sponsorblock(video_id)
    return {"segments": segments}


@app.get("/api/ryd/{video_id}")
async def api_ryd(video_id: str) -> dict[str, Any]:
    return await extras_service.fetch_return_youtube_dislike(video_id)


@app.get("/api/lyrics")
async def api_lyrics(
    title: str = Query(...),
    artist: str = Query(""),
    album: str = Query(""),
    duration: int = Query(0),
    videoId: str = Query(""),
) -> dict[str, Any]:
    lrc = await extras_service.fetch_lrclib_lyrics(title, artist, album, duration)
    if lrc:
        return lrc
    ne = await sonora_service.fetch_netease_lyrics(title, artist)
    if ne:
        lines = extras_service.parse_lrc(ne["lrc"])
        roma_lines = extras_service.parse_lrc(ne["romanized"]) if ne.get("romanized") else []
        if roma_lines and lines:
            roma_map = {round(x["time"], 1): x["text"] for x in roma_lines}
            for ln in lines:
                rt = roma_map.get(round(ln["time"], 1))
                if rt and rt != ln["text"]:
                    ln["romanized"] = rt
        return {
            "synced": bool(lines),
            "lines": lines,
            "plain": ne["lrc"],
            "source": ne["source"],
        }
    if videoId:
        ytm_lrc = await ytmusic_service.get_ytm_lyrics(videoId)
        if ytm_lrc:
            return ytm_lrc
    return {"synced": False, "lines": [], "plain": "", "source": "none"}


class TranslateReq(BaseModel):
    lines: list[str]
    targetLang: str = "en"


@app.post("/api/lyrics/translate")
async def api_lyrics_translate(req: TranslateReq) -> dict[str, Any]:
    translated = await extras_service.translate_lines(req.lines, req.targetLang)
    return {"targetLang": req.targetLang, "translations": translated}


# ---------------------------------------------------------------------------
# Sonora Multi-Provider Library Routes (Deezer, Apple/iTunes, Subsonic)
# ---------------------------------------------------------------------------


class SubsonicQuery(BaseModel):
    serverUrl: str
    username: str
    password: str
    query: str = ""


@app.get("/api/sonora/charts")
async def api_sonora_charts(
    response: Response,
    limit: int = Query(default=16, ge=1, le=30),
    country: str = Query(default="us", min_length=2, max_length=2),
) -> dict[str, Any]:
    response.headers["Cache-Control"] = "public, max-age=300, stale-while-revalidate=600"
    tracks = await sonora_service.get_deezer_charts(limit=limit, country=country)
    return {"tracks": tracks, "country": country.lower()}


@app.get("/api/sonora/search")
async def api_sonora_search(q: str = Query(..., min_length=1)) -> dict[str, Any]:
    import asyncio
    dz, apple, saavn = await asyncio.gather(
        sonora_service.search_deezer(q, limit=14),
        sonora_service.search_itunes_catalog(q, limit=16),
        sonora_service.search_jiosaavn(q, limit=12),
    )
    return {"deezer": dz, "apple": apple, "saavn": saavn}


@app.get("/api/sonora/deezer-album/{album_id}")
async def api_sonora_deezer_album(album_id: str) -> dict[str, Any]:
    try:
        return await sonora_service.get_deezer_album(album_id)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Deezer album not found: {exc}") from exc


@app.get("/api/sonora/resolve-track")
async def api_sonora_resolve_track(title: str = Query(...), artist: str = Query("")) -> dict[str, Any]:
    """Resolve any Deezer/Apple catalog track to a full-length YouTube Music videoId."""
    res = await ytmusic_service.search_ytmusic(f"{title} {artist}".strip(), filter_type="songs", limit=3)
    tracks = res.get("tracks") or []
    if not tracks:
        res = await ytmusic_service.search_ytmusic(f"{title} {artist}".strip(), limit=3)
        tracks = res.get("tracks") or []
    if not tracks:
        raise HTTPException(status_code=404, detail="No playable match found")
    return {"videoId": tracks[0]["videoId"], "matched": tracks[0]}


@app.post("/api/sonora/subsonic")
async def api_sonora_subsonic(body: SubsonicQuery, request: Request) -> dict[str, Any]:
    try:
        from urllib.parse import urlparse
        p = urlparse(body.serverUrl.strip())
        host = (p.hostname or "").lower()
        if p.scheme not in ("http", "https") or host in ("169.254.169.254", "metadata.google.internal"):
            security.audit("ssrf_blocked_subsonic", host, request.client.host if request.client else "", "warn")
            raise ValueError("Invalid or disallowed Subsonic server URL")
        tracks = await sonora_service.fetch_subsonic_tracks(body.serverUrl, body.username, body.password, body.query)
        return {"tracks": tracks}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Subsonic error: {exc}") from exc


@app.get("/api/radio-stations")
async def api_radio_stations(q: str = Query(""), limit: int = Query(30, ge=1, le=60)) -> dict[str, Any]:
    stations = await extras_service.search_radio_stations(q, limit=limit)
    return {"stations": stations}


def _compute_bounded_range(range_header: str | None) -> str:
    """Bound single upstream byte-range fetches to 1 MB so serverless platforms never hit payload caps."""
    if range_header and range_header.lower().startswith("bytes="):
        spec = range_header[6:].strip()
        if "-" in spec:
            s_part, e_part = spec.split("-", 1)
            if s_part.isdigit() and not e_part.strip():
                s_val = int(s_part)
                return f"bytes={s_val}-{s_val + 1048575}"
            if s_part.isdigit() and e_part.strip().isdigit():
                s_val = int(s_part)
                e_val = int(e_part.strip())
                if e_val - s_val > 1572863:
                    e_val = s_val + 1048575
                return f"bytes={s_val}-{e_val}"
    return "bytes=0-1048575"


@app.get("/api/stream/{video_id}")
async def api_stream(
    video_id: str,
    request: Request,
    title: str = Query(""),
    artist: str = Query(""),
    previewUrl: str = Query(""),
    saavnId: str = Query(""),
):
    """Serve offline audio, YouTube stream with Range support, or public catalog fallback."""
    if video_id not in ("fallback", "direct"):
        local_audio = download_service.resolve_local_audio_file(video_id)
        if local_audio:
            local_path, local_mime = local_audio
            return FileResponse(
                local_path,
                media_type=local_mime,
                headers={"Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*"},
            )

    upstream = None
    client = None
    info: dict[str, Any] = {}
    stream_source = "ytmusic"
    last_exc: Exception | None = None
    range_header = request.headers.get("range")

    resolved_vid = video_id
    import time as _t
    yt_bot_cooldown = (
        os.environ.get("VERCEL") == "1"
        and not ytmusic_service.get_ytdlp_cookiefile()
        and _t.time() < ytmusic_service._BOT_BLOCKED_UNTIL
    )
    if resolved_vid == "fallback" and title.strip() and not yt_bot_cooldown:
        try:
            found_vid = await ytmusic_service.resolve_video_id_for_track(title, artist)
            if found_vid:
                resolved_vid = found_vid
        except Exception:
            pass

    if resolved_vid not in ("fallback", "direct") and not yt_bot_cooldown:
        try:
            tried_clients: set[str] = set()
            info = await ytmusic_service.resolve_audio_stream(resolved_vid)
            for _attempt in range(3):
                stream_url = info.get("url")
                if not stream_url:
                    break
                tried_clients.add(str(info.get("player_client") or "default"))
                upstream_headers = {
                    key: value
                    for key, value in (info.get("http_headers") or {}).items()
                    if key.lower() not in {"host", "range"}
                }
                upstream_headers.setdefault("User-Agent", "Mozilla/5.0")
                upstream_headers["Range"] = _compute_bounded_range(range_header)

                client = httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=10.0), follow_redirects=True)
                req = client.build_request("GET", stream_url, headers=upstream_headers)
                upstream = await client.send(req, stream=True)
                if upstream.status_code < 400:
                    break

                await upstream.aclose()
                await client.aclose()
                upstream = None
                client = None
                ytmusic_service.invalidate_cached_stream(resolved_vid)
                remaining = tuple(
                    c for c in ytmusic_service.DEFAULT_PLAYER_CLIENTS
                    if (c or "default") not in tried_clients
                )
                if not remaining:
                    break
                info = await ytmusic_service.resolve_audio_stream(
                    resolved_vid, player_clients=remaining
                )
        except Exception as exc:
            last_exc = exc
            if upstream:
                await upstream.aclose()
            if client:
                await client.aclose()
            upstream = None
            client = None

    # Automatic fallback when YouTube rejects cloud/serverless IP or no videoId was given
    if upstream is None:
        safe_preview = ""
        if previewUrl.strip():
            try:
                safe_preview = security.validate_public_https_url(previewUrl.strip(), allow_http=False)
            except Exception:
                safe_preview = ""
        meta_title, meta_artist = title.strip(), artist.strip()
        if not meta_title and video_id not in ("fallback", "direct"):
            meta_title, meta_artist = await sonora_service.fetch_youtube_oembed_meta(video_id)
        candidates = await sonora_service.resolve_fallback_candidates(
            title=meta_title,
            artist=meta_artist,
            preview_url=safe_preview,
            saavn_id=saavnId,
        )
        if previewUrl and sonora_service.is_allowed_fallback_audio(previewUrl):
            if not any(c.get("url") == previewUrl.strip() for c in candidates):
                pv_mime = "audio/mpeg" if ".mp3" in previewUrl.lower() else "audio/mp4"
                candidates.append({"url": previewUrl.strip(), "mime": pv_mime, "source": "preview-url"})
        for fb in candidates:
            fb_headers = {
                "User-Agent": "Mozilla/5.0",
                "Range": _compute_bounded_range(range_header),
            }
            client = httpx.AsyncClient(timeout=httpx.Timeout(30.0, connect=10.0), follow_redirects=True)
            req = client.build_request("GET", fb["url"], headers=fb_headers)
            fb_resp = await client.send(req, stream=True)
            if fb_resp.status_code < 400:
                upstream = fb_resp
                info = {"mime": fb.get("mime", "audio/mp4")}
                stream_source = f"fallback-{fb.get('source', 'catalog')}"
                break
            await fb_resp.aclose()
            await client.aclose()
            client = None

    if upstream is None or client is None:
        detail = f"Stream extraction failed: {last_exc}" if last_exc else "No playable audio stream found"
        raise HTTPException(status_code=502, detail=detail)

    passthrough = {}
    for h in ("content-type", "content-length", "content-range", "accept-ranges"):
        if h in upstream.headers:
            val = upstream.headers[h]
            if h == "content-type" and val.lower() in ("audio/x-m4p", "audio/x-m4a"):
                val = "audio/mp4"
            passthrough[h.title()] = val
    passthrough.setdefault("Content-Type", info.get("mime", "audio/mp4"))
    passthrough.setdefault("Accept-Ranges", "bytes")
    passthrough["Access-Control-Allow-Origin"] = "*"
    passthrough["X-SimpPod-Stream-Source"] = stream_source

    async def body_iter():
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=65536):
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(body_iter(), status_code=upstream.status_code, headers=passthrough)


# ---------------------------------------------------------------------------
# Self-Training ML Taste & Mood Model + Favorite Artist/Type Filters
# ---------------------------------------------------------------------------


class MlPreferencesRequest(BaseModel):
    favArtists: list[str] | None = None
    favGenres: list[str] | None = None
    activeMood: str | None = None


class MlFeedbackRequest(BaseModel):
    track: dict[str, Any]
    eventType: str = Field(..., pattern="^(play|complete|skip|favorite|dislike)$")
    mood: str = "auto"


class MlRecommendRequest(BaseModel):
    tracks: list[dict[str, Any]] = Field(default_factory=list)
    mood: str = "auto"
    artistFilter: str = ""
    genreFilter: str = ""


@app.get("/api/ml/profile")
async def api_ml_profile() -> dict[str, Any]:
    return ml_recommender.get_profile()


@app.post("/api/ml/preferences")
async def api_ml_preferences(body: MlPreferencesRequest) -> dict[str, Any]:
    return ml_recommender.update_preferences(
        fav_artists=body.favArtists,
        fav_genres=body.favGenres,
        active_mood=body.activeMood,
    )


@app.post("/api/ml/feedback")
async def api_ml_feedback(body: MlFeedbackRequest) -> dict[str, Any]:
    return ml_recommender.train_step(body.track, body.eventType, mood=body.mood)


@app.post("/api/ml/recommend")
async def api_ml_recommend(body: MlRecommendRequest) -> dict[str, Any]:
    ranked = ml_recommender.score_tracks(
        body.tracks,
        mood=body.mood,
        artist_filter=body.artistFilter,
        genre_filter=body.genreFilter,
    )
    return {"tracks": ranked}


@app.get("/api/ml/smart-mix")
async def api_ml_smart_mix(
    mood: str = Query("auto"),
    artist: str = Query(""),
    genre: str = Query(""),
    mode: str = Query("auto"),
) -> dict[str, Any]:
    """Generate a personalized mix from YouTube Music + rank it with the self-trained ML model."""
    profile = ml_recommender.get_profile()
    resolved_mood = profile["detectedMood"] if mood == "auto" else mood
    fav_artists = [a.strip() for a in (profile.get("favArtists") or []) if a.strip()]
    queries: list[str] = []
    artists_used: list[str] = []
    if artist.strip():
        clean_art = artist.strip()
        artists_used.append(clean_art)
        queries.append(f"{clean_art} {resolved_mood if mood != 'auto' else ''} songs".strip())
        queries.append(f"{clean_art} solo hits")
    elif mode == "artists" and fav_artists:
        artists_used = fav_artists[:4]
        for fa in artists_used:
            queries.append(f"{fa} top songs")
    if genre.strip():
        queries.append(f"{genre.strip()} {resolved_mood} music".strip())
    if not queries:
        for fa in fav_artists[:3]:
            artists_used.append(fa)
            queries.append(f"{fa} top songs")
        for fg in (profile.get("favGenres") or [])[:2]:
            queries.append(f"{fg} {resolved_mood} mix")
    if not queries:
        queries.append(f"{resolved_mood} music hits")

    results = await asyncio.gather(
        *[ytmusic_service.search_ytmusic(q, limit=14) for q in queries[:4]],
        return_exceptions=True,
    )
    seen: set[str] = set()
    seen_albums: set[str] = set()
    candidates: list[dict[str, Any]] = []
    albums: list[dict[str, Any]] = []
    for res in results:
        if isinstance(res, dict):
            for tr in res.get("tracks", []):
                vid = tr.get("videoId")
                if vid and vid not in seen:
                    seen.add(vid)
                    candidates.append(tr)
            for al in res.get("albums", []):
                bid = al.get("browseId")
                if bid and bid not in seen_albums:
                    seen_albums.add(bid)
                    albums.append(al)

    ranked = ml_recommender.score_tracks(
        candidates,
        mood=mood,
        artist_filter=artist,
        genre_filter="",  # queries already targeted genre; don't drop valid genre tracks
    )
    if not ranked and candidates:
        ranked = candidates

    # When generating a multi-artist mix, interleave artists so one artist doesn't dominate back-to-back
    if mode == "artists" and not artist.strip() and len(artists_used) > 1 and ranked:
        buckets: dict[str, list[dict[str, Any]]] = {fa.lower(): [] for fa in artists_used}
        rest: list[dict[str, Any]] = []
        for tr in ranked:
            art_low = (tr.get("artist") or "").lower()
            matched_key = next((k for k in buckets if k in art_low), None)
            if matched_key:
                buckets[matched_key].append(tr)
            else:
                rest.append(tr)
        interleaved: list[dict[str, Any]] = []
        while any(buckets.values()):
            for k in list(buckets.keys()):
                if buckets[k]:
                    interleaved.append(buckets[k].pop(0))
        ranked = interleaved + rest

    return {
        "tracks": ranked[:30],
        "albums": albums[:12],
        "profile": profile,
        "mood": resolved_mood,
        "artistsUsed": artists_used,
    }


# ---------------------------------------------------------------------------
# Spotify & YouTube Playlist Sync API
# ---------------------------------------------------------------------------


class SyncPlaylistRequest(BaseModel):
    urlOrId: str = Field(..., min_length=3)


@app.get("/api/playlists/synced")
async def api_list_synced() -> dict[str, Any]:
    return {"playlists": db.list_synced_playlists()}


@app.post("/api/playlists/sync")
async def api_sync_playlist(body: SyncPlaylistRequest) -> dict[str, Any]:
    try:
        pl = await playlist_sync.sync_playlist(body.urlOrId)
        return {"playlist": pl}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not sync playlist: {exc}") from exc


@app.post("/api/playlists/synced/{sync_id}/refresh")
async def api_refresh_synced(sync_id: str) -> dict[str, Any]:
    existing = db.get_synced_playlist(sync_id)
    if not existing:
        raise HTTPException(status_code=404, detail="Synced playlist not found")
    pl = await playlist_sync.sync_playlist(existing["sourceUrl"])
    return {"playlist": pl}


@app.delete("/api/playlists/synced/{sync_id}")
async def api_delete_synced(sync_id: str) -> dict[str, bool]:
    return {"ok": db.delete_synced_playlist(sync_id)}


def _parse_bool_flag(val: Any, default: bool = True) -> bool:
    if val is None:
        return default
    return str(val).strip().lower() not in ("0", "false", "no", "off")


def _extract_upload_payload(content_type: str, body_bytes: bytes, query_params: Any, hdr_filename: str, hdr_pass: str) -> tuple[bytes, str, bool, bool, bool, bool, str]:
    filename = hdr_filename or query_params.get("filename", "")
    include_local = _parse_bool_flag(query_params.get("includeLocal"), True)
    include_liked = _parse_bool_flag(query_params.get("includeLiked"), True)
    include_library = _parse_bool_flag(query_params.get("includeLibrary"), True)
    include_artists = _parse_bool_flag(query_params.get("includeArtists"), True)
    passphrase = hdr_pass or query_params.get("passphrase", "")
    file_bytes = body_bytes

    if "multipart/form-data" in (content_type or "").lower():
        raw_msg = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode("latin-1") + body_bytes
        msg = BytesParser(policy=email_default_policy).parsebytes(raw_msg)
        if msg.is_multipart():
            for part in msg.iter_parts():
                name = part.get_param("name", header="content-disposition")
                payload = part.get_payload(decode=True) or b""
                if name == "file":
                    file_bytes = payload
                    filename = part.get_filename() or filename
                elif name == "includeLocal":
                    include_local = _parse_bool_flag(payload.decode("utf-8", "ignore"), True)
                elif name == "includeLiked":
                    include_liked = _parse_bool_flag(payload.decode("utf-8", "ignore"), True)
                elif name == "includeLibrary":
                    include_library = _parse_bool_flag(payload.decode("utf-8", "ignore"), True)
                elif name == "includeArtists":
                    include_artists = _parse_bool_flag(payload.decode("utf-8", "ignore"), True)
                elif name == "passphrase":
                    passphrase = payload.decode("utf-8", "ignore")
    filename = Path(filename).name if filename else ""
    return file_bytes, filename, include_local, include_liked, include_library, include_artists, passphrase


@app.post("/api/playlists/import-backup")
async def api_import_backup(request: Request) -> dict[str, Any]:
    """Parse playlists, liked songs, and followed artists from a backup archive, DB, or encrypted bundle."""
    raw_body = await request.body()
    if len(raw_body) > backup_importer.MAX_BACKUP_BYTES:
        raise HTTPException(status_code=413, detail="Backup file exceeds 50 MB limit")

    raw, filename, include_local, include_liked, include_library, include_artists, passphrase = _extract_upload_payload(
        request.headers.get("content-type", ""),
        raw_body,
        request.query_params,
        request.headers.get("x-backup-filename", ""),
        request.headers.get("x-backup-passphrase", ""),
    )
    client_ip = request.client.host if request.client else "unknown"
    try:
        parsed = backup_importer.parse_music_backup(
            raw_bytes=raw,
            filename=filename,
            include_local_playlists=include_local,
            include_liked=include_liked,
            include_library_playlists=include_library,
            include_followed_artists=include_artists,
            passphrase=passphrase,
        )
    except Exception as exc:
        security.audit("backup_import_failed", str(exc), client_ip, "warn")
        raise HTTPException(status_code=400, detail=f"Could not read backup file: {exc}") from exc

    if include_artists and parsed.get("followedArtists"):
        for art in parsed["followedArtists"][:20]:
            try:
                saved = db.follow_artist(
                    name=art.get("name", ""),
                    channel_id=art.get("channelId", ""),
                    thumbnail=art.get("thumbnail", ""),
                )
                ml_recommender.sync_followed_artist(saved["name"], follow=True)
            except Exception:
                pass

    security.audit("backup_imported", f"playlists={parsed['stats']['playlistCount']}", client_ip, "info")
    return {
        **parsed,
        "followedArtists": db.list_followed_artists(),
        "profile": ml_recommender.get_profile(),
    }


# ---------------------------------------------------------------------------
# Encrypted Vault Export, Connected Service Logins (YT / Spotify / Apple) & OWASP Status
# ---------------------------------------------------------------------------


class EncryptedExportRequest(BaseModel):
    playlists: list[dict[str, Any]] = Field(default_factory=list)
    passphrase: str = ""


class ConnectYtmRequest(BaseModel):
    cookieOrHeaders: str = Field(..., min_length=6, max_length=16384)
    accountLabel: str = "YouTube Music"


class ConnectSpotifyRequest(BaseModel):
    tokenOrCookie: str = Field(..., min_length=6, max_length=8192)
    accountLabel: str = ""


class SpotifyPkceStartRequest(BaseModel):
    clientId: str = Field(..., min_length=6, max_length=120)
    redirectUri: str = ""


class ConnectAppleRequest(BaseModel):
    mediaUserToken: str = Field(..., min_length=6, max_length=8192)
    developerToken: str = ""
    accountLabel: str = "Apple Music"


class AccountImportRequest(BaseModel):
    playlistIdOrUrl: str = Field(..., min_length=2, max_length=1024)


@app.get("/api/security/status")
async def api_security_status() -> dict[str, Any]:
    conns = db.list_service_connections()
    events = db.list_security_events(limit=12)
    return security.owasp_checklist_summary(crypto_vault.vault_algorithm(), len(conns), events)


@app.post("/api/vault/export-encrypted")
async def api_export_encrypted_vault(body: EncryptedExportRequest, request: Request) -> dict[str, Any]:
    payload = {
        "playlists": body.playlists,
        "artists": db.list_followed_artists(),
        "favGenres": ml_recommender.get_profile().get("favGenres", []),
    }
    envelope = crypto_vault.encrypt_json(payload, context="simppod-export", passphrase=body.passphrase.strip())
    security.audit("vault_exported", f"playlists={len(body.playlists)}", request.client.host if request.client else "", "info")
    return {
        "cipher": crypto_vault.vault_algorithm(),
        "passphraseProtected": bool(body.passphrase.strip()),
        "bundle": envelope,
        "filename": "simppod-library-encrypted.enc",
    }


@app.get("/api/auth/connections")
async def api_auth_connections() -> dict[str, Any]:
    return {
        "cipher": crypto_vault.vault_algorithm(),
        "connections": db.list_service_connections(),
    }


@app.post("/api/auth/connect/ytmusic")
async def api_connect_ytmusic(body: ConnectYtmRequest, request: Request) -> dict[str, Any]:
    ip = request.client.host if request.client else ""
    try:
        conn = await account_import.connect_ytmusic(body.cookieOrHeaders, body.accountLabel)
        security.audit("auth_connect", "ytmusic", ip, "info")
        return {"connection": conn, "connections": db.list_service_connections()}
    except Exception as exc:
        security.audit("auth_connect_failed", f"ytmusic: {exc}", ip, "warn")
        raise HTTPException(status_code=400, detail=f"YouTube Music login failed: {exc}") from exc


@app.post("/api/auth/connect/spotify")
async def api_connect_spotify(body: ConnectSpotifyRequest, request: Request) -> dict[str, Any]:
    ip = request.client.host if request.client else ""
    try:
        conn = await account_import.connect_spotify(body.tokenOrCookie, body.accountLabel)
        security.audit("auth_connect", "spotify", ip, "info")
        return {"connection": conn, "connections": db.list_service_connections()}
    except Exception as exc:
        security.audit("auth_connect_failed", f"spotify: {exc}", ip, "warn")
        raise HTTPException(status_code=400, detail=f"Spotify login failed: {exc}") from exc


@app.post("/api/auth/spotify/pkce-start")
async def api_spotify_pkce_start(body: SpotifyPkceStartRequest, request: Request) -> dict[str, str]:
    base = str(request.base_url).rstrip("/")
    redirect_uri = body.redirectUri.strip() or f"{base}/api/auth/spotify/callback"
    return account_import.build_spotify_pkce_url(body.clientId, redirect_uri)


@app.get("/api/auth/spotify/callback", response_class=HTMLResponse)
async def api_spotify_pkce_callback(
    request: Request,
    code: str = Query(""),
    state: str = Query(""),
    error: str = Query(""),
) -> HTMLResponse:
    ip = request.client.host if request.client else ""
    if error or not code or not state:
        security.audit("oauth_failed", f"spotify: {error or 'missing params'}", ip, "warn")
        return HTMLResponse("<html><body style='background:#09090d;color:#fff;font-family:sans-serif;padding:24px'><h3>Spotify Login Cancelled</h3><script>window.opener&&window.opener.postMessage({type:'simppod_oauth',provider:'spotify',ok:false},window.location.origin);setTimeout(()=>window.close(),1200);</script></body></html>")
    try:
        await account_import.complete_spotify_pkce(code, state)
        security.audit("auth_connect", "spotify_pkce", ip, "info")
        return HTMLResponse("<html><body style='background:#09090d;color:#fff;font-family:sans-serif;padding:24px'><h3>Spotify Connected (Encrypted)</h3><p>Returning to SimpPod…</p><script>window.opener&&window.opener.postMessage({type:'simppod_oauth',provider:'spotify',ok:true},window.location.origin);setTimeout(()=>window.close(),800);</script></body></html>")
    except Exception as exc:
        security.audit("oauth_failed", f"spotify_exchange: {exc}", ip, "warn")
        msg = html.escape(str(exc))
        return HTMLResponse(f"<html><body style='background:#09090d;color:#fff;font-family:sans-serif;padding:24px'><h3>Login Error</h3><p>{msg}</p></body></html>", status_code=400)


@app.post("/api/auth/connect/apple")
async def api_connect_apple(body: ConnectAppleRequest, request: Request) -> dict[str, Any]:
    ip = request.client.host if request.client else ""
    try:
        conn = await account_import.connect_apple_music(body.mediaUserToken, body.developerToken, body.accountLabel)
        security.audit("auth_connect", "apple", ip, "info")
        return {"connection": conn, "connections": db.list_service_connections()}
    except Exception as exc:
        security.audit("auth_connect_failed", f"apple: {exc}", ip, "warn")
        raise HTTPException(status_code=400, detail=f"Apple Music login failed: {exc}") from exc


@app.delete("/api/auth/disconnect/{provider}")
async def api_disconnect_provider(provider: str, request: Request) -> dict[str, Any]:
    ok = db.delete_service_connection(provider)
    security.audit("auth_disconnect", provider, request.client.host if request.client else "", "info")
    return {"ok": ok, "connections": db.list_service_connections()}


@app.get("/api/auth/{provider}/playlists")
async def api_provider_playlists(provider: str) -> dict[str, Any]:
    p = provider.strip().lower()
    try:
        if p == "ytmusic":
            return {"playlists": await account_import.fetch_ytmusic_playlists()}
        if p == "spotify":
            return {"playlists": await account_import.fetch_spotify_playlists()}
        if p == "apple":
            return {"playlists": await account_import.fetch_apple_playlists()}
        raise HTTPException(status_code=404, detail="Unsupported provider")
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Owner Admin Panel API (Encrypted Username + PBKDF2 Password + AEAD Session)
# ---------------------------------------------------------------------------


class AdminAuthRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    passcode: str = Field(..., min_length=4, max_length=128)


def _hash_admin_passcode(passcode: str, salt_hex: str = "") -> str:
    import hashlib
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", passcode.encode("utf-8"), salt, 310_000)
    return f"pbkdf2_sha256$310000${salt.hex()}${dk.hex()}"


def _verify_admin_passcode(passcode: str, stored_hash: str) -> bool:
    import hashlib
    import hmac
    parts = (stored_hash or "").split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
        return False
    rounds = int(parts[1])
    salt = bytes.fromhex(parts[2])
    expected = bytes.fromhex(parts[3])
    cand = hashlib.pbkdf2_hmac("sha256", passcode.encode("utf-8"), salt, rounds)
    return hmac.compare_digest(cand, expected)


def _require_admin_session(request: Request) -> dict[str, Any]:
    import time as _t
    tok = (request.headers.get("x-admin-token") or "").strip()
    if not tok:
        raise HTTPException(status_code=401, detail="Admin authentication required")
    try:
        data = crypto_vault.decrypt_json(tok, context="admin-session")
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired admin session") from exc
    if data.get("role") != "admin" or int(data.get("exp") or 0) < int(_t.time()):
        raise HTTPException(status_code=401, detail="Admin session expired")
    return data


def _load_encrypted_admin_creds() -> dict[str, Any] | None:
    raw_enc = db.get_app_setting("admin_creds_enc")
    if not raw_enc:
        return None
    try:
        return crypto_vault.decrypt_json(raw_enc, context="admin-credentials")
    except Exception:
        return None


@app.get("/api/admin/status")
async def api_admin_status() -> dict[str, Any]:
    env_key = os.environ.get("SIMPPOD_ADMIN_KEY", "").strip()
    env_hash = os.environ.get("SIMPPOD_ADMIN_KEY_HASH", "").strip()
    creds = _load_encrypted_admin_creds()
    return {
        "configured": bool(env_key or env_hash or creds),
        "cipher": crypto_vault.vault_algorithm(),
    }


@app.post("/api/admin/setup")
async def api_admin_setup(body: AdminAuthRequest, request: Request) -> dict[str, Any]:
    import time as _t
    env_key = os.environ.get("SIMPPOD_ADMIN_KEY", "").strip()
    env_hash = os.environ.get("SIMPPOD_ADMIN_KEY_HASH", "").strip()
    if env_key or env_hash or _load_encrypted_admin_creds():
        raise HTTPException(status_code=409, detail="Admin credentials already configured")
    clean_user = security.sanitize_header_value(body.username, 64)
    enc = crypto_vault.encrypt_json(
        {"username": clean_user, "passwordHash": _hash_admin_passcode(body.passcode)},
        context="admin-credentials",
    )
    db.set_app_setting("admin_creds_enc", enc)
    token = crypto_vault.encrypt_json(
        {"role": "admin", "user": clean_user, "exp": int(_t.time()) + 43200},
        context="admin-session",
    )
    security.audit("admin_setup", "Encrypted admin username & password initialized", request.client.host if request.client else "", "info")
    return {"token": token, "configured": True, "username": clean_user}


@app.post("/api/admin/login")
async def api_admin_login(body: AdminAuthRequest, request: Request) -> dict[str, Any]:
    import hmac
    import time as _t
    ip = request.client.host if request.client else ""
    env_key = os.environ.get("SIMPPOD_ADMIN_KEY", "").strip()
    env_hash = os.environ.get("SIMPPOD_ADMIN_KEY_HASH", "").strip()
    env_user = os.environ.get("SIMPPOD_ADMIN_USER", "admin").strip()
    creds = _load_encrypted_admin_creds()
    ok = False
    clean_user = security.sanitize_header_value(body.username, 64)

    if env_hash:
        ok = hmac.compare_digest(clean_user, env_user) and _verify_admin_passcode(body.passcode, env_hash)
    elif env_key:
        ok = hmac.compare_digest(clean_user, env_user) and hmac.compare_digest(body.passcode, env_key)
    elif creds:
        stored_user = str(creds.get("username") or "")
        stored_hash = str(creds.get("passwordHash") or "")
        ok = hmac.compare_digest(clean_user, stored_user) and _verify_admin_passcode(body.passcode, stored_hash)
    else:
        raise HTTPException(status_code=400, detail="Admin credentials not set up yet")

    if not ok:
        security.audit("admin_login_failed", "Invalid admin username or password", ip, "warn")
        raise HTTPException(status_code=401, detail="Invalid admin username or password")

    token = crypto_vault.encrypt_json(
        {"role": "admin", "user": clean_user, "exp": int(_t.time()) + 43200},
        context="admin-session",
    )
    security.audit("admin_login", f"Admin session started ({crypto_vault.mask_secret(clean_user)})", ip, "info")
    return {"token": token, "username": clean_user}


@app.post("/api/admin/update-credentials")
async def api_admin_update_credentials(body: AdminAuthRequest, request: Request) -> dict[str, Any]:
    _require_admin_session(request)
    clean_user = security.sanitize_header_value(body.username, 64)
    enc = crypto_vault.encrypt_json(
        {"username": clean_user, "passwordHash": _hash_admin_passcode(body.passcode)},
        context="admin-credentials",
    )
    db.set_app_setting("admin_creds_enc", enc)
    security.audit("admin_creds_updated", "Admin username & password rotated", request.client.host if request.client else "", "info")
    return {"ok": True, "username": clean_user}


class AdminAdsConfigReq(BaseModel):
    enabled: bool = True
    adClient: str = ""
    slotLobby: str = ""
    slotChat: str = ""
    admobAppId: str = ""
    admobBannerId: str = ""
    sponsorTitle: str = ""
    sponsorText: str = ""
    sponsorCta: str = "Visit Sponsor"
    sponsorUrl: str = ""
    sponsorImage: str = ""


class AdminSiteConfigReq(BaseModel):
    announcementEnabled: bool = False
    announcementText: str = Field(default="", max_length=240)
    allowOpenSharing: bool = True
    allowBroadcastCreation: bool = True
    githubRepo: str = Field(default=GITHUB_REPO, max_length=120)


@app.post("/api/admin/ads")
async def api_admin_save_ads(body: AdminAdsConfigReq, request: Request) -> dict[str, Any]:
    _require_admin_session(request)
    payload = body.model_dump()
    if payload["sponsorUrl"].strip():
        payload["sponsorUrl"] = security.validate_public_https_url(payload["sponsorUrl"].strip(), allow_http=True)
    if payload["sponsorImage"].strip():
        payload["sponsorImage"] = security.validate_public_https_url(payload["sponsorImage"].strip(), allow_http=True)
    enc = crypto_vault.encrypt_json(payload, context="admin-ads-config")
    db.set_app_setting("admin_ads_config_enc", enc)
    security.audit("admin_ads_updated", f"enabled={body.enabled}", request.client.host if request.client else "", "info")
    return {"ok": True, "adsConfig": await api_ads_config()}


@app.post("/api/admin/site-config")
async def api_admin_save_site_config(body: AdminSiteConfigReq, request: Request) -> dict[str, Any]:
    import json as _j
    _require_admin_session(request)
    payload = body.model_dump()
    payload["announcementText"] = security.sanitize_header_value(payload["announcementText"], 240)
    db.set_app_setting("admin_site_config", _j.dumps(payload))
    security.audit("admin_site_config_updated", f"announce={body.announcementEnabled}", request.client.host if request.client else "", "info")
    return {"ok": True, "siteConfig": payload}


@app.get("/api/admin/overview")
async def api_admin_overview(request: Request) -> dict[str, Any]:
    sess = _require_admin_session(request)
    rooms = broadcast_service.list_rooms()
    active_listeners = sum(len(r.get("listeners") or []) for r in rooms)
    stats = db.get_admin_overview_stats()
    return {
        **stats,
        "adminUser": sess.get("user", "Admin"),
        "activeRoomsCount": len(rooms),
        "activeListenersCount": active_listeners,
        "liveRooms": rooms,
        "ratingSummary": db.get_rating_summary(),
        "adStats": db.get_ad_stats(),
        "adsConfig": await api_ads_config(),
        "adsRaw": _load_admin_ads_overrides(),
        "siteConfig": _load_site_config(),
        "mlProfile": ml_recommender.get_profile(),
        "connectedAccounts": db.list_service_connections(),
        "securityStatus": security.owasp_checklist_summary(
            crypto_vault.vault_algorithm(),
            len(db.list_service_connections()),
            db.list_security_events(limit=20),
        ),
    }


@app.post("/api/auth/{provider}/import")
async def api_provider_import(provider: str, body: AccountImportRequest, request: Request) -> dict[str, Any]:
    p = provider.strip().lower()
    try:
        if p == "ytmusic":
            res = await account_import.import_ytmusic_playlist(body.playlistIdOrUrl)
        elif p == "spotify":
            res = await account_import.import_spotify_playlist(body.playlistIdOrUrl)
        elif p == "apple":
            res = await account_import.import_apple_playlist(body.playlistIdOrUrl)
        else:
            raise HTTPException(status_code=404, detail="Unsupported provider")
        security.audit("account_playlist_import", f"{p}: {len(res.get('tracks', []))} tracks", request.client.host if request.client else "", "info")
        return res
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Owner Admin Panel API (Encrypted Username + PBKDF2 Password + AEAD Session)
# ---------------------------------------------------------------------------


class AdminAuthRequest(BaseModel):
    username: str = Field(..., min_length=2, max_length=64)
    passcode: str = Field(..., min_length=4, max_length=128)


def _hash_admin_passcode(passcode: str, salt_hex: str = "") -> str:
    import hashlib
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", passcode.encode("utf-8"), salt, 310_000)
    return f"pbkdf2_sha256$310000${salt.hex()}${dk.hex()}"


def _verify_admin_passcode(passcode: str, stored_hash: str) -> bool:
    import hashlib
    import hmac
    parts = (stored_hash or "").split("$")
    if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
        return False
    rounds = int(parts[1])
    salt = bytes.fromhex(parts[2])
    expected = bytes.fromhex(parts[3])
    cand = hashlib.pbkdf2_hmac("sha256", passcode.encode("utf-8"), salt, rounds)
    return hmac.compare_digest(cand, expected)


def _require_admin_session(request: Request) -> dict[str, Any]:
    import time as _t
    tok = (request.headers.get("x-admin-token") or "").strip()
    if not tok:
        raise HTTPException(status_code=401, detail="Admin authentication required")
    try:
        data = crypto_vault.decrypt_json(tok, context="admin-session")
    except Exception as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired admin session") from exc
    if data.get("role") != "admin" or int(data.get("exp") or 0) < int(_t.time()):
        raise HTTPException(status_code=401, detail="Admin session expired")
    return data


def _load_encrypted_admin_creds() -> dict[str, Any] | None:
    raw_enc = db.get_app_setting("admin_creds_enc")
    if not raw_enc:
        return None
    try:
        return crypto_vault.decrypt_json(raw_enc, context="admin-credentials")
    except Exception:
        return None


@app.get("/api/admin/status")
async def api_admin_status() -> dict[str, Any]:
    env_key = os.environ.get("SIMPPOD_ADMIN_KEY", "").strip()
    env_hash = os.environ.get("SIMPPOD_ADMIN_KEY_HASH", "").strip()
    creds = _load_encrypted_admin_creds()
    return {
        "configured": bool(env_key or env_hash or creds),
        "cipher": crypto_vault.vault_algorithm(),
    }


@app.post("/api/admin/setup")
async def api_admin_setup(body: AdminAuthRequest, request: Request) -> dict[str, Any]:
    import time as _t
    env_key = os.environ.get("SIMPPOD_ADMIN_KEY", "").strip()
    env_hash = os.environ.get("SIMPPOD_ADMIN_KEY_HASH", "").strip()
    if env_key or env_hash or _load_encrypted_admin_creds():
        raise HTTPException(status_code=409, detail="Admin credentials already configured")
    clean_user = security.sanitize_header_value(body.username, 64)
    enc = crypto_vault.encrypt_json(
        {"username": clean_user, "passwordHash": _hash_admin_passcode(body.passcode)},
        context="admin-credentials",
    )
    db.set_app_setting("admin_creds_enc", enc)
    token = crypto_vault.encrypt_json(
        {"role": "admin", "user": clean_user, "exp": int(_t.time()) + 43200},
        context="admin-session",
    )
    security.audit("admin_setup", "Encrypted admin username & password initialized", request.client.host if request.client else "", "info")
    return {"token": token, "configured": True, "username": clean_user}


@app.post("/api/admin/login")
async def api_admin_login(body: AdminAuthRequest, request: Request) -> dict[str, Any]:
    import hmac
    import time as _t
    ip = request.client.host if request.client else ""
    env_key = os.environ.get("SIMPPOD_ADMIN_KEY", "").strip()
    env_hash = os.environ.get("SIMPPOD_ADMIN_KEY_HASH", "").strip()
    env_user = os.environ.get("SIMPPOD_ADMIN_USER", "admin").strip()
    creds = _load_encrypted_admin_creds()
    ok = False
    clean_user = security.sanitize_header_value(body.username, 64)

    if env_hash:
        ok = hmac.compare_digest(clean_user, env_user) and _verify_admin_passcode(body.passcode, env_hash)
    elif env_key:
        ok = hmac.compare_digest(clean_user, env_user) and hmac.compare_digest(body.passcode, env_key)
    elif creds:
        stored_user = str(creds.get("username") or "")
        stored_hash = str(creds.get("passwordHash") or "")
        ok = hmac.compare_digest(clean_user, stored_user) and _verify_admin_passcode(body.passcode, stored_hash)
    else:
        raise HTTPException(status_code=400, detail="Admin credentials not set up yet")

    if not ok:
        security.audit("admin_login_failed", "Invalid admin username or password", ip, "warn")
        raise HTTPException(status_code=401, detail="Invalid admin username or password")

    token = crypto_vault.encrypt_json(
        {"role": "admin", "user": clean_user, "exp": int(_t.time()) + 43200},
        context="admin-session",
    )
    security.audit("admin_login", f"Admin session started ({crypto_vault.mask_secret(clean_user)})", ip, "info")
    return {"token": token, "username": clean_user}


@app.post("/api/admin/update-credentials")
async def api_admin_update_credentials(body: AdminAuthRequest, request: Request) -> dict[str, Any]:
    _require_admin_session(request)
    clean_user = security.sanitize_header_value(body.username, 64)
    enc = crypto_vault.encrypt_json(
        {"username": clean_user, "passwordHash": _hash_admin_passcode(body.passcode)},
        context="admin-credentials",
    )
    db.set_app_setting("admin_creds_enc", enc)
    security.audit("admin_creds_updated", "Admin username & password rotated", request.client.host if request.client else "", "info")
    return {"ok": True, "username": clean_user}


class AdminAdsConfigReq(BaseModel):
    enabled: bool = True
    adClient: str = ""
    slotLobby: str = ""
    slotChat: str = ""
    admobAppId: str = ""
    admobBannerId: str = ""
    sponsorTitle: str = ""
    sponsorText: str = ""
    sponsorCta: str = "Visit Sponsor"
    sponsorUrl: str = ""
    sponsorImage: str = ""


class AdminSiteConfigReq(BaseModel):
    announcementEnabled: bool = False
    announcementText: str = Field(default="", max_length=240)
    allowOpenSharing: bool = True
    allowBroadcastCreation: bool = True
    githubRepo: str = Field(default=GITHUB_REPO, max_length=120)


@app.post("/api/admin/ads")
async def api_admin_save_ads(body: AdminAdsConfigReq, request: Request) -> dict[str, Any]:
    _require_admin_session(request)
    payload = body.model_dump()
    if payload["sponsorUrl"].strip():
        payload["sponsorUrl"] = security.validate_public_https_url(payload["sponsorUrl"].strip(), allow_http=True)
    if payload["sponsorImage"].strip():
        payload["sponsorImage"] = security.validate_public_https_url(payload["sponsorImage"].strip(), allow_http=True)
    enc = crypto_vault.encrypt_json(payload, context="admin-ads-config")
    db.set_app_setting("admin_ads_config_enc", enc)
    security.audit("admin_ads_updated", f"enabled={body.enabled}", request.client.host if request.client else "", "info")
    return {"ok": True, "adsConfig": await api_ads_config()}


@app.post("/api/admin/site-config")
async def api_admin_save_site_config(body: AdminSiteConfigReq, request: Request) -> dict[str, Any]:
    import json as _j
    _require_admin_session(request)
    payload = body.model_dump()
    payload["announcementText"] = security.sanitize_header_value(payload["announcementText"], 240)
    db.set_app_setting("admin_site_config", _j.dumps(payload))
    security.audit("admin_site_config_updated", f"announce={body.announcementEnabled}", request.client.host if request.client else "", "info")
    return {"ok": True, "siteConfig": payload}


@app.get("/api/admin/overview")
async def api_admin_overview(request: Request) -> dict[str, Any]:
    sess = _require_admin_session(request)
    rooms = broadcast_service.list_rooms()
    active_listeners = sum(len(r.get("listeners") or []) for r in rooms)
    stats = db.get_admin_overview_stats()
    return {
        **stats,
        "adminUser": sess.get("user", "Admin"),
        "activeRoomsCount": len(rooms),
        "activeListenersCount": active_listeners,
        "liveRooms": rooms,
        "ratingSummary": db.get_rating_summary(),
        "adStats": db.get_ad_stats(),
        "adsConfig": await api_ads_config(),
        "adsRaw": _load_admin_ads_overrides(),
        "siteConfig": _load_site_config(),
        "mlProfile": ml_recommender.get_profile(),
        "connectedAccounts": db.list_service_connections(),
        "securityStatus": security.owasp_checklist_summary(
            crypto_vault.vault_algorithm(),
            len(db.list_service_connections()),
            db.list_security_events(limit=20),
        ),
    }


# ---------------------------------------------------------------------------
# Offline Downloads API (Local Audio + Cached Artwork)
# ---------------------------------------------------------------------------


class OfflineDownloadRequest(BaseModel):
    videoId: str = ""
    title: str
    artist: str = "Unknown Artist"
    album: str = ""
    duration: str = "0:00"
    durationSec: int = 0
    thumbnail: str = ""


@app.get("/api/offline/tracks")
async def api_list_offline() -> dict[str, Any]:
    tracks = db.list_offline_tracks()
    total_bytes = sum(int(t.get("fileSize") or 0) for t in tracks)
    return {"tracks": tracks, "totalBytes": total_bytes}


@app.post("/api/offline/download")
async def api_download_offline(body: OfflineDownloadRequest) -> dict[str, Any]:
    payload = body.model_dump()
    if not payload.get("videoId"):
        q = f"{payload['title']} {payload['artist']}".strip()
        hits = await ytmusic_service.search_ytmusic(q, filter_type="songs", limit=1)
        songs = hits.get("tracks") or []
        if not songs or not songs[0].get("videoId"):
            raise HTTPException(status_code=404, detail="Could not resolve track for offline download")
        payload["videoId"] = songs[0]["videoId"]
        payload["thumbnail"] = payload.get("thumbnail") or songs[0].get("thumbnail") or ""
        payload["durationSec"] = payload.get("durationSec") or songs[0].get("durationSec") or 0
        payload["duration"] = payload.get("duration") or songs[0].get("duration") or "0:00"
    try:
        saved = await download_service.download_track_offline(payload)
        return {"track": saved}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Offline download failed: {exc}") from exc


@app.get("/api/offline/cover/{video_id}")
async def api_offline_cover(video_id: str):
    cover = download_service.resolve_local_cover_file(video_id)
    if not cover:
        raise HTTPException(status_code=404, detail="Offline cover not found")
    return FileResponse(cover, media_type="image/jpeg")


@app.delete("/api/offline/{video_id}")
async def api_delete_offline(video_id: str) -> dict[str, bool]:
    return {"ok": download_service.remove_offline_track(video_id)}


# ---------------------------------------------------------------------------
# Open Playlist Sharing API
# ---------------------------------------------------------------------------


@app.get("/api/playlists/shared")
async def api_list_shared_playlists(q: str = Query(""), limit: int = Query(50, ge=1, le=100)) -> dict[str, Any]:
    return {"playlists": db.list_shared_playlists(query=q, limit=limit)}


@app.post("/api/playlists/share")
async def api_share_playlist(body: SharePlaylistRequest) -> dict[str, Any]:
    playlist = db.create_shared_playlist(
        title=body.title,
        tracks=body.tracks,
        description=body.description,
        author=body.author,
        cover_url=body.coverUrl,
        tags=body.tags,
        is_public=body.isPublic,
        share_id=body.shareId,
    )
    return {"playlist": playlist}


@app.post("/api/playlists/share-yt")
async def api_share_yt_playlist(body: ShareYtPlaylistRequest) -> dict[str, Any]:
    try:
        yt_pl = await ytmusic_service.get_yt_playlist(body.playlistIdOrUrl)
    except Exception as exc:
        raise HTTPException(status_code=404, detail=f"Could not import YouTube playlist: {exc}") from exc
    playlist = db.create_shared_playlist(
        title=yt_pl["title"],
        tracks=yt_pl["tracks"],
        description=yt_pl["description"],
        author=body.author or yt_pl["author"] or "Community",
        cover_url=yt_pl["thumbnail"],
        tags=["YouTube Music", "Imported"],
        is_public=body.isPublic,
    )
    return {"playlist": playlist}


@app.get("/api/playlists/shared/{share_id}")
async def api_get_shared_playlist(share_id: str, play: bool = Query(False)) -> dict[str, Any]:
    pl = db.get_shared_playlist(share_id, increment_plays=play)
    if not pl:
        raise HTTPException(status_code=404, detail="Shared playlist not found")
    return {"playlist": pl}


@app.post("/api/playlists/shared/{share_id}/append")
async def api_append_shared_playlist(share_id: str, track: TrackPayload) -> dict[str, Any]:
    pl = db.append_to_shared_playlist(share_id, track.model_dump())
    if not pl:
        raise HTTPException(status_code=404, detail="Shared playlist not found")
    return {"playlist": pl}


@app.post("/api/playlists/shared/{share_id}/like")
async def api_like_shared_playlist(share_id: str) -> dict[str, Any]:
    pl = db.like_shared_playlist(share_id)
    if not pl:
        raise HTTPException(status_code=404, detail="Shared playlist not found")
    return {"playlist": pl}


# ---------------------------------------------------------------------------
# Broadcast Live Listen-Together Rooms + Real-Time Chat (WebSocket + REST)
# ---------------------------------------------------------------------------


class BroadcastCreateReq(BaseModel):
    title: str = Field(default="Live Listening Party", max_length=80)
    hostName: str = Field(default="Host", max_length=40)
    currentTrack: dict[str, Any] | None = None
    isPlaying: bool = False
    positionSec: float = 0.0
    queue: list[dict[str, Any]] = Field(default_factory=list)


class BroadcastSyncReq(BaseModel):
    currentTrack: dict[str, Any] | None = None
    isPlaying: bool | None = None
    positionSec: float | None = None
    queue: list[dict[str, Any]] | None = None


class BroadcastChatReq(BaseModel):
    sender: str = Field(default="Listener", max_length=40)
    text: str = Field(..., min_length=1, max_length=500)


class BroadcastJoinReq(BaseModel):
    listenerName: str = Field(default="Listener", max_length=40)
    bootstrap: dict[str, Any] | None = None


@app.get("/api/broadcast/rooms")
async def api_list_broadcast_rooms() -> dict[str, Any]:
    return {"rooms": broadcast_service.list_rooms()}


@app.post("/api/broadcast/rooms")
async def api_create_broadcast_room(body: BroadcastCreateReq) -> dict[str, Any]:
    room = broadcast_service.create_room(
        title=body.title,
        host_name=body.hostName,
        current_track=body.currentTrack,
        is_playing=body.isPlaying,
        position_sec=body.positionSec,
        queue=body.queue,
    )
    return {"room": room}


@app.get("/api/broadcast/rooms/{room_id}")
async def api_get_broadcast_room(room_id: str) -> dict[str, Any]:
    room = broadcast_service.get_room(room_id)
    if not room:
        raise HTTPException(status_code=404, detail="Broadcast room not found")
    return {"room": room.to_snapshot()}


@app.post("/api/broadcast/rooms/{room_id}/join")
async def api_join_broadcast_room(room_id: str, body: BroadcastJoinReq) -> dict[str, Any]:
    snap = broadcast_service.join_room_http(
        room_id,
        listener_name=body.listenerName,
        bootstrap=body.bootstrap,
    )
    if not snap:
        raise HTTPException(status_code=404, detail="Broadcast room not found")
    return {"room": snap}


@app.delete("/api/broadcast/rooms/{room_id}")
async def api_delete_broadcast_room(room_id: str) -> dict[str, Any]:
    room = broadcast_service.get_room(room_id)
    if not room:
        raise HTTPException(status_code=404, detail="Broadcast room not found")
    await broadcast_service.broadcast_event(room.room_id, {"type": "room_closed", "roomId": room.room_id})
    for ws in list(room.sockets.values()):
        try:
            await ws.close(code=1000)
        except Exception:
            pass
    broadcast_service.delete_room(room.room_id)
    return {"ok": True, "roomId": room.room_id}


@app.post("/api/broadcast/rooms/{room_id}/sync")
async def api_sync_broadcast_room(room_id: str, body: BroadcastSyncReq) -> dict[str, Any]:
    snap = broadcast_service.sync_room_state(
        room_id,
        current_track=body.currentTrack,
        is_playing=body.isPlaying,
        position_sec=body.positionSec,
        queue=body.queue,
    )
    if not snap:
        raise HTTPException(status_code=404, detail="Broadcast room not found")
    await broadcast_service.broadcast_event(room_id, {"type": "state_update", "room": snap})
    return {"room": snap}


@app.post("/api/broadcast/rooms/{room_id}/chat")
async def api_post_broadcast_chat(room_id: str, body: BroadcastChatReq) -> dict[str, Any]:
    msg = broadcast_service.add_chat_message(room_id, body.sender, body.text)
    if not msg:
        raise HTTPException(status_code=404, detail="Broadcast room not found")
    await broadcast_service.broadcast_event(room_id, {"type": "chat_message", "message": msg})
    return {"message": msg}


@app.websocket("/ws/broadcast/{room_id}")
async def ws_broadcast_room(websocket: WebSocket, room_id: str) -> None:
    room = broadcast_service.get_room(room_id)
    if not room:
        await websocket.close(code=4004)
        return
    await websocket.accept()
    name = (websocket.query_params.get("name") or "Listener").strip()[:40]
    client_id = secrets.token_hex(4)
    broadcast_service.register_socket(room_id, client_id, name, websocket)
    join_msg = broadcast_service.add_chat_message(room_id, "System", f"{name} joined the broadcast", is_system=True)
    await websocket.send_json({"type": "room_state", "room": room.to_snapshot(), "clientId": client_id})
    await broadcast_service.broadcast_event(
        room_id,
        {"type": "listeners_update", "room": room.to_snapshot(), "message": join_msg},
        exclude_client=client_id,
    )
    try:
        while True:
            data = await websocket.receive_json()
            ev_type = data.get("type")
            if ev_type == "sync_state":
                snap = broadcast_service.sync_room_state(
                    room_id,
                    current_track=data.get("currentTrack"),
                    is_playing=data.get("isPlaying"),
                    position_sec=data.get("positionSec"),
                    queue=data.get("queue"),
                )
                if snap:
                    await broadcast_service.broadcast_event(
                        room_id,
                        {"type": "state_update", "room": snap},
                        exclude_client=client_id,
                    )
            elif ev_type == "chat":
                msg = broadcast_service.add_chat_message(room_id, name, str(data.get("text") or ""))
                if msg:
                    await broadcast_service.broadcast_event(room_id, {"type": "chat_message", "message": msg})
            elif ev_type == "reaction":
                emoji = str(data.get("emoji") or "🔥")[:8]
                await broadcast_service.broadcast_event(
                    room_id,
                    {"type": "reaction", "sender": name, "emoji": emoji},
                )
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        left_name = broadcast_service.unregister_socket(room_id, client_id) or name
        left_msg = broadcast_service.add_chat_message(room_id, "System", f"{left_name} left", is_system=True)
        await broadcast_service.broadcast_event(
            room_id,
            {"type": "listeners_update", "room": room.to_snapshot(), "message": left_msg},
        )


# ---------------------------------------------------------------------------
# Static Frontend, PWA & SEO Routes
# ---------------------------------------------------------------------------

if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")
if VIDEOS_DIR.exists():
    app.mount("/videos", StaticFiles(directory=str(VIDEOS_DIR)), name="videos")


@app.get("/manifest.webmanifest")
async def pwa_manifest() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "manifest.webmanifest", media_type="application/manifest+json")


@app.get("/favicon.ico")
async def favicon_ico() -> Response:
    ico = FRONTEND_DIR / "assets" / "simppod.ico"
    if ico.exists():
        return FileResponse(ico, media_type="image/x-icon")
    return Response(status_code=404)


@app.get("/sw.js")
async def pwa_service_worker() -> FileResponse:
    return FileResponse(FRONTEND_DIR / "sw.js", media_type="application/javascript")


@app.get("/robots.txt", response_class=PlainTextResponse)
async def seo_robots(request: Request) -> str:
    base = str(request.base_url).rstrip("/")
    return f"User-agent: *\nAllow: /\nAllow: /player\nAllow: /download\nAllow: /share/\nAllow: /listen/\nDisallow: /api/\nDisallow: /ws/\nDisallow: /admin\nSitemap: {base}/sitemap.xml\n"


@app.get("/sitemap.xml")
async def seo_sitemap(request: Request) -> Response:
    base = str(request.base_url).rstrip("/")
    urls = [f"{base}/", f"{base}/player", f"{base}/download"]
    try:
        for pl in db.list_shared_playlists(limit=50):
            urls.append(f"{base}/share/{pl['shareId']}")
        for rm in broadcast_service.list_rooms():
            urls.append(f"{base}/listen/{rm['roomId']}")
    except Exception:
        pass
    items = "".join(f"<url><loc>{html.escape(u)}</loc><changefreq>daily</changefreq></url>" for u in urls)
    xml = f'<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.com/schemas/sitemap/0.9">{items}</urlset>'
    return Response(content=xml, media_type="application/xml")


def _render_seo_html(request: Request, title: str, description: str, image: str = "") -> Response:
    index_path = FRONTEND_DIR / "index.html"
    if not index_path.exists():
        return JSONResponse({"error": "Frontend not built yet"}, status_code=404)
    raw = index_path.read_text(encoding="utf-8")
    url = html.escape(str(request.url))
    t_esc = html.escape(title)
    d_esc = html.escape(description)
    img_url = image or f"{str(request.base_url).rstrip('/')}/static/assets/simppod-logo.png"
    img_esc = html.escape(img_url)
    og_img = f'<meta property="og:image" content="{img_esc}" />\n  <meta name="twitter:image" content="{img_esc}" />'
    raw = raw.replace("<title>SimpPod — Apple Music Style Player</title>", f"<title>{t_esc}</title>")
    raw = raw.replace("__SEO_URL__", url).replace("__SEO_TITLE__", t_esc).replace("__SEO_DESC__", d_esc).replace("__SEO_IMAGE_META__", og_img)
    return HTMLResponse(content=raw)


@app.get("/")
@app.get("/download")
async def serve_download_page() -> Response:
    dl_path = FRONTEND_DIR / "download.html"
    if dl_path.exists():
        return FileResponse(dl_path, media_type="text/html")
    return JSONResponse({"error": "Download page not found"}, status_code=404)


@app.get("/player")
async def serve_app(request: Request) -> Response:
    return _render_seo_html(
        request,
        "SimpPod — Music Streaming, Live Broadcast & Studio Audio Player",
        "Stream songs, download tracks offline, sync public playlists, tune Studio Audio EQ, and listen together live with real-time chat.",
    )


@app.get("/admin")
async def serve_admin(request: Request) -> Response:
    return _render_seo_html(
        request,
        "SimpPod Admin Panel",
        "Encrypted owner dashboard for SimpPod live monitoring & security.",
    )


@app.get("/share/{share_id}")
async def serve_share(share_id: str, request: Request) -> Response:
    pl = db.get_shared_playlist(share_id)
    if pl:
        return _render_seo_html(
            request,
            f"{pl['title']} — Shared Playlist on SimpPod",
            f"Listen to '{pl['title']}' by {pl.get('author', 'Community')} ({pl.get('trackCount', 0)} tracks) on SimpPod.",
            pl.get("coverUrl") or "",
        )
    return _render_seo_html(request, "Shared Playlist — SimpPod", "Open collaborative music playlist on SimpPod.")


@app.get("/listen/{room_id}")
async def serve_broadcast_room(room_id: str, request: Request) -> Response:
    room = broadcast_service.get_room(room_id)
    if room:
        snap = room.to_snapshot()
        tr = snap.get("currentTrack") or {}
        return _render_seo_html(
            request,
            f"{snap['title']} — Live Broadcast on SimpPod",
            f"Join {snap['hostName']}'s live listening party ({snap['listenerCount']} listening) and chat in real time.",
            tr.get("thumbnail") or "",
        )
    return _render_seo_html(request, "Live Broadcast — SimpPod", "Listen to music together with real-time chat on SimpPod.")
