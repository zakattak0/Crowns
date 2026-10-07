import { Container, Text } from 'pixi.js';
import type { CountyMap } from '../../sim/realm/CountyMap';
import { CountyResource } from '../../sim/realm/CountyMap';

const RESOURCE_ICON: Record<CountyResource, string> = {
  wheat: '🌾',
};

const BASE_FONT = 24;
// A fixed size in world units — it scales with the map like the terrain and
// county borders do, the same size relative to the territory at any zoom,
// rather than ballooning to a constant screen size the way a unit marker
// does. Big enough to read clearly at a normal zoom (the original 1-unit
// size was too faint to notice at all).
const WORLD_SIZE = 3.4;
const SCALE = WORLD_SIZE / BASE_FONT;

/** How far a glyph sways and bobs, in world units — a hint of life, not a dance. */
const SWAY_AMOUNT = 0.16;
const BOB_AMOUNT = 0.07;

interface ResourceGlyph {
  text: Text;
  x: number;
  y: number;
  /** A per-glyph phase offset, so a whole field of wheat doesn't sway in lockstep. */
  phase: number;
}

/**
 * A glyph over every county the map itself marks as sitting on good
 * farmland — placed once, like the sea crossings, since a county's resource
 * never changes once the map is generated. Centered on the county's own seat
 * tile, the same point its settlement is anchored to. Given a gentle,
 * continuous sway so the map reads as alive rather than a static overlay.
 */
export class ResourceLayer {
  readonly container = new Container();
  private readonly glyphs: ResourceGlyph[] = [];
  private elapsedMS = 0;

  constructor(map: CountyMap) {
    this.container.eventMode = 'none';

    for (const county of map.counties) {
      if (!county.resource) continue;
      const icon = RESOURCE_ICON[county.resource];
      if (!icon) continue;

      const seat = county.seatTile;
      const x = (seat % map.width) + 0.5;
      const y = Math.floor(seat / map.width) + 0.5;

      const text = new Text({ text: icon, style: { fontSize: BASE_FONT } });
      text.anchor.set(0.5, 0.5);
      text.scale.set(SCALE);
      text.position.set(x, y);
      this.container.addChild(text);
      // Spreading the phase by the glyph's own position (rather than a
      // shared counter) keeps the stagger stable across a restart, with no
      // randomness to seed or reason about.
      this.glyphs.push({ text, x, y, phase: (x * 7.3 + y * 5.1) % (Math.PI * 2) });
    }
  }

  /** Drives the sway — called once a frame from the same ticker every other layer uses. */
  update(deltaMS: number): void {
    if (this.glyphs.length === 0) return;
    this.elapsedMS += deltaMS;
    const t = this.elapsedMS / 1000;

    for (const glyph of this.glyphs) {
      const sway = Math.sin(t * 1.6 + glyph.phase) * SWAY_AMOUNT;
      const bob = Math.cos(t * 2.1 + glyph.phase) * BOB_AMOUNT;
      glyph.text.position.set(glyph.x + sway, glyph.y + bob);
      glyph.text.rotation = sway * 0.12;
    }
  }
}
