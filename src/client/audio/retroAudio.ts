import type { StorageLike } from '../net/apiClient.js';

export type AudioMode = 'full' | 'sfx' | 'muted';
export type AmbientMood = 'normal' | 'hunt' | 'rain';

export const AUDIO_MODE_STORAGE_KEY = 'asciifishtank:audioMode';
export const AUDIO_MUTE_STORAGE_KEY = 'asciifishtank:muted';

const SFX_BOOST_MULTIPLIER = 2.45;
const MAX_SFX_GAIN = 0.24;

interface OscillatorLike {
  type: 'sine' | 'square' | 'sawtooth' | 'triangle';
  frequency: {
    setValueAtTime(value: number, startTime: number): void;
    exponentialRampToValueAtTime(value: number, endTime: number): void;
  };
  connect(dest: unknown): void;
  start(when?: number): void;
  stop(when?: number): void;
}

interface GainLike {
  gain: {
    setValueAtTime(value: number, startTime: number): void;
    exponentialRampToValueAtTime(value: number, endTime: number): void;
    cancelScheduledValues?(cancelTime: number): void;
  };
  connect(dest: unknown): void;
  disconnect?(): void;
}

interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

interface BufferSourceLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
  connect(dest: unknown): void;
  start(when?: number): void;
  stop(when?: number): void;
  disconnect?(): void;
}

interface BiquadFilterLike {
  type: 'lowpass' | 'highpass' | 'bandpass';
  frequency: {
    setValueAtTime(value: number, startTime: number): void;
  };
  Q: {
    setValueAtTime(value: number, startTime: number): void;
  };
  connect(dest: unknown): void;
  disconnect?(): void;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly state: string;
  readonly sampleRate?: number;
  readonly destination: unknown;
  resume(): Promise<void>;
  close?(): Promise<void> | void;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
  createBuffer?(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource?(): BufferSourceLike;
  createBiquadFilter?(): BiquadFilterLike;
}

function getBrowserStorage(): StorageLike | null {
  try {
    const g = globalThis as { localStorage?: StorageLike };
    return g.localStorage ?? null;
  } catch {
    return null;
  }
}

function createBrowserAudioContext(): AudioContextLike | null {
  try {
    const g = globalThis as unknown as {
      AudioContext?: new () => AudioContextLike;
      webkitAudioContext?: new () => AudioContextLike;
    };
    const Ctor = g.AudioContext ?? g.webkitAudioContext;
    return Ctor ? new Ctor() : null;
  } catch {
    return null;
  }
}

function isValidAudioMode(value: unknown): value is AudioMode {
  return value === 'full' || value === 'sfx' || value === 'muted';
}

// Gentle underwater musical scales (Hz)
const NORMAL_MELODY_NOTES = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25] as const;
const NORMAL_BASS_NOTES = [130.81, 146.83, 174.61, 196.0, 110.0] as const;
const RAIN_MELODY_NOTES = [659.25, 783.99, 880.0, 987.77, 1174.66, 1318.51] as const;
const HUNT_BASS_NOTES = [110.0, 98.0, 87.31, 82.41] as const;
const HUNT_ACCENT_NOTES = [220.0, 261.63, 329.63, 293.66] as const;

export interface RetroAudioOptions {
  readonly storage?: StorageLike | null;
  readonly createContext?: () => AudioContextLike | null;
}

/**
 * Lightweight zero-asset Web Audio engine:
 * - Boosted crisp 8-bit aquatic SFX (~2.45x gain with soft ceiling)
 * - 2-layer procedural background soundscape (cached aquarium air-stone water ambience + adaptive pentatonic melody)
 * - 3 modes ('full' | 'sfx' | 'muted'), auto-pauses when tab hidden, safe in Node/autoplay-blocked contexts.
 */
export class RetroAudioEngine {
  private readonly storage: StorageLike | null;
  private readonly createContext: () => AudioContextLike | null;
  private ctx: AudioContextLike | null = null;
  private audioMode: AudioMode;
  private mood: AmbientMood = 'normal';
  private paused = false;
  private unlocked = false;
  private disposed = false;

