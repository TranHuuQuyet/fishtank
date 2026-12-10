import { z } from 'zod';
import { MAX_FISH_PER_SERVER, SERVER_DEFAULT_ID } from '../shared/index.js';

export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly serverId: string;
  readonly dbPath: string;
  readonly maxFish: number;
  readonly trustCfHeader: boolean;
  readonly allowedOrigin: string | undefined;
  readonly devMode: boolean;
  readonly devForceHunt: boolean;
  readonly clientDistDir: string | undefined;
}

const emptyToUndefined = (val: unknown): unknown => {
  if (typeof val === 'string' && val.trim().length === 0) {
    return undefined;
  }
  return val;
};

const boolFromEnv = z
  .string()
  .optional()
  .transform((val) => {
    const cleaned = val?.trim().toLowerCase();
    return cleaned === 'true' || cleaned === '1';
  });

const envSchema = z.object({
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(0).max(65535).default(3000)),
  HOST: z.preprocess(emptyToUndefined, z.string().trim().min(1).default('0.0.0.0')),
  SERVER_ID: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).max(32).default(SERVER_DEFAULT_ID),
  ),
  DB_PATH: z.preprocess(
    emptyToUndefined,
    z.string().trim().min(1).default('./data/fishtank.sqlite'),
  ),
  MAX_FISH: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(1).max(10_000).default(MAX_FISH_PER_SERVER),
  ),
  TRUST_CF_HEADER: boolFromEnv,
  ALLOWED_ORIGIN: z
    .string()
    .optional()
    .transform((val) => (val && val.trim().length > 0 ? val.trim() : undefined)),
  DEV_MODE: boolFromEnv,
  DEV_FORCE_HUNT: boolFromEnv,
  CLIENT_DIST_DIR: z
    .string()
    .optional()
    .transform((val) => (val && val.trim().length > 0 ? val.trim() : undefined)),
});

export function loadServerConfig(
  env: Record<string, string | undefined> = process.env,
): ServerConfig {
  const parsed = envSchema.parse(env);
  return {
    port: parsed.PORT,
    host: parsed.HOST,
    serverId: parsed.SERVER_ID,
    dbPath: parsed.DB_PATH,
    maxFish: parsed.MAX_FISH,
    trustCfHeader: parsed.TRUST_CF_HEADER,
    allowedOrigin: parsed.ALLOWED_ORIGIN,
    devMode: parsed.DEV_MODE,
    devForceHunt: parsed.DEV_FORCE_HUNT,
    clientDistDir: parsed.CLIENT_DIST_DIR,
  };
}
