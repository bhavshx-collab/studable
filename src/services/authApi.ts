/**
 * Studable — Authentication API Service
 *
 * Provides HTTP communication with the FastAPI backend (/api/v1/auth/*).
 * - Stores short-lived JWT access tokens strictly in memory (never localStorage).
 * - Uses HttpOnly cookies for refresh tokens via credentials: 'include'.
 * - Deduplicates concurrent refresh requests (single-flight lock) to prevent
 *   refresh token rotation race conditions.
 * - Exposes `apiFetch` to automatically refresh expired access tokens on 401
 *   and retry the request once transparently.
 */

import type { OwnAccountSettings, UserProfile } from '../types/domain';
import { API_BASE_URL } from './apiConfig.ts';

// ── In-memory access token & single-flight refresh state ─────────────────────

let _accessToken: string | null = null;
let _refreshPromise: Promise<{ accessToken: string }> | null = null;

type SessionExpiredListener = () => void;
const _sessionExpiredListeners = new Set<SessionExpiredListener>();

// Cross-tab logout notification channel (browser-only, best-effort)
const _authChannel =
  typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel('studable_auth')
    : null;

if (_authChannel) {
  _authChannel.onmessage = (ev) => {
    if (ev.data?.type === 'logout') {
      _accessToken = null;
      notifySessionExpired();
    }
  };
}

export function onSessionExpired(listener: SessionExpiredListener): () => void {
  _sessionExpiredListeners.add(listener);
  return () => _sessionExpiredListeners.delete(listener);
}

