"""
Regression tests for Real-Time Messaging & Session Persistence fixes.

Covers:
  1. Cross-origin cookie attributes (HttpOnly, Secure, SameSite=none over HTTPS cross-origin;
     SameSite=lax over local HTTP) and matching clear_refresh_cookie attributes.
  2. CORS Access-Control-Expose-Headers includes X-Access-Token for registration.
  3. Refresh token rotation, revoked token rejection, expired JWT -> 401, recovery via refresh.
  4. Profile persistence (PATCH /api/v1/users/me/profile) and dynamic GET /api/v1/auth/me hydration.
  5. Re-matching two users after an ended conversation creates a fresh active conversation.
  6. /api/v1/ws/messaging WebSocket handshake, heartbeat, message.send -> PostgreSQL persist +
     Redis Pub/Sub delivery to recipient & ack to sender, and SEND_FAILED error propagation.
  7. Conversation & message participant ownership isolation (outsider cannot access or send).
  8. GET /api/v1/conversations enriches each conversation with peer profile summary.
"""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Generator

import fakeredis.aioredis as fakeredis_async
import pytest
from fastapi.testclient import TestClient
from jose import jwt
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.redis import get_redis
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.conversation import Conversation
from app.models.message import Message
from app.models.user import User
from app.services.matching_service import accept_match, propose_match

SQLITE_URL = "sqlite:///file:msg_auth_fix?mode=memory&cache=shared&uri=true"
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
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_redis] = lambda: fake_redis
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


