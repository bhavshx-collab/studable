"""
Studable API — Shared WebSocket authentication & DB session helpers.

Used by WebRTC signaling WebSocket to authenticate short-lived tickets / JWTs,
validate origins in production, verify active non-suspended user records, and
respect FastAPI dependency overrides during testing.
"""

from __future__ import annotations

import logging
from typing import Optional

from fastapi import WebSocket
from redis.asyncio import Redis

from app.core.config import settings
from app.core.database import SessionLocal, get_db
from app.core.security import decode_access_token
from app.models.user import User

logger = logging.getLogger(__name__)


class WebSocketDbSession:
    """
    Async context manager providing a SQLAlchemy Session that respects
    ``app.dependency_overrides[get_db]`` in tests and falls back to
    ``SessionLocal()`` in production.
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


async def authenticate_websocket(
    websocket: WebSocket,
    redis: Redis,
    ticket: Optional[str],
    token: Optional[str],
) -> Optional[str]:
    """
    Validate ticket (single-use) or bearer JWT, verify origin in production,
    and verify user exists and is neither deleted nor suspended.

    Returns authenticated user_id or closes the socket and returns None.
    """
    user_id: Optional[str] = None

    if ticket:
        try:
            cached = await redis.get(f"ws:ticket:{ticket}")
            if cached:
                user_id = cached.decode("utf-8") if isinstance(cached, bytes) else cached
                await redis.delete(f"ws:ticket:{ticket}")
        except Exception as exc:
            logger.warning("Redis error checking WS ticket: %s", exc)

    if not user_id and token:
        try:
            payload = decode_access_token(token)
            user_id = payload.get("sub")
        except Exception:
            user_id = None

    if not user_id:
        await websocket.close(code=1008, reason="Invalid or expired ticket/token")
        return None

    origin = websocket.headers.get("origin")
    if origin and settings.is_production:
        normalized_origin = origin.strip().rstrip("/")
        if normalized_origin not in settings.CORS_ORIGINS:
            await websocket.close(code=1008, reason="Origin not allowed")
            return None

    async with WebSocketDbSession(websocket) as db:
        user = db.get(User, user_id)
        if user is None or user.deleted_at is not None or user.is_suspended:
            await websocket.close(code=1008, reason="Account unavailable or suspended")
            return None

    return user_id

