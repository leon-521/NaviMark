import { Button } from '@navimark/ui';
import { Check, Palette } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { type ActiveCanvasTheme, useUiStore } from '../../lib/ui-store.js';

export interface ThemePaletteMeta {
  id: ActiveCanvasTheme;
  name: string;
  desc: string;
  tone: 'light' | 'dark';
  swatches: [string, string, string];
}

export const THEME_PALETTES: readonly ThemePaletteMeta[] = [
  // 浅色系（6 套）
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
  // 深色系（6 套）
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

export function ThemeSwitcher() {
  const { theme, setTheme } = useUiStore();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeMeta = THEME_PALETTES.find((p) => p.id === theme) ?? THEME_PALETTES[0]!;
  const lightPalettes = THEME_PALETTES.filter((p) => p.tone === 'light');
  const darkPalettes = THEME_PALETTES.filter((p) => p.tone === 'dark');

  const renderPaletteItem = (item: ThemePaletteMeta) => {
    const selected = item.id === theme;
    return (
      <button
        key={item.id}
        type="button"
        role="menuitemradio"
        aria-checked={selected}
        onClick={() => {
          document.documentElement.style.removeProperty('--nm-accent');
          setTheme(item.id);
          setOpen(false);
        }}
        className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors duration-[180ms] ${
          selected
            ? 'bg-[var(--nm-raised)] text-[var(--nm-text)]'
            : 'text-[var(--nm-text-2)] hover:bg-[var(--nm-raised)]/60 hover:text-[var(--nm-text)]'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex shrink-0 items-center -space-x-1">
            {item.swatches.map((hex, i) => (
              <span
                key={`${item.id}-${hex}-${i}`}
                style={{ backgroundColor: hex }}
                className="inline-block h-3.5 w-3.5 rounded-full border border-black/15"
              />
            ))}
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium leading-tight">{item.name}</div>
            <div className="truncate text-[10px] text-[var(--nm-text-3)]">{item.desc}</div>
          </div>
        </div>
        {selected ? (
          <Check className="h-3.5 w-3.5 shrink-0 stroke-[2] text-[var(--nm-accent)]" />
        ) : null}
      </button>
    );
  };

  return (
    <div ref={containerRef} className="relative">
      <Button
        variant="secondary"
        size="icon"
        className="nm-tip"
        data-tip={`风格配色：${activeMeta.name}`}
        data-tip-align="end"
        aria-label={`切换风格配色（当前：${activeMeta.name}）`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Palette className="h-4 w-4 stroke-[1.5]" />
      </Button>

      {open ? (
        <div
          role="menu"
          aria-label="选择界面配色风格"
          className="nm-panel absolute right-0 top-10 z-50 max-h-[72vh] w-60 overflow-y-auto rounded-xl p-1.5 shadow-[var(--nm-shadow-float)]"
        >
          <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--nm-text-3)]">
            浅色系（{lightPalettes.length} 套）
          </div>
          <div className="space-y-0.5">{lightPalettes.map(renderPaletteItem)}</div>

          <div className="my-1.5 border-t border-[var(--nm-border)]" />

          <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--nm-text-3)]">
            深色系（{darkPalettes.length} 套）
          </div>
          <div className="space-y-0.5">{darkPalettes.map(renderPaletteItem)}</div>
        </div>
      ) : null}
    </div>
  );
}
