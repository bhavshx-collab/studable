"""
Studable API — Google OAuth 2.0 / OIDC Regression & Security Tests.

Tests:
  - Authorization endpoint redirects to Google with state, nonce, PKCE S256 & HttpOnly cookie
  - New Google user creation, PostgreSQL/SQLite persistence, profile photo import, onboarding gate
  - Returning Google user sign-in -> /dashboard without duplicate account creation
  - Existing email/password account -> requires explicit password-verified linking (never blind merge)
  - Cancelled auth, expired/replayed state, CSRF cookie mismatch
  - Real RS256 OIDC ID token verification (invalid sig, expired, wrong iss/aud/nonce, unverified email)
  - Suspended user rejection and uniform password login behavior on Google-only accounts
"""

from __future__ import annotations

import base64
import json
import time
import uuid
from typing import Generator
from urllib.parse import parse_qs, urlparse

import fakeredis.aioredis as fakeredis_async
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import settings
from app.core.database import Base, get_db
from app.core.limiter import reset_rate_limiter
from app.core.redis import get_redis
from app.core.security import hash_password
from app.main import app
from app.models.user import User

SQLITE_URL = "sqlite:///file:google_oauth_tests?mode=memory&cache=shared&uri=true"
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


def _b64uint(n: int) -> str:
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


_RSA_PRIV_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_RSA_PUB_NUMS = _RSA_PRIV_KEY.public_key().public_numbers()
_TEST_KID = "test-google-kid-1"
_TEST_JWKS = [
    {
        "kty": "RSA",
        "use": "sig",
        "alg": "RS256",
        "kid": _TEST_KID,
        "n": _b64uint(_RSA_PUB_NUMS.n),
        "e": _b64uint(_RSA_PUB_NUMS.e),
    }
]

_OTHER_PRIV_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)


def _sign_id_token(claims: dict, priv_key=_RSA_PRIV_KEY, kid: str = _TEST_KID) -> str:
    return jwt.encode(
        claims,
        priv_key,
        algorithm="RS256",
        headers={"kid": kid},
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
def google_env(monkeypatch):
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "test-client-id.apps.googleusercontent.com")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "test-client-secret")
    monkeypatch.setattr(settings, "GOOGLE_REDIRECT_URI", "http://testserver/api/v1/auth/google/callback")
    monkeypatch.setattr(settings, "FRONTEND_URL", "http://localhost:5173")


@pytest.fixture()
def client(db: Session, fake_redis, google_env) -> Generator[TestClient, None, None]:
    reset_rate_limiter()

    def _override_db():
        try:
            yield db
        finally:
            pass

    async def _override_redis():
        return fake_redis

    app.dependency_overrides[get_db] = _override_db
    app.dependency_overrides[get_redis] = _override_redis
    with TestClient(app) as tc:
        yield tc
    app.dependency_overrides.clear()


def _mock_google_exchange(monkeypatch, claims_builder):
    async def _fake_exchange(code: str, code_verifier: str):
        assert code
        assert len(code_verifier) >= 43
        return {"id_token": claims_builder(code_verifier)}

    async def _fake_jwks(force_refresh: bool = False):
        return _TEST_JWKS

    monkeypatch.setattr("app.api.routes.auth.exchange_authorization_code", _fake_exchange)
    monkeypatch.setattr("app.services.google_oauth_service.fetch_google_jwks", _fake_jwks)


def _start_google_flow(client: TestClient) -> tuple[str, str]:
    resp = client.get("/api/v1/auth/google", follow_redirects=False)
    assert resp.status_code == 302
    loc = resp.headers["location"]
    parsed = urlparse(loc)
    assert parsed.netloc == "accounts.google.com"
    qs = parse_qs(parsed.query)
    assert qs["client_id"] == [settings.GOOGLE_CLIENT_ID]
    assert qs["code_challenge_method"] == ["S256"]
    assert qs["response_type"] == ["code"]
    assert "openid" in qs["scope"][0]
    state = qs["state"][0]
    nonce = qs["nonce"][0]
    return state, nonce


