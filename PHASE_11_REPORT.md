# PHASE 11 REPORT — Real-Time Video & Audio Calling (WebRTC)

**Project:** Studable  
**Date:** November 29, 2026  
**Status:** IMPLEMENTED & AUTOMATED-TESTED (Awaiting TURN Provisioning & Live Cross-Device QA)  
**Feature Flag State:** `VIDEO_CALLING_ENABLED=false` by default until TURN and cross-device verification are complete

---

## 1. Architecture & Implementation Details

Phase 11 extends Studable's real-time matching and messaging stack with WebRTC peer-to-peer audio and video calling while preserving all existing authentication, `/discover` directory, text messaging, connections, notifications, and dark theme UI (`#0B0D14`, `#171B29`, `#7667F7`).

### Signaling & Media Architecture

```mermaid
flowchart LR
    U1["User A Browser (React + useWebRTC)"] <-->|"1. POST /api/v1/matching/join (conversation_mode)"| API["FastAPI Backend (Railway)"]
    U2["User B Browser (React + useWebRTC)"] <-->|"1. POST /api/v1/matching/join (conversation_mode)"| API
    API <-->|"2. Queue + Mode Compatibility"| REDIS[("Railway Redis + Pub/Sub")]
    API <-->|"3. Persist Conversation + Age Flags"| PG[("Railway PostgreSQL")]
    U1 <-->|"4. WSS /api/v1/ws/signaling (SDP/ICE)"| API
    U2 <-->|"4. WSS /api/v1/ws/signaling (SDP/ICE)"| API
    U1 <-->|"5. Encrypted SRTP/DTLS Audio & Video (STUN/TURN)"| U2
```

### Core Capabilities Implemented

1. **Upgraded `/connect` Lobby (`src/pages/ConnectLobbyPage.tsx`):**
   - Added three conversation modes: **Text Chat** (`text_chat`), **Audio Call** (`audio_call`), and **Video Call** (`video_call`).
   - Preserved **Random Connect** and **Interest Connect** filters (`audience`, `language`, `interests`, `topic`).
   - Added **Pre-Call Media Preview** (`src/components/media/MediaPreview.tsx`) with camera feed, real-time microphone level meter (`AnalyserNode`), permission-denied guidance, and automatic device track + `AudioContext` release on unmount.
   - Added explicit **18+ safety & no-recording consent** checkbox when unverified, community safety notice, and optional **TURN relay IP-masking** toggle when a TURN server is provisioned.
   - Instant searching screen and **Next Person** auto-search trigger to seamlessly cycle peers after ending a call.

2. **Redis Matching Engine Mode & Safety Isolation (`backend/app/services/matching_service.py`, `backend/app/workers/matching_worker.py`):**
   - Extended `JoinQueueRequest` (`backend/app/api/routes/matching.py`) with `conversation_mode` and `confirm_adult`.
   - Matching worker strictly pairs users only with identical `conversation_mode` (`video_call` <-> `video_call`, `audio_call` <-> `audio_call`, `text_chat` <-> `text_chat`).
   - Enforces non-destructive age safety (`backend/app/models/user.py`, migration `0003_add_age_verification`): adult–minor pairing is blocked across all modes, and audio/video matching requires `is_adult_verified=True` and `is_minor=False`.

3. **Authenticated WebRTC Signaling WebSocket (`backend/app/api/websockets/signaling_ws.py`, `backend/app/api/websockets/ws_utils.py`):**
   - Authenticated via single-use WS ticket (`/api/v1/ws/ticket`) or bearer JWT, with production CORS `Origin` validation, active-user check, and per-user session caps.
   - Relays messages across multiple Uvicorn workers via Redis Pub/Sub (`publish_to_user`).
   - **Mutual Consent Handshake (`signal.ready`):** Tracks joined participants in Redis (`signaling:call:{cid}:joined`). Neither peer creates an SDP offer or transmits media until both participants accept the match AND announce `signal.ready` (`waiting_for_peer: false`), assigning deterministic non-colliding `is_offerer` roles (`user_id < peer_id`).
   - Validates active `Conversation` membership (`participant_a`/`participant_b`) and blocks bidirectional blocked users on every signal frame.
   - Enforces per-connection signaling flood protection (`120 messages / 10s`), handles clean `signal.call_ended` / `signal.call_declined`, and notifies the remaining peer with `reason: "peer_disconnected"` if a socket drops abruptly mid-call.

