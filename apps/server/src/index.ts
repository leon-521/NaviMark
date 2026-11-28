import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { bootstrapDatabase, tryLoadSqliteVec } from './db/index.js';
import { startBackgroundJobs } from './jobs/scheduler.js';

async function main() {
  await bootstrapDatabase();
  const vecLoaded = await tryLoadSqliteVec();
  startBackgroundJobs();

  const app = createApp();
  serve(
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
}

main().catch((err) => {
  console.error('[navimark:server] Fatal startup error:', err);
  process.exit(1);
});
