import type { HealthStatus, HomelabNetworkConfigDTO, TelemetryProvider } from '@navimark/shared';
import { Button, Input, Select, StatusReadout, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, Cpu, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';

interface MonitoredNode {
  id: string;
  title: string;
  healthStatus: HealthStatus;
  healthLatencyMs: number | null;
  healthCheckedAt: string | null;
}

export function HomelabPanel() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<HomelabNetworkConfigDTO>({
    probeUrl: '',
    probeTimeoutMs: 800,
    customLanSuffixes: [],
    healthCheckIntervalMin: 5,
    failureThreshold: 2,
  });
  const [suffixInput, setSuffixInput] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  // Homelab 主机遥测配置（Glances / Beszel / 自定义 JSON）
  const [telEnabled, setTelEnabled] = useState(false);
  const [telProvider, setTelProvider] = useState<TelemetryProvider>('custom_json');
  const [telEndpoint, setTelEndpoint] = useState('');
  const [telToken, setTelToken] = useState('');
  const [telSaved, setTelSaved] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () =>
      apiRequest<{
        homelab: HomelabNetworkConfigDTO;
        telemetry?: {
          enabled: boolean;
          provider: TelemetryProvider;
          endpointUrl: string;
          hasToken: boolean;
        };
      }>('/api/v1/ops/settings'),
  });

  const nodesQuery = useQuery({
    queryKey: ['admin-health-nodes'],
    queryFn: () => apiRequest<MonitoredNode[]>('/api/v1/ops/health/status'),
  });

  useEffect(() => {
    if (settingsQuery.data?.homelab) {
      setForm(settingsQuery.data.homelab);
      setSuffixInput(settingsQuery.data.homelab.customLanSuffixes.join(', '));
    }
    if (settingsQuery.data?.telemetry) {
      setTelEnabled(settingsQuery.data.telemetry.enabled);
      setTelProvider(settingsQuery.data.telemetry.provider);
      setTelEndpoint(settingsQuery.data.telemetry.endpointUrl);
    }
  }, [settingsQuery.data]);

  const saveTelemetryMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/ops/settings/telemetry', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: telEnabled,
          provider: telProvider,
          endpointUrl: telEndpoint,
          apiToken: telToken.trim() || undefined,
        }),
      }),
    onSuccess: async () => {
      setTelToken('');
      setTelSaved(true);
      setTimeout(() => setTelSaved(false), 2000);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['switchboard-telemetry'] }),
        queryClient.invalidateQueries({ queryKey: ['admin-settings'] }),
      ]);
    },
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const suffixes = suffixInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return apiRequest<HomelabNetworkConfigDTO>('/api/v1/ops/settings/homelab', {
        method: 'PUT',
        body: JSON.stringify({ ...form, customLanSuffixes: suffixes }),
      });
    },
    onSuccess: async () => {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2000);
      await queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
  });

  const checkNowMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/ops/health/check/${id}`, { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-health-nodes'] }),
  });

  return (
    <div className="w-full space-y-6">
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div>
          <h1 className="text-sm font-semibold text-[var(--nm-text)]">
            Homelab 内外网探针与拨测策略
          </h1>
          <p className="mt-0.5 text-xs text-[var(--nm-text-3)]">
            配置内网环境自动识别规则、后台 HTTP/TCP 健康拨测周期与连续失败防抖次数
          </p>
        </div>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
        >
          <div>
            <label htmlFor="hl-probe" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              自定义内网 HTTPS 探针 URL（推荐配置 Split-DNS 同源或局域网 CORS 探针）
            </label>
            <Input
              id="hl-probe"
              value={form.probeUrl}
              onChange={(e) => setForm({ ...form, probeUrl: e.target.value })}
              placeholder="https://lan-probe.home.arpa/api/healthz"
              className="font-mono-num"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="hl-timeout" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
                探针超时阈值 (ms)
              </label>
              <Input
                id="hl-timeout"
                type="number"
                min={200}
                max={5000}
                value={form.probeTimeoutMs}
                onChange={(e) => setForm({ ...form, probeTimeoutMs: Number(e.target.value) })}
                className="font-mono-num"
              />
            </div>

            <div>
              <label htmlFor="hl-interval" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
                后台健康拨测周期
              </label>
              <Select
                id="hl-interval"
                value={String(form.healthCheckIntervalMin)}
                onChange={(e) =>
                  setForm({
                    ...form,
                    healthCheckIntervalMin: Number(e.target.value) as 1 | 5 | 15,
                  })
                }
              >
                <option value="1">每 1 分钟</option>
                <option value="5">每 5 分钟（推荐）</option>
                <option value="15">每 15 分钟</option>
              </Select>
            </div>

            <div>
              <label htmlFor="hl-fail" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
                标红防抖（连续失败次数）
              </label>
              <Input
                id="hl-fail"
                type="number"
                min={1}
                max={5}
                value={form.failureThreshold}
                onChange={(e) => setForm({ ...form, failureThreshold: Number(e.target.value) })}
                className="font-mono-num"
              />
            </div>
          </div>

          <div>
            <label htmlFor="hl-suffix" className="mb-1.5 block text-xs text-[var(--nm-text-2)]">
              附加自定义内网域名后缀（逗号分隔，已内置 .local / .lan / .home / RFC1918）
            </label>
            <Input
              id="hl-suffix"
              value={suffixInput}
              onChange={(e) => setSuffixInput(e.target.value)}
              placeholder=".home.arpa, .corp.int"
              className="font-mono-num"
            />
          </div>

          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={saveMutation.isPending}>
              保存并热更新调度周期
            </Button>
            {savedNotice ? <span className="text-xs text-[var(--nm-positive)]">已生效</span> : null}
          </div>
        </form>
      </div>

      {/* 已开启健康监控的节点实时状态表 */}
      <div className="nm-panel overflow-hidden rounded-xl">
        <div className="flex items-center gap-2 border-b border-[var(--nm-border)] px-4 py-3 text-sm font-medium">
          <Activity className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
          <span>已启用拨测的服务节点 ({nodesQuery.data?.length ?? 0})</span>
        </div>
        {(nodesQuery.data ?? []).length === 0 ? (
          <div className="p-8 text-center text-xs text-[var(--nm-text-3)]">
            暂无开启健康拨测的书签，可在书签编辑抽屉中单独开启
          </div>
        ) : (
          <div className="divide-y divide-[var(--nm-border)]">
            {(nodesQuery.data ?? []).map((node) => (
              <div
                key={node.id}
                className="flex items-center justify-between px-4 py-2.5 text-xs hover:bg-[var(--nm-hover)]"
              >
                <div>
                  <div className="font-medium text-[var(--nm-text)]">{node.title}</div>
                  <div className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                    上次探测：{node.healthCheckedAt ? node.healthCheckedAt.slice(0, 19) : '待执行'}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusReadout status={node.healthStatus} latencyMs={node.healthLatencyMs} />
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => checkNowMutation.mutate(node.id)}
                    disabled={checkNowMutation.isPending}
                  >
                    <RefreshCw className="h-3 w-3 stroke-[1.5]" />
                    立即拨测
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Homelab 主机资源遥测配置 (Glances / Beszel / 自定义 JSON) */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
            <Cpu className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
            <span>Homelab 主机遥测数据源（仅管理员仪表条可见）</span>
          </div>
          <Switch checked={telEnabled} onCheckedChange={setTelEnabled} />
        </div>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveTelemetryMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label htmlFor="tel-provider" className="mb-1 block text-xs text-[var(--nm-text-2)]">
                监控适配器
              </label>
              <Select
                id="tel-provider"
                value={telProvider}
                onChange={(e) => setTelProvider(e.target.value as TelemetryProvider)}
              >
                <option value="custom_json">标准 JSON Endpoint</option>
                <option value="glances">Glances API</option>
                <option value="beszel">Beszel API</option>
              </Select>
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="tel-url" className="mb-1 block text-xs text-[var(--nm-text-2)]">
                遥测接口地址
              </label>
              <Input
                id="tel-url"
                value={telEndpoint}
                onChange={(e) => setTelEndpoint(e.target.value)}
                placeholder="http://192.168.1.10:61208/api/4/quicklook"
                className="font-mono-num"
              />
            </div>
          </div>

          <div>
            <label htmlFor="tel-tok" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              Bearer Token（可选，加密落盘）
            </label>
            <Input
              id="tel-tok"
              type="password"
              value={telToken}
              onChange={(e) => setTelToken(e.target.value)}
              placeholder="留空不修改"
              className="font-mono-num"
            />
          </div>

          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={saveTelemetryMutation.isPending}>
              保存遥测配置
            </Button>
            {telSaved ? <span className="text-xs text-[var(--nm-positive)]">已保存</span> : null}
          </div>
        </form>
      </div>
    </div>
  );
}
