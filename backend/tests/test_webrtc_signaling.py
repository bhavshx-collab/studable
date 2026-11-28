"""
Studable API — Phase 11 WebRTC, Signaling & Video/Audio Safety Tests.

Coverage:
  - GET  /api/v1/webrtc/config (feature flags, cache control)
  - POST /api/v1/webrtc/ice-servers (auth, feature flag, adult verification, HMAC TURN credentials, relay_only)
  - Matching Engine conversation_mode isolation (video_call vs audio_call vs text_chat)
  - Adult/Minor isolation and adult verification gating for calling
  - /api/v1/ws/signaling WebSocket auth, mutual consent readiness, SDP/ICE relay, teardown
"""

from __future__ import annotations

import hashlib
import hmac
import uuid
from base64 import b64encode
from typing import Generator

import fakeredis.aioredis as fakeredis_async
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.redis import get_redis
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.block import Block
from app.models.conversation import Conversation
from app.models.user import User
from app.services.matching_service import (
    accept_match,
    get_match_status,
    is_eligible_pair,
    join_queue,
)
from app.services.presence_service import PresenceStatus, set_presence_validated
from app.workers.matching_worker import run_matching_cycle

SQLITE_URL = "sqlite:///file:p11_webrtc?mode=memory&cache=shared&uri=true"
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
def client(db: Session, fake_redis: fakeredis_async.FakeRedis):
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_redis] = lambda: fake_redis
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture()
def enable_video_flag(monkeypatch):
    monkeypatch.setattr(settings, "VIDEO_CALLING_ENABLED", True)


