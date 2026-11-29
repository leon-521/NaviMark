import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface IndicatorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

type MeasureResult =
  | { status: 'none' }
  | { status: 'clipped' }
  | { status: 'ready'; rect: IndicatorRect };

function sameRect(a: IndicatorRect | null, b: IndicatorRect): boolean {
  return a !== null && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/**
 * 左侧导航分组容器：
 * - 同组内切换选中项：高亮指示器沿 Y 轴丝滑滑动 (210ms)
 * - 跨组切换选中项：原组淡出 (170ms)，目标组在目标项原地淡入 (170ms，不跨组飞跃)
 * - 手风琴展开/折叠期间：逐帧跟随布局位移且忽略仍被折叠裁切的子项，确保零漂移零错位
 */
export function GlidingNavGroup({
  activeId,
  realignKey,
  ariaLabel,
  className = 'space-y-1',
  children,
}: {
  activeId: string | null;
  realignKey?: string;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}) {
  const containerRef = useRef<HTMLElement | null>(null);
  const wasActiveInGroupRef = useRef<boolean>(false);
  const prevEffectActiveIdRef = useRef<string | null>(null);
  const prevRealignKeyRef = useRef<string | undefined>(realignKey);
  const lastRectRef = useRef<IndicatorRect | null>(null);
  const pendingRevealRef = useRef<boolean>(false);
  const [rect, setRect] = useState<IndicatorRect | null>(null);
  const [visible, setVisible] = useState(false);
  const [gliding, setGliding] = useState(false);

  const commitRect = useCallback((next: IndicatorRect) => {
    if (sameRect(lastRectRef.current, next)) return;
    lastRectRef.current = next;
    setRect(next);
  }, []);

  const measureTarget = useCallback((): MeasureResult => {
    const container = containerRef.current;
    if (!container || !activeId) return { status: 'none' };
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(activeId) : activeId;
    const el = container.querySelector<HTMLElement>(`[data-nav-id="${escaped}"]`);
    if (!el) return { status: 'none' };
    // 禁止定位到仍处于折叠隐藏态的二级子分类 DOM 节点，防止高亮框错位浮在下方分类上
    if (el.closest('.nm-subgroup-wrap:not(.is-open)')) return { status: 'none' };

    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (eRect.height === 0 && eRect.width === 0) return { status: 'none' };

    // 若目标位于刚展开、尚在过渡中的子分类容器内，等待容器展开至露出目标项后再定位，防止高亮框提前压在下方分类上
    const wrap = el.closest<HTMLElement>('.nm-subgroup-wrap');
    if (wrap) {
      const wrapRect = wrap.getBoundingClientRect();
      if (wrapRect.height < 4 || eRect.bottom > wrapRect.bottom + 2) {
        return { status: 'clipped' };
      }
    }

    return {
      status: 'ready',
      rect: {
        x: Math.round(eRect.left - cRect.left),
        y: Math.round(eRect.top - cRect.top),
        width: Math.round(eRect.width),
        height: Math.round(eRect.height),
      },
    };
  }, [activeId]);

  useLayoutEffect(() => {
    if (!activeId) {
      // 跨组离开：保持坐标原地淡出
      wasActiveInGroupRef.current = false;
      pendingRevealRef.current = false;
      setGliding(false);
      setVisible(false);
      return;
    }

    const result = measureTarget();
    if (result.status === 'none') {
      wasActiveInGroupRef.current = false;
      pendingRevealRef.current = false;
      setGliding(false);
      setVisible(false);
      return;
    }

    if (result.status === 'clipped') {
      // 子分类刚触发展开动画、目标尚未露出：暂保持原位，待展开露出后由 rAF 丝滑滑入
      pendingRevealRef.current = true;
      return;
    }

    pendingRevealRef.current = false;

    if (wasActiveInGroupRef.current) {
      // 同组内切换：开启滑动过渡
      setGliding(true);
      commitRect(result.rect);
      setVisible(true);
    } else {
      // 跨组进入：关闭位移动画先定位到目标项，再原地淡入
      setGliding(false);
      commitRect(result.rect);
      setVisible(false);
      const raf = requestAnimationFrame(() => {
        setVisible(true);
        wasActiveInGroupRef.current = true;
      });
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [activeId, measureTarget, commitRect]);

  // 监听二级手风琴展开/收起及容器尺寸变化：仅在纯布局变化时禁用过渡逐帧跟随，避免中断 210ms 滑动动画
  useEffect(() => {
    const container = containerRef.current;
    const activeChanged = prevEffectActiveIdRef.current !== activeId;
    const realignChanged = prevRealignKeyRef.current !== realignKey;
    prevEffectActiveIdRef.current = activeId;
    prevRealignKeyRef.current = realignKey;

    if (!container || !activeId) return;

    const syncPosition = (allowGlide: boolean) => {
      const result = measureTarget();
      if (result.status !== 'ready') return;

      if (pendingRevealRef.current) {
        pendingRevealRef.current = false;
        if (wasActiveInGroupRef.current) {
          setGliding(true);
          commitRect(result.rect);
          setVisible(true);
        } else {
          setGliding(false);
          commitRect(result.rect);
          setVisible(true);
          wasActiveInGroupRef.current = true;
        }
        return;
      }

      if (!wasActiveInGroupRef.current) {
        // 容器由隐藏态变为可见态（如移动端拉宽至桌面端）：直接对齐并显现
        setGliding(false);
        commitRect(result.rect);
        setVisible(true);
        wasActiveInGroupRef.current = true;
        return;
      }

      if (!allowGlide) {
        setGliding(false);
      } else {
        setGliding(true);
      }
      commitRect(result.rect);
    };

    let rafId = 0;
    if (realignChanged || pendingRevealRef.current) {
      const startTime = performance.now();
      const tick = (now: number) => {
        // 手风琴动画 240ms，持续追踪 320ms 以覆盖完整过渡及末帧布局结算
        syncPosition(activeChanged);
        if (now - startTime < 320) {
          rafId = requestAnimationFrame(tick);
        }
      };
      rafId = requestAnimationFrame(tick);
    }

    const onResize = () => syncPosition(false);
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    const onTransitionEnd = (e: TransitionEvent) => {
      if (e.propertyName === 'grid-template-rows') {
        syncPosition(false);
      }
    };
    container.addEventListener('transitionend', onTransitionEnd);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      container.removeEventListener('transitionend', onTransitionEnd);
    };
  }, [activeId, realignKey, measureTarget, commitRect]);

  return (
    <nav ref={containerRef} aria-label={ariaLabel} className={`relative ${className}`}>
      {rect ? (
        <div
          aria-hidden="true"
          className={`nm-nav-indicator ${gliding ? 'is-gliding' : 'is-fading'}`}
          style={{
            transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
            opacity: visible ? 1 : 0,
          }}
        />
      ) : null}
      {children}
    </nav>
  );
}
