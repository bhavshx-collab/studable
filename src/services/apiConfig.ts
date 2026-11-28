/**
 * Shared API & WebSocket base URL resolution.
 *
 * Production on Vercel (*.vercel.app):
 *   - REST API requests use same-origin `/api/...` (API_BASE_URL = '') proxied by
 *     vercel.json to Railway so HttpOnly refresh cookies are strictly FIRST-PARTY
 *     and never blocked by Chrome/Safari/Incognito third-party cookie restrictions.
 *   - WebSockets cannot traverse Vercel rewrites, so WS_BASE_URL connects directly
 *     to Railway (`wss://studableapi-production.up.railway.app`) authenticated via
 *     short-lived single-use tickets obtained from `/api/v1/ws/ticket`.
 *
 * Local development (Vite proxy):
 *   - API_BASE_URL = '' (uses relative `/api/v1/*` proxied by Vite)
 *   - WS_BASE_URL  = ws(s)://<window.location.host>
 */

const PRODUCTION_BACKEND_ORIGIN = 'https://studableapi-production.up.railway.app';

function normalizeEnvUrl(raw?: string): string {
  if (!raw) return '';
  let url = raw.trim().replace(/\/+$/, '');
  if (url.endsWith('/api/v1')) {
    url = url.slice(0, -'/api/v1'.length);
  }
  return url;
}

export const getApiBaseUrl = (): string => {
  if (typeof process !== 'undefined' && process.env?.BACKEND_URL) {
    return normalizeEnvUrl(process.env.BACKEND_URL);
  }
  // On Vercel deployment, always route HTTP REST calls through the same-origin
  // `/api/*` Vercel proxy so HttpOnly refresh cookies stay first-party.
  if (
    typeof window !== 'undefined' &&
    window.location.hostname.endsWith('.vercel.app')
  ) {
    return '';
  }
  const viteApiUrl = normalizeEnvUrl(
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_URL
  );
  if (viteApiUrl) {
    return viteApiUrl;
  }
  return '';
};

export const API_BASE_URL = getApiBaseUrl();

export const getWsBaseUrl = (): string => {
  const wsEnv = normalizeEnvUrl(
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL
  );
  if (wsEnv) {
    return wsEnv.replace(/^http/, 'ws');
  }
  const viteApiUrl = normalizeEnvUrl(
    (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_URL
  );
  if (viteApiUrl) {
    return viteApiUrl.replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://');
  }
  if (API_BASE_URL) {
    return API_BASE_URL.replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://');
  }
  if (typeof window !== 'undefined') {
    if (window.location.hostname.endsWith('.vercel.app')) {
      return PRODUCTION_BACKEND_ORIGIN.replace(/^https:\/\//, 'wss://');
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}`;
  }
  return 'ws://localhost:8000';
};

export const WS_BASE_URL = getWsBaseUrl();

/**
 * Safely construct a full or relative API URL with query parameters without
 * throwing on empty API_BASE_URL (relative path).
 */
export function buildApiUrl(
  path: string,
  params?: Record<string, string | number | undefined>
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = `${API_BASE_URL}${normalizedPath}`;
  if (!params) return base;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${base}?${qs}` : base;
}
