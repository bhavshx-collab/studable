import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  MessageSquare,
  Radio,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { StateView } from '../components/ui/StateView';
import { INTEREST_OPTIONS } from '../constants/appContent';
import {
  DiscoverAudienceFilter,
  DiscoverAvailabilityFilter,
  discoverUsersApi,
} from '../services/discoverService';
import type {
  ConnectionRecord,
  DiscoverConnectionState,
  DiscoverUserProfile,
  DiscoverUsersResult,
  UserProfile,
} from '../types/domain';

interface DiscoverPageProps {
  connections: ConnectionRecord[];
  blockedUserIds: string[];
  liveOnlineCount: number | null;
  onViewProfile: (peer: UserProfile) => void;
  onRequestConnection: (peer: UserProfile) => Promise<void> | void;
  onAcceptConnection: (connectionId: string) => Promise<void> | void;
  onOpenChat: (peer: UserProfile) => Promise<void> | void;
  onOpenConnectLobby: () => void;
}

const PAGE_LIMIT = 12;

export const DiscoverPage: React.FC<DiscoverPageProps> = ({
  connections,
  blockedUserIds,
  liveOnlineCount,
  onViewProfile,
  onRequestConnection,
  onAcceptConnection,
  onOpenChat,
  onOpenConnectLobby,
}) => {
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [audience, setAudience] = useState<DiscoverAudienceFilter>('all');
  const [availability, setAvailability] = useState<DiscoverAvailabilityFilter>('all');
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [page, setPage] = useState(1);

  const [result, setResult] = useState<DiscoverUsersResult>({
    items: [],
    total: 0,
    page: 1,
    limit: PAGE_LIMIT,
    totalPages: 0,
    hasNext: false,
    hasPrev: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingActionUserId, setPendingActionUserId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 280);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadUsers = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const data = await discoverUsersApi(
          {
            q: debouncedQuery || undefined,
            audience,
            availability,
            interests: selectedInterests,
            page,
            limit: PAGE_LIMIT,
          },
          signal
        );
        if (!signal?.aborted) {
          setResult(data);
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load directory.');
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [audience, availability, debouncedQuery, page, selectedInterests]
  );

  useEffect(() => {
    const controller = new AbortController();
    loadUsers(controller.signal);
    return () => controller.abort();
  }, [loadUsers]);

  const connectionLookup = useMemo(() => {
    const map = new Map<string, ConnectionRecord>();
    for (const c of connections) {
      map.set(c.user.id, c);
    }
    return map;
  }, [connections]);

  const visibleItems = useMemo(
    () => result.items.filter((u) => !blockedUserIds.includes(u.id)),
    [blockedUserIds, result.items]
  );

  const toggleInterest = (tag: string) => {
    setPage(1);
    setSelectedInterests((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag]
    );
  };

  const resetFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setAudience('all');
    setAvailability('all');
    setSelectedInterests([]);
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(debouncedQuery) ||
    audience !== 'all' ||
    availability !== 'all' ||
    selectedInterests.length > 0;

  const resolveState = (
    user: DiscoverUserProfile
  ): { status: DiscoverConnectionState; connectionId?: string } => {
    const live = connectionLookup.get(user.id);
    if (live) {
      return { status: live.status, connectionId: live.id };
    }
    return {
      status: user.connectionStatus ?? 'none',
      connectionId: user.connectionId,
    };
  };

  const renderConnectionAction = (user: DiscoverUserProfile) => {
    const { status, connectionId } = resolveState(user);
    const busy = pendingActionUserId === user.id;

    if (status === 'accepted') {
      return (
        <Button
          size="sm"
          variant="secondary"
          loading={busy}
          leftIcon={<MessageSquare className="w-3.5 h-3.5" />}
          onClick={async () => {
            setPendingActionUserId(user.id);
            try {
              await onOpenChat(user);
            } finally {
              setPendingActionUserId(null);
            }
          }}
        >
          Message
        </Button>
      );
    }

    if (status === 'pending_incoming' && connectionId) {
      return (
        <Button
          size="sm"
          loading={busy}
          leftIcon={<CheckCircle2 className="w-3.5 h-3.5" />}
          onClick={async () => {
            setPendingActionUserId(user.id);
            try {
              await onAcceptConnection(connectionId);
            } finally {
              setPendingActionUserId(null);
            }
          }}
        >
          Accept
        </Button>
      );
    }

    if (status === 'pending_outgoing') {
      return (
        <Button size="sm" variant="ghost" disabled leftIcon={<Clock className="w-3.5 h-3.5" />}>
          Requested
        </Button>
      );
    }

    return (
      <Button
        size="sm"
        loading={busy}
        leftIcon={<UserPlus className="w-3.5 h-3.5" />}
        onClick={async () => {
          setPendingActionUserId(user.id);
          try {
            await onRequestConnection(user);
          } finally {
            setPendingActionUserId(null);
          }
        }}
      >
        Connect
      </Button>
    );
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Directory</p>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] mt-1">
            Discover peers
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Search verified students, founders, engineers, and mentors by skills or shared interests.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)]">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            <span className="font-semibold text-[var(--text-primary)] tabular-nums">
              {liveOnlineCount ?? '—'}
            </span>
            live
          </span>
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Radio className="w-3.5 h-3.5" />}
            onClick={onOpenConnectLobby}
          >
            Connect Live
          </Button>
        </div>
      </div>

      {/* Unified Filter Bar */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 space-y-3">
        <div className="flex flex-col md:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search name, role, skill, or topic..."
              className="w-full h-9 pl-9 pr-8 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[var(--accent)]"
            />
            {searchInput && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchInput('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Audience Segmented Control */}
          <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-0.5 shrink-0">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'students', label: 'Students' },
                { id: 'professionals', label: 'Professionals' },
              ] as { id: DiscoverAudienceFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setAudience(opt.id);
                  setPage(1);
                }}
                className={`px-3 h-8 rounded-md text-xs font-medium cursor-pointer ${
                  audience === opt.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Availability filter"
            value={availability}
            onChange={(e) => {
              setAvailability(e.target.value as DiscoverAvailabilityFilter);
              setPage(1);
            }}
            className="h-9 px-3 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]"
          >
            <option value="all">Any availability</option>
            <option value="online">Online now</option>
            <option value="available">Available to connect</option>
          </select>
        </div>

        {/* Interests strip */}
        <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => {
              setSelectedInterests([]);
              setPage(1);
            }}
            className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border cursor-pointer ${
              selectedInterests.length === 0
                ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            All topics
          </button>
          {INTEREST_OPTIONS.map((tag) => {
            const active = selectedInterests.includes(tag);
            return (
              <button
                key={tag}
                type="button"
                onClick={() => toggleInterest(tag)}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap border cursor-pointer ${
                  active
                    ? 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)]'
                    : 'bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tag}
              </button>
            );
          })}
        </div>
      </div>

      {/* Results Area */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-44 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 animate-pulse space-y-3"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-[var(--bg-subtle)]" />
                <div className="space-y-2 flex-1">
                  <div className="h-3.5 w-32 rounded bg-[var(--bg-subtle)]" />
                  <div className="h-3 w-48 rounded bg-[var(--bg-subtle)]" />
                </div>
              </div>
              <div className="h-3 w-full rounded bg-[var(--bg-subtle)]" />
              <div className="h-3 w-2/3 rounded bg-[var(--bg-subtle)]" />
            </div>
          ))}
        </div>
      ) : error ? (
        <StateView
          kind="error"
          title="Could not load directory"
          description={error}
          actionLabel="Try again"
          onAction={() => loadUsers()}
        />
      ) : visibleItems.length === 0 ? (
        <StateView
          kind="no_users"
          title={hasActiveFilters ? 'No peers match those filters' : 'No registered peers visible right now'}
          description={
            hasActiveFilters
              ? 'Try widening your search keywords or clearing a topic filter.'
              : 'Be the first to join Connect Live right now or check back as new members register.'
          }
          actionLabel={hasActiveFilters ? 'Reset filters' : 'Open Connect Live'}
          onAction={hasActiveFilters ? resetFilters : onOpenConnectLobby}
        />
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>
              Showing <strong className="text-[var(--text-primary)] tabular-nums">{visibleItems.length}</strong> of{' '}
              <strong className="text-[var(--text-primary)] tabular-nums">{result.total}</strong> members
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="text-[var(--accent)] hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleItems.map((user) => {
              const isOnline =
                user.presenceStatus === 'ONLINE' ||
                user.presenceStatus === 'AVAILABLE' ||
                user.presenceStatus === 'MATCHING';
              const combinedTags = [
                ...(user.skills || []).slice(0, 3),
                ...(user.interests || []).slice(0, 2),
              ].slice(0, 4);

              return (
                <article
                  key={user.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 flex flex-col justify-between gap-4 hover:border-[var(--border-strong)] transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          name={user.displayName}
                          src={user.avatarUrl}
                          size="md"
                          online={isOnline}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                              {user.displayName}
                            </h3>
                            {user.isVerified && (
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-[var(--accent)] shrink-0"
                                aria-label="Verified member"
                              />
                            )}
                          </div>
                          <p className="text-xs text-[var(--text-secondary)] truncate">
                            {user.headline || user.category}
                          </p>
                        </div>
                      </div>

                      <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)] shrink-0">
                        {user.category}
                      </span>
                    </div>

                    {user.bio && (
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed line-clamp-2">
                        {user.bio}
                      </p>
                    )}

                    {combinedTags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {combinedTags.map((tag) => (
                          <span
                            key={tag}
                            className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onViewProfile(user)}
                    >
                      View Profile
                    </Button>
                    {renderConnectionAction(user)}
                  </div>
                </article>
              );
            })}
          </div>

          {result.totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 border-t border-[var(--border-subtle)]">
              <span className="text-xs text-[var(--text-muted)] tabular-nums">
                Page {result.page} of {result.totalPages}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!result.hasPrev}
                  leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!result.hasNext}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
