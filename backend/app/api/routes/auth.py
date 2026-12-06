"""
Studable API — Authentication routes.

POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/refresh
POST   /api/v1/auth/logout
GET    /api/v1/auth/me
POST   /api/v1/auth/change-password
POST   /api/v1/auth/verify-email         (stub)
POST   /api/v1/auth/resend-verification  (stub)
POST   /api/v1/auth/forgot-password      (stub)
POST   /api/v1/auth/reset-password       (stub)
"""

import hashlib
import logging
import secrets
from redis.asyncio import Redis
from app.core.config import settings
from app.core.limiter import get_trusted_client_ip, limiter
from app.core.redis import get_redis
from app.core.security_audit import audit_security_event

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import Response as FastAPIResponse
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dependencies import get_current_user
from app.models.connection import Connection
from app.models.user import User
from app.core.security import (
    clear_refresh_cookie,
    get_refresh_token_from_cookie,
    hash_password,
    set_refresh_cookie,
    verify_password,
)
from app.schemas.auth import (
    ChangePasswordRequest,
    ForgotPasswordRequest,
    LoginRequest,
    RegisterRequest,
    RegisterResponse,
    ResendVerificationRequest,
    ResetPasswordRequest,
    TokenResponse,
    UserMeResponse,
    VerifyEmailRequest,
)
from app.services.auth_service import (
    login_user,
    logout_user,
    refresh_access_token,
    register_user,
    revoke_all_user_sessions,
)
from app.services.email_service import (
    send_password_reset_email,
    send_verification_email,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["Authentication"])


# ── POST /register ────────────────────────────────────────────────────────────

@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new Studable account",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def register(
    payload: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> RegisterResponse:
    """
    Create a new user account.
    Sets an HttpOnly refresh token cookie and returns the user record.
    The access token is provided in the X-Access-Token response header and access_token field.
    """
    user, raw_access, raw_refresh = register_user(payload, db)
    set_refresh_cookie(response, raw_refresh, request=request)
    response.headers["X-Access-Token"] = raw_access
    reg_out = RegisterResponse.model_validate(user)
    reg_out.access_token = raw_access
    return reg_out


# ── POST /login ───────────────────────────────────────────────────────────────

@router.post(
    "/login",
    response_model=TokenResponse,
    summary="Login with email and password",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> TokenResponse:
    """
    Validate credentials and issue a JWT access token + HttpOnly refresh cookie.
    """
    client_ip = get_trusted_client_ip(request)
    email_hash = hashlib.sha256(payload.email.strip().lower().encode("utf-8")).hexdigest()[:32]
    ip_hash = hashlib.sha256(client_ip.encode("utf-8")).hexdigest()[:16]
    fail_key = f"auth:fail:{email_hash}:{ip_hash}"
    try:
        attempts = await redis.get(fail_key)
        if attempts is not None and int(attempts) >= 5:
            audit_security_event(
                "login_locked_out",
                email_hash=email_hash[:12],
                ip=client_ip,
            )
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many failed login attempts from this network. Please wait 5 minutes and try again.",
            )
    except HTTPException:
        raise
    except Exception:
        pass

    try:
        _user, raw_access, raw_refresh = login_user(payload, db)
    except HTTPException as exc:
        if exc.status_code == status.HTTP_401_UNAUTHORIZED:
            try:
                count = await redis.incr(fail_key)
                if count == 1:
                    await redis.expire(fail_key, 300)
            except Exception:
                pass
        raise

    try:
        await redis.delete(fail_key)
    except Exception:
        pass

    set_refresh_cookie(response, raw_refresh, request=request)
    return TokenResponse(access_token=raw_access)


# ── POST /refresh ─────────────────────────────────────────────────────────────

@router.post(
    "/refresh",
    response_model=TokenResponse,
    summary="Rotate refresh token and issue new access token",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> TokenResponse:
    """
    Accepts the refresh token from an HttpOnly cookie.
    Revokes the old token and issues a new pair (rotation).
    """
    raw_refresh = get_refresh_token_from_cookie(request)
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No refresh token provided.",
        )
    _user, raw_access, raw_new_refresh = refresh_access_token(raw_refresh, db)
    set_refresh_cookie(response, raw_new_refresh, request=request)
    return TokenResponse(access_token=raw_access)


# ── POST /logout ──────────────────────────────────────────────────────────────

@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    response_model=None,
    summary="Logout and revoke refresh token",
)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> None:
    """
    Revoke the current refresh token and clear the cookie.
    Always returns 204 regardless of token state (prevents enumeration).
    """
    raw_refresh = get_refresh_token_from_cookie(request)
    logout_user(raw_refresh, db)
    clear_refresh_cookie(response, request=request)


# ── GET /me ───────────────────────────────────────────────────────────────────

