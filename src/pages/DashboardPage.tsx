import React from 'react';
import {
  ArrowUpRight,
  Compass,
  MessageSquare,
  Radio,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { POPULAR_TOPICS } from '../constants/appContent';
import type { ConnectionRecord, UserProfile } from '../types/domain';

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

export const DashboardPage: React.FC<DashboardPageProps> = ({
  currentUser,
  liveOnlineCount,
  recentConnections,
  onStartRandomConnect,
  onExploreInterests,
  onFindProfessionals,
  onViewProfile,
}) => {
  const firstName = currentUser.displayName.split(/\s+/)[0] || 'there';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Overview</p>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] mt-1">
            Welcome back, {firstName}
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            {currentUser.headline || `${currentUser.category} on Studable`}
          </p>
        </div>

        <div className="inline-flex items-center gap-2 self-start sm:self-auto px-3 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-secondary)]">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span className="tabular-nums text-[var(--text-primary)] font-semibold">
            {liveOnlineCount ?? '—'}
          </span>
          <span>online now</span>
        </div>
      </div>

      {/* Primary Action Strip */}
      <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-xs)] p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5 max-w-xl">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)]">
              <Radio className="w-3.5 h-3.5" />
              Live 1-on-1 Sessions
            </div>
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Meet someone worth talking to right now
            </h2>
            <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
              Match instantly in text chat, voice call, or video call—either completely at random
              or guided by shared topics.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <Button onClick={onStartRandomConnect} leftIcon={<Radio className="w-4 h-4" />}>
              Start Live Match
            </Button>
            <Button
              variant="outline"
              onClick={() => onExploreInterests()}
              leftIcon={<Compass className="w-4 h-4" />}
            >
              Interest Match
            </Button>
            <Button variant="ghost" onClick={onFindProfessionals}>
              Meet Professionals
            </Button>
          </div>
        </div>
      </section>

      {/* Active Conversation Topics */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Conversation prompts
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              Jump straight into Connect Live pre-filled with a focused topic.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] overflow-hidden">
          {POPULAR_TOPICS.map((topic) => (
            <button
              key={topic}
              type="button"
              onClick={() => onExploreInterests(topic)}
              className="w-full px-4 py-3 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-subtle)] cursor-pointer group"
            >
              <div className="flex items-center gap-3 min-w-0">
                <MessageSquare className="w-4 h-4 text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0" />
                <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                  {topic}
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] group-hover:text-[var(--accent)] shrink-0">
                Match topic
                <ArrowUpRight className="w-3.5 h-3.5" />
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Recent Connections */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Recent connections
            </h2>
            <p className="text-xs text-[var(--text-secondary)] mt-0.5">
              People you have mutually connected with after conversations or via Discover.
            </p>
          </div>
          <span className="text-xs font-mono text-[var(--text-muted)] tabular-nums">
            {recentConnections.length} total
          </span>
        </div>

        {recentConnections.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface)] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] flex items-center justify-center shrink-0">
                <Users className="w-4 h-4 text-[var(--text-secondary)]" />
              </div>
              <div>
                <p className="text-sm font-medium text-[var(--text-primary)]">
                  No accepted connections yet
                </p>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Send a connection request during a session or browse peers in Discover.
                </p>
              </div>
            </div>
            <Button size="sm" variant="outline" onClick={onStartRandomConnect}>
              Start matching
            </Button>
          </div>
        ) : (
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] overflow-hidden">
            {recentConnections.slice(0, 6).map((conn) => (
              <div
                key={conn.id}
                className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[var(--bg-subtle)]/60"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    name={conn.user.displayName}
                    src={conn.user.avatarUrl}
                    size="md"
                    online={conn.user.presenceStatus === 'ONLINE' || conn.user.presenceStatus === 'AVAILABLE'}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {conn.user.displayName}
                    </p>
                    <p className="text-xs text-[var(--text-secondary)] truncate">
                      {conn.user.headline || conn.user.category}
                      {conn.sharedTopic ? ` · ${conn.sharedTopic}` : ''}
                    </p>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => onViewProfile(conn.user)}>
                  View
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>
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
  return (
    <div className="space-y-4">
      {suggestedPeers.length > 0 && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Active Peers
          </h3>
          <div className="space-y-3">
            {suggestedPeers.slice(0, 4).map((peer) => (
              <button
                key={peer.id}
                type="button"
                onClick={() => onViewProfile(peer)}
                className="w-full flex items-center gap-2.5 text-left hover:opacity-85 cursor-pointer"
              >
                <Avatar name={peer.displayName} src={peer.avatarUrl} size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
                    {peer.displayName}
                  </p>
                  <p className="text-[11px] text-[var(--text-muted)] truncate">
                    {peer.headline || peer.category}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <ShieldCheck className="w-4 h-4 text-[var(--success)]" />
          Session etiquette
        </div>
        <ul className="space-y-2 text-xs text-[var(--text-secondary)] leading-relaxed">
          <li>• Matches require mutual confirmation before chat or media starts.</li>
          <li>• Check your camera and mic inside Connect Live before queuing.</li>
          <li>• You can skip, end, or report &amp; block at any point.</li>
        </ul>
      </div>
    </div>
  );
};
