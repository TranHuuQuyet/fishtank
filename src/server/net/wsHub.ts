import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  ALLOWED_EMOTES,
  STEER_MIN_INTERVAL_MS,
  encodeMotionBatch,
  type MotionBatch,
  type WsServerMessage,
} from '../../shared/index.js';
import { hashSecret } from '../db/repository.js';
import type { TankWorld } from '../sim/world.js';
import { resolveClientIp } from './clientIp.js';

const MAX_WS_PAYLOAD_BYTES = 4096;
const MAX_GLOBAL_CONNECTIONS = 2000;
const MAX_CONNECTIONS_PER_IP = 20;
const MAX_BUFFERED_BYTES = 65_536;
const DEFAULT_RESUME_MIN_INTERVAL_MS = 3000;
const DEFAULT_HEARTBEAT_INTERVAL_MS = 30_000;
const MAX_MISSED_PONGS = 2;
const MAX_MSGS_PER_SECOND = 10;
const CLOSE_FORCE_TIMEOUT_MS = 2000;

const wsClientMessageSchema = z.discriminatedUnion('t', [
  z.object({ t: z.literal('pause') }),
  z.object({ t: z.literal('resume') }),
  z.object({ t: z.literal('ping'), clientSentAt: z.number().finite() }),
  z.object({ t: z.literal('auth'), token: z.string().min(1).max(256) }),
  z.object({ t: z.literal('steer'), x: z.number().finite(), y: z.number().finite() }),
  z.object({ t: z.literal('dash') }),
  z.object({ t: z.literal('emote'), emote: z.enum(ALLOWED_EMOTES) }),
]);

interface ClientState {
  readonly ws: WebSocket;
  readonly ip: string;
  tokenHash: string | null;
  paused: boolean;
  lastResumeAt: number;
  lastSteerAt: number;
  missedPongs: number;
  msgWindowStart: number;
  msgCountInWindow: number;
}

export interface WsHubOptions {
  readonly httpServer: HttpServer;
  readonly world: TankWorld;
  readonly trustCfHeader: boolean;
  readonly allowedOrigin?: string | undefined;
  readonly resumeMinIntervalMs?: number;
  readonly heartbeatIntervalMs?: number;
}

