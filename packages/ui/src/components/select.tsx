import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      className={cn(
        'flex h-9 w-full cursor-pointer rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-3 py-1.5 text-[13px] text-[var(--nm-text)] transition-[border-color,background-color] duration-150 focus-visible:border-[var(--nm-accent)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    >
      {children}
    </select>
  ),
);
Select.displayName = 'Select';
