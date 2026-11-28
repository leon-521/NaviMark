import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

interface IndicatorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 左侧导航分组容器：
 * - 同组内切换选中项：高亮指示器沿 Y 轴丝滑滑动 (210ms)
 * - 跨组切换选中项：原组淡出 (170ms)，目标组在目标项原地淡入 (170ms，不跨组飞跃)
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
  const [rect, setRect] = useState<IndicatorRect | null>(null);
  const [visible, setVisible] = useState(false);
  const [gliding, setGliding] = useState(false);

  const measureTarget = useCallback((): IndicatorRect | null => {
    const container = containerRef.current;
    if (!container || !activeId) return null;
    const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(activeId) : activeId;
    const el = container.querySelector<HTMLElement>(`[data-nav-id="${escaped}"]`);
    if (!el) return null;

    const cRect = container.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (eRect.height === 0 && eRect.width === 0) return null;

    return {
      x: Math.round(eRect.left - cRect.left),
      y: Math.round(eRect.top - cRect.top),
      width: Math.round(eRect.width),
      height: Math.round(eRect.height),
    };
  }, [activeId]);

  useLayoutEffect(() => {
    if (!activeId) {
      // 跨组离开：保持坐标原地淡出
      wasActiveInGroupRef.current = false;
      setGliding(false);
      setVisible(false);
      return;
    }

    const next = measureTarget();
    if (!next) {
      wasActiveInGroupRef.current = false;
      setGliding(false);
      setVisible(false);
      return;
    }

    if (wasActiveInGroupRef.current) {
      // 同组内切换：开启滑动过渡
      setGliding(true);
      setRect(next);
      setVisible(true);
    } else {
      // 跨组进入：关闭位移动画先定位到目标项，再原地淡入
      setGliding(false);
      setRect(next);
      setVisible(false);
      const raf = requestAnimationFrame(() => {
        setVisible(true);
        wasActiveInGroupRef.current = true;
      });
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [activeId, measureTarget]);

  // 监听二级手风琴展开/收起及容器尺寸变化，自动重对齐指示器
  useEffect(() => {
    void realignKey;
    const container = containerRef.current;
    if (!container || !activeId) return;

    const realign = () => {
      const next = measureTarget();
      if (next) {
        setGliding(true);
        setRect(next);
      }
    };

    const ro = new ResizeObserver(realign);
    ro.observe(container);
    const t = setTimeout(realign, 250);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [activeId, realignKey, measureTarget]);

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
