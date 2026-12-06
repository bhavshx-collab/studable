import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({ open, onClose, title, description, children }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 dark:bg-black/75 backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="studable-modal-title"
    >
      <div
        className="w-full max-w-md bg-[var(--editorial-bg,var(--bg-surface))] border border-[var(--editorial-border-strong,var(--border-subtle))] shadow-[var(--shadow-md)] p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-3 border-b border-[var(--editorial-border,var(--border-subtle))]">
          <div>
            <h3
              id="studable-modal-title"
              className="font-swiss text-base font-semibold text-[var(--editorial-ink,var(--text-primary))]"
            >
              {title}
            </h3>
            {description && (
              <p className="mt-1 text-sm text-[var(--editorial-ink-muted,var(--text-secondary))] leading-relaxed">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 text-[var(--editorial-ink-subtle,var(--text-muted))] hover:text-[var(--editorial-ink,var(--text-primary))] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="pt-4">{children}</div>
      </div>
    </div>
  );
};
