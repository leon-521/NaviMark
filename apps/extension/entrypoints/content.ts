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

      const ogTitle = document
        .querySelector<HTMLMetaElement>('meta[property="og:title"]')
        ?.content?.trim();
      const title = ogTitle || document.title?.trim() || location.hostname;

      const description =
        document
          .querySelector<HTMLMetaElement>('meta[property="og:description"]')
          ?.content?.trim() ||
        document.querySelector<HTMLMetaElement>('meta[name="description"]')?.content?.trim() ||
        '';

      const iconHref =
        document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.href ||
        document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href ||
        document.querySelector<HTMLLinkElement>('link[rel="shortcut icon"]')?.href ||
        `${location.origin}/favicon.ico`;

      sendResponse({ title, description, faviconUrl: iconHref });
      return true;
    });

    // 2. 网页侧 LAN 探针桥接（绕过 HTTPS Mixed Content 拦截）
    window.addEventListener('message', async (event) => {
      if (event.source !== window || !event.data || typeof event.data !== 'object') return;
      const msg = event.data as {
        type?: string;
        requestId?: string;
        probeUrl?: string;
        timeoutMs?: number;
      };
      if (msg.type !== 'NAVIMARK_LAN_PROBE_REQ' || !msg.requestId) return;

      try {
        const res = (await browser.runtime.sendMessage({
          type: 'LAN_PROBE',
          probeUrl: msg.probeUrl,
          timeoutMs: msg.timeoutMs ?? 800,
        })) as { route: 'lan' | 'wan'; latencyMs: number | null };

        window.postMessage(
          {
            type: 'NAVIMARK_LAN_PROBE_RES',
            requestId: msg.requestId,
            route: res?.route ?? 'wan',
            latencyMs: res?.latencyMs ?? null,
          },
          '*',
        );
      } catch {
        window.postMessage(
          {
            type: 'NAVIMARK_LAN_PROBE_RES',
            requestId: msg.requestId,
            route: 'wan',
            latencyMs: null,
          },
          '*',
        );
      }
    });
  },
});
