import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserX,
} from 'lucide-react';
import { StudableLogo } from '../components/brand/StudableLogo';
import { Avatar } from '../components/ui/Avatar';
import { Button } from '../components/ui/Button';
import { StateView } from '../components/ui/StateView';
import {
  getAdminMetricsApi,
  getAdminReportsApi,
  getAdminUsersApi,
  resolveReportApi,
  suspendUserApi,
  unsuspendUserApi,
} from '../services/messagingService';
import type { ModerationReport, PlatformMetrics, UserProfile } from '../types/domain';

interface AdminDashboardPageProps {
  onExitAdmin: () => void;
}

export const AdminDashboardPage: React.FC<AdminDashboardPageProps> = ({ onExitAdmin }) => {
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [reports, setReports] = useState<ModerationReport[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'reports' | 'users'>('reports');

  const loadData = useCallback(async (query = userQuery) => {
    setLoading(true);
    const [m, r, u] = await Promise.all([
      getAdminMetricsApi(),
      getAdminReportsApi(),
      getAdminUsersApi(query),
    ]);
    setMetrics(m);
    setReports(r);
    setUsers(u);
    setLoading(false);
  }, [userQuery]);

  useEffect(() => {
    void loadData('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleResolve = async (
    reportId: string,
    action: 'resolved_warned' | 'resolved_suspended' | 'dismissed'
  ) => {
    const ok = await resolveReportApi(reportId, action);
    if (ok) {
      setReports((prev) =>
        prev.map((r) => (r.id === reportId ? { ...r, status: action } : r))
      );
      if (action === 'resolved_suspended') {
        void loadData();
      }
    }
  };

  const handleToggleSuspend = async (user: UserProfile) => {
    const ok = user.isSuspended
      ? await unsuspendUserApi(user.id)
      : await suspendUserApi(user.id);
    if (ok) {
      setUsers((prev) =>
        prev.map((u) => (u.id === user.id ? { ...u, isSuspended: !u.isSuspended } : u))
      );
    }
  };

  const pendingReports = reports.filter((r) => r.status === 'pending');

  return (
    <div className="min-h-screen bg-[var(--editorial-bg)] text-[var(--editorial-ink)] font-inter">
      <header className="h-14 border-b border-[var(--editorial-border)] bg-[var(--editorial-bg)] px-4 sm:px-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <StudableLogo size="sm" />
          <span className="h-4 w-px bg-[var(--editorial-border)]" />
          <Button
            size="sm"
            variant="ghost"
            leftIcon={<ArrowLeft className="w-4 h-4" />}
            onClick={onExitAdmin}
          >
            Exit
          </Button>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-swiss font-semibold text-[var(--editorial-ink-muted)]">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--editorial-cobalt)]" />
            Safety Desk
          </span>
        </div>

        <Button
          size="sm"
          variant="outline"
          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
          onClick={() => void loadData()}
        >
          Refresh
        </Button>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Metrics Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 border border-[var(--editorial-border)] bg-[var(--editorial-surface)] divide-y sm:divide-y-0 sm:divide-x divide-[var(--editorial-border)]">
          {[
            { label: 'Registered Users', val: metrics?.totalRegisteredUsers ?? '—' },
            { label: 'Active (24h)', val: metrics?.activeUsers24h ?? '—' },
            { label: 'Total Matches', val: metrics?.totalMatches ?? '—' },
            { label: 'Pending Reports', val: pendingReports.length },
          ].map((stat) => (
            <div key={stat.label} className="p-4 sm:p-5">
              <p className="text-[11px] font-swiss uppercase tracking-[0.1em] text-[var(--editorial-ink-subtle)]">{stat.label}</p>
              <p className="font-swiss text-2xl font-bold text-[var(--editorial-ink)] mt-1 tabular-nums">
                {stat.val}
              </p>
            </div>
          ))}
        </section>

        {/* Sub-navigation */}
        <div className="inline-flex bg-[var(--editorial-surface)] border border-[var(--editorial-border)]">
          <button
            type="button"
            onClick={() => setTab('reports')}
            className={`px-3.5 h-8 text-xs font-swiss font-medium cursor-pointer ${
              tab === 'reports'
                ? 'bg-[var(--editorial-ink)] text-[var(--editorial-bg)]'
                : 'text-[var(--editorial-ink-muted)]'
            }`}
          >
            Reports ({reports.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3.5 h-8 text-xs font-swiss font-medium cursor-pointer ${
              tab === 'users'
                ? 'bg-[var(--editorial-ink)] text-[var(--editorial-bg)]'
                : 'text-[var(--editorial-ink-muted)]'
            }`}
          >
            Users ({users.length})
          </button>
        </div>

        {loading ? (
          <StateView
            kind="loading"
            title="Loading moderation records"
            description="Fetching reports and user accounts from PostgreSQL."
          />
        ) : tab === 'reports' ? (
          reports.length === 0 ? (
            <StateView
              kind="empty"
              title="No moderation reports"
              description="Submitted safety reports from conversations will appear here."
            />
          ) : (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <ShieldAlert className="w-4 h-4 text-[var(--warning)]" />
                      <span className="text-sm font-semibold text-[var(--text-primary)]">
                        {rep.reportedUserName}
                      </span>
                      <span className="px-2 py-0.5 rounded text-[11px] font-medium bg-[var(--bg-subtle)] text-[var(--text-secondary)]">
                        {rep.status}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[var(--text-primary)]">{rep.reason}</p>
                    {rep.details && (
                      <p className="text-xs text-[var(--text-secondary)]">{rep.details}</p>
                    )}
                  </div>

                  {rep.status === 'pending' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleResolve(rep.id, 'dismissed')}
                      >
                        Dismiss
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleResolve(rep.id, 'resolved_warned')}
                      >
                        Warn
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void handleResolve(rep.id, 'resolved_suspended')}
                      >
                        Suspend
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        ) : (
          <div className="space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadData(userQuery);
              }}
              className="flex gap-2"
            >
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Filter accounts by display name or username..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-sm text-[var(--text-primary)]"
                />
              </div>
              <Button type="submit" size="sm" variant="outline">
                Search
              </Button>
            </form>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] divide-y divide-[var(--border-subtle)]">
              {users.map((u) => (
                <div
                  key={u.id}
                  className="px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar name={u.displayName} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        {u.displayName}
                      </p>
                      <p className="text-xs text-[var(--text-muted)] truncate">
                        {u.headline} · {u.role}
                        {u.isSuspended ? ' · Suspended' : ''}
                      </p>
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant={u.isSuspended ? 'outline' : 'danger'}
                    leftIcon={
                      u.isSuspended ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <UserX className="w-3.5 h-3.5" />
                      )
                    }
                    onClick={() => void handleToggleSuspend(u)}
                  >
                    {u.isSuspended ? 'Unsuspend' : 'Suspend'}
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
