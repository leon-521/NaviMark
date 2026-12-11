import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const apiTarget = process.env.VITE_API_BASE_URL ?? 'http://localhost:3000';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'NaviMark 星标导航',
        short_name: 'NaviMark',
        description: '精密书签启动台、Homelab 双链路面板与公开导航目录',
        theme_color: '#141415',
        background_color: '#141415',
        display: 'standalone',
        start_url: '/',
        share_target: {
          action: '/share-target',
          method: 'GET',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
          },
        },
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,webp}'],
        navigateFallbackDenylist: [/^\/api\//, /^\/assets\//],
      },
    }),
  ],
  build: {
    assetsDir: 'assets-web',
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/assets': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
