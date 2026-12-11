"""
Studable API — Google OAuth 2.0 & OpenID Connect (OIDC) Service.

Handles:
  - PKCE (S256) challenge generation
  - Google authorization URL construction (with state, nonce, PKCE)
  - Server-to-server authorization code exchange
  - Cryptographic OIDC ID token verification against Google's JWKS
    (signature, issuer, audience, expiry, nonce, subject, verified email)
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import secrets
import time
from dataclasses import dataclass
from typing import Any, Optional
from urllib.parse import urlencode, urlparse

import httpx
import jwt
from jwt import PyJWTError
from jwt.exceptions import MissingCryptographyError

from app.core.config import settings

logger = logging.getLogger(__name__)

GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_JWKS_URI = "https://www.googleapis.com/oauth2/v3/certs"
GOOGLE_ALLOWED_ISSUERS = ("https://accounts.google.com", "accounts.google.com")
GOOGLE_ALLOWED_ALGS = ("RS256", "ES256")
GOOGLE_AUTHORITATIVE_DOMAINS = frozenset({"gmail.com", "googlemail.com"})

_JWKS_CACHE_TTL_SECONDS = 300
_jwks_cache: tuple[float, list[dict[str, Any]]] | None = None


class GoogleOAuthError(Exception):
    """Typed failure carrying a safe URL error code for browser redirects."""

    def __init__(self, error_code: str, message: str) -> None:
        super().__init__(message)
        self.error_code = error_code
        self.message = message


@dataclass(frozen=True)
class GoogleIdentity:
    sub: str
    email: str
    email_verified: bool
    name: str
    picture: Optional[str]
    is_authoritative: bool = False


def is_google_authoritative_email(email: str, hosted_domain: Optional[str] = None) -> bool:
    """Return True only when Google is authoritative for the verified email domain."""
    if "@" not in email:
        return False
    domain = email.rsplit("@", 1)[1].strip().lower()
    if domain in GOOGLE_AUTHORITATIVE_DOMAINS:
        return True
    if hosted_domain and hosted_domain.strip().lower() == domain:
        return True
    return False


def is_google_oauth_configured() -> bool:
    return bool(
        settings.GOOGLE_CLIENT_ID.strip()
        and settings.GOOGLE_CLIENT_SECRET.strip()
        and settings.GOOGLE_REDIRECT_URI.strip()
    )


def build_pkce_pair() -> tuple[str, str]:
    """Generate a high-entropy PKCE verifier and S256 challenge."""
    verifier = secrets.token_urlsafe(64)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode("ascii")
    return verifier, challenge


def build_google_authorize_url(
    state: str,
    nonce: str,
    code_challenge: str,
) -> str:
    """Build Google's OIDC authorization endpoint URL."""
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID.strip(),
        "redirect_uri": settings.GOOGLE_REDIRECT_URI.strip(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "nonce": nonce,
        "code_challenge": code_challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    return f"{GOOGLE_AUTH_ENDPOINT}?{urlencode(params)}"


async def exchange_authorization_code(code: str, code_verifier: str) -> dict[str, Any]:
    """Exchange Google authorization code + PKCE verifier for OIDC tokens."""
    payload = {
        "code": code,
        "client_id": settings.GOOGLE_CLIENT_ID.strip(),
        "client_secret": settings.GOOGLE_CLIENT_SECRET.strip(),
        "redirect_uri": settings.GOOGLE_REDIRECT_URI.strip(),
        "grant_type": "authorization_code",
        "code_verifier": code_verifier,
    }
    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.post(
                GOOGLE_TOKEN_ENDPOINT,
                data=payload,
                headers={"Accept": "application/json"},
            )
    except httpx.HTTPError as exc:
        logger.warning("Google token exchange HTTP failure: %s", exc)
        raise GoogleOAuthError("oauth_failed", "Could not reach Google authentication servers.") from exc

    if resp.status_code != 200:
        logger.warning("Google token exchange rejected with status %s", resp.status_code)
        raise GoogleOAuthError("oauth_failed", "Google authorization code exchange failed.")

    try:
        data = resp.json()
    except ValueError as exc:
        raise GoogleOAuthError("oauth_failed", "Invalid token response from Google.") from exc

    if not isinstance(data, dict) or not data.get("id_token"):
        raise GoogleOAuthError("invalid_token", "Google did not return an identity token.")
    return data


async def fetch_google_jwks(force_refresh: bool = False) -> list[dict[str, Any]]:
    """Fetch and cache Google's OpenID Connect JSON Web Key Set."""
    global _jwks_cache
    now = time.monotonic()
    if not force_refresh and _jwks_cache is not None and now < _jwks_cache[0]:
        return _jwks_cache[1]

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            resp = await client.get(GOOGLE_JWKS_URI, headers={"Accept": "application/json"})
            resp.raise_for_status()
            body = resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Failed to fetch Google JWKS: %s", exc)
        raise GoogleOAuthError("oauth_failed", "Could not verify Google signing keys.") from exc

    keys = body.get("keys") if isinstance(body, dict) else None
    if not isinstance(keys, list) or not keys:
        raise GoogleOAuthError("oauth_failed", "Google signing key set is empty.")

    _jwks_cache = (now + _JWKS_CACHE_TTL_SECONDS, keys)
    return keys


def _sanitize_google_picture(raw_picture: Any) -> Optional[str]:
    if not isinstance(raw_picture, str):
        return None
    cleaned = raw_picture.strip()
    if not cleaned or len(cleaned) > 500 or any(ord(ch) < 32 for ch in cleaned):
        return None
    parsed = urlparse(cleaned)
    if parsed.scheme.lower() != "https" or not parsed.netloc:
        return None
    return cleaned


def _sanitize_display_name(raw_name: Any, email: str) -> str:
    if isinstance(raw_name, str):
        cleaned = " ".join(raw_name.strip().split())
        if len(cleaned) >= 2:
            return cleaned[:80]
    prefix = email.split("@")[0].replace(".", " ").replace("_", " ").strip()
    return (prefix or "BeyondPeer Member")[:80]


async def verify_google_id_token(id_token: str, expected_nonce: str) -> GoogleIdentity:
    """
    Validate Google's OIDC id_token strictly:
      - Asymmetric RS256/ES256 signature against Google JWKS (matched by kid)
      - Issuer in accounts.google.com / https://accounts.google.com
      - Audience (and azp if present) matches GOOGLE_CLIENT_ID
      - Non-expired exp & valid iat
      - Nonce matches expected_nonce stored for the OAuth state
      - Subject (`sub`) non-empty and `email_verified` strictly True
    """
    try:
        header = jwt.get_unverified_header(id_token)
    except PyJWTError as exc:
        raise GoogleOAuthError("invalid_token", "Malformed Google identity token header.") from exc

    alg = header.get("alg")
    kid = header.get("kid")
    if alg not in GOOGLE_ALLOWED_ALGS or not kid:
        raise GoogleOAuthError("invalid_token", "Unsupported Google identity token algorithm or key.")

    keys = await fetch_google_jwks(force_refresh=False)
    matched_jwk = next((k for k in keys if k.get("kid") == kid), None)
    if matched_jwk is None:
        keys = await fetch_google_jwks(force_refresh=True)
        matched_jwk = next((k for k in keys if k.get("kid") == kid), None)

    if matched_jwk is None:
        raise GoogleOAuthError("invalid_token", "Unknown Google token signing key.")

    try:
        signing_key = jwt.PyJWK.from_dict(matched_jwk).key
        claims = jwt.decode(
            id_token,
            signing_key,
            algorithms=list(GOOGLE_ALLOWED_ALGS),
            audience=settings.GOOGLE_CLIENT_ID.strip(),
            issuer=list(GOOGLE_ALLOWED_ISSUERS),
            leeway=30,
            options={"require": ["exp", "iat", "iss", "aud", "sub", "nonce"]},
        )
    except MissingCryptographyError as exc:
        logger.error("Google ID token verification failed due to missing cryptography backend: %s", exc)
        raise GoogleOAuthError("oauth_failed", "Authentication service cryptography dependency error.") from exc
    except (PyJWTError, ValueError, KeyError, TypeError) as exc:
        logger.warning("Google ID token validation failed: %s", exc)
        raise GoogleOAuthError("invalid_token", "Invalid or expired Google identity token.") from exc

    azp = claims.get("azp")
    if azp is not None and azp != settings.GOOGLE_CLIENT_ID.strip():
        raise GoogleOAuthError("invalid_token", "Token authorized party mismatch.")

    token_nonce = str(claims.get("nonce") or "")
    if not expected_nonce or not hmac.compare_digest(token_nonce, expected_nonce):
        raise GoogleOAuthError("invalid_state", "Identity token nonce verification failed.")

    sub = str(claims.get("sub") or "").strip()
    email = str(claims.get("email") or "").strip().lower()
    email_verified = claims.get("email_verified") is True
    raw_hd = claims.get("hd")
    hosted_domain = raw_hd.strip().lower() if isinstance(raw_hd, str) and raw_hd.strip() else None

    if not sub or not email:
        raise GoogleOAuthError("invalid_token", "Google token missing required identity claims.")
    if not email_verified:
        raise GoogleOAuthError("email_unverified", "Your Google account email is not verified.")

    return GoogleIdentity(
        sub=sub,
        email=email,
        email_verified=True,
        name=_sanitize_display_name(claims.get("name"), email),
        picture=_sanitize_google_picture(claims.get("picture")),
        is_authoritative=is_google_authoritative_email(email, hosted_domain),
    )
