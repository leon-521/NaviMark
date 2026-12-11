import type { ImportFormat, ParsedImportBookmark, ParsedImportGroup } from '@navimark/shared';
import { isSafeHttpUrl } from '@navimark/shared';
import * as cheerio from 'cheerio';

export interface ParsedImportBundle {
  groups: ParsedImportGroup[];
  bookmarks: ParsedImportBookmark[];
  detectedFormat?: string;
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

  return { groups: groupsOut, bookmarks: bookmarksOut, detectedFormat: 'navimark_json' };
}

/**
 * RFC-4180 CSV 解析器（兼容带引号、逗号及字段内换行）
 */
function parseCsvRows(rawCsv: string): string[][] {
  const text = rawCsv.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && field.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) rows.push(row);
  return rows;
}

/**
 * 解析 Raindrop.io 导出的标准 CSV（列：url, title, note, excerpt, tags, folder, ...）
 */
export function parseRaindropCsv(rawCsv: string): ParsedImportBundle {
  const rows = parseCsvRows(rawCsv);
  if (rows.length < 2) {
    return { groups: [], bookmarks: [], detectedFormat: 'raindrop_csv' };
  }

  const headers = rows[0]!.map((h) => h.trim().toLowerCase());
  const idx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const urlIdx = idx(['url', 'link', 'href']);
  const titleIdx = idx(['title', 'name']);
  const noteIdx = idx(['note', 'notes']);
  const excerptIdx = idx(['excerpt', 'description', 'summary']);
  const tagsIdx = idx(['tags', 'tag']);
  const folderIdx = idx(['folder', 'collection', 'group', 'category']);

  if (urlIdx < 0) {
    throw new Error('CSV 缺少 url 列，请确认是 Raindrop.io 或标准书签 CSV 导出文件');
  }

  const groupSet = new Map<string, ParsedImportGroup>();
  const bookmarksOut: ParsedImportBookmark[] = [];

  const registerGroup = (name: string, parentName: string | null) => {
    const key = `${parentName ?? ''}::${name}`;
    if (!groupSet.has(key)) {
      groupSet.set(key, { name, parentName, visibility: 'private' });
    }
  };

  for (const r of rows.slice(1)) {
    const rawUrl = r[urlIdx]?.trim() ?? '';
    if (!rawUrl || !isSafeHttpUrl(rawUrl)) continue;
    const title = (titleIdx >= 0 ? r[titleIdx]?.trim() : '') || rawUrl;
    const description = (excerptIdx >= 0 ? r[excerptIdx]?.trim() : '') || null;
    const notes = (noteIdx >= 0 ? r[noteIdx]?.trim() : '') || null;
    const rawTags = tagsIdx >= 0 ? (r[tagsIdx] ?? '') : '';
    const tags = rawTags
      .split(/[,，;]/)
      .map((s) => s.trim())
      .filter(Boolean);

    const rawFolder = (folderIdx >= 0 ? r[folderIdx]?.trim() : '') || '';
    const parts = rawFolder
      .split('/')
      .map((s) => s.trim())
      .filter((s) => s && s.toLowerCase() !== 'unsorted');

    let parentGroupName: string | null = null;
    let groupName: string | null = null;
    if (parts.length === 1) {
      groupName = parts[0]!;
      registerGroup(groupName, null);
    } else if (parts.length >= 2) {
      parentGroupName = parts[0]!;
      groupName = parts.slice(1).join(' / ');
      registerGroup(parentGroupName, null);
      registerGroup(groupName, parentGroupName);
    }

    bookmarksOut.push({
      title,
      urlWan: rawUrl,
      urlLan: null,
      description,
      notes,
      groupName,
      parentGroupName,
      tags,
      visibility: 'inherit',
    });
  }

  return {
    groups: [...groupSet.values()],
    bookmarks: bookmarksOut,
    detectedFormat: 'raindrop_csv',
  };
}

/**
 * 解析 Sun-Panel 导出的 JSON 配置（兼容 icons / itemIconGroupList 格式，保留内外网双链路）
 */
export function parseSunPanelJson(rawJson: string): ParsedImportBundle {
  const parsed = JSON.parse(rawJson) as {
    icons?: unknown;
    itemIconGroupList?: unknown;
  } | null;

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Sun-Panel JSON 顶层结构无效');
  }

  const groupSet = new Map<string, ParsedImportGroup>();
  const bookmarksOut: ParsedImportBookmark[] = [];

  const groupsRaw = Array.isArray(parsed.icons)
    ? parsed.icons
    : Array.isArray(parsed.itemIconGroupList)
      ? parsed.itemIconGroupList
      : [];

  for (const rawGrp of groupsRaw) {
    if (!rawGrp || typeof rawGrp !== 'object') continue;
    const grp = rawGrp as Record<string, unknown>;
    const grpName =
      (typeof grp.title === 'string'
        ? grp.title
        : typeof grp.name === 'string'
          ? grp.name
          : ''
      ).trim() || null;
    if (grpName && !groupSet.has(grpName)) {
      groupSet.set(grpName, { name: grpName, parentName: null, visibility: 'private' });
    }
    const items = Array.isArray(grp.children)
      ? grp.children
      : Array.isArray(grp.itemIcons)
        ? grp.itemIcons
        : [];
    for (const rawItem of items) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const rawUrl = typeof item.url === 'string' ? item.url.trim() : '';
      const rawLanUrl = typeof item.lanUrl === 'string' ? item.lanUrl.trim() : '';
      const safeWan = rawUrl && isSafeHttpUrl(rawUrl) ? rawUrl : null;
      const safeLan = rawLanUrl && isSafeHttpUrl(rawLanUrl) ? rawLanUrl : null;
      if (!safeWan && !safeLan) continue;
      const rawTitle = typeof item.title === 'string' ? item.title.trim() : '';
      const rawDesc = typeof item.description === 'string' ? item.description.trim() : '';
      bookmarksOut.push({
        title: rawTitle || safeWan || safeLan || 'Untitled',
        urlWan: safeWan,
        urlLan: safeLan,
        description: rawDesc || null,
        groupName: grpName,
        parentGroupName: null,
        tags: [],
        visibility: 'inherit',
      });
    }
  }

  return {
    groups: [...groupSet.values()],
    bookmarks: bookmarksOut,
    detectedFormat: 'sunpanel_json',
  };
}

