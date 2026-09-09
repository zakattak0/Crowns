import { Container, Graphics, Text } from 'pixi.js';

const LABEL_SCREEN_SIZE = 15;
const MIN_WORLD = 4;
const MAX_WORLD = 46;

/** How fast the marker slides toward the front's new centre, per second. */
const FOLLOW_RATE = 6;

interface AttackMarker {
  container: Container;
  plate: Graphics;
  bar: Graphics;
  label: Text;
  color: number;
  /** Where the marker is drawn now, eased toward the target so it glides. */
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  force: number;
  initialForce: number;
  /** Last geometry we drew, so an unchanged marker isn't rebuilt every frame. */
  drawnWorld: number;
  drawnRatio: number;
  drawnTroops: number;
}

/**
 * Floating troop counters over every advancing front. This is the readout
 * that makes an attack legible: you commit 20% of your army, see exactly how
 * many troops that was, and watch the number fall as they buy ground -- so
 * running an offensive dry is something you can see coming rather than
 * something you discover when the front stops.
 */
export class AttackOverlayLayer {
  readonly container = new Container();
  private readonly markers = new Map<number, AttackMarker>();

  /** Creates or updates the counter for one attack. */
  update(attackId: number, color: number, x: number, y: number, force: number, initialForce: number): void {
    let marker = this.markers.get(attackId);
    if (!marker) {
      marker = this.create(color, x, y);
      this.markers.set(attackId, marker);
    }
    marker.targetX = x;
    marker.targetY = y;
    marker.force = force;
    marker.initialForce = Math.max(initialForce, force);
  }

  remove(attackId: number): void {
    const marker = this.markers.get(attackId);
    if (!marker) return;
    marker.container.destroy({ children: true });
    this.markers.delete(attackId);
  }

  clear(): void {
    for (const id of [...this.markers.keys()]) this.remove(id);
  }

  private create(color: number, x: number, y: number): AttackMarker {
    const group = new Container();
    group.position.set(x, y);

    const plate = new Graphics();
    group.addChild(plate);

    const bar = new Graphics();
    group.addChild(bar);

    const label = new Text({
      text: '',
      style: { fill: 0xffffff, fontSize: 32, fontWeight: '700', stroke: { color: 0x0a1420, width: 6 } },
    });
    label.anchor.set(0.5, 0.5);
    group.addChild(label);

    this.container.addChild(group);
    return {
      container: group,
      plate,
      bar,
      label,
      color,
      x,
      y,
      targetX: x,
      targetY: y,
      force: 0,
      initialForce: 1,
      drawnWorld: -1,
      drawnRatio: -1,
      drawnTroops: -1,
    };
  }

  /** Eases markers toward their front and keeps them a readable on-screen size. */
  tick(viewportScale: number, deltaMs: number): void {
    const world = clamp(LABEL_SCREEN_SIZE / viewportScale, MIN_WORLD, MAX_WORLD);
    const ease = Math.min(1, (deltaMs / 1000) * FOLLOW_RATE);

    for (const marker of this.markers.values()) {
      marker.x += (marker.targetX - marker.x) * ease;
      marker.y += (marker.targetY - marker.y) * ease;
      // Float above the front's centre: the nation's name is written across
      // the middle of its territory, and the two sitting on the same spot made
      // both unreadable.
      marker.container.position.set(marker.x, marker.y - world * 1.3);

      // Position eases every frame, but the plate, bar and text only need
      // rebuilding when the numbers or the zoom actually move -- and rebuilding
      // Graphics geometry is the expensive part.
      const troops = Math.round(marker.force);
      const remaining = clamp(marker.force / Math.max(marker.initialForce, 1), 0, 1);
      const zoomChanged = Math.abs(world - marker.drawnWorld) > 0.01;
      if (!zoomChanged && troops === marker.drawnTroops && Math.abs(remaining - marker.drawnRatio) < 0.005) {
        continue;
      }
      marker.drawnWorld = world;
      marker.drawnTroops = troops;
      marker.drawnRatio = remaining;

      marker.label.text = `⚔ ${troops.toLocaleString()}`;
      marker.label.scale.set(world / 32);

      const width = world * 2.2;
      const height = world * 0.95;
      marker.plate
        .clear()
        .roundRect(-width / 2, -height / 2, width, height, height * 0.3)
        .fill({ color: 0x0a1420, alpha: 0.78 })
        .stroke({ width: world * 0.06, color: marker.color, alpha: 0.95 });

      // Remaining-strength bar under the count, so a fading push is obvious.
      const barWidth = width * 0.82;
      marker.bar
        .clear()
        .rect(-barWidth / 2, height * 0.34, barWidth, world * 0.11)
        .fill({ color: 0x0a1420, alpha: 0.6 })
        .rect(-barWidth / 2, height * 0.34, barWidth * remaining, world * 0.11)
        .fill({ color: marker.color, alpha: 0.95 });
    }
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
