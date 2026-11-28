# AUTH_SECURITY_FIX_REPORT.md — Studable Authentication & Session Security Fix

**Date:** 2026-11-28  
**Branch:** `main`  
**Engineer:** Antigravity AI Agent  

---

## 1. Root Cause

### Critical: Unauthenticated access to private pages displaying "Aarav Mehta"

**Primary cause:** `src/App.tsx` initialized all application state with mock data from `prototypeMocks.ts`, including a hardcoded default user identity (`PROTOTYPE_CURRENT_USER`). This caused:

1. **Unauthenticated dashboard access:** Visiting `/dashboard` without a session showed the full dashboard pre-populated with mock user "Aarav Mehta" and three fake connections/notifications.
2. **No protected route guard:** Private routes (`/dashboard`, `/profile`, `/settings`, etc.) were rendered for anyone who typed the URL directly, with no authentication check before rendering.
3. **Session restore was non-blocking:** `refreshApi()` was called after the UI was already rendered with mock data, so there was a window where unauthenticated users saw fake private content.
4. **Mock data as production state:** Connections (`PROTOTYPE_CONNECTIONS`), notifications (`PROTOTYPE_NOTIFICATIONS`), messages (`PROTOTYPE_MESSAGES_BY_PEER`), and reports (`PROTOTYPE_REPORTS`) were loaded as initial state for all users.

### Secondary issues found

| Issue | Location |
|-------|---------|
| `ChatPage` used hardcoded `msg.senderId === 'usr_self'` to identify own messages | `src/pages/ChatPage.tsx:181` |
| `DashboardRightPanel` showed "Elena Vance accepted your connection request" always | `src/pages/DashboardPage.tsx:270` |
| `AdminGuard` had `onSimulateAdminAccess` callback that could grant admin role | `src/router/AdminGuard.tsx:52-55` |
| Empty `suggestedPeers` / `recentConnections` arrays showed nothing (render error risk) | `src/pages/DashboardPage.tsx` |

---

## 2. Changes Made

### `src/App.tsx` — Complete rewrite ⚡

**Before:**
```tsx
const [currentUser, setCurrentUser] = useState<UserProfile>(PROTOTYPE_CURRENT_USER); // Aarav Mehta
const [connections, setConnections] = useState(PROTOTYPE_CONNECTIONS); // 3 fake connections
const [notifications, setNotifications] = useState(PROTOTYPE_NOTIFICATIONS); // 5 fake notifications
// ...all protected routes rendered immediately without auth check
```

**After:**
```tsx
type AuthStatus = 'pending' | 'authenticated' | 'unauthenticated';
const [authStatus, setAuthStatus] = useState<AuthStatus>('pending');   // blocks all rendering
const [currentUser, setCurrentUser] = useState<UserProfile | null>(null); // null until verified
// ...
// On mount: attempt refresh → getMeApi → hydrateUser or setAuthStatus('unauthenticated')
// Protected routes: redirect to /login if authStatus !== 'authenticated'
// Loading splash shown while authStatus === 'pending'
```

**Key security improvements:**
- `authStatus = 'pending'` shows a loading splash — no private content is visible until session is confirmed
- `currentUser` starts as `null` — never pre-populated with mock data
- All private routes check `authStatus !== 'authenticated'` and redirect to `/login`
- Logout clears all state and redirects to `/` with `replace: true`
- Real-time services (WebSockets) are only connected after successful authentication
- `/login` and `/register` redirect already-authenticated users to `/dashboard`

### `src/pages/ChatPage.tsx` — Fixed self-message detection

```tsx
// Before:
const isSelf = msg.senderId === 'usr_self'; // hardcoded fake ID

// After:
const isSelf = msg.senderId === currentUserId; // real authenticated user ID from prop
```

### `src/pages/DashboardPage.tsx` — Removed hardcoded "Elena Vance", added empty states

- Removed the hardcoded "Elena Vance accepted your connection request" text
- Added empty state for `recentConnections.length === 0`
- Added empty state for `suggestedPeers.length === 0`
- Recent Activity now shows: "No recent activity yet. Start connecting to see updates here."

### `src/router/AdminGuard.tsx` — Removed mock admin bypass

- Removed `onSimulateAdminAccess` prop and "Simulate Admin Session" button
- Removed the ability to bypass admin auth client-side via callback
- Clarified in comment that server-side JWT claim verification is the real guard

---

## 3. Authentication Flow (After Fix)

