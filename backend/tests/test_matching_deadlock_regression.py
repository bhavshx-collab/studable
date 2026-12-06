"""
Regression tests for Mutual Match Acceptance Deadlock & WebSocket State Recovery.

Covers:
1. Both acceptance orders (u1 -> u2 and u2 -> u1) across text, audio, and video modes.
2. Simultaneous mutual acceptance without duplicate Conversation creation.
3. Duplicate / repeated acceptance idempotently returning the same Conversation.
4. WebSocket ticket-based reconnection recovering MATCH_FOUND (self_accepted) and COMPLETED states.
5. Cross-worker Redis Pub/Sub delivery of matching.peer_accepted & matching.completed events.
6. Match expiration resets cleanly (does not stay stuck or overwrite COMPLETED matches).
"""

from __future__ import annotations

import asyncio
import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Generator

import fakeredis
import fakeredis.aioredis as fakeredis_async
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.database import Base, get_db
from app.core.limiter import reset_rate_limiter
from app.core.redis import get_redis
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.conversation import Conversation
from app.models.match_request import MatchRequest
from app.models.user import User
from app.services.matching_service import (
    accept_match,
    expire_match,
    get_match_status,
    join_queue,
    propose_match,
)
from app.services.presence_service import PresenceStatus, set_presence

SQLITE_URL = "sqlite:///file:match_deadlock?mode=memory&cache=shared&uri=true"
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
def shared_server():
    return fakeredis.FakeServer()


@pytest.fixture()
def fake_redis(shared_server):
    return fakeredis_async.FakeRedis(server=shared_server, decode_responses=True)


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


def _make_user(db: Session, suffix: str) -> User:
    uid = str(uuid.uuid4())
    u = User(
        id=uid,
        username=f"m_{suffix}_{uid[:6]}",
        email=f"m_{suffix}_{uid[:6]}@example.com",
        password_hash=hash_password("SecurePass123!"),
        display_name=f"Match User {suffix}",
        role="member",
        is_verified=True,
        is_adult_verified=True,
        is_minor=False,
        is_suspended=False,
        preferred_language="English",
    )
    db.add(u)
    db.commit()
    db.refresh(u)
    return u


def _auth_headers(user: User) -> dict[str, str]:
    token = create_access_token(subject=user.id, role=user.role)
    return {"Authorization": f"Bearer {token}"}


def _ws_ticket(client: TestClient, user: User) -> str:
    res = client.post("/api/v1/ws/ticket", headers=_auth_headers(user))
    assert res.status_code == 200
    return res.json()["ticket"]


@pytest.mark.asyncio
@pytest.mark.parametrize("conv_mode", ["text_chat", "audio_call", "video_call"])
@pytest.mark.parametrize("reverse_order", [False, True])
async def test_mutual_accept_both_orders_and_all_media_modes(
    fake_redis, db: Session, conv_mode: str, reverse_order: bool
):
    u1 = _make_user(db, f"o1_{conv_mode}_{reverse_order}")
    u2 = _make_user(db, f"o2_{conv_mode}_{reverse_order}")

    await set_presence(fake_redis, u1.id, PresenceStatus.AVAILABLE)
    await set_presence(fake_redis, u2.id, PresenceStatus.AVAILABLE)

    ok_q1, _, _ = await join_queue(
        fake_redis, db, u1.id, "random", conversation_mode=conv_mode, confirm_adult=True
    )
    ok_q2, _, _ = await join_queue(
        fake_redis, db, u2.id, "random", conversation_mode=conv_mode, confirm_adult=True
    )
    assert ok_q1 and ok_q2

    match_id = await propose_match(fake_redis, db, u1, u2, mode="random")
    first, second = (u2, u1) if reverse_order else (u1, u2)

    ok1, err1, info1 = await accept_match(fake_redis, db, first.id, match_id)
    assert ok1 is True, err1
    assert info1["status"] == "ACCEPTED"
    assert info1["awaiting_peer"] is True

    # First user polling while waiting sees MATCH_FOUND with self_accepted=True
    waiting_status = await get_match_status(fake_redis, db, first.id)
    assert waiting_status["status"] == "MATCH_FOUND"
    assert waiting_status["self_accepted"] is True
    assert waiting_status["peer_accepted"] is False

    # Second user accepts -> atomic completion
    ok2, err2, info2 = await accept_match(fake_redis, db, second.id, match_id)
    assert ok2 is True, err2
    assert info2["status"] == "COMPLETED"
    assert info2["conversation_mode"] == conv_mode
    assert info2["conversation_id"]

    # First user polling / reconnecting recovers exact same COMPLETED conversation & mode
    recovered_first = await get_match_status(fake_redis, db, first.id)
    assert recovered_first["status"] == "COMPLETED"
    assert recovered_first["conversation_id"] == info2["conversation_id"]
    assert recovered_first["conversation_mode"] == conv_mode


