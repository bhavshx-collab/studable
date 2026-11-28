"""
Tests for Connections, Notifications, Block-Cascade, Admin Metrics & Matching Profile Sync.
"""

from __future__ import annotations

import uuid
from typing import Generator

import fakeredis.aioredis as fakeredis_async
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.redis import get_redis
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.conversation import Conversation
from app.models.report import Report
from app.models.user import User

SQLITE_URL = "sqlite:///file:conn_notif_suite?mode=memory&cache=shared&uri=true"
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


def _make_user(db: Session, role: str = "member", display_name: str | None = None) -> User:
    uid = str(uuid.uuid4())
    user = User(
        id=uid,
        username=f"u_{uid[:8]}",
        email=f"{uid[:8]}@example.com",
        password_hash=hash_password("SecurePass123!"),
        display_name=display_name or f"User {uid[:4]}",
        category="Student",
        role=role,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _auth_header(user: User) -> dict[str, str]:
    token = create_access_token(user.id, role=user.role)
    return {"Authorization": f"Bearer {token}"}


class TestConnectionsAndNotifications:
    def test_connection_request_accept_chat_and_notifications(
        self, client: TestClient, db: Session
    ):
        alice = _make_user(db, display_name="Alice Connect")
        bob = _make_user(db, display_name="Bob Connect")
        outsider = _make_user(db, display_name="Outsider")

        # Self request rejected
        self_res = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(alice),
            json={"target_user_id": alice.id},
        )
        assert self_res.status_code == 400

        # Missing target rejected
        missing_res = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(alice),
            json={"target_user_id": str(uuid.uuid4())},
        )
        assert missing_res.status_code == 404

        # Cannot open direct chat before connection accepted
        pre_chat = client.post(
            f"/api/v1/connections/with/{bob.id}/conversation",
            headers=_auth_header(alice),
        )
        assert pre_chat.status_code == 403

        # Valid request Alice -> Bob
        req_res = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(alice),
            json={"target_user_id": bob.id, "shared_topic": "Distributed Systems"},
        )
        assert req_res.status_code == 201, req_res.text
        conn = req_res.json()
        conn_id = conn["id"]
        assert conn["status"] == "pending_outgoing"
        assert conn["user"]["id"] == bob.id

        # Duplicate pending from Alice blocked
        dup_res = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(alice),
            json={"target_user_id": bob.id},
        )
        assert dup_res.status_code == 409

        # Requester (Alice) and outsider cannot accept on Bob's behalf
        assert (
            client.post(
                f"/api/v1/connections/{conn_id}/accept", headers=_auth_header(alice)
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/api/v1/connections/{conn_id}/accept", headers=_auth_header(outsider)
            ).status_code
            == 403
        )

        # Bob sees pending_incoming and notification
        bob_conns = client.get("/api/v1/connections", headers=_auth_header(bob)).json()
        assert len(bob_conns) == 1
        assert bob_conns[0]["status"] == "pending_incoming"
        assert bob_conns[0]["user"]["id"] == alice.id

        bob_notifs = client.get("/api/v1/notifications", headers=_auth_header(bob)).json()
        assert len(bob_notifs) == 1
        assert bob_notifs[0]["type"] == "connection_request"
        assert bob_notifs[0]["read"] is False

        # Outsider cannot mark Bob's notification read
        assert (
            client.post(
                f"/api/v1/notifications/{bob_notifs[0]['id']}/read",
                headers=_auth_header(outsider),
            ).status_code
            == 404
        )

        # Bob marks notification read
        mark_one = client.post(
            f"/api/v1/notifications/{bob_notifs[0]['id']}/read",
            headers=_auth_header(bob),
        )
        assert mark_one.status_code == 200
        assert mark_one.json()["read"] is True

        # Bob accepts connection
        acc_res = client.post(
            f"/api/v1/connections/{conn_id}/accept",
            headers=_auth_header(bob),
        )
        assert acc_res.status_code == 200, acc_res.text
        assert acc_res.json()["status"] == "accepted"

        # GET /auth/me reflects connection_count == 1 for both users
        alice_me = client.get("/api/v1/auth/me", headers=_auth_header(alice)).json()
        bob_me = client.get("/api/v1/auth/me", headers=_auth_header(bob)).json()
        assert alice_me["connection_count"] == 1
        assert bob_me["connection_count"] == 1

        # Alice received connection_accepted notification & read-all works
        alice_notifs = client.get("/api/v1/notifications", headers=_auth_header(alice)).json()
        assert any(n["type"] == "connection_accepted" and not n["read"] for n in alice_notifs)
        assert (
            client.post("/api/v1/notifications/read-all", headers=_auth_header(alice)).status_code
            == 200
        )
        alice_notifs_after = client.get(
            "/api/v1/notifications", headers=_auth_header(alice)
        ).json()
        assert all(n["read"] for n in alice_notifs_after)

        # Open direct chat with accepted connection (returns same active conv id on repeat)
        chat1 = client.post(
            f"/api/v1/connections/with/{bob.id}/conversation",
            headers=_auth_header(alice),
        )
        assert chat1.status_code == 200, chat1.text
        chat2 = client.post(
            f"/api/v1/connections/with/{alice.id}/conversation",
            headers=_auth_header(bob),
        )
        assert chat2.status_code == 200
        assert chat1.json()["id"] == chat2.json()["id"]

    def test_mutual_request_auto_accepts_and_reject_then_reopen(
        self, client: TestClient, db: Session
    ):
        u1 = _make_user(db, display_name="User One")
        u2 = _make_user(db, display_name="User Two")

        # u1 requests u2; u2 also requests u1 -> immediately accepted
        r1 = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(u1),
            json={"target_user_id": u2.id},
        )
        assert r1.status_code == 201
        r2 = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(u2),
            json={"target_user_id": u1.id},
        )
        assert r2.status_code == 201
        assert r2.json()["status"] == "accepted"

        # Remove connection
        del_res = client.delete(
            f"/api/v1/connections/{r2.json()['id']}",
            headers=_auth_header(u1),
        )
        assert del_res.status_code == 200
        assert client.get("/api/v1/connections", headers=_auth_header(u1)).json() == []

        # New request rejected by recipient, then re-opened cleanly
        r3 = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(u1),
            json={"target_user_id": u2.id},
        )
        assert r3.status_code == 201
        rej = client.post(
            f"/api/v1/connections/{r3.json()['id']}/reject",
            headers=_auth_header(u2),
        )
        assert rej.status_code == 200
        assert client.get("/api/v1/connections", headers=_auth_header(u1)).json() == []

        r4 = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(u2),
            json={"target_user_id": u1.id},
        )
        assert r4.status_code == 201
        assert r4.json()["status"] == "pending_outgoing"

    def test_block_cascades_connection_conversation_and_blocks_endpoints(
        self, client: TestClient, db: Session
    ):
        blocker = _make_user(db, display_name="Blocker User")
        target = _make_user(db, display_name="Target User")

        req = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(blocker),
            json={"target_user_id": target.id},
        ).json()
        client.post(f"/api/v1/connections/{req['id']}/accept", headers=_auth_header(target))
        conv = client.post(
            f"/api/v1/connections/with/{target.id}/conversation",
            headers=_auth_header(blocker),
        ).json()

        # Block removes connection, ends active conversation, appears with user summary in /blocks
        blk = client.post(
            f"/api/v1/users/{target.id}/block",
            headers=_auth_header(blocker),
        )
        assert blk.status_code == 201

        assert client.get("/api/v1/connections", headers=_auth_header(blocker)).json() == []
        db_conv = db.get(Conversation, conv["id"])
        db.refresh(db_conv)
        assert db_conv.status == "ended"

        blocked_list = client.get("/api/v1/blocks", headers=_auth_header(blocker)).json()
        assert len(blocked_list) == 1
        assert blocked_list[0]["user"]["id"] == target.id
        assert blocked_list[0]["user"]["displayName"] == "Target User"

        # Connection request while blocked returns 403
        blocked_req = client.post(
            "/api/v1/connections/request",
            headers=_auth_header(target),
            json={"target_user_id": blocker.id},
        )
        assert blocked_req.status_code == 403


