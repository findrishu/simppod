"""Real-time Broadcast (Listen Together + Live Chat) room manager for SimpPod."""

from __future__ import annotations

import asyncio
from dataclasses import dataclass, field
import secrets
import time
from typing import Any

from fastapi import WebSocket

from . import db


@dataclass
class BroadcastRoom:
    room_id: str
    title: str
    host_name: str
    created_at: float = field(default_factory=time.time)
    current_track: dict[str, Any] | None = None
    is_playing: bool = False
    position_sec: float = 0.0
    updated_at: float = field(default_factory=time.time)
    queue: list[dict[str, Any]] = field(default_factory=list)
    chat: list[dict[str, Any]] = field(default_factory=list)
    listeners: dict[str, str] = field(default_factory=dict)
    sockets: dict[str, WebSocket] = field(default_factory=dict)

    def effective_position(self) -> float:
        pos = max(0.0, float(self.position_sec or 0.0))
        if self.is_playing and self.current_track:
            pos += max(0.0, time.time() - self.updated_at)
            dur = float(self.current_track.get("durationSec") or 0)
            if dur > 0:
                pos = min(pos, dur)
        return round(pos, 2)

    def to_snapshot(self) -> dict[str, Any]:
        return {
            "roomId": self.room_id,
            "title": self.title,
            "hostName": self.host_name,
            "createdAt": int(self.created_at),
            "currentTrack": self.current_track,
            "isPlaying": self.is_playing,
            "positionSec": self.effective_position(),
            "queue": self.queue[:50],
            "listenerCount": len(self.listeners) or 1,
            "listeners": [{"id": k, "name": v} for k, v in self.listeners.items()],
            "chat": self.chat[-80:],
        }


_ROOMS: dict[str, BroadcastRoom] = {}


