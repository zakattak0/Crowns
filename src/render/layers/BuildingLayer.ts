import { AnimatedSprite, Container, Graphics, Text } from 'pixi.js';
import { BUILDING_DEFINITIONS, type BuildingType } from '../../sim/economy/BuildingType';
import { BOX_CENTRE_ANCHOR, BOX_HEIGHT_FRACTION, buildingAnimation } from '../art/buildingSprites';

/** Screen-space icon size in CSS pixels, held roughly constant across zoom levels. */
const ICON_SCREEN_SIZE = 26;
const MIN_WORLD_SIZE = 4;
const MAX_WORLD_SIZE = 30;
const LABEL_SCREEN_SIZE = 12;
/** Duration of the construction raise-up. */
const RAISE_MS = 420;
const LABEL_BASE_FONT = 32;

interface PlacedBuilding {
  group: Container;
  icon: AnimatedSprite;
  label?: Text;
  tile: number;
  /** Footprint width in tiles, so the plate matches what the sim reserved. */
  footprintSize: number;
}

/**
 * Draws each building as its real multi-tile footprint (a plate showing the
 * ground it occupies) with an animated pixel-art sprite on top, plus a name
 * label for Cities. The sprite's structure is sized to sit inside the
 * footprint; only its effects -- chimney smoke, a beacon -- are allowed to
 * bleed past the top edge.
 */
export class BuildingLayer {
  readonly container = new Container();
  private readonly byTile = new Map<number, PlacedBuilding>();
  /** Buildings still playing their raise-up, keyed by tile. */
  private readonly animating = new Map<number, (deltaMs: number) => void>();
  private currentIconSize = ICON_SCREEN_SIZE;
  private currentLabelSize = LABEL_SCREEN_SIZE;

  addBuilding(tileX: number, tileY: number, tile: number, type: BuildingType, ownerColor: number, name?: string): void {
    const definition = BUILDING_DEFINITIONS[type];
    const footprintSize = definition.footprintRadius * 2 + 1;

    const group = new Container();
    group.position.set(tileX + 0.5, tileY + 0.5);

    const half = footprintSize / 2;
    const plate = new Graphics()
      .rect(-half, -half, footprintSize, footprintSize)
      .fill({ color: 0x0a1420, alpha: 0.45 })
      .stroke({ width: Math.max(0.3, footprintSize * 0.08), color: ownerColor, alpha: 0.95 });
    group.addChild(plate);

    const animation = buildingAnimation(type);
    const icon = new AnimatedSprite(animation.frames);
    icon.animationSpeed = animation.speed;
    // Stagger start frames so a row of identical buildings doesn't puff in lockstep.
    icon.currentFrame = tile % animation.frames.length;
    icon.anchor.set(0.5, BOX_CENTRE_ANCHOR);
    icon.play();
    group.addChild(icon);

    const placed: PlacedBuilding = { group, icon, tile, footprintSize };
    this.sizeIcon(placed);

    // A building that simply appears reads as a UI change; a short raise-up
    // with a dust ring reads as construction.
    this.raise(placed, footprintSize);

    if (definition.nameable) {
      const label = new Text({
        text: name ?? '',
        style: {
          fill: 0xffffff,
          fontSize: LABEL_BASE_FONT,
          fontWeight: '600',
          stroke: { color: 0x0a1420, width: 6 },
        },
      });
      label.anchor.set(0.5, 0);
      label.position.set(0, half + 0.4);
      label.scale.set(this.currentLabelSize / LABEL_BASE_FONT);
      group.addChild(label);
      placed.label = label;
    }

    this.container.addChild(group);
    this.byTile.set(tile, placed);
  }

  /** Brief scale-in plus an expanding dust ring, so a new building lands. */
  private raise(placed: PlacedBuilding, footprintSize: number): void {
    const dust = new Graphics();
    placed.group.addChildAt(dust, 0);

    let elapsed = 0;
    const step = (deltaMs: number) => {
      elapsed += deltaMs;
      const t = Math.min(1, elapsed / RAISE_MS);

      // Overshoot slightly then settle, so it lands with weight.
      const eased = 1 - Math.pow(1 - t, 3);
      const overshoot = Math.sin(t * Math.PI) * 0.12;
      placed.group.scale.set(0.55 + eased * 0.45 + overshoot);

      dust
        .clear()
        .circle(0, 0, footprintSize * (0.4 + t * 0.85))
        .stroke({ width: footprintSize * 0.09 * (1 - t), color: 0xd8c9a8, alpha: (1 - t) * 0.7 });

      if (t >= 1) {
        placed.group.scale.set(1);
        dust.destroy();
        this.animating.delete(placed.tile);
      }
    };
    this.animating.set(placed.tile, step);
  }

  /** Drives the raise-up animations. Call once per frame. */
  tick(deltaMs: number): void {
    for (const step of [...this.animating.values()]) step(deltaMs);
  }

  renameBuilding(tile: number, name: string): void {
    const label = this.byTile.get(tile)?.label;
    if (label) label.text = name;
  }

  removeBuilding(tile: number): void {
    const building = this.byTile.get(tile);
    if (!building) return;
    this.byTile.delete(tile);
    this.animating.delete(tile);
    building.group.destroy({ children: true });
  }

  /** Call when the camera zoom changes so icons and labels keep a stable on-screen size. */
  updateForZoom(viewportScale: number): void {
    const size = Math.min(MAX_WORLD_SIZE, Math.max(MIN_WORLD_SIZE, ICON_SCREEN_SIZE / viewportScale));
    if (Math.abs(size - this.currentIconSize) < 0.01) return;
    this.currentIconSize = size;
    this.currentLabelSize = Math.min(MAX_WORLD_SIZE, Math.max(MIN_WORLD_SIZE, LABEL_SCREEN_SIZE / viewportScale));

    for (const placed of this.byTile.values()) {
      this.sizeIcon(placed);
      placed.label?.scale.set(this.currentLabelSize / LABEL_BASE_FONT);
    }
  }

  /**
   * Sizes the sprite so its *box* -- the structure, not the bleed rows -- is
   * never much wider than the footprint the sim reserved for it.
   */
  private sizeIcon(placed: PlacedBuilding): void {
    const boxSize = Math.min(this.currentIconSize, placed.footprintSize * 1.25);
    placed.icon.width = boxSize;
    placed.icon.height = boxSize / BOX_HEIGHT_FRACTION;
  }
}
