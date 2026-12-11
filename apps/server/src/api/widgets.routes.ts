import crypto from 'node:crypto';
import fs from 'node:fs';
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
import { Agent, EnvHttpProxyAgent, request } from 'undici';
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
// 4. 天气免密代理 (多源并发竞速 + 内置常用城市坐标 + 过期缓存兜底，杜绝超时 500)
// ============================================================================
export interface WeatherPayload {
  available: boolean;
  city: string;
  temperatureC: number | null;
  weatherCode: number;
  summary: string;
  source?: string;
}

const weatherCache = new Map<string, { expiresAt: number; data: WeatherPayload }>();
const weatherNegativeCache = new Map<string, number>();

const BUILTIN_CITY_COORDS: Record<string, { name: string; lat: number; lon: number }> = {
  shanghai: { name: '上海', lat: 31.2304, lon: 121.4737 },
  上海: { name: '上海', lat: 31.2304, lon: 121.4737 },
  beijing: { name: '北京', lat: 39.9042, lon: 116.4074 },
  北京: { name: '北京', lat: 39.9042, lon: 116.4074 },
  shenzhen: { name: '深圳', lat: 22.5431, lon: 114.0579 },
  深圳: { name: '深圳', lat: 22.5431, lon: 114.0579 },
  guangzhou: { name: '广州', lat: 23.1291, lon: 113.2644 },
  广州: { name: '广州', lat: 23.1291, lon: 113.2644 },
  hangzhou: { name: '杭州', lat: 30.2741, lon: 120.1551 },
  杭州: { name: '杭州', lat: 30.2741, lon: 120.1551 },
  chengdu: { name: '成都', lat: 30.5728, lon: 104.0668 },
  成都: { name: '成都', lat: 30.5728, lon: 104.0668 },
  nanjing: { name: '南京', lat: 32.0603, lon: 118.7969 },
  南京: { name: '南京', lat: 32.0603, lon: 118.7969 },
  wuhan: { name: '武汉', lat: 30.5928, lon: 114.3055 },
  武汉: { name: '武汉', lat: 30.5928, lon: 114.3055 },
  suzhou: { name: '苏州', lat: 31.2989, lon: 120.5853 },
  苏州: { name: '苏州', lat: 31.2989, lon: 120.5853 },
  chongqing: { name: '重庆', lat: 29.4316, lon: 106.9123 },
  重庆: { name: '重庆', lat: 29.4316, lon: 106.9123 },
  xian: { name: '西安', lat: 34.3416, lon: 108.9398 },
  西安: { name: '西安', lat: 34.3416, lon: 108.9398 },
  tianjin: { name: '天津', lat: 39.3434, lon: 117.3616 },
  天津: { name: '天津', lat: 39.3434, lon: 117.3616 },
  changsha: { name: '长沙', lat: 28.2282, lon: 112.9388 },
  长沙: { name: '长沙', lat: 28.2282, lon: 112.9388 },
  zhengzhou: { name: '郑州', lat: 34.7466, lon: 113.6253 },
  郑州: { name: '郑州', lat: 34.7466, lon: 113.6253 },
  qingdao: { name: '青岛', lat: 36.0671, lon: 120.3826 },
  青岛: { name: '青岛', lat: 36.0671, lon: 120.3826 },
  xiamen: { name: '厦门', lat: 24.4798, lon: 118.0894 },
  厦门: { name: '厦门', lat: 24.4798, lon: 118.0894 },
  hefei: { name: '合肥', lat: 31.8206, lon: 117.2272 },
  合肥: { name: '合肥', lat: 31.8206, lon: 117.2272 },
  fuzhou: { name: '福州', lat: 26.0745, lon: 119.2965 },
  福州: { name: '福州', lat: 26.0745, lon: 119.2965 },
  jinan: { name: '济南', lat: 36.6512, lon: 117.12 },
  济南: { name: '济南', lat: 36.6512, lon: 117.12 },
  dalian: { name: '大连', lat: 38.914, lon: 121.6147 },
  大连: { name: '大连', lat: 38.914, lon: 121.6147 },
  shenyang: { name: '沈阳', lat: 41.8057, lon: 123.4315 },
  沈阳: { name: '沈阳', lat: 41.8057, lon: 123.4315 },
  harbin: { name: '哈尔滨', lat: 45.8038, lon: 126.5349 },
  哈尔滨: { name: '哈尔滨', lat: 45.8038, lon: 126.5349 },
  kunming: { name: '昆明', lat: 25.0389, lon: 102.7183 },
  昆明: { name: '昆明', lat: 25.0389, lon: 102.7183 },
  hongkong: { name: '香港', lat: 22.3193, lon: 114.1694 },
  香港: { name: '香港', lat: 22.3193, lon: 114.1694 },
  taipei: { name: '台北', lat: 25.033, lon: 121.5654 },
  台北: { name: '台北', lat: 25.033, lon: 121.5654 },
  tokyo: { name: '东京', lat: 35.6762, lon: 139.6503 },
  东京: { name: '东京', lat: 35.6762, lon: 139.6503 },
  singapore: { name: '新加坡', lat: 1.3521, lon: 103.8198 },
  新加坡: { name: '新加坡', lat: 1.3521, lon: 103.8198 },
};