function notifySessionExpired(): void {
  _sessionExpiredListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

export function getAccessToken(): string | null {
  return _accessToken;
}

export function setAccessToken(token: string | null): void {
  _accessToken = token;
}

/**
 * Decode JWT payload (base64url) client-side strictly to inspect `exp` timestamp
 * for proactive refresh scheduling. Never used for authorization.
 */
function getTokenExpirationMs(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const payload = JSON.parse(atob(padded));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export function isTokenExpiringSoon(token: string, bufferMs = 30_000): boolean {
  const expMs = getTokenExpirationMs(token);
  if (expMs === null) return false;
  return Date.now() + bufferMs >= expMs;
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface AuthUserResponse {
  id: string;
  username: string;
  email: string;
  display_name: string;
  category?: string;
  headline?: string | null;
  bio?: string | null;
  avatar_url?: string | null;
  is_verified?: boolean;
  role?: string;
  access_token?: string;
}

export interface RegisterPayload {
  username: string;
  email: string;
  password: string;
  displayName: string;
  age?: number;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface ProfileUpdatePayload {
  display_name?: string;
  category?: string;
  headline?: string;
  bio?: string;
  avatar_url?: string;
  preferred_audience?: string;
  preferred_language?: string;
  default_matching_mode?: string;
  show_online_status?: boolean;
  allow_random_discovery?: boolean;
  notify_connection_requests?: boolean;
  notify_messages?: boolean;
  interests?: string[];
  skills?: string[];
  languages?: string[];
}

export class AuthError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: string) {
    super(detail);
    this.name = 'AuthError';
    this.status = status;
    this.detail = detail;
  }
}

// ── Auth endpoints ────────────────────────────────────────────────────────────

/**
 * Register a new user on the Studable backend.
 */
export async function registerApi(
  payload: RegisterPayload
): Promise<{ user: AuthUserResponse; accessToken: string }> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/register`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    credentials: 'include',
    body: JSON.stringify({
      username: payload.username,
      email: payload.email,
      password: payload.password,
      display_name: payload.displayName,
      ...(payload.age !== undefined ? { age: payload.age } : {}),
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const detail =
      typeof data.detail === 'string'
        ? data.detail
        : Array.isArray(data.detail)
        ? data.detail.map((d: { msg?: string }) => d.msg).filter(Boolean).join(' ')
        : 'Registration failed. Please verify your details.';
    throw new AuthError(response.status, detail);
  }

  const accessToken =
    data.access_token || response.headers.get('X-Access-Token') || '';
  setAccessToken(accessToken);

  return {
    user: data,
    accessToken,
  };
}

/**
 * Log in with email and password.
 */
export async function loginApi(payload: LoginPayload): Promise<{ accessToken: string }> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    credentials: 'include',
    body: JSON.stringify({
      email: payload.email,
      password: payload.password,
    }),
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    const detail =
      typeof data.detail === 'string' ? data.detail : 'Invalid email or password.';
    throw new AuthError(response.status, detail);
  }

  const accessToken = data.access_token || '';
  setAccessToken(accessToken);

  return { accessToken };
}

/**
 * Rotate refresh token and obtain a new access token.
 * Deduplicated with a single-flight promise so concurrent callers share one
 * HTTP rotation request instead of invalidating each other's tokens.
 */
export async function refreshApi(): Promise<{ accessToken: string }> {
  if (_refreshPromise) {
    return _refreshPromise;
  }

  _refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          setAccessToken(null);
        }
        throw new AuthError(response.status, data.detail || 'Session expired.');
      }

      const accessToken = data.access_token || '';
      if (!accessToken) {
        setAccessToken(null);
        throw new AuthError(401, 'Empty access token returned.');
      }

      setAccessToken(accessToken);
      return { accessToken };
    } finally {
      _refreshPromise = null;
    }
  })();

  return _refreshPromise;
}

/**
 * Ensure we hold a non-expired in-memory access token, silently refreshing
 * if missing or expiring within 30 seconds. Returns null if unauthenticated.
 */
export async function ensureValidAccessToken(): Promise<string | null> {
  if (_accessToken && !isTokenExpiringSoon(_accessToken)) {
    return _accessToken;
  }
  try {
    const { accessToken } = await refreshApi();
    return accessToken;
  } catch {
    return null;
  }
}

/**
 * Authenticated fetch wrapper:
 * - Proactively refreshes tokens nearing expiration.
 * - Includes Authorization Bearer header and credentials: 'include'.
 * - On HTTP 401, runs single-flight refresh once and retries the request.
 * - Emits session-expired event only on verified 401/403 refresh rejection.
 */
export async function apiFetch(
  path: string,
  options: RequestInit = {},
  retryOnAuth = true
): Promise<Response> {
  const url = path.startsWith('http')
    ? path
    : `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;

  let token = getAccessToken();
  if (!token || isTokenExpiringSoon(token)) {
    try {
      const refreshed = await refreshApi();
      token = refreshed.accessToken;
    } catch (err) {
      if (err instanceof AuthError && (err.status === 401 || err.status === 403)) {
        notifySessionExpired();
      }
      throw err;
    }
  }

  const headers = new Headers(options.headers || {});
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  if (response.status === 401 && retryOnAuth) {
    try {
      const { accessToken: newToken } = await refreshApi();
      const retryHeaders = new Headers(options.headers || {});
      retryHeaders.set('Authorization', `Bearer ${newToken}`);
      return fetch(url, {
        ...options,
        headers: retryHeaders,
        credentials: 'include',
      });
    } catch (err) {
      if (err instanceof AuthError && (err.status === 401 || err.status === 403)) {
        notifySessionExpired();
      }
      throw err;
    }
  }

  return response;
}

/**
 * Revoke session and remove HttpOnly cookie.
 */
export async function logoutApi(): Promise<void> {
  try {
    await fetch(`${API_BASE_URL}/api/v1/auth/logout`, {
      method: 'POST',
      credentials: 'include',
    });
  } finally {
    setAccessToken(null);
    _authChannel?.postMessage({ type: 'logout' });
  }
}

function mapMeResponse(data: any): { profile: UserProfile; settings: OwnAccountSettings } {
  const category = (data.category || 'Student') as UserProfile['category'];
  const preferredLang = data.preferred_language || 'English';
  const languages =
    Array.isArray(data.languages) && data.languages.length > 0
      ? data.languages
      : [preferredLang];

  const profile: UserProfile = {
    id: data.id,
    displayName: data.display_name,
    avatarUrl: data.avatar_url || undefined,
    category,
    headline: data.headline || `${category} on Studable`,
    bio: data.bio || '',
    skills: Array.isArray(data.skills) ? data.skills : [],
    interests: Array.isArray(data.interests) ? data.interests : [],
    languages,
    connectionCount: typeof data.connection_count === 'number' ? data.connection_count : 0,
    isVerified: data.is_verified ?? false,
    isAdultVerified: data.is_adult_verified ?? false,
    isMinor: data.is_minor ?? false,
    role: data.role || 'member',
  };

  const settings: OwnAccountSettings = {
    email: data.email || '',
    preferredAudience: (data.preferred_audience || 'Anyone') as OwnAccountSettings['preferredAudience'],
    preferredLanguage: preferredLang,
    preferredTopics: [],
    defaultMatchingMode: (data.default_matching_mode || 'interest') as OwnAccountSettings['defaultMatchingMode'],
    allowRandomDiscovery: data.allow_random_discovery ?? true,
    showOnlineStatus: data.show_online_status ?? true,
    notifyConnectionRequests: data.notify_connection_requests ?? true,
    notifyMessages: data.notify_messages ?? true,
  };

  return { profile, settings };
}

/**
 * Fetch current authenticated user profile and settings from GET /api/v1/auth/me.
 */
export async function getMeFullApi(): Promise<{
  profile: UserProfile;
  settings: OwnAccountSettings;
}> {
  const response = await apiFetch('/api/v1/auth/me', { method: 'GET' });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new AuthError(response.status, data.detail || 'Failed to retrieve profile.');
  }

  return mapMeResponse(data);
}

/**
 * Fetch current authenticated user profile from backend.
 */
export async function getMeApi(): Promise<UserProfile> {
  const { profile } = await getMeFullApi();
  return profile;
}

/**
 * Persist profile & matching preferences to PostgreSQL.
 */
export async function updateProfileApi(
  payload: ProfileUpdatePayload
): Promise<{ profile: UserProfile; settings: OwnAccountSettings }> {
  const response = await apiFetch('/api/v1/users/me/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AuthError(response.status, data.detail || 'Failed to update profile.');
  }

  return mapMeResponse(data);
}

/**
 * Change password on backend (revokes old sessions).
 */
export async function changePasswordApi(
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const response = await apiFetch('/api/v1/auth/change-password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword,
    }),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new AuthError(response.status, data.detail || 'Failed to update password.');
  }
}
