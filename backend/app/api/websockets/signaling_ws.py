"""
Studable API — WebRTC Signaling WebSocket endpoint (Phase 11).

Endpoint: GET /api/v1/ws/signaling?ticket=<ticket>&token=<jwt>

Relays WebRTC signaling messages (SDP offer/answer, ICE candidates, call
readiness & teardown) between mutually matched verified adult peers via
Redis Pub/Sub so signaling works across multiple Uvicorn workers.

Message protocol (JSON)
-----------------------
Client -> Server:
  {"type": "signal.ready",         "conversation_id": "..."}
  {"type": "signal.offer",         "conversation_id": "...", "sdp": {...}}
  {"type": "signal.answer",        "conversation_id": "...", "sdp": {...}}
  {"type": "signal.ice_candidate", "conversation_id": "...", "candidate": {...}}
  {"type": "signal.call_declined", "conversation_id": "..."}
  {"type": "signal.call_ended",    "conversation_id": "..."}
  {"type": "heartbeat"}

Server -> Client:
  {"type": "signaling.connected",  "user_id": "..."}
  {"type": "signal.ready",         "conversation_id": "...", "peer_id": "...", "is_offerer": bool, "waiting_for_peer": bool}
  {"type": "signal.offer",         "conversation_id": "...", "sdp": {...}, "from_user_id": "..."}
  {"type": "signal.answer",        "conversation_id": "...", "sdp": {...}, "from_user_id": "..."}
  {"type": "signal.ice_candidate", "conversation_id": "...", "candidate": {...}, "from_user_id": "..."}
  {"type": "signal.call_declined", "conversation_id": "...", "from_user_id": "..."}
  {"type": "signal.call_ended",    "conversation_id": "...", "from_user_id": "...", "ended_by": "...", "reason": "..."}
  {"type": "heartbeat.ack"}
  {"type": "error",                "code": "...", "detail": "..."}
"""

from __future__ import annotations

import asyncio
import json
import logging
import secrets
import time
from typing import Optional

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from redis.asyncio import Redis

from app.api.websockets.ws_utils import WebSocketDbSession, authenticate_websocket
from app.core.config import settings
from app.core.pubsub import publish_to_user
from app.core.redis import get_redis
from app.models.conversation import Conversation
from app.models.user import User
from app.services.messaging_service import is_blocked

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Signaling WebSocket"])

_USER_CHANNEL = "channel:user:{}"
_CALL_JOINED_KEY = "signaling:call:{}:joined"
_CALL_KEY_TTL = 3600
_LEASE_TTL = 120
_RATE_WINDOW_SEC = 10.0
_RATE_MAX_MESSAGES = 120

RELAY_TYPES = {
    "signal.ready",
    "signal.offer",
    "signal.answer",
    "signal.ice_candidate",
    "signal.call_declined",
    "signal.call_ended",
}


def _sessions_key(user_id: str) -> str:
    return f"ws:signaling:sessions:{user_id}"


def _lease_key(conn_id: str) -> str:
    return f"ws:signaling:lease:{conn_id}"


def _call_joined_key(conversation_id: str) -> str:
    return _CALL_JOINED_KEY.format(conversation_id)


def _get_active_peer_id(db, conversation_id: str, user_id: str) -> Optional[str]:
    """
    Return authorized peer ID if conversation is active, unblocked, and both
    participants are verified adults (preventing adult-minor or unverified calls).
    """
    conv = db.get(Conversation, conversation_id)
    if conv is None or conv.status != "active":
        return None
    if conv.participant_a == user_id:
        peer_id = conv.participant_b
    elif conv.participant_b == user_id:
        peer_id = conv.participant_a
    else:
        return None

    if not peer_id or is_blocked(db, user_id, peer_id):
        return None

    self_user = db.get(User, user_id)
    peer_user = db.get(User, peer_id)
    if (
        self_user is None
        or peer_user is None
        or self_user.is_minor
        or peer_user.is_minor
        or not self_user.is_adult_verified
        or not peer_user.is_adult_verified
    ):
        return None

    return peer_id


