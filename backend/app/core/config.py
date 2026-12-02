"""
Studable API â€” Centralized configuration.

All settings are loaded from environment variables (or a .env file).
No secrets are hardcoded here; defaults are safe for local development only.
"""

from __future__ import annotations

import json
import logging
import os
import secrets
from typing import List

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application-wide settings loaded from environment variables."""

    # â”€â”€ Application â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    APP_NAME: str = "Studable API"
    APP_VERSION: str = "1.0.0"
    DEBUG: bool = False
    ENVIRONMENT: str = "development"  # development | staging | production

    # â”€â”€ Database â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    DATABASE_URL: str = (
        "postgresql+psycopg://postgres:postgres@localhost:5432/studable"
    )

    # â”€â”€ CORS â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # Env var: ALLOWED_ORIGINS (Railway) or CORS_ORIGINS
    # pydantic-settings v2 decodes List[str] as JSON before validators;
    # keep this as str and parse it in the CORS_ORIGINS property.
    ALLOWED_ORIGINS: str = (
        "http://localhost:3000,"
        "http://localhost:5173,"
        "https://studable-eight.vercel.app"
    )

    # â”€â”€ JWT â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    # In production, set JWT_SECRET_KEY to a securely generated 32-byte hex string.
    # e.g.: python -c "import secrets; print(secrets.token_hex(32))"
    JWT_SECRET_KEY: str = ""   # Must be overridden in production via env
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 30

    # â”€â”€ Cookies â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    REFRESH_COOKIE_NAME: str = "studable_refresh"
    REFRESH_COOKIE_SECURE: bool = False   # Automatically True on HTTPS/production
    REFRESH_COOKIE_SAMESITE: str = "lax"  # Automatically "none" on cross-origin HTTPS

    # â”€â”€ Redis / Presence â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    REDIS_URL: str = "redis://localhost:6379/0"
    # How long (seconds) a presence key survives without a heartbeat.
    PRESENCE_TTL_SECONDS: int = 60
    # Client must send a ping this often (seconds) to keep the key alive.
    PRESENCE_HEARTBEAT_INTERVAL: int = 30
    # Seconds to wait after last session closes before marking user OFFLINE.
    PRESENCE_SESSION_CLEANUP_DELAY: int = 5

    # â”€â”€ Admin â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    ADMIN_EMAIL: str = "admin@studable.app"
    FRONTEND_URL: str = "http://localhost:5173"

    # Email / SMTP
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USER: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_TLS: bool = True
    EMAILS_FROM_EMAIL: str = "noreply@studable.app"
    EMAILS_FROM_NAME: str = "Studable"

    # Rate Limits (slowapi)
    RATE_LIMIT_AUTH: str = "20/minute"
    RATE_LIMIT_MESSAGING: str = "60/minute"
    RATE_LIMIT_DEFAULT: str = "120/minute"

    # WebSocket Security
    WS_MAX_CONNECTIONS_PER_USER: int = 5

    # ── WebRTC / Video Calling ───────────────────────────────────────────────
    # Default True once Phase 11 safety checks are active; set VIDEO_CALLING_ENABLED=false
    # in Railway at any time to disable video/audio calling without redeploying frontend.
    VIDEO_CALLING_ENABLED: bool = True
    # STUN servers (comma-separated URLs)
    STUN_URLS: str = "stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302"
    # TURN server config — leave empty to use STUN only (may fail cross-NAT)
    TURN_SECRET: str = ""   # HMAC-SHA1 secret for short-lived credentials
    TURN_HOST: str = ""     # e.g. "turn.example.com"
    TURN_PORT: int = 3478
    TURN_TLS_PORT: int = 5349  # for turns: (TLS) URLs
    TURN_FORCE_RELAY: bool = False  # True forces TURN-only (iceTransportPolicy=relay)
    RATE_LIMIT_WEBRTC: str = "20/minute"


    @field_validator("JWT_SECRET_KEY", mode="before")
    @classmethod
    def ensure_jwt_secret(cls, value: str) -> str:
        """In development, auto-generate a temporary secret if not set."""
        if not value:
            return secrets.token_hex(32)
        return value


    @property
    def is_production(self) -> bool:
        """True when running in production (explicitly or on Railway)."""
        return self.ENVIRONMENT.lower() == "production" or bool(os.environ.get("RAILWAY_ENVIRONMENT"))

    @property
    def CORS_ORIGINS(self) -> List[str]:
        """Parse ALLOWED_ORIGINS string into normalized list for CORS middleware."""
        raw = self.ALLOWED_ORIGINS.strip()
        if raw.startswith("["):
            items = json.loads(raw)
            return [str(o).strip().rstrip("/") for o in items if str(o).strip()]
        return [o.strip().rstrip("/") for o in raw.split(",") if o.strip()]

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )


# Singleton instance â€” import this everywhere.
settings = Settings()

