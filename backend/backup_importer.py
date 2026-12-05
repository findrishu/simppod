"""Privacy-safe local music backup (.backup / .zip / .db / .json) playlist & artist importer."""

from __future__ import annotations

import io
import json
import sqlite3
import tempfile
import zipfile
from pathlib import Path
from typing import Any

from . import crypto_vault
from .ytmusic_service import _format_duration, _upgrade_thumb_url

MAX_BACKUP_BYTES = 50 * 1024 * 1024
MAX_UNCOMPRESSED_DB_BYTES = 100 * 1024 * 1024


def _parse_json_list_or_str(raw: Any, fallback: str = "") -> str:
    if raw is None:
        return fallback
    if isinstance(raw, list):
        vals = [str(x).strip() for x in raw if str(x).strip()]
        return ", ".join(vals) or fallback
    s = str(raw).strip()
    if not s:
        return fallback
    if s.startswith("["):
        try:
            parsed = json.loads(s)
            if isinstance(parsed, list):
                vals = [str(x).strip() for x in parsed if str(x).strip()]
                return ", ".join(vals) or fallback
        except Exception:
            pass
    return s


def _pick_first_id(raw: Any) -> str:
    if isinstance(raw, list):
        return str(raw[0]).strip() if raw else ""
    s = str(raw or "").strip()
    if s.startswith("["):
        try:
            parsed = json.loads(s)
            if isinstance(parsed, list) and parsed:
                return str(parsed[0]).strip()
        except Exception:
            pass
    return s


def _row_to_track(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any] | None:
    d = dict(row)
    vid = str(d.get("videoId") or "").strip()
    if not vid:
        return None
    dur_sec = int(d.get("durationSeconds") or d.get("durationSec") or 0)
    dur_str = str(d.get("duration") or "").strip()
    if not dur_str:
        dur_str = _format_duration(dur_sec)
    thumb = _upgrade_thumb_url(str(d.get("thumbnails") or d.get("thumbnail") or "").strip())
    if not thumb or thumb.startswith("file:"):
        thumb = f"https://i.ytimg.com/vi/{vid}/sddefault.jpg"
    return {
        "videoId": vid,
        "title": str(d.get("title") or "Untitled").strip() or "Untitled",
        "artist": _parse_json_list_or_str(d.get("artistName") or d.get("artist"), "Unknown Artist"),
        "artistId": _pick_first_id(d.get("artistId")),
        "album": str(d.get("albumName") or d.get("album") or "").strip(),
        "albumId": str(d.get("albumId") or "").strip(),
        "duration": dur_str,
        "durationSec": dur_sec,
        "thumbnail": thumb,
        "source": "ytmusic",
    }


def _extract_sqlite_bytes(raw_bytes: bytes) -> bytes | None:
    if raw_bytes.startswith(b"SQLite format 3"):
        if len(raw_bytes) > MAX_UNCOMPRESSED_DB_BYTES:
            raise ValueError("Database exceeds maximum allowed size")
        return raw_bytes
    if zipfile.is_zipfile(io.BytesIO(raw_bytes)):
        with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                # Strictly skip settings/preferences protobuf files and enforce zip-bomb cap (OWASP A04)
                if info.filename.lower().endswith(".preferences_pb"):
                    continue
                if info.file_size > MAX_UNCOMPRESSED_DB_BYTES:
                    raise ValueError("Backup archive entry exceeds maximum allowed uncompressed size")
                data = zf.read(info.filename)
                if len(data) > MAX_UNCOMPRESSED_DB_BYTES:
                    raise ValueError("Backup archive entry exceeds maximum allowed uncompressed size")
                if data.startswith(b"SQLite format 3"):
                    return data
    return None


