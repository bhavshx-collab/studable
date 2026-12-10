# BeyondPeer

**Beyond connections. Beyond boundaries.**

A real-time networking platform where students and professionals meet, exchange ideas and discover opportunities.

## Overview

- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS (`src/`)
- **Backend:** FastAPI, SQLAlchemy 2.0, Alembic, PostgreSQL, Redis (`backend/`)
- **Real-Time:** Authenticated WebSockets for presence, matching, messaging, and WebRTC audio/video signaling
- **Authentication:** Email/password (Argon2id + short-lived JWT + HttpOnly rotating refresh cookies) and Google OAuth 2.0 / OIDC (PKCE S256, `state`, `nonce`)

## Local Development

```bash
# Frontend
npm install
npm run dev

# Backend (from backend/)
uvicorn app.main:app --reload --port 8000
```

## Verification

```bash
# Frontend TypeScript check & production build
npm run lint
npm run build
node --test tests/frontend_auth_messaging.test.mts

# Backend tests
pytest backend/tests -q
```
