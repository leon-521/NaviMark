import type { PublicBookmarkDTO, PublicGroupDTO } from '@navimark/shared';
import { Button, Input } from '@navimark/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiRequestError, apiRequest } from '../../lib/api-client.js';
import { applyDocumentFavicon } from '../../lib/site-branding.js';
import { BookmarkIndexCard } from '../bookmarks/bookmark-index-card.js';

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

export function ShareGroupPage() {
  const { token } = useParams<{ token: string }>();
  const queryClient = useQueryClient();
  const [password, setPassword] = useState('');
  const isMobileViewport = useMediaQuery('(max-width: 767px)');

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

  const shareQuery = useQuery({
    queryKey: ['public-share', token],
    queryFn: () =>
      apiRequest<{ group: PublicGroupDTO; bookmarks: PublicBookmarkDTO[] }>(
        `/api/v1/public/share/${token}`,
      ),
    enabled: Boolean(token),
    retry: false,
  });

  const siteTitle = setupQuery.data?.siteName?.trim() || 'NaviMark';

  useEffect(() => {
    const grpName = shareQuery.data?.group.name;
    document.title = grpName ? `${grpName} — ${siteTitle}` : `专题分享 — ${siteTitle}`;
  }, [shareQuery.data?.group.name, siteTitle]);

  useEffect(() => {
    applyDocumentFavicon(setupQuery.data?.faviconUrl ?? setupQuery.data?.logoUrl);
  }, [setupQuery.data?.faviconUrl, setupQuery.data?.logoUrl]);

  const verifyMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/public/share/${token}/verify`, {
        method: 'POST',
        body: JSON.stringify({ password }),
      }),
    onSuccess: async () => {
      setPassword('');
      await queryClient.invalidateQueries({ queryKey: ['public-share', token] });
    },
  });

  const isPasswordRequired =
    shareQuery.error instanceof ApiRequestError &&
    shareQuery.error.code === 'SHARE_PASSWORD_REQUIRED';

  return (
    <div className="mx-auto min-h-screen max-w-5xl overflow-x-clip p-4 sm:p-6">
      <header className="mb-8 flex items-center justify-between border-b border-[var(--nm-border)] pb-4">
        <div className="flex items-center gap-2.5">
          <Share2 className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
          <div>
            <h1 className="text-base font-semibold text-[var(--nm-text)]">
              {shareQuery.data?.group.name ?? '专题分享目录'}
            </h1>
            {shareQuery.data?.group.description ? (
              <p className="text-xs text-[var(--nm-text-3)]">{shareQuery.data.group.description}</p>
            ) : null}
          </div>
        </div>
        <Link to="/" className="text-xs text-[var(--nm-text-2)] hover:text-[var(--nm-text)]">
          访问主导航站
        </Link>
      </header>

      {isPasswordRequired ? (
        <div className="nm-panel mx-auto max-w-sm rounded-2xl p-6">
          <div className="mb-4 flex items-center gap-2.5">
            <Lock className="h-4 w-4 stroke-[1.5] text-[var(--nm-accent)]" />
            <div>
              <h2 className="text-sm font-semibold text-[var(--nm-text)]">输入访问密码</h2>
              <p className="text-xs text-[var(--nm-text-3)]">该专题分享分组已开启加密保护</p>
            </div>
          </div>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              verifyMutation.mutate();
            }}
          >
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入分享密码"
              required
            />
            {verifyMutation.error ? (
              <p className="text-xs text-[var(--nm-negative)]">{verifyMutation.error.message}</p>
            ) : null}
            <Button
              type="submit"
              variant="primary"
              className="w-full"
              disabled={verifyMutation.isPending}
            >
              {verifyMutation.isPending ? '正在验证...' : '解锁专题内容'}
            </Button>
          </form>
        </div>
      ) : shareQuery.error ? (
        <div className="nm-panel rounded-xl p-8 text-center text-xs text-[var(--nm-negative)]">
          {shareQuery.error.message}
        </div>
      ) : (
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-4 sm:gap-2.5 md:grid-cols-2 md:gap-4 lg:grid-cols-3">
          {(shareQuery.data?.bookmarks ?? []).map((bm, idx) => (
            <BookmarkIndexCard
              key={bm.id}
              item={bm}
              index={idx}
              viewMode="card"
              layout={isMobileViewport ? 'pinned-tile' : 'default'}
              activeRoute="wan"
              isOwnerView={false}
            />
          ))}
        </div>
      )}
    </div>
  );
}