function rejectUpgrade(socket: Duplex, statusLine: string): void {
  try {
    socket.write(`HTTP/1.1 ${statusLine}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    // Ignore write failure on already-closed socket
  }
  socket.destroy();
}

function safeSend(
  ws: WebSocket,
  payload: string | Uint8Array,
  isBinary: boolean,
): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return;
  try {
    const onSendDone = (err?: Error) => {
      if (err) {
        try {
          ws.terminate();
        } catch {
          // Ignore already-terminated socket
        }
      }
    };
    if (isBinary) {
      ws.send(payload, { binary: true }, onSendDone);
    } else {
      ws.send(payload, onSendDone);
    }
  } catch {
    try {
      ws.terminate();
    } catch {
      // Ignore already-terminated socket
    }
  }
}

export class WsHub {
  private readonly httpServer: HttpServer;
  private readonly wss: WebSocketServer;
  private readonly world: TankWorld;
  private readonly trustCfHeader: boolean;
  private readonly allowedOrigin: string | undefined;
  private readonly resumeMinIntervalMs: number;
  private readonly clients = new Set<ClientState>();
  private readonly connectionsByIp = new Map<string, number>();
  private readonly heartbeatTimer: ReturnType<typeof setInterval>;
  private readonly onUpgradeBound: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

  constructor(options: WsHubOptions) {
    this.httpServer = options.httpServer;
    this.world = options.world;
    this.trustCfHeader = options.trustCfHeader;
    this.allowedOrigin = options.allowedOrigin;
    this.resumeMinIntervalMs = options.resumeMinIntervalMs ?? DEFAULT_RESUME_MIN_INTERVAL_MS;
    const heartbeatIntervalMs = options.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS;

    // Use noServer so Origin & global/per-IP caps reject BEFORE HTTP 101 upgrade
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_WS_PAYLOAD_BYTES,
      perMessageDeflate: false,
    });

    this.onUpgradeBound = (req, socket, head) => this.handleUpgrade(req, socket, head);
    this.httpServer.on('upgrade', this.onUpgradeBound);

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeat();
    }, heartbeatIntervalMs);
    this.heartbeatTimer.unref();
  }

  get onlineViewers(): number {
    return this.clients.size;
  }

  broadcastJson(message: WsServerMessage): void {
    if (this.clients.size === 0) return;
    const raw = JSON.stringify(message);
    for (const client of this.clients) {
      if (client.paused) continue;
      safeSend(client.ws, raw, false);
    }
  }

  broadcastMotionBatch(batch: MotionBatch): void {
    if (this.clients.size === 0 || batch.records.length === 0) return;
    const encoded = encodeMotionBatch(batch);
    for (const client of this.clients) {
      if (client.paused) continue;
      safeSend(client.ws, encoded, true);
    }
  }

  close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    this.httpServer.off('upgrade', this.onUpgradeBound);

    for (const client of this.clients) {
      try {
        client.ws.close(1001, 'Server shutting down');
      } catch {
        client.ws.terminate();
      }
    }

    return new Promise((resolve) => {
      const forceTimer = setTimeout(() => {
        for (const client of this.clients) {
          try {
            client.ws.terminate();
          } catch {
            // Ignore
          }
        }
        this.clients.clear();
        this.connectionsByIp.clear();
        resolve();
      }, CLOSE_FORCE_TIMEOUT_MS);
      forceTimer.unref();

      this.wss.close(() => {
        clearTimeout(forceTimer);
        this.clients.clear();
        this.connectionsByIp.clear();
        resolve();
      });
    });
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const pathname = (req.url ?? '').split('?')[0];
    if (pathname !== '/ws') {
      rejectUpgrade(socket, '404 Not Found');
      return;
    }

    if (this.allowedOrigin) {
      const origin = req.headers.origin;
      if (!origin || origin !== this.allowedOrigin) {
        rejectUpgrade(socket, '403 Forbidden');
        return;
      }
    }

    if (this.clients.size >= MAX_GLOBAL_CONNECTIONS) {
      rejectUpgrade(socket, '503 Service Unavailable');
      return;
    }

    const ip = resolveClientIp(
      req.socket.remoteAddress,
      req.headers['cf-connecting-ip'],
      this.trustCfHeader,
    );
    const ipCount = this.connectionsByIp.get(ip) ?? 0;
    if (ipCount >= MAX_CONNECTIONS_PER_IP) {
      rejectUpgrade(socket, '429 Too Many Requests');
      return;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.handleConnection(ws, ip);
    });
  }

  private handleConnection(ws: WebSocket, ip: string): void {
    const now = Date.now();
    const state: ClientState = {
      ws,
      ip,
      tokenHash: null,
      paused: false,
      lastResumeAt: now, // prevents immediate double-snapshot right after initial connect snapshot
      lastSteerAt: 0,
      missedPongs: 0,
      msgWindowStart: now,
      msgCountInWindow: 0,
    };

    this.clients.add(state);
    this.connectionsByIp.set(ip, (this.connectionsByIp.get(ip) ?? 0) + 1);

    ws.on('pong', () => {
      state.missedPongs = 0;
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const msgNow = Date.now();
      if (msgNow - state.msgWindowStart >= 1000) {
        state.msgWindowStart = msgNow;
        state.msgCountInWindow = 0;
      }
      state.msgCountInWindow += 1;
      if (state.msgCountInWindow > MAX_MSGS_PER_SECOND) {
        return;
      }
      this.handleMessage(state, data.toString('utf8'), msgNow);
    });

    const cleanup = () => {
      if (!this.clients.delete(state)) return;
      const cur = this.connectionsByIp.get(ip) ?? 1;
      if (cur <= 1) {
        this.connectionsByIp.delete(ip);
      } else {
        this.connectionsByIp.set(ip, cur - 1);
      }
    };

    ws.on('close', cleanup);
    ws.on('error', () => {
      cleanup();
      try {
        ws.terminate();
      } catch {
        // Ignore
      }
    });

    // Send initial authoritative snapshot immediately on connect
    const snapshot = this.world.getSnapshotMessage(now);
    safeSend(ws, JSON.stringify(snapshot), false);
  }

  private handleMessage(state: ClientState, rawText: string, now: number): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      return;
    }

    const parsed = wsClientMessageSchema.safeParse(parsedJson);
    if (!parsed.success) return;

    const msg = parsed.data;

    if (msg.t === 'pause') {
      state.paused = true;
      return;
    }

    if (msg.t === 'resume') {
      state.paused = false;
      if (now - state.lastResumeAt < this.resumeMinIntervalMs) {
        return;
      }
      state.lastResumeAt = now;
      safeSend(state.ws, JSON.stringify(this.world.getSnapshotMessage(now)), false);
      return;
    }

    if (msg.t === 'ping') {
      const pong: WsServerMessage = {
        t: 'pong',
        clientSentAt: msg.clientSentAt,
        serverNow: now,
      };
      safeSend(state.ws, JSON.stringify(pong), false);
      return;
    }

    if (msg.t === 'auth') {
      const trimmed = msg.token.trim();
      state.tokenHash = trimmed.length > 0 ? hashSecret(trimmed) : null;
      return;
    }

    if (msg.t === 'steer') {
      if (!state.tokenHash) return;
      if (now - state.lastSteerAt < STEER_MIN_INTERVAL_MS) return;
      state.lastSteerAt = now;
      this.world.steerFish(state.tokenHash, msg.x, msg.y, now);
      return;
    }

    if (msg.t === 'dash') {
      if (!state.tokenHash) return;
      const res = this.world.dashFish(state.tokenHash, now);
      if (res.ok) {
        this.broadcastJson({
          t: 'dash',
          fishId: res.fishId,
          cooldownEndsAt: res.cooldownEndsAt,
        });
      }
      return;
    }

    if (msg.t === 'emote') {
      if (!state.tokenHash) return;
      const res = this.world.emoteFish(state.tokenHash, msg.emote, now);
      if (res.ok) {
        this.broadcastJson({
          t: 'emote',
          fishId: res.fishId,
          emote: res.emote,
        });
      }
    }
  }

  private runHeartbeat(): void {
    for (const client of this.clients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.missedPongs >= MAX_MISSED_PONGS) {
        try {
          client.ws.terminate();
        } catch {
          // Ignore
        }
        continue;
      }
      client.missedPongs += 1;
      try {
        client.ws.ping();
      } catch {
        try {
          client.ws.terminate();
        } catch {
          // Ignore
        }
      }
    }
  }
}