@pytest.mark.asyncio
async def test_simultaneous_and_duplicate_acceptance_creates_single_conversation(
    shared_server, db: Session
):
    redis_worker_a = fakeredis_async.FakeRedis(server=shared_server, decode_responses=True)
    redis_worker_b = fakeredis_async.FakeRedis(server=shared_server, decode_responses=True)

    u1 = _make_user(db, "sim1")
    u2 = _make_user(db, "sim2")
    match_id = await propose_match(redis_worker_a, db, u1, u2, mode="random")

    # u1 already accepted; simulate simultaneous duplicate/second calls across two workers
    db_s1 = _TestSessionLocal()
    db_s2 = _TestSessionLocal()
    try:
        r1, r2 = await asyncio.gather(
            accept_match(redis_worker_a, db_s1, u1.id, match_id),
            accept_match(redis_worker_b, db_s2, u2.id, match_id),
        )
    finally:
        db_s1.close()
        db_s2.close()

    assert r1[0] is True and r2[0] is True
    completed_results = [r[2] for r in (r1, r2) if r[2].get("status") == "COMPLETED"]
    assert len(completed_results) >= 1
    conv_id = completed_results[0]["conversation_id"]

    # Verify only ONE active conversation exists for the pair
    convs = (
        db.execute(
            select(Conversation).where(
                Conversation.status == "active",
                (
                    ((Conversation.participant_a == u1.id) & (Conversation.participant_b == u2.id))
                    | ((Conversation.participant_a == u2.id) & (Conversation.participant_b == u1.id))
                ),
            )
        )
        .scalars()
        .all()
    )
    assert len(convs) == 1
    assert convs[0].id == conv_id

    # Duplicate accept call after COMPLETED returns the exact same conversation idempotently
    dup_ok, dup_err, dup_info = await accept_match(redis_worker_a, db, u1.id, match_id)
    assert dup_ok is True, dup_err
    assert dup_info["status"] == "COMPLETED"
    assert dup_info["conversation_id"] == conv_id


