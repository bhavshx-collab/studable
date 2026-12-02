import React from 'react';

interface CardProps {
  children: React.ReactNode;
  className?: string;
  interactive?: boolean;
  onClick?: () => void;
}

export const Card: React.FC<CardProps> = ({
  children,
  className = '',
  interactive = false,
  onClick,
}) => {
  return (
    <div
      onClick={onClick}
      className={`rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] shadow-[var(--shadow-xs)] ${
        interactive
          ? 'cursor-pointer transition-colors hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]'
          : ''
      } ${className}`}
    >
      {children}
    </div>
  );
};
