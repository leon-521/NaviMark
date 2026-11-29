import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { bootstrapDatabase, sqlite, tryLoadSqliteVec } from './db/index.js';
import { startBackgroundJobs, stopBackgroundJobs } from './jobs/scheduler.js';

async function main() {
  await bootstrapDatabase();
  const vecLoaded = await tryLoadSqliteVec();
  startBackgroundJobs();

  const app = createApp();
  const server = serve(
    {
      fetch: app.fetch,
      hostname: env.host,
      port: env.port,
    },
    (info) => {
      console.log(
        `[navimark:server] Listening on http://${info.address}:${info.port} (env=${env.nodeEnv}, sqlite-vec=${vecLoaded ? 'enabled' : 'optional-skipped'})`,
      );
    },
  );

  // 容器停止时优雅关闭定时任务、HTTP 服务与 SQLite WAL 连接，防止数据损坏
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[navimark:server] Received ${signal}, shutting down gracefully...`);
    stopBackgroundJobs();
    server.close(() => {
      try {
        sqlite.close();
      } catch {
        // ignore already closed
      }
      process.exit(0);
    });
    setTimeout(() => {
      try {
        sqlite.close();
      } catch {
        // ignore
      }
      process.exit(0);
    }, 5000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[navimark:server] Fatal startup error:', err);
  process.exit(1);
});
