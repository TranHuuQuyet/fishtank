import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { ApiErrorCode, ApiErrorResponse, HealthResponse } from '../../shared/index.js';
import type { ServerConfig } from '../config.js';
import { hashSecret } from '../db/repository.js';
import type { TankWorld } from '../sim/world.js';
import { resolveClientIp } from './clientIp.js';
import type { WsHub } from './wsHub.js';

const createFishBodySchema = z.object({
  name: z.string(),
  grid: z.string(),
});

const recoverBodySchema = z.object({
  recoveryCode: z.string().min(1).max(64),
});

const fishIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

const devSeedBodySchema = z.object({
  count: z.number().int().min(1).max(1000),
});

const devHuntBodySchema = z.object({
  active: z.boolean(),
  durationSec: z.number().int().min(1).max(3600).optional(),
});

const devRainBodySchema = z.object({
  active: z.boolean(),
  durationSec: z.number().int().min(1).max(600).optional(),
});

export interface HttpRouteDeps {
  readonly config: ServerConfig;
  readonly world: TankWorld;
  readonly wsHub: WsHub;
}

export function extractClientIp(req: FastifyRequest, trustCfHeader: boolean): string {
  return resolveClientIp(
    req.socket.remoteAddress,
    req.headers['cf-connecting-ip'],
    trustCfHeader,
  );
}

function extractPlayerToken(req: FastifyRequest): string | undefined {
  const raw = req.headers['x-player-token'];
  if (typeof raw === 'string' && raw.trim().length > 0 && raw.length <= 256) {
    return raw.trim();
  }
  return undefined;
}

function httpStatusForError(code: ApiErrorCode): number {
  switch (code) {
    case 'INVALID_INPUT':
      return 400;
    case 'UNAUTHORIZED':
      return 401;
    case 'NOT_FOUND':
      return 404;
    case 'TANK_FULL':
    case 'ALREADY_HAS_FISH':
      return 409;
    case 'FEED_COOLDOWN':
    case 'RATE_LIMITED':
      return 429;
  }
}

