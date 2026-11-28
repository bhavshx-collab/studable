/**
 * Studable — Root Application
 *
 * Authentication & Session Management:
 * - On mount, verifies session via refreshApi() + GET /api/v1/auth/me.
 * - All private routes require a verified session and redirect to /login otherwise.
 * - Protected routes never render before session verification finishes.
 * - Real-time WebSockets (presence, matching, messaging) connect after authentication
 *   using short-lived single-use tickets and auto-reconnect on transient drops.
 * - Conversations & messages are keyed by their real PostgreSQL conversation UUID.
 */

import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { AppShell, AppRoute } from './components/layout/AppShell';
import {
  AudiencePreference,
  ChatMessage,
  OwnAccountSettings,
  UserProfile,
} from './types/domain';
import { LandingPage } from './pages/LandingPage';
import { AuthOnboardingPage } from './pages/AuthOnboardingPage';
import { DashboardPage, DashboardRightPanel } from './pages/DashboardPage';
import { ConnectLobbyPage } from './pages/ConnectLobbyPage';
import { ChatPage } from './pages/ChatPage';
import { ProfilePage } from './pages/ProfilePage';
import { ConnectionsPage } from './pages/ConnectionsPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { SettingsPage } from './pages/SettingsPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { StateView } from './components/ui/StateView';
import { BrowserRouter, useRouter } from './router/Router';
import { AdminGuard } from './router/AdminGuard';
import {
  getAccessToken,
  getMeFullApi,
  logoutApi,
  onSessionExpired,
  refreshApi,
  updateProfileApi,
} from './services/authApi';
import { getLiveOnlineCount, presenceWs } from './services/presenceService';
import { matchingWs } from './services/matchingService';
import {
  blockUserApi,
  endConversationApi,
  formatMessageTimestamp,
  getConversationMessagesApi,
  getConversationsApi,
  markConversationReadApi,
  messagingWs,
  reportUserApi,
  sendMessageApi,
} from './services/messagingService';

// ── Types ─────────────────────────────────────────────────────────────────────

type AuthStatus = 'pending' | 'authenticated' | 'unauthenticated';

const PRIVATE_ROUTES: AppRoute[] = [
  'dashboard',
  'discover',
  'connect',
  'connections',
  'messages',
  'notifications',
  'profile',
  'settings',
];

const VALID_APP_ROUTES: AppRoute[] = [...PRIVATE_ROUTES];

function generateClientMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cmsg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Reconcile incoming or server-fetched messages with local optimistic state.
 * Matches by server `id` OR `clientMessageId` so no duplicates appear.
 */
function upsertMessage(existing: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const byIdIdx = existing.findIndex((m) => m.id === incoming.id);
  if (byIdIdx >= 0) {
    const next = [...existing];
    next[byIdIdx] = { ...next[byIdIdx], ...incoming };
    return next;
  }

  if (incoming.clientMessageId) {
    const byClientIdx = existing.findIndex(
      (m) =>
        m.clientMessageId === incoming.clientMessageId ||
        m.id === incoming.clientMessageId
    );
    if (byClientIdx >= 0) {
      const next = [...existing];
      next[byClientIdx] = incoming;
      return next;
    }
  }

  return [...existing, incoming];
}

function mergeMessageHistory(
  existing: ChatMessage[],
  serverMessages: ChatMessage[]
): ChatMessage[] {
  let merged = [...serverMessages];
  // Preserve any pending/failed local optimistic messages not yet on server
  for (const localMsg of existing) {
    if (localMsg.status === 'sending' || localMsg.status === 'failed') {
      const alreadyPresent = merged.some((s) => s.id === localMsg.id);
      if (!alreadyPresent) {
        merged.push(localMsg);
      }
    }
  }
  return merged;
}

// ── Helpers / Guards ──────────────────────────────────────────────────────────

function AuthLoadingScreen() {
  return (
    <div className="min-h-screen bg-[#0B0D14] flex flex-col justify-center items-center gap-4 text-[#F5F6FA]">
      <div className="h-8 w-8 rounded-full border-2 border-[#7667F7] border-t-transparent animate-spin" />
      <p className="text-sm text-[#9299AC]">Verifying session…</p>
    </div>
  );
}

