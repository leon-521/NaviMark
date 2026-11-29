import { z } from 'zod';
import { BOOKMARK_VISIBILITIES } from '../constants/index.js';
import { isSafeHttpUrl } from '../utils/url.js';

export const DuplicateMergeInputSchema = z.object({
  keepBookmarkId: z.string().min(1, '请选择保留的主书签'),
  mergeBookmarkIds: z.array(z.string().min(1)).min(1, '请至少选择一个待合并书签'),
});
export type DuplicateMergeInput = z.infer<typeof DuplicateMergeInputSchema>;

export const LinkRotScanInputSchema = z.object({
  groupId: z.string().optional(),
  limit: z.number().int().min(1).max(500).default(100),
});
export type LinkRotScanInput = z.infer<typeof LinkRotScanInputSchema>;

export const ApplyRedirectInputSchema = z.object({
  targetUrl: z
    .string()
    .url('请输入合法的重定向目标 URL')
    .refine((val) => isSafeHttpUrl(val), '重定向目标必须为 http(s) URL'),
});

export const SyncPushItemSchema = z
  .object({
    id: z.string().optional(),
    groupId: z.string().nullable().optional(),
    title: z.string().trim().min(1).max(200),
    urlWan: z
      .string()
      .trim()
      .url()
      .refine((val) => isSafeHttpUrl(val), '仅支持 http(s) 协议')
      .nullable()
      .optional(),
    urlLan: z
      .string()
      .trim()
      .url()
      .refine((val) => isSafeHttpUrl(val), '仅支持 http(s) 协议')
      .nullable()
      .optional(),
    description: z.string().max(500).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    visibility: z.enum(BOOKMARK_VISIBILITIES).default('private'),
    updatedAt: z.string(),
  })
  .refine((data) => Boolean(data.urlWan || data.urlLan || data.id), {
    message: '同步书签至少需包含有效链接或已存在 ID',
  });
export type SyncPushItem = z.infer<typeof SyncPushItemSchema>;

export const SyncPushInputSchema = z.object({
  clientId: z.string().min(1).max(100),
  clientType: z.enum(['extension', 'pwa']).default('extension'),
  upserts: z.array(SyncPushItemSchema).max(500).default([]),
  deleteIds: z.array(z.string()).max(500).default([]),
  forceDeletes: z.boolean().default(false),
});
export type SyncPushInput = z.infer<typeof SyncPushInputSchema>;

/**
 * 书签双向同步防误删熔断阈值判定（TECH_STACK 4.4）
 * 当单次待删除数量 > 20 条且占总同步书签比例 > 20% 时触发熔断拦截
 */
export function isSyncCircuitBreakerTripped(
  pendingDeleteCount: number,
  totalSyncedBookmarks: number,
): boolean {
  if (totalSyncedBookmarks <= 0) return false;
  return pendingDeleteCount > 20 && pendingDeleteCount / totalSyncedBookmarks > 0.2;
}
