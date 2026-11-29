import type { ParsedImportBookmark, ParsedImportGroup } from '@navimark/shared';
import { isSafeHttpUrl } from '@navimark/shared';
import * as cheerio from 'cheerio';

export interface ParsedImportBundle {
  groups: ParsedImportGroup[];
  bookmarks: ParsedImportBookmark[];
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * 解析标准浏览器导出的 Netscape Bookmark HTML（Chrome / Edge / Firefox / Safari 通用）
 * 超过 2 层的文件夹自动折叠为 "二级名 / 三级名"，严格对齐 PRD 2.1 的最多 2 级分组层级
 */
export function parseNetscapeHtml(rawHtml: string): ParsedImportBundle {
  const $ = cheerio.load(rawHtml);
  const groupSet = new Map<string, ParsedImportGroup>();
  const parsedBookmarks: ParsedImportBookmark[] = [];

  const registerGroup = (name: string, parentName: string | null) => {
    const key = `${parentName ?? ''}::${name}`;
    if (!groupSet.has(key)) {
      groupSet.set(key, { name, parentName, visibility: 'private' });
    }
  };

  const walkDl = (dlEl: ReturnType<typeof $>, pathStack: string[]) => {
    dlEl.children('dt').each((_, dtNode) => {
      const dt = $(dtNode);
      const heading = dt.children('h3').first();
      if (heading.length > 0) {
        const folderName = heading.text().trim();
        const nestedDl = dt.children('dl').first();
        // 忽略浏览器根书签栏壳名称，直接展开子目录
        const isBrowserShell = [
          '书签栏',
          'Bookmarks bar',
          'Bookmarks Toolbar',
          '收藏夹栏',
          'Other Bookmarks',
          '其他书签',
        ].includes(folderName);
        const nextStack = !folderName || isBrowserShell ? pathStack : [...pathStack, folderName];

        if (nextStack.length === 1) {
          registerGroup(nextStack[0]!, null);
        } else if (nextStack.length >= 2) {
          const parentName = nextStack[0]!;
          const childName = nextStack.slice(1).join(' / ');
          registerGroup(parentName, null);
          registerGroup(childName, parentName);
        }

        if (nestedDl.length > 0) {
          walkDl(nestedDl, nextStack);
        }
        return;
      }

      const anchor = dt.children('a').first();
      if (anchor.length > 0) {
        const href = anchor.attr('href')?.trim();
        if (!href || (!href.startsWith('http://') && !href.startsWith('https://'))) {
          return;
        }
        const title = anchor.text().trim() || href;
        const tagsAttr = anchor.attr('tags') ?? '';
        const parsedTags = tagsAttr
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);

        const parentGroupName = pathStack.length >= 2 ? pathStack[0]! : null;
        const groupName =
          pathStack.length === 0
            ? null
            : pathStack.length === 1
              ? pathStack[0]!
              : pathStack.slice(1).join(' / ');

        parsedBookmarks.push({
          title,
          urlWan: href,
          groupName,
          parentGroupName,
          tags: parsedTags,
          visibility: 'inherit',
        });
      }
    });
  };

  const rootDl = $('dl').first();
  if (rootDl.length > 0) {
    walkDl(rootDl, []);
  }

  return {
    groups: [...groupSet.values()],
    bookmarks: parsedBookmarks,
  };
}

/**
 * 解析 NaviMark JSON 完整备份文件
 */
