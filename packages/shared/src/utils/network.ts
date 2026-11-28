const DEFAULT_LAN_SUFFIXES = ['.local', '.lan', '.home', '.internal', '.nas', '.homelab'];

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
 * 零开销 Host 规则直判内网地址（TECH_STACK 4.2）
 * 匹配 RFC1918 私有网段、回环地址、IPv6 本地地址及常见局域网域名后缀
 */
export function isLanHostname(hostname: string, customSuffixes: string[] = []): boolean {
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  if (!clean) return false;

  if (clean === 'localhost' || clean === '::1') {
    return true;
  }

  const octets = parseIpv4Octets(clean);
  if (octets) {
    const [a, b] = octets;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    return false;
  }

  // IPv6 ULA (fc00::/7) 与 Link-Local (fe80::/10)
  if (clean.includes(':')) {
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) {
      return true;
    }
  }

  const suffixes = [...DEFAULT_LAN_SUFFIXES, ...customSuffixes.map((s) => s.toLowerCase())];
  return suffixes.some((suffix) => clean.endsWith(suffix.startsWith('.') ? suffix : `.${suffix}`));
}

/**
 * SSRF 云厂商元数据与危险地址拦截（PRD 7.2 / TECH_STACK 4.5）
 * 严禁元数据抓取器访问云主机 Instance Metadata 与未指定地址
 */
export function isBlockedCloudMetadataHost(hostname: string): boolean {
  const clean = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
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

  const octets = parseIpv4Octets(clean);
  if (octets) {
    const [a, b] = octets;
    // 整个 169.254.0.0/16 链路本地地址段均禁止公网抓取器访问
    if (a === 169 && b === 254) return true;
    if (a === 0) return true;
  }

  return false;
}
