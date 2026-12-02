import React from 'react';
import {
  Bell,
  CheckCheck,
  MessageSquare,
  ShieldAlert,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { Button } from '../components/ui/Button';
import { StateView } from '../components/ui/StateView';
import type { AppNotification } from '../types/domain';

interface NotificationsPageProps {
  notifications: AppNotification[];
  onMarkAllRead: () => void;
  onOpenNotification: (notification: AppNotification) => void;
}

function getNotificationIcon(type: AppNotification['type']) {
  switch (type) {
    case 'connection_request':
      return <UserPlus className="w-4 h-4 text-[var(--accent)]" />;
    case 'connection_accepted':
      return <UserCheck className="w-4 h-4 text-[var(--success)]" />;
    case 'new_message':
      return <MessageSquare className="w-4 h-4 text-[var(--accent)]" />;
    case 'moderation':
      return <ShieldAlert className="w-4 h-4 text-[var(--warning)]" />;
    default:
      return <Bell className="w-4 h-4 text-[var(--text-secondary)]" />;
  }
}

export const NotificationsPage: React.FC<NotificationsPageProps> = ({
  notifications,
  onMarkAllRead,
  onOpenNotification,
}) => {
  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--border-subtle)] pb-5">
        <div>
          <p className="text-xs font-medium text-[var(--text-muted)]">Activity</p>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] mt-1">
            Notifications
          </h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1">
            Connection invitations, replies, and account updates.
          </p>
        </div>

        {unreadCount > 0 && (
          <Button
            size="sm"
            variant="outline"
            leftIcon={<CheckCheck className="w-3.5 h-3.5" />}
            onClick={onMarkAllRead}
          >
            Mark all read ({unreadCount})
          </Button>
        )}
      </div>

      {notifications.length === 0 ? (
        <StateView
          kind="empty"
          title="All caught up"
          description="New connection requests, accepted invitations, and unread message alerts will appear here."
        />
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)] overflow-hidden">
          {notifications.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenNotification(item)}
              className={`w-full px-4 sm:px-5 py-4 flex items-start gap-3.5 text-left hover:bg-[var(--bg-subtle)]/50 cursor-pointer ${
                !item.read ? 'bg-[var(--accent-soft)]/35' : ''
              }`}
            >
              <div className="w-8 h-8 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-center shrink-0 mt-0.5">
                {getNotificationIcon(item.type)}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                    {item.title}
                  </p>
                  <span className="text-[11px] text-[var(--text-muted)] shrink-0">
                    {item.timestamp}
                  </span>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5 leading-relaxed">
                  {item.description}
                </p>
              </div>

              {!item.read && (
                <span
                  className="w-2 h-2 rounded-full bg-[var(--accent)] mt-2 shrink-0"
                  aria-label="Unread"
                />
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
