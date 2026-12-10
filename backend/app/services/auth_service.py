"""
Studable API — Auth service layer.

Business logic for registration, login, token refresh, logout, and
password reset / email verification workflows.

This layer is intentionally decoupled from FastAPI request/response objects
so that it is fully testable without spinning up an HTTP server.
"""

from __future__ import annotations

import logging
import re
import secrets
from datetime import datetime, timezone
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session

from app.core.security_audit import audit_security_event

from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    refresh_token_expiry,
    verify_password,
)
from app.models.auth import RefreshToken
from app.models.connection import Connection
from app.models.user import User
from app.schemas.auth import (
    LoginRequest,
    RegisterRequest,
    RegisterResponse,
    TokenResponse,
    UserMeResponse,
)

logger = logging.getLogger(__name__)

# Pre-computed valid argon2 hash for timing attack defense on non-existent users
_DUMMY_HASH = hash_password("dummy_password_for_timing_defense")


# ── Registration ──────────────────────────────────────────────────────────────

def register_user(payload: RegisterRequest, db: Session) -> tuple[User, str, str]:
    """
    Create a new user account.

    Returns (user, raw_access_token, raw_refresh_token).
    Raises HTTPException 400/409 on validation failures.
    """
    # Normalise email to lower-case for deduplication.
    email = payload.email.lower()
    username = payload.username.lower()

    # Duplicate email check
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with that email address already exists.",
        )

    # Duplicate username check
    if db.scalar(select(User).where(User.username == username)):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="That username is already taken.",
        )

    is_minor = payload.age is not None and payload.age < 18
    is_adult_verified = payload.age is not None and payload.age >= 18

    user = User(
        username=username,
        email=email,
        password_hash=hash_password(payload.password),
        display_name=payload.display_name.strip(),
        role="member",
        is_verified=False,
        is_adult_verified=is_adult_verified,
        is_minor=is_minor,
        onboarding_completed=True,
        auth_provider="local",
        is_suspended=False,
    )
    db.add(user)
    db.flush()  # Get user.id without committing yet.

    raw_access = create_access_token(subject=user.id, role=user.role)
    raw_refresh, _ = _create_refresh_token(db, user)

    db.commit()
    db.refresh(user)

    logger.info("New user registered: id=%s username=%s", user.id, user.username)
    return user, raw_access, raw_refresh


# ── Login ─────────────────────────────────────────────────────────────────────

def login_user(payload: LoginRequest, db: Session) -> tuple[User, str, str]:
    """
    Validate credentials and issue a new token pair.

    Deliberately returns the same error for unknown email and wrong password
    to prevent user enumeration.
    """
    email = payload.email.lower()
    user = db.scalar(select(User).where(User.email == email))

    _invalid_creds_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid email or password.",
    )

    if user is None or user.deleted_at is not None or not user.password_hash:
        # Still run a dummy verify to defend against timing attacks.
        verify_password(payload.password, _DUMMY_HASH)
        audit_security_event("login_failed", reason="unknown_account")
        raise _invalid_creds_exc

    if not verify_password(payload.password, user.password_hash):
        audit_security_event("login_failed", user_id=user.id, reason="invalid_password")
        raise _invalid_creds_exc

    if user.is_suspended:
        audit_security_event("login_blocked_suspended", user_id=user.id)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been suspended. Contact support.",
        )

    raw_access = create_access_token(subject=user.id, role=user.role)
    raw_refresh, _ = _create_refresh_token(db, user)

    db.commit()
    logger.info("User logged in: id=%s", user.id)
    return user, raw_access, raw_refresh


# ── Refresh ───────────────────────────────────────────────────────────────────