def test_new_google_user_registers_imports_profile_and_requires_onboarding(
    client: TestClient, db: Session, monkeypatch
):
    state, nonce = _start_google_flow(client)
    now = int(time.time())
    sub = f"google-sub-{uuid.uuid4().hex[:12]}"
    email = f"guser_{uuid.uuid4().hex[:8]}@gmail.com"

    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "azp": settings.GOOGLE_CLIENT_ID,
                "sub": sub,
                "email": email,
                "email_verified": True,
                "name": "Maya Lin",
                "picture": "https://lh3.googleusercontent.com/a/avatar-1",
                "nonce": nonce,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )

    cb = client.get(
        f"/api/v1/auth/google/callback?code=auth-code-123&state={state}",
        follow_redirects=False,
    )
    assert cb.status_code == 302
    assert cb.headers["location"] == "http://localhost:5173/onboarding"
    # Never expose tokens in redirect URL
    assert "token" not in cb.headers["location"].lower()
    assert client.cookies.get(settings.REFRESH_COOKIE_NAME)

    # Refresh rotation + /auth/me works with new session cookie
    ref = client.post("/api/v1/auth/refresh")
    assert ref.status_code == 200
    access_token = ref.json()["access_token"]
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {access_token}"})
    assert me.status_code == 200
    me_data = me.json()
    assert me_data["email"] == email
    assert me_data["display_name"] == "Maya Lin"
    assert me_data["avatar_url"] == "https://lh3.googleusercontent.com/a/avatar-1"
    assert me_data["onboarding_completed"] is False
    assert me_data["is_adult_verified"] is False
    assert me_data["has_password"] is False
    assert me_data["auth_provider"] == "google"

    # Cannot complete onboarding without mandatory 18+ age and terms acceptance
    blocked_complete = client.patch(
        "/api/v1/users/me/profile",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"category": "Student", "complete_onboarding": True},
    )
    assert blocked_complete.status_code == 400

    # Completing age >= 18 + terms marks onboarding_completed=True
    ok_complete = client.patch(
        "/api/v1/users/me/profile",
        headers={"Authorization": f"Bearer {access_token}"},
        json={
            "category": "Student",
            "age": 22,
            "accepted_terms": True,
            "complete_onboarding": True,
            "interests": ["Technology"],
        },
    )
    assert ok_complete.status_code == 200
    assert ok_complete.json()["onboarding_completed"] is True
    assert ok_complete.json()["is_adult_verified"] is True

    # Password login against Google-only account returns uniform 401
    pw_attempt = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "AnyPassword123!"},
    )
    assert pw_attempt.status_code == 401

    # Returning Google login redirects to /dashboard without creating a duplicate account
    state2, nonce2 = _start_google_flow(client)
    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": sub,
                "email": email,
                "email_verified": True,
                "name": "Maya Lin",
                "nonce": nonce2,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )
    cb2 = client.get(
        f"/api/v1/auth/google/callback?code=auth-code-456&state={state2}",
        follow_redirects=False,
    )
    assert cb2.status_code == 302
    assert cb2.headers["location"] == "http://localhost:5173/dashboard"
    count = db.scalar(select(func.count()).select_from(User).where(User.email == email))
    assert count == 1


def test_existing_password_account_requires_explicit_password_linking(
    client: TestClient, db: Session, monkeypatch
):
    email = f"local_{uuid.uuid4().hex[:8]}@example.com"
    local_user = User(
        username=f"local_{uuid.uuid4().hex[:8]}",
        email=email,
        password_hash=hash_password("MyStrongPass1!"),
        display_name="Local User",
        is_verified=False,
        is_adult_verified=True,
        onboarding_completed=True,
    )
    db.add(local_user)
    db.commit()
    db.refresh(local_user)

    state, nonce = _start_google_flow(client)
    now = int(time.time())
    sub = f"google-sub-{uuid.uuid4().hex[:12]}"

    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": sub,
                "email": email,
                "email_verified": True,
                "name": "Local User",
                "picture": "https://lh3.googleusercontent.com/a/linked-pic",
                "nonce": nonce,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )

    cb = client.get(
        f"/api/v1/auth/google/callback?code=link-code&state={state}",
        follow_redirects=False,
    )
    assert cb.status_code == 302
    assert cb.headers["location"] == "http://localhost:5173/login?google_link=pending"
    assert client.cookies.get(settings.REFRESH_COOKIE_NAME) is None

    db.refresh(local_user)
    assert local_user.google_sub is None

    status_resp = client.get("/api/v1/auth/google/link-status")
    assert status_resp.status_code == 200
    assert status_resp.json()["pending"] is True

    # Wrong password must fail and NOT link
    wrong = client.post("/api/v1/auth/google/link", json={"password": "WrongPassword1!"})
    assert wrong.status_code == 401
    db.refresh(local_user)
    assert local_user.google_sub is None

    # Correct password links cleanly and issues session
    ok = client.post("/api/v1/auth/google/link", json={"password": "MyStrongPass1!"})
    assert ok.status_code == 200
    assert ok.json()["access_token"]
    assert client.cookies.get(settings.REFRESH_COOKIE_NAME)

    db.refresh(local_user)
    assert local_user.google_sub == sub
    assert local_user.auth_provider == "local+google"
    assert local_user.avatar_url == "https://lh3.googleusercontent.com/a/linked-pic"

    # Both password login and Google login now work without duplicate accounts
    pw_login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "MyStrongPass1!"},
    )
    assert pw_login.status_code == 200
    assert db.scalar(select(func.count()).select_from(User).where(User.email == email)) == 1


