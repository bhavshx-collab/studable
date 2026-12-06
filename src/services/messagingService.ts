/**
 * Studable — Real-Time Messaging & Safety Service (Phase 6 & 7)
 *
 * REST client and WebSocket manager for:
 * - 1-on-1 conversations & chat messages
 * - Typing indicators & delivery/read receipts
 * - User blocking & reporting
 * - Admin moderation API
 */

import type {
  ChatMessage,
  ModerationReport,
  PlatformMetrics,
  UserProfile,
} from '../types/domain';
import { buildApiUrl, WS_BASE_URL } from './apiConfig.ts';
import { apiFetch, ensureValidAccessToken, getAccessToken } from './authApi.ts';
import { getWsTicket } from './matchingService.ts';

// ── Types ────────────────────────────────────────────────────────────────────

export interface BackendConversation {
  id: string;
  participant_a?: string | null;
  participant_b?: string | null;
  topic?: string | null;
  matching_mode?: string | null;
  status: 'active' | 'ended';
  created_at: string;
  ended_at?: string | null;
  peer?: UserProfile | null;
}

export interface BackendMessage {
  id: string;
  conversation_id: string;
  sender_id?: string | null;
  content: string;
  status: 'sent' | 'delivered' | 'read';
  created_at: string;
  client_message_id?: string;
}

export type MessagingEventHandler = (event: any) => void;
export type MessagingConnectionHandler = (connected: boolean) => void;

export function formatMessageTimestamp(isoString?: string): string {
  if (!isoString) {
    return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

// ── WebSocket Manager ────────────────────────────────────────────────────────

class MessagingWebSocketManager {
  private ws: WebSocket | null = null;
  private isConnecting = false;
  private isExplicitlyClosed = false;
  private reconnectAttempts = 0;
  private listeners = new Set<MessagingEventHandler>();
  private connectionListeners = new Set<MessagingConnectionHandler>();
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  private reconnectTimeout: ReturnType<typeof setTimeout> | null = null;

  public subscribe(handler: MessagingEventHandler): () => void {
    this.listeners.add(handler);
    return () => {
      this.listeners.delete(handler);
    };
  }

  public onConnectionChange(handler: MessagingConnectionHandler): () => void {
    this.connectionListeners.add(handler);
    return () => {
      this.connectionListeners.delete(handler);
    };
  }

  public isConnected(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  private emit(event: any): void {
    this.listeners.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error('Messaging listener error:', err);
      }
    });
  }

  private notifyConnection(connected: boolean): void {
    this.connectionListeners.forEach((listener) => {
      try {
        listener(connected);
      } catch {
        // ignore
      }
    });
  }

  public async connect(): Promise<void> {
    if (
      this.ws &&
      (this.ws.readyState === WebSocket.OPEN ||
        this.ws.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    if (this.isConnecting) return;

    const token = await ensureValidAccessToken();
    if (!token) return;

    this.isExplicitlyClosed = false;
    this.isConnecting = true;

    try {
      const ticket = await getWsTicket();
      if (this.isExplicitlyClosed) {
        this.isConnecting = false;
        return;
      }
      if (!ticket) {
        this.cleanup();
        this.notifyConnection(false);
        this.scheduleReconnect();
        return;
      }

      const wsUrl = `${WS_BASE_URL}/api/v1/ws/messaging?ticket=${encodeURIComponent(ticket)}`;

      this.ws = new WebSocket(wsUrl);

      this.ws.onopen = () => {
        this.isConnecting = false;
        this.reconnectAttempts = 0;
        this.startHeartbeat();
        this.notifyConnection(true);
      };

      this.ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(ev.data);
          this.emit(data);
        } catch {
          // ignore non-json
        }
      };

      this.ws.onclose = () => {
        this.ws = null;
        this.cleanup();
        this.notifyConnection(false);
        this.scheduleReconnect();
      };

      this.ws.onerror = () => {
        // Handled cleanly in onclose
      };
    } catch {
      this.cleanup();
      this.notifyConnection(false);
      this.scheduleReconnect();
    }
  }

  public send(data: object): boolean {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(data));
      return true;
    }
    return false;
  }

  public sendMessage(
    conversationId: string,
    content: string,
    clientMessageId?: string
  ): boolean {
    return this.send({
      type: 'message.send',
      conversation_id: conversationId,
      content,
      ...(clientMessageId ? { client_message_id: clientMessageId } : {}),
    });
  }

  public markDelivered(conversationId: string, messageId: string): boolean {
    return this.send({
      type: 'message.delivered',
      conversation_id: conversationId,
      message_id: messageId,
    });
  }

  public sendTyping(conversationId: string, isTyping: boolean): boolean {
    return this.send({
      type: isTyping ? 'typing.start' : 'typing.stop',
      conversation_id: conversationId,
    });
  }

  public markRead(conversationId: string): boolean {
    return this.send({
      type: 'message.read',
      conversation_id: conversationId,
    });
  }

  private startHeartbeat(): void {
    if (this.heartbeatInterval) clearInterval(this.heartbeatInterval);
    this.heartbeatInterval = setInterval(() => {
      this.send({ type: 'heartbeat' });
    }, 25000);
  }

  private scheduleReconnect(): void {
    if (this.isExplicitlyClosed) return;
    if (this.reconnectTimeout) clearTimeout(this.reconnectTimeout);
    const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 15000);
    this.reconnectAttempts += 1;
    this.reconnectTimeout = setTimeout(() => {
      this.connect();
    }, delay);
  }

  private cleanup(): void {
    this.isConnecting = false;
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  public disconnect(): void {
    this.isExplicitlyClosed = true;
    this.reconnectAttempts = 0;
    if (this.reconnectTimeout) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.cleanup();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.notifyConnection(false);
  }
}

