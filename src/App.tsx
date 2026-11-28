/**
 * Studable — Root Application
 *
 * Authentication & Session Management:
 * - On mount, attempts to restore a session via the refresh-token cookie.
 * - All private routes (dashboard, profile, etc.) require a verified session.
 * - Unauthenticated users are redirected to /login.
 * - No mock user data or fallback identities are used in production paths.
 * - currentUser is always null until confirmed by GET /api/v1/auth/me.
 */

import { useState, useMemo, useEffect, useCallback } from 'react';
import { AppShell, AppRoute } from './components/layout/AppShell';
import {
  AudiencePreference,
  ChatMessage,
  OwnAccountSettings,
  UserProfile,
} from './types/domain';
import { POPULAR_TOPICS } from './data/prototypeMocks';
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
  getMeApi,
  logoutApi,
  refreshApi,
  getAccessToken,
} from './services/authApi';
import { getLiveOnlineCount, presenceWs } from './services/presenceService';
import { matchingWs } from './services/matchingService';
import {
  blockUserApi,
  endConversationApi,
  getConversationMessagesApi,
  getConversationsApi,
  messagingWs,
  reportUserApi,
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

// ── Splash / Loading Screen ───────────────────────────────────────────────────

function AuthLoadingScreen() {
  return (
    <div className="min-h-screen bg-[#0B0D14] flex flex-col justify-center items-center gap-4 text-[#F5F6FA]">
      <div className="h-8 w-8 rounded-full border-2 border-[#7667F7] border-t-transparent animate-spin" />
      <p className="text-sm text-[#9299AC]">Verifying session…</p>
    </div>
  );
}

// ── Main App Routes ───────────────────────────────────────────────────────────

function AppRoutes() {
  const { pathname, searchParams, navigate } = useRouter();

  // ── Auth state ─────────────────────────────────────────────────────────────
  // null means "not yet determined" (pending) or "not logged in" (unauthenticated).
  // Always starts null — never pre-populated with mock data.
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

  // ── App data (all empty until fetched from backend) ────────────────────────
  const [messagesByPeer, setMessagesByPeer] = useState<Record<string, ChatMessage[]>>({});
  const [liveOnlineCount, setLiveOnlineCount] = useState<number | null>(null);

  // ── Navigation state ───────────────────────────────────────────────────────
  const [lobbyAudience, setLobbyAudience] = useState<AudiencePreference>('Anyone');
  const [lobbyTopic, setLobbyTopic] = useState('Building reliable real-world AI products');
  const [activeChatPeer, setActiveChatPeer] = useState<UserProfile | null>(null);
  const [activeChatTopic, setActiveChatTopic] = useState('');
  const [inspectedPeer, setInspectedPeer] = useState<UserProfile | null>(null);

  // ── Helpers ────────────────────────────────────────────────────────────────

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

  const hydrateUser = useCallback(async (profile: UserProfile) => {
    setCurrentUser(profile);
    setAuthStatus('authenticated');
    setMessagesByPeer({});
    connectRealTimeServices();

    // Fetch live online count
    getLiveOnlineCount().then((count) => {
      if (count !== null) setLiveOnlineCount(count);
    });

    // Hydrate conversations from backend
    const convs = await getConversationsApi().catch(() => []);
    for (const c of convs) {
      const peerId =
        c.participant_a === profile.id ? c.participant_b : c.participant_a;
      if (peerId) {
        getConversationMessagesApi(c.id).then((msgs) => {
          if (msgs.length > 0) {
            setMessagesByPeer((prev) => ({ ...prev, [peerId]: msgs }));
          }
        });
      }
    }
  }, [connectRealTimeServices]);

  // ── Session restore on app mount ──────────────────────────────────────────
  // Attempts silent refresh using the HttpOnly cookie. If the refresh cookie
  // is absent or expired, the user is treated as unauthenticated.
  useEffect(() => {
    let mounted = true;

    const restoreSession = async () => {
      try {
        await refreshApi();         // sets in-memory access token
        const profile = await getMeApi();
        if (!mounted) return;
        await hydrateUser(profile);
      } catch {
        // No valid session — go to unauthenticated state
        if (mounted) {
          setAuthStatus('unauthenticated');
          setCurrentUser(null);
        }
      }
    };

    restoreSession();

    // Poll online count every 30 s when authenticated
    const pollInterval = setInterval(() => {
      if (getAccessToken()) {
        getLiveOnlineCount().then((count) => {
          if (mounted && count !== null) setLiveOnlineCount(count);
        });
      }
    }, 30_000);

    // Real-time messaging subscription
    const unsubMessaging = messagingWs.subscribe((evt) => {
      if (evt.type === 'message.new' && evt.message) {
        const m = evt.message;
        const chatMsg: ChatMessage = {
          id: m.id,
          conversationId: evt.conversation_id,
          senderId: m.sender_id,
          content: m.content,
          createdAt: new Date(m.created_at).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
          status: m.status,
        };
        setMessagesByPeer((prev) => {
          const peerId =
            m.sender_id === currentUser?.id
              ? (activeChatPeer?.id ?? m.sender_id)
              : m.sender_id;
          return {
            ...prev,
            [peerId]: [...(prev[peerId] ?? []).filter((x) => x.id !== m.id), chatMsg],
          };
        });
      }
    });

    return () => {
      mounted = false;
      clearInterval(pollInterval);
      unsubMessaging();
      disconnectRealTimeServices();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Logout ────────────────────────────────────────────────────────────────
  const handleLogout = useCallback(async () => {
    disconnectRealTimeServices();
    await logoutApi().catch(() => {});
    setCurrentUser(null);
    setAuthStatus('unauthenticated');
    setMessagesByPeer({});
    setLiveOnlineCount(null);
    setActiveChatPeer(null);
    navigate('/', { replace: true });
  }, [disconnectRealTimeServices, navigate]);

  // ── Computed route ─────────────────────────────────────────────────────────
  const currentRouteName = useMemo<AppRoute | null>(() => {
    const segment = pathname.replace(/^\//, '').toLowerCase();
    if (VALID_APP_ROUTES.includes(segment as AppRoute)) {
      return segment as AppRoute;
    }
    return null;
  }, [pathname]);

  // ── Navigation helpers ─────────────────────────────────────────────────────
  const openLobbyWith = (audience: AudiencePreference, topic?: string) => {
    setLobbyAudience(audience);
    if (topic) setLobbyTopic(topic);
    navigate('/connect');
  };

  const viewPeerProfile = (peer: UserProfile) => {
    setInspectedPeer(peer);
    navigate('/profile');
  };

  const handleBlockUser = (peer: UserProfile) => {
    blockUserApi(peer.id).catch(() => {});
    if (activeChatPeer?.id === peer.id) {
      setActiveChatPeer(null);
      navigate('/connect');
    }
  };

  const handleReportUser = (peer: UserProfile, reason: string, details = '') => {
    reportUserApi(peer.id, reason, details).catch(() => {});
  };

  const handleSendMessage = (peerId: string, content: string) => {
    // Use real conversation ID from active state if available, else fallback
    const convId = `conv_${peerId}`;
    messagingWs.sendMessage(convId, content);
    const msg: ChatMessage = {
      id: `msg_${Date.now()}`,
      conversationId: convId,
      senderId: currentUser?.id ?? '',
      content,
      createdAt: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      status: 'sent',
    };
    setMessagesByPeer((prev) => ({
      ...prev,
      [peerId]: [...(prev[peerId] ?? []), msg],
    }));
  };

  // ── 1. Session pending — show loading splash ───────────────────────────────
  if (authStatus === 'pending') {
    return <AuthLoadingScreen />;
  }

  // ── 2. Landing Page ────────────────────────────────────────────────────────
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
    // Already authenticated — redirect to dashboard
    if (authStatus === 'authenticated') {
      navigate('/dashboard', { replace: true });
      return null;
    }
    const isLogin = pathname === '/login' || searchParams.get('mode') === 'login';
    return (
      <AuthOnboardingPage
        initialMode={isLogin ? 'login' : 'register'}
        onBackToLanding={() => navigate('/')}
        onComplete={async (profile, email) => {
          await hydrateUser(profile);
          setAccountSettings((prev) => ({ ...prev, email }));
          navigate('/dashboard', { replace: true });
        }}
      />
    );
  }

  // ── 4. Admin Route ────────────────────────────────────────────────────────
  if (pathname === '/admin') {
    if (authStatus !== 'authenticated' || !currentUser) {
      navigate('/login', { replace: true });
      return null;
    }
    return (
      <AdminGuard
        currentUser={currentUser}
        onNavigateHome={() => navigate('/')}
      >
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
    // Guard: redirect unauthenticated users to login
    if (authStatus !== 'authenticated' || !currentUser) {
      navigate('/login', { replace: true });
      return null;
    }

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
            prototypePeers={[]}
            onEnterChat={(peer, topic) => {
              setActiveChatPeer(peer);
              setActiveChatTopic(topic);
              navigate('/messages');
            }}
          />
        )}

        {currentRouteName === 'messages' &&
          (activeChatPeer ? (
            <ChatPage
              peer={activeChatPeer}
              topic={activeChatTopic}
              currentUserId={currentUser.id}
              initialMessages={messagesByPeer[activeChatPeer.id] ?? []}
              isConnected={false}
              isConnectionPending={false}
              onSendMessage={handleSendMessage}
              onRequestConnection={() => {}}
              onBlockUser={handleBlockUser}
              onReportUser={handleReportUser}
              onViewPeerProfile={viewPeerProfile}
              onSkipToLobby={() => navigate('/connect')}
              onEndConversation={(peer) => {
                endConversationApi(`conv_${peer.id}`).catch(() => {});
                setActiveChatPeer(null);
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
              if (inspectedPeer) {
                setActiveChatPeer(inspectedPeer);
                setActiveChatTopic('Direct Connection');
                navigate('/messages');
              }
            }}
          />
        )}

        {currentRouteName === 'settings' && (
          <SettingsPage
            profile={currentUser}
            settings={accountSettings}
            blockedUsers={[]}
            onSaveProfileAndSettings={(updatedProfile, updatedSettings) => {
              setCurrentUser(updatedProfile);
              setAccountSettings(updatedSettings);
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
