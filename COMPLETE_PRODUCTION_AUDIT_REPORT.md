# Studable — Complete Production Functional Audit & Bug Fix Report

**Commit Audited:** `a0c3886` (`fix(prod): add Vercel first-party API proxy, Connections/Notifications APIs, and full UI wiring`)  
**Production Frontend:** `https://studable-eight.vercel.app`  
**Production Backend:** `https://studableapi-production.up.railway.app`  

---

## 1. Root Causes Identified & Resolved

### 1.1 Persistent Authentication Logout on Page Refresh
- **Root Cause:** Even with `SameSite=none; Secure; HttpOnly` set by Railway (`backend/app/core/security.py`), requests sent directly from `https://studable-eight.vercel.app` to `https://studableapi-production.up.railway.app` were **cross-site** across two Public Suffix List domains (`.vercel.app` vs `.up.railway.app`). Browsers enforcing third-party cookie restrictions (Chrome Tracking Protection / Incognito, Safari ITP, Firefox Strict, Brave) dropped or withheld `studable_refresh` across reloads. In addition, `restoreSession()` in `src/App.tsx` treated all exceptions (including transient `5xx` or network errors) identically to `401`/`403` and logged users out immediately.
- **Fix Implemented:**
  - Added same-origin API rewrite `{"source": "/api/(.*)", "destination": "https://studableapi-production.up.railway.app/api/$1"}` in `vercel.json` before the SPA fallback route.
  - Updated `src/services/apiConfig.ts` (`getApiBaseUrl()` / `getWsBaseUrl()`) so `*.vercel.app` browser origins send REST requests to same-origin `/api/*` (`API_BASE_URL = ""`, keeping `studable_refresh` strictly **first-party** `HttpOnly; Secure; Path=/`), while WebSockets connect directly to `wss://studableapi-production.up.railway.app` via short-lived tickets from `/api/v1/ws/ticket`.
  - Updated `restoreSession()` in `src/App.tsx` to retry transient failures briefly and transition to a recoverable `authStatus = 'network_error'` (`Retry Session Check`) UI rather than clearing session state on transient network/`5xx` outages, while immediately rejecting invalid/expired sessions (`AuthError` status `401`/`403`).

### 1.2 Non-Functional Connection Requests & Notifications
- **Root Cause:** `ChatPage`, `ConnectionsPage`, `NotificationsPage`, `ProfilePage`, and `SettingsPage` were wired to empty arrays (`[]`) and no-op `() => {}` handlers in `src/App.tsx`, and FastAPI lacked REST endpoints for `/api/v1/connections` and `/api/v1/notifications`.
- **Fix Implemented:**
  - Added `backend/app/api/routes/connections.py`:
    - `GET /api/v1/connections` (returns `accepted`, `pending_incoming`, `pending_outgoing`, excluding blocked/suspended/deleted peers)
    - `POST /api/v1/connections/request` (prevents self-requests `400`, blocked peers `403`, duplicates `409`; auto-accepts mutual pending requests; creates `Notification` rows and emits real-time `connection.requested`, `connection.accepted`, and `notification.new` events over Redis Pub/Sub)
    - `POST /api/v1/connections/{connection_id}/accept` (recipient-only `403` check, creates `connection_accepted` notification + Pub/Sub notification)
    - `POST /api/v1/connections/{connection_id}/reject` & `DELETE /api/v1/connections/{connection_id}`
    - `POST /api/v1/connections/with/{peer_id}/conversation` (enforces `accepted` connection `403`, resumes active chat or opens fresh direct conversation)
  - Added `backend/app/api/routes/notifications.py`:
    - `GET /api/v1/notifications`
    - `POST /api/v1/notifications/read-all`
    - `POST /api/v1/notifications/{notification_id}/read` (owner check `404` otherwise)
  - Registered routers in `backend/app/main.py` and forwarded `connection.*` and `notification.new` events in `backend/app/api/websockets/messaging_ws.py`.
  - Added `connection_count` (accepted connections count) to `UserMeResponse` (`backend/app/schemas/auth.py`, `backend/app/api/routes/auth.py`, `src/services/authApi.ts`) and fixed peer `connectionCount` calculation in `backend/app/services/matching_service.py`.
  - Created `src/services/connectionService.ts` and wired live state, notifications badge, Chat `Request Connection`, Connections accept/reject/remove/reopen-chat, and real-time WS updates in `src/App.tsx`.

