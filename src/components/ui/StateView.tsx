import React from 'react';
import { AlertCircle, CheckCircle2, Inbox, Loader2, Users } from 'lucide-react';
import { Button } from './Button';

type StateKind = 'loading' | 'empty' | 'error' | 'success' | 'no_users';

interface StateViewProps {
  kind: StateKind;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

const iconConfig: Record<StateKind, { icon: React.ReactNode; tone: string }> = {
  loading: {
    icon: <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />,
    tone: 'bg-[var(--accent-soft)] border-[var(--accent-border)]',
  },
  empty: {
    icon: <Inbox className="w-5 h-5 text-[var(--text-secondary)]" />,
    tone: 'bg-[var(--bg-subtle)] border-[var(--border-subtle)]',
  },
  error: {
    icon: <AlertCircle className="w-5 h-5 text-[var(--danger)]" />,
    tone: 'bg-[var(--danger-soft)] border-[var(--danger-border)]',
  },
  success: {
    icon: <CheckCircle2 className="w-5 h-5 text-[var(--success)]" />,
    tone: 'bg-[var(--success-soft)] border-[var(--success-border)]',
  },
  no_users: {
    icon: <Users className="w-5 h-5 text-[var(--text-secondary)]" />,
    tone: 'bg-[var(--bg-subtle)] border-[var(--border-subtle)]',
  },
};

export const StateView: React.FC<StateViewProps> = ({
  kind,
  title,
  description,
  actionLabel,
  onAction,
}) => {
  const cfg = iconConfig[kind];

  return (
    <div className="flex flex-col items-center justify-center text-center py-10 px-6 border border-[var(--editorial-border)] bg-[var(--editorial-surface)]">
      <div className={`w-10 h-10 border flex items-center justify-center mb-3 ${cfg.tone}`}>
        {cfg.icon}
      </div>
      <h3 className="font-swiss text-sm font-semibold text-[var(--editorial-ink)]">{title}</h3>
      <p className="mt-1 text-sm text-[var(--editorial-ink-muted)] max-w-md leading-relaxed">
        {description}
      </p>
      {actionLabel && onAction && (
        <Button className="mt-4" size="sm" variant="outline" onClick={onAction}>
          {actionLabel}
        </Button>
      )}
    </div>
  );
};
