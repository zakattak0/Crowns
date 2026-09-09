import { BufferImageSource, Sprite, Texture } from 'pixi.js';
import { NEUTRAL } from '../../sim/Game';

/** Interior fill is translucent so terrain relief stays readable under a nation's colour. */
const INTERIOR_ALPHA = 188;

/** Borders are drawn solid and brightened, which is what makes the map read politically. */
const BORDER_ALPHA = 255;
const BORDER_LIGHTEN = 0.42;

/** How long a freshly taken tile glows, and how hot it starts. */
const CAPTURE_FLASH_MS = 620;
const FLASH_STRENGTH = 0.85;

/**
 * Minimum gap between glow updates. Every repaint re-uploads the whole
 * ownership texture -- several megabytes on a world map -- so stepping the
 * fade at screen refresh rate spends the entire frame budget on GPU transfer.
 * At this cadence the fade still looks smooth and costs a third as much.
 */
const FLASH_UPDATE_MS = 55;

/**
 * Minimum gap between texture uploads. The whole ownership grid goes to the
 * GPU each time -- ~4MB on a world map -- and territory simply does not change
 * fast enough to justify doing that at screen refresh rate.
 */
const UPLOAD_INTERVAL_MS = 33;

/**
 * A transparent-by-default RGBA texture layered above the terrain sprite,
 * painted per-tile as ownership changes arrive from the sim. Batches all
 * writes for a tick and re-uploads once via flush(), rather than per-pixel.
 *
 * Two things are drawn here rather than as sprites, because at this scale
 * they have to be per-pixel: the **national border** (any tile touching a
 * different owner is brightened and made solid, which turns flat colour blobs
 * into a political map), and the **capture flash** (a tile glows white-hot for
 * a moment when it changes hands, so you can see a front moving rather than
 * just noticing the colour later).
 */
export class OwnershipLayer {
  readonly sprite: Sprite;
  private readonly width: number;
  private readonly height: number;
  private readonly rgba: Uint8Array;
  private readonly source: BufferImageSource;
  private readonly owners: Int32Array;
  private readonly colors = new Map<number, number>();
  /** Tile -> milliseconds of glow left. Only these are repainted per frame. */
  private readonly flashing = new Map<number, number>();
  private dirty = false;
  private sinceFlashUpdate = 0;
  private sinceUpload = 0;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.rgba = new Uint8Array(width * height * 4);
    this.owners = new Int32Array(width * height).fill(NEUTRAL);
    this.source = new BufferImageSource({
      resource: this.rgba,
      width,
      height,
      format: 'rgba8unorm',
      scaleMode: 'nearest',
    });
    this.sprite = new Sprite(new Texture({ source: this.source }));
  }

  /**
   * Records a tile's new owner and repaints it — plus its four neighbours,
   * whose border status may have just changed because of it.
   */
  setOwner(tile: number, owner: number, colorHex: number, flash = true): void {
    if (owner !== NEUTRAL) this.colors.set(owner, colorHex);
    const previous = this.owners[tile];
    this.owners[tile] = owner;

    if (flash && owner !== NEUTRAL && previous !== owner) this.flashing.set(tile, CAPTURE_FLASH_MS);

    this.paint(tile);
    for (const neighbor of this.neighbors(tile)) this.paint(neighbor);
    this.dirty = true;
  }

  /** Returns a tile to unowned, e.g. after a nuke. */
  clear(tile: number): void {
    this.setOwner(tile, NEUTRAL, 0, false);
  }

  /** Fades out capture glows. Repaints only the handful of tiles still lit. */
  private tickEffects(deltaMs: number): void {
    if (this.flashing.size === 0) return;

    this.sinceFlashUpdate += deltaMs;
    if (this.sinceFlashUpdate < FLASH_UPDATE_MS) return;
    const step = this.sinceFlashUpdate;
    this.sinceFlashUpdate = 0;

    for (const [tile, remaining] of this.flashing) {
      const left = remaining - step;
      if (left <= 0) this.flashing.delete(tile);
      else this.flashing.set(tile, left);
      this.paint(tile);
    }
    this.dirty = true;
  }

  /**
   * Per-frame upkeep: fade capture glows, then upload at most every
   * UPLOAD_INTERVAL_MS. Single owner of the upload, so nothing else can push
   * the texture to the GPU more often than it's worth.
   */
  render(deltaMs: number): void {
    this.tickEffects(deltaMs);

    this.sinceUpload += deltaMs;
    if (!this.dirty || this.sinceUpload < UPLOAD_INTERVAL_MS) return;
    this.upload();
  }

  /** Forces an immediate upload, for the first paint before the loop starts. */
  flush(): void {
    if (this.dirty) this.upload();
  }

  private upload(): void {
    this.source.update();
    this.dirty = false;
    this.sinceUpload = 0;
  }

  private paint(tile: number): void {
    const offset = tile * 4;
    const owner = this.owners[tile];

    if (owner === NEUTRAL) {
      this.rgba.fill(0, offset, offset + 4);
      return;
    }

    const color = this.colors.get(owner) ?? 0xffffff;
    let r = (color >> 16) & 0xff;
    let g = (color >> 8) & 0xff;
    let b = color & 0xff;

    const border = this.isBorder(tile, owner);
    if (border) {
      r += (255 - r) * BORDER_LIGHTEN;
      g += (255 - g) * BORDER_LIGHTEN;
      b += (255 - b) * BORDER_LIGHTEN;
    }

    // A fresh capture blows out toward white, then settles into its colour.
    const glow = ((this.flashing.get(tile) ?? 0) / CAPTURE_FLASH_MS) * FLASH_STRENGTH;
    if (glow > 0) {
      r += (255 - r) * glow;
      g += (255 - g) * glow;
      b += (255 - b) * glow;
    }

    this.rgba[offset] = r;
    this.rgba[offset + 1] = g;
    this.rgba[offset + 2] = b;
    this.rgba[offset + 3] = border || glow > 0 ? BORDER_ALPHA : INTERIOR_ALPHA;
  }

  /** A tile is on the border when any orthogonal neighbour is someone else's — or off the map. */
  private isBorder(tile: number, owner: number): boolean {
    const x = tile % this.width;
    if (x === 0 || x === this.width - 1) return true;
    if (tile < this.width || tile >= this.width * (this.height - 1)) return true;

    return (
      this.owners[tile - 1] !== owner ||
      this.owners[tile + 1] !== owner ||
      this.owners[tile - this.width] !== owner ||
      this.owners[tile + this.width] !== owner
    );
  }

  private neighbors(tile: number): number[] {
    const x = tile % this.width;
    const result: number[] = [];
    if (x > 0) result.push(tile - 1);
    if (x < this.width - 1) result.push(tile + 1);
    if (tile >= this.width) result.push(tile - this.width);
    if (tile < this.width * (this.height - 1)) result.push(tile + this.width);
    return result;
  }
}