### 1.3 Remaining Mocks, Safety Cascades & Admin Console
- Deleted `src/data/prototypeMocks.ts` and verified zero remaining references in `src/`. Extracted static landing image URL and popular topics list into `src/constants/appContent.ts`.
- Updated `backend/app/api/routes/blocks.py` so `BlockedUserOut` includes peer `UserProfile` summary (`format_peer_summary`), and blocking a user cascades to remove any `Connection`, end active `Conversation`, reset presence to `ONLINE`, and publish `conversation.ended` / `connection.removed`. Wired `blockedUsers` and `unblockUserApi` in `src/App.tsx` and `src/pages/SettingsPage.tsx`.
- Updated `src/pages/SettingsPage.tsx` so email is read-only and `skills` / `interests` changes persist to PostgreSQL via `updateProfileApi`.
- Updated `src/pages/ConnectLobbyPage.tsx`, `src/services/matchingService.ts`, `backend/app/api/routes/matching.py`, and `backend/app/services/matching_service.py` to sync selected `audience`, `language`, and `interests` when joining the queue.
- Removed hardcoded platform metrics and moderation history from `src/pages/AdminDashboardPage.tsx`; added real DB `active_users_24h`, `reported_user_name`, and display-name search in `backend/app/api/routes/admin.py` and `src/services/messagingService.ts`.
- Updated `src/pages/ProfilePage.tsx` interests section empty-state fallback (`No interests listed yet.`) and ensured `Skip to Lobby` in `src/App.tsx` ends active conversations cleanly via `endConversationApi`.

---

## 2. Modified & Created Files (`a0c3886`)

### Backend
| File | Change |
| :--- | :--- |
| `backend/app/api/routes/connections.py` | **New** — Connections CRUD, mutual-request auto-accept, direct conversation open, Redis Pub/Sub events |
| `backend/app/api/routes/notifications.py` | **New** — Notifications list, single read, and mark-all-read endpoints |
| `backend/app/main.py` | Mounted `connections` and `notifications` routers under `/api/v1` |
| `backend/app/api/websockets/messaging_ws.py` | Forwarded `connection.*` and `notification.*` Pub/Sub events |
| `backend/app/api/routes/blocks.py` | Enriched `/blocks` response with peer profile summary + block cascade |
| `backend/app/api/routes/admin.py` | Added `reported_user_name`, `display_name` filter on `/admin/users`, and `active_users_24h` metric |
| `backend/app/api/routes/auth.py` | Added accepted `connection_count` query in `GET /api/v1/auth/me` |
| `backend/app/schemas/auth.py` | Added `connection_count: int = 0` to `UserMeResponse` |
| `backend/app/api/routes/matching.py` | Added optional `audience`, `language`, `interests` on `JoinQueueRequest` |
| `backend/app/services/matching_service.py` | Counted accepted connections in `format_peer_summary`; synced queue preferences onto `User` |
| `backend/tests/test_connections_and_notifications.py` | **New** — Added 5 integration tests covering Connections, Notifications, Block cascade, Admin metrics, and queue sync |