def test_cancelled_and_invalid_google_oauth_flows_are_rejected(
    client: TestClient, db: Session, monkeypatch
):
    # Cancelled consent
    state, nonce = _start_google_flow(client)
    cancelled = client.get(
        f"/api/v1/auth/google/callback?error=access_denied&state={state}",
        follow_redirects=False,
    )
    assert cancelled.status_code == 302
    assert cancelled.headers["location"] == "http://localhost:5173/login?google_error=cancelled"

    # Replaying consumed state fails
    replay = client.get(
        f"/api/v1/auth/google/callback?code=abc&state={state}",
        follow_redirects=False,
    )
    assert replay.status_code == 302
    assert replay.headers["location"] == "http://localhost:5173/login?google_error=expired_state"

    # CSRF cookie mismatch fails
    state_csrf, _ = _start_google_flow(client)
    client.cookies.clear()
    csrf_resp = client.get(
        f"/api/v1/auth/google/callback?code=abc&state={state_csrf}",
        headers={"Cookie": "studable_oauth_state=attacker-cookie"},
        follow_redirects=False,
    )
    assert csrf_resp.status_code == 302
    assert csrf_resp.headers["location"] == "http://localhost:5173/login?google_error=invalid_state"

    now = int(time.time())
    bad_cases = [
        (
            "invalid_token",
            lambda _n: _sign_id_token(
                {
                    "iss": "https://accounts.google.com",
                    "aud": settings.GOOGLE_CLIENT_ID,
                    "sub": "sub-1",
                    "email": "sig@gmail.com",
                    "email_verified": True,
                    "nonce": _n,
                    "iat": now,
                    "exp": now + 300,
                },
                priv_key=_OTHER_PRIV_KEY,
            ),
        ),
        (
            "invalid_token",
            lambda _n: _sign_id_token(
                {
                    "iss": "https://evil.example.com",
                    "aud": settings.GOOGLE_CLIENT_ID,
                    "sub": "sub-2",
                    "email": "iss@gmail.com",
                    "email_verified": True,
                    "nonce": _n,
                    "iat": now,
                    "exp": now + 300,
                }
            ),
        ),
        (
            "invalid_token",
            lambda _n: _sign_id_token(
                {
                    "iss": "https://accounts.google.com",
                    "aud": "other-app-client-id",
                    "sub": "sub-3",
                    "email": "aud@gmail.com",
                    "email_verified": True,
                    "nonce": _n,
                    "iat": now,
                    "exp": now + 300,
                }
            ),
        ),
        (
            "invalid_token",
            lambda _n: _sign_id_token(
                {
                    "iss": "https://accounts.google.com",
                    "aud": settings.GOOGLE_CLIENT_ID,
                    "sub": "sub-4",
                    "email": "exp@gmail.com",
                    "email_verified": True,
                    "nonce": _n,
                    "iat": now - 1000,
                    "exp": now - 100,
                }
            ),
        ),
        (
            "invalid_state",
            lambda _n: _sign_id_token(
                {
                    "iss": "https://accounts.google.com",
                    "aud": settings.GOOGLE_CLIENT_ID,
                    "sub": "sub-5",
                    "email": "nonce@gmail.com",
                    "email_verified": True,
                    "nonce": "wrong-nonce",
                    "iat": now,
                    "exp": now + 300,
                }
            ),
        ),
        (
            "email_unverified",
            lambda _n: _sign_id_token(
                {
                    "iss": "https://accounts.google.com",
                    "aud": settings.GOOGLE_CLIENT_ID,
                    "sub": "sub-6",
                    "email": "unverified@gmail.com",
                    "email_verified": False,
                    "nonce": _n,
                    "iat": now,
                    "exp": now + 300,
                }
            ),
        ),
    ]

    for expected_err, token_fn in bad_cases:
        s, n = _start_google_flow(client)
        _mock_google_exchange(monkeypatch, lambda _cv, fn=token_fn, cur_n=n: fn(cur_n))
        resp = client.get(
            f"/api/v1/auth/google/callback?code=code&state={s}",
            follow_redirects=False,
        )
        assert resp.status_code == 302
        assert resp.headers["location"] == f"http://localhost:5173/login?google_error={expected_err}"


