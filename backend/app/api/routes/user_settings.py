"""
Studable API — User settings, privacy and account deletion endpoints (Phase 7).

Endpoints:
  PATCH  /api/v1/users/me/privacy    – update privacy settings
  DELETE /api/v1/users/me            – soft-delete own account
  POST   /api/v1/auth/forgot-password – request password reset token
  POST   /api/v1/auth/reset-password  – consume token, update password
"""

from __future__ import annotations

import hashlib
import secrets
from datetime import datetime, timezone
from typing import Optional

from urllib.parse import urlparse

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile, status
from pydantic import BaseModel, Field, field_validator
from redis.asyncio import Redis
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, get_db
from app.core.redis import get_redis
from app.models.user import User, UserAvatar, UserInterest, UserLanguage, UserSkill
from app.schemas.auth import UserMeResponse
from app.services.auth_service import build_user_me_response, revoke_all_user_sessions

router = APIRouter(tags=["User Settings"])

RESET_TOKEN_TTL = 900  # 15 minutes
MAX_AVATAR_BYTES = 2 * 1024 * 1024  # 2 MB
_ALLOWED_AVATAR_CONTENT_TYPES = {
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/webp",
}


def _detect_avatar_mime(data: bytes) -> Optional[str]:
    """Verify image format strictly by file header magic bytes."""
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


# ── Schemas ──────────────────────────────────────────────────────────────────

class PrivacySettingsRequest(BaseModel):
    show_online_status: Optional[bool] = None
    allow_random_discovery: Optional[bool] = None


class ProfileUpdateRequest(BaseModel):
    display_name: Optional[str] = Field(None, min_length=1, max_length=80)
    category: Optional[str] = Field(
        None, pattern="^(Student|Working Professional|Entrepreneur|Mentor)$"
    )
    headline: Optional[str] = Field(None, max_length=160)
    bio: Optional[str] = Field(None, max_length=2000)
    avatar_url: Optional[str] = Field(None, max_length=500)

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if cleaned.lower().startswith("data:"):
            # Preserve existing behavior of ignoring inline data URIs without raising
            return cleaned
        if any(ord(ch) < 32 for ch in cleaned):
            raise ValueError("Avatar URL contains invalid control characters.")
        if cleaned.startswith("/") and not cleaned.startswith("//"):
            return cleaned
        parsed = urlparse(cleaned)
        if parsed.scheme.lower() not in ("http", "https") or not parsed.netloc:
            raise ValueError("Avatar URL must use http(s) or a relative path.")
        return cleaned
    preferred_audience: Optional[str] = Field(
        None, pattern="^(Students|Professionals|Anyone)$"
    )
    preferred_language: Optional[str] = Field(None, min_length=1, max_length=32)
    default_matching_mode: Optional[str] = Field(None, pattern="^(random|interest)$")
    show_online_status: Optional[bool] = None
    allow_random_discovery: Optional[bool] = None
    notify_connection_requests: Optional[bool] = None
    notify_messages: Optional[bool] = None
    interests: Optional[list[str]] = None
    skills: Optional[list[str]] = None
    languages: Optional[list[str]] = None
    age: Optional[int] = Field(None, ge=13, le=120)
    accepted_terms: Optional[bool] = None
    complete_onboarding: Optional[bool] = None


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str = Field(..., min_length=8, max_length=128)


# ── Profile & Preferences ─────────────────────────────────────────────────────

@router.patch("/users/me/profile", response_model=UserMeResponse, summary="Update profile and preferences")
def update_my_profile(
    body: ProfileUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserMeResponse:
    """Persist authenticated user's own profile and matching preferences."""
    if body.display_name is not None:
        current_user.display_name = body.display_name.strip()
    if body.category is not None:
        current_user.category = body.category
    if body.headline is not None:
        current_user.headline = body.headline.strip()
    if body.bio is not None:
        current_user.bio = body.bio.strip()
    if body.avatar_url is not None and not body.avatar_url.lower().startswith("data:"):
        # Only store URL strings within length limit (not huge data URIs)
        current_user.avatar_url = body.avatar_url.strip() or None
    if body.preferred_audience is not None:
        current_user.preferred_audience = body.preferred_audience
    if body.preferred_language is not None:
        current_user.preferred_language = body.preferred_language.strip()
    if body.default_matching_mode is not None:
        current_user.default_matching_mode = body.default_matching_mode
    if body.show_online_status is not None:
        current_user.show_online_status = body.show_online_status
    if body.allow_random_discovery is not None:
        current_user.allow_random_discovery = body.allow_random_discovery
    if body.notify_connection_requests is not None:
        current_user.notify_connection_requests = body.notify_connection_requests
    if body.notify_messages is not None:
        current_user.notify_messages = body.notify_messages

    if body.interests is not None:
        cleaned_interests = list(dict.fromkeys(i.strip()[:64] for i in body.interests if i.strip()))[:15]
        current_user.interests.clear()
        db.flush()
        for tag in cleaned_interests:
            current_user.interests.append(UserInterest(user_id=current_user.id, interest=tag))

    if body.skills is not None:
        cleaned_skills = list(dict.fromkeys(s.strip()[:64] for s in body.skills if s.strip()))[:20]
        current_user.skills.clear()
        db.flush()
        for sk in cleaned_skills:
            current_user.skills.append(UserSkill(user_id=current_user.id, skill=sk))

    if body.languages is not None:
        cleaned_langs = list(dict.fromkeys(l.strip()[:32] for l in body.languages if l.strip()))[:10]
        current_user.languages.clear()
        db.flush()
        for lg in cleaned_langs:
            current_user.languages.append(UserLanguage(user_id=current_user.id, language=lg))

    if body.age is not None:
        if body.age < 18:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You must be 18 or older to use BeyondPeer.",
            )
        current_user.is_adult_verified = True
        current_user.is_minor = False

    if body.complete_onboarding:
        if not current_user.is_adult_verified or body.accepted_terms is not True:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You must confirm you are 18 or older and agree to BeyondPeer's terms to continue.",
            )
        current_user.onboarding_completed = True

    db.commit()
    db.refresh(current_user)
    return build_user_me_response(current_user, db)


