import { Container, Graphics, Sprite } from 'pixi.js';
import { emojiTexture } from '../emojiTexture';

const ICON_SCREEN_SIZE = 20;
const MIN_WORLD = 4;
const MAX_WORLD = 24;

interface FleetMarker {
  group: Container;
  icon: Sprite;
  wake: Graphics;
  /** Relative size, so traders stay smaller than troop transports at every zoom. */
  scale: number;
  /** Fading trail of where the ship has been, newest first. */
  trail: Graphics;
  breadcrumbs: Array<{ x: number; y: number; age: number }>;
  color: number;
}

/** How long a wake mark lingers, and how far apart they're dropped. */
const WAKE_LIFETIME_MS = 2600;
const WAKE_SPACING = 1.4;

/** Trade ships ride smaller than troop transports, so the two read apart at a glance. */
const TRADE_SIZE_SCALE = 0.85;

/**
 * Ships crossing open water: troop transports mid-invasion and merchantmen
 * running between ports. Both follow real sea lanes, so watching one tells
 * you where the shipping routes actually are.
 */
export class FleetLayer {
  readonly container = new Container();
  private readonly fleets = new Map<number, FleetMarker>();
  private currentSize = ICON_SCREEN_SIZE;

  launch(fleetId: number, x: number, y: number, ownerColor: number): void {
    this.addShip(fleetId, x, y, ownerColor, '\u{1F6A2}', 1);
  }

  /** A merchantman putting to sea. Keyed separately from war fleets. */
  launchTrader(shipId: number, x: number, y: number, ownerColor: number): void {
    this.addShip(tradeKey(shipId), x, y, ownerColor, '\u{26F5}', TRADE_SIZE_SCALE);
  }

  moveTrader(shipId: number, x: number, y: number): void {
    this.move(tradeKey(shipId), x, y);
  }

  arriveTrader(shipId: number): void {
    this.land(tradeKey(shipId));
  }

  private addShip(key: number, x: number, y: number, ownerColor: number, glyph: string, scale: number): void {
    if (this.fleets.has(key)) return;

    // The trail lives in world space, not under the ship, so it stays put as
    // the ship sails on.
    const trail = new Graphics();
    this.container.addChild(trail);

    const group = new Container();
    group.position.set(x, y);

    const wake = new Graphics().circle(0, 0, 1.6).fill({ color: ownerColor, alpha: 0.5 });
    wake.scale.set(scale);
    group.addChild(wake);

    const icon = new Sprite(emojiTexture(glyph));
    icon.anchor.set(0.5);
    icon.setSize(this.currentSize * scale);
    group.addChild(icon);

    this.container.addChild(group);
    this.fleets.set(key, { group, icon, wake, scale, trail, breadcrumbs: [{ x, y, age: 0 }], color: ownerColor });
  }

  move(fleetId: number, x: number, y: number): void {
    const marker = this.fleets.get(fleetId);
    if (!marker) return;
    marker.group.position.set(x, y);

    // Drop a wake mark once the ship has actually made way.
    const last = marker.breadcrumbs[marker.breadcrumbs.length - 1];
    if (!last || Math.hypot(x - last.x, y - last.y) >= WAKE_SPACING) {
      marker.breadcrumbs.push({ x, y, age: 0 });
    }
  }

  land(fleetId: number): void {
    const marker = this.fleets.get(fleetId);
    if (!marker) return;
    this.fleets.delete(fleetId);
    marker.group.destroy({ children: true });
    marker.trail.destroy();
  }

  /** Ages every wake so it dissipates behind the ships. */
  tick(deltaMs: number): void {
    for (const marker of this.fleets.values()) {
      marker.trail.clear();
      for (let i = marker.breadcrumbs.length - 1; i >= 0; i--) {
        const mark = marker.breadcrumbs[i];
        mark.age += deltaMs;
        if (mark.age >= WAKE_LIFETIME_MS) {
          marker.breadcrumbs.splice(i, 1);
          continue;
        }
        const life = 1 - mark.age / WAKE_LIFETIME_MS;
        marker.trail
          .circle(mark.x, mark.y, this.currentSize * 0.13 * marker.scale * (0.4 + life))
          .fill({ color: marker.color, alpha: life * 0.32 });
      }
    }
  }

  updateForZoom(viewportScale: number): void {
    const size = Math.min(MAX_WORLD, Math.max(MIN_WORLD, ICON_SCREEN_SIZE / viewportScale));
    if (Math.abs(size - this.currentSize) < 0.01) return;
    this.currentSize = size;
    for (const { icon, wake, scale } of this.fleets.values()) {
      icon.setSize(size * scale);
      wake.scale.set((size / 6) * scale);
    }
  }
}

/**
 * Trade ships and war fleets have independent id sequences, so trader keys are
 * offset to keep them from colliding in the same map.
 */
const TRADE_KEY_OFFSET = 1_000_000;
const tradeKey = (shipId: number) => shipId + TRADE_KEY_OFFSET;
