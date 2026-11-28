import { Slot } from '@radix-ui/react-slot';
import { type VariantProps, cva } from 'class-variance-authority';
import * as React from 'react';
import { cn } from '../lib/cn.js';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[13px] font-medium transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--nm-accent)] disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98] cursor-pointer',
  {
    variants: {
      variant: {
        primary:
          'bg-[var(--nm-cta-bg)] text-[var(--nm-cta-text)] shadow-[var(--nm-inset-top)] hover:bg-[var(--nm-cta-hover)]',
        secondary:
          'bg-[var(--nm-raised)] text-[var(--nm-text)] border border-[var(--nm-border)] hover:border-[var(--nm-border-strong)]',
        ghost: 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]',
        accent:
          'bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)] border border-[var(--nm-accent)]',
      },
      size: {
        sm: 'h-7 px-2.5 text-xs rounded-md',
        md: 'h-8 px-3',
        lg: 'h-9 px-4 text-sm',
        icon: 'h-8 w-8 p-0',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'md',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    );
  },
);
Button.displayName = 'Button';
