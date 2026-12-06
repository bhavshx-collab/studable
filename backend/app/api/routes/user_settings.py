"""
Studable API — User settings, privacy and account deletion endpoints (Phase 7).

Endpoints:
  PATCH  /api/v1/users/me/privacy    – update privacy settings
  DELETE /api/v1/users/me            – soft-delete own account
  POST   /api/v1/auth/forgot-password – request password reset token
  POST   /api/v1/auth/reset-password  – consume token, update password
"""

from __future__ import annotations

import secrets
from datetime import datetime, timezone
from typing import Optional

from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from redis.asyncio import Redis
from sqlalchemy.orm import Session

from app.core.dependencies import get_current_user, get_db
from app.core.redis import get_redis
from app.models.user import User, UserInterest, UserLanguage, UserSkill
from app.schemas.auth import UserMeResponse
from app.services.auth_service import revoke_all_user_sessions

router = APIRouter(tags=["User Settings"])

RESET_TOKEN_TTL = 900  # 15 minutes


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

    db.commit()
    db.refresh(current_user)
    return UserMeResponse.model_validate(current_user)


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
    db.commit()
    await revoke_all_user_sessions(current_user.id, db, redis)
    return {"deleted": True}
