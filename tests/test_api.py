"""API and persistence tests for SimpPod."""

from __future__ import annotations

import asyncio
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from unittest.mock import AsyncMock

import httpx
from fastapi.testclient import TestClient

from backend import broadcast_service, db, download_service, extras_service, ml_recommender, playlist_sync, ytmusic_service
from backend.main import app


class SimpPodApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._orig_db = db.DB_PATH
        db.DB_PATH = Path(self._tmp.name) / "test_simppod.db"
        db.init_db()
        self.client = TestClient(app)

    def tearDown(self) -> None:
        broadcast_service._ROOMS.clear()
        db.DB_PATH = self._orig_db
        self._tmp.cleanup()

    def test_health_and_frontend(self) -> None:
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")

        page = self.client.get("/player")
        self.assertEqual(page.status_code, 200)
        self.assertIn("SimpPod", page.text)
        self.assertIn("react.production.min.js", page.text)
        self.assertIn("gsap.min.js", page.text)

        home_site = self.client.get("/")
        dl_site = self.client.get("/download")
        self.assertEqual(home_site.status_code, 200)
        self.assertEqual(dl_site.status_code, 200)
        self.assertIn("SimpPod-Portable.exe", dl_site.text)
        self.assertIn("SimpPod-Android.apk", dl_site.text)
        self.assertIn("openLivePreview", dl_site.text)
        self.assertIn("simppod-demo.webp", dl_site.text)

        vg = self.client.get("/videos/theme-goldfish.mp4", headers={"Range": "bytes=0-1023"})
        self.assertIn(vg.status_code, (200, 206))
        vv = self.client.get("/videos/theme-verdant.mp4", headers={"Range": "bytes=0-1023"})
        self.assertIn(vv.status_code, (200, 206))

    def test_ml_self_training_and_filters(self) -> None:
        pref = self.client.post(
            "/api/ml/preferences",
            json={"favArtists": ["Daft Punk"], "favGenres": ["Electronic"], "activeMood": "chill"},
        )
        self.assertEqual(pref.status_code, 200)
        self.assertIn("Daft Punk", pref.json()["favArtists"])

        track = {
            "videoId": "khnokW3Mw24",
            "title": "Instant Crush",
            "artist": "Daft Punk",
            "album": "Random Access Memories",
            "durationSec": 337,
        }
        fb = self.client.post("/api/ml/feedback", json={"track": track, "eventType": "favorite", "mood": "chill"})
        self.assertEqual(fb.status_code, 200)
        self.assertGreaterEqual(fb.json()["steps"], 2)

        other = {
            "videoId": "other1",
            "title": "Random Song",
            "artist": "Unknown Band",
            "durationSec": 180,
        }
        ranked = self.client.post(
            "/api/ml/recommend",
            json={"tracks": [other, track], "mood": "chill", "artistFilter": "", "genreFilter": ""},
        )
        self.assertEqual(ranked.status_code, 200)
        self.assertEqual(ranked.json()["tracks"][0]["videoId"], "khnokW3Mw24")

        filtered = self.client.post(
            "/api/ml/recommend",
            json={"tracks": [other, track], "mood": "chill", "artistFilter": "Daft Punk", "genreFilter": ""},
        )
        self.assertEqual(len(filtered.json()["tracks"]), 1)

    def test_subsonic_validation(self) -> None:
        r = self.client.post(
            "/api/sonora/subsonic",
            json={"serverUrl": "ftp://bad", "username": "u", "password": "p", "query": ""},
        )
        self.assertEqual(r.status_code, 400)

    def test_audio_stream_preserves_single_valid_content_type(self) -> None:
        transport = httpx.MockTransport(
            lambda _request: httpx.Response(
                206,
                headers={
                    "Content-Type": "audio/mp4",
                    "Content-Length": "12",
                    "Content-Range": "bytes 0-11/100",
                    "Accept-Ranges": "bytes",
                },
                content=b"test-audio!!",
            )
        )
        async_client = httpx.AsyncClient
        client_factory = lambda *_args, **_kwargs: async_client(transport=transport)
        with (
            mock.patch.object(download_service, "resolve_local_audio_file", return_value=None),
            mock.patch.object(
                ytmusic_service,
                "resolve_audio_stream",
                new=AsyncMock(
                    return_value={
                        "url": "https://audio.example/track",
                        "mime": "audio/mp4",
                        "http_headers": {"User-Agent": "test"},
                    }
                ),
            ),
            mock.patch("backend.main.httpx.AsyncClient", side_effect=client_factory),
        ):
            response = self.client.get("/api/stream/test-video", headers={"Range": "bytes=0-11"})

        self.assertEqual(response.status_code, 206)
        self.assertEqual(response.headers.get_list("content-type"), ["audio/mp4"])
        self.assertEqual(response.headers.get("content-range"), "bytes 0-11/100")
        self.assertEqual(response.content, b"test-audio!!")

    def test_hd_thumbnail_upgrade_and_sync_parser(self) -> None:
        u1 = ytmusic_service._upgrade_thumb_url("https://yt3.googleusercontent.com/abc=w120-h120-l90-rj")
        self.assertIn("=w600-h600-l95-rj", u1)
        u2 = ytmusic_service._upgrade_thumb_url("https://i.ytimg.com/vi/xyz/hqdefault.jpg")
        self.assertTrue(u2.endswith("/sddefault.jpg"))

        prov, sid, _ = playlist_sync.parse_playlist_source("https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M?si=123")
        self.assertEqual(prov, "spotify")
        self.assertEqual(sid, "37i9dQZF1DXcBWIGoYBM5M")

        prov2, sid2, _ = playlist_sync.parse_playlist_source("https://music.youtube.com/playlist?list=VLPL12345")
        self.assertEqual(prov2, "youtube")
        self.assertEqual(sid2, "PL12345")

    def test_background_sklearn_trainer(self) -> None:
        self.client.post("/api/ml/preferences", json={"favArtists": ["Daft Punk"], "favGenres": ["Electronic"]})
        res = ml_recommender.background_train_epoch()
        self.assertGreaterEqual(res["bgEpochs"], 1)
        prof = self.client.get("/api/ml/profile").json()
        self.assertIn("scikit-learn", prof["engine"])

    def test_open_playlist_sharing_lifecycle(self) -> None:
        payload = {
            "title": "Late Night Vinyl",
            "description": "Open collaborative mix",
            "author": "Tester",
            "tags": ["chill", "vinyl"],
            "tracks": [
                {
                    "videoId": "dQw4w9WgXcQ",
                    "title": "Track One",
                    "artist": "Artist A",
                    "duration": "3:33",
                    "durationSec": 213,
                    "thumbnail": "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
                    "source": "ytmusic",
                }
            ],
            "isPublic": True,
        }
        created = self.client.post("/api/playlists/share", json=payload)
        self.assertEqual(created.status_code, 200)
        pl = created.json()["playlist"]
        sid = pl["shareId"]
        self.assertEqual(pl["trackCount"], 1)

        listed = self.client.get("/api/playlists/shared?q=vinyl")
        self.assertEqual(listed.status_code, 200)
        self.assertTrue(any(p["shareId"] == sid for p in listed.json()["playlists"]))

        # Open append (collaborative add)
        appended = self.client.post(
            f"/api/playlists/shared/{sid}/append",
            json={
                "videoId": "abc123xyz00",
                "title": "Track Two",
                "artist": "Artist B",
                "duration": "4:01",
                "durationSec": 241,
                "source": "ytmusic",
            },
        )
        self.assertEqual(appended.status_code, 200)
        self.assertEqual(appended.json()["playlist"]["trackCount"], 2)

        # Like and increment play counter
        liked = self.client.post(f"/api/playlists/shared/{sid}/like")
        self.assertEqual(liked.status_code, 200)
        self.assertEqual(liked.json()["playlist"]["likes"], 1)

        fetched = self.client.get(f"/api/playlists/shared/{sid}?play=true")
        self.assertEqual(fetched.status_code, 200)
        self.assertEqual(fetched.json()["playlist"]["plays"], 1)

        # Direct share route renders SPA
        share_route = self.client.get(f"/share/{sid}")
        self.assertEqual(share_route.status_code, 200)

    def test_replay_mix_history(self) -> None:
        track = {
            "videoId": "vid_001",
            "title": "Replay Track",
            "artist": "Simp Artist",
            "duration": "2:30",
            "durationSec": 150,
            "source": "ytmusic",
        }
        self.client.post("/api/history", json=track)
        self.client.post("/api/history", json=track)
        mix = self.client.get("/api/replay-mix").json()["tracks"]
        self.assertEqual(len(mix), 1)
        self.assertEqual(mix[0]["playCount"], 2)

        cleared = self.client.delete("/api/history")
        self.assertEqual(cleared.status_code, 200)
        self.assertGreaterEqual(cleared.json()["removed"], 2)
        self.assertEqual(self.client.get("/api/replay-mix").json()["tracks"], [])

    def test_lrc_parser(self) -> None:
        lines = extras_service.parse_lrc("[00:12.50]First line\n[00:15.00]Second line")
        self.assertEqual(len(lines), 2)
        self.assertAlmostEqual(lines[0]["time"], 12.5)
        self.assertEqual(lines[1]["text"], "Second line")

    def test_lyrics_translate_endpoint(self) -> None:
        r = self.client.post("/api/lyrics/translate", json={"lines": ["Hello", "Music"], "targetLang": "off"})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["translations"], ["Hello", "Music"])

    def test_offline_storage_and_app_info(self) -> None:
        info = self.client.get("/api/app/info")
        self.assertEqual(info.status_code, 200)
        self.assertIn("version", info.json())

        upd = self.client.get("/api/app/update-check")
        self.assertEqual(upd.status_code, 200)
        self.assertEqual(upd.json()["updateAvailable"], False)

        # Simulate downloaded offline audio + cover in isolated temp DB dir
        dl_dir = download_service.get_downloads_dir()
        audio_file = dl_dir / "offline123.m4a"
        audio_file.write_bytes(b"FAKE_AUDIO_BYTES_1234567890")
        cover_file = dl_dir / "offline123.jpg"
        cover_file.write_bytes(b"\xff\xd8\xff\xe0FAKEJPEG")

        db.upsert_offline_track(
            video_id="offline123",
            title="Offline Song",
            artist="Offline Artist",
            album="Local Cache",
            duration="0:10",
            duration_sec=10,
            thumbnail="https://example.com/art.jpg",
            file_path=str(audio_file),
            cover_path=str(cover_file),
            file_size=audio_file.stat().st_size,
            mime_type="audio/mp4",
        )

        listed = self.client.get("/api/offline/tracks")
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(len(listed.json()["tracks"]), 1)

        # /api/stream/{video_id} must serve directly from disk offline
        streamed = self.client.get("/api/stream/offline123")
        self.assertEqual(streamed.status_code, 200)
        self.assertEqual(streamed.content, b"FAKE_AUDIO_BYTES_1234567890")

        cover = self.client.get("/api/offline/cover/offline123")
        self.assertEqual(cover.status_code, 200)

        removed = self.client.delete("/api/offline/offline123")
        self.assertEqual(removed.status_code, 200)
        self.assertTrue(removed.json()["ok"])
        self.assertFalse(audio_file.exists())

    def test_broadcast_and_seo_routes(self) -> None:
        robots = self.client.get("/robots.txt")
        self.assertEqual(robots.status_code, 200)
        self.assertIn("Sitemap:", robots.text)

        sitemap = self.client.get("/sitemap.xml")
        self.assertEqual(sitemap.status_code, 200)
        self.assertIn("/player", sitemap.text)

        manifest = self.client.get("/manifest.webmanifest")
        self.assertEqual(manifest.status_code, 200)
        sw = self.client.get("/sw.js")
        self.assertEqual(sw.status_code, 200)
        fav = self.client.get("/favicon.ico")
        self.assertEqual(fav.status_code, 200)
        logo = self.client.get("/static/assets/simppod-logo.png")
        self.assertEqual(logo.status_code, 200)

        created = self.client.post(
            "/api/broadcast/rooms",
            json={
                "title": "Test Listen Party",
                "hostName": "DJ Test",
                "currentTrack": {"videoId": "abc123", "title": "Night Song", "artist": "Simp Artist"},
                "isPlaying": True,
                "positionSec": 12.0,
                "queue": [],
            },
        )
        self.assertEqual(created.status_code, 200)
        room = created.json()["room"]
        rid = room["roomId"]

        rooms = self.client.get("/api/broadcast/rooms")
        self.assertEqual(rooms.status_code, 200)
        self.assertTrue(any(r["roomId"] == rid for r in rooms.json()["rooms"]))

        synced = self.client.post(f"/api/broadcast/rooms/{rid}/sync", json={"isPlaying": False, "positionSec": 45.0})
        self.assertEqual(synced.status_code, 200)
        self.assertFalse(synced.json()["room"]["isPlaying"])

        chatted = self.client.post(f"/api/broadcast/rooms/{rid}/chat", json={"sender": "Guest", "text": "Great track!"})
        self.assertEqual(chatted.status_code, 200)
        self.assertEqual(chatted.json()["message"]["text"], "Great track!")

        listen_page = self.client.get(f"/listen/{rid}")
        self.assertEqual(listen_page.status_code, 200)
        self.assertIn("Test Listen Party", listen_page.text)

        # Multi-person WebSocket Listen Together + Live Chat test
        with self.client.websocket_connect(f"/ws/broadcast/{rid}?name=Alice") as ws1:
            hello1 = ws1.receive_json()
            self.assertEqual(hello1["type"], "room_state")
            with self.client.websocket_connect(f"/ws/broadcast/{rid}?name=Bob") as ws2:
                hello2 = ws2.receive_json()
                self.assertEqual(hello2["type"], "room_state")
                self.assertGreaterEqual(len(hello2["room"]["listeners"]), 2)
                ws1.send_json({"type": "chat", "text": "Hello Bob!"})
                # Both Alice and Bob receive live chat message
                seen1 = [ws1.receive_json() for _ in range(2)]
                seen2 = ws2.receive_json()
                self.assertTrue(any(m.get("type") == "chat_message" and m["message"]["text"] == "Hello Bob!" for m in seen1))
                self.assertEqual(seen2["type"], "chat_message")
                self.assertEqual(seen2["message"]["text"], "Hello Bob!")

        deleted = self.client.delete(f"/api/broadcast/rooms/{rid}")
        self.assertEqual(deleted.status_code, 200)
        self.assertTrue(deleted.json()["ok"])
        missing = self.client.get(f"/api/broadcast/rooms/{rid}")
        self.assertEqual(missing.status_code, 404)

    def test_broadcast_db_persistence_and_fallback_vid_resolution(self) -> None:
        created = self.client.post("/api/broadcast/rooms", json={"title": "Persistent Room", "hostName": "Host"}).json()["room"]
        rid = created["roomId"]
        # Clear in-memory cache to simulate cold serverless container & hydrate from SQLite
        broadcast_service._ROOMS.clear()
        loaded = broadcast_service.get_room(f"https://example.com/listen/{rid}")
        self.assertIsNotNone(loaded)
        self.assertEqual(loaded.title, "Persistent Room")
        rooms = self.client.get("/api/broadcast/rooms").json()["rooms"]
        self.assertTrue(any(r["roomId"] == rid for r in rooms))
        self.assertEqual(self.client.delete(f"/api/broadcast/rooms/{rid}").status_code, 200)

    def test_mood_genre_browse_fallback(self) -> None:
        fake_ytm = mock.MagicMock()
        fake_ytm.get_mood_playlists.side_effect = KeyError("navigationEndpoint")
        fake_ytm.search.side_effect = [
            [{"playlistId": "PL_AFR", "title": "African Beats", "author": "Curator", "thumbnails": []}],
            [{"videoId": "vid_afr1", "title": "Calm Down", "artists": [{"name": "Rema"}], "duration_seconds": 219}],
        ]
        with mock.patch.object(ytmusic_service, "_ytm", fake_ytm):
            r = self.client.get("/api/moods?params=ggMPOg1uX0UzWGxlRE5jMDVk&title=African")
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(len(body["items"]), 1)
        self.assertEqual(body["items"][0]["playlistId"], "PL_AFR")
        self.assertEqual(len(body["tracks"]), 1)
        self.assertEqual(body["tracks"][0]["videoId"], "vid_afr1")

    def test_stream_fallback_when_yt_blocked(self) -> None:
        from backend import sonora_service

        async def _fail_yt(*_args, **_kwargs):
            raise RuntimeError("Sign in to confirm you're not a bot")

        async def _ok_fallback(*_args, **_kwargs):
            return [{"url": "https://audio-ssl.itunes.apple.com/mock.m4a", "mime": "audio/mp4", "source": "apple"}]

        class _FakeResp:
            status_code = 200
            headers = {"content-type": "audio/mp4", "content-length": "12", "accept-ranges": "bytes"}

            async def aiter_bytes(self, chunk_size: int = 65536):
                yield b"FAKE_M4A_OK!"

            async def aclose(self) -> None:
                return None

        class _FakeClient:
            def __init__(self, *args, **kwargs) -> None:
                pass

            def build_request(self, method: str, url: str, headers=None):
                return (method, url, headers)

            async def send(self, req, stream: bool = True):
                return _FakeResp()

            async def aclose(self) -> None:
                return None

        with (
            mock.patch.object(ytmusic_service, "resolve_audio_stream", side_effect=_fail_yt),
            mock.patch.object(sonora_service, "resolve_fallback_candidates", side_effect=_ok_fallback),
            mock.patch("backend.main.httpx.AsyncClient", _FakeClient),
        ):
            r = self.client.get("/api/stream/Ddm7VUgw5Vw?title=Dilruba+Dilnasheen&artist=Test")

        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content, b"FAKE_M4A_OK!")
        self.assertEqual(r.headers.get("x-simppod-stream-source"), "fallback-apple")
        self.assertEqual(r.headers.get("access-control-allow-origin"), "*")

    def test_stream_retries_other_player_client_on_403(self) -> None:
        calls: list[tuple | None] = []

        async def _fake_resolve(_vid: str, *, player_clients=None):
            calls.append(player_clients)
            if player_clients is None:
                return {
                    "url": "https://cdn.example/vr403",
                    "mime": "audio/mp4",
                    "http_headers": {},
                    "player_client": "android_vr",
                }
            return {
                "url": "https://cdn.example/android206",
                "mime": "video/mp4",
                "http_headers": {},
                "player_client": "android",
            }

        class _FakeResp:
            def __init__(self, code: int, body: bytes) -> None:
                self.status_code = code
                self._body = body
                self.headers = {"content-type": "video/mp4", "content-length": str(len(body)), "accept-ranges": "bytes"}

            async def aiter_bytes(self, chunk_size: int = 65536):
                yield self._body

            async def aclose(self) -> None:
                return None

        class _FakeClient:
            def __init__(self, *args, **kwargs) -> None:
                pass

            def build_request(self, method: str, url: str, headers=None):
                return (method, url, headers)

            async def send(self, req, stream: bool = True):
                return _FakeResp(403, b"") if "vr403" in req[1] else _FakeResp(206, b"FULL_TRACK_BYTES")

            async def aclose(self) -> None:
                return None

        with (
            mock.patch.object(ytmusic_service, "resolve_audio_stream", side_effect=_fake_resolve),
            mock.patch("backend.main.httpx.AsyncClient", _FakeClient),
        ):
            r = self.client.get("/api/stream/7J_ZuBML4VY?title=Through+The+White")

        self.assertEqual(r.status_code, 206)
        self.assertEqual(r.content, b"FULL_TRACK_BYTES")
        self.assertEqual(r.headers.get("x-simppod-stream-source"), "ytmusic")
        self.assertEqual(len(calls), 2)
        self.assertNotIn("android_vr", calls[1])

    def test_audius_preferred_over_30s_preview_url(self) -> None:
        from backend import sonora_service

        class _FakeAudiusClient:
            def __init__(self, *args, **kwargs) -> None:
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url: str, params=None):
                resp = mock.MagicMock()
                resp.status_code = 200
                resp.json.return_value = {
                    "data": [
                        {
                            "id": "aud123",
                            "title": "Choosin' Texas",
                            "duration": 215,
                            "user": {"name": "Ella Langley"},
                        }
                    ]
                }
                return resp

        sonora_service._FALLBACK_CACHE.clear()
        with mock.patch("backend.sonora_service.httpx.AsyncClient", _FakeAudiusClient):
            res = asyncio.run(
                sonora_service.resolve_fallback_audio(
                    title="Choosin' Texas",
                    artist="Ella Langley",
                    preview_url="https://audio-ssl.itunes.apple.com/itunes-assets/30sec.m4a",
                )
            )
        self.assertIsNotNone(res)
        self.assertEqual(res["source"], "audius")
        self.assertIn("/v1/tracks/aud123/stream", res["url"])

    def test_fallback_skips_403_audius_onto_apple(self) -> None:
        from backend import sonora_service

        async def _fail_yt(*_args, **_kwargs):
            raise RuntimeError("Sign in to confirm you're not a bot")

        async def _cands(*_args, **_kwargs):
            return [
                {"url": "https://discoveryprovider.audius.co/v1/tracks/bad403/stream", "mime": "audio/mpeg", "source": "audius"},
                {"url": "https://audio-ssl.itunes.apple.com/backup.m4a", "mime": "audio/mp4", "source": "apple"},
            ]

        class _FakeResp:
            def __init__(self, code: int, body: bytes) -> None:
                self.status_code = code
                self._body = body
                self.headers = {"content-type": "audio/mp4", "content-length": str(len(body)), "accept-ranges": "bytes"}

            async def aiter_bytes(self, chunk_size: int = 65536):
                yield self._body

            async def aclose(self) -> None:
                return None

        class _FakeClient:
            def __init__(self, *args, **kwargs) -> None:
                pass

            def build_request(self, method: str, url: str, headers=None):
                return (method, url, headers)

            async def send(self, req, stream: bool = True):
                return _FakeResp(403, b"") if "audius" in req[1] else _FakeResp(200, b"APPLE_BACKUP_OK")

            async def aclose(self) -> None:
                return None

        with (
            mock.patch.object(ytmusic_service, "resolve_audio_stream", side_effect=_fail_yt),
            mock.patch.object(sonora_service, "resolve_fallback_candidates", side_effect=_cands),
            mock.patch("backend.main.httpx.AsyncClient", _FakeClient),
        ):
            r = self.client.get("/api/stream/fcnDmrtj6Sk?title=Dai+Dai&artist=Shakira")

        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.content, b"APPLE_BACKUP_OK")
        self.assertEqual(r.headers.get("x-simppod-stream-source"), "fallback-apple")

    def test_broadcast_ads_config_metrics_and_ota_manifest(self) -> None:
        with mock.patch.dict(
            "os.environ",
            {
                "SIMPPOD_SPONSOR_TITLE": "Headphones Partner",
                "SIMPPOD_SPONSOR_URL": "https://example.com/sponsor",
                "SIMPPOD_SPONSOR_CTA": "Shop",
            },
        ):
            cfg = self.client.get("/api/ads/config")
        self.assertEqual(cfg.status_code, 200)
        data = cfg.json()
        self.assertTrue(data["enabled"])
        self.assertTrue(data["configured"])
        self.assertEqual(data["sponsor"]["title"], "Headphones Partner")

        imp = self.client.post("/api/ads/event", json={"placement": "chat", "eventType": "impression", "provider": "sponsor"})
        clk = self.client.post("/api/ads/event", json={"placement": "chat", "eventType": "click", "provider": "sponsor"})
        self.assertEqual(imp.status_code, 200)
        self.assertEqual(clk.status_code, 200)
        stats = self.client.get("/api/ads/stats").json()["stats"]
        self.assertTrue(any(s["placement"] == "chat" and s["impressions"] >= 1 and s["clicks"] >= 1 for s in stats))

        upd = self.client.get("/api/app/update-check")
        self.assertEqual(upd.status_code, 200)
        ubody = upd.json()
        self.assertTrue(ubody["configured"])
        self.assertIn("SimpPod-Portable.exe", ubody["windowsUrl"])
        self.assertIn("SimpPod-Android.apk", ubody["androidUrl"])

    def test_audius_rejects_unofficial_remix_or_instrumental(self) -> None:
        from backend import sonora_service

        class _FakeRemixClient:
            def __init__(self, *args, **kwargs) -> None:
                pass

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url: str, params=None):
                resp = mock.MagicMock()
                resp.status_code = 200
                resp.json.return_value = {
                    "data": [
                        {
                            "id": "flip999",
                            "title": "Tame Impala - Dracula (Aurelios Remix)",
                            "duration": 180,
                            "user": {"name": "Aurelios", "handle": "aurelios", "is_verified": False},
                        },
                        {
                            "id": "inst888",
                            "title": "Dracula Instrumental",
                            "duration": 195,
                            "user": {"name": "BeatsByX", "handle": "beatsbyx", "is_verified": False},
                        },
                    ]
                }
                return resp

        sonora_service._FALLBACK_CACHE.clear()
        with mock.patch("backend.sonora_service.httpx.AsyncClient", _FakeRemixClient):
            cands = asyncio.run(
                sonora_service.resolve_fallback_candidates(
                    title="Dracula",
                    artist="Tame Impala",
                    preview_url="https://audio-ssl.itunes.apple.com/original-preview.m4a",
                )
            )
        self.assertEqual(len(cands), 1)
        self.assertEqual(cands[0]["source"], "preview-url")

    def test_app_ratings_summary_and_submit(self) -> None:
        empty = self.client.get("/api/ratings/summary")
        self.assertEqual(empty.status_code, 200)
        self.assertEqual(empty.json()["totalRatings"], 0)

        r1 = self.client.post("/api/ratings", json={"raterId": "u1", "stars": 5, "name": "Rishu"})
        r2 = self.client.post("/api/ratings", json={"raterId": "u2", "stars": 4, "name": "Friend"})
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r2.status_code, 200)
        body = self.client.get("/api/ratings/summary").json()
        self.assertEqual(body["totalRatings"], 2)
        self.assertAlmostEqual(body["averageRating"], 4.5)


if __name__ == "__main__":
    unittest.main()
