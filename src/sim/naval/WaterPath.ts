import { isLand, type TileMap } from '../TileMap';

/**
 * Ceiling on tiles examined per search. A route across an ocean is cheap to
 * find; proving that *no* route exists means exhausting every reachable body
 * of water, which on a world map is millions of tiles. Capping the search
 * turns "there's no way there" into a fast answer instead of a frozen tick.
 */
const MAX_EXPLORED = 40_000;

/** Diagonal moves cost their true length, so paths look like real sea lanes. */
const STRAIGHT_COST = 1;
const DIAGONAL_COST = Math.SQRT2;

const OFFSETS: Array<[number, number, number]> = [
  [0, -1, STRAIGHT_COST],
  [1, 0, STRAIGHT_COST],
  [0, 1, STRAIGHT_COST],
  [-1, 0, STRAIGHT_COST],
  [1, -1, DIAGONAL_COST],
  [1, 1, DIAGONAL_COST],
  [-1, 1, DIAGONAL_COST],
  [-1, -1, DIAGONAL_COST],
];

/**
 * A* over open water between two coastal land tiles. Returns the sequence of
 * water tiles a ship sails through, excluding the land at either end.
 *
 * Ships have to follow this rather than a straight line -- otherwise a fleet
 * "sails" straight over a continent, which is both nonsense and a way to
 * bypass the land war entirely.
 */
export function findWaterPath(
  map: TileMap,
  fromLand: number,
  toLand: number,
  reach = 1,
): number[] | undefined {
  const startTiles = waterNeighbors(map, fromLand, reach);
  if (startTiles.length === 0) return undefined;

  const goalTiles = new Set(waterNeighbors(map, toLand, reach));
  if (goalTiles.size === 0) return undefined;

  // Already touching the same water: a one-hop hop across a strait.
  for (const start of startTiles) {
    if (goalTiles.has(start)) return [start];
  }

  const goal = map.coordsOf(toLand);
  const cameFrom = new Map<number, number>();
  const gScore = new Map<number, number>();
  const open = new MinHeap();

  for (const start of startTiles) {
    gScore.set(start, 0);
    open.push(start, heuristic(map, start, goal));
  }

  let explored = 0;
  while (open.size > 0 && explored < MAX_EXPLORED) {
    const current = open.pop()!;
    explored++;

    if (goalTiles.has(current)) return reconstruct(cameFrom, current);

    const currentG = gScore.get(current)!;
    const { x, y } = map.coordsOf(current);

    for (const [dx, dy, stepCost] of OFFSETS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!map.isInBounds(nx, ny)) continue;

      const neighbor = map.index(nx, ny);
      if (isLand(map.terrain[neighbor])) continue;

      const tentative = currentG + stepCost;
      const known = gScore.get(neighbor);
      if (known !== undefined && known <= tentative) continue;

      gScore.set(neighbor, tentative);
      cameFrom.set(neighbor, current);
      open.push(neighbor, tentative + heuristic(map, neighbor, goal));
    }
  }

  return undefined;
}

/** Octile distance — admissible for 8-way movement, so A* stays optimal. */
function heuristic(map: TileMap, tile: number, goal: { x: number; y: number }): number {
  const { x, y } = map.coordsOf(tile);
  const dx = Math.abs(x - goal.x);
  const dy = Math.abs(y - goal.y);
  return Math.max(dx, dy) + (DIAGONAL_COST - 1) * Math.min(dx, dy);
}

function reconstruct(cameFrom: Map<number, number>, end: number): number[] {
  const path = [end];
  let current = end;
  while (cameFrom.has(current)) {
    current = cameFrom.get(current)!;
    path.push(current);
  }
  return path.reverse();
}

/**
 * Water a ship can cast off from or moor at, within `reach` tiles of a land
 * tile. Reach matters for buildings: a port's footprint is wide enough that
 * its *centre* sits several tiles inland even when its quay is on the water,
 * so pathing from the centre alone finds no sea at all.
 */
export function waterNeighbors(map: TileMap, tile: number, reach = 1): number[] {
  const { x, y } = map.coordsOf(tile);
  const result: number[] = [];

  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      if (dx === 0 && dy === 0) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (!map.isInBounds(nx, ny)) continue;
      const neighbor = map.index(nx, ny);
      if (!isLand(map.terrain[neighbor])) result.push(neighbor);
    }
  }
  return result;
}

/** True if a ship could put to sea from this tile at all. */
export function isCoastal(map: TileMap, tile: number): boolean {
  return waterNeighbors(map, tile).length > 0;
}

/** Binary min-heap keyed by f-score. Lazy: a tile may be pushed more than once. */
class MinHeap {
  private readonly tiles: number[] = [];
  private readonly scores: number[] = [];

  get size(): number {
    return this.tiles.length;
  }

  push(tile: number, score: number): void {
    this.tiles.push(tile);
    this.scores.push(score);
    let i = this.tiles.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.scores[parent] <= this.scores[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): number | undefined {
    if (this.tiles.length === 0) return undefined;
    const top = this.tiles[0];
    const lastTile = this.tiles.pop()!;
    const lastScore = this.scores.pop()!;
    if (this.tiles.length > 0) {
      this.tiles[0] = lastTile;
      this.scores[0] = lastScore;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.tiles.length && this.scores[left] < this.scores[smallest]) smallest = left;
        if (right < this.tiles.length && this.scores[right] < this.scores[smallest]) smallest = right;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.tiles[a], this.tiles[b]] = [this.tiles[b], this.tiles[a]];
    [this.scores[a], this.scores[b]] = [this.scores[b], this.scores[a]];
  }
}
