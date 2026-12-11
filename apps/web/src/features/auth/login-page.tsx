import { Button, Input } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ApiRequestError, apiRequest } from '../../lib/api-client.js';
import { applyDocumentFavicon } from '../../lib/site-branding.js';

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const rawRedirect = searchParams.get('redirect') ?? '';
  const safeRedirect = (() => {
    if (
      !rawRedirect.startsWith('/') ||
      rawRedirect.startsWith('//') ||
      rawRedirect.startsWith('/\\') ||
      /[\r\n\0]/.test(rawRedirect)
    ) {
      return '/';
    }
    try {
      const parsed = new URL(rawRedirect, window.location.origin);
      if (parsed.origin !== window.location.origin || parsed.pathname === '/login') return '/';
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return '/';
    }
  })();
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [requireTotp, setRequireTotp] = useState(false);

  const setupQuery = useQuery({
    queryKey: ['setup-status'],
    queryFn: () =>
      apiRequest<{
        initialized: boolean;
        siteName?: string;
        siteSubtitle?: string;
        logoUrl?: string | null;
        faviconUrl?: string | null;
      }>('/api/v1/setup/status'),
    staleTime: 60_000,
  });

  const siteTitle = setupQuery.data?.siteName?.trim() || 'NaviMark';

  useEffect(() => {
    document.title = `登录 — ${siteTitle}`;
  }, [siteTitle]);

  useEffect(() => {
    applyDocumentFavicon(setupQuery.data?.faviconUrl ?? setupQuery.data?.logoUrl);
  }, [setupQuery.data?.faviconUrl, setupQuery.data?.logoUrl]);

  const loginMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          ...(totpCode.trim() ? { totpCode: totpCode.trim() } : {}),
        }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      navigate(safeRedirect, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiRequestError && err.code === 'TOTP_REQUIRED') {
        setRequireTotp(true);
      }
    },
  });

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="nm-panel w-full max-w-sm rounded-2xl p-6">
        <div className="mb-6 flex items-center gap-3">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)]">
            <KeyRound className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
          </span>
          <div>
            <h1 className="text-sm font-semibold text-[var(--nm-text)]">
              {siteTitle} · 解锁私有工作台
            </h1>
            <p className="text-xs text-[var(--nm-text-3)]">验证管理员身份以访问内网服务与控制台</p>
          </div>
        </div>

        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            loginMutation.mutate();
          }}
        >
          <div>
            <label
              htmlFor="login-username"
              className="mb-1.5 block text-xs text-[var(--nm-text-2)]"
            >
              用户名
            </label>
            <Input
              id="login-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1.5 block text-xs text-[var(--nm-text-2)]"
            >
              密码
            </label>
            <Input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>

          {requireTotp ? (
            <div>
              <label
                htmlFor="login-totp"
                className="mb-1.5 flex items-center gap-1.5 text-xs text-[var(--nm-accent-ink)]"
              >
                <ShieldCheck className="h-3.5 w-3.5 stroke-[1.5]" />6 位 TOTP 二步验证码
              </label>
              <Input
                id="login-totp"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="000000"
                maxLength={6}
                className="font-mono-num tracking-widest"
                autoFocus
                required
              />
            </div>
          ) : null}

          {loginMutation.error ? (
            <p className="text-xs text-[var(--nm-negative)]">{loginMutation.error.message}</p>
          ) : null}

          <Button
            type="submit"
            variant="primary"
            size="lg"
            className="w-full"
            disabled={loginMutation.isPending}
          >
            {loginMutation.isPending ? '正在登录...' : '登录工作台'}
          </Button>

          <div className="text-center">
            <Link to="/" className="text-xs text-[var(--nm-text-3)] hover:text-[var(--nm-text)]">
              返回公开导航主页
            </Link>
          </div>
        </form>
      </div>
    </div>
  );
}
