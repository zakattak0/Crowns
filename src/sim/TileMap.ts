export const Terrain = {
  Void: 0,
  Ocean: 1,
  Plains: 2,
  Highland: 3,
  Mountain: 4,
} as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];

/** Any terrain a nation can own. Ocean/Void are permanently unclaimable. */
export function isLand(terrain: number): boolean {
  return terrain >= Terrain.Plains;
}

/**
 * Troop cost multiplier to capture each terrain type. Mountains are natural
 * chokepoints -- expensive to push through, which is what makes them read as
 * borders rather than decoration.
 */
export const TERRAIN_COST_MULTIPLIER: Record<number, number> = {
  [Terrain.Plains]: 1,
  [Terrain.Highland]: 1.8,
  [Terrain.Mountain]: 3.5,
};

export class TileMap {
  readonly width: number;
  readonly height: number;
  readonly terrain: Uint8Array;

  constructor(width: number, height: number, terrain?: Uint8Array) {
    this.width = width;
    this.height = height;
    this.terrain = terrain ?? new Uint8Array(width * height);
  }

  index(x: number, y: number): number {
    return y * this.width + x;
  }

  coordsOf(index: number): { x: number; y: number } {
    return { x: index % this.width, y: Math.floor(index / this.width) };
  }

  isInBounds(x: number, y: number): boolean {
    return x >= 0 && x < this.width && y >= 0 && y < this.height;
  }

  terrainAt(x: number, y: number): Terrain {
    return this.terrain[this.index(x, y)] as Terrain;
  }

  isLandAt(index: number): boolean {
    return isLand(this.terrain[index]);
  }

  /** 4-connected neighbor tile indices, omitting any that fall outside the grid. */
  neighbors4(index: number): number[] {
    const { x, y } = this.coordsOf(index);
    const result: number[] = [];
    const offsets = [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ];
    for (const [dx, dy] of offsets) {
      const nx = x + dx;
      const ny = y + dy;
      if (this.isInBounds(nx, ny)) result.push(this.index(nx, ny));
    }
    return result;
  }
}
