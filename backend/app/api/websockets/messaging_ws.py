"""
Studable API — Messaging WebSocket endpoint (Phase 6).

Endpoint: GET /api/v1/ws/messaging?ticket=<ticket>&token=<jwt>

Message protocol (JSON)
-----------------------
Client → Server:
  {"type": "message.send",      "conversation_id": "...", "content": "...", "client_message_id": "..."}
  {"type": "message.delivered", "conversation_id": "...", "message_id": "..."}
  {"type": "typing.start",      "conversation_id": "..."}
  {"type": "typing.stop",       "conversation_id": "..."}
  {"type": "message.read",      "conversation_id": "..."}
  {"type": "conversation.end",  "conversation_id": "..."}
  {"type": "heartbeat"}

Server → Client (forwarded from Redis Pub/Sub or direct):
  {"type": "messaging.connected", "user_id": "..."}
  {"type": "message.sent",        "conversation_id": "...", "client_message_id": "...", "message": {...}}
  {"type": "message.new",         "conversation_id": "...", "message": {...}}
  {"type": "message.delivered",   "conversation_id": "...", "message_id": "..."}
  {"type": "message.read",        "conversation_id": "...", "reader_id": "..."}
  {"type": "typing.start",        "conversation_id": "...", "user_id": "..."}
  {"type": "typing.stop",         "conversation_id": "...", "user_id": "..."}
  {"type": "conversation.ended",  "conversation_id": "...", "ended_by": "..."}
  {"type": "heartbeat.ack"}
  {"type": "error",               "code": "...", "detail": "...", ...}
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from redis.asyncio import Redis

from app.core.config import settings
from app.core.database import SessionLocal, get_db
from app.core.redis import get_redis
from app.core.security import decode_access_token
from app.models.user import User
from app.services.messaging_service import (
    end_conversation,
    get_conversation_or_none,
    mark_message_delivered,
    mark_messages_read,
    publish_typing,
    send_message,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Messaging WebSocket"])

_USER_CHANNEL = "channel:user:{}"


def _sessions_key(user_id: str) -> str:
    return f"ws:messaging:sessions:{user_id}"


def _lease_key(conn_id: str) -> str:
    return f"ws:messaging:lease:{conn_id}"


async def _prune_and_register_ws_session(
    redis: Redis,
    user_id: str,
    conn_id: str,
    ttl: int,
) -> bool:
    """Prune expired leases, enforce max connection limit, and register this connection."""
    skey = _sessions_key(user_id)
    try:
        members = await redis.smembers(skey)
        for sid in members:
            if isinstance(sid, bytes):
                sid = sid.decode("utf-8")
            if not await redis.exists(_lease_key(sid)):
                await redis.srem(skey, sid)

        current_count = await redis.scard(skey)
        if current_count >= settings.WS_MAX_CONNECTIONS_PER_USER:
            return False

        await redis.sadd(skey, conn_id)
        await redis.set(_lease_key(conn_id), user_id, ex=ttl)
        await redis.expire(skey, ttl * 2)
        return True
    except Exception as exc:
        logger.debug("Redis tracking fallback on WS messaging connect: %s", exc)
        return True


async def _refresh_ws_lease(redis: Redis, user_id: str, conn_id: str, ttl: int) -> None:
    try:
        await redis.set(_lease_key(conn_id), user_id, ex=ttl)
        await redis.expire(_sessions_key(user_id), ttl * 2)
    except Exception:
        pass


async def _unregister_ws_session(redis: Redis, user_id: str, conn_id: str) -> None:
    try:
        await redis.delete(_lease_key(conn_id))
        await redis.srem(_sessions_key(user_id), conn_id)
    except Exception:
        pass


@router.websocket("/ws/messaging")
async def messaging_websocket(
    websocket: WebSocket,
    ticket: Optional[str] = Query(None),
    token: Optional[str] = Query(None),
    redis: Redis = Depends(get_redis),
) -> None:
    """Real-time messaging WebSocket, authenticated via ticket or JWT."""

    # ── 1. Authenticate ──────────────────────────────────────────────────────
    user_id: Optional[str] = None

    if ticket:
        try:
            cached = await redis.get(f"ws:ticket:{ticket}")
            if cached:
                user_id = cached.decode("utf-8") if isinstance(cached, bytes) else cached
                await redis.delete(f"ws:ticket:{ticket}")
        except Exception as exc:
            logger.warning("Redis error checking ticket: %s", exc)

    if not user_id and token:
        try:
            payload = decode_access_token(token)
            user_id = payload.get("sub")
        except Exception:
            pass

    if not user_id:
        await websocket.close(code=1008, reason="Invalid or expired ticket/token")
        return

    # Origin verification in production
    origin = websocket.headers.get("origin")
    if origin and settings.is_production:
        normalized_origin = origin.strip().rstrip("/")
        if normalized_origin not in settings.CORS_ORIGINS:
            await websocket.close(code=1008, reason="Origin not allowed")
            return

    # Verify account is active (not deleted or suspended)
    async with _db_session(websocket) as db:
        user = db.get(User, user_id)
        if user is None or user.deleted_at is not None or user.is_suspended:
            await websocket.close(code=1008, reason="Account unavailable or suspended")
            return

    lease_ttl = max(settings.PRESENCE_TTL_SECONDS * 2, 120)
    conn_id = secrets.token_hex(16)

    if not await _prune_and_register_ws_session(redis, user_id, conn_id, lease_ttl):
        await websocket.close(code=1008, reason="Too many active connections")
        return

    await websocket.accept()

    # ── 2. Subscribe to Redis Pub/Sub BEFORE acknowledging connection ──────────
    pubsub = redis.pubsub()
    channel = _USER_CHANNEL.format(user_id)
    await pubsub.subscribe(channel)

    await websocket.send_text(json.dumps({"type": "messaging.connected", "user_id": user_id}))

    async def _pubsub_forwarder() -> None:
        try:
            async for raw_msg in pubsub.listen():
                if raw_msg["type"] != "message":
                    continue
                data = raw_msg.get("data")
                if isinstance(data, bytes):
                    data = data.decode("utf-8")
                try:
                    evt = json.loads(data)
                except Exception:
                    continue
                # Forward messaging, connection, notification & session events
                evt_type = evt.get("type", "")
                if (
                    evt_type.startswith(("message.", "typing.", "conversation.", "connection.", "notification."))
                    or evt_type == "auth.session_revoked"
                ):
                    try:
                        await websocket.send_text(json.dumps(evt))
                    except Exception:
                        break
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            logger.debug("Messaging pubsub forwarder error: %s", exc)

    forwarder_task = asyncio.create_task(_pubsub_forwarder())

    # ── 3. Main receive loop ─────────────────────────────────────────────────
    try:
        while True:
            try:
                raw = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=lease_ttl,
                )
            except asyncio.TimeoutError:
                await websocket.close(code=1001, reason="Heartbeat timeout")
                break

            await _refresh_ws_lease(redis, user_id, conn_id, lease_ttl)

            try:
                msg = json.loads(raw)
            except Exception:
                await websocket.send_text(json.dumps({"type": "error", "code": "INVALID_JSON", "detail": "Invalid JSON"}))
                continue

            msg_type = msg.get("type", "")

            if msg_type == "heartbeat":
                await websocket.send_text(json.dumps({"type": "heartbeat.ack"}))

            elif msg_type == "message.send":
                conv_id = msg.get("conversation_id", "")
                content = msg.get("content", "")
                client_msg_id = msg.get("client_message_id")
                if not conv_id or not isinstance(content, str) or not content.strip():
                    await websocket.send_text(json.dumps({
                        "type": "error",
                        "code": "MISSING_FIELDS",
                        "client_message_id": client_msg_id,
                        "conversation_id": conv_id,
                        "detail": "conversation_id and content required",
                    }))
                    continue
                async with _db_session(websocket) as db:
                    result = await send_message(
                        db,
                        redis,
                        conv_id,
                        user_id,
                        content,
                        client_message_id=client_msg_id,
                    )
                if result is None:
                    await websocket.send_text(json.dumps({
                        "type": "error",
                        "code": "SEND_FAILED",
                        "client_message_id": client_msg_id,
                        "conversation_id": conv_id,
                        "detail": "Could not send message",
                    }))
                else:
                    # Direct ack to sender so UI immediately transitions sending -> sent
                    ack_msg = {
                        "id": result.id,
                        "conversation_id": conv_id,
                        "sender_id": user_id,
                        "content": result.content,
                        "status": result.status,
                        "created_at": result.created_at.isoformat(),
                    }
                    if client_msg_id:
                        ack_msg["client_message_id"] = client_msg_id
                    await websocket.send_text(json.dumps({
                        "type": "message.sent",
                        "conversation_id": conv_id,
                        "client_message_id": client_msg_id,
                        "message": ack_msg,
                    }))

            elif msg_type == "message.delivered":
                conv_id = msg.get("conversation_id", "")
                mid = msg.get("message_id", "")
                if conv_id and mid:
                    async with _db_session(websocket) as db:
                        await mark_message_delivered(db, redis, conv_id, mid, user_id)

            elif msg_type in ("typing.start", "typing.stop"):
                conv_id = msg.get("conversation_id", "")
                if conv_id:
                    async with _db_session(websocket) as db:
                        conv = get_conversation_or_none(db, conv_id, user_id)
                        if conv and conv.status == "active":
                            peer_id = (
                                conv.participant_b if conv.participant_a == user_id else conv.participant_a
                            )
                            if peer_id:
                                await publish_typing(redis, conv_id, user_id, peer_id, msg_type == "typing.start")

            elif msg_type == "message.read":
                conv_id = msg.get("conversation_id", "")
                if conv_id:
                    async with _db_session(websocket) as db:
                        await mark_messages_read(db, redis, conv_id, user_id)

            elif msg_type == "conversation.end":
                conv_id = msg.get("conversation_id", "")
                if conv_id:
                    async with _db_session(websocket) as db:
                        await end_conversation(db, redis, conv_id, user_id)

            else:
                await websocket.send_text(json.dumps({
                    "type": "error",
                    "code": "UNKNOWN_TYPE",
                    "detail": f"Unknown message type: {msg_type}",
                }))

    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.warning("Messaging WS error for user %s: %s", user_id, exc)
    finally:
        forwarder_task.cancel()
        await _unregister_ws_session(redis, user_id, conn_id)
        try:
            await pubsub.unsubscribe(channel)
            await pubsub.aclose()
        except Exception:
            pass


class _db_session:
    """
    Async context manager that provides a SQLAlchemy Session.
    Respects FastAPI dependency overrides during testing while using SessionLocal in production.
    """

    def __init__(self, websocket: Optional[WebSocket] = None):
        self._websocket = websocket
        self._db = None
        self._gen = None
        self._owns_session = True

    async def __aenter__(self):
        override = None
        if self._websocket is not None:
            app_obj = self._websocket.scope.get("app")
            if app_obj is not None:
                override = app_obj.dependency_overrides.get(get_db)

        if override is not None:
            res = override()
            if hasattr(res, "__next__"):
                self._gen = res
                self._db = next(res)
            else:
                self._db = res
            self._owns_session = False
            return self._db

        self._db = SessionLocal()
        self._owns_session = True
        return self._db

    async def __aexit__(self, *_):
        if self._gen is not None:
            try:
                next(self._gen, None)
            except Exception:
                pass
        elif self._owns_session and self._db is not None:
            self._db.close()
