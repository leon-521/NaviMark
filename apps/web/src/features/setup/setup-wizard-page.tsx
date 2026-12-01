import type { ImportPreviewResult, SiteAccessMode } from '@navimark/shared';
import { Badge, Button, Input } from '@navimark/ui';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, ShieldCheck, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { apiRequest } from '../../lib/api-client.js';

export function SetupWizardPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [siteName, setSiteName] = useState('NaviMark');
  const [siteSubtitle, setSiteSubtitle] = useState('精密书签启动台与自托管导航');
  const [accessMode, setAccessMode] = useState<SiteAccessMode>('dual');

  useEffect(() => {
    document.title = `初始化向导 — ${siteName.trim() || 'NaviMark'}`;
  }, [siteName]);

  // Step 3 可选导入浏览器书签
  const [importContent, setImportContent] = useState('');
  const [importFormat, setImportFormat] = useState<'html' | 'json'>('html');
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);

  const initAndLoginMutation = useMutation({
    mutationFn: async () => {
      await apiRequest('/api/v1/setup/init', {
        method: 'POST',
        body: JSON.stringify({
          username,
          password,
          siteName,
          siteSubtitle,
          siteUrl: window.location.origin,
          accessMode,
        }),
      });
      await apiRequest('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['setup-status'] });
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      setStep(3);
    },
  });

  const previewImportMutation = useMutation({
    mutationFn: ({ format, content }: { format: 'html' | 'json'; content: string }) =>
      apiRequest<ImportPreviewResult>('/api/v1/transfer/import/preview', {
        method: 'POST',
        body: JSON.stringify({ format, content, deduplicate: true }),
      }),
    onSuccess: setPreview,
  });

  const commitImportMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/v1/transfer/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          format: importFormat,
          content: importContent,
          deduplicate: true,
          defaultVisibility: 'private',
        }),
      }),
    onSuccess: () => navigate('/', { replace: true }),
  });

  const handleFileUpload = async (file: File | null) => {
    if (!file) return;
    const text = await file.text();
    const fmt = file.name.toLowerCase().endsWith('.json') ? 'json' : 'html';
    setImportFormat(fmt);
    setImportContent(text);
    previewImportMutation.mutate({ format: fmt, content: text });
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-6">
      <div className="nm-panel w-full max-w-md rounded-2xl p-6">
        <div className="mb-5 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--nm-cta-bg)] text-sm font-semibold text-[var(--nm-cta-text)]">
              <ShieldCheck className="h-4 w-4 stroke-[1.5]" />
            </span>
            <div>
              <h1 className="text-base font-semibold text-[var(--nm-text)]">
                NaviMark 首次部署初始化
              </h1>
              <p className="text-xs text-[var(--nm-text-3)]">
                三步完成自托管配置，随后向导永久锁定
              </p>
            </div>
          </div>
          <Badge active className="font-mono-num">
            {step} / 3
          </Badge>
        </div>

        {step === 1 ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              setStep(2);
            }}
          >
            <div>
              <label
                htmlFor="setup-username"
                className="mb-1.5 block text-xs text-[var(--nm-text-2)]"
              >
                管理员用户名
              </label>
              <Input
                id="setup-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
              />
            </div>

            <div>
              <label
                htmlFor="setup-password"
                className="mb-1.5 block text-xs text-[var(--nm-text-2)]"
              >
                管理员密码（至少 8 位）
              </label>
              <Input
                id="setup-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入高强度密码"
                minLength={8}
                required
              />
            </div>

            <Button type="submit" variant="primary" size="lg" className="w-full">
              下一步：站点与访问模式
              <ArrowRight className="h-3.5 w-3.5 stroke-[1.5]" />
            </Button>
          </form>
        ) : step === 2 ? (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              initAndLoginMutation.mutate();
            }}
          >
            <div>
              <label
                htmlFor="setup-sitename"
                className="mb-1.5 block text-xs text-[var(--nm-text-2)]"
              >
                站点名称
              </label>
              <Input
                id="setup-sitename"
                value={siteName}
                onChange={(e) => setSiteName(e.target.value)}
                required
              />
            </div>

            <div>
              <label
                htmlFor="setup-subtitle"
                className="mb-1.5 block text-xs text-[var(--nm-text-2)]"
              >
                站点副标题
              </label>
              <Input
                id="setup-subtitle"
                value={siteSubtitle}
                onChange={(e) => setSiteSubtitle(e.target.value)}
              />
            </div>

            <div>
              <div className="mb-1.5 block text-xs text-[var(--nm-text-2)]">默认访问模式</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAccessMode('dual')}
                  className={`cursor-pointer rounded-lg border p-2.5 text-left text-xs ${
                    accessMode === 'dual'
                      ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-text)]'
                      : 'border-[var(--nm-border)] text-[var(--nm-text-2)]'
                  }`}
                >
                  <div className="font-medium">公开 + 私有双态</div>
                  <div className="mt-0.5 text-[11px] text-[var(--nm-text-3)]">访客仅看公开书签</div>
                </button>
                <button
                  type="button"
                  onClick={() => setAccessMode('private_only')}
                  className={`cursor-pointer rounded-lg border p-2.5 text-left text-xs ${
                    accessMode === 'private_only'
                      ? 'border-[var(--nm-accent)] bg-[var(--nm-accent-soft)] text-[var(--nm-text)]'
                      : 'border-[var(--nm-border)] text-[var(--nm-text-2)]'
                  }`}
                >
                  <div className="font-medium">全站仅登录可见</div>
                  <div className="mt-0.5 text-[11px] text-[var(--nm-text-3)]">
                    未登录强制跳转认证
                  </div>
                </button>
              </div>
            </div>

            {initAndLoginMutation.error ? (
              <p className="text-xs text-[var(--nm-negative)]">
                {initAndLoginMutation.error.message}
              </p>
            ) : null}

            <div className="flex gap-2">
              <Button type="button" variant="secondary" onClick={() => setStep(1)}>
                上一步
              </Button>
              <Button
                type="submit"
                variant="primary"
                className="flex-1"
                disabled={initAndLoginMutation.isPending}
              >
                {initAndLoginMutation.isPending ? '正在初始化并锁定...' : '初始化系统并继续'}
              </Button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-lg border border-[var(--nm-border)] bg-[var(--nm-raised)] p-3 text-xs text-[var(--nm-positive)]">
              <CheckCircle2 className="h-4 w-4 shrink-0 stroke-[1.5]" />
              <span>管理员与数据库已初始化完成，初始化路由已永久锁定。</span>
            </div>

            <div className="rounded-xl border border-dashed border-[var(--nm-border-strong)] p-5 text-center">
              <Upload className="mx-auto mb-2 h-5 w-5 stroke-[1.5] text-[var(--nm-text-3)]" />
              <p className="text-xs font-medium text-[var(--nm-text)]">
                快速起步：导入浏览器书签（可选）
              </p>
              <p className="mt-1 text-[11px] text-[var(--nm-text-3)]">
                支持 Chrome / Edge / Firefox 导出的标准 Netscape HTML 或 NaviMark JSON
              </p>
              <input
                type="file"
                accept=".html,.htm,.json"
                onChange={(e) => handleFileUpload(e.target.files?.[0] ?? null)}
                className="mt-3 block w-full cursor-pointer text-xs text-[var(--nm-text-2)] file:mr-3 file:rounded-md file:border-0 file:bg-[var(--nm-raised)] file:px-3 file:py-1.5 file:text-xs file:text-[var(--nm-text)]"
              />
            </div>

            {preview ? (
              <div className="rounded-xl border border-[var(--nm-border)] bg-[var(--nm-raised)]/50 p-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-[var(--nm-text-2)]">识别到分组 / 新增书签</span>
                  <span className="font-medium text-[var(--nm-text)] font-mono-num">
                    {preview.groupCount} 组 · {preview.newBookmarkCount} 条（跳过重复{' '}
                    {preview.duplicateCount}）
                  </span>
                </div>
              </div>
            ) : null}

            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                className="flex-1"
                onClick={() => navigate('/', { replace: true })}
              >
                跳过，直接进入主页
              </Button>
              {preview ? (
                <Button
                  type="button"
                  variant="primary"
                  className="flex-1"
                  disabled={commitImportMutation.isPending}
                  onClick={() => commitImportMutation.mutate()}
                >
                  {commitImportMutation.isPending ? '正在导入...' : '一键导入并开始'}
                </Button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
