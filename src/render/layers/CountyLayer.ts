import { BufferImageSource, Sprite, Texture } from 'pixi.js';
import { NO_COUNTY } from '../../sim/realm/CountyMap';
import { UNCLAIMED } from '../../sim/realm/Realm';

/** Held land is tinted, not painted over, so terrain still reads underneath. */
const HELD_ALPHA = 170;

/** County borders are drawn solid and brightened — this is what makes it a political map. */
const BORDER_ALPHA = 255;
const OWNED_BORDER_LIGHTEN = 0.45;

/** Unclaimed counties still get a faint outline, so the parcels are visible from the start. */
const UNCLAIMED_BORDER = { r: 232, g: 226, b: 208, a: 78 };

/** How long a county glows after changing hands. */
const CAPTURE_FLASH_MS = 900;
const FLASH_UPDATE_MS = 60;

/**
 * Paints the political map: every county filled in its holder's colour with a
 * bright outline, and the parcel borders always visible even on land nobody
 * holds. Drawn per-pixel into one texture because at this scale a sprite per
 * county would be thousands of draw calls.
 */
export class CountyLayer {
  readonly sprite: Sprite;
  private readonly rgba: Uint8Array;
  private readonly source: BufferImageSource;
  private readonly ids: Uint16Array;
  /** Tiles belonging to each county, so repainting one is O(its size). */
  private readonly tilesByCounty = new Map<number, number[]>();
  /** Tiles on a county's edge — the only ones that need border treatment. */
  private readonly edgeTiles = new Set<number>();
  private readonly owners = new Map<number, number>();
  private readonly colors = new Map<number, number>();
  private readonly flashing = new Map<number, number>();
  private dirty = false;
  private sinceFlash = 0;

  constructor(width: number, height: number, ids: Uint16Array) {
    this.ids = ids;
    this.rgba = new Uint8Array(width * height * 4);
    this.source = new BufferImageSource({
      resource: this.rgba,
      width,
      height,
      format: 'rgba8unorm',
      scaleMode: 'nearest',
    });
    this.sprite = new Sprite(new Texture({ source: this.source }));

    for (let tile = 0; tile < ids.length; tile++) {
      const id = ids[tile];
      if (id === NO_COUNTY) continue;

      let tiles = this.tilesByCounty.get(id);
      if (!tiles) {
        tiles = [];
        this.tilesByCounty.set(id, tiles);
      }
      tiles.push(tile);

      const x = tile % width;
      const y = (tile - x) / width;
      const differs =
        (x > 0 && ids[tile - 1] !== id) ||
        (x < width - 1 && ids[tile + 1] !== id) ||
        (y > 0 && ids[tile - width] !== id) ||
        (y < height - 1 && ids[tile + width] !== id);
      if (differs) this.edgeTiles.add(tile);
    }

    for (const id of this.tilesByCounty.keys()) this.paintCounty(id);
    this.upload();
  }

  setOwner(countyId: number, owner: number, colorHex: number, flash = true): void {
    if (owner !== UNCLAIMED) this.colors.set(owner, colorHex);
    const previous = this.owners.get(countyId);
    this.owners.set(countyId, owner);

    if (flash && previous !== owner) this.flashing.set(countyId, CAPTURE_FLASH_MS);
    this.paintCounty(countyId);
    this.dirty = true;
  }

  /** Fades capture glows. Only the counties still lit are repainted. */
  render(deltaMs: number): void {
    if (this.flashing.size > 0) {
      this.sinceFlash += deltaMs;
      if (this.sinceFlash >= FLASH_UPDATE_MS) {
        const step = this.sinceFlash;
        this.sinceFlash = 0;
        for (const [countyId, remaining] of this.flashing) {
          const left = remaining - step;
          if (left <= 0) this.flashing.delete(countyId);
          else this.flashing.set(countyId, left);
          this.paintCounty(countyId);
        }
        this.dirty = true;
      }
    }
    if (this.dirty) this.upload();
  }

  private upload(): void {
    this.source.update();
    this.dirty = false;
  }

  private paintCounty(countyId: number): void {
    const tiles = this.tilesByCounty.get(countyId);
    if (!tiles) return;

    const owner = this.owners.get(countyId) ?? UNCLAIMED;
    const glow = ((this.flashing.get(countyId) ?? 0) / CAPTURE_FLASH_MS) * 0.8;

    if (owner === UNCLAIMED && glow <= 0) {
      // Nobody holds it: show only the parcel outline, so the map reads as
      // divided land rather than an empty continent.
      for (const tile of tiles) {
        const offset = tile * 4;
        if (this.edgeTiles.has(tile)) {
          this.rgba[offset] = UNCLAIMED_BORDER.r;
          this.rgba[offset + 1] = UNCLAIMED_BORDER.g;
          this.rgba[offset + 2] = UNCLAIMED_BORDER.b;
          this.rgba[offset + 3] = UNCLAIMED_BORDER.a;
        } else {
          this.rgba.fill(0, offset, offset + 4);
        }
      }
      return;
    }

    const color = this.colors.get(owner) ?? 0xffffff;
    const baseR = (color >> 16) & 0xff;
    const baseG = (color >> 8) & 0xff;
    const baseB = color & 0xff;

    for (const tile of tiles) {
      const offset = tile * 4;
      const edge = this.edgeTiles.has(tile);

      let r = baseR;
      let g = baseG;
      let b = baseB;
      if (edge) {
        r += (255 - r) * OWNED_BORDER_LIGHTEN;
        g += (255 - g) * OWNED_BORDER_LIGHTEN;
        b += (255 - b) * OWNED_BORDER_LIGHTEN;
      }
      if (glow > 0) {
        r += (255 - r) * glow;
        g += (255 - g) * glow;
        b += (255 - b) * glow;
      }

      this.rgba[offset] = r;
      this.rgba[offset + 1] = g;
      this.rgba[offset + 2] = b;
      this.rgba[offset + 3] = edge || glow > 0 ? BORDER_ALPHA : HELD_ALPHA;
    }
  }

  /** Highlights the county under the cursor or selection. */
  countyAt(tile: number): number | undefined {
    const id = this.ids[tile];
    return id === NO_COUNTY ? undefined : id;
  }
}