4. **ICE / Short-Lived TURN Credentials (`backend/app/api/routes/webrtc.py`):**
   - `GET /api/v1/webrtc/config` (no-store): exposes `video_calling_enabled`, `has_turn`, `turn_force_relay`, and `stun_urls`.
   - `POST /api/v1/webrtc/ice-servers` (rate-limited `20/minute`, requires auth + `VIDEO_CALLING_ENABLED` + adult verification): returns STUN URLs plus 24-hour HMAC-SHA1 TURN credentials (`expiry:user_id`) compatible with `coturn` / managed REST TURN APIs, supporting `"relay"` policy when `TURN_FORCE_RELAY=true` or `relay_only=true`.

5. **Video & Audio Conversation Interface (`src/pages/VideoCallPage.tsx`, `src/hooks/useWebRTC.ts`, `src/services/signalingService.ts`):**
   - Remote fullscreen video (or centered peer avatar for audio calls), local mirrored Picture-in-Picture camera preview, live call timer, mic mute/unmute, camera toggle, mobile camera flip (`SwitchCamera`), **Request Connection**, **Next Person**, **End Call**, **Report**, and **Block** modals.
   - Collapsible **Live Text Chat** drawer wired directly to Studable's real WebSocket + PostgreSQL conversation messages, typing indicators, retry, and unread counter.
   - Buffers incoming trickle ICE candidates until `remoteDescription` is set and releases all `MediaStreamTrack`s + closes `RTCPeerConnection` cleanly on leave/end/block.

---

## 2. Modified & Created Files

### Backend
- `backend/app/core/config.py` — Added `VIDEO_CALLING_ENABLED`, `STUN_URLS`, `TURN_SECRET`, `TURN_HOST`, `TURN_PORT`, `TURN_TLS_PORT`, `TURN_FORCE_RELAY`, `RATE_LIMIT_WEBRTC`.
- `backend/app/api/routes/webrtc.py` *(new)* — `/api/v1/webrtc/config` and `/api/v1/webrtc/ice-servers` endpoints.
- `backend/app/api/websockets/ws_utils.py` *(new)* — Shared WS ticket/JWT authentication, origin validation, and test-compatible DB session wrapper.
- `backend/app/api/websockets/signaling_ws.py` *(new)* — Authenticated Redis Pub/Sub WebRTC signaling relay (`/api/v1/ws/signaling`).
- `backend/app/models/user.py` — Added `is_adult_verified` and `is_minor` boolean fields.
- `backend/app/schemas/auth.py` & `backend/app/services/auth_service.py` — Mapped and populated `is_adult_verified` and `is_minor` on registration and `/auth/me`.
- `backend/alembic/versions/20261129_0003_add_age_verification.py` *(new)* — Non-destructive Alembic migration adding `is_adult_verified` and `is_minor` to `users` (defaults `false`).
- `backend/app/api/routes/matching.py`, `backend/app/services/matching_service.py`, `backend/app/workers/matching_worker.py` — Added `conversation_mode`, adult/minor restrictions, and queue compatibility filtering.
- `backend/app/main.py` — Registered `webrtc` REST router and `signaling_ws` WebSocket router.
- `backend/.env.production.example` — Added WebRTC/STUN/TURN variable references.
- `backend/tests/test_webrtc_signaling.py` *(new)* — Automated tests for ICE config, HMAC TURN credentials, adult/minor gates, mode isolation, and signaling WebSocket relay.

