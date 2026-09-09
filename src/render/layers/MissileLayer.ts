import { Container, Graphics } from 'pixi.js';

/**
 * How high a warhead climbs, as a fraction of the distance it covers. Real
 * ballistic trajectories are far flatter than this, but a readable arc beats
 * an accurate one: the point is that you can see where it came from and where
 * it's going while there's still time to react.
 */
const ARC_HEIGHT_FRACTION = 0.42;
const MAX_ARC_HEIGHT = 90;

/** Vapour trail: one mark per this many world units flown. */
const TRAIL_SPACING = 1.6;
const TRAIL_FADE_MS = 2200;

interface Missile {
  readonly container: Container;
  body: Graphics;
  trail: Graphics;
  marks: Array<{ x: number; y: number; age: number }>;
  from: { x: number; y: number };
  to: { x: number; y: number };
  color: number;
  /** Drawn position, which is the ground track lifted onto the arc. */
  x: number;
  y: number;
  /** True once it has landed: the warhead is gone, the trail is still fading. */
  spent: boolean;
}

/**
 * Warheads in flight, drawn as an arcing tracer from the silo that fired them
 * to where they'll land. The sim owns the ground track and the progress; the
 * height is purely presentation, so pausing or changing speed can't desync
 * the two.
 */
export class MissileLayer {
  readonly container = new Container();
  private readonly missiles = new Map<number, Missile>();

  launch(missileId: number, from: { x: number; y: number }, to: { x: number; y: number }, color: number): void {
    if (this.missiles.has(missileId)) return;

    const trail = new Graphics();
    this.container.addChild(trail);

    const container = new Container();
    const body = new Graphics();
    container.addChild(body);
    this.container.addChild(container);

    this.missiles.set(missileId, {
      container,
      body,
      trail,
      marks: [],
      from,
      to,
      color,
      x: from.x,
      y: from.y,
      spent: false,
    });
  }

  /** Lifts the sim's ground position onto the arc for this progress. */
  move(missileId: number, groundX: number, groundY: number, progress: number): void {
    const missile = this.missiles.get(missileId);
    if (!missile) return;

    const span = Math.hypot(missile.to.x - missile.from.x, missile.to.y - missile.from.y);
    const height = Math.min(MAX_ARC_HEIGHT, span * ARC_HEIGHT_FRACTION);
    // A parabola peaking at the midpoint: zero at both ends, highest halfway.
    const lift = 4 * progress * (1 - progress) * height;

    missile.x = groundX;
    missile.y = groundY - lift;
    missile.container.position.set(missile.x, missile.y);

    const last = missile.marks[missile.marks.length - 1];
    if (!last || Math.hypot(missile.x - last.x, missile.y - last.y) >= TRAIL_SPACING) {
      missile.marks.push({ x: missile.x, y: missile.y, age: 0 });
    }
  }

  /** Removes the warhead but leaves its trail to fade, so the shot still reads after impact. */
  detonate(missileId: number): void {
    const missile = this.missiles.get(missileId);
    if (!missile || missile.spent) return;
    missile.spent = true;
    missile.container.destroy({ children: true });
  }

  tick(viewportScale: number, deltaMs: number): void {
    const size = Math.max(0.6, Math.min(4, 9 / viewportScale));

    for (const [id, missile] of this.missiles) {
      if (!missile.spent) {
        missile.body
          .clear()
          .circle(0, 0, size)
          .fill({ color: 0xfff0c4 })
          .circle(0, 0, size * 1.9)
          .fill({ color: missile.color, alpha: 0.35 });
      }

      missile.trail.clear();
      let alive = false;
      for (let i = missile.marks.length - 1; i >= 0; i--) {
        const mark = missile.marks[i];
        mark.age += deltaMs;
        if (mark.age >= TRAIL_FADE_MS) {
          missile.marks.splice(i, 1);
          continue;
        }
        alive = true;
        const life = 1 - mark.age / TRAIL_FADE_MS;
        missile.trail.circle(mark.x, mark.y, size * 0.45 * (0.5 + life)).fill({ color: 0xe8ecf1, alpha: life * 0.4 });
      }

      // Once the warhead is gone and its trail has faded, drop the record.
      if (!alive && missile.spent) {
        missile.trail.destroy();
        this.missiles.delete(id);
      }
    }
  }
}
