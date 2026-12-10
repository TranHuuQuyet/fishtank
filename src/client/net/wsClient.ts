import {
  MOTION_BATCH_HEADER_BYTES,
  decodeMotionBatch,
  type MotionBatch,
  type WsClientMessage,
  type WsServerMessage,
} from '../../shared/index.js';

const BASE_RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 30_000;
const PING_INTERVAL_MS = 15_000;
const SOCKET_OPEN = 1;

export type WsConnectionState = 'connecting' | 'open' | 'reconnecting' | 'closed';

export interface SocketLike {
  readonly readyState: number;
  binaryType: string;
  onopen: (() => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
  onmessage: ((ev: { readonly data: unknown }) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface VisibilityTargetLike {
  readonly visibilityState: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

export interface WsClientOptions {
  readonly url?: string;
  readonly createSocket?: (url: string) => SocketLike;
  readonly visibilityTarget?: VisibilityTargetLike | null;
  readonly rng?: () => number;
  readonly onMessage?: (msg: WsServerMessage) => void;
  readonly onMotionBatch?: (batch: MotionBatch) => void;
  readonly onStatusChange?: (status: WsConnectionState) => void;
  readonly onClockOffset?: (offsetMs: number) => void;
}

export function computeReconnectDelayMs(attempt: number, rng: () => number = Math.random): number {
  const safeAttempt = Math.max(0, Math.min(20, Math.floor(attempt)));
  const expDelay = Math.min(MAX_RECONNECT_MS, BASE_RECONNECT_MS * 2 ** safeAttempt);
  const rawJitter = rng();
  const clamped = Number.isFinite(rawJitter) ? Math.max(0, Math.min(1, rawJitter)) : 0.5;
  // ±30% random jitter -> multiplier in [0.7, 1.3]
  const factor = 0.7 + clamped * 0.6;
  return Math.round(expDelay * factor);
}

export function computeClockOffsetMs(
  clientSentAt: number,
  serverNow: number,
  clientRecvAt: number,
): number {
  const rtt = Math.max(0, clientRecvAt - clientSentAt);
  const estimatedClientMid = clientSentAt + rtt * 0.5;
  return Math.round(serverNow - estimatedClientMid);
}

function defaultWsUrl(): string {
  const loc = (globalThis as { location?: { protocol: string; host: string } }).location;
  if (!loc) return 'ws://127.0.0.1:3000/ws';
  const proto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${loc.host}/ws`;
}

function defaultCreateSocket(url: string): SocketLike {
  const WsCtor = (globalThis as unknown as { WebSocket: new (u: string) => SocketLike }).WebSocket;
  return new WsCtor(url);
}

function defaultVisibilityTarget(): VisibilityTargetLike | null {
  const doc = (globalThis as { document?: VisibilityTargetLike }).document;
  return doc ?? null;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export class WsClient {
  private readonly url: string;
  private readonly createSocket: (url: string) => SocketLike;
  private readonly visibilityTarget: VisibilityTargetLike | null;
  private readonly rng: () => number;
  private readonly onMessage: ((msg: WsServerMessage) => void) | undefined;
  private readonly onMotionBatch: ((batch: MotionBatch) => void) | undefined;
  private readonly onStatusChange: ((status: WsConnectionState) => void) | undefined;
  private readonly onClockOffset: ((offsetMs: number) => void) | undefined;

  private socket: SocketLike | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectAttempt = 0;
  private disposed = false;
  private status: WsConnectionState = 'closed';
  private clockOffsetMs = 0;
  private hasPongSync = false;
  private readonly onVisibilityChangeBound: () => void;

  constructor(options: WsClientOptions = {}) {
    this.url = options.url ?? defaultWsUrl();
    this.createSocket = options.createSocket ?? defaultCreateSocket;
    this.visibilityTarget =
      options.visibilityTarget !== undefined ? options.visibilityTarget : defaultVisibilityTarget();
    this.rng = options.rng ?? Math.random;
    this.onMessage = options.onMessage;
    this.onMotionBatch = options.onMotionBatch;
    this.onStatusChange = options.onStatusChange;
    this.onClockOffset = options.onClockOffset;

    this.onVisibilityChangeBound = () => this.handleVisibilityChange();
    this.visibilityTarget?.addEventListener('visibilitychange', this.onVisibilityChangeBound);
  }

  get currentClockOffsetMs(): number {
    return this.clockOffsetMs;
  }

  get currentStatus(): WsConnectionState {
    return this.status;
  }

  connect(): void {
    if (this.disposed) return;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.setStatus(this.reconnectAttempt === 0 ? 'connecting' : 'reconnecting');

    let ws: SocketLike;
    try {
      ws = this.createSocket(this.url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    ws.binaryType = 'arraybuffer';
    this.socket = ws;

    ws.onopen = () => {
      if (this.disposed || this.socket !== ws) return;
      this.reconnectAttempt = 0;
      this.setStatus('open');

      if (this.visibilityTarget?.visibilityState === 'hidden') {
        this.sendJson({ t: 'pause' });
      } else {
        this.sendPing();
      }
      this.startPingTimer();
    };

    ws.onmessage = (ev) => {
      if (this.disposed || this.socket !== ws) return;
      this.handleRawFrame(ev.data);
    };

    ws.onerror = () => {
      // Close handler manages reconnect cleanly
    };

    ws.onclose = () => {
      if (this.socket !== ws) return;
      this.socket = null;
      this.stopPingTimer();
      if (!this.disposed) {
        this.scheduleReconnect();
      }
    };
  }

  sendJson(msg: WsClientMessage): void {
    if (!this.socket || this.socket.readyState !== SOCKET_OPEN) return;
    try {
      this.socket.send(JSON.stringify(msg));
    } catch {
      // Socket error will trigger close & reconnect
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopPingTimer();
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.visibilityTarget?.removeEventListener('visibilitychange', this.onVisibilityChangeBound);
    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      try {
        ws.close();
      } catch {
        // Ignore already-closed socket
      }
    }
    this.setStatus('closed');
  }

  private setStatus(next: WsConnectionState): void {
    if (this.status === next) return;
    this.status = next;
    this.onStatusChange?.(next);
  }

  private sendPing(): void {
    this.sendJson({ t: 'ping', clientSentAt: Date.now() });
  }

  private startPingTimer(): void {
    this.stopPingTimer();
    this.pingTimer = setInterval(() => {
      if (this.visibilityTarget?.visibilityState === 'hidden') return;
      this.sendPing();
    }, PING_INTERVAL_MS);
  }

  private stopPingTimer(): void {
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private handleVisibilityChange(): void {
    if (!this.visibilityTarget) return;
    if (this.visibilityTarget.visibilityState === 'hidden') {
      this.sendJson({ t: 'pause' });
    } else {
      this.sendJson({ t: 'resume' });
      this.sendPing();
    }
  }

  private handleRawFrame(data: unknown): void {
    if (typeof data === 'string') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        return;
      }
      if (!isObjectRecord(parsed) || typeof parsed['t'] !== 'string') return;
      const msg = parsed as unknown as WsServerMessage;

      if (msg.t === 'pong') {
        this.hasPongSync = true;
        this.clockOffsetMs = computeClockOffsetMs(msg.clientSentAt, msg.serverNow, Date.now());
        this.onClockOffset?.(this.clockOffsetMs);
      } else if (msg.t === 'snapshot' && !this.hasPongSync) {
        this.clockOffsetMs = Math.round(msg.serverNow - Date.now());
        this.onClockOffset?.(this.clockOffsetMs);
      }

      this.onMessage?.(msg);
      return;
    }

    // Strict binary framing check before decodeMotionBatch
    let view: Uint8Array | null = null;
    if (data instanceof ArrayBuffer) {
      view = new Uint8Array(data);
    } else if (ArrayBuffer.isView(data)) {
      view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    }
    if (!view || view.byteLength < MOTION_BATCH_HEADER_BYTES) return;

    try {
      const batch = decodeMotionBatch(view);
      this.onMotionBatch?.(batch);
    } catch {
      // Ignore malformed/truncated binary frames defensively
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed) return;
    this.setStatus('reconnecting');
    const delayMs = computeReconnectDelayMs(this.reconnectAttempt, this.rng);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }
}
