"""SQLite persistence for SimpPod: open shared playlists, library favorites, and Replay Mix history."""

from __future__ import annotations

from contextlib import contextmanager
import json
import os
import secrets
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any, Iterator


def get_data_dir() -> Path:
    """Return the writable data directory for source, desktop, and serverless runs."""
    if os.environ.get("VERCEL") == "1":
        # Vercel Functions have a read-only deployment bundle; /tmp is writable
        # but instance-local and may be cleared between cold starts.
        return Path("/tmp") / "simppod" / "data"
    if getattr(sys, "frozen", False):
        return Path.home() / ".simppod" / "data"
    return Path(__file__).resolve().parent.parent / "data"


DB_PATH = get_data_dir() / "simppod.db"


@contextmanager
def _db_conn() -> Iterator[sqlite3.Connection]:
    """Yield a SQLite connection, committing on success and always closing it."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    """Create tables for open shared playlists, library items, and play history."""
    with _db_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS shared_playlists (
                share_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                author TEXT NOT NULL DEFAULT 'Anonymous',
                cover_url TEXT NOT NULL DEFAULT '',
                tags_json TEXT NOT NULL DEFAULT '[]',
                tracks_json TEXT NOT NULL DEFAULT '[]',
                is_public INTEGER NOT NULL DEFAULT 1,
                likes INTEGER NOT NULL DEFAULT 0,
                plays INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS play_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                video_id TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                album TEXT NOT NULL DEFAULT '',
                duration_sec INTEGER NOT NULL DEFAULT 0,
                thumbnail TEXT NOT NULL DEFAULT '',
                played_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ml_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                weights_json TEXT NOT NULL,
                mood_weights_json TEXT NOT NULL,
                fav_artists_json TEXT NOT NULL DEFAULT '[]',
                fav_genres_json TEXT NOT NULL DEFAULT '[]',
                active_mood TEXT NOT NULL DEFAULT 'auto',
                steps INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ml_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                video_id TEXT NOT NULL,
                title TEXT NOT NULL,
                artist TEXT NOT NULL,
                mood TEXT NOT NULL DEFAULT 'auto',
                event_type TEXT NOT NULL,
                reward REAL NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS synced_playlists (
                sync_id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                source_id TEXT NOT NULL,
                source_url TEXT NOT NULL,
                title TEXT NOT NULL,
                author TEXT NOT NULL DEFAULT '',
                cover_url TEXT NOT NULL DEFAULT '',
                tracks_json TEXT NOT NULL DEFAULT '[]',
                last_synced_at INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS offline_tracks (
                video_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                artist TEXT NOT NULL DEFAULT 'Unknown Artist',
                album TEXT NOT NULL DEFAULT '',
                duration TEXT NOT NULL DEFAULT '0:00',
                duration_sec INTEGER NOT NULL DEFAULT 0,
                thumbnail TEXT NOT NULL DEFAULT '',
                file_path TEXT NOT NULL,
                cover_path TEXT NOT NULL DEFAULT '',
                file_size INTEGER NOT NULL DEFAULT 0,
                mime_type TEXT NOT NULL DEFAULT 'audio/mp4',
                downloaded_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS broadcast_rooms (
                room_id TEXT PRIMARY KEY,
                snapshot_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS ad_metrics (
                placement TEXT NOT NULL,
                provider TEXT NOT NULL DEFAULT 'sponsor',
                impressions INTEGER NOT NULL DEFAULT 0,
                clicks INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL,
                PRIMARY KEY (placement, provider)
            );

            CREATE TABLE IF NOT EXISTS app_ratings (
                rater_id TEXT PRIMARY KEY,
                stars INTEGER NOT NULL,
                name TEXT NOT NULL DEFAULT 'Listener',
                comment TEXT NOT NULL DEFAULT '',
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS followed_artists (
                artist_key TEXT PRIMARY KEY,
                channel_id TEXT NOT NULL DEFAULT '',
                name TEXT NOT NULL,
                thumbnail TEXT NOT NULL DEFAULT '',
                subscribers TEXT NOT NULL DEFAULT '',
                followed_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS service_connections (
                provider TEXT PRIMARY KEY,
                account_label TEXT NOT NULL DEFAULT '',
                masked_hint TEXT NOT NULL DEFAULT '',
                auth_mode TEXT NOT NULL DEFAULT 'token',
                creds_enc TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS oauth_states (
                state_id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                payload_enc TEXT NOT NULL,
                expires_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS security_audit_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_type TEXT NOT NULL,
                detail TEXT NOT NULL DEFAULT '',
                client_ip TEXT NOT NULL DEFAULT '',
                severity TEXT NOT NULL DEFAULT 'info',
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_play_history_video
                ON play_history(video_id, played_at DESC);
            CREATE INDEX IF NOT EXISTS idx_shared_public
                ON shared_playlists(is_public, updated_at DESC);
            """
        )


