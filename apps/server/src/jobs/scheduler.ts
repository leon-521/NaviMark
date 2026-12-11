import { Cron } from 'croner';
import { and, eq, isNotNull, isNull, lt } from 'drizzle-orm';
import { createSqliteBackupSnapshot } from '../api/backups.routes.js';
import { readHomelabConfig } from '../api/widgets.routes.js';
import { env } from '../config/env.js';
import { db } from '../db/index.js';
import { bookmarks, groups } from '../db/schema.js';
import {
  evaluateHealthWithDebounce,
  probeBookmarkHealth,
} from '../services/health-checker.service.js';
import { runLinkRotScan } from '../services/link-rot.service.js';
import { notifyEventBackground } from '../services/notification.service.js';

let healthJob: Cron | null = null;
let backupJob: Cron | null = null;
let trashPurgeJob: Cron | null = null;
let linkRotJob: Cron | null = null;
let healthProbeRunning = false;

async function runHealthProbeCycle(): Promise<void> {
  if (healthProbeRunning) return;
  healthProbeRunning = true;
  try {
    const cfg = readHomelabConfig();
    const targets = db
      .select()
      .from(bookmarks)
      .where(and(eq(bookmarks.healthCheckEnabled, true), isNull(bookmarks.deletedAt)))
      .all();

    for (const bm of targets) {
      const url = bm.urlLan || bm.urlWan;
      if (!url) continue;
      const raw = await probeBookmarkHealth({
        targetUrl: url,
        checkType: bm.healthCheckType,
        ignoreSsl: bm.healthIgnoreSsl,
      });
      const debounced = evaluateHealthWithDebounce(
        bm.id,
        raw,
        bm.healthStatus,
        cfg.failureThreshold,
      );
      db.update(bookmarks)
        .set({
          healthStatus: debounced.status,
          healthLatencyMs: debounced.latencyMs,
          healthCheckedAt: new Date().toISOString(),
        })
        .where(eq(bookmarks.id, bm.id))
        .run();

      if (debounced.status === 'down' && bm.healthStatus !== 'down') {
        notifyEventBackground(
          'healthDown',
          {
            title: `服务离线告警：${bm.title}`,
            body: `检测地址：${url}\n状态已连续失败并转为离线，请检查目标服务或网络连通性。`,
            severity: 'error',
          },
          bm.id,
        );
      }
    }
  } finally {
    healthProbeRunning = false;
  }
}

/**
 * 动态热更新健康拨测调度周期 (1 / 5 / 15 分钟：PRD 3.1.3 & 3.6.2)
 */
export function reloadHealthCheckSchedule(intervalMin?: 1 | 5 | 15): void {
  if (env.nodeEnv === 'test') return;
  healthJob?.stop();
  const minutes = intervalMin ?? readHomelabConfig().healthCheckIntervalMin;
  healthJob = new Cron(`*/${minutes} * * * *`, () => {
    runHealthProbeCycle().catch((err) => {
      console.error('[navimark:health-job] cycle error:', err);
    });
  });
}

export function startBackgroundJobs(): void {
  if (env.nodeEnv === 'test') return;

  reloadHealthCheckSchedule();

  backupJob = new Cron('30 3 * * *', () => {
    createSqliteBackupSnapshot().catch((err) => {
      console.error('[navimark:backup-job] failed:', err);
      notifyEventBackground(
        'backupFailure',
        {
          title: '定时数据库备份失败',
          body: `SQLite 快照备份异常：${err instanceof Error ? err.message : String(err)}`,
          severity: 'error',
        },
        'nightly-backup',
      );
    });
  });

  // 每日凌晨 04:15 自动清理超过 30 天的回收站软删除记录 (PRD 3.3.4)
  trashPurgeJob = new Cron('15 4 * * *', () => {
    const cutoffIso = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    db.delete(bookmarks)
      .where(and(isNotNull(bookmarks.deletedAt), lt(bookmarks.deletedAt, cutoffIso)))
      .run();
    db.delete(groups)
      .where(and(isNotNull(groups.deletedAt), lt(groups.deletedAt, cutoffIso)))
      .run();
  });

  // 每周日凌晨 04:00 执行低频死链巡检 (PRD 3.3.3)
  linkRotJob = new Cron('0 4 * * 0', () => {
    runLinkRotScan({ limit: 300 }).catch((err) => {
      console.error('[navimark:link-rot-job] failed:', err);
    });
  });
}

export function stopBackgroundJobs(): void {
  healthJob?.stop();
  backupJob?.stop();
  trashPurgeJob?.stop();
  linkRotJob?.stop();
  healthJob = null;
  backupJob = null;
  trashPurgeJob = null;
  linkRotJob = null;
}