export const messagingWs = new MessagingWebSocketManager();

// ── REST API Functions ────────────────────────────────────────────────────────

export async function getConversationsApi(): Promise<BackendConversation[]> {
  if (!getAccessToken()) return [];
  try {
    const res = await apiFetch('/api/v1/conversations', { method: 'GET' });
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

export async function getConversationMessagesApi(
  conversationId: string,
  limit = 50,
  before?: string
): Promise<ChatMessage[]> {
  if (!getAccessToken() || !conversationId) return [];
  try {
    const url = buildApiUrl(
      `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      { limit, before }
    );
    const res = await apiFetch(url, { method: 'GET' });
    if (!res.ok) return [];
    const rows: BackendMessage[] = await res.json();
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      senderId: r.sender_id || '',
      content: r.content,
      createdAt: formatMessageTimestamp(r.created_at),
      status: r.status,
    }));
  } catch {
    return [];
  }
}

export async function sendMessageApi(
  conversationId: string,
  content: string,
  clientMessageId?: string
): Promise<ChatMessage | null> {
  if (!getAccessToken() || !conversationId) return null;
  try {
    const res = await apiFetch(
      `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content,
          ...(clientMessageId ? { client_message_id: clientMessageId } : {}),
        }),
      }
    );
    if (!res.ok) return null;
    const r: BackendMessage = await res.json();
    return {
      id: r.id,
      conversationId: r.conversation_id,
      senderId: r.sender_id || '',
      content: r.content,
      createdAt: formatMessageTimestamp(r.created_at),
      status: r.status,
      clientMessageId,
    };
  } catch {
    return null;
  }
}

export async function markConversationReadApi(conversationId: string): Promise<void> {
  if (!getAccessToken() || !conversationId) return;
  try {
    await apiFetch(
      `/api/v1/conversations/${encodeURIComponent(conversationId)}/read`,
      { method: 'POST' }
    );
  } catch {
    // ignore
  }
}

export async function markMessageDeliveredApi(
  conversationId: string,
  messageId: string
): Promise<void> {
  if (!getAccessToken() || !conversationId || !messageId) return;
  try {
    await apiFetch(
      `/api/v1/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/delivered`,
      { method: 'POST' }
    );
  } catch {
    // ignore
  }
}

