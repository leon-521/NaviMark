import type { ThemeMode } from '@navimark/shared';

export type ExtCanvasTheme = Exclude<ThemeMode, 'system'>;

export interface ExtThemePalette {
  id: ExtCanvasTheme;
  name: string;
  desc: string;
  tone: 'light' | 'dark';
  swatches: [string, string, string];
}

export const EXT_THEME_PALETTES: readonly ExtThemePalette[] = [
  {
    id: 'light',
    name: '暖纸浅色',
    desc: '馆藏暖纸与焦糖橙',
    tone: 'light',
    swatches: ['#f7f4ee', '#ede7dc', '#c2481f'],
  },
  {
    id: 'porcelain',
    name: '瓷白极简',
    desc: '纯净瓷白与钴蓝标线',
    tone: 'light',
    swatches: ['#f7f8fa', '#eef1f6', '#2563eb'],
  },
  {
    id: 'sand',
    name: '砂岩晨光',
    desc: '柔和灰岩与冷杉青',
    tone: 'light',
    swatches: ['#f3efe7', '#e5ddd0', '#2d6a5b'],
  },
  {
    id: 'sage',
    name: '青瓷浅绿',
    desc: '淡雅青瓷与松叶绿',
    tone: 'light',
    swatches: ['#f1f6f3', '#e4ede7', '#1f7a58'],
  },
  {
    id: 'sky',
    name: '晴空浅蓝',
    desc: '澄澈天蓝与冰川青',
    tone: 'light',
    swatches: ['#f2f6fb', '#e5eef8', '#256ea8'],
  },
  {
    id: 'blossom',
    name: '樱雾浅绯',
    desc: '温润纸绯与烟玫瑰',
    tone: 'light',
    swatches: ['#faf4f6', '#f1e6ea', '#be4962'],
  },
  {
    id: 'dark',
    name: '石墨暗色',
    desc: '经典暗灰与信号橙',
    tone: 'dark',
    swatches: ['#141415', '#232325', '#e06236'],
  },
  {
    id: 'mist',
    name: '雾灰磨砂',
    desc: '低饱和石雾毛玻璃',
    tone: 'dark',
    swatches: ['#1b1d20', '#2d3035', '#e06236'],
  },
  {
    id: 'nord',
    name: '极地岩蓝',
    desc: '深岩蓝底与冰川钢蓝',
    tone: 'dark',
    swatches: ['#1b2432', '#273447', '#5898d4'],
  },
  {
    id: 'forest',
    name: '松柏深墨',
    desc: '深松绿墨与翡翠标线',
    tone: 'dark',
    swatches: ['#15241d', '#22382d', '#3fb68b'],
  },
  {
    id: 'espresso',
    name: '咖啡胡桃',
    desc: '温润胡桃与琥珀铜',
    tone: 'dark',
    swatches: ['#251d18', '#332923', '#d68c45'],
  },
  {
    id: 'ocean',
    name: '深海靛墨',
    desc: '深海靛蓝与潮汐青',
    tone: 'dark',
    swatches: ['#122230', '#1d3347', '#3aa0b8'],
  },
] as const;

export function resolveCanvasTheme(
  mode: ThemeMode | 'follow_site',
  siteDefault?: ThemeMode,
): ExtCanvasTheme {
  const effective: ThemeMode = mode === 'follow_site' ? (siteDefault ?? 'dark') : mode;
  if (effective === 'system') {
    const prefersLight =
      typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches;
    return prefersLight ? 'light' : 'dark';
  }
  return effective;
}

export function applyDocumentTheme(theme: ExtCanvasTheme): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.nmTheme = theme;
  }
}