async def _register_session(redis: Redis, user_id: str, conn_id: str) -> bool:
    """Prune expired leases, enforce max WebSocket connections per user, and register."""
    skey = _sessions_key(user_id)
    try:
        members = await redis.smembers(skey)
        for sid in members:
            if isinstance(sid, bytes):
                sid = sid.decode("utf-8")
            if not await redis.exists(_lease_key(sid)):
                await redis.srem(skey, sid)

        if await redis.scard(skey) >= settings.WS_MAX_CONNECTIONS_PER_USER:
            return False

        await redis.sadd(skey, conn_id)
        await redis.set(_lease_key(conn_id), user_id, ex=_LEASE_TTL)
        await redis.expire(skey, _LEASE_TTL * 2)
        return True
    except Exception:
        return True


async def _refresh_lease(redis: Redis, user_id: str, conn_id: str) -> None:
    try:
        await redis.set(_lease_key(conn_id), user_id, ex=_LEASE_TTL)
        await redis.expire(_sessions_key(user_id), _LEASE_TTL * 2)
    except Exception:
        pass


async def _unregister_session(redis: Redis, user_id: str, conn_id: str) -> None:
    try:
        await redis.delete(_lease_key(conn_id))
        await redis.srem(_sessions_key(user_id), conn_id)
    except Exception:
        pass


