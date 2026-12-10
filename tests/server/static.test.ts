import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ApiErrorResponse, HealthResponse, WsServerMessage } from '../../src/shared/index.js';
import { loadServerConfig } from '../../src/server/config.js';
import { createServerApp, type RunningServer } from '../../src/server/index.js';

describe('Same-Origin Static Serving, Cache-Control & API/WS Isolation (Spec 011 AC-1)', () => {
  let tmpDir: string;
  let staticDir: string;
  let server: RunningServer | null = null;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'fishtank-static-'));
    // Deliberately nest inside an ancestor named `assets` to verify relative-path Cache-Control matching!
    staticDir = join(tmpDir, 'assets', 'client-dist');
    mkdirSync(join(staticDir, 'assets'), { recursive: true });
    writeFileSync(
      join(staticDir, 'index.html'),
      '<!doctype html><html><body><div id="app">ASCII FishTank</div></body></html>',
      'utf8',
    );
    writeFileSync(
      join(staticDir, 'assets', 'index-ABC123.js'),
      'console.log("asciifishtank");',
      'utf8',
    );
    writeFileSync(
      join(staticDir, 'assets', 'index-ABC123.css'),
      'body { margin: 0; }',
      'utf8',
    );
    // Secret file placed outside staticDir to prove path traversal cannot escape
    writeFileSync(join(tmpDir, 'assets', 'secret.txt'), 'TOP_SECRET', 'utf8');
  });

  afterEach(async () => {
    if (server) {
      await server.stop();
      server = null;
    }
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('serves / and /index.html (no-cache even under /assets/ parent), hashed /assets/* (1y immutable), /api/health, JSON 404 for /api*, blocks traversal, and allows /ws upgrade', async () => {
    const config = loadServerConfig({
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: join(tmpDir, 'app.sqlite'),
      DEV_MODE: 'false',
      CLIENT_DIST_DIR: staticDir,
    });
    expect(config.clientDistDir).toBe(staticDir);

    server = await createServerApp({ config });
    const info = await server.start();
    const inject = server.app.inject.bind(server.app);

    // 1. Root "/" and direct "/index.html" serve HTML with Cache-Control: no-cache (NOT immutable!)
    for (const url of ['/', '/index.html']) {
      const htmlRes = await inject({ method: 'GET', url });
      expect(htmlRes.statusCode).toBe(200);
      expect(htmlRes.headers['content-type']).toContain('text/html');
      expect(htmlRes.headers['cache-control']).toBe('no-cache');
      expect(htmlRes.headers['x-content-type-options']).toBe('nosniff');
      expect(htmlRes.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
      expect(htmlRes.body).toContain('ASCII FishTank');
    }

    // 2. Hashed Vite assets under /assets/* receive immutable 1-year Cache-Control
    const jsRes = await inject({ method: 'GET', url: '/assets/index-ABC123.js' });
    expect(jsRes.statusCode).toBe(200);
    expect(jsRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(jsRes.headers['x-content-type-options']).toBe('nosniff');

    const cssRes = await inject({ method: 'GET', url: '/assets/index-ABC123.css' });
    expect(cssRes.statusCode).toBe(200);
    expect(cssRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');

    // 3. Same-origin REST API routes continue working cleanly alongside static files
    const healthRes = await inject({ method: 'GET', url: '/api/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json<HealthResponse>().ok).toBe(true);

    // 4. Unknown /api and /api/* routes MUST return structured JSON 404 NOT_FOUND (never HTML fallback!)
    for (const url of ['/api', '/api/does-not-exist']) {
      const api404 = await inject({ method: 'GET', url });
      expect(api404.statusCode).toBe(404);
      expect(api404.headers['content-type']).toContain('application/json');
      expect(api404.json<ApiErrorResponse>().code).toBe('NOT_FOUND');
      expect(api404.json<ApiErrorResponse>().message).toContain('API');
    }

    const postApi404 = await inject({ method: 'POST', url: '/api/unknown-action' });
    expect(postApi404.statusCode).toBe(404);
    expect(postApi404.json<ApiErrorResponse>().code).toBe('NOT_FOUND');

    // 5. Raw and URL-encoded path traversal outside staticDir must be rejected
    for (const url of ['/../secret.txt', '/%2e%2e/secret.txt']) {
      const traversal = await inject({ method: 'GET', url });
      expect(traversal.statusCode).toBeGreaterThanOrEqual(400);
      expect(traversal.body).not.toContain('TOP_SECRET');
    }

    // 6. WebSocket /ws upgrade coexists cleanly on the same origin when @fastify/static is active
    const ws = new WebSocket(info.wsUrl);
    try {
      const firstFrame = await new Promise<WsServerMessage>((resolve, reject) => {
        ws.once('message', (data) => resolve(JSON.parse(data.toString()) as WsServerMessage));
        ws.once('error', reject);
      });
      expect(firstFrame.t).toBe('snapshot');
    } finally {
      ws.terminate();
    }
  });

  it('starts cleanly when static dir is missing, respects staticDir: false, and never serves raw src/client TS files in dev', async () => {
    // Missing CLIENT_DIST_DIR -> graceful startup, API still works
    const missingDir = join(tmpDir, 'non-existent-client-dist');
    const configMissing = loadServerConfig({
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: join(tmpDir, 'dev.sqlite'),
      DEV_MODE: 'true',
      CLIENT_DIST_DIR: missingDir,
    });
    server = await createServerApp({ config: configMissing });
    const healthRes = await server.app.inject({ method: 'GET', url: '/api/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json<HealthResponse>().ok).toBe(true);
    await server.stop();
    server = null;

    // staticDir: false disables static serving even when CLIENT_DIST_DIR points to a valid directory
    const configWithDir = loadServerConfig({
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: join(tmpDir, 'disabled.sqlite'),
      DEV_MODE: 'false',
      CLIENT_DIST_DIR: staticDir,
    });
    server = await createServerApp({ config: configWithDir, staticDir: false });
    const disabledRoot = await server.app.inject({ method: 'GET', url: '/' });
    expect(disabledRoot.statusCode).toBe(404);
    await server.stop();
    server = null;

    // Default auto-detect under Vitest/tsx (src/server/) MUST NEVER serve raw src/client/main.tsx
    const configAuto = loadServerConfig({
      PORT: '0',
      HOST: '127.0.0.1',
      DB_PATH: join(tmpDir, 'auto.sqlite'),
      DEV_MODE: 'true',
    });
    server = await createServerApp({ config: configAuto });
    const rawTsx = await server.app.inject({ method: 'GET', url: '/main.tsx' });
    expect(rawTsx.statusCode).toBe(404);
  });
});