def test_cross_worker_pubsub_delivery_and_ws_reconnect_recovery(
    client: TestClient, shared_server, fake_redis, db: Session
):
    worker2_redis = fakeredis_async.FakeRedis(server=shared_server, decode_responses=True)
    u1 = _make_user(db, "ws_u1")
    u2 = _make_user(db, "ws_u2")

    match_id = client.portal.call(propose_match, fake_redis, db, u1, u2, "random")

    # 1. Live cross-worker Pub/Sub delivery while WS is connected via single-use ticket
    t1 = _ws_ticket(client, u1)
    with client.websocket_connect(f"/api/v1/ws/matching?ticket={t1}") as ws1:
        snap1 = ws1.receive_json()
        assert snap1["type"] == "matching.status"
        assert snap1["data"]["status"] == "MATCH_FOUND"
        assert snap1["data"]["match_id"] == match_id

        res1 = client.post(f"/api/v1/matching/{match_id}/accept", headers=_auth_headers(u1))
        assert res1.status_code == 200
        assert res1.json()["status"] == "ACCEPTED"
        assert ws1.receive_json()["type"] == "matching.accepted"

        # Second user accepts on worker2 -> Pub/Sub pushes peer_accepted + completed to ws1
        db_worker2 = _TestSessionLocal()
        try:
            ok2, err2, info2 = client.portal.call(
                accept_match, worker2_redis, db_worker2, u2.id, match_id
            )
        finally:
            db_worker2.close()
        assert ok2 is True, err2
        assert info2["status"] == "COMPLETED"

        events = [ws1.receive_json(), ws1.receive_json()]
        event_types = {e["type"] for e in events}
        assert "matching.peer_accepted" in event_types
        assert "matching.completed" in event_types
        completed_evt = next(e for e in events if e["type"] == "matching.completed")
        assert completed_evt["conversation_id"] == info2["conversation_id"]

    # 2. Reconnect recovery: client drops & reconnects with a fresh ticket -> recovers COMPLETED state
    t1_reconnect = _ws_ticket(client, u1)
    assert t1_reconnect != t1
    with client.websocket_connect(f"/api/v1/ws/matching?ticket={t1_reconnect}") as ws1_re:
        snap_re = ws1_re.receive_json()
        assert snap_re["type"] == "matching.status"
        assert snap_re["data"]["status"] == "COMPLETED"
        assert snap_re["data"]["conversation_id"] == info2["conversation_id"]