def refresh_access_token(raw_refresh: str, db: Session) -> tuple[User, str, str]:
    """
    Validate a refresh token, revoke it (rotation), and issue a new pair.
    """
    token_hash = hash_refresh_token(raw_refresh)
    record = db.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == token_hash)
    )

    _invalid_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Invalid or expired refresh token.",
    )

    if record is None:
        raise _invalid_exc

    if record.revoked:
        # Token reuse detection: revoke the entire refresh token family for safety.
        db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == record.user_id, RefreshToken.revoked == False)
            .values(revoked=True)
        )
        db.commit()
        audit_security_event("refresh_token_reuse_detected", user_id=record.user_id)
        raise _invalid_exc

    expires_at = record.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at < datetime.now(timezone.utc):
        raise _invalid_exc

    # Rotate: revoke old token.
    record.revoked = True
    db.flush()

    user = db.get(User, record.user_id)
    if user is None or user.deleted_at is not None or user.is_suspended:
        raise _invalid_exc

    raw_access = create_access_token(subject=user.id, role=user.role)
    raw_new_refresh, _ = _create_refresh_token(db, user)

    db.commit()
    return user, raw_access, raw_new_refresh


# ── Logout ────────────────────────────────────────────────────────────────────

def logout_user(raw_refresh: str | None, db: Session) -> None:
    """Revoke the supplied refresh token (if present and valid)."""
    if not raw_refresh:
        return
    token_hash = hash_refresh_token(raw_refresh)
    record = db.scalar(
        select(RefreshToken).where(RefreshToken.token_hash == token_hash)
    )
    if record and not record.revoked:
        record.revoked = True
        db.commit()


async def revoke_all_user_sessions(user_id: str, db: Session, redis: Any = None) -> int:
    """
    Revoke all active refresh tokens and presence sessions for a user.
    Used on password change, password reset, account suspension, or explicit logout-all.
    """
    from sqlalchemy import update
    result = db.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked == False)
        .values(revoked=True)
    )
    db.commit()
    count = result.rowcount

    if redis is not None:
        try:
            await redis.delete(f"presence:user:{user_id}:sessions")
            await redis.set(f"presence:user:{user_id}:state", "OFFLINE")
            await redis.publish(f"channel:user:{user_id}", '{"type": "auth.session_revoked"}')
        except Exception as exc:
            logger.warning("Could not clear Redis sessions on revocation: %s", exc)

    return count


# ── Helpers ───────────────────────────────────────────────────────────────────

def generate_unique_username(db: Session, display_name: str, email: str) -> str:
    """Create a unique 3–32 char [a-z0-9_] username for OAuth onboarding."""
    seed = re.sub(r"[^a-z0-9_]", "", (display_name or email.split("@")[0] or "member").lower())
    base = seed[:18] if len(seed) >= 3 else f"user{seed}"[:18]
    for _ in range(10):
        candidate = f"{base}_{secrets.token_hex(3)}"[:32]
        if db.scalar(select(User.id).where(User.username == candidate)) is None:
            return candidate
    return f"user_{secrets.token_hex(6)}"


def issue_session_tokens(db: Session, user: User) -> tuple[str, str]:
    """Mint JWT access token and rotated HttpOnly refresh token for *user*."""
    raw_access = create_access_token(subject=user.id, role=user.role)
    raw_refresh, _ = _create_refresh_token(db, user)
    db.commit()
    return raw_access, raw_refresh


def build_user_me_response(user: User, db: Session) -> UserMeResponse:
    """Build UserMeResponse with accurate connection count and has_password flag."""
    resp = UserMeResponse.model_validate(user)
    resp.has_password = bool(user.password_hash and user.password_hash != "DELETED")
    resp.connection_count = (
        db.execute(
            select(func.count())
            .select_from(Connection)
            .where(
                and_(
                    Connection.status == "accepted",
                    or_(
                        Connection.requester_id == user.id,
                        Connection.recipient_id == user.id,
                    ),
                )
            )
        ).scalar_one()
        or 0
    )
    return resp


def _create_refresh_token(db: Session, user: User) -> tuple[str, RefreshToken]:
    """Generate, hash, and persist a new refresh token record."""
    raw = generate_refresh_token()
    token_hash = hash_refresh_token(raw)
    record = RefreshToken(
        user_id=user.id,
        token_hash=token_hash,
        expires_at=refresh_token_expiry(),
        revoked=False,
    )
    db.add(record)
    db.flush()
    return raw, record