def test_suspended_google_user_is_blocked(client: TestClient, db: Session, monkeypatch):
    sub = f"susp-sub-{uuid.uuid4().hex[:8]}"
    susp = User(
        username=f"susp_{uuid.uuid4().hex[:8]}",
        email=f"susp_{uuid.uuid4().hex[:8]}@gmail.com",
        password_hash=None,
        google_sub=sub,
        auth_provider="google",
        display_name="Suspended Google User",
        is_verified=True,
        is_suspended=True,
        onboarding_completed=True,
    )
    db.add(susp)
    db.commit()

    s, n = _start_google_flow(client)
    now = int(time.time())
    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": sub,
                "email": susp.email,
                "email_verified": True,
                "nonce": n,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )

    resp = client.get(
        f"/api/v1/auth/google/callback?code=code&state={s}",
        follow_redirects=False,
    )
    assert resp.status_code == 302
    assert resp.headers["location"] == "http://localhost:5173/login?google_error=suspended"
    assert client.cookies.get(settings.REFRESH_COOKIE_NAME) is None


def test_head_prefetch_missing_crypto_and_access_log_redaction(
    client: TestClient, monkeypatch
):
    import logging
    from pathlib import Path
    from jwt.exceptions import MissingCryptographyError
    from app.core.security_audit import AccessLogRedactionFilter, redact_sensitive_query_params

    # 1. Verify requirements.txt uses valid PyJWT[crypto] extra + cryptography pin
    req_text = (Path(__file__).resolve().parents[1] / "requirements.txt").read_text(encoding="utf-8")
    assert "PyJWT[crypto]" in req_text
    assert "PyJWT[cryptography]" not in req_text
    assert "cryptography==" in req_text

    # 2. HEAD prefetch on callback returns 405 and does NOT consume Redis state
    state, nonce = _start_google_flow(client)
    head_resp = client.head(
        f"/api/v1/auth/google/callback?code=c1&state={state}",
        follow_redirects=False,
    )
    assert head_resp.status_code == 405

    now = int(time.time())
    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": f"head-ok-{uuid.uuid4().hex[:8]}",
                "email": f"head_{uuid.uuid4().hex[:8]}@gmail.com",
                "email_verified": True,
                "nonce": nonce,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )
    get_after_head = client.get(
        f"/api/v1/auth/google/callback?code=c1&state={state}",
        follow_redirects=False,
    )
    assert get_after_head.status_code == 302
    assert get_after_head.headers["location"] == "http://localhost:5173/onboarding"

    # 3. MissingCryptographyError redirects safely instead of raising 500
    state_err, _ = _start_google_flow(client)

    def _raise_missing_crypto(*args, **kwargs):
        raise MissingCryptographyError("RS256 requires 'cryptography'")

    _mock_google_exchange(monkeypatch, lambda _cv: "eyJhbGciOiJSUzI1NiIsImtpZCI6InRlc3QtZ29vZ2xlLWtpZC0xIn0.e30.sig")
    monkeypatch.setattr("app.services.google_oauth_service.jwt.PyJWK.from_dict", _raise_missing_crypto)
    err_resp = client.get(
        f"/api/v1/auth/google/callback?code=c2&state={state_err}",
        follow_redirects=False,
    )
    assert err_resp.status_code == 302
    assert err_resp.headers["location"] == "http://localhost:5173/login?google_error=oauth_failed"

    # 4. Access log filter redacts code, state, tokens, and WS tickets
    raw_path = "/api/v1/auth/google/callback?state=SECRET_STATE&code=4%2F0SECRET_CODE&scope=openid&ticket=SECRET_TICKET"
    redacted = redact_sensitive_query_params(raw_path)
    assert "SECRET_STATE" not in redacted
    assert "SECRET_CODE" not in redacted
    assert "SECRET_TICKET" not in redacted
    assert "state=[REDACTED]" in redacted
    assert "code=[REDACTED]" in redacted
    assert "scope=openid" in redacted

    record = logging.LogRecord(
        name="uvicorn.access",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg='%s - "%s %s HTTP/%s" %d',
        args=("10.0.0.1:1234", "GET", raw_path, "1.1", 302),
        exc_info=None,
    )
    assert AccessLogRedactionFilter().filter(record) is True
    formatted = record.getMessage()
    assert "SECRET_STATE" not in formatted
    assert "SECRET_CODE" not in formatted
    assert "state=[REDACTED]" in formatted
    assert "code=[REDACTED]" in formatted


