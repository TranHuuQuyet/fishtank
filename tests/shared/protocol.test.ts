import { describe, expect, it } from 'vitest';
import {
  MOTION_BATCH_HEADER_BYTES,
  MOTION_BATCH_OPCODE,
  MOTION_RECORD_BYTES,
  decodeMotionBatch,
  encodeMotionBatch,
  type MotionBatch,
  type MotionRecord,
} from '../../src/shared/index.js';

describe('12-byte binary motion codec (AC-5)', () => {
  it('encodes exact Little-Endian wire layout (golden raw bytes)', () => {
    // Header: opcode=0x01, count=1 (LE: 01 00), uptime=0x04030201 (LE: 01 02 03 04)
    // Record: fishId=0x11223344 (LE: 44 33 22 11)
    //         x=100.5 -> 1005 = 0x03ED (LE: ED 03)
    //         y=200.2 -> 2002 = 0x07D2 (LE: D2 07)
    //         vx=-12.3 -> -123 = 0xFF85 (LE: 85 FF)
    //         vy=45.6 -> 456 = 0x01C8 (LE: C8 01)
    const encoded = encodeMotionBatch({
      serverUptimeMs: 0x04030201,
      records: [{ fishId: 0x11223344, x: 100.5, y: 200.2, vx: -12.3, vy: 45.6 }],
    });

    expect(Array.from(encoded)).toEqual([
      0x01, 0x01, 0x00, 0x01, 0x02, 0x03, 0x04,
      0x44, 0x33, 0x22, 0x11, 0xed, 0x03, 0xd2, 0x07, 0x85, 0xff, 0xc8, 0x01,
    ]);

    // Also verify direct ArrayBuffer input (as received from browser WebSocket binaryType='arraybuffer')
    const fromArrayBuffer = decodeMotionBatch(encoded.buffer);
    expect(fromArrayBuffer.serverUptimeMs).toBe(0x04030201);
    expect(fromArrayBuffer.records).toEqual([
      { fishId: 0x11223344, x: 100.5, y: 200.2, vx: -12.3, vy: 45.6 },
    ]);
  });

  it('encodes and decodes an empty batch (count = 0) in exactly 7 bytes', () => {
    const encoded = encodeMotionBatch({ serverUptimeMs: 123456, records: [] });
    expect(encoded.byteLength).toBe(MOTION_BATCH_HEADER_BYTES);
    expect(encoded.byteLength).toBe(7);

    const decoded = decodeMotionBatch(encoded);
    expect(decoded.serverUptimeMs).toBe(123456);
    expect(decoded.records).toEqual([]);
  });

  it('produces exact 7 + count * 12 bytes and preserves <= 0.05px / 0.05px/s rounding precision', () => {
    const batch: MotionBatch = {
      serverUptimeMs: 0xdeadbeef,
      records: [
        { fishId: 1, x: 0, y: 0, vx: -150.5, vy: 320.4 },
        { fishId: 42, x: 4000, y: 2400, vx: 0, vy: -0.1 },
        { fishId: 999_999, x: 1234.56, y: 987.64, vx: 55.25, vy: -42.85 },
      ],
    };

    const encoded = encodeMotionBatch(batch);
    expect(encoded.byteLength).toBe(7 + 3 * MOTION_RECORD_BYTES);

    const decoded = decodeMotionBatch(encoded);
    expect(decoded.serverUptimeMs).toBe(0xdeadbeef);
    expect(decoded.records).toHaveLength(3);

    batch.records.forEach((orig, idx) => {
      const rec = decoded.records[idx];
      expect(rec).toBeDefined();
      if (!rec) return;
      expect(rec.fishId).toBe(orig.fishId);
      expect(Math.abs(rec.x - orig.x)).toBeLessThanOrEqual(0.050001);
      expect(Math.abs(rec.y - orig.y)).toBeLessThanOrEqual(0.050001);
      expect(Math.abs(rec.vx - orig.vx)).toBeLessThanOrEqual(0.050001);
      expect(Math.abs(rec.vy - orig.vy)).toBeLessThanOrEqual(0.050001);
    });
  });

  it('produces exactly 1207 bytes for 100 fish updates', () => {
    const records = Array.from({ length: 100 }, (_, i) => ({
      fishId: i + 1,
      x: (i * 39) % 4000,
      y: (i * 23) % 2400,
      vx: ((i % 20) - 10) * 5.5,
      vy: ((i % 10) - 5) * 4.2,
    }));
    const encoded = encodeMotionBatch({ serverUptimeMs: 5000, records });
    expect(encoded.byteLength).toBe(1207);
    expect(decodeMotionBatch(encoded).records).toHaveLength(100);
  });

  it('clamps out-of-range and NaN positions/velocities safely without sign wrap-around', () => {
    const encoded = encodeMotionBatch({
      serverUptimeMs: 5_000_000_000, // wraps modulo 2^32
      records: [
        { fishId: 7, x: -50, y: 99999, vx: -99999, vy: 99999 },
        { fishId: 8, x: Number.NaN, y: Number.POSITIVE_INFINITY, vx: Number.NaN, vy: -Infinity },
      ],
    });

    const decoded = decodeMotionBatch(encoded);
    expect(decoded.serverUptimeMs).toBe(5_000_000_000 >>> 0);

    const first = decoded.records[0];
    expect(first?.x).toBe(0);
    expect(first?.y).toBe(2400);
    expect(first?.vx).toBe(-3276.7);
    expect(first?.vy).toBe(3276.7);

    const second = decoded.records[1];
    expect(second?.x).toBe(0);
    expect(second?.y).toBe(2400);
    expect(second?.vx).toBe(0);
    expect(second?.vy).toBe(-3276.7);
  });

  it('rejects invalid fishId, sparse record arrays, and record count > 65535 on encode', () => {
    expect(() =>
      encodeMotionBatch({
        serverUptimeMs: 1,
        records: [{ fishId: -1, x: 10, y: 10, vx: 0, vy: 0 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      encodeMotionBatch({
        serverUptimeMs: 1,
        records: [{ fishId: 1.5, x: 10, y: 10, vx: 0, vy: 0 }],
      }),
    ).toThrow(RangeError);
    expect(() =>
      encodeMotionBatch({
        serverUptimeMs: 1,
        records: [{ fishId: 0x1_0000_0000, x: 10, y: 10, vx: 0, vy: 0 }],
      }),
    ).toThrow(RangeError);

    const sparse = new Array<MotionRecord>(2);
    sparse[0] = { fishId: 1, x: 10, y: 10, vx: 0, vy: 0 };
    expect(() => encodeMotionBatch({ serverUptimeMs: 1, records: sparse })).toThrow(TypeError);

    const tooMany = new Array<MotionRecord>(65536).fill({ fishId: 1, x: 0, y: 0, vx: 0, vy: 0 });
    expect(() => encodeMotionBatch({ serverUptimeMs: 1, records: tooMany })).toThrow(RangeError);
  });

  it('supports decoding a Uint8Array view with non-zero byteOffset', () => {
    const payload = encodeMotionBatch({
      serverUptimeMs: 777,
      records: [{ fishId: 11, x: 500.5, y: 600.2, vx: 12.3, vy: -4.5 }],
    });
    const wrapper = new Uint8Array(payload.byteLength + 6);
    wrapper.set(payload, 4);
    const sliceView = wrapper.subarray(4, 4 + payload.byteLength);

    const decoded = decodeMotionBatch(sliceView);
    expect(decoded.serverUptimeMs).toBe(777);
    expect(decoded.records[0]?.fishId).toBe(11);
    expect(decoded.records[0]?.x).toBeCloseTo(500.5, 1);
  });

  it('rejects truncated buffers, invalid opcodes, mismatched lengths, and out-of-bounds payloads', () => {
    expect(() => decodeMotionBatch(new Uint8Array(6))).toThrow(RangeError);

    const badOpcode = encodeMotionBatch({ serverUptimeMs: 1, records: [] });
    badOpcode[0] = MOTION_BATCH_OPCODE + 1;
    expect(() => decodeMotionBatch(badOpcode)).toThrow(RangeError);

    const validOne = encodeMotionBatch({
      serverUptimeMs: 1,
      records: [{ fishId: 1, x: 10, y: 10, vx: 1, vy: 1 }],
    });
    expect(() => decodeMotionBatch(validOne.subarray(0, validOne.byteLength - 1))).toThrow(
      RangeError,
    );
    const trailingExtra = new Uint8Array(validOne.byteLength + 2);
    trailingExtra.set(validOne, 0);
    expect(() => decodeMotionBatch(trailingExtra)).toThrow(RangeError);

    // Corrupt x_q > 40000
    const badX = new Uint8Array(validOne);
    new DataView(badX.buffer).setUint16(7 + 4, 40001, true);
    expect(() => decodeMotionBatch(badX)).toThrow(RangeError);

    // Corrupt y_q > 24000
    const badY = new Uint8Array(validOne);
    new DataView(badY.buffer).setUint16(7 + 6, 24001, true);
    expect(() => decodeMotionBatch(badY)).toThrow(RangeError);

    // Corrupt vx_q = -32768 (< -32767)
    const badVx = new Uint8Array(validOne);
    new DataView(badVx.buffer).setInt16(7 + 8, -32768, true);
    expect(() => decodeMotionBatch(badVx)).toThrow(RangeError);
  });

  it('encodes and decodes 1,000 records within the < 1ms NFR median budget', () => {
    const records = Array.from({ length: 1000 }, (_, i) => ({
      fishId: i + 1,
      x: (i * 3.7) % 4000,
      y: (i * 2.1) % 2400,
      vx: ((i % 40) - 20) * 3.1,
      vy: ((i % 30) - 15) * 2.7,
    }));

    // Warm up V8 TurboFan JIT thoroughly before timing
    for (let i = 0; i < 100; i += 1) {
      decodeMotionBatch(encodeMotionBatch({ serverUptimeMs: i, records }));
    }

    const samples: number[] = [];
    for (let i = 0; i < 25; i += 1) {
      const start = performance.now();
      const encoded = encodeMotionBatch({ serverUptimeMs: i, records });
      const decoded = decodeMotionBatch(encoded);
      samples.push(performance.now() - start);
      expect(decoded.records).toHaveLength(1000);
    }

    samples.sort((a, b) => a - b);
    const medianMs = samples[Math.floor(samples.length / 2)] ?? Number.POSITIVE_INFINITY;
    // V8 precise coverage disables TurboFan inlining (~15-20x microbenchmark overhead);
    // enforce the strict < 1.0ms NFR budget on standard runs (actual Node 22 median ~0.10ms).
    const isCoverageInstrumented =
      process.env['COVERAGE_RUN'] === '1' || Boolean(process.env['NODE_V8_COVERAGE']);
    expect(medianMs).toBeLessThan(isCoverageInstrumented ? 10.0 : 1.0);
  });
});
