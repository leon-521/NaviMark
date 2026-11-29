const DEFAULT_LAN_SUFFIXES = [
  '.local',
  '.lan',
  '.home',
  '.home.arpa',
  '.internal',
  '.nas',
  '.homelab',
];

function stripHostname(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/%[^/\s]+$/, '') // 移除 IPv6 Zone ID (如 fe80::1%eth0)
    .replace(/\.+$/, ''); // 移除 FQDN 末尾点号 (如 metadata.google.internal.)
}

function parseIpv4Octets(hostname: string): [number, number, number, number] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  if (nums.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return null;
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

/**
 * 提取 IPv4-mapped IPv6 地址（同时支持点分 `::ffff:169.254.169.254` 与 URL 归一化后的十六进制 `::ffff:a9fe:a9fe`）
 */
function extractMappedIpv4Octets(cleanIpv6: string): [number, number, number, number] | null {
  const dotted = cleanIpv6.match(/^(?:0+:){0,5}:?ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (dotted?.[1]) {
    return parseIpv4Octets(dotted[1]);
  }
  const hex = cleanIpv6.match(/^(?:0+:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (hex?.[1] && hex?.[2]) {
    const hi = Number.parseInt(hex[1], 16);
    const lo = Number.parseInt(hex[2], 16);
    if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
      return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
    }
  }
  return null;
}

function isIpv6LoopbackOrUnspecified(cleanIpv6: string): 'loopback' | 'unspecified' | null {
  if (cleanIpv6 === '::1') return 'loopback';
  if (cleanIpv6 === '::') return 'unspecified';
  // 处理完整展开形式 (如 0:0:0:0:0:0:0:1 或 0000:0000:...:0000)
  const parts = cleanIpv6.split(':');
  if (parts.length === 8 && parts.every((p) => /^[0-9a-f]{1,4}$/.test(p))) {
    const nums = parts.map((p) => Number.parseInt(p, 16));
    if (nums.every((n) => n === 0)) return 'unspecified';
    if (nums.slice(0, 7).every((n) => n === 0) && nums[7] === 1) return 'loopback';
  }
  return null;
}

function isIpv6LinkLocal(cleanIpv6: string): boolean {
  // fe80::/10 => 第一段十六进制前 10 bit 为 1111111010 (0xfe80 - 0xfebf)
  const firstHextet = cleanIpv6.split(':')[0];
  if (!firstHextet || !/^[0-9a-f]{1,4}$/.test(firstHextet)) return false;
  const val = Number.parseInt(firstHextet, 16);
  return val >= 0xfe80 && val <= 0xfebf;
}

/**
 * 零开销 Host 规则直判内网地址（TECH_STACK 4.2）
 * 匹配 RFC1918 私有网段、回环地址、CGNAT/Tailscale、IPv6 本地地址/IPv4-mapped IPv6 及常见局域网域名后缀
 */
export function isLanHostname(hostname: string, customSuffixes: string[] = []): boolean {
  const clean = stripHostname(hostname);
  if (!clean) return false;

  if (clean === 'localhost') {
    return true;
  }

  const ipv4 =
    parseIpv4Octets(clean) ?? (clean.includes(':') ? extractMappedIpv4Octets(clean) : null);
  if (ipv4) {
    const [a, b] = ipv4;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT / Tailscale
    return false;
  }

  if (clean.includes(':')) {
    if (isIpv6LoopbackOrUnspecified(clean) === 'loopback') return true;
    // IPv6 ULA (fc00::/7) 与 Link-Local (fe80::/10)
    if (clean.startsWith('fc') || clean.startsWith('fd') || isIpv6LinkLocal(clean)) {
      return true;
    }
  }

  const normalizedCustom = customSuffixes
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0 && s !== '.');
  const suffixes = [...DEFAULT_LAN_SUFFIXES, ...normalizedCustom];
  return suffixes.some((suffix) => clean.endsWith(suffix.startsWith('.') ? suffix : `.${suffix}`));
}

/**
 * SSRF 云厂商元数据与危险地址拦截（PRD 7.2 / TECH_STACK 4.5）
 * 严禁元数据抓取器访问云主机 Instance Metadata、链路本地地址与未指定地址（含 IPv6-mapped IPv4）
 */
export function isBlockedCloudMetadataHost(hostname: string): boolean {
  const clean = stripHostname(hostname);
  if (!clean) return true;

  const blockedExact = new Set([
    '0.0.0.0',
    '169.254.169.254', // AWS / GCP / Azure / OpenStack IMDS
    '100.100.100.200', // Alibaba Cloud Metadata
    '169.254.170.2', // AWS ECS Task Metadata
    'metadata.google.internal',
    'metadata.goog',
    'fd00:ec2::254',
  ]);
  if (blockedExact.has(clean)) {
    return true;
  }

  const octets =
    parseIpv4Octets(clean) ?? (clean.includes(':') ? extractMappedIpv4Octets(clean) : null);
  if (octets) {
    const [a, b, c, d] = octets;
    // 整个 169.254.0.0/16 链路本地地址段、0.0.0.0/8 未指定网段及阿里云 100.100.100.200 均禁止访问
    if (a === 169 && b === 254) return true;
    if (a === 0) return true;
    if (a === 100 && b === 100 && c === 100 && d === 200) return true;
  }

  if (clean.includes(':')) {
    if (isIpv6LoopbackOrUnspecified(clean) === 'unspecified') return true;
    if (isIpv6LinkLocal(clean)) return true;
  }

  return false;
}
