/**
 * Shared API & WebSocket base URL resolution.
 *
 * Production:
 *   VITE_API_URL=https://studableapi-production.up.railway.app
 *   -> API_BASE_URL = https://studableapi-production.up.railway.app
 *   -> WS_BASE_URL  = wss://studableapi-production.up.railway.app
 *
 * Local development (Vite proxy):
 *   API_BASE_URL = '' (uses relative /api/v1/* proxied by Vite)
 *   WS_BASE_URL  = ws(s)://<window.location.host>
 */

export const getApiBaseUrl = (): string => {
  if (typeof process !== 'undefined' && process.env?.BACKEND_URL) {
    return process.env.BACKEND_URL.replace(/\/+$/, '');
  }
  const viteApiUrl = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_URL;
  if (viteApiUrl) {
    let url = viteApiUrl.trim().replace(/\/+$/, '');
    // Guard against accidental trailing /api/v1 in VITE_API_URL
    if (url.endsWith('/api/v1')) {
      url = url.slice(0, -'/api/v1'.length);
    }
    return url;
  }
  return '';
};

export const API_BASE_URL = getApiBaseUrl();

export const getWsBaseUrl = (): string => {
  const wsEnv = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_WS_URL;
  if (wsEnv) {
    return wsEnv.trim().replace(/\/+$/, '').replace(/^http/, 'ws');
  }
  if (API_BASE_URL) {
    return API_BASE_URL.replace(/^https:\/\//, 'wss://').replace(/^http:\/\//, 'ws://');
  }
  if (typeof window !== 'undefined') {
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
export function buildApiUrl(path: string, params?: Record<string, string | number | undefined>): string {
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
