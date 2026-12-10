import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import { existsSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ApiErrorResponse, MotionRecord } from '../shared/index.js';
import { loadServerConfig, type ServerConfig } from './config.js';
import { FishRepository } from './db/repository.js';
import { registerHttpRoutes } from './net/httpRoutes.js';
import { WsHub } from './net/wsHub.js';
import { TankWorld } from './sim/world.js';

const SIM_TICK_MS = 100; // 10Hz authoritative tick
const LEADERBOARD_MIN_INTERVAL_MS = 2000;
const HTTP_BODY_LIMIT_BYTES = 8192;

interface RateLimitThrownError extends Error {
  statusCode: number;
  apiError: ApiErrorResponse;
}

export interface CreateServerAppOptions {
  readonly config?: ServerConfig;
  readonly repo?: FishRepository;
  readonly world?: TankWorld;
  readonly staticDir?: string | false;
  readonly wsOptions?: {
    readonly resumeMinIntervalMs?: number;
    readonly heartbeatIntervalMs?: number;
  };
}

function resolveStaticClientDir(
  optionDir: string | false | undefined,
  configDir: string | undefined,
): string | null {
  if (optionDir === false) return null;
  if (typeof optionDir === 'string') {
    const abs = resolve(optionDir);
    return existsSync(abs) ? abs : null;
  }
  if (configDir !== undefined) {
    const abs = resolve(configDir);
    return existsSync(abs) ? abs : null;
  }
  const currentDir = dirname(fileURLToPath(import.meta.url));
  const parentDir = dirname(currentDir);
  if (basename(parentDir) === 'dist') {
    const siblingDist = resolve(parentDir, 'client');
    if (existsSync(siblingDist)) return siblingDist;
  }
  const cwdDist = resolve(process.cwd(), 'dist/client');
  return existsSync(cwdDist) ? cwdDist : null;
}

export interface RunningServer {
  readonly app: FastifyInstance;
  readonly repo: FishRepository;
  readonly world: TankWorld;
  readonly wsHub: WsHub;
  start(): Promise<{ readonly httpUrl: string; readonly wsUrl: string; readonly port: number }>;
  stop(): Promise<void>;
}

