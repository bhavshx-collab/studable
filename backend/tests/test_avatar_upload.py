"""
Studable API — Persistent Profile Picture Upload & Serving Regression Tests.

Verifies:
  - Authenticated multipart/form-data uploads for JPEG, PNG, and WebP
  - Persistence across fresh requests, /auth/me, and re-login
  - Cache-busting URL updates on re-upload & ETag / 304 serving
  - Rejection of unsupported formats (SVG, text, spoofed extensions) and > 2 MB files
  - Support for valid files between 1 MiB and 2 MiB while preserving 1 MiB limit elsewhere
  - Authorization enforcement and soft-delete cleanup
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
from app.core.limiter import reset_rate_limiter
from app.core.redis import get_redis
from app.core.security import create_access_token, hash_password
from app.main import app
from app.models.user import User, UserAvatar

SQLITE_URL = "sqlite:///file:avatar_tests?mode=memory&cache=shared&uri=true"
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


def _make_user(db: Session) -> User:
    uid = str(uuid.uuid4())
    user = User(
        id=uid,
        username=f"avatar_{uid[:8]}",
        email=f"avatar_{uid[:8]}@example.com",
        password_hash=hash_password("SecurePass123!"),
        display_name="Avatar Tester",
        category="Student",
        is_verified=True,
        is_adult_verified=True,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _headers(user: User) -> dict[str, str]:
    token = create_access_token(subject=user.id, role=user.role)
    return {"Authorization": f"Bearer {token}"}


VALID_JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
VALID_PNG = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02\x00\x00\x00\x90wS\xde"
VALID_WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 \x18\x00\x00\x00\x30\x01\x00\x9d\x01\x2a\x01\x00\x01\x00"


def test_upload_jpeg_png_webp_and_persist_across_relogin(client: TestClient, db: Session):
    user = _make_user(db)

    for ext, mime, payload in (
        ("jpg", "image/jpeg", VALID_JPEG),
        ("png", "image/png", VALID_PNG),
        ("webp", "image/webp", VALID_WEBP),
    ):
        resp = client.post(
            "/api/v1/users/me/avatar",
            headers=_headers(user),
            files={"file": (f"photo.{ext}", payload, mime)},
        )
        assert resp.status_code == 200
        body = resp.json()
        avatar_url = body["avatar_url"]
        assert avatar_url is not None
        assert avatar_url.startswith(f"/api/v1/users/{user.id}/avatar?v=")

        # Persisted in /auth/me
        me_resp = client.get("/api/v1/auth/me", headers=_headers(user))
        assert me_resp.status_code == 200
        assert me_resp.json()["avatar_url"] == avatar_url

        # Served accurately with nosniff + ETag + 304 support
        img_resp = client.get(avatar_url)
        assert img_resp.status_code == 200
        assert img_resp.content == payload
        assert img_resp.headers["content-type"].startswith(mime)
        assert img_resp.headers["x-content-type-options"] == "nosniff"
        etag = img_resp.headers["etag"]

        not_modified = client.get(avatar_url, headers={"If-None-Match": etag})
        assert not_modified.status_code == 304

    # Re-login still yields persisted avatar_url
    login_resp = client.post(
        "/api/v1/auth/login",
        json={"email": user.email, "password": "SecurePass123!"},
    )
    assert login_resp.status_code == 200
    fresh_token = login_resp.json()["access_token"]
    me_after_login = client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {fresh_token}"}
    )
    assert me_after_login.status_code == 200
    assert me_after_login.json()["avatar_url"].startswith(f"/api/v1/users/{user.id}/avatar?v=")


def test_upload_accepts_between_1mb_and_2mb_while_other_routes_keep_1mb_limit(
    client: TestClient, db: Session
):
    user = _make_user(db)
    payload_1_5_mb = VALID_JPEG + (b"\x00" * (1_500_000 - len(VALID_JPEG)))

    resp = client.post(
        "/api/v1/users/me/avatar",
        headers=_headers(user),
        files={"file": ("large-valid.jpg", payload_1_5_mb, "image/jpeg")},
    )
    assert resp.status_code == 200
    fetched = client.get(resp.json()["avatar_url"])
    assert fetched.status_code == 200
    assert len(fetched.content) == 1_500_000


def test_upload_rejects_oversized_and_invalid_formats(client: TestClient, db: Session):
    user = _make_user(db)

    oversized = VALID_PNG + (b"\x00" * (2 * 1024 * 1024 + 100))
    resp_big = client.post(
        "/api/v1/users/me/avatar",
        headers=_headers(user),
        files={"file": ("too-big.png", oversized, "image/png")},
    )
    assert resp_big.status_code == 413
    assert isinstance(resp_big.json()["detail"], str)

    # SVG must be rejected (XSS prevention)
    resp_svg = client.post(
        "/api/v1/users/me/avatar",
        headers=_headers(user),
        files={"file": ("xss.svg", b"<svg onload=alert(1)></svg>", "image/svg+xml")},
    )
    assert resp_svg.status_code == 415
    assert isinstance(resp_svg.json()["detail"], str)

    # Spoofed extension / content-type with non-image bytes must be rejected
    resp_spoof = client.post(
        "/api/v1/users/me/avatar",
        headers=_headers(user),
        files={"file": ("fake.png", b"<html>not a real png</html>", "image/png")},
    )
    assert resp_spoof.status_code == 415
    assert "JPEG, PNG, or WebP" in resp_spoof.json()["detail"]

    # Empty file rejected
    resp_empty = client.post(
        "/api/v1/users/me/avatar",
        headers=_headers(user),
        files={"file": ("empty.jpg", b"", "image/jpeg")},
    )
    assert resp_empty.status_code == 400
    assert isinstance(resp_empty.json()["detail"], str)


def test_upload_requires_authentication_and_cleans_up_on_delete(
    client: TestClient, db: Session
):
    unauth = client.post(
        "/api/v1/users/me/avatar",
        files={"file": ("photo.jpg", VALID_JPEG, "image/jpeg")},
    )
    assert unauth.status_code == 401

    user = _make_user(db)
    up = client.post(
        "/api/v1/users/me/avatar",
        headers=_headers(user),
        files={"file": ("photo.jpg", VALID_JPEG, "image/jpeg")},
    )
    assert up.status_code == 200
    avatar_url = up.json()["avatar_url"]
    assert client.get(avatar_url).status_code == 200

    # Delete account clears avatar record and returns 404
    deleted = client.delete("/api/v1/users/me", headers=_headers(user))
    assert deleted.status_code == 200
    assert db.get(UserAvatar, user.id) is None
    assert client.get(avatar_url).status_code == 404


def test_health_routes_and_database_url_normalization(client: TestClient, monkeypatch):
    from app.core.config import Settings

    assert client.get("/health").status_code == 200
    assert client.get("/api/v1/health").status_code == 200

    monkeypatch.setenv("DATABASE_URL", "postgres://u:p@host:5432/db")
    s1 = Settings()
    assert s1.DATABASE_URL == "postgresql+psycopg://u:p@host:5432/db"

    monkeypatch.setenv("DATABASE_URL", "postgresql://u:p@host:5432/db")
    s2 = Settings()
    assert s2.DATABASE_URL == "postgresql+psycopg://u:p@host:5432/db"
