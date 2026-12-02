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

const primaryNav: { id: AppRoute; label: string; icon: React.ReactNode }[] = [
  { id: 'dashboard', label: 'Home', icon: <Home className="w-4 h-4" /> },
  { id: 'discover', label: 'Discover', icon: <Compass className="w-4 h-4" /> },
  { id: 'connect', label: 'Connect Live', icon: <Radio className="w-4 h-4" /> },
  { id: 'connections', label: 'Connections', icon: <Users className="w-4 h-4" /> },
  { id: 'messages', label: 'Messages', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" /> },
];

const accountNav: { id: AppRoute; label: string; icon: React.ReactNode }[] = [
  { id: 'profile', label: 'Profile', icon: <User className="w-4 h-4" /> },
  { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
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

  const renderNavButton = (item: { id: AppRoute; label: string; icon: React.ReactNode }) => {
    const active = activeRoute === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => {
          onNavigate(item.id);
          setMobileOpen(false);
        }}
        className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[13px] font-medium cursor-pointer ${
          active
            ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] border border-[var(--border-subtle)] shadow-[var(--shadow-xs)]'
            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] border border-transparent'
        }`}
      >
        <span className="flex items-center gap-2.5">
          <span className={active ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}>
            {item.icon}
          </span>
          {item.label}
        </span>
        {item.id === 'notifications' && unreadNotifications > 0 && (
          <span className="px-1.5 py-0.5 text-[11px] font-semibold rounded-md bg-[var(--accent)] text-white tabular-nums">
            {unreadNotifications > 99 ? '99+' : unreadNotifications}
          </span>
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] px-3 py-4">
      {/* Brand */}
      <div className="flex items-center justify-between px-2 pb-4 mb-2 border-b border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => {
            onNavigate('dashboard');
            setMobileOpen(false);
          }}
          className="flex items-center gap-2.5 text-left cursor-pointer"
        >
          <div className="w-7 h-7 rounded-lg bg-[var(--accent)] text-white flex items-center justify-center font-display font-bold text-sm">
            S
          </div>
          <div className="leading-tight">
            <span className="font-display font-bold text-[15px] text-[var(--text-primary)] block">
              Studable
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
      </div>

      {/* Primary navigation */}
      <nav aria-label="Primary" className="flex-1 space-y-5 overflow-y-auto py-1">
        <div className="space-y-0.5">
          {primaryNav.map(renderNavButton)}
        </div>

        <div className="space-y-0.5 pt-2 border-t border-[var(--border-subtle)]">
          <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Account
          </div>
          {accountNav.map(renderNavButton)}
          {currentUser.role === 'admin' &&
            renderNavButton({
              id: 'admin',
              label: 'Moderation',
              icon: <ShieldCheck className="w-4 h-4" />,
            })}
        </div>
      </nav>

      {/* Compact User Footer */}
      <div className="pt-3 mt-2 border-t border-[var(--border-subtle)]">
        <button
          type="button"
          onClick={() => {
            onNavigate('profile');
            setMobileOpen(false);
          }}
          className="w-full flex items-center gap-2.5 p-2 rounded-lg hover:bg-[var(--bg-subtle)] text-left cursor-pointer"
        >
          <Avatar
            name={currentUser.displayName || currentUser.name || 'Member'}
            src={currentUser.avatarUrl}
            size="sm"
            online
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-[var(--text-primary)] truncate">
              {currentUser.displayName || currentUser.name || 'Member'}
            </p>
            <p className="text-[11px] text-[var(--text-muted)] truncate">
              {currentUser.headline || 'Studable Member'}
            </p>
          </div>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] flex flex-col lg:flex-row">
      {/* Mobile Header */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 h-14 bg-[var(--bg-surface)]/95 backdrop-blur border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            className="p-1.5 -ml-1.5 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <Menu className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="flex items-center gap-2 cursor-pointer"
          >
            <div className="w-6 h-6 rounded-md bg-[var(--accent)] text-white flex items-center justify-center font-display font-bold text-xs">
              S
            </div>
            <span className="font-display font-bold text-sm text-[var(--text-primary)]">
              Studable
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            className="p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('notifications')}
            aria-label="Notifications"
            className="relative p-2 rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] cursor-pointer"
          >
            <Bell className="w-4 h-4" />
            {unreadNotifications > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[var(--accent)]" />
            )}
          </button>
        </div>
      </header>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="w-64 h-full relative">
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="absolute top-3.5 right-3 z-10 p-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
            {sidebarContent}
          </div>
          <div className="flex-1 bg-slate-950/35 dark:bg-black/60" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Desktop Fixed Rail */}
      <aside className="hidden lg:block lg:w-60 lg:fixed lg:inset-y-0 lg:left-0 z-20">
        {sidebarContent}
      </aside>

      {/* Main Content */}
      <div className="flex-1 lg:pl-60 flex justify-center min-w-0">
        <div className="w-full max-w-[1200px] px-4 sm:px-6 lg:px-8 py-6 lg:py-8 flex flex-col xl:flex-row gap-8 min-w-0">
          <main className="flex-1 min-w-0">{children}</main>
          {rightPanel && (
            <aside className="w-full xl:w-76 shrink-0 space-y-5">{rightPanel}</aside>
          )}
        </div>
      </div>
    </div>
  );
};
