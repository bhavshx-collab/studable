/**
 * Studable — Real-Time Presence Service (Phase 4)
 *
 * REST client and WebSocket manager for user availability & presence tracking.
 * Connects to FastAPI backend (/api/v1/presence/* and /api/v1/ws/presence)
 * using single-use short-lived WebSocket tickets.
 */

import type { PresenceStatus } from '../types/domain';
import { WS_BASE_URL } from './apiConfig.ts';
import { apiFetch, ensureValidAccessToken, getAccessToken } from './authApi.ts';
import { getWsTicket } from './matchingService.ts';
import { extractApiErrorMessage } from '../utils/apiError.ts';

// ── REST API functions ────────────────────────────────────────────────────────

/**
 * Fetch the current number of online (non-OFFLINE) users.
 * Returns null if the backend or Redis is unreachable.
 */
export async function getLiveOnlineCount(): Promise<number | null> {
  if (!getAccessToken()) return null;

  try {
    const res = await apiFetch('/api/v1/presence/online', { method: 'GET' });
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data.online_count === 'number' ? data.online_count : null;
  } catch {
    return null;
  }
}

/**
 * Fetch the presence status of the currently authenticated user.
 */
export async function getMyPresence(): Promise<PresenceStatus | null> {
  if (!getAccessToken()) return null;

  try {
    const res = await apiFetch('/api/v1/presence/me', { method: 'GET' });
    if (!res.ok) return null;
    const data = await res.json();
    return data.status as PresenceStatus;
  } catch {
    return null;
  }
}

/**
 * Update the current user's status to AVAILABLE or BUSY.
 */
export async function setMyPresence(
  status: 'AVAILABLE' | 'BUSY'
): Promise<PresenceStatus> {
  const res = await apiFetch('/api/v1/presence/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: 'Failed to update presence' }));
    throw new Error(extractApiErrorMessage(err, 'Failed to update presence'));
  }

  const data = await res.json();
  return data.status as PresenceStatus;
}

/**
 * Fetch another user's presence status.
 */
export async function getUserPresence(userId: string): Promise<PresenceStatus | null> {
  if (!getAccessToken()) return null;

  try {
    const res = await apiFetch(`/api/v1/presence/users/${userId}`, { method: 'GET' });
    if (!res.ok) return null;
    const data = await res.json();
    return data.status as PresenceStatus;
  } catch {
    return null;
  }
}

/**
 * Fetch user IDs currently in AVAILABLE status.
 */
export async function getAvailableUsers(limit = 50): Promise<string[]> {
  if (!getAccessToken()) return [];

  try {
    const res = await apiFetch(`/api/v1/presence/available?limit=${limit}`, {
      method: 'GET',
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.user_ids) ? data.user_ids : [];
  } catch {
    return [];
  }
}

// ── WebSocket Presence Client ─────────────────────────────────────────────────

export type StatusListener = (status: PresenceStatus) => void;
export type ConnectionListener = (isConnected: boolean) => void;

class PresenceWebSocketManager {
  private ws: WebSocket | null = null;
  private isConnecting = false;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private maxReconnectAttempts = 10;
  private isExplicitlyClosed = false;
  private statusListeners: Set<StatusListener> = new Set();
  private connectionListeners: Set<ConnectionListener> = new Set();
  private currentStatus: PresenceStatus = 'OFFLINE';

  public async connect(): Promise<void> {
    if (
      this.isConnecting ||
      (this.ws &&
        (this.ws.readyState === WebSocket.OPEN ||
          this.ws.readyState === WebSocket.CONNECTING))
    ) {
      return;
    }

    const token = await ensureValidAccessToken();
    if (!token) {
      this.updateStatus('OFFLINE');
      return;
    }

    this.isExplicitlyClosed = false;
    this.isConnecting = true;

    try {
      const ticket = await getWsTicket();
      if (this.isExplicitlyClosed) {
        this.isConnecting = false;
        return;
      }
      if (!ticket) {
        this.isConnecting = false;
        this.notifyConnection(false);
        this.updateStatus('OFFLINE');
        if (this.reconnectAttempts < this.maxReconnectAttempts) {
          const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 15000);
          this.reconnectAttempts += 1;
          this.reconnectTimer = setTimeout(() => this.connect(), delay);
        }
        return;
      }

      const wsUrl = `${WS_BASE_URL}/api/v1/ws/presence?ticket=${encodeURIComponent(ticket)}`;

      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.isConnecting = false;
        this.reconnectAttempts = 0;
        this.notifyConnection(true);
      };

      this.ws.onmessage = (event: MessageEvent) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'presence.connected' || data.type === 'presence.updated') {
            if (data.status) {
              this.updateStatus(data.status as PresenceStatus);
            }
            if (data.heartbeat_interval) {
              this.startHeartbeat(data.heartbeat_interval);
            }
          } else if (data.type === 'heartbeat.ack') {
            if (data.status) {
              this.updateStatus(data.status as PresenceStatus);
            }
          }
        } catch {
          // Ignore invalid JSON
        }
      };

      this.ws.onclose = () => {
        this.isConnecting = false;
        this.ws = null;
        this.stopHeartbeat();
        this.notifyConnection(false);
        this.updateStatus('OFFLINE');
        if (!this.isExplicitlyClosed && this.reconnectAttempts < this.maxReconnectAttempts) {
          const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 15000);
          this.reconnectAttempts += 1;
          this.reconnectTimer = setTimeout(() => this.connect(), delay);
        }
      };

      this.ws.onerror = () => {
        // Handled via onclose
      };
    } catch {
      this.isConnecting = false;
      this.updateStatus('OFFLINE');
      this.notifyConnection(false);
    }
  }

  public disconnect(): void {
    this.isExplicitlyClosed = true;
    this.isConnecting = false;
    this.reconnectAttempts = 0;
    this.stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.updateStatus('OFFLINE');
    this.notifyConnection(false);
  }

  public setStatus(newStatus: 'AVAILABLE' | 'BUSY'): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'set_status', status: newStatus }));
    } else {
      setMyPresence(newStatus)
        .then((s) => this.updateStatus(s))
        .catch(() => {});
    }
  }

  public getStatus(): PresenceStatus {
    return this.currentStatus;
  }

  public onStatusChange(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.currentStatus);
    return () => this.statusListeners.delete(listener);
  }

  public onConnectionChange(listener: ConnectionListener): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  private startHeartbeat(intervalSeconds: number): void {
    this.stopHeartbeat();
    const intervalMs = Math.max(intervalSeconds * 1000, 10000);
    this.heartbeatTimer = setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'heartbeat' }));
      }
    }, intervalMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private updateStatus(newStatus: PresenceStatus): void {
    this.currentStatus = newStatus;
    this.statusListeners.forEach((fn) => {
      try {
        fn(newStatus);
      } catch {
        // Listener error swallowed
      }
    });
  }

  private notifyConnection(isConnected: boolean): void {
    this.connectionListeners.forEach((fn) => {
      try {
        fn(isConnected);
      } catch {
        // Listener error swallowed
      }
    });
  }
}

export const presenceWs = new PresenceWebSocketManager();