@router.get(
    "/me",
    response_model=UserMeResponse,
    summary="Get current authenticated user profile",
)
def me(
    user=Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserMeResponse:
    """Return the full profile of the currently authenticated user."""
    resp = UserMeResponse.model_validate(user)
    resp.connection_count = db.execute(
        select(func.count()).select_from(Connection).where(
            and_(
                Connection.status == "accepted",
                or_(
                    Connection.requester_id == user.id,
                    Connection.recipient_id == user.id,
                ),
            )
        )
    ).scalar_one() or 0
    return resp


# ── POST /change-password ─────────────────────────────────────────────────────

@router.post(
    "/change-password",
    status_code=status.HTTP_204_NO_CONTENT,
    response_model=None,
    summary="Change your password",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def change_password(
    request: Request,
    payload: ChangePasswordRequest,
    db: Session = Depends(get_db),
    user=Depends(get_current_user),
    redis: Redis = Depends(get_redis),
) -> None:
    """Verify the current password and update to a new one, revoking old sessions."""
    if not verify_password(payload.current_password, user.password_hash):
        audit_security_event("password_change_failed", user_id=user.id)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Current password is incorrect.",
        )
    user.password_hash = hash_password(payload.new_password)
    db.commit()
    await revoke_all_user_sessions(user.id, db, redis)
    audit_security_event("password_changed", user_id=user.id)


# ── POST /logout-all ──────────────────────────────────────────────────────────

@router.post(
    "/logout-all",
    summary="Log out of all devices and active sessions",
)
async def logout_all(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    count = await revoke_all_user_sessions(current_user.id, db, redis)
    clear_refresh_cookie(response, request=request)
    return {"revoked_sessions": count}


# ── POST /verify-email ────────────────────────────────────────────────────────

def _token_digest(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


async def _consume_one_time_token(redis: Redis, key: str) -> str | None:
    getdel = getattr(redis, "getdel", None)
    if callable(getdel):
        val = await getdel(key)
    else:
        val = await redis.get(key)
        if val:
            await redis.delete(key)
    if isinstance(val, bytes):
        return val.decode("utf-8")
    return val


async def _store_one_time_token(redis: Redis, prefix: str, user_id: str, token: str, ttl: int) -> None:
    token_hash = _token_digest(token)
    active_key = f"{prefix}:active:{user_id}"
    prev_hash = await redis.get(active_key)
    if prev_hash:
        if isinstance(prev_hash, bytes):
            prev_hash = prev_hash.decode("utf-8")
        await redis.delete(f"{prefix}:{prev_hash}")
    await redis.set(f"{prefix}:{token_hash}", user_id, ex=ttl)
    await redis.set(active_key, token_hash, ex=ttl)


@router.post(
    "/verify-email",
    summary="Verify email address with a token",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def verify_email(
    request: Request,
    payload: VerifyEmailRequest,
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    key = f"email_verify:{_token_digest(payload.token)}"
    try:
        user_id = await _consume_one_time_token(redis, key)
    except Exception:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Cache unavailable")

    if not user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired verification token")

    user = db.get(User, user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="User not found")

    user.is_verified = True
    db.commit()
    try:
        await redis.delete(f"email_verify:active:{user.id}")
    except Exception:
        pass

    return {"detail": "Email verified successfully"}


# ── POST /resend-verification ─────────────────────────────────────────────────

@router.post(
    "/resend-verification",
    summary="Resend verification email",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def resend_verification(
    request: Request,
    payload: ResendVerificationRequest,
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    email = payload.email.strip().lower()
    user = db.execute(
        select(User).where(User.email == email, User.deleted_at.is_(None))
    ).scalar_one_or_none()

    uniform_detail = "If that email is registered and unverified, a verification link has been sent."
    if user is None or user.is_verified:
        return {"detail": uniform_detail}

    token = secrets.token_urlsafe(32)
    try:
        await _store_one_time_token(redis, "email_verify", user.id, token, 86400)
    except Exception:
        pass

    await send_verification_email(user.email, token)

    resp: dict[str, str] = {
        "detail": uniform_detail,
    }
    if not settings.is_production and settings.ENVIRONMENT.lower() == "development":
        resp["dev_token"] = token
    return resp


# ── POST /forgot-password ─────────────────────────────────────────────────────

@router.post(
    "/forgot-password",
    summary="Request a password reset email",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def forgot_password(
    request: Request,
    payload: ForgotPasswordRequest,
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    email = payload.email.strip().lower()
    user = db.execute(
        select(User).where(User.email == email, User.deleted_at.is_(None))
    ).scalar_one_or_none()

    # Always return 200 to prevent user enumeration
    if user is None:
        return {"detail": "If that email exists, a reset link has been sent."}

    token = secrets.token_urlsafe(32)
    try:
        await _store_one_time_token(redis, "pw_reset", user.id, token, 900)
    except Exception:
        pass

    await send_password_reset_email(user.email, token)
    audit_security_event("password_reset_requested", user_id=user.id)

    resp: dict[str, str] = {
        "detail": "If that email exists, a reset link has been sent.",
    }
    if not settings.is_production and settings.ENVIRONMENT.lower() == "development":
        resp["dev_token"] = token
    return resp


# ── POST /reset-password ──────────────────────────────────────────────────────

@router.post(
    "/reset-password",
    summary="Reset password using a token",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def reset_password(
    request: Request,
    payload: ResetPasswordRequest,
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    key = f"pw_reset:{_token_digest(payload.token)}"
    try:
        user_id = await _consume_one_time_token(redis, key)
    except Exception:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Cache unavailable")

    if not user_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid or expired token")

    user = db.get(User, user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="User not found")

    user.password_hash = hash_password(payload.new_password)
    db.commit()
    try:
        await redis.delete(key)
    except Exception:
        pass

    await revoke_all_user_sessions(user.id, db, redis)
    audit_security_event("password_reset_completed", user_id=user.id)

    return {"detail": "Password updated successfully"}
