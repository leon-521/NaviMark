import { Badge, Button, Input, Switch } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Database, Download, Key, Laptop, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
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

  const triggerBackupMutation = useMutation({
    mutationFn: () => apiRequest('/api/v1/backups/trigger', { method: 'POST' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['admin-backups'] }),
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

      {/* 4. SQLite 一致性快照备份与一键下载 (PRD 3.6.2 & 7.2.5) */}
      <div className="nm-panel space-y-3 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-[var(--nm-text)]">
            <Database className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
            <span>SQLite 数据库快照备份（保留近 7 份）</span>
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

        {(backupsQuery.data ?? []).length === 0 ? (
          <p className="text-xs text-[var(--nm-text-3)]">
            暂无快照文件，点击右上角可立即生成 SQLite 一致性备份。
          </p>
        ) : (
          <div className="divide-y divide-[var(--nm-border)] rounded-lg border border-[var(--nm-border)]">
            {(backupsQuery.data ?? []).map((b) => (
              <div
                key={b.filename}
                className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-[var(--nm-text)] font-mono-num">
                    {b.filename}
                  </div>
                  <div className="text-[11px] text-[var(--nm-text-3)] font-mono-num">
                    {(b.sizeBytes / 1024).toFixed(1)} KB · {b.createdAt.slice(0, 19)}
                  </div>
                </div>
                <a
                  href={`/api/v1/backups/${encodeURIComponent(b.filename)}/download`}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--nm-border)] bg-[var(--nm-raised)] px-2.5 text-xs text-[var(--nm-text)] hover:border-[var(--nm-border-strong)]"
                >
                  <Download className="h-3 w-3 stroke-[1.5]" />
                  下载
                </a>
              </div>
            ))}
          </div>
        )}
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
