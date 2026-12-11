"""
Studable API — Authentication routes.

POST   /api/v1/auth/register
POST   /api/v1/auth/login
GET    /api/v1/auth/google
GET    /api/v1/auth/google/callback
GET    /api/v1/auth/google/link-status
POST   /api/v1/auth/google/link
POST   /api/v1/auth/google/link/cancel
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
import hmac
import json
import logging
import secrets
from redis.asyncio import Redis
from app.core.config import settings
from app.core.limiter import get_trusted_client_ip, limiter
from app.core.redis import get_redis
from app.core.security_audit import audit_security_event

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse, Response as FastAPIResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.database import get_db
from app.core.dependencies import get_current_user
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
    GoogleLinkRequest,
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
    build_user_me_response,
    generate_unique_username,
    issue_session_tokens,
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
from app.services.google_oauth_service import (
    GoogleOAuthError,
    build_google_authorize_url,
    build_pkce_pair,
    exchange_authorization_code,
    is_google_oauth_configured,
    verify_google_id_token,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["Authentication"])


# ── POST /register ────────────────────────────────────────────────────────────

@router.post(
    "/register",
    response_model=RegisterResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new BeyondPeer account",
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
    return build_user_me_response(user, db)


# ── Google OAuth 2.0 / OpenID Connect ─────────────────────────────────────────

_OAUTH_STATE_COOKIE = "studable_oauth_state"
_GOOGLE_LINK_COOKIE = "studable_google_link"
_OAUTH_STATE_TTL = 600  # 10 minutes
_GOOGLE_LINK_TTL = 300  # 5 minutes


def _get_frontend_origin() -> str:
    configured = settings.FRONTEND_URL.strip().rstrip("/")
    if settings.is_production and ("localhost" in configured or "127.0.0.1" in configured):
        for origin in settings.CORS_ORIGINS:
            if origin.startswith("https://"):
                return origin.rstrip("/")
    return configured


def _is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower()
    host = (request.url.hostname or "").lower()
    is_local = host in ("localhost", "127.0.0.1", "testserver", "test")
    return (
        request.url.scheme == "https"
        or proto == "https"
        or (settings.is_production and not is_local)
    )


def _mask_email(email: str) -> str:
    if "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    prefix = local[0] if local else "*"
    return f"{prefix}***@{domain}"


def _oauth_error_redirect(request: Request, error_code: str) -> RedirectResponse:
    target = f"{_get_frontend_origin()}/login?google_error={error_code}"
    resp = RedirectResponse(url=target, status_code=status.HTTP_302_FOUND)
    resp.headers["Cache-Control"] = "no-store"
    resp.delete_cookie(
        key=_OAUTH_STATE_COOKIE,
        path="/",
        secure=_is_https_request(request),
        httponly=True,
        samesite="lax",
    )
    return resp


@router.get(
    "/google",
    summary="Initiate Google OAuth 2.0 / OIDC sign-in",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def google_login_start(
    request: Request,
    redis: Redis = Depends(get_redis),
) -> RedirectResponse:
    """Create PKCE, state, and nonce in Redis and redirect to Google's consent screen."""
    if not is_google_oauth_configured():
        return _oauth_error_redirect(request, "unavailable")

    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(32)
    code_verifier, code_challenge = build_pkce_pair()
    existing_browser_secret = request.cookies.get(_OAUTH_STATE_COOKIE) or ""
    browser_secret = (
        existing_browser_secret
        if 24 <= len(existing_browser_secret) <= 128
        else secrets.token_urlsafe(32)
    )

    state_payload = json.dumps(
        {
            "nonce": nonce,
            "code_verifier": code_verifier,
            "browser_hash": _token_digest(browser_secret),
        }
    )
    try:
        await redis.set(
            f"oauth:google:state:{_token_digest(state)}",
            state_payload,
            ex=_OAUTH_STATE_TTL,
        )
    except Exception:
        return _oauth_error_redirect(request, "oauth_failed")

    auth_url = build_google_authorize_url(
        state=state,
        nonce=nonce,
        code_challenge=code_challenge,
    )
    resp = RedirectResponse(url=auth_url, status_code=status.HTTP_302_FOUND)
    resp.headers["Cache-Control"] = "no-store"
    resp.set_cookie(
        key=_OAUTH_STATE_COOKIE,
        value=browser_secret,
        max_age=_OAUTH_STATE_TTL,
        path="/",
        httponly=True,
        secure=_is_https_request(request),
        samesite="lax",
    )
    return resp


