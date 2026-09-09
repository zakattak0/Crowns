import { Container, Graphics } from 'pixi.js';
import { BUILDING_DEFINITIONS, BUILDING_EDGE_GAP, type BuildingType } from '../../sim/economy/BuildingType';

const VALID_COLOR = 0x4ade80;
const INVALID_COLOR = 0xf87171;

/**
 * Ghost footprint under the cursor while a building is selected. Placement
 * rules -- footprint on your own land, a clear gap from anything else, a coast
 * for ports -- are invisible until you break one, so this draws them: the
 * solid square is the ground the building will occupy, the dashed ring is the
 * clearance it needs, and the colour says whether the click will be accepted.
 */
export class PlacementPreviewLayer {
  readonly container = new Container();
  private readonly footprint = new Graphics();
  private readonly clearance = new Graphics();
  private drawnFor?: string;

  constructor() {
    this.container.addChild(this.clearance);
    this.container.addChild(this.footprint);
    this.container.visible = false;
  }

  hide(): void {
    this.container.visible = false;
    this.drawnFor = undefined;
  }

  /** Positions the ghost on a tile and colours it by whether placement is legal. */
  show(tileX: number, tileY: number, type: BuildingType, placeable: boolean): void {
    const radius = BUILDING_DEFINITIONS[type].footprintRadius;
    const key = `${type}:${placeable}`;

    // Geometry only changes when the building or its verdict does; moving the
    // ghost is just a reposition.
    if (this.drawnFor !== key) {
      this.drawnFor = key;
      const color = placeable ? VALID_COLOR : INVALID_COLOR;
      const size = radius * 2 + 1;
      const half = size / 2;

      this.footprint
        .clear()
        .rect(-half, -half, size, size)
        .fill({ color, alpha: placeable ? 0.28 : 0.22 })
        .stroke({ width: 0.35, color, alpha: 0.95 });

      const clear = radius + BUILDING_EDGE_GAP;
      const clearSize = clear * 2 + 1;
      this.clearance
        .clear()
        .rect(-clearSize / 2, -clearSize / 2, clearSize, clearSize)
        .stroke({ width: 0.2, color, alpha: 0.45 });
    }

    this.container.position.set(tileX + 0.5, tileY + 0.5);
    this.container.visible = true;
  }
}
