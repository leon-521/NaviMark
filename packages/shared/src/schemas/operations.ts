import { z } from 'zod';
import { GROUP_VISIBILITIES } from '../constants/index.js';
import { isSafeHttpUrl } from '../utils/url.js';

export const UpdateGroupInputSchema = z.object({
  parentId: z.string().nullable().optional(),
  name: z.string().trim().min(1, '分组名称不能为空').max(60).optional(),
  icon: z.string().max(80).nullable().optional(),
  description: z.string().max(240).nullable().optional(),
  visibility: z.enum(GROUP_VISIBILITIES).optional(),
  sortOrder: z.number().int().optional(),
});
export type UpdateGroupInput = z.infer<typeof UpdateGroupInputSchema>;

export const ReorderGroupsInputSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        parentId: z.string().nullable(),
        sortOrder: z.number().int().min(0),
      }),
    )
    .min(1)
    .max(500),
});
export type ReorderGroupsInput = z.infer<typeof ReorderGroupsInputSchema>;

export const ReorderBookmarksInputSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string(),
        groupId: z.string().nullable(),
        sortOrder: z.number().int().min(0),
        isPinned: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(1000),
});
export type ReorderBookmarksInput = z.infer<typeof ReorderBookmarksInputSchema>;

export const RenameTagInputSchema = z.object({
  name: z.string().trim().min(1, '标签名不能为空').max(40),
  color: z.string().max(30).nullable().optional(),
});
export type RenameTagInput = z.infer<typeof RenameTagInputSchema>;

export const MergeTagsInputSchema = z.object({
  sourceTagIds: z.array(z.string()).min(1, '请至少选择一个待合并标签'),
  targetTagId: z.string().min(1, '请选择目标保留标签'),
});
export type MergeTagsInput = z.infer<typeof MergeTagsInputSchema>;

export const SearchEngineInputSchema = z.object({
  name: z.string().trim().min(1, '名称不能为空').max(40),
  shortcut: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .regex(/^[a-z0-9_-]+$/i, '快捷前缀仅支持字母、数字、下划线或连字符'),
  urlTemplate: z
    .string()
    .trim()
    .url('请输入合法的搜索 URL 模板')
    .refine((val) => isSafeHttpUrl(val), '搜索 URL 模板必须以 http:// 或 https:// 开头')
    .refine((val) => val.includes('{query}'), 'URL 模板必须包含 {query} 占位符'),
  icon: z.string().max(60).default('search'),
  isDefault: z.boolean().default(false),
  enabled: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
});
export type SearchEngineInput = z.infer<typeof SearchEngineInputSchema>;

export const UpdateSearchEngineInputSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  shortcut: z
    .string()
    .trim()
    .min(1)
    .max(16)
    .regex(/^[a-z0-9_-]+$/i)
    .optional(),
  urlTemplate: z
    .string()
    .trim()
    .url()
    .refine((val) => isSafeHttpUrl(val), '搜索 URL 模板必须以 http:// 或 https:// 开头')
    .refine((val) => val.includes('{query}'), 'URL 模板必须包含 {query} 占位符')
    .optional(),
  icon: z.string().max(60).optional(),
  isDefault: z.boolean().optional(),
  enabled: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});
export type UpdateSearchEngineInput = z.infer<typeof UpdateSearchEngineInputSchema>;

export const ChangePasswordInputSchema = z.object({
  currentPassword: z.string().min(1, '请输入当前密码'),
  newPassword: z.string().min(8, '新密码长度至少 8 位').max(128),
  revokeOtherSessions: z.boolean().default(false),
});
export type ChangePasswordInput = z.infer<typeof ChangePasswordInputSchema>;

export const IMPORT_FORMATS = [
  'auto',
  'html',
  'json',
  'csv',
  'raindrop_csv',
  'sunpanel_json',
  'pintree_json',
] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];

export const ImportRequestInputSchema = z.object({
  format: z.enum(IMPORT_FORMATS).default('auto'),
  content: z
    .string()
    .min(1, '导入文件内容不能为空')
    .max(10 * 1024 * 1024),
  deduplicate: z.boolean().default(true),
  defaultVisibility: z.enum(['inherit', 'public', 'private']).default('private'),
});
export type ImportRequestInput = z.infer<typeof ImportRequestInputSchema>;

export interface ParsedImportGroup {
  name: string;
  parentName: string | null;
  visibility?: 'public' | 'private' | 'unlisted';
}

export interface ParsedImportBookmark {
  title: string;
  urlWan: string | null;
  urlLan?: string | null;
  description?: string | null;
  notes?: string | null;
  groupName: string | null;
  parentGroupName: string | null;
  tags?: string[];
  isPinned?: boolean;
  visibility?: 'inherit' | 'public' | 'private';
}

export interface ImportPreviewResult {
  format: string;
  detectedFormat?: string;
  groupCount: number;
  totalBookmarks: number;
  duplicateCount: number;
  newBookmarkCount: number;
  groups: Array<{ name: string; parentName: string | null; count: number }>;
  sampleBookmarks: Array<{
    title: string;
    url: string;
    groupName: string | null;
    isDuplicate: boolean;
  }>;
}
