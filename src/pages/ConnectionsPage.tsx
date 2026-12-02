import React, { useState } from 'react';
import { Check, MessageSquare, UserMinus, X } from 'lucide-react';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { StateView } from '../components/ui/StateView';
import type { ConnectionRecord, UserProfile } from '../types/domain';

interface ConnectionsPageProps {
  connections: ConnectionRecord[];
  onAccept: (connectionId: string) => void;
  onRejectOrRemove: (connectionId: string) => void;
  onOpenProfile: (user: UserProfile) => void;
  onOpenChat: (user: UserProfile) => void;
  onExploreMatches: () => void;
}

export const ConnectionsPage: React.FC<ConnectionsPageProps> = ({
  connections,
  onAccept,
  onRejectOrRemove,
  onOpenProfile,
  onOpenChat,
  onExploreMatches,
}) => {
  const [tab, setTab] = useState<'accepted' | 'pending'>('accepted');

  const accepted = connections.filter((c) => c.status === 'accepted');
  const pending = connections.filter((c) => c.status !== 'accepted');
  const activeList = tab === 'accepted' ? accepted : pending;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Network</p>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] mt-1">
            Connections
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Accepted peers and pending connection invitations.
          </p>
        </div>

        <div className="inline-flex rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-subtle)] p-0.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setTab('accepted')}
            className={`px-3 h-8 rounded-md text-xs font-medium cursor-pointer ${
              tab === 'accepted'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Connected ({accepted.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('pending')}
            className={`px-3 h-8 rounded-md text-xs font-medium cursor-pointer ${
              tab === 'pending'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Requests ({pending.length})
          </button>
        </div>
      </div>

      {activeList.length === 0 ? (
        <StateView
          kind="empty"
          title={tab === 'accepted' ? 'No accepted connections yet' : 'No pending requests'}
          description={
            tab === 'accepted'
              ? 'Meet peers in Discover or Connect Live and send a connection request when conversations click.'
              : 'Incoming and outgoing connection requests will appear here.'
          }
          actionLabel="Open Connect Live"
          onAction={onExploreMatches}
        />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] overflow-hidden">
          {activeList.map((conn) => (
            <div
              key={conn.id}
              className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-[var(--bg-subtle)]/40"
            >
              <button
                type="button"
                onClick={() => onOpenProfile(conn.user)}
                className="flex items-center gap-3.5 min-w-0 text-left cursor-pointer"
              >
                <Avatar
                  name={conn.user.displayName}
                  src={conn.user.avatarUrl}
                  size="md"
                  online={conn.user.presenceStatus === 'ONLINE' || conn.user.presenceStatus === 'AVAILABLE'}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {conn.user.displayName}
                    </p>
                    <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                      {conn.user.category}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5">
                    {conn.user.headline || conn.user.category}
                    {conn.sharedTopic ? ` · Topic: ${conn.sharedTopic}` : ''}
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                {conn.status === 'accepted' ? (
                  <>
                    <Button
                      size="sm"
                      leftIcon={<MessageSquare className="w-3.5 h-3.5" />}
                      onClick={() => onOpenChat(conn.user)}
                    >
                      Message
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      title="Remove connection"
                      aria-label={`Remove ${conn.user.displayName}`}
                      onClick={() => onRejectOrRemove(conn.id)}
                    >
                      <UserMinus className="w-4 h-4" />
                    </Button>
                  </>
                ) : conn.status === 'pending_incoming' ? (
                  <>
                    <Button
                      size="sm"
                      leftIcon={<Check className="w-3.5 h-3.5" />}
                      onClick={() => onAccept(conn.id)}
                    >
                      Accept
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      leftIcon={<X className="w-3.5 h-3.5" />}
                      onClick={() => onRejectOrRemove(conn.id)}
                    >
                      Decline
                    </Button>
                  </>
                ) : (
                  <>
                    <span className="px-2.5 py-1 rounded-md text-xs bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                      Awaiting response
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onRejectOrRemove(conn.id)}
                    >
                      Cancel
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
