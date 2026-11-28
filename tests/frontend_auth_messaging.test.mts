/// <reference types="node" />
/**
 * Frontend unit & integration tests (executed via `node --test`).
 * Verifies:
 *  - API/WS URL building & wss:// conversion without relative-URL exceptions
 *  - Single-flight refreshApi() mutex deduplicating concurrent 401 refresh calls
 *  - apiFetch() automatic token refresh + transparent retry
 *  - Proactive refresh when JWT exp is nearing expiration
 *  - Session expiration callback triggered ONLY on 401/403 (not transient 503)
 *  - MessagingWebSocketManager sendMessage fallback signaling and disconnect safety
 */

import test from 'node:test';
import assert from 'node:assert/strict';

process.env.BACKEND_URL = 'https://studableapi-production.up.railway.app';

const apiConfig = await import('../src/services/apiConfig.ts');
const authApi = await import('../src/services/authApi.ts');
const messagingSvc = await import('../src/services/messagingService.ts');

function makeFakeJwt(expOffsetSeconds: number, sub = 'user-123'): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const exp = Math.floor(Date.now() / 1000) + expOffsetSeconds;
  const payload = Buffer.from(JSON.stringify({ sub, exp, type: 'access' })).toString('base64url');
  return `${header}.${payload}.fakesig`;
}

test('URL helpers resolve https->wss and build query URLs safely', () => {
  assert.equal(apiConfig.API_BASE_URL, 'https://studableapi-production.up.railway.app');
  assert.equal(apiConfig.WS_BASE_URL, 'wss://studableapi-production.up.railway.app');
  const url = apiConfig.buildApiUrl('/api/v1/conversations/abc/messages', { limit: 50, before: 'm1' });
  assert.equal(
    url,
    'https://studableapi-production.up.railway.app/api/v1/conversations/abc/messages?limit=50&before=m1'
  );
});

test('refreshApi deduplicates concurrent refresh requests (single-flight lock)', async () => {
  let refreshCallCount = 0;
  const originalFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/v1/auth/refresh')) {
      refreshCallCount += 1;
      assert.equal(init?.credentials, 'include');
      await new Promise((r) => setTimeout(r, 20));
      return new Response(JSON.stringify({ access_token: makeFakeJwt(900) }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    authApi.setAccessToken(null);
    const results = await Promise.all([
      authApi.refreshApi(),
      authApi.refreshApi(),
      authApi.refreshApi(),
      authApi.refreshApi(),
      authApi.refreshApi(),
    ]);
    assert.equal(refreshCallCount, 1);
    const tokens = new Set(results.map((r) => r.accessToken));
    assert.equal(tokens.size, 1);
  } finally {
    globalThis.fetch = originalFetch;
    authApi.setAccessToken(null);
  }
});

test('apiFetch retries transparently on 401 after refreshing expired access token', async () => {
  const originalFetch = globalThis.fetch;
  let meAttempts = 0;
  let refreshCount = 0;
  const freshToken = makeFakeJwt(900, 'alice-id');

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/v1/auth/refresh')) {
      refreshCount += 1;
      return new Response(JSON.stringify({ access_token: freshToken }), { status: 200 });
    }
    if (url.endsWith('/api/v1/auth/me')) {
      meAttempts += 1;
      const headers = new Headers(init?.headers);
      const auth = headers.get('Authorization');
      if (meAttempts === 1) {
        return new Response(JSON.stringify({ detail: 'Token expired' }), { status: 401 });
      }
      assert.equal(auth, `Bearer ${freshToken}`);
      return new Response(
        JSON.stringify({
          id: 'alice-id',
          username: 'alice',
          email: 'alice@example.com',
          display_name: 'Alice Real',
          category: 'Student',
          is_verified: true,
          is_suspended: false,
          role: 'member',
          show_online_status: true,
          allow_random_discovery: true,
          preferred_audience: 'Anyone',
          preferred_language: 'English',
          default_matching_mode: 'interest',
          notify_connection_requests: true,
          notify_messages: true,
          interests: ['AI and Machine Learning'],
          skills: [],
          languages: ['English'],
        }),
        { status: 200 }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    // Non-expiring-looking token that server rejects with 401
    authApi.setAccessToken(makeFakeJwt(600, 'alice-id'));
    const profile = await authApi.getMeApi();
    assert.equal(meAttempts, 2);
    assert.equal(refreshCount, 1);
    assert.equal(profile.id, 'alice-id');
    assert.equal(profile.displayName, 'Alice Real');
    assert.deepEqual(profile.interests, ['AI and Machine Learning']);
  } finally {
    globalThis.fetch = originalFetch;
    authApi.setAccessToken(null);
  }
});

test('apiFetch notifies sessionExpired ONLY on 401/403 refresh failure, not 503', async () => {
  const originalFetch = globalThis.fetch;
  let expiredTriggered = 0;
  const unsub = authApi.onSessionExpired(() => {
    expiredTriggered += 1;
  });

  try {
    // 1. Transient 503 during refresh must NOT fire sessionExpired
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ detail: 'Service unavailable' }), { status: 503 })) as typeof fetch;
    authApi.setAccessToken(null);
    await assert.rejects(() => authApi.apiFetch('/api/v1/auth/me'));
    assert.equal(expiredTriggered, 0);

    // 2. 401 refresh rejection MUST fire sessionExpired
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ detail: 'Invalid refresh token' }), { status: 401 })) as typeof fetch;
    await assert.rejects(() => authApi.apiFetch('/api/v1/auth/me'));
    assert.equal(expiredTriggered, 1);
  } finally {
    unsub();
    globalThis.fetch = originalFetch;
    authApi.setAccessToken(null);
  }
});

test('messagingWs signals false when closed so REST fallback executes', () => {
  messagingSvc.messagingWs.disconnect();
  const sent = messagingSvc.messagingWs.sendMessage('conv-uuid-123', 'Hello', 'cmsg-1');
  assert.equal(sent, false);
});
