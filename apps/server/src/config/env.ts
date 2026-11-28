import fs from 'node:fs';
import path from 'node:path';

export interface ServerEnv {
  nodeEnv: 'development' | 'production' | 'test';
  host: string;
  port: number;
  dataDir: string;
  dbPath: string;
  faviconsDir: string;
  wallpapersDir: string;
  backupsDir: string;
  webDistDir: string;
  appSecret: string;
  initAdminUser?: string;
  initAdminPass?: string;
  initSiteName?: string;
}

export function loadEnv(): ServerEnv {
  const nodeEnv = (process.env.NODE_ENV as ServerEnv['nodeEnv'] | undefined) ?? 'development';
  const host = process.env.HOST ?? '0.0.0.0';
  const port = Number(process.env.PORT ?? 3000);
  const dataDir = path.resolve(process.env.DATA_DIR ?? './data');
  const faviconsDir = path.join(dataDir, 'assets', 'favicons');
  const wallpapersDir = path.join(dataDir, 'assets', 'wallpapers');
  const backupsDir = path.join(dataDir, 'backups');
  const webDistDir = path.resolve(process.env.WEB_DIST_DIR ?? '../web/dist');

  if (nodeEnv !== 'test') {
    for (const dir of [dataDir, faviconsDir, wallpapersDir, backupsDir]) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  return {
    nodeEnv,
    host,
    port,
    dataDir,
    dbPath: nodeEnv === 'test' ? ':memory:' : path.join(dataDir, 'navimark.db'),
    faviconsDir,
    wallpapersDir,
    backupsDir,
    webDistDir,
    appSecret: process.env.APP_SECRET ?? 'navimark-dev-fallback-secret-please-override-in-prod',
    initAdminUser: process.env.INIT_ADMIN_USER,
    initAdminPass: process.env.INIT_ADMIN_PASS,
    initSiteName: process.env.INIT_SITE_NAME,
  };
}

export const env = loadEnv();