class TestAdminAndMatchingSync:
    def test_admin_metrics_user_search_and_report_user_name(
        self, client: TestClient, db: Session
    ):
        admin = _make_user(db, role="admin", display_name="Site Moderator")
        member = _make_user(db, display_name="Priya Sharma")

        rep = Report(
            id=str(uuid.uuid4()),
            reporter_id=admin.id,
            reported_user_id=member.id,
            reason="harassment",
            details="Test details",
            status="pending",
        )
        db.add(rep)
        db.commit()

        # Non-admin forbidden
        assert client.get("/api/v1/admin/metrics", headers=_auth_header(member)).status_code == 403

        metrics = client.get("/api/v1/admin/metrics", headers=_auth_header(admin)).json()
        assert metrics["total_users"] >= 2
        assert "active_users_24h" in metrics

        found = client.get(
            "/api/v1/admin/users?q=Priya", headers=_auth_header(admin)
        ).json()
        assert any(u["id"] == member.id for u in found)

        reports = client.get("/api/v1/admin/reports", headers=_auth_header(admin)).json()
        matched_rep = next(r for r in reports if r["id"] == rep.id)
        assert matched_rep["reported_user_name"] == "Priya Sharma"

    def test_join_queue_syncs_audience_language_and_interests(
        self, client: TestClient, db: Session
    ):
        user = _make_user(db, display_name="Lobby Sync")
        res = client.post(
            "/api/v1/matching/join",
            headers=_auth_header(user),
            json={
                "mode": "interest",
                "topic": "Systems design",
                "audience": "Professionals",
                "language": "Spanish",
                "interests": ["Startups", "Design"],
            },
        )
        assert res.status_code == 200, res.text
        me = client.get("/api/v1/auth/me", headers=_auth_header(user)).json()
        assert me["preferred_audience"] == "Professionals"
        assert me["preferred_language"] == "Spanish"
        assert set(me["interests"]) == {"Startups", "Design"}
