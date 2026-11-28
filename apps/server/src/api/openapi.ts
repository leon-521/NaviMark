import { Hono } from 'hono';

export const openApiRoutes = new Hono();

const OPENAPI_SPEC = {
  openapi: '3.1.0',
  info: {
    title: 'NaviMark REST API',
    version: '1.0.0',
    description:
      'NaviMark 智能书签导航系统开放接口文档（支持 HttpOnly Session Cookie 与 Bearer API Token 鉴权）。',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: {
      BearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'nmt_token' },
      CookieAuth: { type: 'apiKey', in: 'cookie', name: 'nm_session' },
    },
  },
  paths: {
    '/setup/status': { get: { summary: '检查首次初始化状态', tags: ['Setup'] } },
    '/setup/init': { post: { summary: '执行首次初始化并永久锁定 (403)', tags: ['Setup'] } },
    '/public/bootstrap': { get: { summary: '获取脱敏公开站点与书签数据', tags: ['Public'] } },
    '/public/share/{token}': { get: { summary: '获取单分组专题分享内容', tags: ['Public'] } },
    '/public/share/{token}/verify': { post: { summary: '校验加密分享访问密码', tags: ['Public'] } },
    '/auth/login': { post: { summary: '管理员登录（支持 TOTP 2FA）', tags: ['Auth'] } },
    '/auth/2fa/setup': { post: { summary: '生成 TOTP 2FA 密钥与 otpauth URI', tags: ['Auth'] } },
    '/auth/2fa/enable': { post: { summary: '验证动态码并启用 TOTP 2FA', tags: ['Auth'] } },
    '/auth/tokens': {
      get: { summary: '列出扩展/开放 API Token', tags: ['Auth'] },
      post: { summary: '签发新 API Token', tags: ['Auth'] },
    },
    '/workspace/bootstrap': {
      get: { summary: '获取完整工作台分组/书签/标签', tags: ['Workspace'] },
    },
    '/workspace/bookmarks': {
      get: { summary: '多维筛选查询书签列表', tags: ['Workspace'] },
      post: { summary: '新增书签（含归一化查重拦截）', tags: ['Workspace'] },
    },
    '/workspace/bookmarks/batch': { post: { summary: '批量治理书签', tags: ['Workspace'] } },
    '/workspace/bookmarks/reorder': { patch: { summary: '拖拽排序持久化', tags: ['Workspace'] } },
    '/transfer/import/preview': {
      post: { summary: 'Netscape HTML / JSON 导入预览', tags: ['Transfer'] },
    },
    '/transfer/import/commit': { post: { summary: '提交书签导入', tags: ['Transfer'] } },
    '/transfer/export': {
      get: { summary: '无锁定导出 JSON 或 Netscape HTML', tags: ['Transfer'] },
    },
    '/governance/duplicates': { get: { summary: '扫描归一化重复书签', tags: ['Governance'] } },
    '/governance/duplicates/merge': {
      post: { summary: '合并重复书签（累加点击与标签）', tags: ['Governance'] },
    },
    '/governance/dead-links/scan': { post: { summary: '触发 4 级死链巡检', tags: ['Governance'] } },
    '/ops/sync/pull': { get: { summary: '扩展/PWA 增量同步拉取', tags: ['Sync'] } },
    '/ops/sync/push': { post: { summary: '双向增量推送（含防误删熔断）', tags: ['Sync'] } },
    '/ops/homelab/telemetry': {
      get: { summary: '获取 Homelab 主机遥测 CPU/内存/磁盘', tags: ['Homelab'] },
    },
    '/ai/classify': { post: { summary: 'BYOK AI 自动分类与标签推荐', tags: ['AI'] } },
    '/ai/summarize': { post: { summary: '生成网页中文摘要', tags: ['AI'] } },
    '/ai/semantic-search': { post: { summary: 'FTS5 + 向量 RRF 混合语义检索', tags: ['AI'] } },
    '/ai/batch-organize/preview': { post: { summary: 'AI 批量整理预览', tags: ['AI'] } },
    '/ai/batch-organize/commit': {
      post: { summary: 'AI 批量整理提交（留存回滚快照）', tags: ['AI'] },
    },
    '/ai/batch-organize/rollback': { post: { summary: '一键回滚上次 AI 批量整理', tags: ['AI'] } },
    '/backups': { get: { summary: '列出 SQLite 快照备份', tags: ['Backups'] } },
  },
};

openApiRoutes.get('/', (c) => c.json(OPENAPI_SPEC));
