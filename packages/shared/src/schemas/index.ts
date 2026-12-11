import { z } from 'zod';
import {
  BOOKMARK_VISIBILITIES,
  GROUP_VISIBILITIES,
  HEALTH_CHECK_TYPES,
  HEALTH_STATUSES,
  ICON_TYPES,
  LINK_CHECK_STATUSES,
  SITE_ACCESS_MODES,
  THEME_MODES,
  VIEW_MODES,
} from '../constants/index.js';
import { isSafeHttpUrl } from '../utils/url.js';

export const httpUrlSchema = (message = '请输入合法的 http(s) URL') =>
  z
    .string()
    .trim()
    .url(message)
    .refine((val) => isSafeHttpUrl(val), message);

// ============================================================================
// 统一 API 响应信封契约
// ============================================================================
export const ApiErrorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});

export const createApiSuccessSchema = <T extends z.ZodTypeAny>(dataSchema: T) =>
  z.object({
    ok: z.literal(true),
    data: dataSchema,
  });

export const ApiErrorResponseSchema = z.object({
  ok: z.literal(false),
  error: ApiErrorBodySchema,
});

// ============================================================================
// 标签 Schema
// ============================================================================
export const TagSchema = z
  .object({
    id: z.string(),
    name: z.string().min(1).max(40),
    color: z.string().nullable().optional(),
  })
  .strip();
export type TagDTO = z.infer<typeof TagSchema>;

// ============================================================================
// 双 DTO 物理隔离：Public vs Private 书签契约 (PRD 2.2 & 7.2 / TECH_STACK 4.5)
// 公开 Schema 使用 .strip() 强制擦除 urlLan / notes / healthCheck* / visibility 等私有字段
// ============================================================================
export const PublicBookmarkSchema = z
  .object({
    id: z.string(),
    groupId: z.string().nullable(),
    title: z.string(),
    urlWan: z.string().nullable(),
    description: z.string().nullable(),
    aiSummary: z.string().nullable(),
    iconType: z.enum(ICON_TYPES),
    iconValue: z.string().nullable(),
    isPinned: z.boolean(),
    sortOrder: z.number().int(),
    tags: z.array(TagSchema).default([]),
  })
  .strip();
export type PublicBookmarkDTO = z.infer<typeof PublicBookmarkSchema>;

