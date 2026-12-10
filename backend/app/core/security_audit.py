"""
Studable API — Security Audit & Log Sanitization Utilities.

Emits structured security audit log events for authentication failures,
brute-force lockouts, token reuse detection, password resets/changes,
and administrative moderation actions without logging sensitive secrets,
passwords, tokens, or message contents.
"""

from __future__ import annotations

import logging
import re
from typing import Any
from urllib.parse import urlsplit, urlunsplit

security_logger = logging.getLogger("studable.security")

_SENSITIVE_QUERY_RE = re.compile(
    r"([?&](?:code|state|id_token|access_token|refresh_token|token|ticket|client_secret)=)([^&\s\"']*)",
    re.IGNORECASE,
)


def redact_sensitive_query_params(value: str) -> str:
    """Mask OAuth authorization codes, state values, tickets, and tokens in URLs/logs."""
    if not value:
        return value
    return _SENSITIVE_QUERY_RE.sub(r"\1[REDACTED]", value)


class AccessLogRedactionFilter(logging.Filter):
    """Logging filter that redacts sensitive OAuth/ticket query parameters from access logs."""

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = redact_sensitive_query_params(record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(
                redact_sensitive_query_params(arg) if isinstance(arg, str) else arg
                for arg in record.args
            )
        elif isinstance(record.args, dict):
            record.args = {
                k: (redact_sensitive_query_params(v) if isinstance(v, str) else v)
                for k, v in record.args.items()
            }
        return True


def install_access_log_redaction_filter() -> None:
    """Attach AccessLogRedactionFilter to Uvicorn access logger and its handlers once."""
    access_logger = logging.getLogger("uvicorn.access")
    if not any(isinstance(f, AccessLogRedactionFilter) for f in access_logger.filters):
        access_logger.addFilter(AccessLogRedactionFilter())
    for handler in access_logger.handlers:
        if not any(isinstance(f, AccessLogRedactionFilter) for f in handler.filters):
            handler.addFilter(AccessLogRedactionFilter())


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
