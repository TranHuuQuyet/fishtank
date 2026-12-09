import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadServerConfig } from '../../src/server/config.js';
import { SCHEMA_SQL } from '../../src/server/db/repository.js';
import { isTrustedProxyIp, resolveClientIp } from '../../src/server/net/clientIp.js';

describe('ServerConfig, trusted proxy IP & schema parity', () => {
  it('parses defaults cleanly and treats empty PORT string as default 3000 (not 0)', () => {
    const cfg = loadServerConfig({
      PORT: '',
      HOST: '  ',
      DEV_MODE: 'TRUE',
      TRUST_CF_HEADER: '1',
      ALLOWED_ORIGIN: 'https://asciifishtank.online ',
      MAX_FISH: '500',
    });

    expect(cfg.port).toBe(3000);
    expect(cfg.host).toBe('0.0.0.0');
    expect(cfg.devMode).toBe(true);
    expect(cfg.trustCfHeader).toBe(true);
    expect(cfg.allowedOrigin).toBe('https://asciifishtank.online');
    expect(cfg.maxFish).toBe(500);
    expect(cfg.devForceHunt).toBe(false);
  });

  it('trusts CF-Connecting-IP ONLY from trusted proxy CIDRs and valid IP syntax', () => {
    expect(isTrustedProxyIp('127.0.0.1')).toBe(true);
    expect(isTrustedProxyIp('::1')).toBe(true);
    expect(isTrustedProxyIp('fd12:3456::1')).toBe(true);
    expect(isTrustedProxyIp('fc::1')).toBe(false); // 00fc::1 is NOT RFC 4193 fc00::/7
    expect(isTrustedProxyIp('::ffff:172.17.0.2')).toBe(true);
    expect(isTrustedProxyIp('10.0.0.5')).toBe(true);
    expect(isTrustedProxyIp('192.168.1.10')).toBe(true);
    expect(isTrustedProxyIp('8.8.8.8')).toBe(false);

    // Valid CF header from trusted Caddy/Docker proxy
    expect(resolveClientIp('172.18.0.2', '203.0.113.42', true)).toBe('203.0.113.42');
    // Ignored when trustCfHeader is false
    expect(resolveClientIp('127.0.0.1', '203.0.113.42', false)).toBe('127.0.0.1');
    // Ignored when remoteAddr is NOT a trusted proxy (blocks spoofing direct to origin!)
    expect(resolveClientIp('198.51.100.9', '203.0.113.42', true)).toBe('198.51.100.9');
    // Ignored when CF header is garbage / non-IP string
    expect(resolveClientIp('127.0.0.1', 'spoof-garbage-key', true)).toBe('127.0.0.1');
  });

  it('keeps src/server/db/schema.sql 100% identical to runtime SCHEMA_SQL', () => {
    const fileSql = readFileSync(resolve('src/server/db/schema.sql'), 'utf8').trim();
    expect(SCHEMA_SQL.trim()).toBe(fileSql);
  });
});