def _parse_json_backup(raw_bytes: bytes) -> dict[str, Any]:
    payload = json.loads(raw_bytes.decode("utf-8"))
    playlists: list[dict[str, Any]] = []
    followed_artists: list[dict[str, Any]] = []

    raw_pls = []
    if isinstance(payload, dict):
        if isinstance(payload.get("playlists"), list):
            raw_pls = payload["playlists"]
        elif isinstance(payload.get("tracks"), list):
            raw_pls = [{"name": payload.get("title") or payload.get("name") or "Imported Playlist", "tracks": payload["tracks"]}]
        if isinstance(payload.get("artists"), list):
            for a in payload["artists"]:
                if isinstance(a, dict) and (a.get("name") or a.get("channelId")):
                    followed_artists.append(
                        {
                            "channelId": str(a.get("channelId") or ""),
                            "name": str(a.get("name") or "").strip(),
                            "thumbnail": _upgrade_thumb_url(str(a.get("thumbnail") or "")),
                        }
                    )
                elif isinstance(a, str) and a.strip():
                    followed_artists.append({"channelId": "", "name": a.strip(), "thumbnail": ""})
    elif isinstance(payload, list):
        if payload and isinstance(payload[0], dict) and ("videoId" in payload[0] or "title" in payload[0]) and "tracks" not in payload[0]:
            raw_pls = [{"name": "Imported Playlist", "tracks": payload}]
        else:
            raw_pls = payload

    for idx, pl in enumerate(raw_pls):
        if not isinstance(pl, dict):
            continue
        title = str(pl.get("name") or pl.get("title") or f"Imported Playlist {idx + 1}").strip()
        tracks: list[dict[str, Any]] = []
        for tr in pl.get("tracks") or []:
            if not isinstance(tr, dict):
                continue
            norm = _row_to_track(tr)
            if norm:
                tracks.append(norm)
        if tracks:
            playlists.append({"name": title, "tracks": tracks, "kind": "json"})

    return {
        "playlists": playlists,
        "followedArtists": followed_artists[:30],
        "stats": {
            "playlistCount": len(playlists),
            "trackCount": sum(len(p["tracks"]) for p in playlists),
            "followedArtistCount": len(followed_artists[:30]),
        },
    }