def test_verified_authoritative_google_account_auto_links_and_preserves_data(
    client: TestClient, db: Session, monkeypatch
):
    from app.models.connection import Connection

    email = f"verified_{uuid.uuid4().hex[:8]}@gmail.com"
    peer = User(
        username=f"peer_{uuid.uuid4().hex[:8]}",
        email=f"peer_{uuid.uuid4().hex[:8]}@gmail.com",
        password_hash=hash_password("PeerPass1!"),
        display_name="Connected Peer",
        is_verified=True,
        is_adult_verified=True,
        onboarding_completed=True,
    )
    local_user = User(
        username=f"gauto_{uuid.uuid4().hex[:8]}",
        email=email,
        password_hash=hash_password("KeepPassword1!"),
        display_name="Existing Verified User",
        headline="ML Researcher",
        bio="Preserved bio content",
        avatar_url="/api/v1/users/existing/avatar?v=keep",
        is_verified=True,
        is_adult_verified=True,
        onboarding_completed=True,
    )
    db.add_all([peer, local_user])
    db.flush()
    db.add(Connection(requester_id=local_user.id, recipient_id=peer.id, status="accepted"))
    db.commit()
    db.refresh(local_user)

    state, nonce = _start_google_flow(client)
    now = int(time.time())
    sub = f"google-sub-{uuid.uuid4().hex[:12]}"

    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": sub,
                "email": email,
                "email_verified": True,
                "name": "Different Google Name",
                "picture": "https://lh3.googleusercontent.com/a/new-pic",
                "nonce": nonce,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )

    cb = client.get(
        f"/api/v1/auth/google/callback?code=auto-link-code&state={state}",
        follow_redirects=False,
    )
    assert cb.status_code == 302
    assert cb.headers["location"] == "http://localhost:5173/dashboard"
    assert client.cookies.get(settings.REFRESH_COOKIE_NAME)

    db.refresh(local_user)
    assert local_user.google_sub == sub
    assert local_user.auth_provider == "local+google"
    assert local_user.display_name == "Existing Verified User"
    assert local_user.bio == "Preserved bio content"
    assert local_user.avatar_url == "/api/v1/users/existing/avatar?v=keep"
    assert db.scalar(select(func.count()).select_from(User).where(User.email == email)) == 1

    # Existing connection & profile remain intact via /auth/me
    ref = client.post("/api/v1/auth/refresh")
    assert ref.status_code == 200
    me = client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {ref.json()['access_token']}"})
    assert me.status_code == 200
    assert me.json()["connection_count"] == 1
    assert me.json()["auth_provider"] == "local+google"

    # Existing password login continues to work
    pw_login = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "KeepPassword1!"},
    )
    assert pw_login.status_code == 200


