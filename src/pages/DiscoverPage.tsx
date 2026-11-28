import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Compass,
  MessageSquare,
  Search,
  Sparkles,
  UserPlus,
  X,
} from 'lucide-react';
import {
  ConnectionRecord,
  DiscoverUserProfile,
  InterestTag,
  UserProfile,
} from '../types/domain';
import { INTEREST_OPTIONS } from '../constants/appContent';
import {
  DiscoverAudienceFilter,
  DiscoverAvailabilityFilter,
  discoverUsersApi,
} from '../services/discoverService';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { StateView } from '../components/ui/StateView';

interface DiscoverPageProps {
  connections: ConnectionRecord[];
  blockedUserIds?: string[];
  liveOnlineCount: number | null;
  onViewProfile: (user: UserProfile) => void;
  onRequestConnection: (user: UserProfile) => Promise<void>;
  onAcceptConnection: (connectionId: string) => Promise<void>;
  onOpenChat: (user: UserProfile) => Promise<void>;
  onOpenConnectLobby: () => void;
}

const PAGE_SIZE = 12;

export const DiscoverPage: React.FC<DiscoverPageProps> = ({
  connections,
  blockedUserIds = [],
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
  const [selectedInterests, setSelectedInterests] = useState<InterestTag[]>([]);
  const [page, setPage] = useState(1);

  const [users, setUsers] = useState<DiscoverUserProfile[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [hasNext, setHasNext] = useState(false);
  const [hasPrev, setHasPrev] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  // Debounce search query smoothly
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const load = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await discoverUsersApi(
          {
            q: debouncedQuery,
            audience,
            interests: selectedInterests,
            availability,
            page,
            limit: PAGE_SIZE,
          },
          controller.signal
        );
        if (!active) return;
        setUsers(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
        setHasNext(res.hasNext);
        setHasPrev(res.hasPrev);
      } catch (err) {
        if (!active || (err instanceof Error && err.name === 'AbortError')) {
          return;
        }
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load members right now.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
      controller.abort();
    };
  }, [debouncedQuery, audience, availability, selectedInterests, page, reloadNonce]);

  const toggleInterest = useCallback((tag: InterestTag) => {
    setSelectedInterests((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
    setPage(1);
  }, []);

  const hasActiveFilters =
    Boolean(searchInput.trim()) ||
    audience !== 'all' ||
    availability !== 'all' ||
    selectedInterests.length > 0;

  const handleResetFilters = useCallback(() => {
    setSearchInput('');
    setDebouncedQuery('');
    setAudience('all');
    setAvailability('all');
    setSelectedInterests([]);
    setPage(1);
  }, []);

  const handleRequestClick = async (user: UserProfile) => {
    setBusyUserId(user.id);
    try {
      await onRequestConnection(user);
    } finally {
      setBusyUserId(null);
    }
  };

  const handleAcceptClick = async (userId: string, connectionId: string) => {
    setBusyUserId(userId);
    try {
      await onAcceptConnection(connectionId);
    } finally {
      setBusyUserId(null);
    }
  };

  const visibleUsers = users.filter((u) => !blockedUserIds.includes(u.id));
  const rangeStart = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const rangeEnd = Math.min(page * PAGE_SIZE, total);

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-white/[0.07]">
        <div>
          <p className="text-xs font-medium text-[#36B9E9] mb-1 inline-flex items-center gap-1.5">
            <Compass className="h-3.5 w-3.5" />
            Community Directory
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight">
            Discover People
          </h1>
          <p className="text-sm text-[#9299AC] mt-1">
            Search verified students, working professionals, entrepreneurs, and mentors by skills, interests, and availability.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {liveOnlineCount !== null && (
            <span className="text-xs text-[#9299AC] tabular-nums hidden md:inline">
              {liveOnlineCount} online
            </span>
          )}
          <Button variant="outline" size="sm" onClick={onOpenConnectLobby}>
            <Sparkles className="h-3.5 w-3.5 text-[#7667F7]" />
            Live Connect Lobby
          </Button>
        </div>
      </div>

      {/* Search & Filters */}
      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row gap-3">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="h-4 w-4 text-[#9299AC] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by name, role, skills, or interests..."
              aria-label="Search Studable members"
              className="w-full h-11 pl-10 pr-10 rounded-xl bg-[#0B0D14] border border-white/10 text-sm text-[#F5F6FA] placeholder:text-[#9299AC]/60 focus:outline-none focus:border-[#7667F7]"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 text-[#9299AC] hover:text-[#F5F6FA] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {/* Audience Filter */}
          <div
            className="inline-flex p-1 rounded-xl bg-[#0B0D14] border border-white/[0.08] shrink-0"
            role="group"
            aria-label="Filter by role"
          >
            {(
              [
                { id: 'all', label: 'All Members' },
                { id: 'students', label: 'Students' },
                { id: 'professionals', label: 'Professionals' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setAudience(opt.id);
                  setPage(1);
                }}
                className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition ${
                  audience === opt.id
                    ? 'bg-[#7667F7] text-[#F5F6FA]'
                    : 'text-[#9299AC] hover:text-[#F5F6FA]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Availability Filter */}
          <div
            className="inline-flex p-1 rounded-xl bg-[#0B0D14] border border-white/[0.08] shrink-0"
            role="group"
            aria-label="Filter by availability"
          >
            {(
              [
                { id: 'all', label: 'Any Status' },
                { id: 'online', label: 'Online' },
                { id: 'available', label: 'Available' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => {
                  setAvailability(opt.id);
                  setPage(1);
                }}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition ${
                  availability === opt.id
                    ? 'bg-[#30C48D]/20 text-[#30C48D] border border-[#30C48D]/35'
                    : 'text-[#9299AC] hover:text-[#F5F6FA] border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Interests Filter Chips */}
        <div className="space-y-2 pt-1 border-t border-white/[0.06]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#9299AC]">
              Filter by Interests
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs text-[#36B9E9] hover:underline cursor-pointer"
              >
                Reset Filters
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {INTEREST_OPTIONS.map((tag) => {
              const selected = selectedInterests.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleInterest(tag)}
                  className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium border transition cursor-pointer ${
                    selected
                      ? 'bg-[#7667F7]/20 border-[#7667F7] text-[#F5F6FA]'
                      : 'bg-[#111522] border-white/[0.07] text-[#9299AC] hover:text-[#F5F6FA]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
        </div>
      </Card>

      {/* Results Area */}
      {loading ? (
        <div className="py-8">
          <StateView
            kind="loading"
            title="Discovering Studable members..."
            description="Fetching profiles, skills, and live privacy-respected availability."
          />
        </div>
      ) : error ? (
        <div className="py-8">
          <StateView
            kind="error"
            title="Could not load directory"
            description={error}
            actionLabel="Retry"
            onAction={() => setReloadNonce((n) => n + 1)}
          />
        </div>
      ) : visibleUsers.length === 0 ? (
        <div className="py-8">
          <StateView
            kind="no_users"
            title="No matching members found"
            description={
              hasActiveFilters
                ? 'No profiles matched your current search or filters. Try adjusting your search terms or clearing filters.'
                : 'No additional members are visible right now. Invite peers or try the Live Connect Lobby.'
            }
            actionLabel={hasActiveFilters ? 'Reset Filters' : 'Open Connect Lobby'}
            onAction={hasActiveFilters ? handleResetFilters : onOpenConnectLobby}
          />
        </div>
      ) : (
        <>
          <div className="flex items-center justify-between text-xs text-[#9299AC] tabular-nums">
            <span>
              Showing {rangeStart}–{rangeEnd} of {total}{' '}
              {total === 1 ? 'member' : 'members'}
            </span>
            {totalPages > 1 && (
              <span>
                Page {page} of {totalPages}
              </span>
            )}
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {visibleUsers.map((user) => {
              const liveConn = connections.find((c) => c.user.id === user.id);
              const connStatus = liveConn?.status ?? user.connectionStatus ?? 'none';
              const connId = liveConn?.id ?? user.connectionId;
              const isVisibleOnline =
                Boolean(user.presenceStatus) && user.presenceStatus !== 'OFFLINE';
              const isAvailable = user.presenceStatus === 'AVAILABLE';

              return (
                <Card
                  key={user.id}
                  className="flex flex-col justify-between gap-4 p-5"
                >
                  <div className="space-y-3">
                    {/* Profile Card Header */}
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onViewProfile(user)}
                        className="flex items-start gap-3.5 min-w-0 text-left cursor-pointer group"
                      >
                        <Avatar
                          name={user.displayName}
                          src={user.avatarUrl}
                          size="md"
                          online={isVisibleOnline ? true : undefined}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h2 className="text-sm font-semibold text-[#F5F6FA] group-hover:text-[#7667F7] transition-colors truncate">
                              {user.displayName}
                            </h2>
                            {user.isVerified && (
                              <CheckCircle2
                                className="h-3.5 w-3.5 text-[#30C48D] shrink-0"
                                aria-label="Verified profile"
                              />
                            )}
                          </div>
                          <p className="text-xs text-[#9299AC] truncate mt-0.5">
                            {user.category}
                            {user.headline ? ` · ${user.headline}` : ''}
                          </p>
                        </div>
                      </button>

                      {isVisibleOnline && (
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-full border shrink-0 ${
                            isAvailable
                              ? 'bg-[#30C48D]/15 border-[#30C48D]/30 text-[#30C48D]'
                              : 'bg-[#36B9E9]/15 border-[#36B9E9]/30 text-[#36B9E9]'
                          }`}
                        >
                          {isAvailable ? 'Available' : 'Online'}
                        </span>
                      )}
                    </div>

                    {/* Bio */}
                    <p className="text-xs text-[#C7CCD9] leading-relaxed line-clamp-2 min-h-[2.25rem]">
                      {user.bio?.trim()
                        ? user.bio
                        : 'Open to meaningful conversations and collaboration on Studable.'}
                    </p>

                    {/* Skills & Interests */}
                    <div className="space-y-2">
                      {user.skills && user.skills.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {user.skills.slice(0, 4).map((skill) => (
                            <span
                              key={skill}
                              className="px-2 py-0.5 rounded-md bg-[#111522] border border-white/[0.08] text-[11px] text-[#F5F6FA]"
                            >
                              {skill}
                            </span>
                          ))}
                          {user.skills.length > 4 && (
                            <span className="px-1.5 py-0.5 text-[11px] text-[#9299AC]">
                              +{user.skills.length - 4} more
                            </span>
                          )}
                        </div>
                      )}

                      {user.interests && user.interests.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {user.interests.slice(0, 4).map((interest) => (
                            <span
                              key={interest}
                              className="px-2 py-0.5 rounded-md bg-[#7667F7]/12 border border-[#7667F7]/25 text-[11px] text-[#B7B0FB]"
                            >
                              {interest}
                            </span>
                          ))}
                          {user.interests.length > 4 && (
                            <span className="px-1.5 py-0.5 text-[11px] text-[#9299AC]">
                              +{user.interests.length - 4}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Actions */}
                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-white/[0.06] flex-wrap">
                    <span className="text-xs text-[#9299AC] tabular-nums">
                      {user.connectionCount}{' '}
                      {user.connectionCount === 1 ? 'connection' : 'connections'}
                    </span>

                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => onViewProfile(user)}
                      >
                        View Profile
                      </Button>

                      {connStatus === 'accepted' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => onOpenChat(user)}
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                          Message
                        </Button>
                      ) : connStatus === 'pending_outgoing' ? (
                        <Button size="sm" variant="outline" disabled>
                          <Clock className="h-3.5 w-3.5" />
                          Pending
                        </Button>
                      ) : connStatus === 'pending_incoming' && connId ? (
                        <Button
                          size="sm"
                          loading={busyUserId === user.id}
                          onClick={() => handleAcceptClick(user.id, connId)}
                        >
                          <Check className="h-3.5 w-3.5" />
                          Accept
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          loading={busyUserId === user.id}
                          onClick={() => handleRequestClick(user)}
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          Request Connection
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!hasPrev || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-4 w-4" />
                Previous
              </Button>
              <span className="text-xs text-[#9299AC] tabular-nums">
                Page {page} of {totalPages}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={!hasNext || loading}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