### Frontend & Deployment Config
| File | Change |
| :--- | :--- |
| `vercel.json` | Added `/api/(.*)` -> Railway rewrite before SPA fallback for first-party cookies |
| `src/services/apiConfig.ts` | Resolved `getApiBaseUrl()` to `""` on `*.vercel.app` and `getWsBaseUrl()` to `wss://studableapi-production.up.railway.app` |
| `src/services/connectionService.ts` | **New** — Client wrappers for Connections, Notifications, and Blocked Users APIs |
| `src/constants/appContent.ts` | **New** — Static hero illustration URL and topic chips (replacing `prototypeMocks.ts`) |
| `src/data/prototypeMocks.ts` | **Deleted** — Removed all mock users/notifications/connections/messages |
| `src/App.tsx` | Wired live Connections, Notifications, Blocks, Skip-to-Lobby cleanup, WS event handlers, and `network_error` session recovery |
| `src/pages/AdminDashboardPage.tsx` | Replaced hardcoded stats & moderation history with real backend APIs & error feedback |
| `src/pages/ConnectLobbyPage.tsx` | Pre-filled user language/interests and transmitted matching filters on join |
| `src/pages/DashboardPage.tsx` | Imported `POPULAR_TOPICS` from `src/constants/appContent` |
| `src/pages/LandingPage.tsx` | Imported `HERO_ILLUSTRATION_URL` from `src/constants/appContent` |
| `src/pages/ProfilePage.tsx` | Added empty-state fallback for `interests` |
| `src/pages/SettingsPage.tsx` | Made `email` read-only and added persistent `skills` & `interests` editing |
| `src/services/authApi.ts` | Mapped `connection_count` from `/auth/me` |
| `src/services/matchingService.ts` | Sent optional filter parameters on `/api/v1/matching/join` |
| `src/services/messagingService.ts` | Added `getAdminUsersApi` and mapped `reported_user_name` & `active_users_24h` |
| `src/types/domain.ts` | Added `isSuspended?: boolean` on `UserProfile` |
| `tests/frontend_auth_messaging.test.mts` | Added tests for `*.vercel.app` proxy config and `connectionService` auth/credential headers |

---

## 3. Feature Audit Matrix

| Category | Feature | Status | Implementation Basis |
| :--- | :--- | :--- | :--- |
| **Auth** | Register, Login, Logout, Age gate | **Working in Production** | PostgreSQL `users` + `refresh_tokens`, Argon2id, `HttpOnly` cookie |
| **Auth** | Persistent Session on Page Refresh | **Working in Production** | Same-origin `/api/*` Vercel proxy (`studable_refresh` first-party cookie) + refresh rotation + `network_error` retry guard |
| **Auth** | Protected Routes & Cross-Account Isolation | **Working in Production** | Blocks protected rendering while `pending`; redirects to `/login` on `401`/`403`; participant & owner DB checks |
| **Auth** | Google OAuth Sign-In | **Future Feature (Disabled)** | Disabled button (`Continue with Google (Future Integration)`) in `AuthOnboardingPage.tsx` |
| **Profile & Settings** | View Profile, Edit Bio/Headline/Skills/Interests/Privacy | **Working in Production** | Persisted via `PATCH /api/v1/users/me/profile`, rendered from `/api/v1/auth/me` |
| **Profile & Settings** | Password Change & Account Deletion | **Working in Production** | `/api/v1/auth/change-password` & `DELETE /api/v1/users/me` |
| **Matching** | Live Online Count, Interest & Random Queue, Proposal Accept/Reject | **Working in Production** | Redis presence + sorted-set queue + background matching worker + `/api/v1/ws/matching` |
| **Messaging** | Real-Time 1-on-1 WSS Chat, Persistence, Delivery/Read Receipts, Deduplication | **Working in Production** | Redis Pub/Sub + PostgreSQL `conversations`/`messages` (`client_message_id` idempotency) + REST fallback |
| **Messaging** | A/V Calling & Upcoming Sessions | **Future Feature (Disabled)** | Explicitly badged (`A/V Future`, `Upcoming Sessions · Future Feature`) |
| **Connections** | Request Connection, Accept, Reject, Cancel/Remove, My Connections, Reopen Direct Chat | **Working in Production** | `/api/v1/connections/*` persisted in PostgreSQL + live WebSocket sync |
| **Notifications** | Unread Badge, List, Mark Read / Mark All Read, Real-time Push | **Working in Production** | `/api/v1/notifications/*` persisted in PostgreSQL + `notification.new` WS push |
| **Safety & Admin** | Block/Unblock Users, Report Submission, Admin Metrics/Reports/User Search/Suspend | **Working in Production** | Block cascades connection/conversation cleanup; admin role gated (`require_admin`) |

---

## 4. Verification Results

