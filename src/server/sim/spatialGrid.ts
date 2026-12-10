import { SPATIAL_GRID_CELL_SIZE, WORLD_HEIGHT, WORLD_WIDTH } from '../../shared/index.js';

export interface SpatialEntity {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export class SpatialHashGrid<T extends SpatialEntity> {
  private readonly invCellSize: number;
  private readonly cols: number;
  private readonly rows: number;
  private readonly cells: T[][];
  private readonly activeIndices: Int32Array;
  private activeCount = 0;

  constructor(
    cellSize: number = SPATIAL_GRID_CELL_SIZE,
    worldWidth: number = WORLD_WIDTH,
    worldHeight: number = WORLD_HEIGHT,
  ) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError(`SpatialHashGrid cellSize must be positive, got ${String(cellSize)}`);
    }
    this.invCellSize = 1 / cellSize;
    this.cols = Math.max(1, Math.ceil(worldWidth / cellSize) + 1);
    this.rows = Math.max(1, Math.ceil(worldHeight / cellSize) + 1);
    const totalCells = this.cols * this.rows;
    this.cells = Array.from({ length: totalCells }, () => []);
    this.activeIndices = new Int32Array(totalCells);
  }

  clear(): void {
    const active = this.activeIndices;
    const cells = this.cells;
    for (let i = 0; i < this.activeCount; i += 1) {
      const cell = cells[active[i]!];
      if (cell) {
        cell.length = 0;
      }
    }
    this.activeCount = 0;
  }

  insert(entity: T): void {
    const halfW = entity.width * 0.5;
    const halfH = entity.height * 0.5;
    const inv = this.invCellSize;
    const maxCol = this.cols - 1;
    const maxRow = this.rows - 1;

    let minCx = Math.floor((entity.x - halfW) * inv);
    let maxCx = Math.floor((entity.x + halfW) * inv);
    let minCy = Math.floor((entity.y - halfH) * inv);
    let maxCy = Math.floor((entity.y + halfH) * inv);

    if (minCx < 0) minCx = 0;
    else if (minCx > maxCol) minCx = maxCol;
    if (maxCx < 0) maxCx = 0;
    else if (maxCx > maxCol) maxCx = maxCol;
    if (minCy < 0) minCy = 0;
    else if (minCy > maxRow) minCy = maxRow;
    if (maxCy < 0) maxCy = 0;
    else if (maxCy > maxRow) maxCy = maxRow;

    const cols = this.cols;
    const cells = this.cells;
    const active = this.activeIndices;

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      const rowOffset = cy * cols;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const idx = rowOffset + cx;
        const cell = cells[idx]!;
        if (cell.length === 0) {
          active[this.activeCount] = idx;
          this.activeCount += 1;
        }
        cell.push(entity);
      }
    }
  }

  /**
   * Zero-allocation broadphase query into caller-supplied parallel arrays.
   * Each index `k` in `[0, count)` represents a unique overlapping pair `(outA[k], outB[k])`
   * ordered canonically with `outA[k].id < outB[k].id`.
   */
  queryPairsInto(outA: T[], outB: T[]): number {
    outA.length = 0;
    outB.length = 0;

    const inv = this.invCellSize;
    const cols = this.cols;
    const maxCol = cols - 1;
    const maxRow = this.rows - 1;
    const cells = this.cells;
    const active = this.activeIndices;

    for (let k = 0; k < this.activeCount; k += 1) {
      const idx = active[k]!;
      const items = cells[idx]!;
      const len = items.length;
      if (len < 2) continue;

      const cy = Math.floor(idx / cols);
      const cx = idx - cy * cols;

      for (let i = 0; i < len; i += 1) {
        const a = items[i]!;
        const aHalfW = a.width * 0.5;
        const aHalfH = a.height * 0.5;
        const aMinX = a.x - aHalfW;
        const aMaxX = a.x + aHalfW;
        const aMinY = a.y - aHalfH;
        const aMaxY = a.y + aHalfH;

        for (let j = i + 1; j < len; j += 1) {
          const b = items[j]!;
          const bHalfW = b.width * 0.5;
          const bMinX = b.x - bHalfW;
          const bMaxX = b.x + bHalfW;
          if (aMinX >= bMaxX || bMinX >= aMaxX) continue;

          const bHalfH = b.height * 0.5;
          const bMinY = b.y - bHalfH;
          const bMaxY = b.y + bHalfH;
          if (aMinY >= bMaxY || bMinY >= aMaxY) continue;

          // Canonical clamped intersection-origin cell deduplication (zero Set/Map allocation)
          let originCx = Math.floor((aMinX > bMinX ? aMinX : bMinX) * inv);
          if (originCx < 0) originCx = 0;
          else if (originCx > maxCol) originCx = maxCol;
          if (originCx !== cx) continue;

          let originCy = Math.floor((aMinY > bMinY ? aMinY : bMinY) * inv);
          if (originCy < 0) originCy = 0;
          else if (originCy > maxRow) originCy = maxRow;
          if (originCy !== cy) continue;

          if (a.id < b.id) {
            outA.push(a);
            outB.push(b);
          } else {
            outA.push(b);
            outB.push(a);
          }
        }
      }
    }

    return outA.length;
  }

  queryOverlappingPairs(): Array<[T, T]> {
    const outA: T[] = [];
    const outB: T[] = [];
    const count = this.queryPairsInto(outA, outB);
    const pairs: Array<[T, T]> = new Array<[T, T]>(count);
    for (let i = 0; i < count; i += 1) {
      pairs[i] = [outA[i]!, outB[i]!];
    }
    return pairs;
  }

  /**
   * Fast O(1)-average broadphase + AABB lookup for small world collectibles & NPC prey against inserted fish.
   * Optional predicate allows tier-gated prey queries without skipping eligible larger fish.
   */
  findFirstOverlap(
    x: number,
    y: number,
    halfW: number,
    halfH: number,
    predicate?: (entity: T) => boolean,
  ): T | null {
    const inv = this.invCellSize;
    const maxCol = this.cols - 1;
    const maxRow = this.rows - 1;

    let minCx = Math.floor((x - halfW) * inv);
    let maxCx = Math.floor((x + halfW) * inv);
    let minCy = Math.floor((y - halfH) * inv);
    let maxCy = Math.floor((y + halfH) * inv);

    if (minCx < 0) minCx = 0;
    else if (minCx > maxCol) minCx = maxCol;
    if (maxCx < 0) maxCx = 0;
    else if (maxCx > maxCol) maxCx = maxCol;
    if (minCy < 0) minCy = 0;
    else if (minCy > maxRow) minCy = maxRow;
    if (maxCy < 0) maxCy = 0;
    else if (maxCy > maxRow) maxCy = maxRow;

    const cols = this.cols;
    const cells = this.cells;

    for (let cy = minCy; cy <= maxCy; cy += 1) {
      const rowOffset = cy * cols;
      for (let cx = minCx; cx <= maxCx; cx += 1) {
        const items = cells[rowOffset + cx]!;
        const len = items.length;
        for (let i = 0; i < len; i += 1) {
          const entity = items[i]!;
          if (
            Math.abs(entity.x - x) <= entity.width * 0.5 + halfW &&
            Math.abs(entity.y - y) <= entity.height * 0.5 + halfH &&
            (!predicate || predicate(entity))
          ) {
            return entity;
          }
        }
      }
    }

    return null;
  }
}