  // Ambient 2-layer state (cached noise buffer avoids per-unpause allocations)
  private ambientTimer: ReturnType<typeof setInterval> | null = null;
  private cachedWaterBuffer: AudioBufferLike | null = null;
  private waterBedSource: BufferSourceLike | null = null;
  private waterBedFilter: BiquadFilterLike | null = null;
  private waterBedGain: GainLike | null = null;
  private currentWaterBedVol = 0.04;
  private ambientStep = 0;

  constructor(options: RetroAudioOptions = {}) {
    this.storage = options.storage !== undefined ? options.storage : getBrowserStorage();
    this.createContext = options.createContext ?? createBrowserAudioContext;
    this.audioMode = this.readInitialMode();
  }

  get mode(): AudioMode {
    return this.audioMode;
  }

  get isMuted(): boolean {
    return this.audioMode === 'muted';
  }

  get isRunning(): boolean {
    return !this.disposed && this.ctx !== null && this.ctx.state === 'running';
  }

  setMode(nextMode: AudioMode): void {
    this.audioMode = nextMode;
    if (this.storage) {
      try {
        this.storage.setItem(AUDIO_MODE_STORAGE_KEY, nextMode);
        this.storage.setItem(AUDIO_MUTE_STORAGE_KEY, nextMode === 'muted' ? '1' : '0');
      } catch {
        // Ignore Safari Private Mode storage errors
      }
    }
    this.syncAmbientPlayback();
  }

  cycleMode(): AudioMode {
    const next: AudioMode =
      this.audioMode === 'full' ? 'sfx' : this.audioMode === 'sfx' ? 'muted' : 'full';
    this.setMode(next);
    if (next !== 'muted') {
      this.unlock();
      this.playRipple();
    }
    return next;
  }

  setMuted(nextMuted: boolean): void {
    this.setMode(nextMuted ? 'muted' : 'full');
  }

  toggleMuted(): boolean {
    const nextMuted = !this.isMuted;
    this.setMuted(nextMuted);
    if (!nextMuted) {
      this.unlock();
      this.playRipple();
    }
    return this.isMuted;
  }

  setMood(nextMood: AmbientMood): void {
    if (this.mood === nextMood) return;
    this.mood = nextMood;
    if (this.ambientTimer !== null) {
      this.restartAmbientLoop();
    }
    this.updateWaterBedLevel();
  }

  setPaused(nextPaused: boolean): void {
    if (this.paused === nextPaused) return;
    this.paused = nextPaused;
    this.syncAmbientPlayback();
  }