export function parseNaviMarkJson(rawJson: string): ParsedImportBundle {
  let parsed: {
    groups?: Array<{
      id?: string;
      parentId?: string | null;
      name: string;
      parentName?: string | null;
      visibility?: 'public' | 'private' | 'unlisted';
    }>;
    bookmarks?: Array<{
      title: string;
      urlWan?: string | null;
      url?: string | null;
      urlLan?: string | null;
      description?: string | null;
      notes?: string | null;
      groupId?: string | null;
      groupName?: string | null;
      parentGroupName?: string | null;
      tags?: Array<string | { name: string }>;
      isPinned?: boolean;
      visibility?: 'inherit' | 'public' | 'private';
    }>;
  };
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { groups: [], bookmarks: [] };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { groups: [], bookmarks: [] };
  }

  const idToGroup = new Map<string, { name: string; parentId: string | null }>();
  for (const g of parsed.groups ?? []) {
    if (g.id) {
      idToGroup.set(g.id, { name: g.name, parentId: g.parentId ?? null });
    }
  }

  const groupsOut: ParsedImportGroup[] = (parsed.groups ?? []).map((g) => {
    const resolvedParent =
      g.parentName ?? (g.parentId ? (idToGroup.get(g.parentId)?.name ?? null) : null);
    return {
      name: g.name,
      parentName: resolvedParent,
      visibility: g.visibility ?? 'private',
    };
  });

  const bookmarksOut: ParsedImportBookmark[] = [];
  for (const b of parsed.bookmarks ?? []) {
    const rawWan = b.urlWan ?? b.url ?? null;
    const rawLan = b.urlLan ?? null;
    const safeWan = rawWan && isSafeHttpUrl(rawWan) ? rawWan : null;
    const safeLan = rawLan && isSafeHttpUrl(rawLan) ? rawLan : null;
    if (!safeWan && !safeLan) continue;
    const grpRef = b.groupId ? idToGroup.get(b.groupId) : undefined;
    const parentGrpRef = grpRef?.parentId ? idToGroup.get(grpRef.parentId) : undefined;
    bookmarksOut.push({
      title: b.title || safeWan || safeLan || 'Untitled',
      urlWan: safeWan,
      urlLan: safeLan,
      description: b.description ?? null,
      notes: b.notes ?? null,
      groupName: b.groupName ?? grpRef?.name ?? null,
      parentGroupName: b.parentGroupName ?? parentGrpRef?.name ?? null,
      tags: (b.tags ?? []).map((t) => (typeof t === 'string' ? t : t.name)).filter(Boolean),
      isPinned: Boolean(b.isPinned),
      visibility: b.visibility ?? 'inherit',
    });
  }

  return { groups: groupsOut, bookmarks: bookmarksOut };
}

/**
 * 导出标准 Netscape Bookmark HTML 1.0（可无缝导入回任意浏览器，无厂商锁定）
 */
export function serializeNetscapeHtml(
  groupList: Array<{ id: string; parentId: string | null; name: string }>,
  bookmarkList: Array<{
    groupId: string | null;
    title: string;
    urlWan: string | null;
    urlLan: string | null;
    tags: string[];
  }>,
): string {
  const lines: string[] = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>NaviMark Bookmarks Export</TITLE>',
    '<H1>NaviMark Bookmarks</H1>',
    '<DL><p>',
  ];

  const topGroups = groupList.filter((g) => g.parentId === null);
  const childrenByParent = new Map<string, typeof groupList>();
  for (const g of groupList) {
    if (g.parentId) {
      const arr = childrenByParent.get(g.parentId) ?? [];
      arr.push(g);
      childrenByParent.set(g.parentId, arr);
    }
  }

  const renderBookmark = (bm: (typeof bookmarkList)[number], indent: string) => {
    const href = bm.urlWan || bm.urlLan;
    if (!href) return;
    const tagAttr = bm.tags.length > 0 ? ` TAGS="${escapeHtmlAttr(bm.tags.join(','))}"` : '';
    lines.push(
      `${indent}<DT><A HREF="${escapeHtmlAttr(href)}"${tagAttr}>${escapeHtmlText(bm.title)}</A>`,
    );
  };

  for (const top of topGroups) {
    lines.push(`  <DT><H3>${escapeHtmlText(top.name)}</H3>`);
    lines.push('  <DL><p>');
    for (const bm of bookmarkList.filter((b) => b.groupId === top.id)) {
      renderBookmark(bm, '    ');
    }
    for (const child of childrenByParent.get(top.id) ?? []) {
      lines.push(`    <DT><H3>${escapeHtmlText(child.name)}</H3>`);
      lines.push('    <DL><p>');
      for (const bm of bookmarkList.filter((b) => b.groupId === child.id)) {
        renderBookmark(bm, '      ');
      }
      lines.push('    </DL><p>');
    }
    lines.push('  </DL><p>');
  }

  const ungrouped = bookmarkList.filter((b) => !b.groupId);
  if (ungrouped.length > 0) {
    lines.push('  <DT><H3>未分类</H3>');
    lines.push('  <DL><p>');
    for (const bm of ungrouped) {
      renderBookmark(bm, '    ');
    }
    lines.push('  </DL><p>');
  }

  lines.push('</DL><p>');
  return lines.join('\n');
}
