import type * as React from 'react';
import { cn } from '../lib/cn.js';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  active?: boolean;
}

export function Badge({ className, active = false, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-[4px] border px-1.5 py-0.5 text-[11px] leading-none transition-colors duration-150',
        active
          ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
          : 'border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)]',
        className,
      )}
      {...props}
    />
  );
}
