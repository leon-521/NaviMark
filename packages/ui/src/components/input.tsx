import * as React from 'react';
import { cn } from '../lib/cn.js';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = 'text', ...props }, ref) => (
    <input
      type={type}
      ref={ref}
      className={cn(
        'flex h-9 w-full rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] px-3 py-1.5 text-[13px] text-[var(--nm-text)] placeholder:text-[var(--nm-text-3)] transition-[border-color,background-color] duration-150 focus-visible:border-[var(--nm-accent)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
      {...props}
    />
  ),
);
Input.displayName = 'Input';
