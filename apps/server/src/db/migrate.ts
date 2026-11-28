import { bootstrapDatabase, sqlite } from './index.js';

async function run() {
  await bootstrapDatabase();
  console.log('[navimark:db] SQLite WAL & FTS5 schema initialized successfully.');
  sqlite.close();
}

run().catch((err) => {
  console.error('[navimark:db] Migration failed:', err);
  process.exit(1);
});
