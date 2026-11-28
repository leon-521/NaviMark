import { describe, expect, it } from 'vitest';
import { PublicBookmarkSchema } from '../schemas/index.js';
import { calculateFrecency } from '../utils/frecency.js';
import { isBlockedCloudMetadataHost, isLanHostname } from '../utils/network.js';
import { normalizeUrl, resolveBookmarkTargetUrl } from '../utils/url.js';

describe('@navimark/shared — 双 DTO 安全脱敏与核心工具单测', () => {
  it('PublicBookmarkSchema 必须物理剥离 urlLan、notes、healthCheck 等全部私有敏感字段', () => {
    const rawDatabaseRecord = {
      id: 'bm_1',
      groupId: 'grp_public',
      title: 'Jellyfin Media',
      urlWan: 'https://media.example.com',
      urlLan: 'http://192.168.1.10:8096',
      normalizedUrl: 'https://media.example.com/',
      description: '家庭影音服务',
      aiSummary: '自托管媒体库',
      notes: '管理员账号 admin，内网端口 8096',
      iconType: 'iconify' as const,
      iconValue: 'lucide:film',
      visibility: 'public' as const,
      isPinned: true,
      sortOrder: 1,
      clickCount: 42,
      healthCheckEnabled: true,
      healthStatus: 'up',
      healthLatencyMs: 8,
      tags: [{ id: 't_1', name: '自托管', color: null, secretInternalField: 'leak' }],
    };

    const publicDto = PublicBookmarkSchema.parse(rawDatabaseRecord);
    expect(publicDto.urlWan).toBe('https://media.example.com');
    expect('urlLan' in publicDto).toBe(false);
    expect('notes' in publicDto).toBe(false);
    expect('healthStatus' in publicDto).toBe(false);
    expect('healthLatencyMs' in publicDto).toBe(false);
    expect('visibility' in publicDto).toBe(false);
    expect('secretInternalField' in (publicDto.tags[0] ?? {})).toBe(false);
  });

  it('normalizeUrl 自动清除营销参数并保留业务参数', () => {
    const dirty =
      'HTTPS://WWW.Example.com:443/docs/guide/?utm_source=twitter&id=123&spm=a2c.1&v=2#section-1';
    expect(normalizeUrl(dirty)).toBe('https://www.example.com/docs/guide?id=123&v=2');
  });

  it('resolveBookmarkTargetUrl 支持 LAN/WAN 自动回退与 Shift+Click 单次反转', () => {
    const dual = { urlWan: 'https://nas.example.com', urlLan: 'http://192.168.1.10:5000' };
    const wanOnly = { urlWan: 'https://github.com', urlLan: null };

    expect(resolveBookmarkTargetUrl(dual, 'lan')).toBe('http://192.168.1.10:5000');
    expect(resolveBookmarkTargetUrl(dual, 'lan', true)).toBe('https://nas.example.com');
    expect(resolveBookmarkTargetUrl(wanOnly, 'lan')).toBe('https://github.com');
  });

  it('isLanHostname 与 isBlockedCloudMetadataHost 准确识别私有网段和云元数据 IP', () => {
    expect(isLanHostname('192.168.1.10')).toBe(true);
    expect(isLanHostname('172.20.0.5')).toBe(true);
    expect(isLanHostname('172.32.0.5')).toBe(false);
    expect(isLanHostname('pve.homelab')).toBe(true);
    expect(isLanHostname('github.com')).toBe(false);

    expect(isBlockedCloudMetadataHost('169.254.169.254')).toBe(true);
    expect(isBlockedCloudMetadataHost('metadata.google.internal')).toBe(true);
    expect(isBlockedCloudMetadataHost('192.168.1.10')).toBe(false);
  });

  it('calculateFrecency 高频近期访问书签得分高于冷门旧书签', () => {
    const now = Date.parse('2026-11-27T12:00:00Z');
    const hotScore = calculateFrecency({
      clickCount: 50,
      lastVisitedAt: '2026-11-27T10:00:00Z',
      isPinned: true,
      now,
    });
    const coldScore = calculateFrecency({
      clickCount: 2,
      lastVisitedAt: '2026-06-01T00:00:00Z',
      isPinned: false,
      now,
    });
    expect(hotScore).toBeGreaterThan(coldScore);
  });
});