@pytest.mark.asyncio
async def test_match_expiration_resets_cleanly_and_does_not_overwrite_completed(
    fake_redis, db: Session
):
    u1 = _make_user(db, "exp_u1")
    u2 = _make_user(db, "exp_u2")
    match_id = await propose_match(fake_redis, db, u1, u2, mode="random")

    # Backdate expiration in both Redis and DB
    past_iso = (datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat()
    await fake_redis.hset(f"matching:match:{match_id}", "expires_at", past_iso)
    db_m = db.get(MatchRequest, match_id)
    db_m.expires_at = datetime.now(timezone.utc) - timedelta(seconds=5)
    db.commit()

    # Accepting expired match fails cleanly and triggers expiration
    ok, err, _ = await accept_match(fake_redis, db, u1.id, match_id)
    assert ok is False
    assert "expired" in err.lower()

    st = await get_match_status(fake_redis, db, u2.id)
    assert st["status"] == "EXPIRED"

    # Now verify expire_match cannot clobber a COMPLETED match
    u3 = _make_user(db, "done_u3")
    u4 = _make_user(db, "done_u4")
    mid2 = await propose_match(fake_redis, db, u3, u4, mode="random")
    await accept_match(fake_redis, db, u3.id, mid2)
    ok_done, _, info_done = await accept_match(fake_redis, db, u4.id, mid2)
    assert ok_done is True and info_done["status"] == "COMPLETED"

    await expire_match(fake_redis, db, mid2)
    db.expire_all()
    assert db.get(MatchRequest, mid2).status == "COMPLETED"
    st3 = await get_match_status(fake_redis, db, u3.id)
    assert st3["status"] == "COMPLETED"


@pytest.mark.asyncio
async def test_stale_reserved_key_and_evicted_redis_recover_from_postgres(
    fake_redis, db: Session
):
    u1 = _make_user(db, "rec_u1")
    u2 = _make_user(db, "rec_u2")
    await set_presence(fake_redis, u1.id, PresenceStatus.AVAILABLE)
    await set_presence(fake_redis, u2.id, PresenceStatus.AVAILABLE)
    await join_queue(fake_redis, db, u1.id, "random", conversation_mode="video_call", confirm_adult=True)
    await join_queue(fake_redis, db, u2.id, "random", conversation_mode="video_call", confirm_adult=True)

    match_id = await propose_match(fake_redis, db, u1, u2, mode="random")
    assert match_id

    # Attempting a second concurrent propose_match for already-reserved user returns "" cleanly
    u3 = _make_user(db, "rec_u3")
    dup_mid = await propose_match(fake_redis, db, u1, u3, mode="random")
    assert dup_mid == ""

    await accept_match(fake_redis, db, u1.id, match_id)
    ok2, _, info2 = await accept_match(fake_redis, db, u2.id, match_id)
    assert ok2 is True and info2["status"] == "COMPLETED"

    # 1. Simulate stale Redis reservation left behind while DB is COMPLETED
    await fake_redis.delete(f"matching:completed:{u1.id}")
    await fake_redis.set(f"matching:reserved:{u1.id}", match_id, ex=30)
    await fake_redis.hset(
        f"matching:match:{match_id}",
        mapping={
            "id": match_id,
            "user1_id": u1.id,
            "user2_id": u2.id,
            "mode": "random",
            "status": "MATCH_FOUND",
            "conversation_mode": "video_call",
        },
    )
    st_stale = await get_match_status(fake_redis, db, u1.id)
    assert st_stale["status"] == "COMPLETED"
    assert st_stale["conversation_id"] == info2["conversation_id"]
    assert st_stale["conversation_mode"] == "video_call"

    # 2. Simulate complete Redis eviction of _completed_key -> recovers from PostgreSQL
    await fake_redis.delete(f"matching:completed:{u1.id}")
    await fake_redis.delete(f"matching:reserved:{u1.id}")
    st_db_fallback = await get_match_status(fake_redis, db, u1.id)
    assert st_db_fallback["status"] == "COMPLETED"
    assert st_db_fallback["conversation_id"] == info2["conversation_id"]
    assert st_db_fallback["conversation_mode"] == "video_call"


@pytest.mark.asyncio
async def test_cross_worker_tcp_redis_state_and_authoritative_recovery(db: Session):
    import socket
    import threading
    import redis.asyncio as aioredis

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]

    server = fakeredis.TcpFakeServer(("127.0.0.1", port))
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()

    url = f"redis://127.0.0.1:{port}/0"
    r_worker1 = aioredis.Redis.from_url(url, decode_responses=True)
    r_worker2 = aioredis.Redis.from_url(url, decode_responses=True)
    try:
        u1 = _make_user(db, "tcp_u1")
        u2 = _make_user(db, "tcp_u2")
        await set_presence(r_worker1, u1.id, PresenceStatus.AVAILABLE)
        await set_presence(r_worker1, u2.id, PresenceStatus.AVAILABLE)
        await join_queue(r_worker1, db, u1.id, "random", conversation_mode="audio_call", confirm_adult=True)
        await join_queue(r_worker2, db, u2.id, "random", conversation_mode="audio_call", confirm_adult=True)

        match_id = await propose_match(r_worker1, db, u1, u2, mode="random")
        assert match_id

        # Worker 1 records acceptance from u1 over TCP Redis
        ok1, err1, info1 = await accept_match(r_worker1, db, u1.id, match_id)
        assert ok1 is True, err1
        assert info1["status"] == "ACCEPTED"

        # Worker 2 polls u2 state and accepts over a separate TCP Redis connection
        st2 = await get_match_status(r_worker2, db, u2.id)
        assert st2["status"] == "MATCH_FOUND"
        assert st2["peer_accepted"] is True
        assert st2["conversation_mode"] == "audio_call"

        ok2, err2, info2 = await accept_match(r_worker2, db, u2.id, match_id)
        assert ok2 is True, err2
        assert info2["status"] == "COMPLETED"
        assert info2["conversation_mode"] == "audio_call"

        # Worker 1 polls u1 state -> immediately gets identical COMPLETED conversation_id
        st1_done = await get_match_status(r_worker1, db, u1.id)
        assert st1_done["status"] == "COMPLETED"
        assert st1_done["conversation_id"] == info2["conversation_id"]
        assert st1_done["conversation_mode"] == "audio_call"
    finally:
        await r_worker1.aclose()
        await r_worker2.aclose()
        server.shutdown()
        server.server_close()
