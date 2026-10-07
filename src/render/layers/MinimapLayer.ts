import type { CountyMap } from '../../sim/realm/CountyMap';
import { NO_COUNTY } from '../../sim/realm/CountyMap';
import { UNCLAIMED } from '../../sim/realm/Realm';

const MINIMAP_WIDTH = 220;
const MINIMAP_HEIGHT = 160;

/** Unclaimed land and open water, in the minimap's own muted palette. */
const OCEAN = [8, 13, 23] as const;
const UNCLAIMED_LAND = [46, 52, 42] as const;

/** How much a fogged tile is dimmed on the minimap — never fully black, so the shape of the land still reads. */
const FOG_DIM = 0.38;

/**
 * A plain 2D-canvas overview of the whole map — ownership and fog, the same
 * two things `CountyLayer` and `FogLayer` paint on the real map, just
 * resampled down to a handful of pixels per county instead of one per tile.
 * Deliberately not PixiJS: this is a tiny, infrequently-updated bitmap, and
 * a `<canvas>` sitting in a corner of the page is the plainest way to both
 * draw it and hit-test clicks on it.
 */
export class MinimapLayer {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly image: ImageData;
  private readonly map: CountyMap;
  private viewportRect: { x: number; y: number; width: number; height: number } | null = null;

  constructor(map: CountyMap) {
    this.map = map;
    this.canvas = document.createElement('canvas');
    this.canvas.width = MINIMAP_WIDTH;
    this.canvas.height = MINIMAP_HEIGHT;
    this.canvas.className = 'minimap__canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable for the minimap');
    this.ctx = ctx;
    this.image = this.ctx.createImageData(MINIMAP_WIDTH, MINIMAP_HEIGHT);
  }

  /**
   * Repaints the whole thing. `owners` and `colors` are read fresh each
   * call rather than tracked incrementally — this runs once per batch of
   * updates at most, never once per tick, so there's no real cost to just
   * resampling the map outright. `visible` of `null` means debug mode: show
   * everything at full brightness, fog or no fog.
   */
  render(owners: ReadonlyMap<number, number>, colors: ReadonlyMap<number, number>, visible: ReadonlySet<number> | null): void {
    const { width: mapWidth, height: mapHeight, ids } = this.map;
    const data = this.image.data;

    for (let my = 0; my < MINIMAP_HEIGHT; my++) {
      const tileY = Math.min(mapHeight - 1, Math.floor((my / MINIMAP_HEIGHT) * mapHeight));
      for (let mx = 0; mx < MINIMAP_WIDTH; mx++) {
        const tileX = Math.min(mapWidth - 1, Math.floor((mx / MINIMAP_WIDTH) * mapWidth));
        const countyId = ids[tileY * mapWidth + tileX];
        const pixel = (my * MINIMAP_WIDTH + mx) * 4;

        if (countyId === NO_COUNTY) {
          data[pixel] = OCEAN[0];
          data[pixel + 1] = OCEAN[1];
          data[pixel + 2] = OCEAN[2];
          data[pixel + 3] = 255;
          continue;
        }

        const owner = owners.get(countyId) ?? UNCLAIMED;
        let r: number = UNCLAIMED_LAND[0];
        let g: number = UNCLAIMED_LAND[1];
        let b: number = UNCLAIMED_LAND[2];
        if (owner !== UNCLAIMED) {
          const hex = colors.get(owner) ?? 0xffffff;
          r = (hex >> 16) & 0xff;
          g = (hex >> 8) & 0xff;
          b = hex & 0xff;
        }

        const dim = visible === null || visible.has(countyId) ? 1 : FOG_DIM;
        data[pixel] = r * dim;
        data[pixel + 1] = g * dim;
        data[pixel + 2] = b * dim;
        data[pixel + 3] = 255;
      }
    }

    this.paint();
  }

  /**
   * Marks where the camera is actually looking right now, in world
   * coordinates — called far more often than `render()` (every pan and
   * zoom, not just every batch of updates), so it only re-draws the box,
   * never resamples the map underneath it.
   */
  setViewport(bounds: { x: number; y: number; width: number; height: number }): void {
    this.viewportRect = bounds;
    this.paint();
  }

  private paint(): void {
    this.ctx.putImageData(this.image, 0, 0);
    if (!this.viewportRect) return;

    const { x, y, width, height } = this.viewportRect;
    const left = (x / this.map.width) * MINIMAP_WIDTH;
    const top = (y / this.map.height) * MINIMAP_HEIGHT;
    const w = (width / this.map.width) * MINIMAP_WIDTH;
    const h = (height / this.map.height) * MINIMAP_HEIGHT;

    this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    this.ctx.lineWidth = 1.5;
    this.ctx.strokeRect(left, top, w, h);
  }

  /** The point on the real map a click at this canvas-relative position corresponds to. */
  worldAt(canvasX: number, canvasY: number): { x: number; y: number } {
    return {
      x: (canvasX / MINIMAP_WIDTH) * this.map.width,
      y: (canvasY / MINIMAP_HEIGHT) * this.map.height,
    };
  }
}
