import { Container, Graphics } from 'pixi.js';

export interface Point {
  x: number;
  y: number;
}

export interface MarchRoute {
  /** Where the army is right now, which may be partway down a road. */
  from: Point;
  /** Seats of the counties still to be crossed, the destination last. */
  hops: Point[];
  color: number;
  /** The selected army's road is drawn boldest, so it reads at a glance. */
  emphasis: boolean;
}

const LINE_WIDTH = 0.5;
const DASH = 1.6;
const GAP = 1.1;

/**
 * The roads armies are taking. A march to a distant county is worth nothing
 * to the player if they can't see which way it went — this draws the route as
 * a dashed line through every county seat on the way, with the destination
 * ringed.
 *
 * It also draws the road an order *would* take, so hovering a far-off county
 * with an army in hand shows the march before you commit to it.
 */
export class MarchPathLayer {
  readonly container = new Container();
  private readonly routes = new Graphics();
  private readonly preview = new Graphics();

  constructor() {
    this.container.addChild(this.routes);
    this.container.addChild(this.preview);
    this.container.eventMode = 'none';
  }

  setRoutes(routes: MarchRoute[]): void {
    this.routes.clear();
    for (const route of routes) this.draw(this.routes, route);
  }

  /** The road a pending order would take, or nothing when there is no way there. */
  setPreview(route: MarchRoute | undefined, reachable: boolean): void {
    this.preview.clear();
    if (!route) return;
    this.draw(this.preview, route, reachable ? 0.85 : 0.4, !reachable);
  }

  private draw(graphics: Graphics, route: MarchRoute, alpha = 1, barred = false): void {
    const points = [route.from, ...route.hops];
    if (points.length < 2) return;

    const width = LINE_WIDTH * (route.emphasis ? 1.6 : 1);
    const color = barred ? 0xd05a4a : route.color;

    for (let i = 0; i < points.length - 1; i++) {
      this.dashedSegment(graphics, points[i], points[i + 1], width);
    }
    graphics.stroke({ color, alpha: alpha * (route.emphasis ? 0.95 : 0.55), width, cap: 'round' });

    // A ring on the destination, so a long road still has an obvious end.
    const end = points[points.length - 1];
    graphics
      .circle(end.x, end.y, width * 3.4)
      .stroke({ color, alpha: alpha * 0.9, width });

    // Waypoints, so it's clear the army is passing through and not stopping.
    for (let i = 1; i < points.length - 1; i++) {
      graphics.circle(points[i].x, points[i].y, width * 1.1).fill({ color, alpha: alpha * 0.7 });
    }
  }

  /**
   * Dashes are drawn by hand rather than with a line style: it keeps the road
   * visually distinct from a border at any zoom, and the dash length stays in
   * world units so it doesn't crawl when the map is scaled.
   */
  private dashedSegment(graphics: Graphics, a: Point, b: Point, width: number): void {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 0.001) return;

    const step = (DASH + GAP) * Math.max(1, width / LINE_WIDTH);
    const dash = DASH * Math.max(1, width / LINE_WIDTH);
    const ux = dx / length;
    const uy = dy / length;

    for (let travelled = 0; travelled < length; travelled += step) {
      const end = Math.min(length, travelled + dash);
      graphics.moveTo(a.x + ux * travelled, a.y + uy * travelled);
      graphics.lineTo(a.x + ux * end, a.y + uy * end);
    }
  }

  clear(): void {
    this.routes.clear();
    this.preview.clear();
  }
}
