import type { HomelabNetworkConfigDTO, HomelabTelemetrySnapshot } from '@navimark/shared';
import { Keycap, StatusReadout } from '@navimark/ui';
import { useQuery } from '@tanstack/react-query';
import { Clock, Cpu, ListTodo, Network, RefreshCw, Server } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api-client.js';
import { detectOptimalNetworkRoute } from '../../lib/lan-detector.js';
import { useUiStore } from '../../lib/ui-store.js';
import { TodoWidget } from '../widgets/todo-widget.js';
import { WeatherWidget } from '../widgets/weather-widget.js';

export function SwitchboardStrip({
  monitoredCount,
  weatherCity,
}: {
  monitoredCount: number;
  weatherCity?: string;
}) {
  const { activeRoute, probeLatencyMs, setActiveRoute } = useUiStore();
  const [nowText, setNowText] = useState(() => formatClock(new Date()));
  const [showTodo, setShowTodo] = useState(false);
  const [probing, setProbing] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['switchboard-homelab-cfg'],
    queryFn: () => apiRequest<{ homelab: HomelabNetworkConfigDTO }>('/api/v1/ops/settings'),
    staleTime: 60_000,
  });

  const healthQuery = useQuery({
    queryKey: ['switchboard-health-status'],
    queryFn: () =>
      apiRequest<Array<{ id: string; healthStatus: string }>>('/api/v1/ops/health/status'),
    refetchInterval: 30_000,
  });

  const telemetryQuery = useQuery({
    queryKey: ['switchboard-telemetry'],
    queryFn: () => apiRequest<HomelabTelemetrySnapshot | null>('/api/v1/ops/homelab/telemetry'),
    refetchInterval: 30_000,
    retry: false,
  });

  useEffect(() => {
    const timer = setInterval(() => setNowText(formatClock(new Date())), 30_000);
    return () => clearInterval(timer);
  }, []);

  const triggerProbe = async () => {
    setProbing(true);
    try {
      const cfg = settingsQuery.data?.homelab;
      const res = await detectOptimalNetworkRoute({
        probeUrl: cfg?.probeUrl,
        timeoutMs: cfg?.probeTimeoutMs ?? 800,
      });
      setActiveRoute(res.route, res.latencyMs);
    } finally {
      setProbing(false);
    }
  };

  const healthRows = healthQuery.data ?? [];
  const upCount = healthRows.filter((h) => h.healthStatus === 'up').length;
  const downCount = healthRows.filter((h) => h.healthStatus === 'down').length;

  return (
    <section
      aria-label="双链路与系统仪表条"
      className="mb-8 grid grid-cols-1 gap-3 lg:grid-cols-12"
    >
      {/* 7:5 非对称左槽：LAN/WAN 物理拨动开关 + 自动探测 + 节点健康读数 */}
      <div className="nm-panel flex flex-wrap items-center justify-between gap-4 rounded-xl px-4 py-3 lg:col-span-7">
        <div className="flex items-center gap-3">
          <div className="inline-flex h-8 items-center gap-0.5 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-0.5">
            {(['lan', 'wan'] as const).map((mode) => {
              const selected = activeRoute === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  data-tip={mode === 'lan' ? '切换为局域网直连路由' : '切换为公网反代路由'}
                  aria-label={mode === 'lan' ? '切换为局域网直连路由' : '切换为公网反代路由'}
                  onClick={() => setActiveRoute(mode, probeLatencyMs)}
                  className={`nm-tip inline-flex h-full cursor-pointer items-center justify-center rounded-[6px] px-2.5 text-xs font-medium leading-none uppercase transition-colors duration-[180ms] font-mono-num ${
                    selected
                      ? 'bg-[var(--nm-surface)] text-[var(--nm-accent-ink)]'
                      : 'text-[var(--nm-text-3)] hover:text-[var(--nm-text)]'
                  }`}
                >
                  {mode.toUpperCase()}
                </button>
              );
            })}
          </div>
          <div className="flex flex-col">
            <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--nm-text)]">
              <Network className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-text-3)]" />
              {activeRoute === 'lan' ? '局域网直连路由' : '公网反代路由'}
            </span>
            <div className="flex items-center gap-2">
              <StatusReadout
                status={downCount > 0 ? 'degraded' : 'up'}
                routeLabel={activeRoute === 'lan' ? 'LAN' : 'WAN'}
                latencyMs={probeLatencyMs}
              />
              <button
                type="button"
                data-tip="重新探测内外网路由"
                aria-label="重新探测内外网路由"
                onClick={triggerProbe}
                className="nm-tip inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-[var(--nm-text-3)] transition-colors duration-[180ms] hover:bg-[var(--nm-raised)] hover:text-[var(--nm-text)]"
              >
                <RefreshCw className={`h-3 w-3 stroke-[1.5] ${probing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--nm-text-2)]">
          {telemetryQuery.data ? (
            <span
              data-tip={`宿主机实时遥测${telemetryQuery.data.hostname ? ` (${telemetryQuery.data.hostname})` : ''}`}
              className="nm-tip inline-flex items-center gap-2 rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2 py-0.5 text-[11px] font-mono-num"
            >
              <Cpu className="h-3 w-3 stroke-[1.5] text-[var(--nm-accent)]" />
              <span>CPU {telemetryQuery.data.cpuPercent}%</span>
              <span>MEM {telemetryQuery.data.memPercent}%</span>
              <span>DSK {telemetryQuery.data.diskPercent}%</span>
            </span>
          ) : null}
          <span
            data-tip={`已启用健康拨测 ${monitoredCount} 项，当前在线 ${upCount} 项`}
            className="nm-tip inline-flex items-center gap-1.5 font-mono-num"
          >
            <Server className="h-3.5 w-3.5 stroke-[1.5] text-[var(--nm-text-3)]" />
            监控 {monitoredCount}
            {healthRows.length > 0 ? ` (${upCount} 在线)` : ''}
          </span>
          <span className="hidden items-center gap-1 text-[var(--nm-text-3)] sm:inline-flex">
            <Keycap>⇧</Keycap>
            <span>+ 点击切备用链</span>
          </span>
        </div>
      </div>

      {/* 7:5 非对称右槽：精密时钟 + 天气 + 可展开今日待办 */}
      <div className="nm-panel flex flex-col justify-center gap-2 rounded-xl px-4 py-3 lg:col-span-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Clock className="h-4 w-4 stroke-[1.5] text-[var(--nm-text-3)]" />
            <div>
              <div className="text-sm font-medium text-[var(--nm-text)] font-mono-num">
                {nowText.time}
              </div>
              <div className="text-xs text-[var(--nm-text-3)]">{nowText.date}</div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <WeatherWidget city={weatherCity} />
            <button
              type="button"
              data-tip={showTodo ? '收起今日待办' : '展开今日待办'}
              data-tip-align="end"
              aria-label={showTodo ? '收起今日待办' : '展开今日待办'}
              onClick={() => setShowTodo((v) => !v)}
              className={`nm-tip inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border transition-colors duration-[180ms] ${
                showTodo
                  ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-accent-ink)]'
                  : 'border-[var(--nm-border)] bg-[var(--nm-raised)] text-[var(--nm-text-2)] hover:border-[var(--nm-border-strong)] hover:text-[var(--nm-text)]'
              }`}
            >
              <ListTodo className="h-4 w-4 stroke-[1.5]" />
            </button>
          </div>
        </div>

        {showTodo ? (
          <div className="border-t border-[var(--nm-border)] pt-2">
            <TodoWidget />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function formatClock(date: Date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  return {
    time: `${hh}:${mm}`,
    date: `${month}月${day}日 · ${weekdays[date.getDay()]}`,
  };
}