@router.get(
    "/google/callback",
    summary="Handle Google OAuth 2.0 / OIDC callback",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def google_login_callback(
    request: Request,
    code: str | None = Query(None),
    state: str | None = Query(None),
    error: str | None = Query(None),
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> FastAPIResponse:
    """Validate state/PKCE/OIDC token, handle account resolution, and set session cookie."""
    if not is_google_oauth_configured():
        return _oauth_error_redirect(request, "unavailable")

    if error:
        if state:
            try:
                await _consume_one_time_token(redis, f"oauth:google:state:{_token_digest(state)}")
            except Exception:
                pass
        mapped = "cancelled" if error == "access_denied" else "oauth_failed"
        audit_security_event("google_oauth_aborted", reason=error)
        return _oauth_error_redirect(request, mapped)

    if not code or not state:
        return _oauth_error_redirect(request, "invalid_request")

    try:
        raw_state = await _consume_one_time_token(redis, f"oauth:google:state:{_token_digest(state)}")
    except Exception:
        return _oauth_error_redirect(request, "oauth_failed")

    if not raw_state:
        audit_security_event("google_oauth_invalid_state", reason="missing_or_expired")
        return _oauth_error_redirect(request, "expired_state")

    try:
        state_data = json.loads(raw_state)
    except ValueError:
        return _oauth_error_redirect(request, "invalid_state")

    browser_cookie = request.cookies.get(_OAUTH_STATE_COOKIE) or ""
    expected_browser_hash = str(state_data.get("browser_hash") or "")
    if not browser_cookie or not expected_browser_hash or not hmac.compare_digest(
        _token_digest(browser_cookie), expected_browser_hash
    ):
        audit_security_event("google_oauth_csrf_mismatch")
        return _oauth_error_redirect(request, "invalid_state")

    try:
        token_data = await exchange_authorization_code(
            code=code,
            code_verifier=str(state_data.get("code_verifier") or ""),
        )
        identity = await verify_google_id_token(
            id_token=str(token_data["id_token"]),
            expected_nonce=str(state_data.get("nonce") or ""),
        )
    except GoogleOAuthError as exc:
        audit_security_event("google_oauth_token_rejected", code=exc.error_code)
        return _oauth_error_redirect(request, exc.error_code)

    is_https = _is_https_request(request)
    frontend_origin = _get_frontend_origin()

    # 1. Primary lookup by immutable Google OIDC `sub`
    user = db.scalar(select(User).where(User.google_sub == identity.sub))
    if user is not None:
        if user.deleted_at is not None:
            return _oauth_error_redirect(request, "account_unavailable")
        if user.is_suspended:
            audit_security_event("google_login_blocked_suspended", user_id=user.id)
            return _oauth_error_redirect(request, "suspended")

        changed = False
        if not user.avatar_url and identity.picture:
            user.avatar_url = identity.picture
            changed = True
        if not user.is_verified:
            user.is_verified = True
            changed = True
        if changed:
            db.flush()

        _raw_access, raw_refresh = issue_session_tokens(db, user)
        target = f"{frontend_origin}/dashboard" if user.onboarding_completed else f"{frontend_origin}/onboarding"
        resp = RedirectResponse(url=target, status_code=status.HTTP_302_FOUND)
        resp.headers["Cache-Control"] = "no-store"
        resp.delete_cookie(key=_OAUTH_STATE_COOKIE, path="/", secure=is_https, httponly=True, samesite="lax")
        set_refresh_cookie(resp, raw_refresh, request=request)
        return resp

    # 2. Check existing non-deleted account with matching email
    existing_by_email = db.scalar(
        select(User).where(User.email == identity.email, User.deleted_at.is_(None))
    )
    if existing_by_email is not None:
        if existing_by_email.is_suspended:
            audit_security_event("google_login_blocked_suspended", user_id=existing_by_email.id)
            return _oauth_error_redirect(request, "suspended")
        if existing_by_email.google_sub is not None and existing_by_email.google_sub != identity.sub:
            audit_security_event("google_oauth_sub_conflict", user_id=existing_by_email.id)
            return _oauth_error_redirect(request, "account_conflict")

        # Safe automatic linking ONLY when BOTH:
        #   1) Google verified email AND Google is authoritative for that email domain
        #   2) Existing BeyondPeer account already has a verified email
        if (
            existing_by_email.google_sub is None
            and existing_by_email.is_verified
            and identity.email_verified
            and identity.is_authoritative
        ):
            existing_by_email.google_sub = identity.sub
            existing_by_email.auth_provider = (
                "local+google" if existing_by_email.password_hash else "google"
            )
            if not existing_by_email.avatar_url and identity.picture:
                existing_by_email.avatar_url = identity.picture

            _raw_access, raw_refresh = issue_session_tokens(db, existing_by_email)
            audit_security_event("google_account_auto_linked", user_id=existing_by_email.id)
            target = (
                f"{frontend_origin}/dashboard"
                if existing_by_email.onboarding_completed
                else f"{frontend_origin}/onboarding"
            )
            resp = RedirectResponse(url=target, status_code=status.HTTP_302_FOUND)
            resp.headers["Cache-Control"] = "no-store"
            resp.delete_cookie(key=_OAUTH_STATE_COOKIE, path="/", secure=is_https, httponly=True, samesite="lax")
            set_refresh_cookie(resp, raw_refresh, request=request)
            return resp

        # Otherwise (unverified local email or non-authoritative email domain),
        # require explicit password verification before linking.
        link_token = secrets.token_urlsafe(32)
        link_payload = json.dumps(
            {
                "user_id": existing_by_email.id,
                "sub": identity.sub,
                "email": identity.email,
                "picture": identity.picture,
                "attempts": 0,
            }
        )
        try:
            await redis.set(
                f"oauth:google:link:{_token_digest(link_token)}",
                link_payload,
                ex=_GOOGLE_LINK_TTL,
            )
        except Exception:
            return _oauth_error_redirect(request, "oauth_failed")

        audit_security_event("google_link_required", user_id=existing_by_email.id)
        resp = RedirectResponse(
            url=f"{frontend_origin}/login?google_link=pending",
            status_code=status.HTTP_302_FOUND,
        )
        resp.headers["Cache-Control"] = "no-store"
        resp.delete_cookie(key=_OAUTH_STATE_COOKIE, path="/", secure=is_https, httponly=True, samesite="lax")
        resp.set_cookie(
            key=_GOOGLE_LINK_COOKIE,
            value=link_token,
            max_age=_GOOGLE_LINK_TTL,
            path="/",
            httponly=True,
            secure=is_https,
            samesite="lax",
        )
        return resp

    # 3. Create new Google account -> must complete onboarding (age >= 18 + terms + profile)
    new_user = User(
        username=generate_unique_username(db, identity.name, identity.email),
        email=identity.email,
        password_hash=None,
        google_sub=identity.sub,
        auth_provider="google",
        display_name=identity.name,
        avatar_url=identity.picture,
        role="member",
        is_verified=True,
        is_adult_verified=False,
        is_minor=False,
        onboarding_completed=False,
        is_suspended=False,
    )
    db.add(new_user)
    db.flush()

    _raw_access, raw_refresh = issue_session_tokens(db, new_user)
    audit_security_event("google_user_registered", user_id=new_user.id)

    resp = RedirectResponse(url=f"{frontend_origin}/onboarding", status_code=status.HTTP_302_FOUND)
    resp.headers["Cache-Control"] = "no-store"
    resp.delete_cookie(key=_OAUTH_STATE_COOKIE, path="/", secure=is_https, httponly=True, samesite="lax")
    set_refresh_cookie(resp, raw_refresh, request=request)
    return resp


@router.get(
    "/google/link-status",
    summary="Check pending Google account linking session",
)
async def google_link_status(
    request: Request,
    redis: Redis = Depends(get_redis),
) -> dict:
    link_token = request.cookies.get(_GOOGLE_LINK_COOKIE)
    if not link_token:
        return {"pending": False, "email_hint": None}
    try:
        raw = await redis.get(f"oauth:google:link:{_token_digest(link_token)}")
    except Exception:
        return {"pending": False, "email_hint": None}
    if not raw:
        return {"pending": False, "email_hint": None}
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8")
    try:
        data = json.loads(raw)
    except ValueError:
        return {"pending": False, "email_hint": None}
    return {"pending": True, "email_hint": _mask_email(str(data.get("email") or ""))}


@router.post(
    "/google/link",
    response_model=TokenResponse,
    summary="Verify existing account password to securely link Google Sign-In",
)
@limiter.limit(settings.RATE_LIMIT_AUTH)
async def google_link_confirm(
    request: Request,
    response: Response,
    payload: GoogleLinkRequest,
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> TokenResponse:
    link_token = request.cookies.get(_GOOGLE_LINK_COOKIE)
    if not link_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No pending Google account linking session found.",
        )

    redis_key = f"oauth:google:link:{_token_digest(link_token)}"
    raw = await redis.get(redis_key)
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Google linking session expired. Please click Continue with Google again.",
        )
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8")
    pending = json.loads(raw)

    user = db.get(User, pending.get("user_id"))
    if user is None or user.deleted_at is not None:
        await redis.delete(redis_key)
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found.")
    if user.is_suspended:
        await redis.delete(redis_key)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been suspended. Contact support.",
        )

    attempts = int(pending.get("attempts") or 0)
    if attempts >= 5:
        await redis.delete(redis_key)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many incorrect password attempts. Please restart Google Sign-In.",
        )

    if not user.password_hash or not verify_password(payload.password, user.password_hash):
        pending["attempts"] = attempts + 1
        ttl = await redis.ttl(redis_key)
        await redis.set(redis_key, json.dumps(pending), ex=ttl if ttl and ttl > 0 else _GOOGLE_LINK_TTL)
        audit_security_event("google_link_invalid_password", user_id=user.id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect password. Please try again.",
        )

    sub = str(pending.get("sub") or "")
    if user.google_sub is not None and user.google_sub != sub:
        await redis.delete(redis_key)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This account is already linked to a different Google profile.",
        )
    existing_sub_owner = db.scalar(select(User).where(User.google_sub == sub, User.id != user.id))
    if existing_sub_owner is not None:
        await redis.delete(redis_key)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This Google account is already linked to another BeyondPeer account.",
        )

    await redis.delete(redis_key)
    user.google_sub = sub
    user.auth_provider = "local+google"
    user.is_verified = True
    if not user.avatar_url and pending.get("picture"):
        user.avatar_url = str(pending["picture"])

    raw_access, raw_refresh = issue_session_tokens(db, user)
    audit_security_event("google_account_linked", user_id=user.id)

    response.delete_cookie(
        key=_GOOGLE_LINK_COOKIE,
        path="/",
        secure=_is_https_request(request),
        httponly=True,
        samesite="lax",
    )
    set_refresh_cookie(response, raw_refresh, request=request)
    return TokenResponse(access_token=raw_access)


@router.post(
    "/google/link/cancel",
    status_code=status.HTTP_204_NO_CONTENT,
    response_model=None,
    summary="Cancel pending Google account linking session",
)
async def google_link_cancel(
    request: Request,
    response: Response,
    redis: Redis = Depends(get_redis),
) -> None:
    link_token = request.cookies.get(_GOOGLE_LINK_COOKIE)
    if link_token:
        try:
            await redis.delete(f"oauth:google:link:{_token_digest(link_token)}")
        except Exception:
            pass
    response.delete_cookie(
        key=_GOOGLE_LINK_COOKIE,
        path="/",
        secure=_is_https_request(request),
        httponly=True,
        samesite="lax",
    )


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
    if not user.password_hash:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your account signs in with Google and does not have a local password.",
        )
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
