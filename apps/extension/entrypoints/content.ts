/**
 * NaviMark 扩展侧无限制内网探针桥接 + 当前页面实时元数据提取（TECH_STACK 4.2）
 */
export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  runAt: 'document_idle',
  main() {
    // 1. 响应 Popup 请求：直接从当前页面 DOM 提取标题、简介与高清图标（支持登录态与内网页）
    browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      const msg = message as { type?: string };
      if (msg?.type !== 'EXTRACT_PAGE_META') return false;

      // SPA 路由切换时 document.title 会实时更新而 og:title 常停留在首屏，因此优先取 document.title
      const ogTitle = document
        .querySelector<HTMLMetaElement>('meta[property="og:title"]')
        ?.content?.trim();
      const title = document.title?.trim() || ogTitle || location.hostname;

      const description =
        document
          .querySelector<HTMLMetaElement>('meta[property="og:description"]')
          ?.content?.trim() ||
        document.querySelector<HTMLMetaElement>('meta[name="description" i]')?.content?.trim() ||
        document
          .querySelector<HTMLMetaElement>('meta[name="twitter:description" i]')
          ?.content?.trim() ||
        '';

      const pickIconHref = (selector: string): string | null => {
        const el = document.querySelector<HTMLLinkElement>(selector);
        const raw = el?.getAttribute('href')?.trim();
        return raw ? el?.href || null : null;
      };

      const iconHref =
        pickIconHref('link[rel="apple-touch-icon" i]') ||
        pickIconHref('link[rel~="icon" i]') ||
        `${location.origin}/favicon.ico`;

      const selectedText = (window.getSelection()?.toString() ?? '').trim().slice(0, 600);

      sendResponse({ title, description, faviconUrl: iconHref, selectedText });
      return false;
    });

    // 2. 网页侧 LAN 探针桥接（绕过 HTTPS Mixed Content 拦截；后台严格校验仅允许已配置主站 Origin 触发）
    window.addEventListener('message', async (event) => {
      if (event.source !== window || !event.data || typeof event.data !== 'object') return;
      const msg = event.data as {
        type?: string;
        requestId?: string;
        timeoutMs?: number;
      };
      if (msg.type !== 'NAVIMARK_LAN_PROBE_REQ' || !msg.requestId) return;

      const targetOrigin = window.location.origin;
      try {
        const res = (await browser.runtime.sendMessage({
          type: 'LAN_PROBE',
          timeoutMs: msg.timeoutMs ?? 800,
        })) as { route: 'lan' | 'wan'; latencyMs: number | null };

        window.postMessage(
          {
            type: 'NAVIMARK_LAN_PROBE_RES',
            requestId: msg.requestId,
            route: res?.route ?? 'wan',
            latencyMs: res?.latencyMs ?? null,
          },
          targetOrigin,
        );
      } catch {
        window.postMessage(
          {
            type: 'NAVIMARK_LAN_PROBE_RES',
            requestId: msg.requestId,
            route: 'wan',
            latencyMs: null,
          },
          targetOrigin,
        );
      }
    });
  },
});