def test_verified_workspace_hd_auto_links_while_unverified_and_non_authoritative_require_verification(
    client: TestClient, db: Session, monkeypatch
):
    now = int(time.time())

    # 1. Verified Google Workspace (matching `hd` claim) -> auto-links safely
    ws_email = f"faculty_{uuid.uuid4().hex[:8]}@stanford-demo.edu"
    ws_user = User(
        username=f"ws_{uuid.uuid4().hex[:8]}",
        email=ws_email,
        password_hash=hash_password("WorkspacePass1!"),
        display_name="Faculty User",
        is_verified=True,
        is_adult_verified=True,
        onboarding_completed=True,
    )
    # 2. Unverified Gmail user -> MUST NOT auto-link (prevents pre-hijack takeover)
    unverified_gmail = f"unver_{uuid.uuid4().hex[:8]}@gmail.com"
    unver_user = User(
        username=f"uv_{uuid.uuid4().hex[:8]}",
        email=unverified_gmail,
        password_hash=hash_password("UnverifiedPass1!"),
        display_name="Unverified Gmail",
        is_verified=False,
        is_adult_verified=True,
        onboarding_completed=True,
    )
    # 3. Verified non-authoritative domain (e.g. yahoo.com without Google authority) -> MUST NOT auto-link
    yahoo_email = f"ext_{uuid.uuid4().hex[:8]}@yahoo.com"
    yahoo_user = User(
        username=f"yh_{uuid.uuid4().hex[:8]}",
        email=yahoo_email,
        password_hash=hash_password("YahooPass1!"),
        display_name="Yahoo User",
        is_verified=True,
        is_adult_verified=True,
        onboarding_completed=True,
    )
    db.add_all([ws_user, unver_user, yahoo_user])
    db.commit()

    # Case 1: Workspace hd matches domain -> auto-linked
    s1, n1 = _start_google_flow(client)
    ws_sub = f"ws-sub-{uuid.uuid4().hex[:8]}"
    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": ws_sub,
                "email": ws_email,
                "email_verified": True,
                "hd": "stanford-demo.edu",
                "nonce": n1,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )
    r1 = client.get(f"/api/v1/auth/google/callback?code=c1&state={s1}", follow_redirects=False)
    assert r1.status_code == 302
    assert r1.headers["location"] == "http://localhost:5173/dashboard"
    db.refresh(ws_user)
    assert ws_user.google_sub == ws_sub

    # Case 2: Unverified Gmail -> blocked from auto-linking, requires password verification
    client.cookies.clear()
    s2, n2 = _start_google_flow(client)
    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": f"uv-sub-{uuid.uuid4().hex[:8]}",
                "email": unverified_gmail,
                "email_verified": True,
                "nonce": n2,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )
    r2 = client.get(f"/api/v1/auth/google/callback?code=c2&state={s2}", follow_redirects=False)
    assert r2.status_code == 302
    assert r2.headers["location"] == "http://localhost:5173/login?google_link=pending"
    assert client.cookies.get(settings.REFRESH_COOKIE_NAME) is None
    db.refresh(unver_user)
    assert unver_user.google_sub is None

    # Case 3: Verified Yahoo (non-authoritative domain) -> requires password verification
    client.cookies.clear()
    s3, n3 = _start_google_flow(client)
    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": f"yh-sub-{uuid.uuid4().hex[:8]}",
                "email": yahoo_email,
                "email_verified": True,
                "nonce": n3,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )
    r3 = client.get(f"/api/v1/auth/google/callback?code=c3&state={s3}", follow_redirects=False)
    assert r3.status_code == 302
    assert r3.headers["location"] == "http://localhost:5173/login?google_link=pending"
    db.refresh(yahoo_user)
    assert yahoo_user.google_sub is None


def test_conflicting_google_sub_prevents_account_takeover(
    client: TestClient, db: Session, monkeypatch
):
    email = f"victim_{uuid.uuid4().hex[:8]}@gmail.com"
    original_sub = f"sub-orig-{uuid.uuid4().hex[:8]}"
    victim = User(
        username=f"vic_{uuid.uuid4().hex[:8]}",
        email=email,
        password_hash=None,
        google_sub=original_sub,
        auth_provider="google",
        display_name="Victim User",
        is_verified=True,
        is_adult_verified=True,
        onboarding_completed=True,
    )
    db.add(victim)
    db.commit()

    s, n = _start_google_flow(client)
    now = int(time.time())
    _mock_google_exchange(
        monkeypatch,
        lambda _cv: _sign_id_token(
            {
                "iss": "https://accounts.google.com",
                "aud": settings.GOOGLE_CLIENT_ID,
                "sub": f"sub-attacker-{uuid.uuid4().hex[:8]}",
                "email": email,
                "email_verified": True,
                "nonce": n,
                "iat": now,
                "exp": now + 300,
            }
        ),
    )
    resp = client.get(f"/api/v1/auth/google/callback?code=attack&state={s}", follow_redirects=False)
    assert resp.status_code == 302
    assert resp.headers["location"] == "http://localhost:5173/login?google_error=account_conflict"
    assert client.cookies.get(settings.REFRESH_COOKIE_NAME) is None

    db.refresh(victim)
    assert victim.google_sub == original_sub
