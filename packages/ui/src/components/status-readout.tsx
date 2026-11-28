import { cn } from '../lib/cn.js';

export type ServiceHealthState = 'unknown' | 'up' | 'degraded' | 'down';

export interface StatusReadoutProps {
  status: ServiceHealthState;
  latencyMs?: number | null;
  routeLabel?: 'LAN' | 'WAN';
  className?: string;
}

const STATUS_COLOR_MAP: Record<ServiceHealthState, string> = {
  up: 'bg-[var(--nm-positive)]',
  degraded: 'bg-[var(--nm-warning)]',
  down: 'bg-[var(--nm-negative)]',
  unknown: 'bg-[var(--nm-text-3)] opacity-45',
};

export function StatusReadout({ status, latencyMs, routeLabel, className }: StatusReadoutProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 text-[11px] text-[var(--nm-text-3)] font-mono-num',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn('inline-block h-1.5 w-1.5 rounded-full', STATUS_COLOR_MAP[status])}
      />
      {routeLabel ? <span>{routeLabel}</span> : null}
      {typeof latencyMs === 'number' ? <span>· {latencyMs} ms</span> : null}
    </span>
  );
}
