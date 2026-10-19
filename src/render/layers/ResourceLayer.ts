import { Container, Text } from 'pixi.js';
import type { CountyMap } from '../../sim/realm/CountyMap';
import { CountyResource } from '../../sim/realm/CountyMap';

const RESOURCE_ICON: Record<CountyResource, string> = {
  wheat: '🌾',
};

/** What a Worker's improvement looks like once it's finished — see `buildImprovement` in RealmSimulation.ts. */
const IMPROVEMENT_ICON: Record<'farm' | 'mine', string> = {
  farm: '🚜',
  mine: '⛏️',
};

const BASE_FONT = 24;
// A fixed size in world units — it scales with the map like the terrain and
// county borders do, the same size relative to the territory at any zoom,
// rather than ballooning to a constant screen size the way a unit marker
// does. Big enough to read clearly at a normal zoom (the original 1-unit
// size was too faint to notice at all).
const WORLD_SIZE = 3.4;
const SCALE = WORLD_SIZE / BASE_FONT;

/** How far a glyph sways, bobs and breathes, in world units — a clear, readable hint of life, not a subliminal one. */
const SWAY_AMOUNT = 0.4;
const BOB_AMOUNT = 0.22;
const PULSE_AMOUNT = 0.08;

interface ResourceGlyph {
  text: Text;
  x: number;
  y: number;
  /** A per-glyph phase offset, so a whole field of wheat doesn't sway in lockstep. */
  phase: number;
}

function makeGlyph(container: Container, icon: string, x: number, y: number): ResourceGlyph {
  const text = new Text({ text: icon, style: { fontSize: BASE_FONT } });
  text.anchor.set(0.5, 0.5);
  text.scale.set(SCALE);
  text.position.set(x, y);
  container.addChild(text);
  // Spreading the phase by the glyph's own position (rather than a shared
  // counter) keeps the stagger stable across a restart, with no randomness
  // to seed or reason about.
  return { text, x, y, phase: (x * 7.3 + y * 5.1) % (Math.PI * 2) };
}

function animate(glyph: ResourceGlyph, t: number): void {
  const sway = Math.sin(t * 1.6 + glyph.phase) * SWAY_AMOUNT;
  const bob = Math.cos(t * 2.1 + glyph.phase) * BOB_AMOUNT;
  const pulse = 1 + Math.sin(t * 1.9 + glyph.phase) * PULSE_AMOUNT;
  glyph.text.position.set(glyph.x + sway, glyph.y + bob);
  glyph.text.rotation = sway * 0.12;
  glyph.text.scale.set(SCALE * pulse);
}

/**
 * Ground features: the natural resource a county's map data marks it with
 * (placed once, like the sea crossings, since that never changes), and a
 * Worker's own Farm or Mine once raised there (added and removed as the
 * game actually plays out — see `rural-changed` in RealmSession.ts). Both
 * given a clear, continuous sway so the map reads as alive rather than a
 * static overlay.
 */
export class ResourceLayer {
  readonly container = new Container();
  private readonly glyphs: ResourceGlyph[] = [];
  private readonly improvements = new Map<number, ResourceGlyph>();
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
      this.glyphs.push(makeGlyph(this.container, icon, x, y));
    }
  }

  /** A Worker's Farm or Mine, finished at this county's seat. Replacing one with the other swaps the glyph outright. */
  setImprovement(countyId: number, x: number, y: number, kind: 'farm' | 'mine'): void {
    const existing = this.improvements.get(countyId);
    if (existing) {
      existing.text.destroy();
      this.improvements.delete(countyId);
    }
    // Offset from the seat itself, which a settlement marker (or the
    // county's own name label) may later also want to stand on.
    this.improvements.set(countyId, makeGlyph(this.container, IMPROVEMENT_ICON[kind], x + 1.1, y - 0.9));
  }

  clearImprovement(countyId: number): void {
    const existing = this.improvements.get(countyId);
    if (!existing) return;
    existing.text.destroy();
    this.improvements.delete(countyId);
  }

  /** Drives the sway — called once a frame from the same ticker every other layer uses. */
  update(deltaMS: number): void {
    if (this.glyphs.length === 0 && this.improvements.size === 0) return;
    this.elapsedMS += deltaMS;
    const t = this.elapsedMS / 1000;

    for (const glyph of this.glyphs) animate(glyph, t);
    for (const glyph of this.improvements.values()) animate(glyph, t);
  }
}
