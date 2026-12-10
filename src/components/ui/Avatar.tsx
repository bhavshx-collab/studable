import React, { useEffect, useState } from 'react';
import { API_BASE_URL } from '../../services/apiConfig';
import { resolveAvatarUrl } from '../../utils/apiError';

interface AvatarProps {
  name: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
}

const sizeMap = {
  sm: 'w-8 h-8 text-xs',
  md: 'w-10 h-10 text-sm',
  lg: 'w-12 h-12 text-base',
  xl: 'w-16 h-16 text-lg',
};

const dotSizeMap = {
  sm: 'w-2 h-2',
  md: 'w-2.5 h-2.5',
  lg: 'w-3 h-3',
  xl: 'w-3.5 h-3.5',
};

const tonePalette = [
  'bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-100',
  'bg-blue-100 text-blue-800 dark:bg-blue-950/70 dark:text-blue-200',
  'bg-stone-200 text-stone-800 dark:bg-stone-800 dark:text-stone-100',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200',
  'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-200',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'ST';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const Avatar: React.FC<AvatarProps> = ({ name, src, size = 'md', online }) => {
  const safeName = name || 'BeyondPeer Member';
  const resolvedSrc = resolveAvatarUrl(src, API_BASE_URL);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedSrc]);

  const paletteIndex =
    safeName.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) % tonePalette.length;

  return (
    <div className="relative inline-flex shrink-0 select-none">
      {resolvedSrc && !imgError ? (
        <img
          src={resolvedSrc}
          alt={safeName}
          onError={() => setImgError(true)}
          className={`${sizeMap[size]} rounded-full object-cover border border-[var(--border-subtle)] bg-[var(--bg-subtle)]`}
        />
      ) : (
        <div
          aria-label={safeName}
          className={`${sizeMap[size]} ${tonePalette[paletteIndex]} rounded-full flex items-center justify-center font-display font-semibold border border-[var(--border-subtle)]`}
        >
          {getInitials(safeName)}
        </div>
      )}
      {online && (
        <span
          className={`absolute bottom-0 right-0 ${dotSizeMap[size]} rounded-full bg-emerald-500 ring-2 ring-[var(--bg-surface)]`}
          title="Online"
        />
      )}
    </div>
  );
};