def _row_to_playlist(row: sqlite3.Row) -> dict[str, Any]:
    tracks = json.loads(row["tracks_json"] or "[]")
    tags = json.loads(row["tags_json"] or "[]")
    return {
        "shareId": row["share_id"],
        "title": row["title"],
        "description": row["description"],
        "author": row["author"],
        "coverUrl": row["cover_url"] or (tracks[0].get("thumbnail", "") if tracks else ""),
        "tags": tags,
        "tracks": tracks,
        "trackCount": len(tracks),
        "isPublic": bool(row["is_public"]),
        "likes": row["likes"],
        "plays": row["plays"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def create_shared_playlist(
    title: str,
    tracks: list[dict[str, Any]],
    description: str = "",
    author: str = "Community",
    cover_url: str = "",
    tags: list[str] | None = None,
    is_public: bool = True,
    share_id: str | None = None,
) -> dict[str, Any]:
    """Store a new openly shared playlist and return its full record."""
    now = int(time.time())
    sid = (share_id or "").strip() or secrets.token_urlsafe(6).replace("-", "").replace("_", "")[:8]
    clean_cover = cover_url or (tracks[0].get("thumbnail", "") if tracks else "")
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO shared_playlists
                (share_id, title, description, author, cover_url, tags_json, tracks_json, is_public, likes, plays, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)
            ON CONFLICT(share_id) DO UPDATE SET
                title=excluded.title,
                description=excluded.description,
                author=excluded.author,
                cover_url=excluded.cover_url,
                tags_json=excluded.tags_json,
                tracks_json=excluded.tracks_json,
                is_public=excluded.is_public,
                updated_at=excluded.updated_at
            """,
            (
                sid,
                title.strip() or "Untitled Mix",
                description.strip(),
                author.strip() or "Community",
                clean_cover,
                json.dumps(tags or []),
                json.dumps(tracks),
                1 if is_public else 0,
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM shared_playlists WHERE share_id = ?", (sid,)).fetchone()
    return _row_to_playlist(row)


def list_shared_playlists(query: str = "", limit: int = 50) -> list[dict[str, Any]]:
    """List openly shared public playlists, optionally filtered by query."""
    with _db_conn() as conn:
        if query.strip():
            like = f"%{query.strip().lower()}%"
            rows = conn.execute(
                """
                SELECT * FROM shared_playlists
                WHERE is_public = 1
                  AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(author) LIKE ? OR LOWER(tags_json) LIKE ?)
                ORDER BY likes DESC, updated_at DESC
                LIMIT ?
                """,
                (like, like, like, like, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM shared_playlists
                WHERE is_public = 1
                ORDER BY likes DESC, updated_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
    return [_row_to_playlist(r) for r in rows]


def get_shared_playlist(share_id: str, increment_plays: bool = False) -> dict[str, Any] | None:
    """Fetch a shared playlist by its share_id."""
    with _db_conn() as conn:
        if increment_plays:
            conn.execute(
                "UPDATE shared_playlists SET plays = plays + 1 WHERE share_id = ?",
                (share_id,),
            )
        row = conn.execute("SELECT * FROM shared_playlists WHERE share_id = ?", (share_id,)).fetchone()
    return _row_to_playlist(row) if row else None


def append_to_shared_playlist(share_id: str, track: dict[str, Any]) -> dict[str, Any] | None:
    """Openly append a track to a collaborative shared playlist if not already present."""
    with _db_conn() as conn:
        row = conn.execute("SELECT * FROM shared_playlists WHERE share_id = ?", (share_id,)).fetchone()
        if not row:
            return None
        tracks = json.loads(row["tracks_json"] or "[]")
        vid = track.get("videoId")
        if not vid or not any(t.get("videoId") == vid for t in tracks):
            tracks.append(track)
        cover = row["cover_url"] or (tracks[0].get("thumbnail", "") if tracks else "")
        conn.execute(
            "UPDATE shared_playlists SET tracks_json = ?, cover_url = ?, updated_at = ? WHERE share_id = ?",
            (json.dumps(tracks), cover, int(time.time()), share_id),
        )
        updated = conn.execute("SELECT * FROM shared_playlists WHERE share_id = ?", (share_id,)).fetchone()
    return _row_to_playlist(updated)


def like_shared_playlist(share_id: str) -> dict[str, Any] | None:
    """Increment likes on a shared playlist."""
    with _db_conn() as conn:
        conn.execute("UPDATE shared_playlists SET likes = likes + 1 WHERE share_id = ?", (share_id,))
        row = conn.execute("SELECT * FROM shared_playlists WHERE share_id = ?", (share_id,)).fetchone()
    return _row_to_playlist(row) if row else None


def record_play(track: dict[str, Any]) -> None:
    """Record a track play for SimpMusic-style Replay Mix generation."""
    vid = (track.get("videoId") or "").strip()
    if not vid:
        return
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO play_history (video_id, title, artist, album, duration_sec, thumbnail, played_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                vid,
                track.get("title", "Unknown Track"),
                track.get("artist", "Unknown Artist"),
                track.get("album", ""),
                int(track.get("durationSec") or 0),
                track.get("thumbnail", ""),
                int(time.time()),
            ),
        )


def get_replay_mix(limit: int = 25) -> list[dict[str, Any]]:
    """Return most-played and recent tracks formatted for the Replay Mix."""
    with _db_conn() as conn:
        rows = conn.execute(
            """
            SELECT video_id,
                   MAX(title) AS title,
                   MAX(artist) AS artist,
                   MAX(album) AS album,
                   MAX(duration_sec) AS duration_sec,
                   MAX(thumbnail) AS thumbnail,
                   COUNT(*) AS play_count,
                   MAX(played_at) AS last_played
            FROM play_history
            GROUP BY video_id
            ORDER BY play_count DESC, last_played DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    return [
        {
            "videoId": r["video_id"],
            "title": r["title"],
            "artist": r["artist"],
            "album": r["album"],
            "durationSec": r["duration_sec"],
            "thumbnail": r["thumbnail"],
            "playCount": r["play_count"],
            "lastPlayed": r["last_played"],
            "source": "ytmusic",
        }
        for r in rows
    ]


def clear_play_history() -> int:
    """Clear all rows from play_history and return removed count."""
    with _db_conn() as conn:
        cur = conn.execute("DELETE FROM play_history")
        return int(cur.rowcount or 0)


def _row_to_synced(row: sqlite3.Row) -> dict[str, Any]:
    tracks = json.loads(row["tracks_json"] or "[]")
    return {
        "syncId": row["sync_id"],
        "provider": row["provider"],
        "sourceId": row["source_id"],
        "sourceUrl": row["source_url"],
        "title": row["title"],
        "author": row["author"],
        "coverUrl": row["cover_url"] or (tracks[0].get("thumbnail", "") if tracks else ""),
        "tracks": tracks,
        "trackCount": len(tracks),
        "lastSyncedAt": row["last_synced_at"],
        "createdAt": row["created_at"],
    }


def upsert_synced_playlist(
    provider: str,
    source_id: str,
    source_url: str,
    title: str,
    author: str,
    cover_url: str,
    tracks: list[dict[str, Any]],
) -> dict[str, Any]:
    """Create or refresh a linked Spotify / YouTube synced playlist."""
    now = int(time.time())
    sync_id = f"{provider}_{source_id}"
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO synced_playlists
                (sync_id, provider, source_id, source_url, title, author, cover_url, tracks_json, last_synced_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(sync_id) DO UPDATE SET
                source_url=excluded.source_url,
                title=excluded.title,
                author=excluded.author,
                cover_url=excluded.cover_url,
                tracks_json=excluded.tracks_json,
                last_synced_at=excluded.last_synced_at
            """,
            (sync_id, provider, source_id, source_url, title, author, cover_url, json.dumps(tracks), now, now),
        )
        row = conn.execute("SELECT * FROM synced_playlists WHERE sync_id = ?", (sync_id,)).fetchone()
    return _row_to_synced(row)


def list_synced_playlists() -> list[dict[str, Any]]:
    """List all synced Spotify & YouTube playlists."""
    with _db_conn() as conn:
        rows = conn.execute("SELECT * FROM synced_playlists ORDER BY last_synced_at DESC").fetchall()
    return [_row_to_synced(r) for r in rows]


def get_synced_playlist(sync_id: str) -> dict[str, Any] | None:
    """Get a single synced playlist by sync_id."""
    with _db_conn() as conn:
        row = conn.execute("SELECT * FROM synced_playlists WHERE sync_id = ?", (sync_id,)).fetchone()
    return _row_to_synced(row) if row else None


def delete_synced_playlist(sync_id: str) -> bool:
    """Remove a synced playlist link."""
    with _db_conn() as conn:
        cur = conn.execute("DELETE FROM synced_playlists WHERE sync_id = ?", (sync_id,))
        return cur.rowcount > 0


def _row_to_offline(row: sqlite3.Row) -> dict[str, Any]:
    vid = row["video_id"]
    cover_url = f"/api/offline/cover/{vid}" if row["cover_path"] else row["thumbnail"]
    return {
        "videoId": vid,
        "title": row["title"],
        "artist": row["artist"],
        "album": row["album"],
        "duration": row["duration"],
        "durationSec": row["duration_sec"],
        "thumbnail": cover_url,
        "remoteThumbnail": row["thumbnail"],
        "filePath": row["file_path"],
        "coverPath": row["cover_path"],
        "fileSize": row["file_size"],
        "mimeType": row["mime_type"],
        "downloadedAt": row["downloaded_at"],
        "source": "offline",
        "isOffline": True,
    }


def upsert_offline_track(
    video_id: str,
    title: str,
    artist: str,
    album: str,
    duration: str,
    duration_sec: int,
    thumbnail: str,
    file_path: str,
    cover_path: str,
    file_size: int,
    mime_type: str,
) -> dict[str, Any]:
    """Save or update metadata for an offline downloaded track."""
    now = int(time.time())
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO offline_tracks
                (video_id, title, artist, album, duration, duration_sec, thumbnail, file_path, cover_path, file_size, mime_type, downloaded_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(video_id) DO UPDATE SET
                title=excluded.title,
                artist=excluded.artist,
                album=excluded.album,
                duration=excluded.duration,
                duration_sec=excluded.duration_sec,
                thumbnail=excluded.thumbnail,
                file_path=excluded.file_path,
                cover_path=excluded.cover_path,
                file_size=excluded.file_size,
                mime_type=excluded.mime_type,
                downloaded_at=excluded.downloaded_at
            """,
            (video_id, title, artist, album, duration, duration_sec, thumbnail, file_path, cover_path, file_size, mime_type, now),
        )
        row = conn.execute("SELECT * FROM offline_tracks WHERE video_id = ?", (video_id,)).fetchone()
    return _row_to_offline(row)


def list_offline_tracks() -> list[dict[str, Any]]:
    """Return all downloaded offline tracks ordered newest first."""
    with _db_conn() as conn:
        rows = conn.execute("SELECT * FROM offline_tracks ORDER BY downloaded_at DESC").fetchall()
    return [_row_to_offline(r) for r in rows]


def get_offline_track(video_id: str) -> dict[str, Any] | None:
    """Fetch a single offline track record by video_id."""
    with _db_conn() as conn:
        row = conn.execute("SELECT * FROM offline_tracks WHERE video_id = ?", (video_id,)).fetchone()
    return _row_to_offline(row) if row else None


def delete_offline_track(video_id: str) -> bool:
    """Remove an offline track row from SQLite."""
    with _db_conn() as conn:
        cur = conn.execute("DELETE FROM offline_tracks WHERE video_id = ?", (video_id,))
        return cur.rowcount > 0


def upsert_broadcast_room(room_id: str, snapshot: dict[str, Any]) -> None:
    """Persist a Broadcast room snapshot to SQLite."""
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO broadcast_rooms (room_id, snapshot_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(room_id) DO UPDATE SET
                snapshot_json = excluded.snapshot_json,
                updated_at = excluded.updated_at
            """,
            (room_id, json.dumps(snapshot), int(time.time())),
        )


def list_broadcast_rooms_db() -> list[dict[str, Any]]:
    """Load non-expired Broadcast room snapshots from SQLite."""
    cutoff = int(time.time()) - 21600
    with _db_conn() as conn:
        conn.execute("DELETE FROM broadcast_rooms WHERE updated_at < ?", (cutoff,))
        rows = conn.execute("SELECT snapshot_json FROM broadcast_rooms ORDER BY updated_at DESC").fetchall()
    return [json.loads(r["snapshot_json"]) for r in rows]


def get_broadcast_room_db(room_id: str) -> dict[str, Any] | None:
    """Load a single Broadcast room snapshot from SQLite."""
    with _db_conn() as conn:
        row = conn.execute("SELECT snapshot_json FROM broadcast_rooms WHERE LOWER(room_id) = LOWER(?)", (room_id,)).fetchone()
    return json.loads(row["snapshot_json"]) if row else None


def delete_broadcast_room_db(room_id: str) -> bool:
    """Delete a Broadcast room from SQLite."""
    with _db_conn() as conn:
        cur = conn.execute("DELETE FROM broadcast_rooms WHERE LOWER(room_id) = LOWER(?)", (room_id,))
        return cur.rowcount > 0


def record_ad_event(placement: str, event_type: str, provider: str = "sponsor") -> dict[str, Any]:
    """Increment impression or click counts for a Broadcast/Chat ad placement."""
    p = (placement or "broadcast_chat").strip()[:40]
    prov = (provider or "sponsor").strip()[:30]
    imp = 1 if event_type == "impression" else 0
    clk = 1 if event_type == "click" else 0
    now = int(time.time())
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO ad_metrics (placement, provider, impressions, clicks, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(placement, provider) DO UPDATE SET
                impressions = impressions + excluded.impressions,
                clicks = clicks + excluded.clicks,
                updated_at = excluded.updated_at
            """,
            (p, prov, imp, clk, now),
        )
        row = conn.execute(
            "SELECT * FROM ad_metrics WHERE placement = ? AND provider = ?",
            (p, prov),
        ).fetchone()
    return dict(row) if row else {"placement": p, "provider": prov, "impressions": imp, "clicks": clk}


def get_ad_stats() -> list[dict[str, Any]]:
    """Return aggregate Broadcast ad impressions and clicks."""
    with _db_conn() as conn:
        rows = conn.execute("SELECT placement, provider, impressions, clicks, updated_at FROM ad_metrics ORDER BY updated_at DESC").fetchall()
    return [dict(r) for r in rows]


def upsert_app_rating(rater_id: str, stars: int, name: str = "Listener", comment: str = "") -> dict[str, Any]:
    """Persist or update a genuine user star rating (1-5) and return summary."""
    rid = (rater_id or secrets.token_hex(8)).strip()[:64]
    val = max(1, min(5, int(stars)))
    clean_name = (name or "Listener").strip()[:40] or "Listener"
    clean_comment = (comment or "").strip()[:240]
    now = int(time.time())
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO app_ratings (rater_id, stars, name, comment, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(rater_id) DO UPDATE SET
                stars = excluded.stars,
                name = excluded.name,
                comment = excluded.comment,
                updated_at = excluded.updated_at
            """,
            (rid, val, clean_name, clean_comment, now),
        )
    return get_rating_summary()


def get_rating_summary() -> dict[str, Any]:
    """Return aggregate count and average of stored user star ratings."""
    with _db_conn() as conn:
        agg = conn.execute("SELECT COUNT(*) AS cnt, AVG(stars) AS avg_stars FROM app_ratings").fetchone()
        recent = conn.execute(
            "SELECT stars, name, comment, updated_at FROM app_ratings ORDER BY updated_at DESC LIMIT 8"
        ).fetchall()
    total = int(agg["cnt"] or 0) if agg else 0
    avg = round(float(agg["avg_stars"] or 0.0), 2) if total else 0.0
    return {
        "totalRatings": total,
        "averageRating": avg,
        "recent": [dict(r) for r in recent],
    }


def list_followed_artists() -> list[dict[str, Any]]:
    """Return all followed artists sorted by most recently followed."""
    with _db_conn() as conn:
        rows = conn.execute(
            "SELECT artist_key, channel_id, name, thumbnail, subscribers, followed_at FROM followed_artists ORDER BY followed_at DESC"
        ).fetchall()
    return [
        {
            "artistKey": r["artist_key"],
            "channelId": r["channel_id"],
            "name": r["name"],
            "thumbnail": r["thumbnail"],
            "subscribers": r["subscribers"],
            "followedAt": r["followed_at"],
        }
        for r in rows
    ]


def follow_artist(
    name: str,
    channel_id: str = "",
    thumbnail: str = "",
    subscribers: str = "",
) -> dict[str, Any]:
    """Follow an artist (persisted by lowercase name / channelId) and return updated entry."""
    clean_name = (name or "").strip()[:120]
    clean_cid = (channel_id or "").strip()[:80]
    if not clean_name and not clean_cid:
        raise ValueError("Artist name or channelId is required")
    if not clean_name:
        clean_name = clean_cid
    artist_key = clean_name.lower()
    now = int(time.time())
    with _db_conn() as conn:
        if clean_cid:
            existing = conn.execute(
                "SELECT * FROM followed_artists WHERE channel_id = ? OR artist_key = ?",
                (clean_cid, artist_key),
            ).fetchone()
        else:
            existing = conn.execute(
                "SELECT * FROM followed_artists WHERE artist_key = ?",
                (artist_key,),
            ).fetchone()

        if existing:
            key = existing["artist_key"]
            cid = clean_cid or existing["channel_id"]
            thumb = thumbnail.strip() or existing["thumbnail"]
            subs = subscribers.strip() or existing["subscribers"]
            conn.execute(
                """
                UPDATE followed_artists
                SET channel_id = ?, name = ?, thumbnail = ?, subscribers = ?, followed_at = ?
                WHERE artist_key = ?
                """,
                (cid, clean_name, thumb, subs, now, key),
            )
            artist_key = key
        else:
            conn.execute(
                """
                INSERT INTO followed_artists (artist_key, channel_id, name, thumbnail, subscribers, followed_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (artist_key, clean_cid, clean_name, thumbnail.strip(), subscribers.strip(), now),
            )

    return {
        "artistKey": artist_key,
        "channelId": clean_cid,
        "name": clean_name,
        "thumbnail": thumbnail.strip(),
        "subscribers": subscribers.strip(),
        "followedAt": now,
    }


def unfollow_artist(name: str = "", channel_id: str = "") -> bool:
    """Remove an artist from followed_artists by channelId or name."""
    clean_name = (name or "").strip().lower()
    clean_cid = (channel_id or "").strip()
    if not clean_name and not clean_cid:
        return False
    with _db_conn() as conn:
        if clean_cid and clean_name:
            cur = conn.execute(
                "DELETE FROM followed_artists WHERE channel_id = ? OR artist_key = ?",
                (clean_cid, clean_name),
            )
        elif clean_cid:
            cur = conn.execute("DELETE FROM followed_artists WHERE channel_id = ?", (clean_cid,))
        else:
            cur = conn.execute("DELETE FROM followed_artists WHERE artist_key = ?", (clean_name,))
        return cur.rowcount > 0


def save_service_connection(
    provider: str,
    creds_obj: dict[str, Any],
    account_label: str = "",
    auth_mode: str = "token",
    hint_source: str = "",
) -> dict[str, Any]:
    """Encrypt third-party service credentials at rest and persist in service_connections."""
    from . import crypto_vault

    prov = provider.strip().lower()[:32]
    enc = crypto_vault.encrypt_json(creds_obj, context=f"conn:{prov}")
    masked = crypto_vault.mask_secret(hint_source) if hint_source else "Encrypted"
    now = int(time.time())
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO service_connections (provider, account_label, masked_hint, auth_mode, creds_enc, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(provider) DO UPDATE SET
                account_label = excluded.account_label,
                masked_hint = excluded.masked_hint,
                auth_mode = excluded.auth_mode,
                creds_enc = excluded.creds_enc,
                updated_at = excluded.updated_at
            """,
            (prov, account_label.strip()[:80], masked[:40], auth_mode.strip()[:30], enc, now),
        )
    return {
        "provider": prov,
        "connected": True,
        "accountLabel": account_label.strip()[:80],
        "maskedHint": masked[:40],
        "authMode": auth_mode.strip()[:30],
        "updatedAt": now,
    }


def get_service_connection(provider: str) -> dict[str, Any] | None:
    """Decrypt and return stored credentials for a connected provider (internal backend use only)."""
    from . import crypto_vault

    prov = provider.strip().lower()[:32]
    with _db_conn() as conn:
        row = conn.execute("SELECT * FROM service_connections WHERE provider = ?", (prov,)).fetchone()
    if not row:
        return None
    creds = crypto_vault.decrypt_json(row["creds_enc"], context=f"conn:{prov}")
    return {
        "provider": row["provider"],
        "accountLabel": row["account_label"],
        "maskedHint": row["masked_hint"],
        "authMode": row["auth_mode"],
        "creds": creds,
        "updatedAt": row["updated_at"],
    }


def list_service_connections() -> list[dict[str, Any]]:
    """Return non-sensitive connection status metadata (never includes raw tokens)."""
    with _db_conn() as conn:
        rows = conn.execute(
            "SELECT provider, account_label, masked_hint, auth_mode, updated_at FROM service_connections ORDER BY updated_at DESC"
        ).fetchall()
    return [
        {
            "provider": r["provider"],
            "connected": True,
            "accountLabel": r["account_label"],
            "maskedHint": r["masked_hint"],
            "authMode": r["auth_mode"],
            "updatedAt": r["updated_at"],
        }
        for r in rows
    ]


def delete_service_connection(provider: str) -> bool:
    prov = provider.strip().lower()[:32]
    with _db_conn() as conn:
        cur = conn.execute("DELETE FROM service_connections WHERE provider = ?", (prov,))
        return cur.rowcount > 0


def save_oauth_state(state_id: str, provider: str, payload: dict[str, Any], ttl_sec: int = 600) -> None:
    from . import crypto_vault

    now = int(time.time())
    enc = crypto_vault.encrypt_json(payload, context=f"oauth:{provider}:{state_id}")
    with _db_conn() as conn:
        conn.execute("DELETE FROM oauth_states WHERE expires_at < ?", (now,))
        conn.execute(
            "INSERT OR REPLACE INTO oauth_states (state_id, provider, payload_enc, expires_at) VALUES (?, ?, ?, ?)",
            (state_id, provider, enc, now + ttl_sec),
        )


def pop_oauth_state(state_id: str, provider: str) -> dict[str, Any] | None:
    from . import crypto_vault

    now = int(time.time())
    with _db_conn() as conn:
        row = conn.execute(
            "SELECT * FROM oauth_states WHERE state_id = ? AND provider = ?",
            (state_id, provider),
        ).fetchone()
        conn.execute("DELETE FROM oauth_states WHERE state_id = ?", (state_id,))
    if not row or int(row["expires_at"]) < now:
        return None
    return crypto_vault.decrypt_json(row["payload_enc"], context=f"oauth:{provider}:{state_id}")


def record_security_event(event_type: str, detail: str = "", client_ip: str = "", severity: str = "info") -> None:
    with _db_conn() as conn:
        conn.execute(
            "INSERT INTO security_audit_log (event_type, detail, client_ip, severity, created_at) VALUES (?, ?, ?, ?, ?)",
            (event_type, detail, client_ip, severity, int(time.time())),
        )
        conn.execute(
            "DELETE FROM security_audit_log WHERE id NOT IN (SELECT id FROM security_audit_log ORDER BY id DESC LIMIT 200)"
        )


def list_security_events(limit: int = 20) -> list[dict[str, Any]]:
    with _db_conn() as conn:
        rows = conn.execute(
            "SELECT event_type, detail, client_ip, severity, created_at FROM security_audit_log ORDER BY id DESC LIMIT ?",
            (max(1, min(50, limit)),),
        ).fetchall()
    return [dict(r) for r in rows]


def get_app_setting(key: str) -> str | None:
    with _db_conn() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return str(row["value"]) if row else None


def set_app_setting(key: str, value: str) -> None:
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (key, value, int(time.time())),
        )


def get_admin_overview_stats() -> dict[str, Any]:
    """Return aggregate analytics & user activity rows for the owner's Admin Panel."""
    with _db_conn() as conn:
        plays_row = conn.execute("SELECT COUNT(*) AS total, COUNT(DISTINCT video_id) AS uniq FROM play_history").fetchone()
        recent_plays = conn.execute(
            "SELECT video_id, title, artist, album, played_at FROM play_history ORDER BY id DESC LIMIT 20"
        ).fetchall()
        shared_row = conn.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(SUM(plays), 0) AS plays, COALESCE(SUM(likes), 0) AS likes FROM shared_playlists"
        ).fetchone()
        synced_cnt = conn.execute("SELECT COUNT(*) FROM synced_playlists").fetchone()[0]
        offline_cnt = conn.execute("SELECT COUNT(*) FROM offline_tracks").fetchone()[0]
        followed_cnt = conn.execute("SELECT COUNT(*) FROM followed_artists").fetchone()[0]
        ml_events_cnt = conn.execute("SELECT COUNT(*) FROM ml_events").fetchone()[0]
        ratings = conn.execute(
            "SELECT stars, name, comment, updated_at FROM app_ratings ORDER BY updated_at DESC LIMIT 20"
        ).fetchall()

    return {
        "totalPlays": int(plays_row["total"] or 0) if plays_row else 0,
        "uniqueTracksPlayed": int(plays_row["uniq"] or 0) if plays_row else 0,
        "recentPlays": [dict(r) for r in recent_plays],
        "sharedPlaylistsCount": int(shared_row["cnt"] or 0) if shared_row else 0,
        "sharedPlaylistPlays": int(shared_row["plays"] or 0) if shared_row else 0,
        "sharedPlaylistLikes": int(shared_row["likes"] or 0) if shared_row else 0,
        "syncedPlaylistsCount": int(synced_cnt or 0),
        "offlineTracksCount": int(offline_cnt or 0),
        "followedArtistsCount": int(followed_cnt or 0),
        "mlEventsCount": int(ml_events_cnt or 0),
        "recentRatings": [dict(r) for r in ratings],
    }
