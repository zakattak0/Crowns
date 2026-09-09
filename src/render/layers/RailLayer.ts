import { Container, Graphics } from 'pixi.js';

/** Sleeper ticks are drawn every few tiles so track reads as rail, not a border. */
const SLEEPER_SPACING = 3;

/**
 * Railways between a nation's factories, cities and ports. Drawn in world
 * units and kept under the buildings, so a well-connected industrial belt is
 * legible as a dense web on the map -- the thing worth defending, and worth
 * taking off someone.
 */
export class RailLayer {
  readonly container = new Container();
  private readonly links = new Map<number, Graphics>();

  add(linkId: number, points: Array<{ x: number; y: number }>, ownerColor: number): void {
    if (this.links.has(linkId) || points.length < 2) return;

    const line = new Graphics();
    // Dark bed first, bright rail on top: it stays visible over any nation colour.
    line.moveTo(points[0].x + 0.5, points[0].y + 0.5);
    for (const point of points.slice(1)) line.lineTo(point.x + 0.5, point.y + 0.5);
    line.stroke({ width: 0.9, color: 0x1b2430, alpha: 0.85 });

    line.moveTo(points[0].x + 0.5, points[0].y + 0.5);
    for (const point of points.slice(1)) line.lineTo(point.x + 0.5, point.y + 0.5);
    line.stroke({ width: 0.35, color: ownerColor, alpha: 0.95 });

    for (let i = 0; i < points.length; i += SLEEPER_SPACING) {
      line.rect(points[i].x + 0.2, points[i].y + 0.2, 0.6, 0.6).fill({ color: 0xe8ecf1, alpha: 0.7 });
    }

    this.container.addChild(line);
    this.links.set(linkId, line);
  }

  remove(linkId: number): void {
    const line = this.links.get(linkId);
    if (!line) return;
    this.links.delete(linkId);
    line.destroy();
  }
}