@router.websocket("/ws/signaling")
async def signaling_websocket(
    websocket: WebSocket,
    ticket: Optional[str] = Query(None, description="Short-lived single-use WS ticket"),
    redis: Redis = Depends(get_redis),
) -> None:
    """Authenticated WebRTC signaling WebSocket with Redis Pub/Sub fan-out."""
    if not settings.VIDEO_CALLING_ENABLED:
        await websocket.close(code=1008, reason="Video calling is disabled")
        return

    user_id = await authenticate_websocket(websocket, redis, ticket)
    if not user_id:
        return

    conn_id = secrets.token_hex(16)
    if not await _register_session(redis, user_id, conn_id):
        await websocket.close(code=1008, reason="Too many active connections")
        return

    await websocket.accept()

    pubsub = redis.pubsub()
    channel = _USER_CHANNEL.format(user_id)
    await pubsub.subscribe(channel)
    await websocket.send_json({"type": "signaling.connected", "user_id": user_id})

    async def _pubsub_reader() -> None:
        try:
            async for raw in pubsub.listen():
                if raw["type"] != "message":
                    continue
                data = raw.get("data")
                if isinstance(data, bytes):
                    data = data.decode("utf-8")
                try:
                    event = json.loads(data)
                except Exception:
                    continue
                if str(event.get("type", "")).startswith("signal."):
                    try:
                        await websocket.send_json(event)
                    except Exception:
                        break
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            logger.debug("Signaling pubsub reader error: %s", exc)

    reader_task = asyncio.create_task(_pubsub_reader())
    rate_window_start = time.monotonic()
    rate_count = 0
    active_conversation_id: Optional[str] = None
    ended_conversations_sent: set[str] = set()

    try:
        while True:
            try:
                raw_msg = await asyncio.wait_for(
                    websocket.receive_text(),
                    timeout=_LEASE_TTL,
                )
            except asyncio.TimeoutError:
                await websocket.close(code=1001, reason="Heartbeat timeout")
                break

            await _refresh_lease(redis, user_id, conn_id)

            if len(raw_msg.encode("utf-8")) > 65_536:
                await websocket.send_json({
                    "type": "error",
                    "code": "PAYLOAD_TOO_LARGE",
                    "detail": "Signaling frame exceeds maximum size.",
                })
                continue

            now = time.monotonic()
            if now - rate_window_start > _RATE_WINDOW_SEC:
                rate_window_start = now
                rate_count = 0
            rate_count += 1
            if rate_count > _RATE_MAX_MESSAGES:
                await websocket.send_json({
                    "type": "error",
                    "code": "RATE_LIMITED",
                    "detail": "Signaling rate limit exceeded.",
                })
                continue

            try:
                msg = json.loads(raw_msg)
                if not isinstance(msg, dict):
                    raise ValueError("JSON object required")
            except (json.JSONDecodeError, ValueError):
                await websocket.send_json({
                    "type": "error",
                    "code": "INVALID_JSON",
                    "detail": "Message must be valid JSON.",
                })
                continue

            msg_type = msg.get("type", "")
            if msg_type == "heartbeat":
                await websocket.send_json({"type": "heartbeat.ack"})
                continue

            if msg_type not in RELAY_TYPES:
                await websocket.send_json({
                    "type": "error",
                    "code": "UNKNOWN_TYPE",
                    "detail": f"Unknown message type: {msg_type}",
                })
                continue

            conversation_id = msg.get("conversation_id")
            if not conversation_id:
                await websocket.send_json({
                    "type": "error",
                    "code": "MISSING_CONVERSATION_ID",
                    "detail": "conversation_id is required.",
                })
                continue

            async with WebSocketDbSession(websocket) as db:
                peer_id = _get_active_peer_id(db, conversation_id, user_id)

            if peer_id is None:
                await websocket.send_json({
                    "type": "error",
                    "code": "UNAUTHORIZED",
                    "detail": "Active conversation not found or call ineligible.",
                })
                continue

            if msg_type == "signal.ready":
                active_conversation_id = conversation_id
                ended_conversations_sent.discard(conversation_id)

                jkey = _call_joined_key(conversation_id)
                await redis.sadd(jkey, user_id)
                await redis.expire(jkey, _CALL_KEY_TTL)

                members_raw = await redis.smembers(jkey)
                joined = {
                    m.decode("utf-8") if isinstance(m, bytes) else str(m)
                    for m in members_raw
                }
                both_ready = user_id in joined and peer_id in joined

                await websocket.send_json({
                    "type": "signal.ready",
                    "conversation_id": conversation_id,
                    "peer_id": peer_id,
                    "is_offerer": user_id < peer_id,
                    "waiting_for_peer": not both_ready,
                })
                if both_ready:
                    await publish_to_user(
                        redis,
                        peer_id,
                        {
                            "type": "signal.ready",
                            "conversation_id": conversation_id,
                            "peer_id": user_id,
                            "is_offerer": peer_id < user_id,
                            "waiting_for_peer": False,
                        },
                    )
                continue

            if msg_type in ("signal.offer", "signal.answer", "signal.ice_candidate"):
                active_conversation_id = conversation_id

            if msg_type in ("signal.offer", "signal.answer"):
                sdp = msg.get("sdp")
                if (
                    not isinstance(sdp, dict)
                    or not isinstance(sdp.get("type"), str)
                    or not isinstance(sdp.get("sdp"), str)
                    or len(sdp["sdp"]) > 32_768
                ):
                    await websocket.send_json({
                        "type": "error",
                        "code": "INVALID_SIGNAL_PAYLOAD",
                        "detail": "Invalid SDP payload.",
                    })
                    continue

            if msg_type == "signal.ice_candidate":
                cand = msg.get("candidate")
                if cand is not None and (not isinstance(cand, dict) or len(json.dumps(cand)) > 4096):
                    await websocket.send_json({
                        "type": "error",
                        "code": "INVALID_SIGNAL_PAYLOAD",
                        "detail": "Invalid ICE candidate payload.",
                    })
                    continue

            relay_payload: dict = {
                "type": msg_type,
                "conversation_id": conversation_id,
                "from_user_id": user_id,
            }
            if "sdp" in msg:
                relay_payload["sdp"] = msg["sdp"]
            if "candidate" in msg:
                relay_payload["candidate"] = msg["candidate"]

            if msg_type in ("signal.call_ended", "signal.call_declined"):
                ended_conversations_sent.add(conversation_id)
                if active_conversation_id == conversation_id:
                    active_conversation_id = None
                if msg_type == "signal.call_ended":
                    relay_payload["ended_by"] = user_id
                    relay_payload["reason"] = "user_ended"
                await redis.delete(_call_joined_key(conversation_id))

            await publish_to_user(redis, peer_id, relay_payload)
            if msg_type == "signal.call_ended":
                await websocket.send_json(relay_payload)

    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.debug("Signaling WS error for user %s: %s", user_id, exc)
    finally:
        # Notify peer cleanly if this participant dropped unexpectedly mid-call
        if (
            active_conversation_id
            and active_conversation_id not in ended_conversations_sent
        ):
            try:
                await redis.srem(_call_joined_key(active_conversation_id), user_id)
                async with WebSocketDbSession(websocket) as db:
                    peer_id = _get_active_peer_id(db, active_conversation_id, user_id)
                if peer_id:
                    await publish_to_user(
                        redis,
                        peer_id,
                        {
                            "type": "signal.call_ended",
                            "conversation_id": active_conversation_id,
                            "from_user_id": user_id,
                            "ended_by": user_id,
                            "reason": "peer_disconnected",
                        },
                    )
            except Exception:
                pass

        reader_task.cancel()
        await _unregister_session(redis, user_id, conn_id)
        try:
            await pubsub.unsubscribe(channel)
            await pubsub.aclose()
        except Exception:
            pass