def parse_music_backup(
    raw_bytes: bytes,
    filename: str = "",
    include_local_playlists: bool = True,
    include_liked: bool = True,
    include_library_playlists: bool = True,
    include_followed_artists: bool = True,
    passphrase: str = "",
) -> dict[str, Any]:
    """Parse playlists, liked songs, and followed artists from a backup archive, encrypted bundle, or DB."""
    if not raw_bytes:
        raise ValueError("Uploaded backup file is empty")
    if len(raw_bytes) > MAX_BACKUP_BYTES:
        raise ValueError("Uploaded backup exceeds 50 MB limit")

    stripped = raw_bytes.lstrip()
    # Support AEAD-encrypted SimpPod bundles (spv1: / spv1p:)
    if stripped.startswith((b"spv1:", b"spv1p:")):
        decrypted_obj = crypto_vault.decrypt_json(
            stripped.decode("utf-8"),
            context="simppod-export",
            passphrase=passphrase,
        )
        return _parse_json_backup(json.dumps(decrypted_obj).encode("utf-8"))

    if filename.lower().endswith(".json") or stripped.startswith((b"{", b"[")):
        return _parse_json_backup(raw_bytes)

    db_bytes = _extract_sqlite_bytes(raw_bytes)
    if not db_bytes:
        raise ValueError("Unsupported backup format. Upload a .backup, .zip, .db, or .json playlist file.")

    playlists: list[dict[str, Any]] = []
    followed_artists: list[dict[str, Any]] = []

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "music_backup.db"
        db_path.write_bytes(db_bytes)

        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        cur = conn.cursor()

        tables = {
            r[0].lower(): r[0]
            for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
        }

        song_tbl = tables.get("song")
        songs_by_id: dict[str, dict[str, Any]] = {}
        if song_tbl:
            for row in cur.execute(f'SELECT * FROM "{song_tbl}"').fetchall():
                tr = _row_to_track(row)
                if tr:
                    songs_by_id[tr["videoId"]] = tr

        def resolve_id_list(vids: list[str]) -> list[dict[str, Any]]:
            out: list[dict[str, Any]] = []
            seen: set[str] = set()
            for vid in vids:
                v = str(vid or "").strip()
                if not v or v in seen:
                    continue
                seen.add(v)
                if v in songs_by_id:
                    out.append(songs_by_id[v])
                else:
                    out.append(
                        {
                            "videoId": v,
                            "title": f"Track {v}",
                            "artist": "YouTube Music",
                            "artistId": "",
                            "album": "",
                            "albumId": "",
                            "duration": "0:00",
                            "durationSec": 0,
                            "thumbnail": f"https://i.ytimg.com/vi/{v}/sddefault.jpg",
                            "source": "ytmusic",
                        }
                    )
            return out

        # 1. Local custom playlists (`local_playlist` + `pair_song_local_playlist`)
        lp_tbl = tables.get("local_playlist")
        pair_tbl = tables.get("pair_song_local_playlist")
        if include_local_playlists and lp_tbl:
            for lp in cur.execute(f'SELECT * FROM "{lp_tbl}"').fetchall():
                lp_dict = dict(lp)
                title = str(lp_dict.get("title") or "Imported Playlist").strip() or "Imported Playlist"
                vids: list[str] = []
                if pair_tbl and lp_dict.get("id") is not None:
                    pair_rows = cur.execute(
                        f'SELECT songId FROM "{pair_tbl}" WHERE playlistId = ? ORDER BY position ASC, id ASC',
                        (lp_dict["id"],),
                    ).fetchall()
                    vids = [str(r["songId"]) for r in pair_rows if r["songId"]]
                if not vids and lp_dict.get("tracks"):
                    try:
                        parsed = json.loads(lp_dict["tracks"])
                        if isinstance(parsed, list):
                            vids = [str(x) for x in parsed if x]
                    except Exception:
                        pass
                tracks = resolve_id_list(vids)
                if tracks:
                    playlists.append({"name": title, "tracks": tracks, "kind": "local_playlist"})

        # 2. Liked songs (`song.liked = 1`)
        if include_liked and song_tbl:
            cols = {c[1] for c in cur.execute(f'PRAGMA table_info("{song_tbl}")').fetchall()}
            if "liked" in cols:
                order_col = "favoriteAt DESC" if "favoriteAt" in cols else "rowid DESC"
                liked_rows = cur.execute(
                    f'SELECT * FROM "{song_tbl}" WHERE liked = 1 ORDER BY {order_col} LIMIT 500'
                ).fetchall()
                liked_tracks = [tr for r in liked_rows if (tr := _row_to_track(r)) is not None]
                if liked_tracks:
                    playlists.append({"name": "Liked Songs (Backup)", "tracks": liked_tracks, "kind": "liked"})

        # 3. Saved library playlists (`playlist` table where tracks are populated)
        pl_tbl = tables.get("playlist")
        if include_library_playlists and pl_tbl:
            pl_rows = cur.execute(f'SELECT * FROM "{pl_tbl}"').fetchall()
            for pr in pl_rows:
                pd = dict(pr)
                pid = str(pd.get("id") or "")
                if pid.startswith("OLAK"):
                    continue
                raw_tr = pd.get("tracks")
                if not raw_tr:
                    continue
                vids = []
                try:
                    parsed = json.loads(raw_tr)
                    if isinstance(parsed, list):
                        for item in parsed:
                            if isinstance(item, dict) and item.get("videoId"):
                                vids.append(str(item["videoId"]))
                            elif isinstance(item, str) and item.strip():
                                vids.append(item.strip())
                except Exception:
                    pass
                tracks = resolve_id_list(vids)
                if tracks:
                    playlists.append(
                        {
                            "name": str(pd.get("title") or "Saved Playlist").strip() or "Saved Playlist",
                            "tracks": tracks,
                            "kind": "library_playlist",
                        }
                    )

        # 4. Followed artists (`artist` table where followed = 1)
        art_tbl = tables.get("artist")
        if include_followed_artists and art_tbl:
            cols = {c[1] for c in cur.execute(f'PRAGMA table_info("{art_tbl}")').fetchall()}
            if "followed" in cols:
                art_rows = cur.execute(
                    f'SELECT channelId, name, thumbnails FROM "{art_tbl}" WHERE followed = 1 LIMIT 40'
                ).fetchall()
                for ar in art_rows:
                    ad = dict(ar)
                    aname = str(ad.get("name") or "").strip()
                    if aname:
                        followed_artists.append(
                            {
                                "channelId": str(ad.get("channelId") or "").strip(),
                                "name": aname,
                                "thumbnail": _upgrade_thumb_url(str(ad.get("thumbnails") or "").strip()),
                            }
                        )

        conn.close()

    return {
        "playlists": playlists,
        "followedArtists": followed_artists,
        "stats": {
            "playlistCount": len(playlists),
            "trackCount": sum(len(p["tracks"]) for p in playlists),
            "followedArtistCount": len(followed_artists),
        },
    }
