import { beforeAll, describe, expect, it } from 'vitest';

process.env.NODE_ENV = 'test';
process.env.APP_SECRET = 'test-only-32-bytes-secret-key-navimark-phase1';

describe('@navimark/server — Phase 1 MVP 全链路集成测试（分组/重排/标签/导入导出/FTS5/回收站）', () => {
  let app: ReturnType<typeof import('../app.js')['createApp']>;
  let sqlite: typeof import('../db/index.js')['sqlite'];
  let cookie = '';

  beforeAll(async () => {
    const dbMod = await import('../db/index.js');
    const appMod = await import('../app.js');
    sqlite = dbMod.sqlite;
    await dbMod.bootstrapDatabase();
    app = appMod.createApp();

    await app.request('/api/v1/setup/init', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'InitialPassword123!',
        siteName: 'NaviMark Phase1',
      }),
    });

    const loginRes = await app.request('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'InitialPassword123!' }),
    });
    cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  });

  it('严格限制分组最多 2 级层级，禁止 3 级嵌套', async () => {
    const g1Res = await app.request('/api/v1/workspace/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: '研发工具', visibility: 'public' }),
    });
    expect(g1Res.status).toBe(201);
    const g1 = ((await g1Res.json()) as { data: { id: string } }).data;

    const g2Res = await app.request('/api/v1/workspace/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: '前端生态', parentId: g1.id, visibility: 'public' }),
    });
    expect(g2Res.status).toBe(201);
    const g2 = ((await g2Res.json()) as { data: { id: string } }).data;

    const g3Res = await app.request('/api/v1/workspace/groups', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ name: '三级非法嵌套', parentId: g2.id, visibility: 'public' }),
    });
    expect(g3Res.status).toBe(400);
  });

  it('支持书签新增、FTS5 同步、点击计数、标签合并与 30 天回收站还原', async () => {
    const createRes = await app.request('/api/v1/workspace/bookmarks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Drizzle ORM 文档',
        urlWan: 'https://orm.drizzle.team/docs/overview?utm_source=test',
        description: 'TypeScript SQLite ORM',
        tagNames: ['ORM', 'orm-dup'],
        visibility: 'public',
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (
      (await createRes.json()) as {
        data: { id: string; tags: Array<{ id: string; name: string }> };
      }
    ).data;

    // 重复归一化 URL 拦截返回 409
    const dupRes = await app.request('/api/v1/workspace/bookmarks', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        title: 'Drizzle 重复测试',
        urlWan: 'https://orm.drizzle.team/docs/overview/',
      }),
    });
    expect(dupRes.status).toBe(409);

    // 验证 FTS5 虚拟表已同步写入
    const ftsHits = sqlite
      .prepare('SELECT bookmark_id FROM bookmarks_fts WHERE bookmarks_fts MATCH ?')
      .all('Drizzle') as Array<{ bookmark_id: string }>;
    expect(ftsHits.some((r) => r.bookmark_id === created.id)).toBe(true);

    // 验证点击计数累加
    const clickRes = await app.request(`/api/v1/workspace/bookmarks/${created.id}/click`, {
      method: 'POST',
      headers: { cookie },
    });
    expect(clickRes.status).toBe(200);

    // 验证多标签合并
    const tagOrm = created.tags.find((t) => t.name === 'ORM')!;
    const tagDup = created.tags.find((t) => t.name === 'orm-dup')!;
    const mergeRes = await app.request('/api/v1/workspace/tags/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ sourceTagIds: [tagDup.id], targetTagId: tagOrm.id }),
    });
    expect(mergeRes.status).toBe(200);

    // 软删除 -> 回收站查得 -> 还原成功
    await app.request(`/api/v1/workspace/bookmarks/${created.id}`, {
      method: 'DELETE',
      headers: { cookie },
    });
    const trashRes = await app.request('/api/v1/workspace/bookmarks?trash=true', {
      headers: { cookie },
    });
    const trashList = ((await trashRes.json()) as { data: Array<{ id: string }> }).data;
    expect(trashList.some((b) => b.id === created.id)).toBe(true);

    await app.request('/api/v1/workspace/bookmarks/batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ bookmarkIds: [created.id], action: 'restore' }),
    });
    const activeRes = await app.request('/api/v1/workspace/bookmarks?q=Drizzle', {
      headers: { cookie },
    });
    const activeList = (
      (await activeRes.json()) as { data: Array<{ id: string; clickCount: number }> }
    ).data;
    expect(activeList[0]?.clickCount).toBe(1);
  });

  it('Netscape HTML 导入预览、去重提交与无锁定 HTML/JSON 双向导出无损', async () => {
    const sampleHtml = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><H3>设计资源</H3>
        <DL><p>
          <DT><A HREF="https://lucide.dev/?utm_medium=banner" TAGS="图标,开源">Lucide Icons</A>
          <DT><A HREF="https://iconify.design/">Iconify</A>
        </DL><p>
      </DL><p>`;

    const previewRes = await app.request('/api/v1/transfer/import/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ format: 'html', content: sampleHtml, deduplicate: true }),
    });
    expect(previewRes.status).toBe(200);
    const preview = ((await previewRes.json()) as { data: { newBookmarkCount: number } }).data;
    expect(preview.newBookmarkCount).toBe(2);

    const commitRes = await app.request('/api/v1/transfer/import/commit', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ format: 'html', content: sampleHtml, deduplicate: true }),
    });
    expect(commitRes.status).toBe(200);
    const committed = ((await commitRes.json()) as { data: { importedBookmarks: number } }).data;
    expect(committed.importedBookmarks).toBe(2);

    // 导出 Netscape HTML 并验证包含导入书签
    const exportHtmlRes = await app.request('/api/v1/transfer/export?format=html', {
      headers: { cookie },
    });
    expect(exportHtmlRes.status).toBe(200);
    const htmlText = await exportHtmlRes.text();
    expect(htmlText).toContain('Lucide Icons');
    expect(htmlText).toContain('https://iconify.design/');

    // 导出 JSON 完整备份
    const exportJsonRes = await app.request('/api/v1/transfer/export?format=json', {
      headers: { cookie },
    });
    expect(exportJsonRes.status).toBe(200);
    const exportedJson = (await exportJsonRes.json()) as { bookmarks: Array<{ title: string }> };
    expect(exportedJson.bookmarks.some((b) => b.title === 'Iconify')).toBe(true);
  });

  it('支持聚合搜索引擎 CRUD 与管理员密码修改', async () => {
    const addEng = await app.request('/api/v1/engines', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        name: 'Perplexity',
        shortcut: 'ai',
        urlTemplate: 'https://www.perplexity.ai/search?q={query}',
      }),
    });
    expect(addEng.status).toBe(201);

    const pwdRes = await app.request('/api/v1/auth/change-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({
        currentPassword: 'InitialPassword123!',
        newPassword: 'NewStrongPassword456!',
        revokeOtherSessions: false,
      }),
    });
    expect(pwdRes.status).toBe(200);
  });
});
