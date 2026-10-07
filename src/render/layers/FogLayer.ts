import { BufferImageSource, Sprite, Texture } from 'pixi.js';
import { NO_COUNTY } from '../../sim/realm/CountyMap';

/** Near-opaque rather than fully black, so the coastline underneath still gives some sense of shape. */
const FOG_ALPHA = 232;

/**
 * Darkens every county the player has no eyes on right now — everything but
 * their own territory, a couple of counties around it, and a couple around
 * every army and settler out in the field. Debug mode lifts it entirely.
 *
 * Painted the same per-pixel way `CountyLayer` paints ownership: one big
 * texture repainted county-by-county, because a sprite per county would be
 * thousands of draw calls at this scale. It sits on top of everything else
 * in the scene (including army and settlement markers), so what the fog
 * hides, it actually hides.
 */
export class FogLayer {
  readonly sprite: Sprite;
  private readonly rgba: Uint8Array;
  private readonly source: BufferImageSource;
  private readonly tilesByCounty = new Map<number, number[]>();
  private visible = new Set<number>();
  private enabled = true;

  constructor(width: number, height: number, ids: Uint16Array) {
    this.rgba = new Uint8Array(width * height * 4);
    this.source = new BufferImageSource({
      resource: this.rgba,
      width,
      height,
      format: 'rgba8unorm',
      scaleMode: 'nearest',
    });
    this.sprite = new Sprite(new Texture({ source: this.source }));
    // Fog is purely visual — clicks and hovers pass straight through it to
    // whatever it's covering, the same as every other overlay on the map.
    this.sprite.eventMode = 'none';

    for (let tile = 0; tile < ids.length; tile++) {
      const id = ids[tile];
      if (id === NO_COUNTY) continue;
      let tiles = this.tilesByCounty.get(id);
      if (!tiles) {
        tiles = [];
        this.tilesByCounty.set(id, tiles);
      }
      tiles.push(tile);
    }
    this.paintAll();
  }

  /** Debug mode lifts the fog entirely, so everything can be seen and tested freely. */
  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    this.paintAll();
  }

  /** The counties currently in view — everywhere else goes dark. */
  setVisible(visible: ReadonlySet<number>): void {
    this.visible = new Set(visible);
    this.paintAll();
  }

  private paintAll(): void {
    if (!this.enabled) {
      this.rgba.fill(0);
      this.source.update();
      return;
    }

    for (const [countyId, tiles] of this.tilesByCounty) {
      const alpha = this.visible.has(countyId) ? 0 : FOG_ALPHA;
      for (const tile of tiles) {
        const offset = tile * 4;
        this.rgba[offset] = 5;
        this.rgba[offset + 1] = 7;
        this.rgba[offset + 2] = 11;
        this.rgba[offset + 3] = alpha;
      }
    }
    this.source.update();
  }
}