### Frontend & Docs
- `src/types/domain.ts` — Added `ConversationMode`, `UserProfile.isAdultVerified`, `UserProfile.isMinor`, `MatchProposal.conversationMode`.
- `src/services/authApi.ts` — Mapped `is_adult_verified` and `is_minor` from `/api/v1/auth/me`.
- `src/services/webrtcApi.ts` *(new)* — Typed API client for `/api/v1/webrtc/config` and `/api/v1/webrtc/ice-servers`.
- `src/services/signalingService.ts` *(new)* — Singleton WebSocket manager for `/api/v1/ws/signaling`.
- `src/services/matchingService.ts` — Serialized `conversation_mode` and `confirm_adult` in `joinMatchingQueue`.
- `src/hooks/useWebRTC.ts` *(new)* — Full `RTCPeerConnection` + ICE buffering + media control lifecycle hook.
- `src/components/media/MediaPreview.tsx` *(new)* — Pre-queue camera/mic check component.
- `src/pages/VideoCallPage.tsx` *(new)* — Full-screen audio/video call UI with live chat, connection, report, block, and Next Person controls.
- `src/pages/ConnectLobbyPage.tsx` — Added conversation mode tabs, pre-call preview, consent/privacy options, and Next Person auto-search support.
- `src/App.tsx` — Integrated `webrtcConfig` loading, `signalingService` lifecycle, and `<VideoCallPage>` overlay while keeping `<DiscoverPage>` and `/messages` intact.
- `tests/frontend_auth_messaging.test.mts` — Added unit tests for `webrtcApi` and `matchingService` call serialization.
- `COMMUNITY_GUIDELINES.md` — Added Section 5 (Audio & Video Calling Rules).

*(Note: Uncommitted Phase 10 Discover page separation files — `discover.py`, `DiscoverPage.tsx`, `discoverService.ts`, `test_discover.py` — were preserved untouched.)*

---

## 3. Required Environment Variables (Railway Backend)

| Variable | Default / Example | Required | Purpose |
|---|---|---|---|
| `VIDEO_CALLING_ENABLED` | `false` (`true` to enable) | Yes | Gates `/webrtc/ice-servers`, audio/video matching, signaling WS, and UI call tabs |
| `STUN_URLS` | `stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302` | Yes | Comma-separated STUN URLs for NAT public-IP discovery |
| `TURN_HOST` | `turn.yourdomain.com` or Metered host | Recommended | TURN relay hostname for symmetric NAT / cellular traversal |
| `TURN_PORT` | `3478` | Optional | Standard UDP/TCP TURN port |
| `TURN_TLS_PORT` | `5349` | Optional | TLS (`turns:`) port for restrictive corporate firewalls |
| `TURN_SECRET` | `<32+ char secret>` | Recommended | Shared HMAC-SHA1 static auth secret (`coturn` `--static-auth-secret`) |
| `TURN_FORCE_RELAY` | `false` | Optional | Set `true` to enforce `iceTransportPolicy="relay"` for strict IP privacy |
| `RATE_LIMIT_WEBRTC` | `20/minute` | Optional | `slowapi` rate limit on ICE credential endpoint |

---

## 4. STUN & TURN Configuration Instructions

STUN alone only traverses cone NATs; mobile networks and corporate firewalls with symmetric NATs require a TURN relay.

### Option A: Self-Hosted `coturn` (Recommended Full Control)
1. Provision a lightweight VPS (e.g., \$4–6/month Ubuntu droplet with public IPv4) and open TCP/UDP ports `3478`, `5349`, and UDP `49152-65535`.
2. Install `coturn` and configure `/etc/turnserver.conf`:
   ```ini
   listening-port=3478
   tls-listening-port=5349
   fingerprint
   use-auth-secret
   static-auth-secret=REPLACE_WITH_LONG_RANDOM_SECRET
   realm=turn.studable.app
   cert=/etc/letsencrypt/live/turn.studable.app/fullchain.pem
   pkey=/etc/letsencrypt/live/turn.studable.app/privkey.pem
   no-multicast-peers
   no-loopback-peers
   ```
