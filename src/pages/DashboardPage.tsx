import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Compass,
  MessageSquare,
  Radio,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  UserCheck,
} from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { POPULAR_TOPICS } from '../constants/appContent';
import { useRouter } from '../router/Router';
import { discoverUsersApi } from '../services/discoverService';
import {
  BackendConversation,
  formatMessageTimestamp,
  getConversationsApi,
} from '../services/messagingService';
import type {
  ConnectionRecord,
  DiscoverUserProfile,
  UserProfile,
} from '../types/domain';

interface DashboardPageProps {
  currentUser: UserProfile;
  liveOnlineCount: number | null;
  suggestedPeers: UserProfile[];
  recentConnections: ConnectionRecord[];
  onStartRandomConnect: () => void;
  onExploreInterests: (topic?: string) => void;
  onFindProfessionals: () => void;
  onViewProfile: (peer: UserProfile) => void;
}

function getTimeGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  currentUser,
  liveOnlineCount,
  recentConnections,
  onStartRandomConnect,
  onExploreInterests,
  onFindProfessionals,
  onViewProfile,
}) => {
  const { navigate } = useRouter();
  const firstName = currentUser.displayName.split(/\s+/)[0] || 'there';

  const [discoverPeers, setDiscoverPeers] = useState<DiscoverUserProfile[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(true);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<BackendConversation[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(true);
  const [activityTab, setActivityTab] = useState<'conversations' | 'connections'>('conversations');

  const loadDiscoverPeers = useCallback(
    async (signal?: AbortSignal) => {
      setDiscoverLoading(true);
      setDiscoverError(null);
      try {
        const res = await discoverUsersApi({ page: 1, limit: 4 }, signal);
        if (!signal?.aborted) {
          setDiscoverPeers(res.items.filter((u) => u.id !== currentUser.id));
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setDiscoverError(
          err instanceof Error ? err.message : 'Unable to load community members.'
        );
      } finally {
        if (!signal?.aborted) {
          setDiscoverLoading(false);
        }
      }
    },
    [currentUser.id]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDiscoverPeers(controller.signal);
    return () => controller.abort();
  }, [loadDiscoverPeers]);

  useEffect(() => {
    let active = true;
    setConversationsLoading(true);
    getConversationsApi()
      .then((rows) => {
        if (active) {
          setConversations(Array.isArray(rows) ? rows : []);
        }
      })
      .finally(() => {
        if (active) setConversationsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const conversationsWithPeers = conversations.filter((c) => Boolean(c.peer));

  return (
    <div className="space-y-10 font-inter">
      {/* 1. Personalized Editorial Greeting */}
      <header className="border-b border-[var(--editorial-border)] pb-6 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
            Your Space · {currentUser.category}
          </p>
          <h1 className="font-swiss font-semibold text-3xl sm:text-4xl tracking-[-0.03em] text-[var(--editorial-ink)] leading-[1.08]">
            {getTimeGreeting()},{' '}
            <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
              {firstName}.
            </span>
          </h1>
          <p className="text-sm text-[var(--editorial-ink-muted)] max-w-xl">
            {currentUser.headline || 'Ready for an open conversation whenever you are.'}
          </p>
        </div>

        <div className="inline-flex items-center gap-2 self-start sm:self-auto px-3 py-1.5 border border-[var(--editorial-border)] bg-[var(--editorial-surface)] text-xs font-swiss text-[var(--editorial-ink-muted)]">
          <span
            className={`w-2 h-2 rounded-full ${
              liveOnlineCount !== null ? 'bg-emerald-500' : 'bg-[var(--editorial-ink-subtle)]'
            }`}
          />
          {liveOnlineCount !== null ? (
            <span>
              <strong className="text-[var(--editorial-ink)] font-semibold tabular-nums">
                {liveOnlineCount}
              </strong>{' '}
              {liveOnlineCount === 1 ? 'person' : 'people'} online now
            </span>
          ) : (
            <span>Checking availability...</span>
          )}
        </div>
      </header>

      {/* 2. Prominent Start Connecting Invitation (Asymmetric Editorial Spread) */}
      <section className="border border-[var(--editorial-border)] bg-[var(--editorial-surface)] grid grid-cols-1 lg:grid-cols-12">
        <div className="lg:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-5 border-b lg:border-b-0 lg:border-r border-[var(--editorial-border)]">
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-2 text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-cobalt)]">
              <Radio className="w-3.5 h-3.5" />
              01 / Live Conversation
            </div>
            <h2 className="font-swiss font-semibold text-2xl sm:text-[28px] leading-[1.12] tracking-[-0.025em] text-[var(--editorial-ink)]">
              Step into a real one-on-one conversation{' '}
              <span className="font-editorial italic font-normal text-[var(--editorial-cobalt)]">
                right now.
              </span>
            </h2>
            <p className="text-sm leading-[1.65] text-[var(--editorial-ink-muted)] max-w-lg">
              Choose text chat, voice call, or video call—either spontaneously at random or paired
              around something you genuinely want to discuss.
            </p>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={onStartRandomConnect}
              className="group px-6 h-11 bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white font-swiss font-medium text-sm tracking-[-0.01em] inline-flex items-center gap-2.5 cursor-pointer active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)]"
            >
              Start Connecting
              <ArrowRight className="w-4 h-4 transition-transform duration-150 group-hover:translate-x-0.5" />
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 divide-y divide-[var(--editorial-border)] flex flex-col justify-center bg-[var(--editorial-bg)]">
          <button
            type="button"
            onClick={onStartRandomConnect}
            className="w-full p-5 text-left hover:bg-[var(--editorial-surface)]/70 transition-colors flex items-center justify-between gap-4 cursor-pointer group"
          >
            <div>
              <p className="font-swiss font-semibold text-sm text-[var(--editorial-ink)]">
                Random conversation
              </p>
              <p className="text-xs text-[var(--editorial-ink-muted)] mt-0.5">
                Meet someone new with an open mind
              </p>
            </div>
            <ArrowUpRight className="w-4 h-4 text-[var(--editorial-ink-subtle)] group-hover:text-[var(--editorial-cobalt)] shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onExploreInterests()}
            className="w-full p-5 text-left hover:bg-[var(--editorial-surface)]/70 transition-colors flex items-center justify-between gap-4 cursor-pointer group"
          >
            <div>
              <p className="font-swiss font-semibold text-sm text-[var(--editorial-ink)]">
                Shared interests
              </p>
              <p className="text-xs text-[var(--editorial-ink-muted)] mt-0.5">
                Match around topics and disciplines you care about
              </p>
            </div>
            <ArrowUpRight className="w-4 h-4 text-[var(--editorial-ink-subtle)] group-hover:text-[var(--editorial-cobalt)] shrink-0" />
          </button>

          <button
            type="button"
            onClick={onFindProfessionals}
            className="w-full p-5 text-left hover:bg-[var(--editorial-surface)]/70 transition-colors flex items-center justify-between gap-4 cursor-pointer group"
          >
            <div>
              <p className="font-swiss font-semibold text-sm text-[var(--editorial-ink)]">
                Talk with professionals
              </p>
              <p className="text-xs text-[var(--editorial-ink-muted)] mt-0.5">
                Ask career questions or compare craft in the field
              </p>
            </div>
            <ArrowUpRight className="w-4 h-4 text-[var(--editorial-ink-subtle)] group-hover:text-[var(--editorial-cobalt)] shrink-0" />
          </button>
        </div>
      </section>

      {/* 3. Discover People & Professionals (Real DB Directory Sample) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--editorial-border)] pb-3">
          <div>
            <p className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
              02 / Discover People
            </p>
            <h2 className="font-swiss font-semibold text-xl text-[var(--editorial-ink)] mt-1">
              Students &amp; professionals you can reach out to
            </h2>
          </div>

          <button
            type="button"
            onClick={() => navigate('/discover')}
            className="inline-flex items-center gap-1.5 text-xs font-swiss font-medium text-[var(--editorial-cobalt)] hover:underline cursor-pointer"
          >
            <Compass className="w-3.5 h-3.5" />
            Browse all in Discover
          </button>
        </div>

        {discoverLoading ? (
          <div className="border border-[var(--editorial-border)] divide-y divide-[var(--editorial-border)]">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="p-4 flex items-center gap-4 animate-pulse">
                <div className="w-10 h-10 rounded-full bg-[var(--editorial-surface)]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-40 bg-[var(--editorial-surface)]" />
                  <div className="h-3 w-64 bg-[var(--editorial-surface)]" />
                </div>
              </div>
            ))}
          </div>
        ) : discoverError ? (
          <div className="border border-[var(--editorial-border)] bg-[var(--editorial-surface)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-[var(--editorial-ink-muted)]">{discoverError}</p>
            <button
              type="button"
              onClick={() => void loadDiscoverPeers()}
              className="px-3.5 h-8 border border-[var(--editorial-border-strong)] text-xs font-swiss font-medium inline-flex items-center gap-1.5 text-[var(--editorial-ink)] cursor-pointer self-start"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Try again
            </button>
          </div>
        ) : discoverPeers.length === 0 ? (
          <div className="border border-dashed border-[var(--editorial-border-strong)] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <p className="text-sm text-[var(--editorial-ink-muted)]">
              No visible directory members matched right now. Explore Discover with filters or try
              Connect Live.
            </p>
            <button
              type="button"
              onClick={() => navigate('/discover')}
              className="px-4 h-9 border border-[var(--editorial-border-strong)] text-xs font-swiss font-medium text-[var(--editorial-ink)] hover:border-[var(--editorial-cobalt)] cursor-pointer shrink-0"
            >
              Open Discover
            </button>
          </div>
        ) : (
          <div className="border border-[var(--editorial-border)] divide-y divide-[var(--editorial-border)]">
            {discoverPeers.map((person) => {
              const isOnline =
                person.presenceStatus === 'ONLINE' ||
                person.presenceStatus === 'AVAILABLE' ||
                person.presenceStatus === 'MATCHING';
              const highlights = [...(person.interests || []), ...(person.skills || [])].slice(
                0,
                3
              );

              return (
                <div
                  key={person.id}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[var(--editorial-surface)]/45 transition-colors"
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <Avatar
                      name={person.displayName}
                      src={person.avatarUrl}
                      size="md"
                      online={isOnline}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-swiss font-semibold text-sm text-[var(--editorial-ink)] truncate">
                          {person.displayName}
                        </h3>
                        <span className="px-2 py-0.5 text-[11px] font-swiss bg-[var(--editorial-surface)] text-[var(--editorial-ink-muted)] border border-[var(--editorial-border)]">
                          {person.category}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--editorial-ink-muted)] truncate">
                        {person.headline || person.category}
                      </p>
                      {highlights.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {highlights.map((tag) => (
                            <span
                              key={tag}
                              className="text-[11px] text-[var(--editorial-ink-subtle)] after:content-['·'] after:ml-1.5 last:after:content-none"
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onViewProfile(person)}
                    className="self-start sm:self-center px-3.5 h-8 border border-[var(--editorial-border-strong)] hover:border-[var(--editorial-cobalt)] hover:text-[var(--editorial-cobalt)] text-xs font-swiss font-medium text-[var(--editorial-ink)] cursor-pointer shrink-0"
                  >
                    View profile
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. Asymmetric Split: Conversation Topics Index + Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Conversation Topics Editorial List */}
        <section className="lg:col-span-6 space-y-3">
          <div className="border-b border-[var(--editorial-border)] pb-3">
            <p className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
              03 / Conversation Prompts
            </p>
            <h2 className="font-swiss font-semibold text-xl text-[var(--editorial-ink)] mt-1">
              Topics to spark a conversation
            </h2>
          </div>

          <div className="divide-y divide-[var(--editorial-border)] border-b border-[var(--editorial-border)]">
            {POPULAR_TOPICS.map((topic, idx) => (
              <button
                key={topic}
                type="button"
                onClick={() => onExploreInterests(topic)}
                className="w-full py-3.5 flex items-center justify-between gap-4 text-left hover:bg-[var(--editorial-surface)]/45 px-2 -mx-2 transition-colors cursor-pointer group"
              >
                <div className="flex items-baseline gap-3.5 min-w-0">
                  <span className="font-editorial italic text-xl text-[var(--editorial-cobalt)] shrink-0">
                    0{idx + 1}
                  </span>
                  <span className="text-sm font-medium text-[var(--editorial-ink)] group-hover:text-[var(--editorial-cobalt)] truncate">
                    {topic}
                  </span>
                </div>
                <ArrowRight className="w-3.5 h-3.5 text-[var(--editorial-ink-subtle)] group-hover:text-[var(--editorial-cobalt)] group-hover:translate-x-0.5 transition-transform shrink-0" />
              </button>
            ))}
          </div>
        </section>

        {/* Recent Conversations & Connections (Real Data) */}
        <section className="lg:col-span-6 space-y-3">
          <div className="border-b border-[var(--editorial-border)] pb-3 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-swiss uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
                04 / Your Circle
              </p>
              <h2 className="font-swiss font-semibold text-xl text-[var(--editorial-ink)] mt-1">
                Recent people &amp; chats
              </h2>
            </div>

            <div className="inline-flex border border-[var(--editorial-border)]">
              <button
                type="button"
                onClick={() => setActivityTab('conversations')}
                className={`px-2.5 h-7 text-[11px] font-swiss font-medium cursor-pointer ${
                  activityTab === 'conversations'
                    ? 'bg-[var(--editorial-ink)] text-[var(--editorial-bg)]'
                    : 'text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)]'
                }`}
              >
                Chats ({conversationsWithPeers.length})
              </button>
              <button
                type="button"
                onClick={() => setActivityTab('connections')}
                className={`px-2.5 h-7 text-[11px] font-swiss font-medium cursor-pointer ${
                  activityTab === 'connections'
                    ? 'bg-[var(--editorial-ink)] text-[var(--editorial-bg)]'
                    : 'text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)]'
                }`}
              >
                Connections ({recentConnections.length})
              </button>
            </div>
          </div>

          {activityTab === 'conversations' ? (
            conversationsLoading ? (
              <div className="border border-[var(--editorial-border)] p-5 space-y-3 animate-pulse">
                <div className="h-4 w-44 bg-[var(--editorial-surface)]" />
                <div className="h-4 w-56 bg-[var(--editorial-surface)]" />
              </div>
            ) : conversationsWithPeers.length === 0 ? (
              <div className="border border-dashed border-[var(--editorial-border-strong)] p-6 space-y-3">
                <div className="flex items-center gap-2 text-sm font-swiss font-medium text-[var(--editorial-ink)]">
                  <MessageSquare className="w-4 h-4 text-[var(--editorial-cobalt)]" />
                  No conversations yet
                </div>
                <p className="text-xs text-[var(--editorial-ink-muted)] leading-relaxed">
                  Once you join a match or message someone you&apos;ve connected with, your recent
                  conversations will appear here.
                </p>
                <button
                  type="button"
                  onClick={onStartRandomConnect}
                  className="text-xs font-swiss font-medium text-[var(--editorial-cobalt)] hover:underline cursor-pointer"
                >
                  Start your first conversation →
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[var(--editorial-border)] border border-[var(--editorial-border)]">
                {conversationsWithPeers.slice(0, 5).map((conv) => (
                  <div
                    key={conv.id}
                    className="p-3.5 flex items-center justify-between gap-3 hover:bg-[var(--editorial-surface)]/45"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        name={conv.peer!.displayName}
                        src={conv.peer!.avatarUrl}
                        size="sm"
                        online={
                          conv.peer!.presenceStatus === 'ONLINE' ||
                          conv.peer!.presenceStatus === 'AVAILABLE'
                        }
                      />
                      <div className="min-w-0">
                        <p className="font-swiss text-sm font-semibold text-[var(--editorial-ink)] truncate">
                          {conv.peer!.displayName}
                        </p>
                        <p className="text-xs text-[var(--editorial-ink-muted)] truncate">
                          {conv.topic || '1-on-1 conversation'} ·{' '}
                          {formatMessageTimestamp(conv.created_at)}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onViewProfile(conv.peer!)}
                      className="text-xs font-swiss font-medium text-[var(--editorial-cobalt)] hover:underline cursor-pointer shrink-0"
                    >
                      Profile
                    </button>
                  </div>
                ))}
              </div>
            )
          ) : recentConnections.length === 0 ? (
            <div className="border border-dashed border-[var(--editorial-border-strong)] p-6 space-y-3">
              <div className="flex items-center gap-2 text-sm font-swiss font-medium text-[var(--editorial-ink)]">
                <UserCheck className="w-4 h-4 text-[var(--editorial-cobalt)]" />
                No connections yet
              </div>
              <p className="text-xs text-[var(--editorial-ink-muted)] leading-relaxed">
                Send a connection request after a great conversation or invite peers directly from
                Discover.
              </p>
              <button
                type="button"
                onClick={() => navigate('/discover')}
                className="text-xs font-swiss font-medium text-[var(--editorial-cobalt)] hover:underline cursor-pointer"
              >
                Explore Discover →
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[var(--editorial-border)] border border-[var(--editorial-border)]">
              {recentConnections.slice(0, 5).map((conn) => (
                <div
                  key={conn.id}
                  className="p-3.5 flex items-center justify-between gap-3 hover:bg-[var(--editorial-surface)]/45"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar
                      name={conn.user.displayName}
                      src={conn.user.avatarUrl}
                      size="sm"
                      online={
                        conn.user.presenceStatus === 'ONLINE' ||
                        conn.user.presenceStatus === 'AVAILABLE'
                      }
                    />
                    <div className="min-w-0">
                      <p className="font-swiss text-sm font-semibold text-[var(--editorial-ink)] truncate">
                        {conn.user.displayName}
                      </p>
                      <p className="text-xs text-[var(--editorial-ink-muted)] truncate">
                        {conn.sharedTopic || conn.user.headline || conn.user.category}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onViewProfile(conn.user)}
                    className="text-xs font-swiss font-medium text-[var(--editorial-cobalt)] hover:underline cursor-pointer shrink-0"
                  >
                    View
                  </button>
                </div>
              ))}
              <div className="px-3.5 py-2.5 bg-[var(--editorial-surface)]/50 text-right">
                <button
                  type="button"
                  onClick={() => navigate('/connections')}
                  className="text-xs font-swiss font-medium text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] cursor-pointer"
                >
                  See all connections →
                </button>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

interface DashboardRightPanelProps {
  suggestedPeers: UserProfile[];
  onViewProfile: (peer: UserProfile) => void;
}

export const DashboardRightPanel: React.FC<DashboardRightPanelProps> = ({
  suggestedPeers,
  onViewProfile,
}) => {
  const { navigate } = useRouter();

  return (
    <div className="space-y-6 font-inter">
      {suggestedPeers.length > 0 && (
        <div className="border-t border-[var(--editorial-border)] pt-4 space-y-3">
          <h3 className="text-[11px] font-swiss font-semibold uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
            People online
          </h3>
          <div className="space-y-3">
            {suggestedPeers.slice(0, 4).map((peer) => (
              <button
                key={peer.id}
                type="button"
                onClick={() => onViewProfile(peer)}
                className="w-full flex items-center gap-2.5 text-left hover:opacity-80 cursor-pointer"
              >
                <Avatar name={peer.displayName} src={peer.avatarUrl} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="font-swiss text-xs font-semibold text-[var(--editorial-ink)] truncate">
                    {peer.displayName}
                  </p>
                  <p className="text-[11px] text-[var(--editorial-ink-subtle)] truncate">
                    {peer.headline || peer.category}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Human Comfort & Safety Reminders */}
      <div className="border border-[var(--editorial-border)] bg-[var(--editorial-surface)] p-5 space-y-4">
        <div className="flex items-center gap-2 text-xs font-swiss font-semibold uppercase tracking-[0.1em] text-[var(--editorial-ink)]">
          <Shield className="w-3.5 h-3.5 text-[var(--editorial-cobalt)]" />
          Always on your terms
        </div>

        <ul className="space-y-2.5 text-xs text-[var(--editorial-ink-muted)] leading-relaxed">
          <li>Both people review the topic and accept before a live conversation begins.</li>
          <li>Preview your microphone and camera beforehand, or switch to text anytime.</li>
          <li>You can step away, block someone, or share a report straight from any chat.</li>
        </ul>

        <div className="pt-3 border-t border-[var(--editorial-border)] flex flex-col gap-2">
          <button
            type="button"
            onClick={() => navigate('/settings')}
            className="inline-flex items-center gap-2 text-xs font-swiss font-medium text-[var(--editorial-ink)] hover:text-[var(--editorial-cobalt)] cursor-pointer text-left"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Manage privacy &amp; matching settings
          </button>
        </div>
      </div>
    </div>
  );
};
