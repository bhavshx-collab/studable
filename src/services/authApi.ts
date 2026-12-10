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
import { extractApiErrorMessage, resolveAvatarUrl } from '../utils/apiError.ts';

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
  age?: number;
  accepted_terms?: boolean;
  complete_onboarding?: boolean;
}

export class AuthError extends Error {
  status: number;
  detail: string;

  constructor(status: number, detail: unknown, fallback = 'Request failed. Please try again.') {
    const resolved = extractApiErrorMessage(detail, fallback);
    super(resolved);
    this.name = 'AuthError';
    this.status = status;
    this.detail = resolved;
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
    throw new AuthError(
      response.status,
      data,
      'Registration failed. Please verify your details.'
    );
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
    throw new AuthError(response.status, data, 'Invalid email or password.');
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
    avatarUrl: resolveAvatarUrl(data.avatar_url, API_BASE_URL),
    category,
    headline: data.headline || `${category} on BeyondPeer`,
    bio: data.bio || '',
    skills: Array.isArray(data.skills) ? data.skills : [],
    interests: Array.isArray(data.interests) ? data.interests : [],
    languages,
    connectionCount: typeof data.connection_count === 'number' ? data.connection_count : 0,
    isVerified: data.is_verified ?? false,
    isAdultVerified: data.is_adult_verified ?? false,
    isMinor: data.is_minor ?? false,
    onboardingCompleted: data.onboarding_completed ?? true,
    role: data.role || 'member',
    authProvider: data.auth_provider || 'local',
    hasPassword: data.has_password ?? true,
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
    throw new AuthError(response.status, data, 'Failed to retrieve profile.');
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
  const sanitizedPayload: ProfileUpdatePayload = { ...payload };
  if (
    typeof sanitizedPayload.avatar_url === 'string' &&
    sanitizedPayload.avatar_url.trim().toLowerCase().startsWith('data:')
  ) {
    delete sanitizedPayload.avatar_url;
  }

  const response = await apiFetch('/api/v1/users/me/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sanitizedPayload),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AuthError(response.status, data, 'Failed to update profile.');
  }

  return mapMeResponse(data);
}

function getUploadErrorFallback(status: number): string {
  if (status === 413) return 'Profile photo must be 2 MB or smaller.';
  if (status === 415) return 'Unsupported image format. Please choose a JPEG, PNG, or WebP image.';
  if (status === 401 || status === 403) return 'Please sign in again to upload a profile photo.';
  if (status >= 500) return 'Server error while saving your photo. Please try again.';
  return 'Unable to upload profile photo. Please try again.';
}

function uploadAvatarWithXhr(
  url: string,
  token: string,
  file: Blob,
  onProgress: (percent: number) => void
): Promise<{ status: number; data: unknown }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        onProgress(Math.min(99, Math.round((ev.loaded / ev.total) * 100)));
      }
    };

    xhr.onload = () => {
      let parsed: unknown = {};
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        parsed = {};
      }
      resolve({ status: xhr.status, data: parsed });
    };

    xhr.onerror = () => {
      reject(new AuthError(0, 'Network error while uploading profile photo. Please try again.'));
    };

    const formData = new FormData();
    formData.append('file', file);
    xhr.send(formData);
  });
}

/**
 * Upload a profile image via multipart/form-data to POST /api/v1/users/me/avatar.
 * Persists the image in backend storage + PostgreSQL and returns the updated profile.
 */
export async function uploadAvatarApi(
  file: Blob,
  onProgress?: (percent: number) => void
): Promise<{ profile: UserProfile; settings: OwnAccountSettings }> {
  const url = `${API_BASE_URL}/api/v1/users/me/avatar`;

  if (typeof XMLHttpRequest !== 'undefined' && onProgress) {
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

    let result = await uploadAvatarWithXhr(url, token, file, onProgress);
    if (result.status === 401) {
      try {
        const refreshed = await refreshApi();
        result = await uploadAvatarWithXhr(url, refreshed.accessToken, file, onProgress);
      } catch (err) {
        if (err instanceof AuthError && (err.status === 401 || err.status === 403)) {
          notifySessionExpired();
        }
        throw err;
      }
    }

    if (result.status < 200 || result.status >= 300) {
      throw new AuthError(result.status, result.data, getUploadErrorFallback(result.status));
    }

    onProgress(100);
    return mapMeResponse(result.data);
  }

  const formData = new FormData();
  formData.append('file', file);
  const response = await apiFetch('/api/v1/users/me/avatar', {
    method: 'POST',
    body: formData,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AuthError(response.status, data, getUploadErrorFallback(response.status));
  }
  onProgress?.(100);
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
    throw new AuthError(response.status, data, 'Failed to update password.');
  }
}

// ── Google OAuth 2.0 / OIDC Helpers ──────────────────────────────────────────

export function getGoogleAuthUrl(): string {
  return `${API_BASE_URL}/api/v1/auth/google`;
}

export async function getGoogleLinkStatusApi(): Promise<{
  pending: boolean;
  emailHint: string | null;
}> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/google/link-status`, {
    method: 'GET',
    credentials: 'include',
  });
  if (!response.ok) {
    return { pending: false, emailHint: null };
  }
  const data = await response.json().catch(() => ({}));
  return {
    pending: Boolean(data.pending),
    emailHint: typeof data.email_hint === 'string' ? data.email_hint : null,
  };
}

export async function confirmGoogleLinkApi(
  password: string
): Promise<{ accessToken: string }> {
  const response = await fetch(`${API_BASE_URL}/api/v1/auth/google/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ password }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AuthError(
      response.status,
      data,
      'Unable to link Google account. Please verify your password.'
    );
  }
  const accessToken = data.access_token || '';
  setAccessToken(accessToken);
  return { accessToken };
}

export async function cancelGoogleLinkApi(): Promise<void> {
  await fetch(`${API_BASE_URL}/api/v1/auth/google/link/cancel`, {
    method: 'POST',
    credentials: 'include',
  }).catch(() => undefined);
}

const GOOGLE_OAUTH_ERROR_MESSAGES: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled. You can try again or sign in with email.',
  suspended: 'Your account has been suspended. Contact support for assistance.',
  email_unverified: 'Your Google account email must be verified to continue.',
  expired_state: 'Your Google sign-in session expired. Please try again.',
  invalid_state: 'Security check failed during Google sign-in. Please try again.',
  account_conflict: 'This Google account cannot be linked because a conflict was detected.',
  account_unavailable: 'This account is no longer active.',
  unavailable: 'Google Sign-In is not configured on this server yet.',
  invalid_token: 'Could not verify your Google identity token. Please try again.',
  invalid_request: 'Invalid Google authentication callback. Please try again.',
  oauth_failed: 'Google authentication failed. Please try again.',
};

export function mapGoogleErrorCode(code: string | null | undefined): string | null {
  if (!code) return null;
  return GOOGLE_OAUTH_ERROR_MESSAGES[code] || GOOGLE_OAUTH_ERROR_MESSAGES.oauth_failed;
}
