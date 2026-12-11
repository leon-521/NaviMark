import { z } from 'zod';

export const AI_CLASSIFY_MODES = ['suggest', 'auto'] as const;
export type AiClassifyMode = (typeof AI_CLASSIFY_MODES)[number];

export const AiProviderConfigInputSchema = z.object({
  baseUrl: z.string().trim().url('请输入合法的 OpenAI 兼容 Base URL'),
  apiKey: z.string().trim().optional(),
  chatModel: z.string().trim().min(1, '请填写 Chat 模型名称').max(120),
  embeddingModel: z.string().trim().max(120).optional().default(''),
  autoClassifyMode: z.enum(AI_CLASSIFY_MODES).default('suggest'),
});
export type AiProviderConfigInput = z.infer<typeof AiProviderConfigInputSchema>;

export const AiSemanticSearchInputSchema = z.object({
  query: z.string().trim().min(1).max(200),
  limit: z.number().int().min(1).max(50).default(15),
});

export const AiBatchOrganizePreviewInputSchema = z.object({
  bookmarkIds: z.array(z.string()).max(30).optional(),
  limit: z.number().int().min(1).max(25).default(10),
});

export const AiBatchOrganizeCommitInputSchema = z.object({
  changes: z
    .array(
      z.object({
        bookmarkId: z.string().min(1),
        targetGroupName: z.string().trim().min(1).max(60),
        addTags: z.array(z.string().trim().min(1).max(40)).max(8).default([]),
        summary: z.string().max(240).optional(),
      }),
    )
    .min(1)
    .max(100),
});
export type AiBatchOrganizeCommitInput = z.infer<typeof AiBatchOrganizeCommitInputSchema>;

export const TELEMETRY_PROVIDERS = ['custom_json', 'glances', 'beszel'] as const;
export type TelemetryProvider = (typeof TELEMETRY_PROVIDERS)[number];

export const HomelabTelemetryConfigSchema = z.object({
  enabled: z.boolean().default(false),
  provider: z.enum(TELEMETRY_PROVIDERS).default('custom_json'),
  endpointUrl: z.string().trim().max(300).default(''),
  apiToken: z.string().trim().max(200).optional(),
});
export type HomelabTelemetryConfigDTO = z.infer<typeof HomelabTelemetryConfigSchema>;

export interface HomelabTelemetrySnapshot {
  cpuPercent: number;
  memPercent: number;
  diskPercent: number;
  hostname: string | null;
  fetchedAt: string;
}

export const TotpConfirmInputSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '请输入 6 位数字验证码'),
});

export const NOTIFICATION_CHANNELS = [
  'feishu',
  'dingtalk',
  'wecom',
  'telegram',
  'bark',
  'webhook',
] as const;
export type NotificationChannelType = (typeof NOTIFICATION_CHANNELS)[number];

export const NotificationEventsSchema = z.object({
  healthDown: z.boolean().default(true),
  authFailure: z.boolean().default(true),
  newVersion: z.boolean().default(true),
  backupFailure: z.boolean().default(true),
});

export const NotificationConfigInputSchema = z.object({
  enabled: z.boolean().default(false),
  channel: z.enum(NOTIFICATION_CHANNELS).default('feishu'),
  webhookUrl: z.string().trim().max(500).default(''),
  secretOrToken: z.string().trim().max(300).optional(),
  chatId: z.string().trim().max(120).optional().default(''),
  events: NotificationEventsSchema.default({
    healthDown: true,
    authFailure: true,
    newVersion: true,
    backupFailure: true,
  }),
});
export type NotificationConfigInput = z.infer<typeof NotificationConfigInputSchema>;

export const TotpDisableInputSchema = z.object({
  password: z.string().min(1),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, '请输入 6 位数字验证码'),
});
