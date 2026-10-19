import { Container, Graphics } from 'pixi.js';
import { isLand } from '../../sim/TileMap';

/** A handful of sparkles scattered anywhere look like noise; this many reads as open water catching the light. */
const MAX_SPARKLES = 500;
const SPARKLE_RADIUS = 0.3;
const SPARKLE_COLOR = 0xbfe3ff;

interface Sparkle {
  graphic: Graphics;
  phase: number;
}

/**
 * A light scatter of points across the open sea that slowly brighten and
 * fade — the plainest way to give a perfectly flat ocean texture some life
 * without repainting the whole terrain bitmap every frame (it's the size of
 * the entire map, nowhere near cheap enough to redraw at 60fps). Deliberately
 * sparse and deterministic: evenly sampled from every ocean tile on the map
 * rather than placed at random, so it looks the same on every load of the
 * same map and never clumps.
 */
export class OceanSparkleLayer {
  readonly container = new Container();
  private readonly sparkles: Sparkle[] = [];
  private elapsedMS = 0;

  constructor(terrain: Uint8Array, width: number) {
    this.container.eventMode = 'none';

    const oceanTiles: number[] = [];
    for (let i = 0; i < terrain.length; i++) {
      if (!isLand(terrain[i])) oceanTiles.push(i);
    }
    if (oceanTiles.length === 0) return;

    const step = Math.max(1, Math.floor(oceanTiles.length / MAX_SPARKLES));
    for (let i = 0; i < oceanTiles.length; i += step) {
      const tile = oceanTiles[i];
      const x = (tile % width) + 0.5;
      const y = Math.floor(tile / width) + 0.5;

      const graphic = new Graphics().circle(0, 0, SPARKLE_RADIUS).fill({ color: SPARKLE_COLOR, alpha: 1 });
      graphic.position.set(x, y);
      graphic.alpha = 0;
      this.container.addChild(graphic);
      this.sparkles.push({ graphic, phase: (x * 6.1 + y * 4.3) % (Math.PI * 2) });
    }
  }

  /** Drives the twinkle — called once a frame from the same ticker every other layer uses. */
  update(deltaMS: number): void {
    if (this.sparkles.length === 0) return;
    this.elapsedMS += deltaMS;
    const t = this.elapsedMS / 1000;

    for (const sparkle of this.sparkles) {
      const pulse = (Math.sin(t * 1.1 + sparkle.phase) + 1) / 2;
      sparkle.graphic.alpha = 0.08 + pulse * 0.34;
    }
  }
}