function createWeatherDispatcher() {
  const hasProxy = Boolean(
    process.env.HTTPS_PROXY ||
      process.env.https_proxy ||
      process.env.HTTP_PROXY ||
      process.env.http_proxy,
  );
  return hasProxy
    ? new EnvHttpProxyAgent({ connect: { timeout: 4500 } })
    : new Agent({ connect: { timeout: 4500 } });
}

function describeWmoCode(code: number): string {
  if (code === 0) return '晴朗';
  if (code <= 3) return '多云';
  if (code <= 48) return '雾霾';
  if (code <= 67) return '小雨';
  if (code <= 77) return '降雪';
  if (code <= 82) return '阵雨';
  return '雷阵雨';
}

function describeMetNoSymbol(symbolCode: string): string {
  const s = symbolCode.toLowerCase();
  if (s.includes('thunder')) return '雷阵雨';
  if (s.includes('snow') || s.includes('sleet')) return '降雪';
  if (s.includes('heavyrain')) return '大雨';
  if (s.includes('rain')) return '小雨';
  if (s.includes('fog')) return '雾';
  if (s.includes('partlycloudy') || s.includes('fair')) return '多云';
  if (s.includes('cloudy')) return '阴';
  if (s.includes('clearsky')) return '晴朗';
  return '多云';
}

async function fetchFromWttr(
  city: string,
  displayName: string,
  dispatcher: Agent | EnvHttpProxyAgent,
  signal: AbortSignal,
): Promise<WeatherPayload> {
  const res = await request(`https://wttr.in/${encodeURIComponent(city)}?format=j1&lang=zh`, {
    dispatcher,
    signal,
    headers: { 'user-agent': 'NaviMark/0.1 (+https://github.com/leon-521/NaviMark)' },
    headersTimeout: 4500,
    bodyTimeout: 4500,
  });
  if (res.statusCode !== 200) {
    await res.body.dump().catch(() => {});
    throw new Error(`wttr HTTP ${res.statusCode}`);
  }
  const json = (await res.body.json()) as {
    current_condition?: Array<{
      temp_C?: string;
      weatherCode?: string;
      lang_zh?: Array<{ value?: string }>;
      weatherDesc?: Array<{ value?: string }>;
    }>;
  };
  const curr = json.current_condition?.[0];
  if (!curr || curr.temp_C === undefined) {
    throw new Error('wttr empty');
  }
  const temp = Number(curr.temp_C);
  const summary =
    curr.lang_zh?.[0]?.value?.trim() || curr.weatherDesc?.[0]?.value?.trim() || '多云';
  return {
    available: true,
    city: displayName,
    temperatureC: Number.isFinite(temp) ? Math.round(temp) : 20,
    weatherCode: Number(curr.weatherCode ?? 0) || 0,
    summary,
    source: 'wttr.in',
  };
}