```
Browser opens /dashboard (unauthenticated)
    │
    ▼
App mounts → authStatus = 'pending'
    │
    ▼
AuthLoadingScreen renders (spinner)
    │
    ├─ refreshApi() → 401 (no cookie) ─→ authStatus = 'unauthenticated'
    │                                         │
    │                                         ▼
    │                                  navigate('/login', {replace: true})
    │
    └─ refreshApi() → 200 (cookie valid) → getMeApi() → hydrateUser(profile)
                                               │
                                               ▼
                                       authStatus = 'authenticated'
                                       currentUser = real user profile
                                       WebSockets connected
                                       Dashboard renders
```

---

## 4. Remaining Mock Data

The following items in `prototypeMocks.ts` are **still used** but are safe:

| Export | Used By | Why It's OK |
|--------|---------|-------------|
| `POPULAR_TOPICS` | `DashboardPage.tsx` | Static UI content, not user-specific data |
| `HERO_ILLUSTRATION_URL` | `LandingPage.tsx` | Static asset path |

The following exports are now **unused in production paths** and remain in the file for reference only:

- `PROTOTYPE_CURRENT_USER` — no longer used
- `PROTOTYPE_ADMIN_USER` — no longer used (removed from AdminGuard)
- `PROTOTYPE_SETTINGS` — no longer used
- `PROTOTYPE_CONNECTIONS` — no longer used
- `PROTOTYPE_MESSAGES_BY_PEER` — no longer used
- `PROTOTYPE_NOTIFICATIONS` — no longer used
- `PROTOTYPE_REPORTS` — no longer used
- `PROTOTYPE_PEERS` — no longer used

---

## 5. Backend Authorization Audit

| Layer | Status | Notes |
|-------|--------|-------|
| `get_current_user` dependency | ✅ Secure | Raises 401 if no token, 403 if suspended |
| `require_admin` dependency | ✅ Secure | Raises 403 if `role != 'admin'` |
| All private REST routes | ✅ Secure | Use `Depends(get_current_user)` |
| Admin REST routes | ✅ Secure | Use `Depends(require_admin)` |
| WebSocket auth (presence, matching, messaging) | ✅ Secure | Validates ticket or Bearer token; closes with code 1008 on failure |
| WebSocket origin check | ✅ Secure | Validates origin against `CORS_ORIGINS` in production |
| Resource ownership | ✅ Secure | Conversations, messages, blocks, reports all scoped to `current_user.id` |
| `get_current_user_optional` | ✅ Intentional | Only used for public endpoints that behave differently when authenticated |

---

## 6. Test Results

```
Backend: 196 passed, 0 failed
Frontend build: ✓ 1683 modules, clean (Vite 8.3.8)
TypeScript: 0 errors (confirmed by build success)
```

---

## 7. Manual Verification Procedure

To verify these fixes on the production deployment:

### Test 1: Unauthenticated dashboard access
1. Open `https://studable-eight.vercel.app/dashboard` in a fresh private/incognito window
2. **Expected:** Loading spinner shown briefly, then redirect to `/login`
3. **Previously:** "Welcome back, Aarav Mehta" dashboard rendered immediately

### Test 2: Page refresh after login
1. Log in → verify dashboard shows your real display name
2. Refresh the page
3. **Expected:** Loading spinner → session restored → dashboard re-renders with your profile
4. **Previously:** "Aarav Mehta" shown briefly before getting replaced

### Test 3: Logout security
1. Log in → go to Settings → click Logout
2. Press browser back or navigate to `/dashboard`
3. **Expected:** Redirect to `/login`

### Test 4: Cross-account isolation
1. User A logs in → verify their display name in dashboard
2. User B logs in (different browser session)
3. Verify User B sees their own profile, NOT User A's data

### Test 5: Expired session
1. Log in → wait for access token to expire (15 minutes)
2. Continue using the app → `refreshApi()` auto-rotates the token
3. After refresh token expires (30 days), next `refreshApi()` → redirect to `/login`

---

## 8. Unresolved / Future Work

| Item | Priority | Notes |
|------|----------|-------|
| Connections page — real API integration | Medium | Currently shows empty state; needs backend `/api/v1/connections` endpoint |
| Notifications — real API integration | Medium | Currently shows empty state; needs backend notification system |
| Suggested peers in DashboardRightPanel | Low | Currently empty; could be populated from matching history |
| `prototypeMocks.ts` cleanup | Low | Unused exports can be deleted after full API integration |
| Connections state management | Low | `setConnections`, `handleRequestConnection` removed; connection actions need real API calls |
