import {
  MAX_VEL_QUANT,
  MAX_X_QUANT,
  MAX_Y_QUANT,
  MOTION_BATCH_HEADER_BYTES,
  MOTION_BATCH_OPCODE,
  MOTION_RECORD_BYTES,
  POS_QUANT_SCALE,
  VEL_QUANT_SCALE,
} from './constants.js';
import type { MotionBatch, MotionRecord } from './types.js';

const MAX_UINT32 = 0xffffffff;

export function encodeMotionBatch(batch: MotionBatch): Uint8Array<ArrayBuffer> {
  const count = batch.records.length;
  if (count > 0xffff) {
    throw new RangeError(`MotionBatch record count ${count} exceeds uint16 max (65535)`);
  }

  const totalBytes = MOTION_BATCH_HEADER_BYTES + count * MOTION_RECORD_BYTES;
  const out = new Uint8Array(new ArrayBuffer(totalBytes));
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  view.setUint8(0, MOTION_BATCH_OPCODE);
  view.setUint16(1, count, true);
  view.setUint32(3, batch.serverUptimeMs >>> 0, true);

  let offset = MOTION_BATCH_HEADER_BYTES;
  for (let i = 0; i < count; i += 1) {
    const rec = batch.records[i];
    if (!rec) {
      throw new TypeError(`MotionBatch contains missing record at index ${i}`);
    }
    const fishId = rec.fishId;
    if (!Number.isInteger(fishId) || fishId < 0 || fishId > MAX_UINT32) {
      throw new RangeError(
        `Invalid fishId at index ${i}: expected uint32 integer, got ${String(fishId)}`,
      );
    }

    const xs = rec.x * POS_QUANT_SCALE;
    const xq = xs <= 0 || Number.isNaN(xs) ? 0 : xs >= MAX_X_QUANT ? MAX_X_QUANT : Math.round(xs);
    const ys = rec.y * POS_QUANT_SCALE;
    const yq = ys <= 0 || Number.isNaN(ys) ? 0 : ys >= MAX_Y_QUANT ? MAX_Y_QUANT : Math.round(ys);
    const vxs = rec.vx * VEL_QUANT_SCALE;
    const vxq = Number.isNaN(vxs)
      ? 0
      : vxs <= -MAX_VEL_QUANT
        ? -MAX_VEL_QUANT
        : vxs >= MAX_VEL_QUANT
          ? MAX_VEL_QUANT
          : Math.round(vxs);
    const vys = rec.vy * VEL_QUANT_SCALE;
    const vyq = Number.isNaN(vys)
      ? 0
      : vys <= -MAX_VEL_QUANT
        ? -MAX_VEL_QUANT
        : vys >= MAX_VEL_QUANT
          ? MAX_VEL_QUANT
          : Math.round(vys);

    view.setUint32(offset, fishId, true);
    view.setUint16(offset + 4, xq, true);
    view.setUint16(offset + 6, yq, true);
    view.setInt16(offset + 8, vxq, true);
    view.setInt16(offset + 10, vyq, true);
    offset += MOTION_RECORD_BYTES;
  }

  return out;
}

export function decodeMotionBatch(input: ArrayBufferLike | Uint8Array): MotionBatch {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);

  if (bytes.byteLength < MOTION_BATCH_HEADER_BYTES) {
    throw new RangeError(
      `Invalid motion batch: expected at least ${MOTION_BATCH_HEADER_BYTES} bytes, got ${bytes.byteLength}`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const opcode = view.getUint8(0);
  if (opcode !== MOTION_BATCH_OPCODE) {
    throw new RangeError(`Invalid motion batch opcode: 0x${opcode.toString(16)}`);
  }

  const count = view.getUint16(1, true);
  const expectedLength = MOTION_BATCH_HEADER_BYTES + count * MOTION_RECORD_BYTES;
  if (bytes.byteLength !== expectedLength) {
    throw new RangeError(
      `Invalid motion batch length: expected ${expectedLength} bytes for ${count} records, got ${bytes.byteLength}`,
    );
  }

  const serverUptimeMs = view.getUint32(3, true);
  const records: MotionRecord[] = [];

  let offset = MOTION_BATCH_HEADER_BYTES;
  for (let i = 0; i < count; i += 1) {
    const fishId = view.getUint32(offset, true);
    const xq = view.getUint16(offset + 4, true);
    const yq = view.getUint16(offset + 6, true);
    const vxq = view.getInt16(offset + 8, true);
    const vyq = view.getInt16(offset + 10, true);

    if (xq > MAX_X_QUANT || yq > MAX_Y_QUANT || vxq < -MAX_VEL_QUANT || vyq < -MAX_VEL_QUANT) {
      throw new RangeError(`Decoded motion record at index ${i} is out of valid world bounds`);
    }

    records.push({
      fishId,
      x: xq / POS_QUANT_SCALE,
      y: yq / POS_QUANT_SCALE,
      vx: vxq / VEL_QUANT_SCALE,
      vy: vyq / VEL_QUANT_SCALE,
    });
    offset += MOTION_RECORD_BYTES;
  }

  return { serverUptimeMs, records };
}