@router.post("/users/me/avatar", response_model=UserMeResponse, summary="Upload profile picture")
async def upload_my_avatar(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserMeResponse:
    """Validate and persistently store the authenticated user's profile picture."""
    declared_ct = (file.content_type or "").split(";")[0].strip().lower()
    if declared_ct and declared_ct != "application/octet-stream" and declared_ct not in _ALLOWED_AVATAR_CONTENT_TYPES:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Unsupported image format. Please upload a JPEG, PNG, or WebP image.",
        )

    chunks: list[bytes] = []
    total = 0
    try:
        while True:
            chunk = await file.read(65_536)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_AVATAR_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail="Profile photo must be 2 MB or smaller.",
                )
            chunks.append(chunk)
    finally:
        await file.close()

    raw = b"".join(chunks)
    if not raw:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded image file is empty.",
        )

    detected_mime = _detect_avatar_mime(raw)
    if detected_mime is None:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Unsupported or corrupted image file. Please upload a valid JPEG, PNG, or WebP image.",
        )

    digest = hashlib.sha256(raw).hexdigest()
    now = datetime.now(timezone.utc)
    existing = db.get(UserAvatar, current_user.id)
    if existing is None:
        db.add(
            UserAvatar(
                user_id=current_user.id,
                content_type=detected_mime,
                data=raw,
                size_bytes=len(raw),
                sha256=digest,
                updated_at=now,
            )
        )
    else:
        existing.content_type = detected_mime
        existing.data = raw
        existing.size_bytes = len(raw)
        existing.sha256 = digest
        existing.updated_at = now

    current_user.avatar_url = f"/api/v1/users/{current_user.id}/avatar?v={digest[:12]}"
    db.commit()
    db.refresh(current_user)
    return build_user_me_response(current_user, db)


@router.get("/users/{user_id}/avatar", summary="Fetch persisted user profile picture")
def get_user_avatar(
    user_id: str,
    request: Request,
    v: Optional[str] = None,
    db: Session = Depends(get_db),
) -> Response:
    """Serve stored JPEG/PNG/WebP avatar bytes with strict MIME and cache headers."""
    user = db.get(User, user_id)
    if user is None or user.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile photo not found.")

    avatar = db.get(UserAvatar, user_id)
    if avatar is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Profile photo not found.")

    etag = f'"{avatar.sha256}"'
    cache_control = (
        "public, max-age=31536000, immutable"
        if v
        else "public, max-age=300, must-revalidate"
    )
    headers = {
        "ETag": etag,
        "Cache-Control": cache_control,
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
    }

    if_none_match = request.headers.get("if-none-match")
    if if_none_match and if_none_match.strip() == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)

    return Response(content=avatar.data, media_type=avatar.content_type, headers=headers)


# ── Privacy ───────────────────────────────────────────────────────────────────

@router.patch("/users/me/privacy", summary="Update privacy settings")
def update_privacy(
    body: PrivacySettingsRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> dict:
    if body.show_online_status is not None:
        current_user.show_online_status = body.show_online_status
    if body.allow_random_discovery is not None:
        current_user.allow_random_discovery = body.allow_random_discovery
    db.commit()
    return {
        "show_online_status": current_user.show_online_status,
        "allow_random_discovery": current_user.allow_random_discovery,
    }


# ── Account deletion (soft-delete) ────────────────────────────────────────────

@router.delete("/users/me", summary="Delete own account (soft-delete)")
async def delete_account(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> dict:
    current_user.deleted_at = datetime.now(timezone.utc)
    # Anonymise PII
    current_user.email = f"deleted_{current_user.id}@deleted.invalid"
    current_user.username = f"deleted_{current_user.id[:8]}"
    current_user.password_hash = "DELETED"
    current_user.avatar_url = None
    db.query(UserAvatar).filter(UserAvatar.user_id == current_user.id).delete()
    db.commit()
    await revoke_all_user_sessions(current_user.id, db, redis)
    return {"deleted": True}
