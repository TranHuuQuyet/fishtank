import { isIP } from 'node:net';

function stripIpv4MappedPrefix(ip: string): string {
  const lower = ip.trim().toLowerCase();
  return lower.startsWith('::ffff:') ? lower.slice(7) : lower;
}

export function isTrustedProxyIp(remoteAddr: string | undefined): boolean {
  if (!remoteAddr) return false;
  const ip = stripIpv4MappedPrefix(remoteAddr);

  if (ip === '::1') return true;
  if (/^f[cd][0-9a-f]{2}:/.test(ip)) {
    return isIP(ip) === 6;
  }

  if (isIP(ip) !== 4) return false;
  const parts = ip.split('.').map(Number);
  const a = parts[0];
  const b = parts[1];
  if (a === undefined || b === undefined) return false;

  // 127.0.0.0/8 (loopback), 10.0.0.0/8, 172.16.0.0/12 (Docker bridge), 192.168.0.0/16
  if (a === 127 || a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  return false;
}

export function resolveClientIp(
  remoteAddr: string | undefined,
  cfHeader: string | string[] | undefined,
  trustCfHeader: boolean,
): string {
  if (trustCfHeader && isTrustedProxyIp(remoteAddr) && typeof cfHeader === 'string') {
    const candidate = cfHeader.trim();
    if (candidate.length > 0 && candidate.length <= 45 && isIP(candidate) !== 0) {
      return stripIpv4MappedPrefix(candidate);
    }
  }
  if (!remoteAddr) return 'unknown';
  return stripIpv4MappedPrefix(remoteAddr);
}
