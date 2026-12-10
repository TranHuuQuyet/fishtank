import { WORLD_HEIGHT, WORLD_WIDTH } from '../../shared/index.js';

export const MIN_CAMERA_ZOOM = 0.2;
export const MAX_CAMERA_ZOOM = 2.5;

export interface VisibleWorldBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

function clamp(val: number, min: number, max: number): number {
  if (val < min) return min;
  if (val > max) return max;
  return val;
}

export class Camera2D {
  x: number;
  y: number;
  zoom: number;
  width: number;
  height: number;

  constructor(viewportWidth: number, viewportHeight: number) {
    this.width = Math.max(1, viewportWidth);
    this.height = Math.max(1, viewportHeight);
    this.x = WORLD_WIDTH * 0.5;
    this.y = WORLD_HEIGHT * 0.5;
    // Default to full-height aquarium framing so water surface and seabed are both visible immediately
    this.zoom = this.getFitHeightZoom();
    this.clampPosition();
  }

  /**
   * Zoom factor that frames 100% of the vertical tank height [0..WORLD_HEIGHT] without vertical scroll.
   */
  getFitHeightZoom(): number {
    return clamp(this.height / WORLD_HEIGHT, MIN_CAMERA_ZOOM, MAX_CAMERA_ZOOM);
  }

  /**
   * Minimum zoom allows viewing the entire tank height cleanly (even on 16:9 / ultrawide monitors)
   * while preventing vertical void outside [0..WORLD_HEIGHT].
   */
  getMinZoom(): number {
    return this.getFitHeightZoom();
  }

  fitHeight(): void {
    this.zoom = this.getFitHeightZoom();
    this.clampPosition();
  }

  resize(viewportWidth: number, viewportHeight: number): void {
    const wasFitted = Math.abs(this.zoom - this.getFitHeightZoom()) < 0.005;
    this.width = Math.max(1, viewportWidth);
    this.height = Math.max(1, viewportHeight);
    this.zoom = wasFitted
      ? this.getFitHeightZoom()
      : clamp(this.zoom, this.getMinZoom(), MAX_CAMERA_ZOOM);
    this.clampPosition();
  }

  setZoom(nextZoom: number): void {
    this.zoom = clamp(nextZoom, this.getMinZoom(), MAX_CAMERA_ZOOM);
    this.clampPosition();
  }

  focusOn(worldX: number, worldY: number): void {
    this.x = worldX;
    this.y = worldY;
    this.clampPosition();
  }

  panBy(deltaScreenX: number, deltaScreenY: number): void {
    this.x -= deltaScreenX / this.zoom;
    this.y -= deltaScreenY / this.zoom;
    this.clampPosition();
  }

  /**
   * Zooms by `factor` while keeping the world coordinate underneath `(screenX, screenY)` fixed.
   */
  zoomAt(screenX: number, screenY: number, factor: number): void {
    if (!Number.isFinite(factor) || factor <= 0) return;
    const before = this.screenToWorld(screenX, screenY);
    const nextZoom = clamp(this.zoom * factor, this.getMinZoom(), MAX_CAMERA_ZOOM);
    if (nextZoom === this.zoom) return;
    this.zoom = nextZoom;

    const dxScreen = screenX - this.width * 0.5;
    const dyScreen = screenY - this.height * 0.5;
    this.x = before.x - dxScreen / this.zoom;
    this.y = before.y - dyScreen / this.zoom;
    this.clampPosition();
  }

  updateFollow(targetX: number, targetY: number, dtSec: number): void {
    const clampedDt = clamp(dtSec, 0, 0.25);
    const alpha = 1 - Math.exp(-6 * clampedDt);
    this.x += (targetX - this.x) * alpha;
    this.y += (targetY - this.y) * alpha;
    this.clampPosition();
  }

  screenToWorld(screenX: number, screenY: number): Point2D {
    return {
      x: this.x + (screenX - this.width * 0.5) / this.zoom,
      y: this.y + (screenY - this.height * 0.5) / this.zoom,
    };
  }

  worldToScreen(worldX: number, worldY: number): Point2D {
    return {
      x: (worldX - this.x) * this.zoom + this.width * 0.5,
      y: (worldY - this.y) * this.zoom + this.height * 0.5,
    };
  }

  getVisibleWorldBounds(marginWorldPx: number = 120): VisibleWorldBounds {
    const halfW = (this.width * 0.5) / this.zoom + marginWorldPx;
    const halfH = (this.height * 0.5) / this.zoom + marginWorldPx;
    return {
      minX: this.x - halfW,
      maxX: this.x + halfW,
      minY: this.y - halfH,
      maxY: this.y + halfH,
    };
  }

  isRectVisible(
    centerX: number,
    centerY: number,
    rectW: number,
    rectH: number,
    bounds: VisibleWorldBounds,
  ): boolean {
    const halfW = rectW * 0.5;
    const halfH = rectH * 0.5;
    return (
      centerX + halfW >= bounds.minX &&
      centerX - halfW <= bounds.maxX &&
      centerY + halfH >= bounds.minY &&
      centerY - halfH <= bounds.maxY
    );
  }

  private clampPosition(): void {
    const halfW = (this.width * 0.5) / this.zoom;
    const halfH = (this.height * 0.5) / this.zoom;

    if (halfW * 2 >= WORLD_WIDTH) {
      this.x = WORLD_WIDTH * 0.5;
    } else {
      this.x = clamp(this.x, halfW, WORLD_WIDTH - halfW);
    }

    if (halfH * 2 >= WORLD_HEIGHT) {
      this.y = WORLD_HEIGHT * 0.5;
    } else {
      this.y = clamp(this.y, halfH, WORLD_HEIGHT - halfH);
    }
  }
}