export const PrivateBookmarkSchema = PublicBookmarkSchema.extend({
  urlLan: z.string().nullable(),
  normalizedUrl: z.string().nullable(),
  notes: z.string().nullable(),
  visibility: z.enum(BOOKMARK_VISIBILITIES),
  clickCount: z.number().int(),
  lastVisitedAt: z.string().nullable(),
  healthCheckEnabled: z.boolean(),
  healthCheckType: z.enum(HEALTH_CHECK_TYPES),
  healthIgnoreSsl: z.boolean(),
  healthStatus: z.enum(HEALTH_STATUSES),
  healthLatencyMs: z.number().int().nullable(),
  healthCheckedAt: z.string().nullable(),
  linkCheckStatus: z.enum(LINK_CHECK_STATUSES).nullable(),
  linkCheckedAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PrivateBookmarkDTO = z.infer<typeof PrivateBookmarkSchema>;

// ============================================================================
// 双 DTO 物理隔离：Public vs Private 分组契约（最多 2 级层级）
// ============================================================================
const PublicGroupBaseSchema = z
  .object({
    id: z.string(),
    parentId: z.string().nullable(),
    name: z.string(),
    icon: z.string().nullable(),
    description: z.string().nullable(),
    sortOrder: z.number().int(),
  })
  .strip();

export type PublicGroupDTO = z.infer<typeof PublicGroupBaseSchema> & {
  children?: PublicGroupDTO[];
};

export const PublicGroupSchema: z.ZodType<PublicGroupDTO> = PublicGroupBaseSchema.extend({
  children: z.lazy(() => z.array(PublicGroupSchema)).optional(),
}).strip();

const PrivateGroupBaseSchema = PublicGroupBaseSchema.extend({
  visibility: z.enum(GROUP_VISIBILITIES),
  shareToken: z.string().nullable(),
  hasSharePassword: z.boolean(),
  shareExpiresAt: z.string().nullable(),
  deletedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type PrivateGroupDTO = z.infer<typeof PrivateGroupBaseSchema> & {
  children?: PrivateGroupDTO[];
};

export const PrivateGroupSchema: z.ZodType<PrivateGroupDTO> = PrivateGroupBaseSchema.extend({
  children: z.lazy(() => z.array(PrivateGroupSchema)).optional(),
});

// ============================================================================
// 站点配置、初始化向导与认证入参校验 Schema
// ============================================================================
const safeBrandAssetUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine(
    (val) => {
      if (!val) return true;
      if (val.startsWith('/assets/') && !val.startsWith('//') && !val.includes('..')) return true;
      try {
        const u = new URL(val);
        return u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        return false;
      }
    },
    { message: '图标地址仅支持站内 /assets/... 或合法的 http(s) URL' },
  )
  .transform((val) => (val ? val : null));

export const PublicSiteConfigSchema = z
  .object({
    siteName: z.string().default('NaviMark'),
    siteSubtitle: z.string().default('精密书签启动台与资源导航'),
    siteUrl: z.string().default(''),
    logoUrl: safeBrandAssetUrlSchema.nullable().default(null),
    faviconUrl: safeBrandAssetUrlSchema.nullable().default(null),
    accessMode: z.enum(SITE_ACCESS_MODES).default('dual'),
    defaultTheme: z.enum(THEME_MODES).default('dark'),
    defaultViewMode: z.enum(VIEW_MODES).default('card'),
    footerText: z.string().default(''),
    icpNumber: z.string().default(''),
    extensionDownloadUrl: z.string().default(''),
    socialLinks: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(40),
          url: z
            .string()
            .trim()
            .refine(
              (val) => {
                if (/^mailto:[^\s@]+@[^\s@]+\.[^\s@]+$/i.test(val)) return true;
                try {
                  const u = new URL(val);
                  return u.protocol === 'http:' || u.protocol === 'https:';
                } catch {
                  return false;
                }
              },
              { message: '请输入合法的 http(s) 或 mailto: 链接' },
            ),
        }),
      )
      .max(12)
      .default([]),
  })
  .strip();
export type PublicSiteConfigDTO = z.infer<typeof PublicSiteConfigSchema>;

export const SetupStatusSchema = z.object({
  initialized: z.boolean(),
});
export type SetupStatusDTO = z.infer<typeof SetupStatusSchema>;

export const SetupInitInputSchema = z.object({
  username: z
    .string()
    .trim()
    .min(3, '用户名至少 3 个字符')
    .max(32, '用户名最多 32 个字符')
    .regex(/^[a-zA-Z0-9_-]+$/, '用户名仅支持字母、数字、下划线和连字符'),
  password: z.string().min(8, '密码长度至少 8 位').max(128),
  siteName: z.string().trim().min(1).max(60).default('NaviMark'),
  siteSubtitle: z.string().trim().max(140).default('个人效率启动台与自托管导航'),
  siteUrl: httpUrlSchema('请输入合法的站点 URL').or(z.literal('')).default(''),
  accessMode: z.enum(SITE_ACCESS_MODES).default('dual'),
});
export type SetupInitInput = z.infer<typeof SetupInitInputSchema>;

export const LoginInputSchema = z.object({
  username: z.string().trim().min(1),
  password: z.string().min(1),
  totpCode: z.string().length(6).optional(),
});
export type LoginInput = z.infer<typeof LoginInputSchema>;

// ============================================================================
// 书签与分组写入入参 Schema
// ============================================================================
export const CreateBookmarkInputSchema = z
  .object({
    groupId: z.string().nullable().default(null),
    title: z.string().trim().min(1, '标题不能为空').max(200),
    urlWan: httpUrlSchema('请输入合法的外网 http(s) URL').nullable().default(null),
    urlLan: httpUrlSchema('请输入合法的内网 http(s) URL').nullable().default(null),
    description: z.string().max(500).nullable().default(null),
    notes: z.string().max(2000).nullable().default(null),
    iconType: z.enum(ICON_TYPES).default('letter'),
    iconValue: z.string().max(500).nullable().default(null),
    visibility: z.enum(BOOKMARK_VISIBILITIES).default('inherit'),
    isPinned: z.boolean().default(false),
    sortOrder: z.number().int().min(0).default(0),
    tagNames: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    healthCheckEnabled: z.boolean().default(false),
    healthCheckType: z.enum(HEALTH_CHECK_TYPES).default('http'),
    healthIgnoreSsl: z.boolean().default(false),
  })
  .refine((data) => Boolean(data.urlWan || data.urlLan), {
    message: '外网地址与内网地址至少填写一项',
    path: ['urlWan'],
  });
export type CreateBookmarkInput = z.infer<typeof CreateBookmarkInputSchema>;

export const UpdateBookmarkInputSchema = z
  .object({
    groupId: z.string().nullable().optional(),
    title: z.string().trim().min(1).max(200).optional(),
    urlWan: httpUrlSchema('请输入合法的外网 http(s) URL').nullable().optional(),
    urlLan: httpUrlSchema('请输入合法的内网 http(s) URL').nullable().optional(),
    description: z.string().max(500).nullable().optional(),
    aiSummary: z.string().max(500).nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
    iconType: z.enum(ICON_TYPES).optional(),
    iconValue: z.string().max(500).nullable().optional(),
    visibility: z.enum(BOOKMARK_VISIBILITIES).optional(),
    isPinned: z.boolean().optional(),
    sortOrder: z.number().int().min(0).optional(),
    tagNames: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    healthCheckEnabled: z.boolean().optional(),
    healthCheckType: z.enum(HEALTH_CHECK_TYPES).optional(),
    healthIgnoreSsl: z.boolean().optional(),
  })
  .refine((data) => !(data.urlWan === null && data.urlLan === null), {
    message: '外网地址与内网地址不能同时为空',
    path: ['urlWan'],
  });
export type UpdateBookmarkInput = z.infer<typeof UpdateBookmarkInputSchema>;

export const BatchBookmarkActionSchema = z.object({
  bookmarkIds: z.array(z.string()).min(1).max(500),
  action: z.enum([
    'move_group',
    'set_visibility',
    'add_tags',
    'remove_tags',
    'soft_delete',
    'restore',
  ]),
  groupId: z.string().nullable().optional(),
  visibility: z.enum(BOOKMARK_VISIBILITIES).optional(),
  tagNames: z.array(z.string()).optional(),
});
export type BatchBookmarkActionInput = z.infer<typeof BatchBookmarkActionSchema>;

export const CreateGroupInputSchema = z.object({
  parentId: z.string().nullable().default(null),
  name: z.string().trim().min(1).max(60),
  icon: z.string().max(80).nullable().default(null),
  description: z.string().max(240).nullable().default(null),
  visibility: z.enum(GROUP_VISIBILITIES).default('public'),
  sortOrder: z.number().int().default(0),
});
export type CreateGroupInput = z.infer<typeof CreateGroupInputSchema>;

// ============================================================================
// AI 分类推荐与增量同步契约
// ============================================================================
export const AiClassifyOutputSchema = z.object({
  suggestedGroup: z.string(),
  suggestedTags: z.array(z.string()).max(5),
  summary: z.string().max(160),
});
export type AiClassifyOutput = z.infer<typeof AiClassifyOutputSchema>;

// 1. 书签元数据智能补全（标题清洗 + 规范简介 + Iconify 图标 + 分组/标签建议）
export const AiEnrichMetadataOutputSchema = z.object({
  cleanedTitle: z.string().min(1).max(80),
  description: z.string().max(160),
  suggestedIconify: z.string().max(60),
  suggestedGroup: z.string().max(40),
  suggestedTags: z.array(z.string().max(24)).max(5),
});
export type AiEnrichMetadataOutput = z.infer<typeof AiEnrichMetadataOutputSchema>;

// 2. 分类体系规划 (AI Architect：标签语义合并 + 臃肿分组子分类拆分)
export const AiArchitectOutputSchema = z.object({
  healthScore: z.number().min(0).max(100),
  overview: z.string().max(300),
  tagMergeSuggestions: z
    .array(
      z.object({
        targetTag: z.string(),
        sourceTags: z.array(z.string()).min(1),
        reason: z.string().max(160),
      }),
    )
    .max(10),
  groupSplitSuggestions: z
    .array(
      z.object({
        parentGroup: z.string(),
        suggestedSubgroups: z
          .array(
            z.object({
              name: z.string().max(40),
              bookmarkIds: z.array(z.string()),
              reason: z.string().max(120),
            }),
          )
          .min(1)
          .max(5),
      }),
    )
    .max(6),
});
export type AiArchitectOutput = z.infer<typeof AiArchitectOutputSchema>;

// 3. 语义问答与收藏推荐 (RAG)
export const AiRagAnswerOutputSchema = z.object({
  answer: z.string().max(1600),
  citations: z
    .array(
      z.object({
        bookmarkId: z.string(),
        reason: z.string().max(120),
      }),
    )
    .max(8),
});
export type AiRagAnswerOutput = z.infer<typeof AiRagAnswerOutputSchema>;

// 4. 死链智能诊断与替代推荐
export const AiDeadLinkHealOutputSchema = z.object({
  diagnosis: z.string().max(240),
  suggestedNewUrl: z.string().url().nullable(),
  alternatives: z
    .array(
      z.object({
        name: z.string().max(60),
        url: z.string().url(),
        reason: z.string().max(140),
      }),
    )
    .max(4),
});
export type AiDeadLinkHealOutput = z.infer<typeof AiDeadLinkHealOutputSchema>;

// 5. 浏览器多标签页一键收纳 (Session 整理)
export const AiOrganizeTabsOutputSchema = z.object({
  collectionName: z.string().min(1).max(40),
  items: z.array(
    z.object({
      url: z.string(),
      cleanedTitle: z.string().min(1).max(80),
      suggestedGroup: z.string().max(40),
      suggestedTags: z.array(z.string().max(24)).max(4),
      summary: z.string().max(140),
    }),
  ),
});
export type AiOrganizeTabsOutput = z.infer<typeof AiOrganizeTabsOutputSchema>;

// 6. Homelab 内网服务识别 & 自然语言待办拆解
export const AiHomelabIdentifyOutputSchema = z.object({
  serviceName: z.string().max(50),
  chineseTitle: z.string().max(60),
  description: z.string().max(160),
  suggestedIconify: z.string().max(60),
  recommendedHealthPath: z.string().max(120),
  suggestedGroup: z.string().max(40),
  suggestedTags: z.array(z.string().max(24)).max(5),
});
export type AiHomelabIdentifyOutput = z.infer<typeof AiHomelabIdentifyOutputSchema>;

export const AiDecomposeTodoOutputSchema = z.object({
  tasks: z.array(z.string().min(1).max(120)).min(1).max(8),
});
export type AiDecomposeTodoOutput = z.infer<typeof AiDecomposeTodoOutputSchema>;

export const SyncPullResponseSchema = z.object({
  cursor: z.string(),
  groups: z.array(PrivateGroupSchema),
  bookmarks: z.array(PrivateBookmarkSchema),
  deletedBookmarkIds: z.array(z.string()),
  deletedGroupIds: z.array(z.string()),
});
export type SyncPullResponseDTO = z.infer<typeof SyncPullResponseSchema>;
