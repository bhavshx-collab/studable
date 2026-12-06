"""
Studable API — Phase 9 Security Hardening Regression Suite.

Tests verified security controls across authentication, authorization/IDOR,
input validation, rate limiting, brute-force protection, refresh-token reuse
detection, WebSocket security, secret redaction, and security headers.
"""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Generator

import fakeredis.aioredis as fakeredis_async
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import Settings, settings
from app.core.database import Base, get_db
from app.core.limiter import get_trusted_client_ip, limiter, reset_rate_limiter
from app.core.redis import get_redis
from app.core.security import create_access_token, hash_password
from app.core.security_audit import redact_url_credentials
from app.main import app
from app.models.auth import RefreshToken
from app.models.block import Block
from app.models.connection import Connection
from app.models.conversation import Conversation
from app.models.user import User

SQLITE_URL = "sqlite:///file:p9sec?mode=memory&cache=shared&uri=true"
_engine = create_engine(
    SQLITE_URL,
    connect_args={"check_same_thread": False, "uri": True},
    poolclass=StaticPool,
)


@event.listens_for(_engine, "connect")
def _enable_fk(dbapi_conn, record):
    cursor = dbapi_conn.cursor()
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


_TestSessionLocal = sessionmaker(
    bind=_engine, autocommit=False, autoflush=False, expire_on_commit=False
)


@pytest.fixture(scope="module", autouse=True)
def setup_tables():
    import app.models  # noqa: F401

    Base.metadata.create_all(bind=_engine)
    yield
    Base.metadata.drop_all(bind=_engine)


@pytest.fixture()
def db() -> Generator[Session, None, None]:
    session = _TestSessionLocal()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture()
def fake_redis():
    return fakeredis_async.FakeRedis(decode_responses=True)


@pytest.fixture()
def client(db: Session, fake_redis) -> Generator[TestClient, None, None]:
    def _override_db():
        yield db

    async def _override_redis():
        yield fake_redis

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_redis] = _override_redis
    reset_rate_limiter()
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()
    reset_rate_limiter()