export async function createServerApp(options: CreateServerAppOptions = {}): Promise<RunningServer> {
  const config = options.config ?? loadServerConfig();
  const ownsRepo = options.repo === undefined;
  const repo = options.repo ?? new FishRepository(config.dbPath);
  const world =
    options.world ??
    new TankWorld({
      repo,
      serverId: config.serverId,
      maxFish: config.maxFish,
      devForceHunt: config.devMode && config.devForceHunt,
    });

  const app = Fastify({
    logger: false,
    bodyLimit: HTTP_BODY_LIMIT_BYTES,
    trustProxy: config.trustCfHeader
      ? ['127.0.0.1', '::1', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']
      : false,
  });

  app.setErrorHandler((err: FastifyError & { apiError?: ApiErrorResponse }, _req, reply) => {
    if (err.apiError) {
      const status = typeof err.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 429;
      return reply.status(status).send(err.apiError);
    }
    if (err.statusCode === 413) {
      const body: ApiErrorResponse = {
        code: 'INVALID_INPUT',
        message: 'Dữ liệu gửi lên vượt quá giới hạn cho phép.',
      };
      return reply.status(413).send(body);
    }
    if (err.statusCode === 400) {
      const body: ApiErrorResponse = {
        code: 'INVALID_INPUT',
        message: 'Định dạng JSON không hợp lệ.',
      };
      return reply.status(400).send(body);
    }
    const status = typeof err.statusCode === 'number' && err.statusCode >= 400 ? err.statusCode : 500;
    if (status >= 500) {
      console.error('[asciifishtank] unhandled HTTP error:', err);
    }
    return reply.status(status).send({
      code: status === 429 ? 'RATE_LIMITED' : 'INVALID_INPUT',
      message: status >= 500 ? 'Lỗi máy chủ nội bộ.' : err.message || 'Yêu cầu không hợp lệ.',
    });
  });

  if (config.allowedOrigin) {
    await app.register(cors, {
      origin: config.allowedOrigin,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Player-Token'],
    });
  } else if (config.devMode) {
    await app.register(cors, {
      origin: true,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-Player-Token'],
    });
  }

  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_req, context) => {
      const apiError: ApiErrorResponse = {
        code: 'RATE_LIMITED',
        message: 'Bạn thao tác quá nhanh, vui lòng thử lại sau.',
        retryAfterMs: context.ttl,
      };
      const thrown = new Error(apiError.message) as RateLimitThrownError;
      thrown.statusCode = context.statusCode;
      thrown.apiError = apiError;
      return thrown;
    },
  });

  const wsHub = new WsHub({
    httpServer: app.server,
    world,
    trustCfHeader: config.trustCfHeader,
    allowedOrigin: config.allowedOrigin,
    ...(options.wsOptions?.resumeMinIntervalMs !== undefined
      ? { resumeMinIntervalMs: options.wsOptions.resumeMinIntervalMs }
      : {}),
    ...(options.wsOptions?.heartbeatIntervalMs !== undefined
      ? { heartbeatIntervalMs: options.wsOptions.heartbeatIntervalMs }
      : {}),
  });

  registerHttpRoutes(app, { config, world, wsHub });

  const staticRoot = resolveStaticClientDir(options.staticDir, config.clientDistDir);
  if (staticRoot) {
    await app.register(fastifyStatic, {
      root: staticRoot,
      prefix: '/',
      wildcard: false,
      index: ['index.html'],
      cacheControl: false,
      setHeaders: (reply, filePath) => {
        const rel = relative(staticRoot, filePath).replace(/\\/g, '/');
        reply.header('X-Content-Type-Options', 'nosniff');
        reply.header('Referrer-Policy', 'strict-origin-when-cross-origin');
        if (rel.startsWith('assets/')) {
          reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (rel.endsWith('.html')) {
          reply.header('Cache-Control', 'no-cache');
        } else {
          reply.header('Cache-Control', 'public, max-age=3600');
        }
      },
    });
  }

  app.setNotFoundHandler((req, reply) => {
    const isApi =
      req.url === '/api' || req.url.startsWith('/api/') || req.url.startsWith('/api?');
    const body: ApiErrorResponse = {
      code: 'NOT_FOUND',
      message: isApi
        ? 'Không tìm thấy endpoint API yêu cầu.'
        : 'Không tìm thấy tài nguyên yêu cầu.',
    };
    return reply.status(404).send(body);
  });

  let tickTimer: ReturnType<typeof setInterval> | null = null;
  let tickCount = 0;
  let lastLeaderboardPushAt = 0;
  const pendingNormalMotion = new Map<number, MotionRecord>();
  let stopped = false;

  const runTick = () => {
    try {
      const now = Date.now();
      tickCount += 1;
      const out = world.step(SIM_TICK_MS / 1000, now);

      // Remove dead fish from buffered normal motion BEFORE broadcasting anything
      for (const deadId of out.deadFishIds) {
        pendingNormalMotion.delete(deadId);
      }

      for (const ev of out.events) {
        wsHub.broadcastJson(ev);
      }

      if (out.leaderboardDirty && now - lastLeaderboardPushAt >= LEADERBOARD_MIN_INTERVAL_MS) {
        const changedBoard = world.consumeLeaderboardIfChanged();
        if (changedBoard) {
          lastLeaderboardPushAt = now;
          wsHub.broadcastJson({
            t: 'leaderboard',
            leaderboard: changedBoard.leaderboard,
            topLiked: changedBoard.topLiked,
          });
        }
      }

      if (out.isHunting) {
        // 10Hz during Hunting Hour: merge any buffered normal motion + current tick and flush immediately
        if (out.motionBatch) {
          if (pendingNormalMotion.size > 0) {
            for (const rec of out.motionBatch.records) {
              pendingNormalMotion.set(rec.fishId, rec);
            }
            wsHub.broadcastMotionBatch({
              serverUptimeMs: out.serverUptimeMs,
              records: Array.from(pendingNormalMotion.values()),
            });
            pendingNormalMotion.clear();
          } else {
            wsHub.broadcastMotionBatch(out.motionBatch);
          }
        } else if (pendingNormalMotion.size > 0) {
          wsHub.broadcastMotionBatch({
            serverUptimeMs: out.serverUptimeMs,
            records: Array.from(pendingNormalMotion.values()),
          });
          pendingNormalMotion.clear();
        }
      } else {
        // 5Hz during normal swimming: coalesce across 2 ticks (200ms) using unified world uptime clock
        if (out.motionBatch) {
          for (const rec of out.motionBatch.records) {
            pendingNormalMotion.set(rec.fishId, rec);
          }
        }
        if (tickCount % 2 === 0 && pendingNormalMotion.size > 0) {
          wsHub.broadcastMotionBatch({
            serverUptimeMs: out.serverUptimeMs,
            records: Array.from(pendingNormalMotion.values()),
          });
          pendingNormalMotion.clear();
        }
      }

      // Flush coalesced combat/starvation mutations & periodic SQLite maintenance every 1s AFTER broadcasting WS frames
      if (tickCount % 10 === 0) {
        world.flushPendingMutations();
        world.runMaintenance(now);
      }
    } catch (err) {
      console.error('[asciifishtank] tick error (will retry next tick):', err);
    }
  };

  return {
    app,
    repo,
    world,
    wsHub,
    async start() {
      await app.listen({ port: config.port, host: config.host });
      const addr = app.server.address();
      const boundPort = typeof addr === 'object' && addr ? addr.port : config.port;
      const displayHost = config.host === '0.0.0.0' ? '127.0.0.1' : config.host;

      tickTimer = setInterval(runTick, SIM_TICK_MS);
      tickTimer.unref();

      return {
        httpUrl: `http://${displayHost}:${boundPort}`,
        wsUrl: `ws://${displayHost}:${boundPort}/ws`,
        port: boundPort,
      };
    },
    async stop() {
      if (stopped) return;
      stopped = true;
      if (tickTimer) {
        clearInterval(tickTimer);
        tickTimer = null;
      }
      await wsHub.close();
      await app.close();
      world.flushSnapshot(Date.now());
      if (ownsRepo) {
        repo.close();
      }
    },
  };
}

const isMainModule =
  process.argv[1] !== undefined &&
  resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);

if (isMainModule) {
  const config = loadServerConfig();
  const running = await createServerApp({ config });
  const info = await running.start();
  console.log(
    `[asciifishtank] ${config.serverId} listening on ${info.httpUrl} (WS ${info.wsUrl}) devMode=${String(config.devMode)}`,
  );

  const shutdown = async (signal: string) => {
    console.log(`[asciifishtank] received ${signal}, flushing snapshot and shutting down...`);
    try {
      await running.stop();
      process.exit(0);
    } catch (err) {
      console.error('[asciifishtank] error during shutdown:', err);
      process.exit(1);
    }
  };

  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
}
