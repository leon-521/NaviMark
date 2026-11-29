export interface FrecencyInput {
  clickCount: number;
  lastVisitedAt?: string | Date | null;
  matchScore?: number;
  isPinned?: boolean;
  now?: number;
}

const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000; // 14 天时间半衰期

/**
 * Frecency 智能排序评分（PRD 3.2.2）
 * 综合关键词匹配度 + 对数点击频次 × 最近访问指数衰减 + 置顶权重
 */
export function calculateFrecency({
  clickCount,
  lastVisitedAt,
  matchScore = 1,
  isPinned = false,
  now = Date.now(),
}: FrecencyInput): number {
  const safeClicks = Number.isFinite(clickCount) ? Math.max(0, clickCount) : 0;
  const safeMatch = Number.isFinite(matchScore) ? matchScore : 1;
  const frequencyWeight = Math.log2(safeClicks + 1) * 12;

  // 未访问条目的衰减下限与长期未访问渐近底线保持一致（0.35），避免未访问项反而高于旧访问项
  let recencyMultiplier = 0.35;
  if (lastVisitedAt) {
    const visitedMs =
      typeof lastVisitedAt === 'string' ? Date.parse(lastVisitedAt) : lastVisitedAt.getTime();
    if (!Number.isNaN(visitedMs)) {
      const elapsed = Math.max(0, now - visitedMs);
      recencyMultiplier = 0.5 ** (elapsed / HALF_LIFE_MS) + 0.35;
    }
  }

  const pinnedBoost = isPinned ? 15 : 0;
  return Number((safeMatch * 100 + frequencyWeight * recencyMultiplier + pinnedBoost).toFixed(4));
}
