import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'NaviMark 星标导航助手',
    description: '一键收藏去重、极速新标签页启动台、书签增量同步与地址栏检索',
    permissions: ['storage', 'tabs', 'bookmarks', 'alarms', 'contextMenus'],
    host_permissions: ['http://*/*', 'https://*/*'],
    omnibox: {
      keyword: 'nm',
    },
    commands: {
      _execute_action: {
        suggested_key: {
          default: 'Alt+D',
        },
        description: '唤起 NaviMark 一键收藏面板',
      },
    },
  },
});
