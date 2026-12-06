"""
Studable API — Global Rate Limiter & Trusted Proxy Utilities.
"""

from __future__ import annotations

import ipaddress
from functools import lru_cache
from fastapi import Request
from slowapi import Limiter

from app.core.config import settings


@lru_cache(maxsize=1)
def _trusted_networks() -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    nets: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
    for raw in settings.TRUSTED_PROXY_IPS.split(","):
        item = raw.strip()
        if not item:
            continue
        try:
            nets.append(ipaddress.ip_network(item, strict=False))
        except ValueError:
            continue
    return tuple(nets)


def _is_trusted_proxy(ip_str: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip_str.strip())
    except ValueError:
        return False
    return any(addr in net for net in _trusted_networks())


def get_trusted_client_ip(request: Request) -> str:
    """
    Resolve client IP safely without trusting spoofable leftmost X-Forwarded-For values.

    Only honors X-Forwarded-For when the immediate peer IP is in TRUSTED_PROXY_IPS,
    walking right-to-left to pick the first non-proxy hop appended by our edge proxy.
    """
    peer_ip = request.client.host if request.client and request.client.host else "127.0.0.1"
    xff = request.headers.get("x-forwarded-for")
    if xff and _is_trusted_proxy(peer_ip):
        hops = [h.strip() for h in xff.split(",") if h.strip()]
        for hop in reversed(hops):
            try:
                ipaddress.ip_address(hop)
            except ValueError:
                continue
            if not _is_trusted_proxy(hop):
                return hop
        if hops:
            return hops[0]
    return peer_ip


def reset_rate_limiter() -> None:
    """Reset in-memory fallback (and Redis if reachable) counters cleanly for tests."""
    fallback = getattr(limiter, "_fallback_storage", None)
    if fallback is not None:
        fallback.reset()
    storage = getattr(limiter, "_storage", None)
    if storage is not None and not getattr(limiter, "_storage_dead", False):
        try:
            storage.reset()
        except Exception:
            pass


_storage_uri = settings.REDIS_URL if settings.REDIS_URL.startswith(("redis://", "rediss://")) else "memory://"

limiter = Limiter(
    key_func=get_trusted_client_ip,
    default_limits=[settings.RATE_LIMIT_DEFAULT],
    storage_uri=_storage_uri,
    storage_options={"socket_connect_timeout": 0.5, "socket_timeout": 0.5}
    if _storage_uri.startswith(("redis://", "rediss://"))
    else {},
    in_memory_fallback_enabled=True,
    key_prefix="studable_rl",
)