def create_room(
    title: str = "Live Listening Party",
    host_name: str = "Host",
    current_track: dict[str, Any] | None = None,
    is_playing: bool = False,
    position_sec: float = 0.0,
    queue: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    room_id = f"live-{secrets.token_hex(3)}"
    clean_title = (title or "Live Listening Party").strip()[:80]
    clean_host = (host_name or "Host").strip()[:40]
    room = BroadcastRoom(
        room_id=room_id,
        title=clean_title,
        host_name=clean_host,
        current_track=current_track,
        is_playing=bool(is_playing and current_track),
        position_sec=float(position_sec or 0.0),
        updated_at=time.time(),
        queue=list(queue or [])[:50],
        listeners={"host": clean_host},
        chat=[
            {
                "id": f"sys_{int(time.time() * 1000)}",
                "sender": "System",
                "text": f"{clean_host} started '{clean_title}'",
                "isSystem": True,
                "timestamp": int(time.time()),
            }
        ],
    )
    _ROOMS[room_id] = room
    snap = room.to_snapshot()
    try:
        db.upsert_broadcast_room(room_id, snap)
    except Exception:
        pass
    return snap


def _hydrate_room(snap: dict[str, Any]) -> BroadcastRoom:
    listeners_map = {
        str(l.get("id") or f"u_{i}"): str(l.get("name") or "Listener")
        for i, l in enumerate(snap.get("listeners") or [])
        if isinstance(l, dict)
    }
    if not listeners_map and snap.get("hostName"):
        listeners_map = {"host": str(snap["hostName"])}
    return BroadcastRoom(
        room_id=snap["roomId"],
        title=snap.get("title") or "Listening Room",
        host_name=snap.get("hostName") or "Host",
        created_at=float(snap.get("createdAt") or time.time()),
        current_track=snap.get("currentTrack"),
        is_playing=bool(snap.get("isPlaying")),
        position_sec=float(snap.get("positionSec") or 0.0),
        updated_at=time.time(),
        queue=list(snap.get("queue") or [])[:50],
        chat=list(snap.get("chat") or [])[-80:],
        listeners=listeners_map,
    )


def list_rooms() -> list[dict[str, Any]]:
    try:
        for snap in db.list_broadcast_rooms_db():
            rid = snap.get("roomId")
            if rid and rid not in _ROOMS:
                _ROOMS[rid] = _hydrate_room(snap)
    except Exception:
        pass
    now = time.time()
    stale = [rid for rid, r in _ROOMS.items() if not r.sockets and (now - r.updated_at) > 21600]
    for rid in stale:
        _ROOMS.pop(rid, None)
    rooms = sorted(_ROOMS.values(), key=lambda r: (len(r.listeners), r.updated_at), reverse=True)
    return [r.to_snapshot() for r in rooms]


def get_room(room_id: str) -> BroadcastRoom | None:
    rid = (room_id or "").strip().rstrip("/").split("/")[-1].lower()
    for k, v in _ROOMS.items():
        if k.lower() == rid:
            return v
    try:
        snap = db.get_broadcast_room_db(rid)
        if snap:
            room = _hydrate_room(snap)
            _ROOMS[room.room_id] = room
            return room
    except Exception:
        pass
    return None


def join_room_http(
    room_id: str,
    listener_name: str = "Listener",
    bootstrap: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    rid = (room_id or "").strip().rstrip("/").split("/")[-1].split("?")[0].lower()
    if not rid:
        return None
    room = get_room(rid)
    if not room and isinstance(bootstrap, dict) and (
        bootstrap.get("title") or bootstrap.get("hostName") or bootstrap.get("currentTrack")
    ):
        room = _hydrate_room({**bootstrap, "roomId": rid})
        _ROOMS[room.room_id] = room
    if not room:
        return None
    clean_name = (listener_name or "Listener").strip()[:40] or "Listener"
    lkey = f"http_{clean_name.lower()}"
    room.listeners[lkey] = clean_name
    room.updated_at = time.time()
    snap = room.to_snapshot()
    try:
        db.upsert_broadcast_room(room.room_id, snap)
    except Exception:
        pass
    return snap


def delete_room(room_id: str) -> BroadcastRoom | None:
    rid = (room_id or "").strip().rstrip("/").split("/")[-1].lower()
    target_key = next((k for k in _ROOMS if k.lower() == rid), None)
    removed = _ROOMS.pop(target_key, None) if target_key else None
    try:
        db.delete_broadcast_room_db(rid)
    except Exception:
        pass
    return removed


def sync_room_state(
    room_id: str,
    current_track: dict[str, Any] | None = None,
    is_playing: bool | None = None,
    position_sec: float | None = None,
    queue: list[dict[str, Any]] | None = None,
) -> dict[str, Any] | None:
    room = get_room(room_id)
    if not room:
        return None
    if current_track is not None:
        room.current_track = current_track
    if is_playing is not None:
        room.is_playing = bool(is_playing)
    if position_sec is not None:
        room.position_sec = max(0.0, float(position_sec))
    if queue is not None:
        room.queue = list(queue)[:50]
    room.updated_at = time.time()
    snap = room.to_snapshot()
    try:
        db.upsert_broadcast_room(room.room_id, snap)
    except Exception:
        pass
    return snap


def add_chat_message(room_id: str, sender: str, text: str, is_system: bool = False) -> dict[str, Any] | None:
    room = get_room(room_id)
    clean_text = (text or "").strip()[:500]
    if not room or not clean_text:
        return None
    msg = {
        "id": f"msg_{secrets.token_hex(4)}",
        "sender": (sender or "Listener").strip()[:40],
        "text": clean_text,
        "isSystem": is_system,
        "timestamp": int(time.time()),
    }
    room.chat.append(msg)
    if len(room.chat) > 150:
        room.chat = room.chat[-150:]
    room.updated_at = time.time()
    try:
        db.upsert_broadcast_room(room.room_id, room.to_snapshot())
    except Exception:
        pass
    return msg


async def broadcast_event(room_id: str, payload: dict[str, Any], exclude_client: str | None = None) -> None:
    room = _ROOMS.get(room_id.strip())
    if not room:
        return
    dead: list[str] = []
    for cid, ws in list(room.sockets.items()):
        if exclude_client and cid == exclude_client:
            continue
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(cid)
    for cid in dead:
        room.sockets.pop(cid, None)
        room.listeners.pop(cid, None)


def register_socket(room_id: str, client_id: str, name: str, ws: WebSocket) -> BroadcastRoom | None:
    room = _ROOMS.get(room_id.strip())
    if not room:
        return None
    room.sockets[client_id] = ws
    room.listeners[client_id] = (name or "Listener").strip()[:40]
    return room


def unregister_socket(room_id: str, client_id: str) -> str | None:
    room = _ROOMS.get(room_id.strip())
    if not room:
        return None
    room.sockets.pop(client_id, None)
    return room.listeners.pop(client_id, None)