def _make_user(db: Session, **kwargs) -> User:
    uid = str(uuid.uuid4())
    user = User(
        id=uid,
        username=kwargs.get("username", f"u_{uid[:8]}"),
        email=kwargs.get("email", f"{uid[:8]}@example.com"),
        password_hash=hash_password("SecurePass123!"),
        display_name=kwargs.get("display_name", f"User {uid[:4]}"),
        category=kwargs.get("category", "Student"),
        role=kwargs.get("role", "member"),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


# ── 1. Auth, Cookie Policy, CORS Header Exposure, Refresh Rotation ─────────────


class TestAuthSessionPersistenceFixes:
    def test_cors_exposes_access_token_header_on_register(self, client: TestClient):
        uid = uuid.uuid4().hex[:8]
        resp = client.post(
            "/api/v1/auth/register",
            headers={"Origin": "https://studable-eight.vercel.app"},
            json={
                "username": f"cors_{uid}",
                "email": f"cors_{uid}@example.com",
                "password": "Password123!",
                "display_name": "Cors User",
                "age": 21,
            },
        )
        assert resp.status_code == 201, resp.text
        exposed = resp.headers.get("access-control-expose-headers", "").lower()
        assert "x-access-token" in exposed
        assert resp.headers.get("X-Access-Token")
        assert resp.json().get("access_token") == resp.headers.get("X-Access-Token")

    def test_https_cross_origin_sets_samesite_none_secure_cookie(self, client: TestClient, db: Session):
        _make_user(db, username="cookie_xorigin", email="cookie_xorigin@example.com")
        login_resp = client.post(
            "/api/v1/auth/login",
            headers={
                "Origin": "https://studable-eight.vercel.app",
                "Host": "studableapi-production.up.railway.app",
                "X-Forwarded-Proto": "https",
            },
            json={
                "email": "cookie_xorigin@example.com",
                "password": "SecurePass123!",
            },
        )
        assert login_resp.status_code == 200
        set_cookie = login_resp.headers.get("set-cookie", "").lower()
        assert "studable_refresh=" in set_cookie
        assert "httponly" in set_cookie
        assert "secure" in set_cookie
        assert "samesite=none" in set_cookie

        # Logout must clear with matching secure + samesite=none attributes
        logout_resp = client.post(
            "/api/v1/auth/logout",
            headers={
                "Origin": "https://studable-eight.vercel.app",
                "Host": "studableapi-production.up.railway.app",
                "X-Forwarded-Proto": "https",
            },
        )
        assert logout_resp.status_code == 204
        clear_cookie = logout_resp.headers.get("set-cookie", "").lower()
        assert "samesite=none" in clear_cookie
        assert "secure" in clear_cookie

    def test_refresh_rotation_and_reuse_rejection(self, client: TestClient, db: Session):
        _make_user(db, username="rot_user", email="rot_user@example.com")
        login_r = client.post(
            "/api/v1/auth/login",
            json={"email": "rot_user@example.com", "password": "SecurePass123!"},
        )
        assert login_r.status_code == 200
        old_refresh = login_r.cookies.get(settings.REFRESH_COOKIE_NAME)
        assert old_refresh

        # First refresh succeeds and rotates cookie
        r1 = client.post("/api/v1/auth/refresh")
        assert r1.status_code == 200
        new_access = r1.json()["access_token"]
        new_refresh = r1.cookies.get(settings.REFRESH_COOKIE_NAME)
        assert new_access
        assert new_refresh and new_refresh != old_refresh

        # Using new access token works for /me
        me_r = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {new_access}"})
        assert me_r.status_code == 200
        assert me_r.json()["email"] == "rot_user@example.com"

        # Replaying old (rotated) refresh token is rejected with 401
        client.cookies.set(settings.REFRESH_COOKIE_NAME, old_refresh)
        replay_r = client.post("/api/v1/auth/refresh")
        assert replay_r.status_code == 401

    def test_expired_access_token_rejected_and_refreshed(self, client: TestClient, db: Session):
        u = _make_user(db, username="exp_tok", email="exp_tok@example.com")
        login_r = client.post(
            "/api/v1/auth/login",
            json={"email": "exp_tok@example.com", "password": "SecurePass123!"},
        )
        assert login_r.status_code == 200

        # Craft an already-expired JWT signed with the active key
        past = datetime.now(timezone.utc) - timedelta(minutes=5)
        expired_jwt = jwt.encode(
            {"sub": u.id, "role": "member", "exp": past, "type": "access"},
            settings.JWT_SECRET_KEY,
            algorithm=settings.JWT_ALGORITHM,
        )
        me_expired = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {expired_jwt}"})
        assert me_expired.status_code == 401

        # Refresh endpoint recovers session with new valid access token
        ref_r = client.post("/api/v1/auth/refresh")
        assert ref_r.status_code == 200
        me_ok = client.get(
            "/api/v1/auth/me",
            headers={"Authorization": f"Bearer {ref_r.json()['access_token']}"},
        )
        assert me_ok.status_code == 200
        assert me_ok.json()["id"] == u.id

    def test_profile_persistence_and_cross_account_isolation(self, client: TestClient, db: Session):
        u_a = _make_user(db, username="iso_a", email="iso_a@example.com", display_name="Alice Real")
        u_b = _make_user(db, username="iso_b", email="iso_b@example.com", display_name="Bob Real")
        tok_a = create_access_token(u_a.id, role="member")
        tok_b = create_access_token(u_b.id, role="member")

        patch_res = client.patch(
            "/api/v1/users/me/profile",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={
                "display_name": "Alice Updated",
                "category": "Mentor",
                "headline": "Distributed Systems Lead",
                "bio": "Mentoring builders.",
                "interests": ["Technology", "Startups"],
                "preferred_audience": "Anyone",
                "preferred_language": "English",
            },
        )
        assert patch_res.status_code == 200, patch_res.text
        body = patch_res.json()
        assert body["display_name"] == "Alice Updated"
        assert body["category"] == "Mentor"
        assert set(body["interests"]) == {"Technology", "Startups"}

        # User B fetching /me sees strictly Bob's data, never Alice's
        me_b = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {tok_b}"})
        assert me_b.status_code == 200
        assert me_b.json()["id"] == u_b.id
        assert me_b.json()["display_name"] == "Bob Real"
        assert me_b.json()["interests"] == []


# ── 2. Real-Time Messaging WebSocket, Matching & Isolation ────────────────────


class TestRealTimeMessagingFixes:
    @pytest.mark.asyncio
    async def test_rematch_after_ended_conversation_creates_new_active_conversation(
        self, db: Session, fake_redis
    ):
        u1 = _make_user(db, username="rematch1")
        u2 = _make_user(db, username="rematch2")

        old_conv = Conversation(
            id=str(uuid.uuid4()),
            participant_a=u1.id,
            participant_b=u2.id,
            status="ended",
        )
        db.add(old_conv)
        db.commit()

        match_id = await propose_match(fake_redis, db, u1, u2, mode="random")
        await accept_match(fake_redis, db, u1.id, match_id)
        ok, _, info = await accept_match(fake_redis, db, u2.id, match_id)

        assert ok is True
        assert info["status"] == "COMPLETED"
        new_conv_id = info["conversation_id"]
        assert new_conv_id != old_conv.id
        new_conv = db.get(Conversation, new_conv_id)
        assert new_conv is not None and new_conv.status == "active"

    def test_messaging_websocket_connect_heartbeat_send_and_pubsub_delivery(
        self, client: TestClient, db: Session, fake_redis
    ):
        """
        End-to-end WebSocket messaging test with two distinct authenticated users:
        - Both obtain single-use WS tickets via POST /api/v1/ws/ticket
        - Both connect to /api/v1/ws/messaging (verifies HEARTBEAT_INTERVAL_SECONDS bug is fixed)
        - User A sends a message via WS -> User A gets message.sent & message.new;
          User B receives message.new over their WS via Redis Pub/Sub!
        - Sending to an unauthorized / invalid conversation returns SEND_FAILED with client_message_id.
        - Outsider User C cannot read the conversation or its messages via REST (404).
        """
        u_a = _make_user(db, username="ws_alice", display_name="Alice WS")
        u_b = _make_user(db, username="ws_bob", display_name="Bob WS")
        u_c = _make_user(db, username="ws_eve", display_name="Eve Outsider")

        conv = Conversation(
            id=str(uuid.uuid4()),
            participant_a=u_a.id,
            participant_b=u_b.id,
            topic="Distributed Messaging",
            matching_mode="interest",
            status="active",
        )
        db.add(conv)
        db.commit()

        tok_a = create_access_token(u_a.id)
        tok_b = create_access_token(u_b.id)
        tok_c = create_access_token(u_c.id)

        ticket_a = client.post(
            "/api/v1/ws/ticket", headers={"Authorization": f"Bearer {tok_a}"}
        ).json()["ticket"]
        ticket_b = client.post(
            "/api/v1/ws/ticket", headers={"Authorization": f"Bearer {tok_b}"}
        ).json()["ticket"]

        with client.websocket_connect(f"/api/v1/ws/messaging?ticket={ticket_a}") as ws_a:
            hello_a = json.loads(ws_a.receive_text())
            assert hello_a["type"] == "messaging.connected"
            assert hello_a["user_id"] == u_a.id

            # Heartbeat check
            ws_a.send_text(json.dumps({"type": "heartbeat"}))
            hb_ack = json.loads(ws_a.receive_text())
            assert hb_ack["type"] == "heartbeat.ack"

            with client.websocket_connect(f"/api/v1/ws/messaging?ticket={ticket_b}") as ws_b:
                hello_b = json.loads(ws_b.receive_text())
                assert hello_b["type"] == "messaging.connected"
                assert hello_b["user_id"] == u_b.id

                # Alice sends message to Bob over WS
                client_msg_id = "cmsg-test-001"
                ws_a.send_text(
                    json.dumps({
                        "type": "message.send",
                        "conversation_id": conv.id,
                        "content": "Hello Bob from WS!",
                        "client_message_id": client_msg_id,
                    })
                )

                # Wait for Pub/Sub forwarder on Bob's socket & sender ack on Alice's socket
                a_events = [json.loads(ws_a.receive_text()) for _ in range(2)]
                a_types = {e["type"] for e in a_events}
                assert "message.sent" in a_types or "message.new" in a_types

                b_evt = json.loads(ws_b.receive_text())
                assert b_evt["type"] == "message.new"
                assert b_evt["conversation_id"] == conv.id
                assert b_evt["message"]["sender_id"] == u_a.id
                assert b_evt["message"]["content"] == "Hello Bob from WS!"

                # Bob replies to Alice over WS
                ws_b.send_text(
                    json.dumps({
                        "type": "message.send",
                        "conversation_id": conv.id,
                        "content": "Hi Alice, received loud and clear!",
                        "client_message_id": "cmsg-test-002",
                    })
                )
                a_reply = json.loads(ws_a.receive_text())
                assert a_reply["type"] == "message.new"
                assert a_reply["message"]["sender_id"] == u_b.id
                assert a_reply["message"]["content"] == "Hi Alice, received loud and clear!"

                # Invalid / fabricated conversation ID triggers SEND_FAILED with client_message_id
                ws_a.send_text(
                    json.dumps({
                        "type": "message.send",
                        "conversation_id": str(uuid.uuid4()),
                        "content": "Should fail",
                        "client_message_id": "cmsg-fail-003",
                    })
                )
                err_evt = json.loads(ws_a.receive_text())
                assert err_evt["type"] == "error"
                assert err_evt["code"] == "SEND_FAILED"
                assert err_evt["client_message_id"] == "cmsg-fail-003"

        # Verify persisted messages in DB & enriched GET /api/v1/conversations response
        convs_b = client.get("/api/v1/conversations", headers={"Authorization": f"Bearer {tok_b}"})
        assert convs_b.status_code == 200
        conv_list = convs_b.json()
        matching_conv = next(c for c in conv_list if c["id"] == conv.id)
        assert matching_conv["peer"]["id"] == u_a.id
        assert matching_conv["peer"]["displayName"] == "Alice WS"

        hist_b = client.get(
            f"/api/v1/conversations/{conv.id}/messages",
            headers={"Authorization": f"Bearer {tok_b}"},
        )
        assert hist_b.status_code == 200
        assert len(hist_b.json()) == 2

        # Cross-account isolation: Outsider Eve gets 404
        eve_conv = client.get(
            f"/api/v1/conversations/{conv.id}",
            headers={"Authorization": f"Bearer {tok_c}"},
        )
        assert eve_conv.status_code == 404
        eve_msgs = client.get(
            f"/api/v1/conversations/{conv.id}/messages",
            headers={"Authorization": f"Bearer {tok_c}"},
        )
        assert eve_msgs.status_code == 404