function Redirect({ to, replace = true }: { to: string; replace?: boolean }) {
  const { navigate } = useRouter();
  useEffect(() => {
    navigate(to, { replace });
  }, [navigate, to, replace]);
  return <AuthLoadingScreen />;
}

// ── Main App Routes ───────────────────────────────────────────────────────────

function AppRoutes() {
  const { pathname, searchParams, navigate } = useRouter();

  // ── Auth state ─────────────────────────────────────────────────────────────
  const [authStatus, setAuthStatus] = useState<AuthStatus>('pending');
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [accountSettings, setAccountSettings] = useState<OwnAccountSettings>({
    email: '',
    preferredAudience: 'Anyone',
    preferredLanguage: 'English',
    preferredTopics: [],
    defaultMatchingMode: 'interest',
    allowRandomDiscovery: true,
    showOnlineStatus: true,
    notifyConnectionRequests: true,
    notifyMessages: true,
  });

  // ── Messaging & Conversation State (keyed by real conversation UUID) ───────
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeChatPeer, setActiveChatPeer] = useState<UserProfile | null>(null);
  const [activeChatTopic, setActiveChatTopic] = useState('');
  const [messagesByConversation, setMessagesByConversation] = useState<
    Record<string, ChatMessage[]>
  >({});
  const [typingByConversation, setTypingByConversation] = useState<
    Record<string, boolean>
  >({});
  const [endedConversations, setEndedConversations] = useState<Record<string, boolean>>({});
  const [liveOnlineCount, setLiveOnlineCount] = useState<number | null>(null);

  // ── Navigation state ───────────────────────────────────────────────────────
  const [lobbyAudience, setLobbyAudience] = useState<AudiencePreference>('Anyone');
  const [lobbyTopic, setLobbyTopic] = useState('Building reliable real-world AI products');
  const [inspectedPeer, setInspectedPeer] = useState<UserProfile | null>(null);

  // Refs for real-time WebSocket event handlers (prevents stale closures)
  const currentUserRef = useRef<UserProfile | null>(null);
  currentUserRef.current = currentUser;
  const activeConversationIdRef = useRef<string | null>(null);
  activeConversationIdRef.current = activeConversationId;
  const pathnameRef = useRef<string>(pathname);
  pathnameRef.current = pathname;

  // ── WebSocket lifecycle helpers ────────────────────────────────────────────

  const connectRealTimeServices = useCallback(() => {
    presenceWs.connect();
    matchingWs.connect();
    messagingWs.connect();
  }, []);

  const disconnectRealTimeServices = useCallback(() => {
    presenceWs.disconnect();
    matchingWs.disconnect();
    messagingWs.disconnect();
  }, []);

  const syncConversationMessages = useCallback(async (conversationId: string) => {
    if (!conversationId) return;
    const msgs = await getConversationMessagesApi(conversationId);
    setMessagesByConversation((prev) => ({
      ...prev,
      [conversationId]: mergeMessageHistory(prev[conversationId] ?? [], msgs),
    }));
  }, []);

  const hydrateUser = useCallback(
    async (profile: UserProfile, settings?: OwnAccountSettings) => {
      setCurrentUser(profile);
      currentUserRef.current = profile;
      if (settings) {
        setAccountSettings(settings);
      }
      setAuthStatus('authenticated');
      connectRealTimeServices();

      getLiveOnlineCount().then((count) => {
        if (count !== null) setLiveOnlineCount(count);
      });

      // Restore active conversation & message history from PostgreSQL
      const convs = await getConversationsApi();
      const activeConv = convs.find((c) => c.status === 'active');

      if (activeConv) {
        setActiveConversationId(activeConv.id);
        activeConversationIdRef.current = activeConv.id;
        setActiveChatTopic(activeConv.topic || 'Matched Conversation');
        setEndedConversations((prev) => ({ ...prev, [activeConv.id]: false }));
        if (activeConv.peer) {
          setActiveChatPeer(activeConv.peer);
        }
        await syncConversationMessages(activeConv.id);
      }
    },
    [connectRealTimeServices, syncConversationMessages]
  );

  const clearAuthState = useCallback(() => {
    disconnectRealTimeServices();
    setCurrentUser(null);
    currentUserRef.current = null;
    setAuthStatus('unauthenticated');
    setMessagesByConversation({});
    setTypingByConversation({});
    setEndedConversations({});
    setActiveConversationId(null);
    activeConversationIdRef.current = null;
    setActiveChatPeer(null);
    setLiveOnlineCount(null);
  }, [disconnectRealTimeServices]);

  // ── Session restore + Global WS Subscriptions on Mount ────────────────────
  useEffect(() => {
    let mounted = true;

    const restoreSession = async () => {
      try {
        await refreshApi(); // single-flight cookie rotation -> sets in-memory access token
        const { profile, settings } = await getMeFullApi();
        if (!mounted) return;
        await hydrateUser(profile, settings);
      } catch {
        if (mounted) {
          setAuthStatus('unauthenticated');
          setCurrentUser(null);
        }
      }
    };

    restoreSession();

    const unsubSessionExpired = onSessionExpired(() => {
      if (mounted) {
        clearAuthState();
      }
    });

    const pollInterval = setInterval(() => {
      if (getAccessToken()) {
        getLiveOnlineCount().then((count) => {
          if (mounted && count !== null) setLiveOnlineCount(count);
        });
      }
    }, 30_000);

    // Real-time messaging WebSocket event handler
    const unsubMessaging = messagingWs.subscribe((evt) => {
      if (!mounted) return;

      if (evt.type === 'message.new' && evt.message) {
        const m = evt.message;
        const convId = evt.conversation_id || m.conversation_id;
        if (!convId) return;

        const chatMsg: ChatMessage = {
          id: m.id,
          conversationId: convId,
          senderId: m.sender_id || '',
          content: m.content,
          createdAt: formatMessageTimestamp(m.created_at),
          status: m.status || 'sent',
          clientMessageId: m.client_message_id,
        };

        setMessagesByConversation((prev) => ({
          ...prev,
          [convId]: upsertMessage(prev[convId] ?? [], chatMsg),
        }));

        // Clear typing indicator when peer sends a message
        if (m.sender_id !== currentUserRef.current?.id) {
          setTypingByConversation((prev) => ({ ...prev, [convId]: false }));
          // Acknowledge delivery & mark read if currently viewing this conversation
          messagingWs.markDelivered(convId, m.id);
          const onMessagesRoute =
            pathnameRef.current.replace(/^\//, '').toLowerCase() === 'messages';
          if (onMessagesRoute && activeConversationIdRef.current === convId) {
            messagingWs.markRead(convId);
          }
        }
      } else if (evt.type === 'message.sent' && evt.message) {
        const m = evt.message;
        const convId = evt.conversation_id || m.conversation_id;
        if (!convId) return;

        const ackMsg: ChatMessage = {
          id: m.id,
          conversationId: convId,
          senderId: m.sender_id || currentUserRef.current?.id || '',
          content: m.content,
          createdAt: formatMessageTimestamp(m.created_at),
          status: m.status || 'sent',
          clientMessageId: evt.client_message_id || m.client_message_id,
        };

        setMessagesByConversation((prev) => ({
          ...prev,
          [convId]: upsertMessage(prev[convId] ?? [], ackMsg),
        }));
      } else if (evt.type === 'message.delivered' && evt.conversation_id && evt.message_id) {
        const convId = evt.conversation_id;
        setMessagesByConversation((prev) => ({
          ...prev,
          [convId]: (prev[convId] ?? []).map((m) =>
            m.id === evt.message_id && m.status === 'sent'
              ? { ...m, status: 'delivered' }
              : m
          ),
        }));
      } else if (evt.type === 'message.read' && evt.conversation_id) {
        const convId = evt.conversation_id;
        const readerId = evt.reader_id;
        setMessagesByConversation((prev) => ({
          ...prev,
          [convId]: (prev[convId] ?? []).map((m) =>
            m.senderId !== readerId && m.status !== 'failed' && m.status !== 'sending'
              ? { ...m, status: 'read' }
              : m
          ),
        }));
      } else if (
        (evt.type === 'typing.start' || evt.type === 'typing.stop') &&
        evt.conversation_id
      ) {
        if (evt.user_id !== currentUserRef.current?.id) {
          setTypingByConversation((prev) => ({
            ...prev,
            [evt.conversation_id]: evt.type === 'typing.start',
          }));
        }
      } else if (evt.type === 'conversation.ended' && evt.conversation_id) {
        setEndedConversations((prev) => ({ ...prev, [evt.conversation_id]: true }));
        setTypingByConversation((prev) => ({ ...prev, [evt.conversation_id]: false }));
      } else if (
        evt.type === 'error' &&
        evt.code === 'SEND_FAILED' &&
        evt.conversation_id &&
        evt.client_message_id
      ) {
        const convId = evt.conversation_id;
        setMessagesByConversation((prev) => ({
          ...prev,
          [convId]: (prev[convId] ?? []).map((m) =>
            m.clientMessageId === evt.client_message_id ||
            m.id === evt.client_message_id
              ? { ...m, status: 'failed' }
              : m
          ),
        }));
      } else if (evt.type === 'auth.session_revoked') {
        clearAuthState();
      }
    });

    // Re-sync messages on WebSocket reconnect
    const unsubMsgConn = messagingWs.onConnectionChange((connected) => {
      if (mounted && connected && activeConversationIdRef.current) {
        syncConversationMessages(activeConversationIdRef.current);
      }
    });

    return () => {
      mounted = false;
      clearInterval(pollInterval);
      unsubSessionExpired();
      unsubMessaging();
      unsubMsgConn();
      disconnectRealTimeServices();
    };
  }, [clearAuthState, disconnectRealTimeServices, hydrateUser, syncConversationMessages]);

  // Sync messages & mark read whenever opening /messages on an active conversation
  useEffect(() => {
    const seg = pathname.replace(/^\//, '').toLowerCase();
    if (seg === 'messages' && activeConversationId && authStatus === 'authenticated') {
      syncConversationMessages(activeConversationId);
      if (!messagingWs.markRead(activeConversationId)) {
        markConversationReadApi(activeConversationId);
      }
    }
  }, [pathname, activeConversationId, authStatus, syncConversationMessages]);

  // ── Logout ────────────────────────────────────────────────────────────────
  const handleLogout = useCallback(async () => {
    disconnectRealTimeServices();
    await logoutApi().catch(() => {});
    clearAuthState();
    navigate('/', { replace: true });
  }, [clearAuthState, disconnectRealTimeServices, navigate]);

  // ── Computed route ─────────────────────────────────────────────────────────
  const currentRouteName = useMemo<AppRoute | null>(() => {
    const segment = pathname.replace(/^\//, '').toLowerCase();
    if (VALID_APP_ROUTES.includes(segment as AppRoute)) {
      return segment as AppRoute;
    }
    return null;
  }, [pathname]);

  // ── Navigation & Action helpers ────────────────────────────────────────────
  const openLobbyWith = (audience: AudiencePreference, topic?: string) => {
    setLobbyAudience(audience);
    if (topic) setLobbyTopic(topic);
    navigate('/connect');
  };

  const viewPeerProfile = (peer: UserProfile) => {
    setInspectedPeer(peer);
    navigate('/profile');
  };

  const handleEnterMatchedChat = useCallback(
    async (peer: UserProfile, topic: string, conversationId: string) => {
      setActiveConversationId(conversationId);
      activeConversationIdRef.current = conversationId;
      setActiveChatPeer(peer);
      setActiveChatTopic(topic);
      setEndedConversations((prev) => ({ ...prev, [conversationId]: false }));
      navigate('/messages');
      await syncConversationMessages(conversationId);
      messagingWs.markRead(conversationId);
    },
    [navigate, syncConversationMessages]
  );

  const handleBlockUser = (peer: UserProfile) => {
    blockUserApi(peer.id).catch(() => {});
    if (activeChatPeer?.id === peer.id) {
      if (activeConversationId) {
        setEndedConversations((prev) => ({ ...prev, [activeConversationId]: true }));
      }
      setActiveChatPeer(null);
      setActiveConversationId(null);
      navigate('/connect');
    }
  };

  const handleReportUser = (peer: UserProfile, reason: string, details = '') => {
    reportUserApi(peer.id, reason, details, activeConversationId || undefined).catch(
      () => {}
    );
  };

  const handleSendMessage = async (
    _peerId: string,
    content: string,
    retryClientMsgId?: string
  ) => {
    const convId = activeConversationIdRef.current;
    const uid = currentUserRef.current?.id;
    if (!convId || !uid) return;

    const clientMsgId = retryClientMsgId || generateClientMessageId();

    const optimisticMsg: ChatMessage = {
      id: clientMsgId,
      conversationId: convId,
      senderId: uid,
      content,
      createdAt: formatMessageTimestamp(),
      status: 'sending',
      clientMessageId: clientMsgId,
    };

    setMessagesByConversation((prev) => ({
      ...prev,
      [convId]: upsertMessage(prev[convId] ?? [], optimisticMsg),
    }));

    // Primary transport: WebSocket; Fallback: REST API when WS isn't open
    const sentOverWs = messagingWs.sendMessage(convId, content, clientMsgId);
    if (!sentOverWs) {
      // Ensure WS starts reconnecting for subsequent messages
      messagingWs.connect();
      const persisted = await sendMessageApi(convId, content, clientMsgId);
      setMessagesByConversation((prev) => ({
        ...prev,
        [convId]: persisted
          ? upsertMessage(prev[convId] ?? [], persisted)
          : (prev[convId] ?? []).map((m) =>
              m.clientMessageId === clientMsgId ? { ...m, status: 'failed' } : m
            ),
      }));
    }
  };

  const handleTypingChange = useCallback((isTyping: boolean) => {
    const convId = activeConversationIdRef.current;
    if (convId) {
      messagingWs.sendTyping(convId, isTyping);
    }
  }, []);

  // ── 1. Session verification in progress — block protected rendering ────────
  if (authStatus === 'pending') {
    return <AuthLoadingScreen />;
  }

  // ── 2. Public Landing Page ─────────────────────────────────────────────────
  if (pathname === '/' || pathname === '/home') {
    return (
      <LandingPage
        onStartConnecting={() => navigate('/register')}
        onLogin={() => navigate('/login')}
      />
    );
  }

  // ── 3. Auth & Onboarding Route ─────────────────────────────────────────────
  if (pathname === '/auth' || pathname === '/login' || pathname === '/register') {
    if (authStatus === 'authenticated') {
      return <Redirect to="/dashboard" replace />;
    }
    const isLogin = pathname === '/login' || searchParams.get('mode') === 'login';
    return (
      <AuthOnboardingPage
        initialMode={isLogin ? 'login' : 'register'}
        onBackToLanding={() => navigate('/')}
        onComplete={async (profile, email, settings) => {
          const nextSettings: OwnAccountSettings = settings ?? {
            ...accountSettings,
            email,
          };
          await hydrateUser(profile, nextSettings);
          navigate('/dashboard', { replace: true });
        }}
      />
    );
  }

  // ── 4. Admin Route ────────────────────────────────────────────────────────
  if (pathname === '/admin') {
    if (authStatus !== 'authenticated' || !currentUser) {
      return <Redirect to="/login" replace />;
    }
    return (
      <AdminGuard currentUser={currentUser} onNavigateHome={() => navigate('/')}>
        <AdminDashboardPage
          reports={[]}
          users={[]}
          onUpdateReportStatus={() => {}}
          onExitAdmin={() => navigate('/')}
        />
      </AdminGuard>
    );
  }

  // ── 5. Protected In-App Routes ─────────────────────────────────────────────
  if (currentRouteName) {
    if (authStatus !== 'authenticated' || !currentUser) {
      return <Redirect to="/login" replace />;
    }

    const activeMessages = activeConversationId
      ? messagesByConversation[activeConversationId] ?? []
      : [];

    return (
      <AppShell
        activeRoute={currentRouteName}
        onNavigate={(next) => {
          if (next === 'profile') setInspectedPeer(null);
          navigate(`/${next}`);
        }}
        currentUser={currentUser}
        unreadNotifications={0}
        rightPanel={
          currentRouteName === 'dashboard' ? (
            <DashboardRightPanel
              suggestedPeers={[]}
              onViewProfile={viewPeerProfile}
            />
          ) : undefined
        }
      >
        {currentRouteName === 'dashboard' && (
          <DashboardPage
            currentUser={currentUser}
            liveOnlineCount={liveOnlineCount}
            suggestedPeers={[]}
            recentConnections={[]}
            onStartRandomConnect={() => openLobbyWith('Anyone')}
            onExploreInterests={(topic) => openLobbyWith('Anyone', topic)}
            onFindProfessionals={() => openLobbyWith('Professionals')}
            onViewProfile={viewPeerProfile}
          />
        )}

        {(currentRouteName === 'connect' || currentRouteName === 'discover') && (
          <ConnectLobbyPage
            defaultAudience={lobbyAudience}
            defaultTopic={lobbyTopic}
            liveOnlineCount={liveOnlineCount}
            onEnterChat={handleEnterMatchedChat}
          />
        )}

        {currentRouteName === 'messages' &&
          (activeChatPeer && activeConversationId ? (
            <ChatPage
              peer={activeChatPeer}
              topic={activeChatTopic}
              conversationId={activeConversationId}
              currentUserId={currentUser.id}
              initialMessages={activeMessages}
              isConnected={false}
              isConnectionPending={false}
              isTyping={Boolean(typingByConversation[activeConversationId])}
              conversationEnded={Boolean(endedConversations[activeConversationId])}
              onSendMessage={handleSendMessage}
              onRetryMessage={(failedMsg) =>
                handleSendMessage(
                  activeChatPeer.id,
                  failedMsg.content,
                  failedMsg.clientMessageId || failedMsg.id
                )
              }
              onTypingChange={handleTypingChange}
              onRequestConnection={() => {}}
              onBlockUser={handleBlockUser}
              onReportUser={handleReportUser}
              onViewPeerProfile={viewPeerProfile}
              onSkipToLobby={() => navigate('/connect')}
              onEndConversation={() => {
                const convId = activeConversationId;
                if (convId) {
                  setEndedConversations((prev) => ({ ...prev, [convId]: true }));
                  endConversationApi(convId).catch(() => {});
                }
              }}
            />
          ) : (
            <StateView
              kind="empty"
              title="No active conversation"
              description="Enter the connection lobby to match with someone and start a 1-on-1 text chat."
              actionLabel="Go to Connect Lobby"
              onAction={() => navigate('/connect')}
            />
          ))}

        {currentRouteName === 'connections' && (
          <ConnectionsPage
            connections={[]}
            onAccept={() => {}}
            onRejectOrRemove={() => {}}
            onOpenProfile={viewPeerProfile}
            onOpenChat={(peer) => {
              setActiveChatPeer(peer);
              setActiveChatTopic('Direct Connection');
              navigate('/messages');
            }}
            onExploreMatches={() => navigate('/connect')}
          />
        )}

        {currentRouteName === 'notifications' && (
          <NotificationsPage
            notifications={[]}
            onMarkAllRead={() => {}}
            onOpenNotification={() => {}}
          />
        )}

        {currentRouteName === 'profile' && (
          <ProfilePage
            profile={inspectedPeer ?? currentUser}
            isOwnProfile={!inspectedPeer || inspectedPeer.id === currentUser.id}
            isConnected={false}
            isPending={false}
            onEditProfile={() => navigate('/settings')}
            onConnect={() => {}}
            onBlock={handleBlockUser}
            onReport={(peer, reason) => handleReportUser(peer, reason)}
            onMessage={() => {
              if (inspectedPeer && activeChatPeer?.id === inspectedPeer.id && activeConversationId) {
                navigate('/messages');
              } else {
                navigate('/connect');
              }
            }}
          />
        )}

        {currentRouteName === 'settings' && (
          <SettingsPage
            profile={currentUser}
            settings={accountSettings}
            blockedUsers={[]}
            onSaveProfileAndSettings={async (updatedProfile, updatedSettings) => {
              const { profile, settings } = await updateProfileApi({
                display_name: updatedProfile.displayName,
                category: updatedProfile.category,
                headline: updatedProfile.headline,
                bio: updatedProfile.bio,
                preferred_audience: updatedSettings.preferredAudience,
                preferred_language: updatedSettings.preferredLanguage,
                default_matching_mode: updatedSettings.defaultMatchingMode,
                allow_random_discovery: updatedSettings.allowRandomDiscovery,
                show_online_status: updatedSettings.showOnlineStatus,
                notify_connection_requests: updatedSettings.notifyConnectionRequests,
                notify_messages: updatedSettings.notifyMessages,
              });
              setCurrentUser(profile);
              currentUserRef.current = profile;
              setAccountSettings(settings);
            }}
            onUnblockUser={() => {}}
            onLogout={handleLogout}
          />
        )}
      </AppShell>
    );
  }

  // ── 6. 404 Fallback ────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-[#0B0D14] flex flex-col justify-center items-center px-4 py-12 text-[#F5F6FA]">
      <StateView
        kind="empty"
        title="Page Not Found"
        description={`The route "${pathname}" does not exist on Studable.`}
        actionLabel="Go to Home"
        onAction={() => navigate('/')}
      />
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

export default App;
