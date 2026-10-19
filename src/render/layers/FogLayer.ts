import { BufferImageSource, Sprite, Texture } from 'pixi.js';
import { NO_COUNTY } from '../../sim/realm/CountyMap';
import { UNCLAIMED } from '../../sim/realm/Realm';

/** Near-opaque rather than fully black, so the coastline underneath still gives some sense of shape, in both fogged states. */
const FOG_ALPHA = 232;

/** Never explored at all — no territory colour to remember, just the dark. */
const UNSEEN_COLOR = { r: 5, g: 7, b: 11 };

/** Muted stand-in for unclaimed ground remembered from an earlier look — close to `MinimapLayer`'s own, so the two agree. */
const REMEMBERED_UNCLAIMED = { r: 24, g: 27, b: 21 };

/** How far a remembered owner's colour is pulled toward grey — a hint of whose it was, not a live reading of it. */
const REMEMBERED_GRAY_MIX = 0.55;
/** Remembered ground is dimmer still, on top of the grey mix, so it never gets mistaken for something currently in view. */
const REMEMBERED_DARKEN = 0.5;

/**
 * Three states, not two: never explored (black — there has never been
 * anything to show), explored but not watched right now (a grey, muted
 * version of whoever held it the last time it *was* watched — memory, not
 * the live truth), and currently visible (no fog at all). Debug mode lifts
 * it entirely.
 *
 * Painted the same per-pixel way `CountyLayer` paints ownership: one big
 * texture repainted county-by-county, because a sprite per county would be
 * thousands of draw calls at this scale. It sits on top of everything else
 * in the scene (including army and settlement markers), so what the fog
 * hides, it actually hides — the remembered state is opaque for exactly
 * this reason: a live army marker sitting under a "remembered" county would
 * otherwise leak exactly the current position the player isn't meant to see.
 */
export class FogLayer {
  readonly sprite: Sprite;
  private readonly rgba: Uint8Array;
  private readonly source: BufferImageSource;
  private readonly tilesByCounty = new Map<number, number[]>();
  private visible: ReadonlySet<number> = new Set();
  private everSeen: ReadonlySet<number> = new Set();
  private owners: ReadonlyMap<number, number> = new Map();
  private colors: ReadonlyMap<number, number> = new Map();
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

  /**
   * `visible` is what's in view right now; `everSeen` is every county that
   * has ever been, including right now — strictly a superset. `owners` and
   * `colors` are the *remembered* political map: whoever `owners` said held
   * a county the last time it was actually in `visible`, frozen there until
   * it comes back into view. Reading `owners`/`colors` fresh off the live
   * game state would defeat the entire point — the caller is the one
   * responsible for only updating its copy while a county is visible.
   */
  update(
    visible: ReadonlySet<number>,
    everSeen: ReadonlySet<number>,
    owners: ReadonlyMap<number, number>,
    colors: ReadonlyMap<number, number>,
  ): void {
    this.visible = visible;
    this.everSeen = everSeen;
    this.owners = owners;
    this.colors = colors;
    this.paintAll();
  }

  private paintAll(): void {
    if (!this.enabled) {
      this.rgba.fill(0);
      this.source.update();
      return;
    }

    for (const [countyId, tiles] of this.tilesByCounty) {
      let r: number = UNSEEN_COLOR.r;
      let g: number = UNSEEN_COLOR.g;
      let b: number = UNSEEN_COLOR.b;
      let alpha = FOG_ALPHA;

      if (this.visible.has(countyId)) {
        alpha = 0;
      } else if (this.everSeen.has(countyId)) {
        const owner = this.owners.get(countyId);
        let cr: number = REMEMBERED_UNCLAIMED.r;
        let cg: number = REMEMBERED_UNCLAIMED.g;
        let cb: number = REMEMBERED_UNCLAIMED.b;
        if (owner !== undefined && owner !== UNCLAIMED) {
          const hex = this.colors.get(owner) ?? 0xffffff;
          cr = (hex >> 16) & 0xff;
          cg = (hex >> 8) & 0xff;
          cb = hex & 0xff;
        }
        const grayLevel = cr * 0.299 + cg * 0.587 + cb * 0.114;
        r = (cr * (1 - REMEMBERED_GRAY_MIX) + grayLevel * REMEMBERED_GRAY_MIX) * REMEMBERED_DARKEN;
        g = (cg * (1 - REMEMBERED_GRAY_MIX) + grayLevel * REMEMBERED_GRAY_MIX) * REMEMBERED_DARKEN;
        b = (cb * (1 - REMEMBERED_GRAY_MIX) + grayLevel * REMEMBERED_GRAY_MIX) * REMEMBERED_DARKEN;
      }

      for (const tile of tiles) {
        const offset = tile * 4;
        this.rgba[offset] = r;
        this.rgba[offset + 1] = g;
        this.rgba[offset + 2] = b;
        this.rgba[offset + 3] = alpha;
      }
    }
    this.source.update();
  }
}