export async function endConversationApi(conversationId: string): Promise<boolean> {
  if (!getAccessToken() || !conversationId) return false;
  try {
    const res = await apiFetch(
      `/api/v1/conversations/${encodeURIComponent(conversationId)}`,
      { method: 'DELETE' }
    );
    return res.ok;
  } catch {
    return false;
  }
}

export async function getUnreadCountApi(): Promise<number> {
  if (!getAccessToken()) return 0;
  try {
    const res = await apiFetch('/api/v1/conversations/unread-count', { method: 'GET' });
    if (!res.ok) return 0;
    const data = await res.json();
    return data.unread_count ?? 0;
  } catch {
    return 0;
  }
}

// ── Safety & Moderation API ──────────────────────────────────────────────────

export async function blockUserApi(userId: string): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/block`, {
      method: 'POST',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function unblockUserApi(userId: string): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/block`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function reportUserApi(
  userId: string,
  reason: string,
  details?: string,
  conversationId?: string
): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch(`/api/v1/users/${encodeURIComponent(userId)}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, details, conversation_id: conversationId }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function updatePrivacyApi(
  showOnlineStatus?: boolean,
  allowRandomDiscovery?: boolean
): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch('/api/v1/users/me/privacy', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        show_online_status: showOnlineStatus,
        allow_random_discovery: allowRandomDiscovery,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function deleteAccountApi(): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch('/api/v1/users/me', { method: 'DELETE' });
    return res.ok;
  } catch {
    return false;
  }
}

// ── Admin API ────────────────────────────────────────────────────────────────

export async function getAdminReportsApi(): Promise<ModerationReport[]> {
  if (!getAccessToken()) return [];
  try {
    const res = await apiFetch('/api/v1/admin/reports', { method: 'GET' });
    if (!res.ok) return [];
    const rows = await res.json();
    return rows.map((r: any) => ({
      id: r.id,
      reportedUserId: r.reported_user_id || '',
      reportedUserName: r.reported_user_name || r.reported_user_id || 'User',
      reporterId: r.reporter_id || '',
      reason: r.reason,
      details: r.details || '',
      status: r.status,
      createdAt: r.created_at,
    }));
  } catch {
    return [];
  }
}

export async function resolveReportApi(
  reportId: string,
  action: 'resolved_warned' | 'resolved_suspended' | 'dismissed'
): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch(`/api/v1/admin/reports/${encodeURIComponent(reportId)}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function suspendUserApi(userId: string): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch(`/api/v1/admin/users/${encodeURIComponent(userId)}/suspend`, {
      method: 'POST',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function unsuspendUserApi(userId: string): Promise<boolean> {
  if (!getAccessToken()) return false;
  try {
    const res = await apiFetch(`/api/v1/admin/users/${encodeURIComponent(userId)}/suspend`, {
      method: 'DELETE',
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getAdminUsersApi(query = ''): Promise<UserProfile[]> {
  if (!getAccessToken()) return [];
  try {
    const url = buildApiUrl('/api/v1/admin/users', {
      q: query.trim() || undefined,
      limit: 50,
    });
    const res = await apiFetch(url, { method: 'GET' });
    if (!res.ok) return [];
    const rows = await res.json();
    return rows.map((u: any) => ({
      id: u.id,
      displayName: u.display_name || u.username,
      category: 'Student' as const,
      headline: `@${u.username}`,
      bio: '',
      skills: [],
      interests: [],
      languages: [],
      connectionCount: 0,
      isVerified: Boolean(u.is_verified),
      isSuspended: Boolean(u.is_suspended),
      role: u.role === 'admin' ? 'admin' : 'member',
    }));
  } catch {
    return [];
  }
}

export async function getAdminMetricsApi(): Promise<PlatformMetrics | null> {
  if (!getAccessToken()) return null;
  try {
    const res = await apiFetch('/api/v1/admin/metrics', { method: 'GET' });
    if (!res.ok) return null;
    const m = await res.json();
    return {
      totalRegisteredUsers: m.total_users ?? 0,
      activeUsers24h: m.active_users_24h ?? m.total_users ?? 0,
      totalMatches: m.total_matches ?? 0,
      totalConversations: m.total_conversations ?? 0,
    };
  } catch {
    return null;
  }
}