def _make_user(
    db: Session,
    *,
    is_adult_verified: bool = True,
    is_minor: bool = False,
    category: str = "Student",
) -> User:
    uid = str(uuid.uuid4())
    user = User(
        id=uid,
        username=f"wrtc_{uid[:8]}",
        email=f"wrtc_{uid[:8]}@studable.test",
        password_hash=hash_password("TestPass123!"),
        display_name=f"User {uid[:4]}",
        category=category,
        is_adult_verified=is_adult_verified,
        is_minor=is_minor,
        preferred_audience="Anyone",
        preferred_language="English",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


# ── 1. WebRTC Config & ICE Servers Tests ──────────────────────────────────────


def test_webrtc_config_and_feature_flag_gate(client: TestClient, db: Session, monkeypatch):
    monkeypatch.setattr(settings, "VIDEO_CALLING_ENABLED", False)
    monkeypatch.setattr(settings, "TURN_SECRET", "")
    monkeypatch.setattr(settings, "TURN_HOST", "")

    cfg_res = client.get("/api/v1/webrtc/config")
    assert cfg_res.status_code == 200
    assert cfg_res.json()["video_calling_enabled"] is False
    assert cfg_res.json()["has_turn"] is False
    assert cfg_res.headers.get("cache-control") == "no-store"

    # Unauthenticated rejected
    unauth = client.post("/api/v1/webrtc/ice-servers")
    assert unauth.status_code == 401

    # Feature flag disabled -> 403 even for verified adult
    adult = _make_user(db, is_adult_verified=True)
    headers = {"Authorization": f"Bearer {create_access_token(adult.id)}"}
    disabled_res = client.post("/api/v1/webrtc/ice-servers", headers=headers)
    assert disabled_res.status_code == 403


def test_ice_servers_adult_gate_and_turn_hmac(
    client: TestClient, db: Session, enable_video_flag, monkeypatch
):
    minor = _make_user(db, is_adult_verified=False, is_minor=True)
    minor_headers = {"Authorization": f"Bearer {create_access_token(minor.id)}"}
    assert client.post("/api/v1/webrtc/ice-servers", headers=minor_headers).status_code == 403

    unverified = _make_user(db, is_adult_verified=False, is_minor=False)
    unver_headers = {"Authorization": f"Bearer {create_access_token(unverified.id)}"}
    assert client.post("/api/v1/webrtc/ice-servers", headers=unver_headers).status_code == 403

    adult = _make_user(db, is_adult_verified=True)
    adult_headers = {"Authorization": f"Bearer {create_access_token(adult.id)}"}

    # Without TURN configured -> STUN only
    monkeypatch.setattr(settings, "TURN_SECRET", "")
    monkeypatch.setattr(settings, "TURN_HOST", "")
    stun_res = client.post("/api/v1/webrtc/ice-servers", headers=adult_headers)
    assert stun_res.status_code == 200
    stun_body = stun_res.json()
    assert stun_body["iceTransportPolicy"] == "all"
    assert all("stun:" in s["urls"] for s in stun_body["iceServers"])

    # With TURN configured -> includes HMAC-SHA1 credential and supports relay_only
    monkeypatch.setattr(settings, "TURN_SECRET", "super-secret-turn-key")
    monkeypatch.setattr(settings, "TURN_HOST", "turn.studable.test")
    monkeypatch.setattr(settings, "TURN_PORT", 3478)
    monkeypatch.setattr(settings, "TURN_TLS_PORT", 5349)

    turn_res = client.post(
        "/api/v1/webrtc/ice-servers",
        json={"relay_only": True},
        headers=adult_headers,
    )
    assert turn_res.status_code == 200
    turn_body = turn_res.json()
    assert turn_body["iceTransportPolicy"] == "relay"
    turn_entries = [s for s in turn_body["iceServers"] if "username" in s]
    assert len(turn_entries) == 1
    entry = turn_entries[0]
    assert entry["username"].endswith(f":{adult.id}")
    expected_cred = b64encode(
        hmac.new(
            b"super-secret-turn-key",
            entry["username"].encode("utf-8"),
            hashlib.sha1,
        ).digest()
    ).decode("utf-8")
    assert entry["credential"] == expected_cred


# ── 2. Matching Mode & Adult/Minor Safety Tests ───────────────────────────────


@pytest.mark.asyncio
async def test_matching_conversation_mode_and_age_safety(
    fake_redis: fakeredis_async.FakeRedis, db: Session, monkeypatch
):
    adult1 = _make_user(db, is_adult_verified=False, is_minor=False)
    adult2 = _make_user(db, is_adult_verified=True, is_minor=False)
    minor1 = _make_user(db, is_adult_verified=False, is_minor=True)

    # Feature flag disabled rejects video_call join
    monkeypatch.setattr(settings, "VIDEO_CALLING_ENABLED", False)
    ok_disabled, err_disabled, _ = await join_queue(
        fake_redis, db, adult2.id, "random", conversation_mode="video_call", confirm_adult=True
    )
    assert ok_disabled is False
    assert "disabled" in err_disabled.lower()

    # Enable video calling
    monkeypatch.setattr(settings, "VIDEO_CALLING_ENABLED", True)

    # Minor blocked from video_call & audio_call even with confirm_adult=True
    ok_minor, err_minor, _ = await join_queue(
        fake_redis, db, minor1.id, "random", conversation_mode="video_call", confirm_adult=True
    )
    assert ok_minor is False
    assert "18+" in err_minor

    # Adult-minor matching strictly blocked even in text_chat
    assert is_eligible_pair(db, adult2, minor1, mode="random") is False
    assert is_eligible_pair(db, adult1, adult2, mode="random") is True

    # Unverified adult rejected without confirm_adult, succeeds with confirm_adult=True
    ok_unver, _, _ = await join_queue(
        fake_redis, db, adult1.id, "random", conversation_mode="video_call", confirm_adult=False
    )
    assert ok_unver is False

    await set_presence_validated(fake_redis, adult1.id, PresenceStatus.ONLINE)
    await set_presence_validated(fake_redis, adult1.id, PresenceStatus.AVAILABLE)
    await set_presence_validated(fake_redis, adult2.id, PresenceStatus.ONLINE)
    await set_presence_validated(fake_redis, adult2.id, PresenceStatus.AVAILABLE)

    # Text caller must NOT match with Video caller
    text_user = _make_user(db, is_adult_verified=True)
    await set_presence_validated(fake_redis, text_user.id, PresenceStatus.ONLINE)
    await set_presence_validated(fake_redis, text_user.id, PresenceStatus.AVAILABLE)

    ok_text, _, _ = await join_queue(
        fake_redis, db, text_user.id, "random", conversation_mode="text_chat"
    )
    ok_vid1, _, _ = await join_queue(
        fake_redis, db, adult1.id, "random", conversation_mode="video_call", confirm_adult=True
    )
    assert ok_text is True and ok_vid1 is True
    # Only text_user and adult1 are queued (different conversation_mode) -> 0 matches!
    assert await run_matching_cycle(fake_redis, db) == 0

    # adult2 joins video_call -> pairs adult1 + adult2 (NOT text_user)
    ok_vid2, _, _ = await join_queue(
        fake_redis, db, adult2.id, "random", conversation_mode="video_call"
    )
    assert ok_vid2 is True
    assert await run_matching_cycle(fake_redis, db) == 1

    st1 = await get_match_status(fake_redis, db, adult1.id)
    assert st1["status"] == "MATCH_FOUND"
    assert st1["conversation_mode"] == "video_call"
    assert st1["peer"]["id"] == adult2.id

    match_id = st1["match_id"]
    await accept_match(fake_redis, db, adult1.id, match_id)
    ok_comp, _, comp_info = await accept_match(fake_redis, db, adult2.id, match_id)
    assert ok_comp is True
    assert comp_info["status"] == "COMPLETED"
    assert comp_info["conversation_mode"] == "video_call"
    assert "conversation_id" in comp_info


# ── 3. Signaling WebSocket Relay & Security Tests ─────────────────────────────


def test_signaling_websocket_mutual_consent_and_relay(
    client: TestClient, db: Session, enable_video_flag
):
    u1 = _make_user(db, is_adult_verified=True)
    u2 = _make_user(db, is_adult_verified=True)
    outsider = _make_user(db, is_adult_verified=True)

    conv = Conversation(
        id=str(uuid.uuid4()),
        participant_a=u1.id,
        participant_b=u2.id,
        topic="WebRTC Verification",
        matching_mode="random",
        status="active",
    )
    db.add(conv)
    db.commit()

    # Exchange single-use WS tickets
    t1 = client.post(
        "/api/v1/ws/ticket",
        headers={"Authorization": f"Bearer {create_access_token(u1.id)}"},
    ).json()["ticket"]
    t2 = client.post(
        "/api/v1/ws/ticket",
        headers={"Authorization": f"Bearer {create_access_token(u2.id)}"},
    ).json()["ticket"]
    t_out = client.post(
        "/api/v1/ws/ticket",
        headers={"Authorization": f"Bearer {create_access_token(outsider.id)}"},
    ).json()["ticket"]

    # Non-participant cannot signal into someone else's conversation
    with client.websocket_connect(f"/api/v1/ws/signaling?ticket={t_out}") as ws_out:
        conn_evt = ws_out.receive_json()
        assert conn_evt["type"] == "signaling.connected"
        ws_out.send_json({"type": "signal.offer", "conversation_id": conv.id, "sdp": {"type": "offer"}})
        err_evt = ws_out.receive_json()
        assert err_evt["type"] == "error"
        assert err_evt["code"] == "UNAUTHORIZED"

    # Both legitimate peers connect, perform signal.ready handshake & relay SDP/ICE
    with client.websocket_connect(f"/api/v1/ws/signaling?ticket={t1}") as ws1, \
         client.websocket_connect(f"/api/v1/ws/signaling?ticket={t2}") as ws2:
        assert ws1.receive_json()["type"] == "signaling.connected"
        assert ws2.receive_json()["type"] == "signaling.connected"

        # First peer signals ready -> must wait before sending media offer
        ws1.send_json({"type": "signal.ready", "conversation_id": conv.id})
        r1 = ws1.receive_json()
        assert r1["type"] == "signal.ready"
        assert r1["waiting_for_peer"] is True

        # Second peer signals ready -> both unlocked with deterministic non-colliding roles
        ws2.send_json({"type": "signal.ready", "conversation_id": conv.id})
        r2 = ws2.receive_json()
        r1_unblocked = ws1.receive_json()
        assert r2["waiting_for_peer"] is False
        assert r1_unblocked["waiting_for_peer"] is False
        assert r1_unblocked["is_offerer"] != r2["is_offerer"]

        offer_ws, answer_ws = (ws1, ws2) if r1_unblocked["is_offerer"] else (ws2, ws1)

        # Offerer sends SDP offer -> relayed to answerer
        offer_ws.send_json({
            "type": "signal.offer",
            "conversation_id": conv.id,
            "sdp": {"type": "offer", "sdp": "v=0-fake-offer"},
        })
        relayed_offer = answer_ws.receive_json()
        assert relayed_offer["type"] == "signal.offer"
        assert relayed_offer["sdp"]["sdp"] == "v=0-fake-offer"

        # Answerer sends SDP answer -> relayed to offerer
        answer_ws.send_json({
            "type": "signal.answer",
            "conversation_id": conv.id,
            "sdp": {"type": "answer", "sdp": "v=0-fake-answer"},
        })
        relayed_answer = offer_ws.receive_json()
        assert relayed_answer["type"] == "signal.answer"
        assert relayed_answer["sdp"]["sdp"] == "v=0-fake-answer"

        # ICE candidate relay
        offer_ws.send_json({
            "type": "signal.ice_candidate",
            "conversation_id": conv.id,
            "candidate": {"candidate": "candidate:1 1 UDP 2122260223 192.0.2.1 54400 typ host"},
        })
        relayed_ice = answer_ws.receive_json()
        assert relayed_ice["type"] == "signal.ice_candidate"
        assert "candidate:1" in relayed_ice["candidate"]["candidate"]

        # End call relays signal.call_ended to peer
        offer_ws.send_json({"type": "signal.call_ended", "conversation_id": conv.id})
        ended_peer = answer_ws.receive_json()
        ended_self = offer_ws.receive_json()
        assert ended_peer["type"] == "signal.call_ended"
        assert ended_self["type"] == "signal.call_ended"


def test_signaling_blocks_blocked_users(client: TestClient, db: Session, enable_video_flag):
    u1 = _make_user(db, is_adult_verified=True)
    u2 = _make_user(db, is_adult_verified=True)
    conv = Conversation(
        id=str(uuid.uuid4()),
        participant_a=u1.id,
        participant_b=u2.id,
        topic="Blocked Test",
        matching_mode="random",
        status="active",
    )
    db.add(conv)
    db.add(Block(blocker_id=u1.id, blocked_id=u2.id))
    db.commit()

    t2 = client.post(
        "/api/v1/ws/ticket",
        headers={"Authorization": f"Bearer {create_access_token(u2.id)}"},
    ).json()["ticket"]

    with client.websocket_connect(f"/api/v1/ws/signaling?ticket={t2}") as ws2:
        assert ws2.receive_json()["type"] == "signaling.connected"
        ws2.send_json({"type": "signal.ready", "conversation_id": conv.id})
        err = ws2.receive_json()
        assert err["type"] == "error"
        assert err["code"] == "UNAUTHORIZED"