interface PintreeNode {
  type?: string;
  title?: string;
  name?: string;
  url?: string;
  description?: string;
  children?: PintreeNode[];
}

/**
 * 解析 Pintree 导出的树形书签 JSON（type: "folder" | "link"，自动折叠至最多 2 级分组）
 */
export function parsePintreeJson(rawJson: string): ParsedImportBundle {
  const parsed = JSON.parse(rawJson) as unknown;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Pintree JSON 顶层结构无效');
  }
  const roots = Array.isArray(parsed) ? parsed : [parsed];

  const groupSet = new Map<string, ParsedImportGroup>();
  const bookmarksOut: ParsedImportBookmark[] = [];

  const registerGroup = (name: string, parentName: string | null) => {
    const key = `${parentName ?? ''}::${name}`;
    if (!groupSet.has(key)) {
      groupSet.set(key, { name, parentName, visibility: 'private' });
    }
  };

  const MAX_DEPTH = 32;
  const walk = (nodes: unknown[], stack: string[], depth: number) => {
    if (depth > MAX_DEPTH) return;
    for (const rawNode of nodes) {
      if (!rawNode || typeof rawNode !== 'object') continue;
      const node = rawNode as PintreeNode;
      const nodeUrl = typeof node.url === 'string' ? node.url.trim() : '';
      const nodeTitle = (
        typeof node.title === 'string' ? node.title : typeof node.name === 'string' ? node.name : ''
      ).trim();
      const nodeDesc = typeof node.description === 'string' ? node.description.trim() : '';

      if (node.type === 'folder' || (Array.isArray(node.children) && !nodeUrl)) {
        const isRootShell = ['书签栏', 'Bookmarks bar', 'Bookmarks', 'Other Bookmarks'].includes(
          nodeTitle,
        );
        const nextStack = !nodeTitle || isRootShell ? stack : [...stack, nodeTitle];
        if (nextStack.length === 1) {
          registerGroup(nextStack[0]!, null);
        } else if (nextStack.length >= 2) {
          registerGroup(nextStack[0]!, null);
          registerGroup(nextStack.slice(1).join(' / '), nextStack[0]!);
        }
        if (Array.isArray(node.children)) walk(node.children, nextStack, depth + 1);
      } else if (nodeUrl && isSafeHttpUrl(nodeUrl)) {
        const parentGroupName = stack.length >= 2 ? stack[0]! : null;
        const groupName =
          stack.length === 0 ? null : stack.length === 1 ? stack[0]! : stack.slice(1).join(' / ');
        bookmarksOut.push({
          title: nodeTitle || nodeUrl,
          urlWan: nodeUrl,
          urlLan: null,
          description: nodeDesc || null,
          groupName,
          parentGroupName,
          tags: [],
          visibility: 'inherit',
        });
      }
    }
  };

  walk(roots, [], 0);
  return {
    groups: [...groupSet.values()],
    bookmarks: bookmarksOut,
    detectedFormat: 'pintree_json',
  };
}

/**
 * 统一导入解析入口：自动识别 Netscape HTML / NaviMark JSON / Raindrop CSV / Sun-Panel JSON / Pintree JSON
 */
export function parseImportContent(
  content: string,
  format: ImportFormat = 'auto',
): ParsedImportBundle {
  const trimmed = content.trim();
  if (format === 'html') {
    return { ...parseNetscapeHtml(trimmed), detectedFormat: 'netscape_html' };
  }
  if (format === 'csv' || format === 'raindrop_csv') {
    return parseRaindropCsv(trimmed);
  }
  if (format === 'sunpanel_json') {
    return parseSunPanelJson(trimmed);
  }
  if (format === 'pintree_json') {
    return parsePintreeJson(trimmed);
  }

  // 优先识别 JSON 结构，避免内容中含 `<a ` / `<meta` 文本被误判为 HTML
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const obj = JSON.parse(trimmed) as Record<string, unknown> | unknown[];
    if (Array.isArray(obj)) {
      return parsePintreeJson(trimmed);
    }
    if (obj && typeof obj === 'object') {
      if ('icons' in obj || 'itemIconGroupList' in obj) {
        return parseSunPanelJson(trimmed);
      }
      if ('type' in obj && 'children' in obj) {
        return parsePintreeJson(trimmed);
      }
    }
    return parseNaviMarkJson(trimmed);
  }

  // 完整锚定 HTML 文档头，避免 CSV 文本内容含 HTML 标签片段时误判
  if (format === 'auto' && /^(?:<!doctype|<!--|<html|<dl|<dt|<meta|<title|<h1)/i.test(trimmed)) {
    return { ...parseNetscapeHtml(trimmed), detectedFormat: 'netscape_html' };
  }

  // 非 HTML 且非 JSON，尝试作为 Raindrop / 标准 CSV 解析
  return parseRaindropCsv(trimmed);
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
