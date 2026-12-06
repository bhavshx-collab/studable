"""
Studable API — Matching WebSocket endpoint (Phase 5).

Endpoint: GET /api/v1/ws/matching?ticket=<ticket>&token=<jwt>

Provides low-latency bi-directional real-time matching updates:
- matching.status
- matching.queued
- matching.found
- matching.accepted
- matching.peer_accepted
- matching.rejected
- matching.expired
- matching.completed
- matching.cancelled
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Optional

from fastapi import APIRouter, Depends, Query, WebSocket, WebSocketDisconnect
from redis.asyncio import Redis

from app.api.websockets.ws_utils import WebSocketDbSession, WsRateLimiter, authenticate_websocket
from app.core.redis import get_redis
from app.services.matching_service import cancel_queue, get_match_status

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Matching WebSocket"])


@router.websocket("/ws/matching")
async def matching_websocket(
    websocket: WebSocket,
    ticket: Optional[str] = Query(None, description="Short-lived opaque WS ticket"),
    redis: Redis = Depends(get_redis),
) -> None:
    """Real-time matching lifecycle WebSocket."""
    # ── 1. Authenticate ───────────────────────────────────────────────────────
    user_id = await authenticate_websocket(websocket, redis, ticket)
    if not user_id:
        return

    # ── 2. Accept & Subscribe BEFORE Initial Snapshot ─────────────────────────
    await websocket.accept()
    logger.info("Matching WS connected: user=%s", user_id)

    pubsub = redis.pubsub()
    channel = f"channel:user:{user_id}"
    await pubsub.subscribe(channel)

    async with WebSocketDbSession(websocket) as db:
        initial_status = await get_match_status(redis, db, user_id)
        await websocket.send_json({
            "type": "matching.status",
            "user_id": user_id,
            "data": initial_status,
        })

    # ── 3. Forward Pub/Sub Channel Events ─────────────────────────────────────
    pubsub_task: Optional[asyncio.Task] = None

    async def _pubsub_forwarder():
        pubsub_failed = False
        try:
            async for message in pubsub.listen():
                if message and message.get("type") == "message":
                    raw_data = message.get("data")
                    if isinstance(raw_data, bytes):
                        raw_data = raw_data.decode("utf-8")
                    if raw_data:
                        await websocket.send_text(raw_data)
        except asyncio.CancelledError:
            pass
        except Exception as p_exc:
            pubsub_failed = True
            logger.debug("Pubsub forwarder error: %s", p_exc)
        finally:
            try:
                await pubsub.unsubscribe(channel)
                await pubsub.aclose()
            except Exception:
                pass
            if pubsub_failed:
                try:
                    await websocket.close(code=1011, reason="Pub/Sub stream interrupted")
                except Exception:
                    pass

    pubsub_task = asyncio.create_task(_pubsub_forwarder())

    # ── 4. Message loop ───────────────────────────────────────────────────────
    ws_limiter = WsRateLimiter(max_messages=60, window_seconds=10.0)
    try:
        while True:
            raw = await websocket.receive_text()
            if len(raw.encode("utf-8")) > 4096 or not ws_limiter.allow():
                continue
            try:
                data = json.loads(raw)
                if not isinstance(data, dict):
                    continue
            except json.JSONDecodeError:
                continue

            msg_type = data.get("type")
            if msg_type == "ping":
                await websocket.send_json({"type": "pong"})
            elif msg_type == "heartbeat":
                await websocket.send_json({"type": "heartbeat.ack"})
            elif msg_type == "cancel":
                async with WebSocketDbSession(websocket) as db_session:
                    await cancel_queue(redis, db_session, user_id)

    except WebSocketDisconnect:
        logger.info("Matching WS disconnected: user=%s", user_id)
    except Exception as exc:
        logger.warning("Matching WS unexpected error: user=%s: %s", user_id, exc)
    finally:
        if pubsub_task and not pubsub_task.done():
            pubsub_task.cancel()
