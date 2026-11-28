import type * as React from 'react';
import { cn } from '../lib/cn.js';

export interface KeycapProps extends React.HTMLAttributes<HTMLElement> {}

export function Keycap({ className, children, ...props }: KeycapProps) {
  return (
    <kbd className={cn('nm-keycap select-none', className)} {...props}>
      {children}
    </kbd>
  );
}
