"""
Studable API — WebRTC configuration and ICE server credential endpoints (Phase 11).

Endpoints:
  GET  /api/v1/webrtc/config           Public feature-flag status
  POST /api/v1/webrtc/ice-servers      Authenticated — returns ICE server config

The ICE server endpoint generates short-lived TURN credentials using
HMAC-SHA1 keyed on TURN_SECRET (coturn long-term-credential / REST algorithm).
If TURN_SECRET or TURN_HOST is not configured, it returns STUN-only config,
which works for same-network peers but may fail across symmetric NATs.
"""

import hashlib
import hmac
import logging
import time
from base64 import b64encode
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel

from app.core.config import settings
from app.core.dependencies import get_current_user
from app.core.limiter import limiter
from app.models.user import User

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/webrtc", tags=["WebRTC"])


class IceServersRequest(BaseModel):
    relay_only: bool = False


def _make_stun_servers() -> List[Dict[str, Any]]:
    """Parse STUN_URLS env var into ICE server dicts."""
    urls = [u.strip() for u in settings.STUN_URLS.split(",") if u.strip()]
    return [{"urls": url} for url in urls]


def _make_turn_credentials(username_base: str) -> Optional[Dict[str, Any]]:
    """
    Generate short-lived TURN credentials using the coturn REST API algorithm.
    Returns None if TURN_SECRET or TURN_HOST is not configured.

    Credential lifetime: 24 hours (86400 s).
    Format: username = "<expiry>:<username_base>"
            credential = base64(HMAC-SHA1(TURN_SECRET, username))
    """
    if not settings.TURN_SECRET or not settings.TURN_HOST:
        return None

    expiry = int(time.time()) + 86400
    username = f"{expiry}:{username_base}"
    mac = hmac.new(
        settings.TURN_SECRET.encode("utf-8"),
        username.encode("utf-8"),
        hashlib.sha1,
    )
    credential = b64encode(mac.digest()).decode("utf-8")

    host = settings.TURN_HOST.strip()
    port = settings.TURN_PORT
    tls_port = settings.TURN_TLS_PORT

    return {
        "urls": [
            f"turn:{host}:{port}",
            f"turn:{host}:{port}?transport=tcp",
            f"turns:{host}:{tls_port}?transport=tcp",
        ],
        "username": username,
        "credential": credential,
        "credentialType": "password",
    }


@router.get(
    "/config",
    summary="WebRTC feature-flag status",
    description=(
        "Returns whether video/audio calling is enabled and whether a TURN "
        "server is provisioned. No authentication required."
    ),
)
def get_webrtc_config(response: Response) -> Dict[str, Any]:
    """Public endpoint — safe to call before or after login to gate call UI."""
    response.headers["Cache-Control"] = "no-store"
    return {
        "video_calling_enabled": settings.VIDEO_CALLING_ENABLED,
        "has_turn": bool(settings.TURN_SECRET and settings.TURN_HOST),
        "turn_force_relay": settings.TURN_FORCE_RELAY,
        "stun_urls": [u.strip() for u in settings.STUN_URLS.split(",") if u.strip()],
    }


@router.post(
    "/ice-servers",
    summary="Get ICE server credentials",
    description=(
        "Authenticated endpoint. Returns ICE server configuration including "
        "short-lived TURN credentials if a TURN server is configured."
    ),
)
@limiter.limit(settings.RATE_LIMIT_WEBRTC)
def get_ice_servers(
    request: Request,
    response: Response,
    body: Optional[IceServersRequest] = Body(default=None),
    current_user: User = Depends(get_current_user),
) -> Dict[str, Any]:
    """
    Returns RTCConfiguration payload ready for ``new RTCPeerConnection(config)``.

    Gated by VIDEO_CALLING_ENABLED and adult verification.
    Credentials remain valid for 24 hours.
    """
    if not settings.VIDEO_CALLING_ENABLED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Audio and video calling is currently disabled.",
        )

    if current_user.is_minor or not current_user.is_adult_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Verified adult (18+) status is required for WebRTC calls.",
        )

    response.headers["Cache-Control"] = "no-store"
    ice_servers: List[Dict[str, Any]] = _make_stun_servers()

    turn = _make_turn_credentials(current_user.id)
    if turn:
        ice_servers.append(turn)

    want_relay = bool(turn) and (settings.TURN_FORCE_RELAY or bool(body and body.relay_only))

    return {
        "iceServers": ice_servers,
        "iceCandidatePoolSize": 10,
        "iceTransportPolicy": "relay" if want_relay else "all",
    }