  unlock(): void {
    if (this.disposed) return;
    this.unlocked = true;
    if (this.audioMode === 'muted') return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        void Promise.resolve(ctx.resume())
          .then(() => {
            if (!this.disposed) {
              this.syncAmbientPlayback();
            }
          })
          .catch(() => {
            // Ignore autoplay rejection before a qualifying user gesture
          });
      } catch {
        // Ignore synchronous resume errors
      }
      return;
    }
    this.syncAmbientPlayback();
  }

  dispose(): void {
    this.disposed = true;
    this.unlocked = false;
    this.stopAmbientPlayback();
    this.cachedWaterBuffer = null;
    if (this.ctx) {
      try {
        void Promise.resolve(this.ctx.close?.()).catch(() => {});
      } catch {
        // Ignore close errors in mock/constrained environments
      }
      this.ctx = null;
    }
  }

  playRipple(): void {
    this.playSfxTone({ type: 'sine', freqStart: 500, freqEnd: 820, durationSec: 0.09, volume: 0.055 });
  }

  playFeed(): void {
    this.playSfxTone({ type: 'sine', freqStart: 440, freqEnd: 660, durationSec: 0.08, volume: 0.075 });
    this.playSfxTone({
      type: 'sine',
      freqStart: 660,
      freqEnd: 920,
      durationSec: 0.1,
      volume: 0.07,
      delaySec: 0.075,
    });
  }

  playEat(): void {
    this.playSfxTone({
      type: 'triangle',
      freqStart: 360,
      freqEnd: 130,
      durationSec: 0.12,
      volume: 0.08,
    });
  }

  playBite(): void {
    this.playSfxTone({
      type: 'square',
      freqStart: 270,
      freqEnd: 160,
      durationSec: 0.07,
      volume: 0.045,
    });
  }

  playEvolution(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 - E5 - G5 - C6
    for (let i = 0; i < notes.length; i += 1) {
      const f = notes[i]!;
      this.playSfxTone({
        type: 'triangle',
        freqStart: f,
        freqEnd: f * 1.01,
        durationSec: 0.14,
        volume: 0.085,
        delaySec: i * 0.08,
      });
    }
  }

  playHuntStart(): void {
    this.playSfxTone({
      type: 'sawtooth',
      freqStart: 175,
      freqEnd: 115,
      durationSec: 0.24,
      volume: 0.055,
    });
    this.playSfxTone({
      type: 'sawtooth',
      freqStart: 155,
      freqEnd: 98,
      durationSec: 0.3,
      volume: 0.06,
      delaySec: 0.26,
    });
  }

  playRainStart(): void {
    const notes = [659.25, 783.99, 987.77, 1174.66]; // E5 - G5 - B5 - D6
    for (let i = 0; i < notes.length; i += 1) {
      const f = notes[i]!;
      this.playSfxTone({
        type: 'sine',
        freqStart: f,
        freqEnd: f * 1.02,
        durationSec: 0.16,
        volume: 0.065,
        delaySec: i * 0.07,
      });
    }
  }

  playDash(): void {
    this.playSfxTone({
      type: 'triangle',
      freqStart: 220,
      freqEnd: 740,
      durationSec: 0.13,
      volume: 0.07,
    });
  }

  playPellet(kind: 0 | 1 | 2): void {
    if (kind === 2) {
      const notes = [659.25, 880, 1318.5];
      for (let i = 0; i < notes.length; i += 1) {
        this.playSfxTone({
          type: 'triangle',
          freqStart: notes[i]!,
          freqEnd: notes[i]! * 1.02,
          durationSec: 0.13,
          volume: 0.08,
          delaySec: i * 0.06,
        });
      }
      return;
    }
    if (kind === 1) {
      this.playSfxTone({ type: 'sine', freqStart: 660, freqEnd: 990, durationSec: 0.09, volume: 0.07 });
      this.playSfxTone({
        type: 'sine',
        freqStart: 990,
        freqEnd: 1180,
        durationSec: 0.09,
        volume: 0.065,
        delaySec: 0.065,
      });
      return;
    }
    this.playSfxTone({ type: 'sine', freqStart: 580, freqEnd: 820, durationSec: 0.075, volume: 0.06 });
  }

  playLike(): void {
    this.playSfxTone({
      type: 'sine',
      freqStart: 523.25,
      freqEnd: 783.99,
      durationSec: 0.1,
      volume: 0.065,
    });
  }

  playWildEat(kind: 0 | 1 | 2): void {
    if (kind === 2) {
      const notes = [523.25, 783.99, 987.77, 1318.51];
      for (let i = 0; i < notes.length; i += 1) {
        const f = notes[i]!;
        this.playSfxTone({
          type: 'triangle',
          freqStart: f,
          freqEnd: f * 1.02,
          durationSec: 0.12,
          volume: 0.085,
          delaySec: i * 0.055,
        });
      }
      return;
    }
    if (kind === 1) {
      this.playSfxTone({
        type: 'triangle',
        freqStart: 390,
        freqEnd: 660,
        durationSec: 0.08,
        volume: 0.075,
      });
      this.playSfxTone({
        type: 'triangle',
        freqStart: 660,
        freqEnd: 920,
        durationSec: 0.09,
        volume: 0.07,
        delaySec: 0.06,
      });
      return;
    }
    this.playSfxTone({
      type: 'triangle',
      freqStart: 460,
      freqEnd: 700,
      durationSec: 0.075,
      volume: 0.065,
    });
  }

  private readInitialMode(): AudioMode {
    if (!this.storage) return 'full';
    try {
      const savedMode = this.storage.getItem(AUDIO_MODE_STORAGE_KEY);
      if (isValidAudioMode(savedMode)) return savedMode;
      // Backward compatibility with legacy boolean mute flag
      if (this.storage.getItem(AUDIO_MUTE_STORAGE_KEY) === '1') return 'muted';
      return 'full';
    } catch {
      return 'full';
    }
  }

  private ensureContext(): AudioContextLike | null {
    if (this.disposed) return null;
    if (!this.ctx) {
      this.ctx = this.createContext();
    }
    return this.ctx;
  }

  private syncAmbientPlayback(): void {
    if (this.disposed) {
      this.stopAmbientPlayback();
      return;
    }
    if (this.audioMode === 'full' && !this.paused && this.unlocked && this.ctx?.state === 'running') {
      this.startAmbientPlayback();
    } else {
      this.stopAmbientPlayback();
    }
  }

  private getAmbientStepMs(): number {
    if (this.mood === 'hunt') return 460;
    if (this.mood === 'rain') return 540;
    return 720;
  }

  private startAmbientPlayback(): void {
    const ctx = this.ensureContext();
    if (!ctx || ctx.state !== 'running') return;
    this.startWaterBed(ctx);
    if (this.ambientTimer === null) {
      this.ambientTimer = setInterval(() => this.tickAmbientSoundscape(), this.getAmbientStepMs());
    }
  }

  private restartAmbientLoop(): void {
    if (this.ambientTimer !== null) {
      clearInterval(this.ambientTimer);
      this.ambientTimer = null;
    }
    if (
      !this.disposed &&
      this.audioMode === 'full' &&
      !this.paused &&
      this.unlocked &&
      this.ctx?.state === 'running'
    ) {
      this.ambientTimer = setInterval(() => this.tickAmbientSoundscape(), this.getAmbientStepMs());
    }
  }

  private stopAmbientPlayback(): void {
    if (this.ambientTimer !== null) {
      clearInterval(this.ambientTimer);
      this.ambientTimer = null;
    }
    if (this.waterBedSource) {
      try {
        this.waterBedSource.stop();
        this.waterBedSource.disconnect?.();
      } catch {
        // Ignore already-stopped AudioBufferSourceNode
      }
      this.waterBedSource = null;
    }
    if (this.waterBedFilter) {
      try {
        this.waterBedFilter.disconnect?.();
      } catch {
        // Ignore disconnect errors
      }
      this.waterBedFilter = null;
    }
    if (this.waterBedGain) {
      try {
        this.waterBedGain.disconnect?.();
      } catch {
        // Ignore disconnect errors
      }
      this.waterBedGain = null;
    }
  }

  private getOrCreateWaterBuffer(ctx: AudioContextLike): AudioBufferLike | null {
    if (this.cachedWaterBuffer) return this.cachedWaterBuffer;
    if (!ctx.createBuffer) return null;
    const sampleRate = ctx.sampleRate ?? 44_100;
    const length = Math.max(4096, Math.floor(sampleRate * 2.2));
    const buffer = ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    // Warm smooth brown/pink noise mimicking gentle aquarium filter & air stone
    let lastOut = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.03 * white) / 1.03;
      data[i] = lastOut * 2.2;
    }
    this.cachedWaterBuffer = buffer;
    return buffer;
  }

  private startWaterBed(ctx: AudioContextLike): void {
    if (this.waterBedSource) {
      this.updateWaterBedLevel();
      return;
    }
    if (!ctx.createBufferSource || !ctx.createBiquadFilter) return;
    try {
      const buffer = this.getOrCreateWaterBuffer(ctx);
      if (!buffer) return;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(340, ctx.currentTime);
      filter.Q.setValueAtTime(0.75, ctx.currentTime);

      const gain = ctx.createGain();
      const targetVol = this.getWaterBedVolume();
      gain.gain.setValueAtTime(0.0001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(targetVol, ctx.currentTime + 0.4);
      this.currentWaterBedVol = targetVol;

      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start();

      this.waterBedSource = source;
      this.waterBedFilter = filter;
      this.waterBedGain = gain;
    } catch {
      // Optional water bed safely skipped on constrained environments
    }
  }

  private getWaterBedVolume(): number {
    if (this.mood === 'rain') return 0.052;
    if (this.mood === 'hunt') return 0.03;
    return 0.04;
  }

  private updateWaterBedLevel(): void {
    if (!this.waterBedGain || !this.ctx) return;
    try {
      const now = this.ctx.currentTime;
      const targetVol = this.getWaterBedVolume();
      this.waterBedGain.gain.cancelScheduledValues?.(now);
      this.waterBedGain.gain.setValueAtTime(Math.max(0.0001, this.currentWaterBedVol), now);
      this.waterBedGain.gain.exponentialRampToValueAtTime(targetVol, now + 0.25);
      this.currentWaterBedVol = targetVol;
    } catch {
      // Ignore audio parameter automation errors
    }
  }

  private tickAmbientSoundscape(): void {
    if (this.disposed || this.audioMode !== 'full' || this.paused) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;

    const step = this.ambientStep;
    this.ambientStep += 1;

    // Gentle randomized underwater bubble bloop
    if (step % 5 === 2 && Math.random() < (this.mood === 'rain' ? 0.85 : 0.55)) {
      const base = 310 + Math.random() * 220;
      this.playRawTone({
        type: 'sine',
        freqStart: base,
        freqEnd: base * 1.95,
        durationSec: 0.095,
        volume: 0.036,
      });
    }

    if (this.mood === 'hunt') {
      // Atmospheric underwater suspense pulse
      const bass = HUNT_BASS_NOTES[step % HUNT_BASS_NOTES.length]!;
      this.playRawTone({
        type: 'triangle',
        freqStart: bass,
        freqEnd: bass * 0.98,
        durationSec: 0.32,
        volume: 0.062,
      });
      if (step % 2 === 1) {
        const accent = HUNT_ACCENT_NOTES[(step >> 1) % HUNT_ACCENT_NOTES.length]!;
        this.playRawTone({
          type: 'sine',
          freqStart: accent,
          freqEnd: accent * 0.99,
          durationSec: 0.22,
          volume: 0.032,
        });
      }
      return;
    }

    if (this.mood === 'rain') {
      // Sparkling high pentatonic droplets
      if (step % 3 !== 2) {
        const idx = (step * 3 + Math.floor(Math.random() * 2)) % RAIN_MELODY_NOTES.length;
        const f = RAIN_MELODY_NOTES[idx]!;
        this.playRawTone({
          type: 'sine',
          freqStart: f,
          freqEnd: f * 1.01,
          durationSec: 0.42,
          volume: 0.044,
        });
      }
      if (step % 4 === 0) {
        const bass = NORMAL_BASS_NOTES[(step >> 2) % NORMAL_BASS_NOTES.length]!;
        this.playRawTone({
          type: 'triangle',
          freqStart: bass * 1.5,
          freqEnd: bass * 1.5,
          durationSec: 0.9,
          volume: 0.04,
        });
      }
      return;
    }

    // Peaceful Aquarium: warm pentatonic marimba/kalimba melody with breathing space
    if (step % 6 === 0) {
      const bass = NORMAL_BASS_NOTES[((step / 6) | 0) % NORMAL_BASS_NOTES.length]!;
      this.playRawTone({
        type: 'triangle',
        freqStart: bass,
        freqEnd: bass * 1.003,
        durationSec: 1.45,
        volume: 0.048,
      });
    }
    if (Math.random() < 0.62) {
      const idx = (step * 2 + Math.floor(Math.random() * 3)) % NORMAL_MELODY_NOTES.length;
      const note = NORMAL_MELODY_NOTES[idx]!;
      this.playRawTone({
        type: 'sine',
        freqStart: note,
        freqEnd: note * 1.004,
        durationSec: 0.68,
        volume: 0.045,
      });
    }
  }

  private playSfxTone(params: {
    readonly type: 'sine' | 'square' | 'sawtooth' | 'triangle';
    readonly freqStart: number;
    readonly freqEnd: number;
    readonly durationSec: number;
    readonly volume: number;
    readonly delaySec?: number;
  }): void {
    if (this.disposed || this.audioMode === 'muted') return;
    const boosted = Math.min(MAX_SFX_GAIN, params.volume * SFX_BOOST_MULTIPLIER);
    this.playRawTone({ ...params, volume: boosted });
  }

  private playRawTone(params: {
    readonly type: 'sine' | 'square' | 'sawtooth' | 'triangle';
    readonly freqStart: number;
    readonly freqEnd: number;
    readonly durationSec: number;
    readonly volume: number;
    readonly delaySec?: number;
  }): void {
    if (this.disposed) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Prevent queuing bursts of oscillators on a suspended context before user gesture unlock
    if (!this.unlocked && ctx.state !== 'running') return;

    try {
      if (ctx.state === 'suspended') {
        void Promise.resolve(ctx.resume()).catch(() => {});
      }
      const start = ctx.currentTime + (params.delaySec ?? 0);
      const end = start + params.durationSec;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = params.type;
      osc.frequency.setValueAtTime(Math.max(40, params.freqStart), start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, params.freqEnd), end);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(params.volume, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.015);
    } catch {
      // Never crash gameplay on audio failure
    }
  }
}
