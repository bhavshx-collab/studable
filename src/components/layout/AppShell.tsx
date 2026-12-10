import React, { useState } from 'react';
import {
  Bell,
  Compass,
  Home,
  Menu,
  MessageSquare,
  Moon,
  Radio,
  Settings,
  ShieldCheck,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react';
import { StudableLogo } from '../brand/StudableLogo';
import { Avatar } from '../ui/Avatar';
import { useTheme } from '../../utils/theme';

export type AppRoute =
  | 'dashboard'
  | 'discover'
  | 'connect'
  | 'connections'
  | 'messages'
  | 'notifications'
  | 'profile'
  | 'settings'
  | 'admin';

interface AppShellProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  currentUser: {
    displayName?: string;
    name?: string;
    headline: string;
    avatarUrl?: string;
    role?: 'member' | 'user' | 'admin';
  };
  unreadNotifications: number;
  rightPanel?: React.ReactNode;
  children: React.ReactNode;
}

const primaryNav: { id: AppRoute; label: string; icon: React.ReactNode; liveDot?: boolean }[] = [
  { id: 'dashboard', label: 'Home', icon: <Home className="w-4 h-4" /> },
  { id: 'discover', label: 'Discover', icon: <Compass className="w-4 h-4" /> },
  { id: 'connect', label: 'Connect Live', icon: <Radio className="w-4 h-4" />, liveDot: true },
  { id: 'connections', label: 'Connections', icon: <Users className="w-4 h-4" /> },
  { id: 'messages', label: 'Messages', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" /> },
];

const accountNav: { id: AppRoute; label: string; icon: React.ReactNode }[] = [
  { id: 'profile', label: 'Your Profile', icon: <User className="w-4 h-4" /> },
  { id: 'settings', label: 'Settings & Privacy', icon: <Settings className="w-4 h-4" /> },
];

export const AppShell: React.FC<AppShellProps> = ({
  activeRoute,
  onNavigate,
  currentUser,
  unreadNotifications,
  rightPanel,
  children,
}) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();

  const userName = currentUser.displayName || currentUser.name || 'Member';

  const renderNavButton = (item: {
    id: AppRoute;
    label: string;
    icon: React.ReactNode;
    liveDot?: boolean;
  }) => {
    const active = activeRoute === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          onNavigate(item.id);
          setMobileOpen(false);
        }}
        aria-current={active ? 'page' : undefined}
        className={`w-full flex items-center justify-between px-3 py-2.5 text-[13px] font-swiss cursor-pointer transition-colors border-l-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)] ${
          active
            ? 'border-[var(--editorial-cobalt)] bg-[var(--editorial-surface)] text-[var(--editorial-ink)] font-semibold'
            : 'border-transparent text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] hover:bg-[var(--editorial-surface)]/55 font-medium'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <span
            className={
              active ? 'text-[var(--editorial-cobalt)]' : 'text-[var(--editorial-ink-subtle)]'
            }
          >
            {item.icon}
          </span>
          <span className="truncate">{item.label}</span>
        </span>

        {item.id === 'notifications' && unreadNotifications > 0 && (
          <span className="px-1.5 py-0.5 text-[11px] font-swiss font-semibold bg-[var(--editorial-cobalt)] text-white tabular-nums">
            {unreadNotifications > 99 ? '99+' : unreadNotifications}
          </span>
        )}

        {item.liveDot && item.id !== activeRoute && (
          <span
            className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0"
            aria-hidden="true"
          />
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--editorial-bg)] border-r border-[var(--editorial-border)] px-4 py-5 font-inter">
      {/* Editorial Brand Header */}
      <div className="flex items-center justify-between pb-4 mb-4 border-b border-[var(--editorial-border)]">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            setMobileOpen(false);
          }}
          className="text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)]"
        >
          <StudableLogo size="md" />
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          title={theme === 'dark' ? 'Switch to paper light mode' : 'Switch to dark mode'}
          className="w-8 h-8 inline-flex items-center justify-center border border-[var(--editorial-border)] hover:border-[var(--editorial-border-strong)] text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Navigation Sections */}
      <nav aria-label="Primary" className="flex-1 space-y-6 overflow-y-auto">
        <div className="space-y-1">
          <div className="px-3 pb-1.5 text-[10px] font-swiss font-semibold uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
            Conversations
          </div>
          {primaryNav.map(renderNavButton)}
        </div>

        <div className="space-y-1 pt-4 border-t border-[var(--editorial-border)]">
          <div className="px-3 pb-1.5 text-[10px] font-swiss font-semibold uppercase tracking-[0.14em] text-[var(--editorial-ink-subtle)]">
            Personal
          </div>
          {accountNav.map(renderNavButton)}
          {currentUser.role === 'admin' &&
            renderNavButton({
              id: 'admin',
              label: 'Safety Desk',
              icon: <ShieldCheck className="w-4 h-4" />,
            })}
        </div>
      </nav>

      {/* Account Controls Footer */}
      <div className="pt-4 mt-3 border-t border-[var(--editorial-border)] flex items-center gap-2">
        <button
          type="button"
          onClick={() => {
            onNavigate('profile');
            setMobileOpen(false);
          }}
          className="flex-1 min-w-0 flex items-center gap-2.5 p-1.5 hover:bg-[var(--editorial-surface)] text-left cursor-pointer transition-colors"
        >
          <Avatar name={userName} src={currentUser.avatarUrl} size="sm" online />
          <div className="min-w-0 flex-1">
            <p className="font-swiss text-xs font-semibold text-[var(--editorial-ink)] truncate">
              {userName}
            </p>
            <p className="text-[11px] text-[var(--editorial-ink-subtle)] truncate">
              {currentUser.headline || 'BeyondPeer Member'}
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            onNavigate('settings');
            setMobileOpen(false);
          }}
          aria-label="Open account settings"
          title="Settings & Privacy"
          className="w-8 h-8 inline-flex items-center justify-center border border-[var(--editorial-border)] hover:border-[var(--editorial-border-strong)] text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] cursor-pointer shrink-0"
        >
          <Settings className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--editorial-bg)] text-[var(--editorial-ink)] font-inter flex flex-col lg:flex-row">
      {/* Mobile Editorial Header */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 h-14 bg-[var(--editorial-bg)]/95 backdrop-blur-sm border-b border-[var(--editorial-border)]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation menu"
            className="w-9 h-9 -ml-1 inline-flex items-center justify-center border border-[var(--editorial-border)] text-[var(--editorial-ink)] cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="cursor-pointer"
          >
            <StudableLogo size="sm" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {activeRoute !== 'connect' && (
            <button
              type="button"
              onClick={() => onNavigate('connect')}
              className="px-2.5 h-8 bg-[var(--editorial-cobalt)] text-white font-swiss text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Radio className="w-3 h-3" />
              Connect
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="w-8 h-8 inline-flex items-center justify-center border border-[var(--editorial-border)] text-[var(--editorial-ink-muted)] cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('notifications')}
            aria-label="Notifications"
            className="relative w-8 h-8 inline-flex items-center justify-center border border-[var(--editorial-border)] text-[var(--editorial-ink-muted)] cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            {unreadNotifications > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 bg-[var(--editorial-cobalt)] text-white font-swiss text-[10px] font-semibold flex items-center justify-center tabular-nums">
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-72 h-full relative bg-[var(--editorial-bg)]">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation menu"
              className="absolute top-4 right-14 z-10 w-8 h-8 inline-flex items-center justify-center border border-[var(--editorial-border)] text-[var(--editorial-ink)] bg-[var(--editorial-bg)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            {sidebarContent}
          </div>
          <div
            className="flex-1 bg-black/45 dark:bg-black/70"
            onClick={() => setMobileOpen(false)}
          />
        </div>
      )}

      {/* Desktop Fixed Editorial Rail */}
      <aside className="hidden lg:block lg:w-64 lg:fixed lg:inset-y-0 lg:left-0 z-20">
        {sidebarContent}
      </aside>

      {/* Main Content Container */}
      <div className="flex-1 lg:pl-64 flex justify-center min-w-0">
        <div className="w-full max-w-[1260px] px-4 sm:px-6 lg:px-10 py-6 lg:py-9 flex flex-col xl:flex-row gap-10 min-w-0">
          <main className="flex-1 min-w-0">{children}</main>
          {rightPanel && (
            <aside className="w-full xl:w-76 shrink-0 space-y-6">{rightPanel}</aside>
          )}
        </div>
      </div>
    </div>
  );
};
