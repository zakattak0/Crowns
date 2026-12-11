import type { CountyMap } from '../../sim/realm/CountyMap';
import { NO_COUNTY } from '../../sim/realm/CountyMap';
import { UNCLAIMED } from '../../sim/realm/Realm';
import { isLand } from '../../sim/TileMap';

const MINIMAP_WIDTH = 220;
const MINIMAP_HEIGHT = 160;

/** Unclaimed land and open water, in the minimap's own muted palette. */
const OCEAN = [8, 13, 23] as const;
const UNCLAIMED_LAND = [46, 52, 42] as const;
/** Land beyond the playable map — another country entirely. Darker and greyer than any land that can be held. */
const FOREIGN_LAND = [30, 31, 30] as const;

/** Never explored at all — flat near-black, darker than any remembered tile can end up after dimming. */
const UNSEEN = [9, 10, 14] as const;

/** How much a remembered-but-not-currently-visible tile is dimmed — never fully black, so the shape of the land still reads. */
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

  /** Raw terrain, to tell land beyond the board apart from open sea; both have no county. */
  private readonly terrain?: Uint8Array;

  constructor(map: CountyMap, terrain?: Uint8Array) {
    this.map = map;
    this.terrain = terrain;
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
   * Repaints the whole thing. `owners` is the *remembered* political map —
   * whoever held a county the last time it was actually in `visible`, not a
   * live reading — the same contract `FogLayer.update` uses, and for the
   * same reason: a rival's gains and losses out of sight are not something
   * the player is owed. A county never in `everSeen` shows flat black, no
   * matter who actually holds it; one that's been seen before but isn't
   * visible right now shows a dimmed version of whoever held it last —
   * black → grey → full colour, the same gradient `FogLayer` paints on the
   * real map. `visible`/`everSeen` of `null` means debug mode: show
   * everything at full brightness, fog or no fog.
   */
  render(
    owners: ReadonlyMap<number, number>,
    colors: ReadonlyMap<number, number>,
    visible: ReadonlySet<number> | null,
    everSeen: ReadonlySet<number> | null,
  ): void {
    const { width: mapWidth, height: mapHeight, ids } = this.map;
    const data = this.image.data;

    for (let my = 0; my < MINIMAP_HEIGHT; my++) {
      const tileY = Math.min(mapHeight - 1, Math.floor((my / MINIMAP_HEIGHT) * mapHeight));
      for (let mx = 0; mx < MINIMAP_WIDTH; mx++) {
        const tileX = Math.min(mapWidth - 1, Math.floor((mx / MINIMAP_WIDTH) * mapWidth));
        const countyId = ids[tileY * mapWidth + tileX];
        const pixel = (my * MINIMAP_WIDTH + mx) * 4;

        if (countyId === NO_COUNTY) {
          const shade = this.terrain && isLand(this.terrain[tileY * mapWidth + tileX]) ? FOREIGN_LAND : OCEAN;
          data[pixel] = shade[0];
          data[pixel + 1] = shade[1];
          data[pixel + 2] = shade[2];
          data[pixel + 3] = 255;
          continue;
        }

        const known = everSeen === null || everSeen.has(countyId);
        if (!known) {
          // Never explored — flat black, same as the real map's own fog.
          // Deliberately *not* run through the dim multiplier below: that
          // only ever darkens a colour, and a bright kingdom's colour
          // dimmed by FOG_DIM can still come out lighter than this, which
          // would invert the black → grey → full-colour gradient the fog
          // is supposed to read as.
          data[pixel] = UNSEEN[0];
          data[pixel + 1] = UNSEEN[1];
          data[pixel + 2] = UNSEEN[2];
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

    // The camera can look out over the paper round the map; the box shows
    // only the part of it that is map.
    const x = Math.max(0, this.viewportRect.x);
    const y = Math.max(0, this.viewportRect.y);
    const width = Math.min(this.map.width, this.viewportRect.x + this.viewportRect.width) - x;
    const height = Math.min(this.map.height, this.viewportRect.y + this.viewportRect.height) - y;
    if (width <= 0 || height <= 0) return;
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