3. Set `TURN_HOST=turn.studable.app`, `TURN_SECRET=<matching secret>`, `TURN_PORT=3478`, and `TURN_TLS_PORT=5349` in Railway.

### Option B: Managed TURN (e.g., Metered.ca / Cloudflare Calls)
- Note: Managed TURN APIs that issue per-app REST tokens rather than `coturn` HMAC-SHA1 `static-auth-secret` would either need `TURN_HOST`/`TURN_SECRET` compatible with coturn REST auth or a small adapter call inside `_make_turn_credentials`.

---

## 5. Deployment Instructions

1. **Vercel Frontend:** Deploy directly from `main` (no changes needed to `vercel.json`; all HTTP calls stay first-party via `/api/*` rewrite and `/api/v1/ws/signaling` connects directly over `wss://`).
2. **Railway Backend:**
   - Ensure `JWT_SECRET_KEY`, `DATABASE_URL`, `REDIS_URL`, and `ALLOWED_ORIGINS` are set.
   - `backend/Dockerfile` executes `alembic upgrade head && uvicorn app.main:app ... --workers 2 --ws websockets` automatically on boot, applying `0003_add_age_verification` safely without altering or resetting existing rows.
   - Initially keep `VIDEO_CALLING_ENABLED=false` while verifying deployment health (`/api/v1/webrtc/config`), then configure `TURN_HOST` + `TURN_SECRET` and flip `VIDEO_CALLING_ENABLED=true` once safety & TURN checks are ready.

---

## 6. Automated Test & Build Results

All automated checks were executed after the final code edits:

| Check | Scope & Environment | Observed Result |
|---|---|---|
| **Backend Pytest Suite** | `backend/tests/` (SQLite in-memory + `fakeredis.aioredis`), including `test_webrtc_signaling.py` | **216 passed, 0 failed** (86.76s) |
| **Alembic Migration Check** | `alembic heads` & offline SQL generation (`0002 -> 0003`) | Single linear head `0003_add_age_verification (head)` |
| **Frontend Unit Tests** | `node --test tests/frontend_auth_messaging.test.mts` | **9 passed, 0 failed** |
| **TypeScript Check** | `npm run lint` (`tsc --noEmit`) | **0 errors** |
| **Production Build** | `npm run build` (`vite build`, Vite 8.3.8) | **Built in 1.52s** (`dist/index.html`, JS `412.12 kB`, CSS `48.83 kB`) |

---

## 7. Infrastructure Cost Estimate & Remaining Limitations

### Estimated Monthly Infrastructure Costs (Early Stage)
- **Vercel Hobby:** \$0/mo
- **Railway (Backend + Postgres + Redis):** ~\$5–\$20/mo usage-based
- **Google Public STUN:** \$0/mo
- **TURN Server (when provisioned):** ~\$4–\$6/mo fixed VPS for `coturn` (unmetered/1 TB+ bandwidth) or usage-based managed TURN (free starter tiers typically ~500 MB–1 GB/mo, then ~\$0.002–\$0.40/GB relayed; video calls only relay media when P2P STUN fails unless `TURN_FORCE_RELAY=true`)

### Honest Limitations & Remaining Verification
1. **No Live Cross-Device / Cross-Network Testing Executed Here:** Real browser-to-browser camera/microphone WebRTC media transmission across separate NATs/mobile networks could not be executed from the local sandbox environment.
2. **TURN Server Not Provisioned Yet:** `TURN_HOST` and `TURN_SECRET` are currently unset, so production currently falls back to Google STUN only (`has_turn=false`). Cross-network calls behind symmetric NATs or strict firewalls may fail ICE negotiation until a real TURN server is configured.
3. **Production Feature Flag Off by Default:** `VIDEO_CALLING_ENABLED` defaults to `false`. Production readiness for live video calling **cannot** be claimed until TURN is provisioned, `VIDEO_CALLING_ENABLED=true` is enabled, and live tests confirm two separate real devices on independent networks can match, exchange video/audio/chat, skip ("Next Person"), reconnect, disconnect cleanly, report, and block.