async function fetchFromMetNo(
  coords: { name: string; lat: number; lon: number },
  dispatcher: Agent | EnvHttpProxyAgent,
  signal: AbortSignal,
): Promise<WeatherPayload> {
  const res = await request(
    `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${coords.lat.toFixed(4)}&lon=${coords.lon.toFixed(4)}`,
    {
      dispatcher,
      signal,
      headers: {
        'user-agent': 'NaviMark/0.1 (https://github.com/leon-521/NaviMark)',
      },
      headersTimeout: 4500,
      bodyTimeout: 4500,
    },
  );
  if (res.statusCode !== 200) {
    await res.body.dump().catch(() => {});
    throw new Error(`met.no HTTP ${res.statusCode}`);
  }
  const json = (await res.body.json()) as {
    properties?: {
      timeseries?: Array<{
        data?: {
          instant?: { details?: { air_temperature?: number } };
          next_1_hours?: { summary?: { symbol_code?: string } };
          next_6_hours?: { summary?: { symbol_code?: string } };
        };
      }>;
    };
  };
  const first = json.properties?.timeseries?.[0]?.data;
  const temp = first?.instant?.details?.air_temperature;
  if (typeof temp !== 'number') {
    throw new Error('met.no empty');
  }
  const sym =
    first?.next_1_hours?.summary?.symbol_code ||
    first?.next_6_hours?.summary?.symbol_code ||
    'cloudy';
  return {
    available: true,
    city: coords.name,
    temperatureC: Math.round(temp),
    weatherCode: 0,
    summary: describeMetNoSymbol(sym),
    source: 'met.no',
  };
}

