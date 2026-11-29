import { calculateFrecency, extractDisplayHost } from '@navimark/shared';
import MiniSearch from 'minisearch';
import { pinyin } from 'pinyin-pro';

export interface SearchableBookmarkItem {
  id: string;
  groupId: string | null;
  groupName?: string | null;
  title: string;
  urlWan: string | null;
  urlLan?: string | null;
  description: string | null;
  aiSummary: string | null;
  isPinned: boolean;
  clickCount?: number;
  lastVisitedAt?: string | null;
  linkCheckStatus?: string | null;
  tags: Array<{ id: string; name: string }>;
}

interface IndexedDoc {
  id: string;
  title: string;
  pinyinFull: string;
  pinyinInitials: string;
  tagsText: string;
  domain: string;
  summary: string;
}

/**
 * 前端内存极速拼音 + 模糊混合搜索引擎（PRD 3.2.2 / TECH_STACK 4.3）
 * 支持中文全拼、首字母缩写（如 qnh -> 群晖 NAS）、#标签 过滤与 Frecency 加权排序
 */
export class BookmarkSearchEngine {
  private miniSearch: MiniSearch<IndexedDoc>;
  private itemsById = new Map<string, SearchableBookmarkItem>();

  constructor() {
    this.miniSearch = new MiniSearch<IndexedDoc>({
      fields: ['title', 'pinyinInitials', 'pinyinFull', 'tagsText', 'domain', 'summary'],
      storeFields: ['id'],
      searchOptions: {
        prefix: true,
        fuzzy: 0.2,
        boost: {
          title: 4,
          pinyinInitials: 3.5,
          pinyinFull: 3,
          tagsText: 2.5,
          domain: 2,
          summary: 1,
        },
      },
    });
  }

  rebuild(items: SearchableBookmarkItem[]): void {
    this.miniSearch.removeAll();
    this.itemsById.clear();

    const docs: IndexedDoc[] = [];
    for (const item of items) {
      if (this.itemsById.has(item.id)) continue;
      this.itemsById.set(item.id, item);
      const pyFull = pinyin(item.title, { toneType: 'none', type: 'array' }).join('');
      const pyInit = pinyin(item.title, { pattern: 'first', toneType: 'none', type: 'array' }).join(
        '',
      );
      docs.push({
        id: item.id,
        title: item.title,
        pinyinFull: pyFull.toLowerCase(),
        pinyinInitials: pyInit.toLowerCase(),
        tagsText: item.tags.map((t) => t.name).join(' '),
        domain: extractDisplayHost(item.urlWan ?? item.urlLan),
        summary: [item.description, item.aiSummary].filter(Boolean).join(' '),
      });
    }

    this.miniSearch.addAll(docs);
  }

  search(rawQuery: string, limit = 20): SearchableBookmarkItem[] {
    const query = rawQuery.trim();
    if (!query) {
      return [...this.itemsById.values()]
        .sort(
          (a, b) =>
            calculateFrecency({
              clickCount: b.clickCount ?? 0,
              lastVisitedAt: b.lastVisitedAt,
              isPinned: b.isPinned,
            }) -
            calculateFrecency({
              clickCount: a.clickCount ?? 0,
              lastVisitedAt: a.lastVisitedAt,
              isPinned: a.isPinned,
            }),
        )
        .slice(0, limit);
    }

    // 高级过滤语法：:lan / :dead / #tag / @group (PRD 3.2.2)
    if (query === ':lan') {
      return [...this.itemsById.values()].filter((i) => Boolean(i.urlLan)).slice(0, limit);
    }
    if (query === ':dead') {
      return [...this.itemsById.values()]
        .filter((i) => i.linkCheckStatus === 'dead' || i.linkCheckStatus === 'restricted')
        .slice(0, limit);
    }
    if (query.startsWith('#') && query.length > 1) {
      const tagKeyword = query.slice(1).toLowerCase();
      return [...this.itemsById.values()]
        .filter((i) => i.tags.some((t) => t.name.toLowerCase().includes(tagKeyword)))
        .slice(0, limit);
    }
    if (query.startsWith('@') && query.length > 1) {
      const grpKeyword = query.slice(1).toLowerCase();
      return [...this.itemsById.values()]
        .filter((i) => (i.groupName ?? '').toLowerCase().includes(grpKeyword))
        .slice(0, limit);
    }

    const hits = this.miniSearch.search(query);
    return hits
      .map((hit) => {
        const item = this.itemsById.get(hit.id);
        if (!item) return null;
        const score = calculateFrecency({
          clickCount: item.clickCount ?? 0,
          lastVisitedAt: item.lastVisitedAt,
          matchScore: hit.score,
          isPinned: item.isPinned,
        });
        return { item, score };
      })
      .filter((entry): entry is { item: SearchableBookmarkItem; score: number } => entry !== null)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((entry) => entry.item);
  }
}
