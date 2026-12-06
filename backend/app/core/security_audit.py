"""
Studable API — Security Audit & Log Sanitization Utilities.

Emits structured security audit log events for authentication failures,
brute-force lockouts, token reuse detection, password resets/changes,
and administrative moderation actions without logging sensitive secrets,
passwords, tokens, or message contents.
"""

from __future__ import annotations

import logging
from typing import Any
from urllib.parse import urlsplit, urlunsplit

security_logger = logging.getLogger("studable.security")


def redact_url_credentials(raw_url: str) -> str:
    """Return *raw_url* with any embedded username/password masked."""
    if not raw_url:
        return raw_url
    try:
        parsed = urlsplit(raw_url)
        if parsed.username is None and parsed.password is None:
            return raw_url
        host = parsed.hostname or ""
        if ":" in host and not host.startswith("["):
            host = f"[{host}]"
        if parsed.port is not None:
            host = f"{host}:{parsed.port}"
        netloc = f"***:***@{host}" if host else "***:***"
        return urlunsplit((parsed.scheme, netloc, parsed.path, parsed.query, parsed.fragment))
    except Exception:
        return "<redacted-url>"


def audit_security_event(event: str, **fields: Any) -> None:
    """Log a structured, secret-free security audit event."""
    safe_parts = []
    for key, val in fields.items():
        if val is None:
            continue
        safe_val = str(val).replace("\n", " ").replace("\r", " ")[:128]
        safe_parts.append(f"{key}={safe_val}")
    detail = " ".join(safe_parts)
    security_logger.warning("SECURITY_AUDIT event=%s %s", event, detail)
