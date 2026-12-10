import type {
  ApiErrorCode,
  ApiErrorResponse,
  CreateFishRequest,
  CreateFishResponse,
  FeedFishResponse,
  HealthResponse,
  HuntScheduleState,
  LikeFishResponse,
  MeResponse,
  PlanktonRainState,
  RecoverResponse,
  RotateRecoveryResponse,
} from '../../shared/index.js';

export const TOKEN_STORAGE_KEY = 'asciifishtank:playerToken';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface VolatileBrowserInfo {
  readonly isIosSafari: boolean;
  readonly isInApp: boolean;
}

export function detectVolatileBrowser(userAgent?: string): VolatileBrowserInfo {
  const ua =
    userAgent ??
    (typeof globalThis !== 'undefined' && 'navigator' in globalThis
      ? String((globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent ?? '')
      : '');
  if (!ua) {
    return { isIosSafari: false, isInApp: false };
  }

  const isInApp = /(FBAN|FBAV|FBIOS|Messenger|Zalo|Line\/|Instagram|TikTok|WebView|wv\))/i.test(ua);
  const isIos = /(iPhone|iPad|iPod)/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/(CriOS|FxiOS|EdgiOS|OPiOS)/i.test(ua);

  return {
    isIosSafari: isIos && isSafari && !isInApp,
    isInApp,
  };
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly retryAfterMs: number | undefined;

  constructor(status: number, body: ApiErrorResponse) {
    super(body.message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = body.code;
    this.retryAfterMs = body.retryAfterMs;
  }
}

export interface ApiClientOptions {
  readonly baseUrl?: string;
  readonly storage?: StorageLike | null;
  readonly fetchImpl?: typeof fetch;
  readonly onSessionRevoked?: () => void;
}

function getBrowserLocalStorage(): StorageLike | null {
  try {
    const g = globalThis as { localStorage?: StorageLike };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

export class ApiClient {
  private readonly baseUrl: string;
  private readonly storage: StorageLike | null;
  private readonly fetchImpl: typeof fetch;
  private readonly onSessionRevoked: (() => void) | undefined;
  private memoryToken: string | null = null;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? '';
    this.storage = options.storage !== undefined ? options.storage : getBrowserLocalStorage();
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.onSessionRevoked = options.onSessionRevoked;
  }

  getToken(): string | null {
    if (this.storage) {
      try {
        const stored = this.storage.getItem(TOKEN_STORAGE_KEY);
        if (stored && stored.trim().length > 0) {
          this.memoryToken = stored;
          return stored;
        }
      } catch {
        // Fallback to in-memory token when Safari Private Mode blocks storage
      }
    }
    return this.memoryToken;
  }

  setToken(token: string | null): void {
    this.memoryToken = token;
    if (!this.storage) return;
    try {
      if (token === null) {
        this.storage.removeItem(TOKEN_STORAGE_KEY);
      } else {
        this.storage.setItem(TOKEN_STORAGE_KEY, token);
      }
    } catch {
      // Ignore storage quota/private-mode errors; memoryToken remains active for current tab
    }
  }

  async getHealth(): Promise<HealthResponse> {
    return this.request<HealthResponse>('GET', '/api/health');
  }

  async getMe(): Promise<MeResponse> {
    return this.request<MeResponse>('GET', '/api/me', undefined, { sendToken: true });
  }

  async createFish(payload: CreateFishRequest): Promise<CreateFishResponse> {
    const res = await this.request<CreateFishResponse>('POST', '/api/fish', payload, {
      sendToken: true,
    });
    this.setToken(res.playerToken);
    return res;
  }

  async feedFish(): Promise<FeedFishResponse> {
    return this.request<FeedFishResponse>('POST', '/api/fish/feed', undefined, {
      sendToken: true,
      revokeOn401: true,
    });
  }

  async recover(recoveryCode: string): Promise<RecoverResponse> {
    const res = await this.request<RecoverResponse>('POST', '/api/recover', { recoveryCode });
    if (res.playerToken) {
      this.setToken(res.playerToken);
    }
    return res;
  }

  async rotateRecoveryCode(): Promise<RotateRecoveryResponse> {
    return this.request<RotateRecoveryResponse>('POST', '/api/recover/rotate', undefined, {
      sendToken: true,
      revokeOn401: true,
    });
  }

  async ackDeathLog(): Promise<{ readonly ok: boolean; readonly acknowledged: boolean }> {
    return this.request<{ readonly ok: boolean; readonly acknowledged: boolean }>(
      'POST',
      '/api/death-log/ack',
      undefined,
      { sendToken: true },
    );
  }

  async likeFish(fishId: number): Promise<LikeFishResponse> {
    return this.request<LikeFishResponse>('POST', `/api/fish/${fishId}/like`, undefined, {
      sendToken: true,
    });
  }

  async devSeed(count: number): Promise<{ readonly added: number; readonly fishCount: number }> {
    return this.request<{ readonly added: number; readonly fishCount: number }>(
      'POST',
      '/api/dev/seed',
      { count },
    );
  }

  async devHunt(
    active: boolean,
    durationSec?: number,
  ): Promise<{ readonly hunt: HuntScheduleState }> {
    const payload = durationSec !== undefined ? { active, durationSec } : { active };
    return this.request<{ readonly hunt: HuntScheduleState }>('POST', '/api/dev/hunt', payload);
  }

  async devRain(
    active: boolean,
    durationSec?: number,
  ): Promise<{ readonly rain: PlanktonRainState }> {
    const payload = durationSec !== undefined ? { active, durationSec } : { active };
    return this.request<{ readonly rain: PlanktonRainState }>('POST', '/api/dev/rain', payload);
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    opts?: { readonly sendToken?: boolean; readonly revokeOn401?: boolean },
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (opts?.sendToken) {
      const token = this.getToken();
      if (token) {
        headers['X-Player-Token'] = token;
      }
    }

    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    if (!res.ok) {
      let parsed: ApiErrorResponse = {
        code: res.status === 401 ? 'UNAUTHORIZED' : res.status === 404 ? 'NOT_FOUND' : 'INVALID_INPUT',
        message: 'Không thể kết nối máy chủ. Vui lòng thử lại.',
      };
      try {
        const json = (await res.json()) as Partial<ApiErrorResponse>;
        if (typeof json.code === 'string' && typeof json.message === 'string') {
          parsed =
            typeof json.retryAfterMs === 'number'
              ? { code: json.code, message: json.message, retryAfterMs: json.retryAfterMs }
              : { code: json.code, message: json.message };
        }
      } catch {
        // Keep fallback error shape on non-JSON response
      }

      if (res.status === 401 && opts?.revokeOn401) {
        this.setToken(null);
        this.onSessionRevoked?.();
      }
      throw new ApiClientError(res.status, parsed);
    }

    return (await res.json()) as T;
  }
}
