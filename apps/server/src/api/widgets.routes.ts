import crypto from 'node:crypto';
import path from 'node:path';
import {
  API_ERROR_CODES,
  AppearanceConfigSchema,
  HomelabNetworkConfigSchema,
  TodoCreateInputSchema,
  TodoUpdateInputSchema,
  WidgetUpdateInputSchema,
} from '@navimark/shared';
import { asc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import sharp from 'sharp';
import { request } from 'undici';
import { env } from '../config/env.js';
import { db } from '../db/index.js';
import { systemSettings, todos, widgets } from '../db/schema.js';
import { type AppVariables, requireOwnerMiddleware } from '../middleware/auth.js';

export const widgetsRoutes = new Hono<{ Variables: AppVariables }>();
widgetsRoutes.use('*', requireOwnerMiddleware);

// ============================================================================
// 1. 辅助读取配置（同步供 public.routes 与 scheduler 调用）
// ============================================================================
export function readAppearanceConfig() {
  const row = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'appearance_config'))
    .get();
  if (!row) return AppearanceConfigSchema.parse({});
  try {
    return AppearanceConfigSchema.parse(JSON.parse(row.valueJson));
  } catch {
    return AppearanceConfigSchema.parse({});
  }
}

export function readHomelabConfig() {
  const row = db
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, 'homelab_config'))
    .get();
  if (!row) return HomelabNetworkConfigSchema.parse({});
  try {
    return HomelabNetworkConfigSchema.parse(JSON.parse(row.valueJson));
  } catch {
    return HomelabNetworkConfigSchema.parse({});
  }
}

// ============================================================================
// 2. 小组件列表与排序持久化 (/api/v1/widgets)
// ============================================================================
widgetsRoutes.get('/', (c) => {
  const rows = db.select().from(widgets).orderBy(asc(widgets.sortOrder)).all();
  return c.json({ ok: true, data: rows });
});

widgetsRoutes.put('/', async (c) => {
  const { widgets: items } = WidgetUpdateInputSchema.parse(await c.req.json());
  for (const item of items) {
    db.insert(widgets)
      .values(item)
      .onConflictDoUpdate({
        target: widgets.id,
        set: {
          configJson: item.configJson,
          visibility: item.visibility,
          sortOrder: item.sortOrder,
          enabled: item.enabled,
        },
      })
      .run();
  }
  const updated = db.select().from(widgets).orderBy(asc(widgets.sortOrder)).all();
  return c.json({ ok: true, data: updated });
});

// ============================================================================
// 3. 轻量待办 Quick Todo (/api/v1/todos)
// ============================================================================
export const todosRoutes = new Hono<{ Variables: AppVariables }>();
todosRoutes.use('*', requireOwnerMiddleware);

todosRoutes.get('/', (c) => {
  const rows = db.select().from(todos).orderBy(asc(todos.sortOrder), asc(todos.createdAt)).all();
  return c.json({ ok: true, data: rows });
});

todosRoutes.post('/', async (c) => {
  const input = TodoCreateInputSchema.parse(await c.req.json());
  const id = `td_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const existingCount = db.select({ id: todos.id }).from(todos).all().length;

  db.insert(todos)
    .values({
      id,
      content: input.content,
      isCompleted: false,
      sortOrder: existingCount,
      createdAt: now,
    })
    .run();

  const created = db.select().from(todos).where(eq(todos.id, id)).get()!;
  return c.json({ ok: true, data: created }, 201);
});

todosRoutes.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const existing = db.select().from(todos).where(eq(todos.id, id)).get();
  if (!existing) {
    return c.json(
      { ok: false, error: { code: API_ERROR_CODES.NOT_FOUND, message: '待办项不存在' } },
      404,
    );
  }
  const input = TodoUpdateInputSchema.parse(await c.req.json());
  db.update(todos).set(input).where(eq(todos.id, id)).run();
  const updated = db.select().from(todos).where(eq(todos.id, id)).get()!;
  return c.json({ ok: true, data: updated });
});

todosRoutes.delete('/:id', (c) => {
  const id = c.req.param('id');
  db.delete(todos).where(eq(todos.id, id)).run();
  return c.json({ ok: true, data: { deletedId: id } });
});

// ============================================================================
// 4. 天气免密代理 (Open-Meteo 30 分钟缓存)、Bing 每日壁纸与本地 WebP 图片上传
// ============================================================================
const weatherCache = new Map<
  string,
  {
    expiresAt: number;
    data: { city: string; temperatureC: number; weatherCode: number; summary: string };
  }
>();

function describeWmoCode(code: number): string {
  if (code === 0) return '晴朗';
  if (code <= 3) return '多云';
  if (code <= 48) return '雾霾';
  if (code <= 67) return '小雨';
  if (code <= 77) return '降雪';
  if (code <= 82) return '阵雨';
  return '雷阵雨';
}

export async function fetchCityWeather(cityInput: string) {
  const city = cityInput.trim() || 'Shanghai';
  const cacheKey = city.toLowerCase();
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const geoRes = await request(
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`,
    { headersTimeout: 4000, bodyTimeout: 4000 },
  );
  const geoJson = (await geoRes.body.json()) as {
    results?: Array<{ name: string; latitude: number; longitude: number }>;
  };
  const loc = geoJson.results?.[0];
  if (!loc) {
    throw new Error(`未找到城市：${city}`);
  }

  const meteoRes = await request(
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&current=temperature_2m,weather_code`,
    { headersTimeout: 4000, bodyTimeout: 4000 },
  );
  const meteoJson = (await meteoRes.body.json()) as {
    current?: { temperature_2m: number; weather_code: number };
  };

  const temperatureC = Math.round(meteoJson.current?.temperature_2m ?? 20);
  const weatherCode = meteoJson.current?.weather_code ?? 0;
  const result = {
    city: loc.name,
    temperatureC,
    weatherCode,
    summary: describeWmoCode(weatherCode),
  };

  weatherCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60_000, data: result });
  return result;
}

let bingCache: { expiresAt: number; url: string; copyright: string } | null = null;

export async function fetchBingDailyWallpaper() {
  if (bingCache && bingCache.expiresAt > Date.now()) {
    return { url: bingCache.url, copyright: bingCache.copyright };
  }
  const res = await request(
    'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN',
    { headersTimeout: 5000, bodyTimeout: 5000 },
  );
  const json = (await res.body.json()) as {
    images?: Array<{ url: string; copyright: string }>;
  };
  const first = json.images?.[0];
  if (!first) {
    throw new Error('无法拉取 Bing 每日壁纸');
  }
  const fullUrl = first.url.startsWith('http') ? first.url : `https://www.bing.com${first.url}`;
  bingCache = {
    expiresAt: Date.now() + 6 * 60 * 60_000,
    url: fullUrl,
    copyright: first.copyright,
  };
  return { url: fullUrl, copyright: first.copyright };
}

export async function saveUploadedImageAsset(
  fileBuffer: Buffer,
  kind: 'wallpapers' | 'favicons',
): Promise<string> {
  const fileName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.webp`;
  const targetDir = kind === 'wallpapers' ? env.wallpapersDir : env.faviconsDir;
  const outputPath = path.join(targetDir, fileName);

  const pipeline = sharp(fileBuffer);
  if (kind === 'favicons') {
    await pipeline.resize(128, 128, { fit: 'contain' }).webp({ quality: 88 }).toFile(outputPath);
  } else {
    await pipeline
      .resize(2560, 1440, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toFile(outputPath);
  }

  return `/assets/${kind}/${fileName}`;
}
