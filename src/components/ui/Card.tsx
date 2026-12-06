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
      className={`bg-[var(--editorial-bg)] border border-[var(--editorial-border)] ${
        interactive
          ? 'cursor-pointer transition-colors hover:border-[var(--editorial-border-strong)] hover:bg-[var(--editorial-surface)]'
          : ''
      } ${className}`}
    >
      {children}
    </div>
  );
};
