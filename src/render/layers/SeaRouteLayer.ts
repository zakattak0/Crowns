import { Container, Graphics } from 'pixi.js';
import type { CountyMap } from '../../sim/realm/CountyMap';

const DASH = 1.1;
const GAP = 1.0;
const WIDTH = 0.45;
const COLOR = 0xdce8f2;

/**
 * The straits armies can cross. Drawn permanently, as a dotted line from one
 * shore to the other, because a crossing an army can make is a fact about the
 * map and the player has to be able to see it without trying it: Sicily to the
 * toe of Italy, Dover to Calais, Ireland to Scotland.
 *
 * The line runs between the real shore tiles rather than the two county seats,
 * so it sits on the water where the crossing actually is.
 */
export class SeaRouteLayer {
  readonly container = new Container();
  private readonly lines = new Graphics();

  constructor(map: CountyMap) {
    this.container.addChild(this.lines);
    this.container.eventMode = 'none';
    this.draw(map);
  }

  private draw(map: CountyMap): void {
    this.lines.clear();

    for (const crossing of map.crossings) {
      const from = this.pointOf(map, crossing.fromTile);
      const to = this.pointOf(map, crossing.toTile);
      this.dashed(from, to);
    }
    this.lines.stroke({ color: COLOR, alpha: 0.55, width: WIDTH, cap: 'round' });

    // A pip on each shore, so it reads as a landing place rather than a line
    // that happens to end there.
    for (const crossing of map.crossings) {
      for (const tile of [crossing.fromTile, crossing.toTile]) {
        const point = this.pointOf(map, tile);
        this.lines.circle(point.x, point.y, WIDTH * 1.5).fill({ color: COLOR, alpha: 0.7 });
      }
    }
  }

  private pointOf(map: CountyMap, tile: number): { x: number; y: number } {
    const x = tile % map.width;
    return { x: x + 0.5, y: Math.floor(tile / map.width) + 0.5 };
  }

  private dashed(a: { x: number; y: number }, b: { x: number; y: number }): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.001) return;

    const ux = dx / length;
    const uy = dy / length;
    for (let travelled = 0; travelled < length; travelled += DASH + GAP) {
      const end = Math.min(length, travelled + DASH);
      this.lines.moveTo(a.x + ux * travelled, a.y + uy * travelled);
      this.lines.lineTo(a.x + ux * end, a.y + uy * end);
    }
  }
}