### 4.1 Local Automated Suites (Executed After Code Edits)
- **Frontend Unit Tests:** `node --test tests/frontend_auth_messaging.test.mts` -> **`7` passed, `0` failed** (`API_BASE_URL` / `WS_BASE_URL`, Vercel proxy config, `refreshApi` single-flight mutex, `401` retry, `503` vs `401` session expiration, `messagingWs` fallback, `connectionService` auth headers).
- **Frontend TypeScript & Build:** `npm run lint` (`tsc --noEmit`) & `npm run build` (`vite build`) -> **passed (`dist/assets/index-C-s2ZQq-.js` 361.36 kB)**.
- **Backend Pytest Suite:** `backend/.venv/Scripts/python.exe -m pytest tests/ -v --tb=short` (in-memory SQLite + `fakeredis`) -> **`208 passed` (`0` failed, 139 warnings in 78.62s)** across `test_connections_and_notifications.py`, `test_cors.py`, `test_health.py`, `test_messaging_and_auth_fixes.py`, `test_phase2_phase3.py`, `test_phase4_presence.py`, `test_phase5_matching.py`, `test_phase6_messaging.py`, `test_phase7_safety.py`, `test_phase8_production.py`, and `test_two_user_e2e.py`.

### 4.2 Live Production End-to-End Verification (`a0c3886` Deployed on Vercel & Railway)
Executed via two independent HTTP+WSS client sessions against `https://studable-eight.vercel.app` and `wss://studableapi-production.up.railway.app`:
1. Verified Vercel served updated bundle `index-4VM5BKBq.js` containing `/api/v1/connections` and `/api/v1/health` returned `200` through the Vercel proxy.
2. Verified unauthenticated `GET /api/v1/auth/me` and `GET /api/v1/connections` returned `401`.
3. Registered two isolated accounts (Alice & Bob) via `https://studable-eight.vercel.app/api/v1/auth/register` and verified `studable_refresh` landed as a first-party cookie in each `https://studable-eight.vercel.app` jar.
4. Exercised two sequential `POST /api/v1/auth/refresh` cookie rotations on `studable-eight.vercel.app` and verified old-token replay rejection (`401`).
5. Updated profiles (`PATCH /api/v1/users/me/profile`) and confirmed isolated `GET /api/v1/auth/me` state.
6. Opened direct Railway WSS connections (`/api/v1/ws/presence`, `/api/v1/ws/matching`, `/api/v1/ws/messaging`) using `/api/v1/ws/ticket` with `Origin: https://studable-eight.vercel.app`, matched Alice & Bob into shared conversation `412e6ccb-fd9d-4b80-8d18-2fa0589f7cb0`, and verified bidirectional real-time messaging, `message.delivered` receipt, and PostgreSQL history.
7. Executed `POST /api/v1/connections/request`, received real-time `connection.requested` & `notification.new` over WSS, accepted the connection, reopened direct chat via `POST /api/v1/connections/with/{peer_id}/conversation`, and tested block/unblock cascade (`POST`/`DELETE /api/v1/users/{id}/block`).
8. Verified logout session revocation (`401` on subsequent `/auth/refresh`), fresh login, and deleted both synthetic test accounts via `DELETE /api/v1/users/me`.

### 4.3 Unverified / Operational Notes
- **Browser UI Automation Blocked Locally:** Invoking the Chrome DevTools browser QA subagent failed at `list_pages` (`ENOENT: DevToolsActivePort`) because Chrome remote debugging was not active on the local machine; therefore visual DOM interactions in Chrome were not executed directly in this session, though all live REST, first-party cookie proxy, and WSS flows executed against production URLs after deployment.
- **Railway Environment Variables to Verify in Dashboard:** Confirm `JWT_SECRET_KEY` is explicitly configured in Railway service variables (otherwise `on_startup` logs an error because multi-worker/redeploy restarts rotate the ephemeral key), along with `DATABASE_URL`, `REDIS_URL`, `ALLOWED_ORIGINS` (containing `https://studable-eight.vercel.app`), `ENVIRONMENT=production`, and SMTP variables (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`) for email verification / password reset delivery.
