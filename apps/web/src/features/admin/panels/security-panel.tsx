import type { NotificationChannelType } from '@navimark/shared';
import { Badge, Button, Input, Select, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BookOpen,
  Database,
  Download,
  Key,
  Laptop,
  Lock,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiRequest } from '../../../lib/api-client.js';

interface ApiTokenRow {
  id: string;
  name: string;
  scopes: string;
  lastUsedAt: string | null;
  createdAt: string;
}

interface SessionRow {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  expiresAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export function SecurityPanel() {
  const queryClient = useQueryClient();
  const [tokenName, setTokenName] = useState('WXT 浏览器扩展');
  const [newlyIssuedToken, setNewlyIssuedToken] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [revokeOtherSessions, setRevokeOtherSessions] = useState(true);
  const [pwdSuccess, setPwdSuccess] = useState(false);

  // TOTP 2FA 状态
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [disablePwd, setDisablePwd] = useState('');

  const twoFaQuery = useQuery({
    queryKey: ['admin-2fa-status'],
    queryFn: () => apiRequest<{ enabled: boolean }>('/api/v1/auth/2fa/status'),
  });

  const setup2faMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ secret: string; otpauthUrl: string }>('/api/v1/auth/2fa/setup', {
        method: 'POST',
      }),
    onSuccess: setTotpSetup,
  });

  const enable2faMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/auth/2fa/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode }),
      }),
    onSuccess: async () => {
      setTotpSetup(null);
      setTotpCode('');
      await queryClient.invalidateQueries({ queryKey: ['admin-2fa-status'] });
    },
  });

  const disable2faMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/auth/2fa/disable', {
        method: 'POST',
        body: JSON.stringify({ password: disablePwd, code: totpCode }),
      }),
    onSuccess: async () => {
      setDisablePwd('');
      setTotpCode('');
      await queryClient.invalidateQueries({ queryKey: ['admin-2fa-status'] });
    },
  });

  const tokensQuery = useQuery({
    queryKey: ['admin-tokens'],
    queryFn: () => apiRequest<ApiTokenRow[]>('/api/v1/auth/tokens'),
  });

  const sessionsQuery = useQuery({
    queryKey: ['admin-sessions'],
    queryFn: () => apiRequest<SessionRow[]>('/api/v1/auth/sessions'),
  });

  const backupsQuery = useQuery({
    queryKey: ['admin-backups'],
    queryFn: () =>
      apiRequest<Array<{ filename: string; sizeBytes: number; createdAt: string }>>(
        '/api/v1/backups',
      ),
  });

  const backupConfigQuery = useQuery({
    queryKey: ['admin-backups-config'],
    queryFn: () => apiRequest<{ retentionCount: number }>('/api/v1/backups/config'),
  });

  const [retentionInput, setRetentionInput] = useState('7');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  // 异常告警通知推送配置
  const notifyQuery = useQuery({
    queryKey: ['admin-notifications'],
    queryFn: () =>
      apiRequest<{
        enabled: boolean;
        channel: NotificationChannelType;
        webhookUrl: string;
        hasSecretOrToken: boolean;
        secretPreview: string;
        chatId: string;
        events: {
          healthDown: boolean;
          authFailure: boolean;
          newVersion: boolean;
          backupFailure: boolean;
        };
      }>('/api/v1/ops/settings/notifications'),
  });
  const [notifyEnabled, setNotifyEnabled] = useState(false);
  const [notifyChannel, setNotifyChannel] = useState<NotificationChannelType>('feishu');
  const [notifyUrl, setNotifyUrl] = useState('');
  const [notifySecret, setNotifySecret] = useState('');
  const [notifyClearSecret, setNotifyClearSecret] = useState(false);
  const [notifyChatId, setNotifyChatId] = useState('');
  const [notifyEvents, setNotifyEvents] = useState({
    healthDown: true,
    authFailure: true,
    newVersion: true,
    backupFailure: true,
  });
  const [notifyMsg, setNotifyMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!notifyQuery.data) return;
    setNotifyEnabled(notifyQuery.data.enabled);
    setNotifyChannel(notifyQuery.data.channel);
    setNotifyUrl(notifyQuery.data.webhookUrl);
    setNotifyChatId(notifyQuery.data.chatId);
    setNotifyEvents(notifyQuery.data.events);
  }, [notifyQuery.data]);

  const saveNotifyMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/ops/settings/notifications', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: notifyEnabled,
          channel: notifyChannel,
          webhookUrl: notifyUrl.trim(),
          ...(notifyClearSecret
            ? { clearSecret: true }
            : notifySecret.trim()
              ? { secretOrToken: notifySecret.trim() }
              : {}),
          chatId: notifyChatId.trim(),
          events: notifyEvents,
        }),
      }),
    onSuccess: async () => {
      setNotifySecret('');
      setNotifyClearSecret(false);
      setNotifyMsg('已保存告警通知配置。');
      await queryClient.invalidateQueries({ queryKey: ['admin-notifications'] });
    },
    onError: (err) => {
      setNotifyMsg(err instanceof Error ? `保存失败：${err.message}` : '保存通知配置失败');
    },
  });

  const testNotifyMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ sent: boolean; statusCode?: number }>('/api/v1/ops/notifications/test', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      setNotifyMsg(`测试消息已发送（HTTP ${res.statusCode ?? 200}），请查收对应客户端。`);
    },
    onError: (err) => {
      setNotifyMsg(err instanceof Error ? `测试推送失败：${err.message}` : '测试推送失败');
    },
  });

  useEffect(() => {
    if (backupConfigQuery.data?.retentionCount) {
      setRetentionInput(String(backupConfigQuery.data.retentionCount));
    }
  }, [backupConfigQuery.data?.retentionCount]);

  const saveRetentionMutation = useMutation({
    mutationFn: (retentionCount: number) =>
      apiRequest<{ retentionCount: number }>('/api/v1/backups/config', {
        method: 'PUT',
        body: JSON.stringify({ retentionCount }),
      }),
    onSuccess: async (res) => {
      setBackupNotice(`已更新自动备份保留份数为最近 ${res.retentionCount} 份。`);
      await queryClient.invalidateQueries({ queryKey: ['admin-backups-config'] });
    },
  });

  const restoreBackupMutation = useMutation({
    mutationFn: (filename: string) =>
      apiRequest<{
        restoredFrom: string;
        preRestoreBackup: { filename: string } | null;
        rebuiltFtsCount: number;
      }>(`/api/v1/backups/${encodeURIComponent(filename)}/restore`, {
        method: 'POST',
      }),
    onSuccess: async (res) => {
      setBackupNotice(
        `已从快照 ${res.restoredFrom} 完成恢复（重建 ${res.rebuiltFtsCount} 条检索索引${res.preRestoreBackup ? `，恢复前已自动备份 ${res.preRestoreBackup.filename}` : ''}）。`,
      );
      await queryClient.invalidateQueries();
    },
    onError: (err) => {
      setBackupNotice(err instanceof Error ? `快照恢复失败：${err.message}` : '快照恢复失败');
    },
  });

  const triggerBackupMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/backups/trigger', { method: 'POST' }),
    onSuccess: () => {
      setBackupNotice('已生成新的 SQLite 数据库一致性快照。');
      void queryClient.invalidateQueries({ queryKey: ['admin-backups'] });
    },
  });

  const issueTokenMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ id: string; token: string }>('/api/v1/auth/tokens', {
        method: 'POST',
        body: JSON.stringify({ name: tokenName }),
      }),
    onSuccess: (data) => {
      setNewlyIssuedToken(data.token);
      queryClient.invalidateQueries({ queryKey: ['admin-tokens'] });
    },
  });

  const revokeTokenMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/auth/tokens/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-tokens'] }),
  });

  const revokeSessionMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/v1/auth/sessions/${id}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-sessions'] }),
  });

  const changePwdMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword, revokeOtherSessions }),
      }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      setPwdSuccess(true);
      setTimeout(() => setPwdSuccess(false), 2500);
      queryClient.invalidateQueries({ queryKey: ['admin-sessions'] });
    },
  });

  return (
    <div className="w-full space-y-6">
      {/* 1. 修改管理员密码 */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
          <Lock className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
          <span>修改管理员密码</span>
        </div>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            changePwdMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="sec-cur-pwd" className="mb-1 block text-xs text-[var(--nm-text-2)]">
                当前密码
              </label>
              <Input
                id="sec-cur-pwd"
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
              />
            </div>
            <div>
              <label htmlFor="sec-new-pwd" className="mb-1 block text-xs text-[var(--nm-text-2)]">
                新密码（至少 8 位）
              </label>
              <Input
                id="sec-new-pwd"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={8}
                required
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-[var(--nm-text-2)]">
            <span>修改后自动注销其他设备在线会话</span>
            <Switch checked={revokeOtherSessions} onCheckedChange={setRevokeOtherSessions} />
          </div>

          {changePwdMutation.error ? (
            <p className="text-xs text-[var(--nm-negative)]">{changePwdMutation.error.message}</p>
          ) : null}
          {pwdSuccess ? <p className="text-xs text-[var(--nm-positive)]">密码已更新</p> : null}

          <Button type="submit" variant="primary" disabled={changePwdMutation.isPending}>
            更新密码
          </Button>
        </form>
      </div>

      {/* 2. API Token 签发与吊销 */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
          <Key className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
          <span>浏览器扩展与开放 API Token</span>
        </div>
        <div className="flex max-w-md gap-2">
          <Input
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="Token 备注名称"
          />
          <Button variant="primary" onClick={() => issueTokenMutation.mutate()}>
            签发 Token
          </Button>
        </div>

        {newlyIssuedToken ? (
          <div className="rounded-lg border border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] p-3 text-xs font-mono-num">
            明文仅展示一次，请立即复制保存：{newlyIssuedToken}
          </div>
        ) : null}

        <div className="divide-y divide-[var(--nm-border)] rounded-lg border border-[var(--nm-border)]">
          {(tokensQuery.data ?? []).map((t) => (
            <div key={t.id} className="flex items-center justify-between px-3 py-2.5 text-xs">
              <div>
                <div className="font-medium text-[var(--nm-text)]">{t.name}</div>
                <div className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                  权限：{t.scopes} · 最近使用：{t.lastUsedAt ? t.lastUsedAt.slice(0, 10) : '未使用'}
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                title="吊销 Token"
                onClick={() => revokeTokenMutation.mutate(t.id)}
              >
                <Trash2 className="h-3.5 w-3.5 stroke-[1.5]" />
              </Button>
            </div>
          ))}
        </div>
      </div>

      {/* 3. 在线会话管理 */}
      <div className="nm-panel space-y-3 rounded-xl p-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
          <Laptop className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
          <span>活跃登录会话 ({sessionsQuery.data?.length ?? 0})</span>
        </div>
        <div className="divide-y divide-[var(--nm-border)] rounded-lg border border-[var(--nm-border)]">
          {(sessionsQuery.data ?? []).map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium text-[var(--nm-text)]">
                    {s.userAgent?.slice(0, 64) || '未知客户端'}
                  </span>
                  {s.isCurrent ? <Badge active>当前设备</Badge> : null}
                </div>
                <div className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                  IP：{s.ipAddress ?? 'local'} · 登录于 {s.createdAt.slice(0, 10)}
                </div>
              </div>
              {!s.isCurrent ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => revokeSessionMutation.mutate(s.id)}
                >
                  强制下线
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      </div>

      {/* 4. SQLite 一致性快照备份与一键下载/恢复 (PRD 3.6.2 & 7.2.5) */}
      <div className="nm-panel space-y-3 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
            <Database className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
            <span>
              SQLite 数据库快照备份（保留近 {backupConfigQuery.data?.retentionCount ?? 7} 份）
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-xs text-[var(--nm-text-2)]">
              <span>保留份数</span>
              <Input
                type="number"
                min={1}
                max={30}
                value={retentionInput}
                onChange={(e) => setRetentionInput(e.target.value)}
                className="h-7 w-16 text-center font-mono-num text-xs"
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={saveRetentionMutation.isPending}
                onClick={() => {
                  const n = Math.min(30, Math.max(1, Number.parseInt(retentionInput, 10) || 7));
                  setRetentionInput(String(n));
                  saveRetentionMutation.mutate(n);
                }}
              >
                保存
              </Button>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => triggerBackupMutation.mutate()}
              disabled={triggerBackupMutation.isPending}
            >
              {triggerBackupMutation.isPending ? '正在生成快照...' : '立即生成备份快照'}
            </Button>
          </div>
        </div>

        {backupNotice ? (
          <p className="text-xs text-[var(--nm-accent-ink)]">{backupNotice}</p>
        ) : null}

        {(backupsQuery.data ?? []).length === 0 ? (
          <p className="text-xs text-[var(--nm-text-3)]">
            暂无快照文件，点击右上角可立即生成 SQLite 一致性备份。
          </p>
        ) : (
          <div className="divide-y divide-[var(--nm-border)] rounded-lg border border-[var(--nm-border)]">
            {(backupsQuery.data ?? []).map((b) => (
              <div
                key={b.filename}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-[var(--nm-text)] font-mono-num">
                    {b.filename}
                  </div>
                  <div className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                    {(b.sizeBytes / 1024).toFixed(1)} KB · {b.createdAt.slice(0, 19)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={restoreBackupMutation.isPending}
                    onClick={() => {
                      if (
                        window.confirm(
                          `确认从快照 ${b.filename} 恢复数据库吗？恢复前系统会自动为当前数据生成一份安全备份。`,
                        )
                      ) {
                        restoreBackupMutation.mutate(b.filename);
                      }
                    }}
                  >
                    <RotateCcw className="h-3 w-3 stroke-[1.5]" />
                    恢复
                  </Button>
                  <a
                    href={`/api/v1/backups/${encodeURIComponent(b.filename)}/download`}
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2.5 text-xs text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]"
                  >
                    <Download className="h-3 w-3 stroke-[1.5]" />
                    下载
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 6. 异常告警与消息推送通道 (飞书 / 钉钉 / 企业微信 / Telegram / Bark / Webhook) */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
            <Bell className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
            <span>异常告警与消息推送</span>
          </div>
          <div className="flex items-center gap-2 text-xs text-[var(--nm-text-2)]">
            <span>启用推送</span>
            <Switch checked={notifyEnabled} onCheckedChange={setNotifyEnabled} />
          </div>
        </div>

        <p className="text-xs text-[var(--nm-text-3)]">
          支持 Homelab
          服务离线、异常登录试探、发现新版本与定时备份失败时主动推送到手机或群机器人（内置冷却防刷屏）。
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="nt-channel" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              推送通道
            </label>
            <Select
              id="nt-channel"
              value={notifyChannel}
              onChange={(e) => setNotifyChannel(e.target.value as NotificationChannelType)}
            >
              <option value="feishu">飞书机器人（Webhook）</option>
              <option value="dingtalk">钉钉机器人（Webhook）</option>
              <option value="wecom">企业微信机器人（Webhook）</option>
              <option value="telegram">Telegram Bot</option>
              <option value="bark">Bark（iOS 推送）</option>
              <option value="webhook">通用自定义 Webhook</option>
            </Select>
          </div>
          <div>
            <label htmlFor="nt-url" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              {notifyChannel === 'telegram'
                ? 'API 代理地址（留空默认 api.telegram.org）'
                : notifyChannel === 'bark'
                  ? 'Bark 推送地址（含 Device Key）'
                  : 'Webhook URL'}
            </label>
            <Input
              id="nt-url"
              value={notifyUrl}
              onChange={(e) => setNotifyUrl(e.target.value)}
              placeholder={
                notifyChannel === 'telegram'
                  ? 'https://api.telegram.org'
                  : notifyChannel === 'bark'
                    ? 'https://api.day.app/你的Key'
                    : 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
              }
              className="font-mono-num text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="nt-secret" className="mb-1 block text-xs text-[var(--nm-text-2)]">
              {notifyChannel === 'telegram'
                ? 'Telegram Bot Token'
                : notifyChannel === 'webhook'
                  ? 'Bearer Token（可选）'
                  : '加签密钥 Secret（可选）'}
            </label>
            <Input
              id="nt-secret"
              type="password"
              value={notifySecret}
              onChange={(e) => {
                setNotifySecret(e.target.value);
                if (e.target.value.trim()) setNotifyClearSecret(false);
              }}
              placeholder={
                notifyQuery.data?.hasSecretOrToken && !notifyClearSecret
                  ? `已加密保存 (${notifyQuery.data.secretPreview})，留空不修改`
                  : '按需填写，落盘采用 AES-256-GCM 加密'
              }
              className="font-mono-num text-xs"
            />
            {notifyQuery.data?.hasSecretOrToken ? (
              <label className="mt-1 inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--nm-text-3)]">
                <input
                  type="checkbox"
                  checked={notifyClearSecret}
                  onChange={(e) => setNotifyClearSecret(e.target.checked)}
                  className="accent-[var(--nm-accent)]"
                />
                <span>保存时清除已存储的密钥/Token</span>
              </label>
            ) : null}
          </div>
          {notifyChannel === 'telegram' ? (
            <div>
              <label htmlFor="nt-chatid" className="mb-1 block text-xs text-[var(--nm-text-2)]">
                Telegram Chat ID
              </label>
              <Input
                id="nt-chatid"
                value={notifyChatId}
                onChange={(e) => setNotifyChatId(e.target.value)}
                placeholder="例如：123456789 或 -100xxxxxxxx"
                className="font-mono-num text-xs"
              />
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]/35 p-3 text-xs sm:grid-cols-4">
          {(
            [
              ['healthDown', '服务离线告警'],
              ['authFailure', '登录异常告警'],
              ['newVersion', '发现新版本提醒'],
              ['backupFailure', '定时备份失败'],
            ] as const
          ).map(([key, label]) => (
            <label
              key={key}
              className="flex cursor-pointer items-center gap-2 text-[var(--nm-text-2)]"
            >
              <input
                type="checkbox"
                checked={notifyEvents[key]}
                onChange={(e) => setNotifyEvents((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="accent-[var(--nm-accent)]"
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        {notifyMsg ? <p className="text-xs text-[var(--nm-accent-ink)]">{notifyMsg}</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            disabled={saveNotifyMutation.isPending}
            onClick={() => saveNotifyMutation.mutate()}
          >
            {saveNotifyMutation.isPending ? '保存中...' : '保存通知配置'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={testNotifyMutation.isPending}
            onClick={() => testNotifyMutation.mutate()}
          >
            <Send className="h-3.5 w-3.5 stroke-[1.5]" />
            {testNotifyMutation.isPending ? '发送中...' : '发送测试通知'}
          </Button>
        </div>
      </div>

      {/* 5. TOTP 二步验证 (2FA) 与 OpenAPI 文档入口 */}
      <div className="nm-panel space-y-4 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
            <ShieldCheck className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
            <span>TOTP 二步验证（2FA）</span>
          </div>
          <Badge active={Boolean(twoFaQuery.data?.enabled)}>
            {twoFaQuery.data?.enabled ? '已开启保护' : '未开启'}
          </Badge>
        </div>

        {twoFaQuery.data?.enabled ? (
          <div className="space-y-3 text-xs">
            <p className="text-[var(--nm-text-2)]">
              当前账号登录已受 TOTP 动态验证码保护。如需关闭，请验证密码和当前 6 位验证码：
            </p>
            <div className="grid max-w-md grid-cols-2 gap-2">
              <Input
                type="password"
                value={disablePwd}
                onChange={(e) => setDisablePwd(e.target.value)}
                placeholder="管理员密码"
              />
              <Input
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="6 位动态码"
                maxLength={6}
                className="font-mono-num"
              />
            </div>
            {disable2faMutation.error ? (
              <p className="text-xs text-[var(--nm-negative)]">
                {disable2faMutation.error.message}
              </p>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              disabled={disable2faMutation.isPending}
              onClick={() => disable2faMutation.mutate()}
            >
              关闭 2FA
            </Button>
          </div>
        ) : totpSetup ? (
          <div className="space-y-3 text-xs">
            <p className="text-[var(--nm-text-2)]">
              请在 Authenticator（Google Authenticator / 1Password / Bitwarden）中添加以下密钥：
            </p>
            <div className="rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-3 font-mono-num text-[11px] break-all">
              <div>Secret: {totpSetup.secret}</div>
              <div className="mt-1 text-[var(--nm-text-3)]">{totpSetup.otpauthUrl}</div>
            </div>
            {enable2faMutation.error ? (
              <p className="text-xs text-[var(--nm-negative)]">{enable2faMutation.error.message}</p>
            ) : null}
            <div className="flex max-w-xs gap-2">
              <Input
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="输入 6 位动态码确认"
                maxLength={6}
                className="font-mono-num"
              />
              <Button
                variant="primary"
                size="sm"
                onClick={() => enable2faMutation.mutate()}
                disabled={enable2faMutation.isPending}
              >
                验证并启用
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => setup2faMutation.mutate()}>
            生成 TOTP 绑定密钥
          </Button>
        )}

        <div className="flex items-center justify-between border-t border-[var(--nm-border)] pt-3 text-xs">
          <span className="flex items-center gap-1.5 text-[var(--nm-text-2)]">
            <BookOpen className="h-3.5 w-3.5 stroke-[1.5]" />
            开放 REST API 规范（OpenAPI 3.1 JSON）
          </span>
          <a
            href="/api/v1/openapi.json"
            target="_blank"
            rel="noopener noreferrer"
            className="text-[var(--nm-accent-ink)] font-mono-num hover:underline"
          >
            /api/v1/openapi.json
          </a>
        </div>
      </div>
    </div>
  );
}
