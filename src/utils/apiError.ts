/**
 * Shared API error message extraction, avatar validation, and URL helpers.
 */

export const MAX_AVATAR_FILE_BYTES = 2 * 1024 * 1024; // 2 MB

export const ALLOWED_AVATAR_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
] as const;

const ALLOWED_AVATAR_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);

function formatFieldLocation(loc: unknown): string | null {
  if (!Array.isArray(loc)) return null;
  const meaningful = loc
    .map((part) => String(part))
    .filter((part) => part !== 'body' && part !== 'query' && part !== 'path');
  if (meaningful.length === 0) return null;
  const raw = meaningful[meaningful.length - 1];
  return raw.replace(/_/g, ' ');
}

function collectMessages(value: unknown, depth = 0): string[] {
  if (depth > 4 || value === null || value === undefined) return [];

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '[object Object]') return [];
    return [trimmed];
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return [String(value)];
  }

  if (value instanceof Error) {
    const withMeta = value as Error & {
      detail?: unknown;
      response?: { data?: unknown };
    };
    const fromResponse = collectMessages(withMeta.response?.data, depth + 1);
    if (fromResponse.length > 0) return fromResponse;
    const fromDetail = collectMessages(withMeta.detail, depth + 1);
    if (fromDetail.length > 0) return fromDetail;
    return collectMessages(value.message, depth + 1);
  }

  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const record = item as Record<string, unknown>;
        const msg =
          typeof record.msg === 'string'
            ? record.msg.trim()
            : typeof record.message === 'string'
            ? record.message.trim()
            : '';
        if (msg && msg !== '[object Object]') {
          const field = formatFieldLocation(record.loc);
          out.push(field && !msg.toLowerCase().includes(field.toLowerCase()) ? `${field}: ${msg}` : msg);
          continue;
        }
      }
      out.push(...collectMessages(item, depth + 1));
    }
    return out;
  }

  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of ['detail', 'message', 'msg', 'error']) {
      if (key in record) {
        const extracted = collectMessages(record[key], depth + 1);
        if (extracted.length > 0) return extracted;
      }
    }
    if ('response' in record) {
      const extracted = collectMessages(record.response, depth + 1);
      if (extracted.length > 0) return extracted;
    }
    if ('data' in record) {
      const extracted = collectMessages(record.data, depth + 1);
      if (extracted.length > 0) return extracted;
    }
  }

  return [];
}

/**
 * Extract a clear, user-readable string from fetch/Axios/FastAPI/Pydantic errors.
 * Never returns "[object Object]".
 */
export function extractApiErrorMessage(
  input: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  const unique = Array.from(new Set(collectMessages(input)));
  if (unique.length === 0) return fallback;
  return unique.join(' ');
}

/**
 * Validate a selected profile photo for format (JPEG, PNG, WebP) and size (<= 2 MB).
 * Returns null if valid, or a user-friendly error message if invalid.
 */
export function validateAvatarFile(file: {
  type?: string;
  name?: string;
  size: number;
}): string | null {
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  const ext = (file.name || '').split('.').pop()?.trim().toLowerCase() || '';

  const mimeAllowed = (ALLOWED_AVATAR_MIME_TYPES as readonly string[]).includes(mime);
  const extAllowed = Boolean(ext) && ALLOWED_AVATAR_EXTENSIONS.has(ext);

  if (mime) {
    if (!mimeAllowed) {
      return 'Unsupported image format. Please choose a JPEG, PNG, or WebP image.';
    }
  } else if (!extAllowed) {
    return 'Unsupported image format. Please choose a JPEG, PNG, or WebP image.';
  }

  if (file.size <= 0) {
    return 'Selected image file is empty.';
  }

  if (file.size > MAX_AVATAR_FILE_BYTES) {
    return 'Profile photo must be 2 MB or smaller.';
  }

  return null;
}

/**
 * Resolve stored avatar URLs so relative /api/... paths work with both same-origin
 * proxies (Vercel/Vite) and explicit API_BASE_URL origins.
 */
export function resolveAvatarUrl(src?: string | null, apiBaseUrl = ''): string | undefined {
  if (!src) return undefined;
  const trimmed = src.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('/api/') && apiBaseUrl) {
    return `${apiBaseUrl.replace(/\/+$/, '')}${trimmed}`;
  }
  return trimmed;
}
