import React from 'react';
import { Loader2 } from 'lucide-react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
type Size = 'sm' | 'md' | 'lg';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  leftIcon?: React.ReactNode;
}

const variantClasses: Record<Variant, string> = {
  primary:
    'bg-[var(--editorial-cobalt)] hover:bg-[var(--editorial-cobalt-hover)] text-white border border-transparent active:translate-y-px',
  secondary:
    'bg-[var(--editorial-surface)] hover:bg-[var(--bg-subtle)] text-[var(--editorial-ink)] border border-[var(--editorial-border)]',
  outline:
    'bg-[var(--editorial-bg)] hover:bg-[var(--editorial-surface)] text-[var(--editorial-ink)] border border-[var(--editorial-border-strong)] hover:border-[var(--editorial-cobalt)]',
  ghost:
    'bg-transparent hover:bg-[var(--editorial-surface)] text-[var(--editorial-ink-muted)] hover:text-[var(--editorial-ink)] border border-transparent',
  danger:
    'bg-[var(--danger-soft)] hover:opacity-90 text-[var(--danger)] border border-[var(--danger-border)]',
};

const sizeClasses: Record<Size, string> = {
  sm: 'h-8 px-3 text-xs gap-1.5',
  md: 'h-9 px-3.5 text-sm gap-2',
  lg: 'h-10 px-5 text-sm gap-2',
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  leftIcon,
  className = '',
  disabled,
  children,
  ...rest
}) => {
  return (
    <button
      className={`inline-flex items-center justify-center font-swiss font-medium whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--editorial-cobalt)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--editorial-bg)] ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : leftIcon}
      {children}
    </button>
  );
};