async function fetchFromOpenMeteo(
  city: string,
  builtinCoords: { name: string; lat: number; lon: number } | undefined,
  dispatcher: Agent | EnvHttpProxyAgent,
  signal: AbortSignal,
): Promise<WeatherPayload> {
  let loc = builtinCoords;
  if (!loc) {
    const geoRes = await request(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`,
      { dispatcher, signal, headersTimeout: 4500, bodyTimeout: 4500 },
    );
    if (geoRes.statusCode !== 200) {
      await geoRes.body.dump().catch(() => {});
      throw new Error(`open-meteo geo HTTP ${geoRes.statusCode}`);
    }
    const geoJson = (await geoRes.body.json()) as {
      results?: Array<{ name: string; latitude: number; longitude: number }>;
    };
    const found = geoJson.results?.[0];
    if (!found) {
      throw new Error(`未找到城市：${city}`);
    }
    // 若用户输入的是中文城市名但 Open-Meteo 仅返回拼音名，保留原始中文显示名
    const displayName =
      /[\u4e00-\u9fff]/.test(city) && !/[\u4e00-\u9fff]/.test(found.name) ? city : found.name;
    loc = { name: displayName, lat: found.latitude, lon: found.longitude };
  }

  const meteoRes = await request(
    `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&current=temperature_2m,weather_code`,
    { dispatcher, signal, headersTimeout: 4500, bodyTimeout: 4500 },
  );
  if (meteoRes.statusCode !== 200) {
    await meteoRes.body.dump().catch(() => {});
    throw new Error(`open-meteo HTTP ${meteoRes.statusCode}`);
  }
  const meteoJson = (await meteoRes.body.json()) as {
    current?: { temperature_2m: number; weather_code: number };
  };
  if (typeof meteoJson.current?.temperature_2m !== 'number') {
    throw new Error('open-meteo empty');
  }

  const weatherCode = meteoJson.current.weather_code ?? 0;
  return {
    available: true,
    city: loc.name,
    temperatureC: Math.round(meteoJson.current.temperature_2m),
    weatherCode,
    summary: describeWmoCode(weatherCode),
    source: 'open-meteo',
  };
}

export async function fetchCityWeather(cityInput: string): Promise<WeatherPayload> {
  const rawCity = cityInput.trim() || 'Shanghai';
  const normalizedCity = rawCity.replace(/[市省区县]$/, '').trim() || rawCity;
  const cacheKey = normalizedCity.toLowerCase();
  const now = Date.now();

  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  // 上游短时不可达时采用 3 分钟退避，防止页面反复刷新刷爆错误日志
  const negUntil = weatherNegativeCache.get(cacheKey) ?? 0;
  if (negUntil > now) {
    return (
      cached?.data ?? {
        available: false,
        city: normalizedCity,
        temperatureC: null,
        weatherCode: -1,
        summary: '暂不可用',
      }
    );
  }

  const builtin = BUILTIN_CITY_COORDS[cacheKey] ?? BUILTIN_CITY_COORDS[rawCity.toLowerCase()];
  const displayName = builtin?.name ?? normalizedCity;
  const dispatcher = createWeatherDispatcher();
  const ac = new AbortController();

  try {
    // 多源并发竞速（met.no + wttr.in + open-meteo），最快返回的有效结果胜出，胜出后立即中止慢源
    const tasks: Array<Promise<WeatherPayload>> = [
      fetchFromWttr(normalizedCity, displayName, dispatcher, ac.signal),
      fetchFromOpenMeteo(normalizedCity, builtin, dispatcher, ac.signal),
    ];
    if (builtin) {
      tasks.unshift(fetchFromMetNo(builtin, dispatcher, ac.signal));
    }

    const winner = await Promise.any(tasks);
    if (weatherCache.size > 100) {
      const oldest = weatherCache.keys().next().value;
      if (oldest) weatherCache.delete(oldest);
    }
    weatherCache.set(cacheKey, { expiresAt: now + 30 * 60_000, data: winner });
    weatherNegativeCache.delete(cacheKey);
    return winner;
  } catch {
    if (weatherNegativeCache.size >= 100) {
      for (const [k, exp] of weatherNegativeCache) {
        if (exp <= now) weatherNegativeCache.delete(k);
      }
      if (weatherNegativeCache.size >= 100) {
        const oldest = weatherNegativeCache.keys().next().value;
        if (oldest) weatherNegativeCache.delete(oldest);
      }
    }
    weatherNegativeCache.set(cacheKey, now + 3 * 60_000);
    if (cached) {
      return cached.data;
    }
    return {
      available: false,
      city: displayName,
      temperatureC: null,
      weatherCode: -1,
      summary: '暂不可用',
    };
  } finally {
    ac.abort();
    await dispatcher.destroy().catch(() => {});
  }
}

let bingCache: { expiresAt: number; url: string; copyright: string } | null = null;

export async function fetchBingDailyWallpaper() {
  if (bingCache && bingCache.expiresAt > Date.now()) {
    return { url: bingCache.url, copyright: bingCache.copyright };
  }
  const dispatcher = createWeatherDispatcher();
  try {
    const res = await request(
      'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=1&mkt=zh-CN',
      { dispatcher, headersTimeout: 5000, bodyTimeout: 5000 },
    );
    if (res.statusCode !== 200) {
      await res.body.dump().catch(() => {});
      throw new Error(`Bing 每日壁纸请求失败 (HTTP ${res.statusCode})`);
    }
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
  } finally {
    await dispatcher.destroy().catch(() => {});
  }
}

export async function saveUploadedImageAsset(
  fileBuffer: Buffer,
  kind: 'wallpapers' | 'favicons',
): Promise<string> {
  const targetDir = kind === 'wallpapers' ? env.wallpapersDir : env.faviconsDir;
  await fs.promises.mkdir(targetDir, { recursive: true });
  const baseName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const webpFileName = `${baseName}.webp`;
  const outputPath = path.join(targetDir, webpFileName);

  try {
    const pipeline = sharp(fileBuffer);
    if (kind === 'favicons') {
      await pipeline
        .resize(128, 128, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 90 })
        .toFile(outputPath);
    } else {
      await pipeline
        .resize(2560, 1440, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 82 })
        .toFile(outputPath);
    }
    return `/assets/${kind}/${webpFileName}`;
  } catch (err) {
    // 兼容多帧原生 .ico 图标文件直接持久化
    const isIcoMagic =
      kind === 'favicons' &&
      fileBuffer.length <= 512 * 1024 &&
      fileBuffer[0] === 0x00 &&
      fileBuffer[1] === 0x00 &&
      fileBuffer[2] === 0x01 &&
      fileBuffer[3] === 0x00;
    if (isIcoMagic) {
      const icoFileName = `${baseName}.ico`;
      await fs.promises.writeFile(path.join(targetDir, icoFileName), fileBuffer);
      return `/assets/${kind}/${icoFileName}`;
    }
    throw err;
  }
}