export function registerHttpRoutes(app: FastifyInstance, deps: HttpRouteDeps): void {
  const { config, world, wsHub } = deps;
  const ipKeyGenerator = (req: FastifyRequest) => extractClientIp(req, config.trustCfHeader);

  app.get('/api/health', async () => {
    const now = Date.now();
    const hunt = world.getHuntState(now);
    const body: HealthResponse = {
      ok: true,
      serverId: world.serverId,
      fishCount: world.fishCount,
      maxFish: world.maxFish,
      onlineViewers: wsHub.onlineViewers,
      isHunting: hunt.isHunting,
      serverNow: now,
    };
    return body;
  });

  app.get(
    '/api/me',
    {
      config: {
        rateLimit: {
          max: 60,
          timeWindow: '1 minute',
          keyGenerator: ipKeyGenerator,
        },
      },
    },
    async (req) => {
      const token = extractPlayerToken(req);
      return world.getMe(token, Date.now());
    },
  );

  app.post(
    '/api/fish',
    {
      config: {
        rateLimit: {
          max: 15,
          timeWindow: '1 hour',
          keyGenerator: ipKeyGenerator,
        },
      },
    },
    async (req, reply) => {
      const parsed = createFishBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const err: ApiErrorResponse = {
          code: 'INVALID_INPUT',
          message: 'Dữ liệu tạo cá không hợp lệ.',
        };
        return reply.status(400).send(err);
      }

      const existingToken = extractPlayerToken(req);
      const createInput =
        existingToken !== undefined
          ? { name: parsed.data.name, grid: parsed.data.grid, existingToken }
          : { name: parsed.data.name, grid: parsed.data.grid };
      const result = world.createFish(createInput, Date.now());

      if (!result.ok) {
        const err: ApiErrorResponse = { code: result.code, message: result.message };
        return reply.status(httpStatusForError(result.code)).send(err);
      }

      wsHub.broadcastJson(result.value.spawnEvent);

      return reply.status(201).send({
        fish: result.value.fish,
        playerToken: result.value.playerToken,
        recoveryCode: result.value.recoveryCode,
      });
    },
  );

  app.post(
    '/api/fish/feed',
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '1 minute',
          keyGenerator: ipKeyGenerator,
        },
      },
    },
    async (req, reply) => {
      const token = extractPlayerToken(req);
      if (!token) {
        const err: ApiErrorResponse = { code: 'UNAUTHORIZED', message: 'Thiếu mã định danh cá.' };
        return reply.status(401).send(err);
      }

      const result = world.feedFish(token, Date.now());
      if (!result.ok) {
        const err: ApiErrorResponse =
          result.retryAfterMs !== undefined
            ? { code: result.code, message: result.message, retryAfterMs: result.retryAfterMs }
            : { code: result.code, message: result.message };
        return reply.status(httpStatusForError(result.code)).send(err);
      }

      wsHub.broadcastJson(result.value.feedEvent);

      return reply.status(200).send({
        fish: result.value.fish,
        pointsAdded: result.value.pointsAdded,
        cooldownEndsAt: result.value.cooldownEndsAt,
      });
    },
  );

  app.post(
    '/api/recover',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
          keyGenerator: ipKeyGenerator,
        },
      },
    },
    async (req, reply) => {
      const parsed = recoverBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const err: ApiErrorResponse = {
          code: 'INVALID_INPUT',
          message: 'Mã khôi phục không hợp lệ.',
        };
        return reply.status(400).send(err);
      }

      const result = world.recover(parsed.data.recoveryCode);
      if (!result.ok) {
        const err: ApiErrorResponse = { code: result.code, message: result.message };
        return reply.status(httpStatusForError(result.code)).send(err);
      }

      return reply.status(200).send(result.value);
    },
  );

  app.post(
    '/api/recover/rotate',
    {
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '15 minutes',
          keyGenerator: ipKeyGenerator,
        },
      },
    },
    async (req, reply) => {
      const token = extractPlayerToken(req);
      if (!token) {
        const err: ApiErrorResponse = { code: 'UNAUTHORIZED', message: 'Thiếu mã định danh cá.' };
        return reply.status(401).send(err);
      }

      const result = world.rotateRecoveryCode(token);
      if (!result.ok) {
        const err: ApiErrorResponse = { code: result.code, message: result.message };
        return reply.status(httpStatusForError(result.code)).send(err);
      }

      return reply.status(200).send(result.value);
    },
  );

  app.post(
    '/api/death-log/ack',
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 minute',
          keyGenerator: ipKeyGenerator,
        },
      },
    },
    async (req, reply) => {
      const token = extractPlayerToken(req);
      if (!token) {
        const err: ApiErrorResponse = { code: 'UNAUTHORIZED', message: 'Thiếu mã định danh cá.' };
        return reply.status(401).send(err);
      }

      const acknowledged = world.ackDeathLog(token);
      return reply.status(200).send({ ok: true, acknowledged });
    },
  );

  app.post(
    '/api/fish/:id/like',
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: '1 hour',
          keyGenerator: ipKeyGenerator,
        },
      },
    },
    async (req, reply) => {
      const parsed = fishIdParamSchema.safeParse(req.params);
      if (!parsed.success) {
        const err: ApiErrorResponse = { code: 'INVALID_INPUT', message: 'ID cá không hợp lệ.' };
        return reply.status(400).send(err);
      }

      const token = extractPlayerToken(req);
      const tokenHash = token ? hashSecret(token) : undefined;
      const clientIp = extractClientIp(req, config.trustCfHeader);
      const result = world.likeFish(parsed.data.id, clientIp, tokenHash, Date.now());
      if (!result.ok) {
        const err: ApiErrorResponse = { code: result.code, message: result.message };
        return reply.status(httpStatusForError(result.code)).send(err);
      }

      wsHub.broadcastJson({
        t: 'like',
        fishId: result.value.fishId,
        likes: result.value.likes,
      });
      return reply.status(200).send(result.value);
    },
  );

  if (config.devMode) {
    app.post('/api/dev/seed', async (req, reply) => {
      const parsed = devSeedBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const err: ApiErrorResponse = { code: 'INVALID_INPUT', message: 'count phải từ 1..1000.' };
        return reply.status(400).send(err);
      }
      const now = Date.now();
      const added = world.seedBotFish(parsed.data.count, now);
      wsHub.broadcastJson(world.getSnapshotMessage(now));
      return reply.status(200).send({ added, fishCount: world.fishCount });
    });

    app.post('/api/dev/hunt', async (req, reply) => {
      const parsed = devHuntBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const err: ApiErrorResponse = {
          code: 'INVALID_INPUT',
          message: 'Payload hunt không hợp lệ.',
        };
        return reply.status(400).send(err);
      }
      const now = Date.now();
      const { hunt, changed } = world.setDevHunt(parsed.data.active, parsed.data.durationSec, now);
      if (changed) {
        wsHub.broadcastJson({ t: 'hunt_state', hunt, serverNow: now });
      }
      return reply.status(200).send({ hunt });
    });

    app.post('/api/dev/rain', async (req, reply) => {
      const parsed = devRainBodySchema.safeParse(req.body);
      if (!parsed.success) {
        const err: ApiErrorResponse = {
          code: 'INVALID_INPUT',
          message: 'Payload rain không hợp lệ.',
        };
        return reply.status(400).send(err);
      }
      const now = Date.now();
      const { rain, changed } = world.setDevRain(parsed.data.active, parsed.data.durationSec, now);
      if (changed) {
        wsHub.broadcastJson({ t: 'rain_state', rain, serverNow: now });
      }
      return reply.status(200).send({ rain });
    });
  }
}
