import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type * as React from 'react';
import { cn } from '../lib/cn.js';

export const Drawer = DialogPrimitive.Root;
export const DrawerTrigger = DialogPrimitive.Trigger;
export const DrawerClose = DialogPrimitive.Close;

export function DrawerContent({
  className,
  title,
  description,
  children,
  ...props
}: React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
  title: string;
  description?: string;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="nm-overlay" />
      <DialogPrimitive.Content
        className={cn(
          'nm-panel nm-drawer-surface border-y-0 border-r-0 shadow-[var(--nm-shadow-float)] focus:outline-none',
          className,
        )}
        {...props}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[var(--nm-border)] px-5 py-4">
          <div>
            <DialogPrimitive.Title className="text-[15px] font-semibold text-[var(--nm-text)]">
              {title}
            </DialogPrimitive.Title>
            {description ? (
              <DialogPrimitive.Description className="mt-0.5 text-xs text-[var(--nm-text-3)]">
                {description}
              </DialogPrimitive.Description>
            ) : null}
          </div>
          <DialogPrimitive.Close
            aria-label="关闭抽屉"
            className="cursor-pointer rounded-lg p-1 text-[var(--nm-text-3)] transition-colors hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
          >
            <X className="h-4 w-4 stroke-[1.5]" />
          </DialogPrimitive.Close>
        </div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
