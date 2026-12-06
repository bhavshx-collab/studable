/**
 * Studable — WebRTC signaling service (Phase 11).
 *
 * Manages a WebSocket connection to /api/v1/ws/signaling authenticated via
 * short-lived single-use WS tickets and exposes typed methods for WebRTC
 * offer/answer/ICE signaling.
 */

import { WS_BASE_URL } from './apiConfig.ts';
import { ensureValidAccessToken } from './authApi.ts';
import { getWsTicket } from './matchingService.ts';

export type SignalType =
  | 'signaling.connected'
  | 'signal.ready'
  | 'signal.offer'
  | 'signal.answer'
  | 'signal.ice_candidate'
  | 'signal.call_declined'
  | 'signal.call_ended'
  | 'heartbeat.ack'
  | 'ping'
  | 'error';

export type SignalHandler = (payload: Record<string, unknown>) => void;
export type SignalingConnectionHandler = (connected: boolean) => void;

export class SignalingService {
  private ws: WebSocket | null = null;
  private isConnecting = false;
  private listeners: Map<SignalType, Set<SignalHandler>> = new Map();
  private connectionListeners: Set<SignalingConnectionHandler> = new Set();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldReconnect = false;
  private reconnectAttempts = 0;
  private readonly maxReconnects = 5;
  private currentConversationId: string | null = null;

  /** Connect to the signaling WebSocket using a fresh one-time ticket. */
  async connect(): Promise<boolean> {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return this.ws.readyState === WebSocket.OPEN;
    }
    if (this.isConnecting) return false;

    const token = await ensureValidAccessToken();
    if (!token) return false;

    this.shouldReconnect = true;
    this.isConnecting = true;

    const ticket = await getWsTicket();
    if (!this.shouldReconnect) {
      this.isConnecting = false;
      return false;
    }

    const url = ticket
      ? `${WS_BASE_URL}/api/v1/ws/signaling?ticket=${encodeURIComponent(ticket)}`
      : `${WS_BASE_URL}/api/v1/ws/signaling?token=${encodeURIComponent(token)}`;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          this.isConnecting = false;
          resolve(ok);
        }
      };

      const ws = new WebSocket(url);
      this.ws = ws;

      const timeout = setTimeout(() => {
        if (ws.readyState !== WebSocket.OPEN) {
          try {
            ws.close();
          } catch {
            /* ignore */
          }
          finish(false);
        }
      }, 10_000);

      ws.onopen = () => {
        clearTimeout(timeout);
        this.reconnectAttempts = 0;
        this._startHeartbeat();
        this._notifyConnection(true);
        finish(true);
      };

      ws.onerror = () => {
        clearTimeout(timeout);
        finish(false);
      };

      ws.onclose = (ev) => {
        clearTimeout(timeout);
        if (this.ws === ws) {
          this.ws = null;
        }
        this._stopHeartbeat();
        this._notifyConnection(false);
        finish(false);

        if (ev.code === 1008) {
          this.shouldReconnect = false;
          return;
        }
        if (this.shouldReconnect && this.reconnectAttempts < this.maxReconnects) {
          this.reconnectAttempts += 1;
          const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 30_000);
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
          this.reconnectTimer = setTimeout(() => void this.connect(), delay);
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as { type: SignalType } & Record<string, unknown>;
          const handlers = this.listeners.get(msg.type);
          if (handlers) {
            for (const h of handlers) {
              try {
                h(msg);
              } catch {
                // ignore listener error
              }
            }
          }
        } catch {
          // ignore malformed frame
        }
      };
    });
  }

  /** Disconnect permanently (no reconnect). */
  disconnect(): void {
    this.shouldReconnect = false;
    this.isConnecting = false;
    this.reconnectAttempts = 0;
    this._stopHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* ignore */
      }
      this.ws = null;
    }
    this.currentConversationId = null;
    this._notifyConnection(false);
  }

  /** Register a listener for a signal type. Returns cleanup function. */
  on(type: SignalType, handler: SignalHandler): () => void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(handler);
    return () => this.off(type, handler);
  }

  off(type: SignalType, handler: SignalHandler): void {
    this.listeners.get(type)?.delete(handler);
  }

  onConnectionChange(handler: SignalingConnectionHandler): () => void {
    this.connectionListeners.add(handler);
    return () => this.connectionListeners.delete(handler);
  }

  /** Send a raw signaling message. Returns false if socket is not open. */
  private send(msg: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  /** Announce mutual call readiness for a conversation. */
  sendReady(conversationId: string): boolean {
    this.currentConversationId = conversationId;
    return this.send({ type: 'signal.ready', conversation_id: conversationId });
  }

  /** Send SDP offer. */
  sendOffer(conversationId: string, sdp: RTCSessionDescriptionInit): boolean {
    return this.send({ type: 'signal.offer', conversation_id: conversationId, sdp });
  }

  /** Send SDP answer. */
  sendAnswer(conversationId: string, sdp: RTCSessionDescriptionInit): boolean {
    return this.send({ type: 'signal.answer', conversation_id: conversationId, sdp });
  }

  /** Send ICE candidate. */
  sendIceCandidate(conversationId: string, candidate: RTCIceCandidateInit): boolean {
    return this.send({ type: 'signal.ice_candidate', conversation_id: conversationId, candidate });
  }

  /** Notify peer the pending call was declined. */
  sendCallDeclined(conversationId: string): boolean {
    return this.send({ type: 'signal.call_declined', conversation_id: conversationId });
  }

  /** Signal that the call has ended. */
  sendCallEnded(conversationId: string): boolean {
    return this.send({ type: 'signal.call_ended', conversation_id: conversationId });
  }

  get isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  get conversationId(): string | null {
    return this.currentConversationId;
  }

  private _notifyConnection(connected: boolean): void {
    this.connectionListeners.forEach((fn) => {
      try {
        fn(connected);
      } catch {
        // ignore
      }
    });
  }

  private _startHeartbeat(): void {
    this._stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      this.send({ type: 'heartbeat' });
    }, 25_000);
  }

  private _stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}

export const signalingService = new SignalingService();
