/**
 * Studable — WebRTC API service (Phase 11).
 *
 * Fetches ICE server configuration (STUN/TURN) and WebRTC feature flags
 * from the backend.
 */

import { buildApiUrl } from './apiConfig.ts';
import { apiFetch } from './authApi.ts';
import { extractApiErrorMessage } from '../utils/apiError.ts';

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
  credentialType?: 'password';
}

export interface IceConfig {
  iceServers: IceServer[];
  iceCandidatePoolSize: number;
  iceTransportPolicy: RTCIceTransportPolicy;
}

export interface WebRTCConfig {
  video_calling_enabled: boolean;
  has_turn: boolean;
  turn_force_relay?: boolean;
  stun_urls: string[];
}

/** Fetch short-lived ICE/TURN credentials from backend (authenticated). */
export async function getIceServers(relayOnly = false): Promise<IceConfig> {
  const res = await apiFetch('/api/v1/webrtc/ice-servers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ relay_only: relayOnly }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to fetch ICE servers' }));
    throw new Error(extractApiErrorMessage(err, 'Failed to fetch ICE servers'));
  }
  return res.json();
}

/** Fetch WebRTC feature-flag config. No auth required. */
export async function getWebRTCConfig(): Promise<WebRTCConfig> {
  const url = buildApiUrl('/api/v1/webrtc/config');
  const res = await fetch(url, { method: 'GET', credentials: 'include' });
  if (!res.ok) {
    throw new Error('Failed to fetch WebRTC config');
  }
  return res.json();
}