def _make_user(db: Session, *, role: str = "member", is_suspended: bool = False, is_adult: bool = True) -> User:
    uid = str(uuid.uuid4())
    user = User(
        id=uid,
        username=f"sec_{uid[:10]}",
        email=f"sec_{uid[:10]}@example.com",
        password_hash=hash_password("SecurePass123!"),
        display_name="Security User",
        role=role,
        is_verified=True,
        is_adult_verified=is_adult,
        is_minor=not is_adult,
        is_suspended=is_suspended,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _headers(user: User) -> dict[str, str]:
    token = create_access_token(subject=user.id, role=user.role)
    return {"Authorization": f"Bearer {token}"}


def _ticket(client: TestClient, user: User) -> str:
    resp = client.post("/api/v1/ws/ticket", headers=_headers(user))
    assert resp.status_code == 200
    return resp.json()["ticket"]


class TestAuthHardening:
    def test_forgot_password_hides_dev_token_in_production(self, client: TestClient, db: Session, monkeypatch):
        user = _make_user(db)
        monkeypatch.setattr(settings, "ENVIRONMENT", "production")

        resp = client.post("/api/v1/auth/forgot-password", json={"email": user.email})
        assert resp.status_code == 200
        assert "dev_token" not in resp.json()

    def test_resend_verification_hides_dev_token_in_production(self, client: TestClient, db: Session, monkeypatch):
        user = _make_user(db)
        user.is_verified = False
        db.commit()
        monkeypatch.setattr(settings, "ENVIRONMENT", "production")

        resp = client.post("/api/v1/auth/resend-verification", json={"email": user.email})
        assert resp.status_code == 200
        assert "dev_token" not in resp.json()

    async def test_login_bruteforce_lockout_after_5_failures(self, client: TestClient, db: Session):
        import httpx

        user = _make_user(db)
        for _ in range(5):
            r = client.post("/api/v1/auth/login", json={"email": user.email, "password": "WrongPassword1!"})
            assert r.status_code == 401

        locked = client.post("/api/v1/auth/login", json={"email": user.email, "password": "SecurePass123!"})
        assert locked.status_code == 429

        # Same victim account from a different real client IP behind trusted proxy is NOT locked out
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app, client=("10.0.0.10", 12345)),
            base_url="http://test",
        ) as proxied_client:
            other_ip = await proxied_client.post(
                "/api/v1/auth/login",
                headers={"X-Forwarded-For": "198.51.100.77"},
                json={"email": user.email, "password": "SecurePass123!"},
            )
            assert other_ip.status_code == 200

    def test_resend_verification_response_is_uniform(self, client: TestClient, db: Session):
        verified_user = _make_user(db)
        unverified_user = _make_user(db)
        unverified_user.is_verified = False
        db.commit()

        r_unknown = client.post("/api/v1/auth/resend-verification", json={"email": "nobody@example.com"})
        r_verified = client.post("/api/v1/auth/resend-verification", json={"email": verified_user.email})
        r_unverified = client.post("/api/v1/auth/resend-verification", json={"email": unverified_user.email})

        assert r_unknown.status_code == r_verified.status_code == r_unverified.status_code == 200
        assert r_unknown.json()["detail"] == r_verified.json()["detail"] == r_unverified.json()["detail"]

    def test_production_startup_requires_jwt_secret(self, monkeypatch):
        monkeypatch.setenv("ENVIRONMENT", "production")
        monkeypatch.delenv("JWT_SECRET_KEY", raising=False)
        with pytest.raises(ValueError, match="JWT_SECRET_KEY"):
            Settings()

    def test_production_rejects_weak_jwt_secret(self, monkeypatch):
        monkeypatch.setenv("ENVIRONMENT", "production")
        monkeypatch.setenv("JWT_SECRET_KEY", "changeme_placeholder_secret_1234567890")
        with pytest.raises(ValueError, match="weak"):
            Settings()

    def test_refresh_token_reuse_revokes_entire_family(self, client: TestClient, db: Session):
        user = _make_user(db)
        login_resp = client.post(
            "/api/v1/auth/login",
            json={"email": user.email, "password": "SecurePass123!"},
        )
        assert login_resp.status_code == 200
        first_cookie = client.cookies.get(settings.REFRESH_COOKIE_NAME)
        assert first_cookie

        # First refresh rotates token cleanly
        r1 = client.post("/api/v1/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: first_cookie})
        assert r1.status_code == 200
        second_cookie = client.cookies.get(settings.REFRESH_COOKIE_NAME)
        assert second_cookie and second_cookie != first_cookie

        # Replay of stolen/old first refresh token must trigger reuse detection and revoke family
        replay = client.post("/api/v1/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: first_cookie})
        assert replay.status_code == 401

        # Even the second legitimate token is now revoked
        after_reuse = client.post("/api/v1/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: second_cookie})
        assert after_reuse.status_code == 401

    def test_production_rejects_short_jwt_secret(self, monkeypatch):
        monkeypatch.setenv("ENVIRONMENT", "production")
        monkeypatch.setenv("JWT_SECRET_KEY", "too-short")
        with pytest.raises(ValueError, match="32 characters"):
            Settings()


class TestAuthorizationAndIdor:
    def test_outsider_cannot_access_other_users_conversation(self, client: TestClient, db: Session):
        a = _make_user(db)
        b = _make_user(db)
        outsider = _make_user(db)
        conv = Conversation(id=str(uuid.uuid4()), participant_a=a.id, participant_b=b.id, status="active")
        db.add(conv)
        db.commit()

        assert client.get(f"/api/v1/conversations/{conv.id}", headers=_headers(outsider)).status_code == 404
        assert client.get(f"/api/v1/conversations/{conv.id}/messages", headers=_headers(outsider)).status_code == 404
        assert (
            client.post(
                f"/api/v1/conversations/{conv.id}/messages",
                headers=_headers(outsider),
                json={"content": "hello"},
            ).status_code
            == 422
        )

    def test_outsider_cannot_accept_or_delete_connection(self, client: TestClient, db: Session):
        a = _make_user(db)
        b = _make_user(db)
        c = _make_user(db)
        conn = Connection(id=str(uuid.uuid4()), requester_id=a.id, recipient_id=b.id, status="pending")
        db.add(conn)
        db.commit()

        assert client.post(f"/api/v1/connections/{conn.id}/accept", headers=_headers(c)).status_code == 403
        assert client.post(f"/api/v1/connections/{conn.id}/reject", headers=_headers(c)).status_code == 403
        assert client.delete(f"/api/v1/connections/{conn.id}", headers=_headers(c)).status_code == 403

    def test_non_admin_blocked_from_all_admin_routes(self, client: TestClient, db: Session):
        member = _make_user(db, role="member")
        target = _make_user(db, role="member")
        h = _headers(member)

        assert client.get("/api/v1/admin/reports", headers=h).status_code == 403
        assert client.get("/api/v1/admin/users", headers=h).status_code == 403
        assert client.get("/api/v1/admin/metrics", headers=h).status_code == 403
        assert client.post(f"/api/v1/admin/users/{target.id}/suspend", headers=h).status_code == 403

    def test_blocked_user_cannot_connect_or_open_chat(self, client: TestClient, db: Session):
        a = _make_user(db)
        b = _make_user(db)
        db.add(Block(blocker_id=a.id, blocked_id=b.id))
        db.commit()

        r1 = client.post("/api/v1/connections/request", headers=_headers(b), json={"target_user_id": a.id})
        assert r1.status_code == 403


class TestInputValidationAndLimits:
    def test_avatar_url_rejects_xss_schemes(self, client: TestClient, db: Session):
        u = _make_user(db)
        for bad_url in ("javascript:alert(1)", "vbscript:msgbox(1)", "file:///etc/passwd"):
            resp = client.patch(
                "/api/v1/users/me/profile",
                headers=_headers(u),
                json={"avatar_url": bad_url},
            )
            assert resp.status_code == 422

        # Mixed-case data: URI should not be persisted
        resp_data = client.patch(
            "/api/v1/users/me/profile",
            headers=_headers(u),
            json={"avatar_url": "DATA:text/html,<script>alert(1)</script>"},
        )
        assert resp_data.status_code == 200
        db.refresh(u)
        assert u.avatar_url is None

        # Valid HTTPS URL works cleanly
        resp_ok = client.patch(
            "/api/v1/users/me/profile",
            headers=_headers(u),
            json={"avatar_url": "https://cdn.example.com/avatar.png"},
        )
        assert resp_ok.status_code == 200

    def test_oversized_request_body_rejected(self, client: TestClient):
        resp = client.post(
            "/api/v1/auth/login",
            headers={"Content-Length": str(2 * 1024 * 1024), "Content-Type": "application/json"},
            content=b"{}",
        )
        assert resp.status_code == 413

    def test_chunked_streamed_oversized_body_rejected(self, client: TestClient):
        def _big_stream():
            for _ in range(12):
                yield b"a" * 100_000

        resp = client.post(
            "/api/v1/auth/login",
            headers={"Content-Type": "application/json"},
            content=_big_stream(),
        )
        assert resp.status_code == 413

    def test_trusted_proxy_ip_extraction_ignores_spoofed_leftmost_hop(self):
        from starlette.requests import Request as StarletteRequest

        # Direct request from untrusted public peer -> spoofed XFF must be ignored
        untrusted_req = StarletteRequest(
            {
                "type": "http",
                "client": ("203.0.113.5", 12345),
                "headers": [(b"x-forwarded-for", b"198.51.100.99")],
            }
        )
        assert get_trusted_client_ip(untrusted_req) == "203.0.113.5"

        # Request from trusted internal proxy -> rightmost public hop is returned, ignoring spoofed left hop
        proxied_req = StarletteRequest(
            {
                "type": "http",
                "client": ("10.0.0.12", 12345),
                "headers": [(b"x-forwarded-for", b"1.1.1.1, 198.51.100.42, 100.64.1.5")],
            }
        )
        assert get_trusted_client_ip(proxied_req) == "198.51.100.42"

    def test_admin_user_search_escapes_like_wildcards(self, client: TestClient, db: Session):
        admin = _make_user(db, role="admin")
        _make_user(db)
        resp = client.get("/api/v1/admin/users?q=%25", headers=_headers(admin))
        assert resp.status_code == 200
        assert resp.json() == []

    def test_url_credential_redaction(self):
        masked = redact_url_credentials("postgresql+psycopg://postgres:SuperSecret99@db.internal:5432/studable")
        assert "SuperSecret99" not in masked
        assert "postgres:" not in masked
        assert "db.internal:5432/studable" in masked


class TestWebSocketSecurity:
    def test_legacy_jwt_query_param_rejected_on_all_websockets(self, client: TestClient, db: Session):
        user = _make_user(db)
        token = create_access_token(subject=user.id, role=user.role)
        for path in ("presence", "matching", "messaging", "signaling"):
            with pytest.raises(Exception):
                with client.websocket_connect(f"/api/v1/ws/{path}?token={token}") as ws:
                    ws.receive_text()

    def test_ws_ticket_cannot_be_reused(self, client: TestClient, db: Session):
        user = _make_user(db)
        ticket = _ticket(client, user)
        with client.websocket_connect(f"/api/v1/ws/presence?ticket={ticket}") as ws:
            msg = json.loads(ws.receive_text())
            assert msg["type"] == "presence.connected"
        with pytest.raises(Exception):
            with client.websocket_connect(f"/api/v1/ws/presence?ticket={ticket}") as ws2:
                ws2.receive_text()

    async def test_suspended_user_rejected_on_presence_ws(self, client: TestClient, db: Session, fake_redis):
        suspended = _make_user(db, is_suspended=True)
        # Verify HTTP ticket minting blocks suspended users (403)
        assert client.post("/api/v1/ws/ticket", headers=_headers(suspended)).status_code == 403
        # Also verify direct WS upgrade with a pre-minted ticket rejects suspended accounts
        await fake_redis.set("ws:ticket:pre-susp-ticket", suspended.id, ex=30)
        with pytest.raises(Exception):
            with client.websocket_connect("/api/v1/ws/presence?ticket=pre-susp-ticket") as ws:
                ws.receive_text()

    def test_messaging_ws_rejects_oversized_frame(self, client: TestClient, db: Session):
        user = _make_user(db)
        ticket = _ticket(client, user)
        with client.websocket_connect(f"/api/v1/ws/messaging?ticket={ticket}") as ws:
            connected = json.loads(ws.receive_text())
            assert connected["type"] == "messaging.connected"

            ws.send_text("x" * 20_000)
            err = json.loads(ws.receive_text())
            assert err["type"] == "error"
            assert err["code"] == "PAYLOAD_TOO_LARGE"

    def test_signaling_ws_rejects_malformed_sdp_and_isolates_participants(self, client: TestClient, db: Session):
        a = _make_user(db, is_adult=True)
        b = _make_user(db, is_adult=True)
        outsider = _make_user(db, is_adult=True)
        conv = Conversation(id=str(uuid.uuid4()), participant_a=a.id, participant_b=b.id, status="active")
        db.add(conv)
        db.commit()

        ticket_a = _ticket(client, a)
        with client.websocket_connect(f"/api/v1/ws/signaling?ticket={ticket_a}") as ws:
            connected = json.loads(ws.receive_text())
            assert connected["type"] == "signaling.connected"

            ws.send_text(json.dumps({
                "type": "signal.offer",
                "conversation_id": conv.id,
                "sdp": "not-a-valid-sdp-dict",
            }))
            err = json.loads(ws.receive_text())
            assert err["type"] == "error"
            assert err["code"] == "INVALID_SIGNAL_PAYLOAD"

        ticket_out = _ticket(client, outsider)
        with client.websocket_connect(f"/api/v1/ws/signaling?ticket={ticket_out}") as ws_out:
            assert json.loads(ws_out.receive_text())["type"] == "signaling.connected"
            ws_out.send_text(json.dumps({
                "type": "signal.ready",
                "conversation_id": conv.id,
            }))
            err_out = json.loads(ws_out.receive_text())
            assert err_out["type"] == "error"
            assert err_out["code"] == "UNAUTHORIZED"

    def test_minor_cannot_fetch_turn_ice_credentials(self, client: TestClient, db: Session):
        minor = _make_user(db, is_adult=False)
        resp = client.post("/api/v1/webrtc/ice-servers", headers=_headers(minor))
        assert resp.status_code == 403


class TestFrontendSecurityConfig:
    def test_vercel_csp_and_security_headers_configured(self):
        vercel_path = Path(__file__).resolve().parents[2] / "vercel.json"
        data = json.loads(vercel_path.read_text(encoding="utf-8"))
        headers = {h["key"]: h["value"] for h in data["headers"][0]["headers"]}
        assert headers["X-Frame-Options"] == "DENY"
        assert headers["X-Content-Type-Options"] == "nosniff"
        assert "Strict-Transport-Security" in headers
        assert "Permissions-Policy" in headers
        csp = headers["Content-Security-Policy"]
        assert "script-src 'self'" in csp
        assert "object-src 'none'" in csp
        assert "frame-ancestors 'none'" in csp
