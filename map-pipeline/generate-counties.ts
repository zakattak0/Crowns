import { isLand } from '../src/sim/TileMap.js';

/** No county id; water and unassigned land use this. */
export const NO_COUNTY = 0xffff;

export interface County {
  id: number;
  /** Tile index of the county's centre of mass — where its settlement sits. */
  seatTile: number;
  tileCount: number;
  /** County ids sharing a border, for army movement and adjacency rules. */
  neighbours: number[];
  /** True when any tile of the county touches water — ports, landings, sieges by sea. */
  coastal: boolean;
}

export interface CountyGrid {
  /** Per-tile county id, NO_COUNTY for water. */
  ids: Uint16Array;
  counties: County[];
}

interface Options {
  /** Roughly how many land tiles each county should hold. */
  targetTilesPerCounty: number;
  seed: number;
  /** Lloyd relaxation passes. Each one evens the sizes out further. */
  relaxations?: number;
}

/**
 * Carves the land into counties: contiguous blocks of tiles that are the
 * game's unit of territory. A kingdom owns counties, not pixels, which is
 * what makes a medieval map readable -- you can see who holds what at a
 * glance, and taking somewhere means taking a *place* rather than nibbling a
 * border.
 *
 * Built as a Voronoi partition grown by multi-source BFS over land only (so
 * no county straddles a sea), then Lloyd-relaxed so the sizes even out. The
 * BFS is what keeps every county a single connected blob.
 */
export function generateCounties(
  terrain: Uint8Array,
  width: number,
  height: number,
  { targetTilesPerCounty, seed, relaxations = 6 }: Options,
): CountyGrid {
  const landTiles: number[] = [];
  for (let i = 0; i < terrain.length; i++) {
    if (isLand(terrain[i])) landTiles.push(i);
  }

  const countyCount = Math.max(1, Math.round(landTiles.length / targetTilesPerCounty));
  let seeds = pickSeeds(landTiles, countyCount, seed, width);
  let ids: Uint16Array<ArrayBuffer> = new Uint16Array(terrain.length).fill(NO_COUNTY);

  for (let pass = 0; pass <= relaxations; pass++) {
    ids = growRegions(terrain, width, height, seeds);
    if (pass === relaxations) break;
    seeds = recentreSeeds(ids, landTiles, seeds.length, width, terrain);
  }

  return { ids, counties: describeCounties(ids, terrain, width, height, seeds.length) };
}

/**
 * Farthest-point sampling: each new seed goes as far as possible from the
 * ones already placed. Cheaper than Poisson-disc and gives an even spread
 * without clumping, which matters because clumped seeds make tiny counties.
 */
function pickSeeds(landTiles: number[], count: number, seed: number, width: number): number[] {
  let state = seed >>> 0;
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };

  const chosen = [landTiles[Math.floor(random() * landTiles.length)]];
  // Sampling every candidate is O(n*k); a fixed sample per pick keeps it fast
  // on a world map without visibly worsening the spread.
  const CANDIDATES = 320;

  // Distance has to be measured on the grid, not on the tile index: two tiles
  // one row apart are adjacent in space but `width` apart as indices, so an
  // index-based metric spreads seeds along rows and clumps them vertically.
  const distanceSquared = (a: number, b: number) => {
    const dx = (a % width) - (b % width);
    const dy = Math.floor(a / width) - Math.floor(b / width);
    return dx * dx + dy * dy;
  };

  while (chosen.length < count) {
    let best = -1;
    let bestDistance = -1;
    for (let i = 0; i < CANDIDATES; i++) {
      const candidate = landTiles[Math.floor(random() * landTiles.length)];
      let nearest = Infinity;
      for (const other of chosen) {
        const d = distanceSquared(candidate, other);
        if (d < nearest) nearest = d;
      }
      if (nearest > bestDistance) {
        bestDistance = nearest;
        best = candidate;
      }
    }
    chosen.push(best);
  }
  return chosen;
}

/** Multi-source BFS over land, so every county comes out connected. */
function growRegions(
  terrain: Uint8Array,
  width: number,
  height: number,
  seeds: number[],
): Uint16Array<ArrayBuffer> {
  const ids = new Uint16Array(terrain.length).fill(NO_COUNTY);
  const queue = new Int32Array(terrain.length);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < seeds.length; i++) {
    ids[seeds[i]] = i;
    queue[tail++] = seeds[i];
  }

  while (head < tail) {
    const tile = queue[head++];
    const id = ids[tile];
    const x = tile % width;
    const y = (tile - x) / width;

    if (x > 0) claim(tile - 1);
    if (x < width - 1) claim(tile + 1);
    if (y > 0) claim(tile - width);
    if (y < height - 1) claim(tile + width);

    function claim(neighbour: number) {
      if (ids[neighbour] !== NO_COUNTY) return;
      if (!isLand(terrain[neighbour])) return;
      ids[neighbour] = id;
      queue[tail++] = neighbour;
    }
  }

  return ids;
}

/** Moves each seed to its region's centre of mass, pulling sizes together. */
function recentreSeeds(
  ids: Uint16Array,
  landTiles: number[],
  count: number,
  width: number,
  terrain: Uint8Array,
): number[] {
  const sumX = new Float64Array(count);
  const sumY = new Float64Array(count);
  const totals = new Int32Array(count);

  for (const tile of landTiles) {
    const id = ids[tile];
    if (id === NO_COUNTY) continue;
    sumX[id] += tile % width;
    sumY[id] += Math.floor(tile / width);
    totals[id]++;
  }

  const seeds: number[] = [];
  for (let id = 0; id < count; id++) {
    if (totals[id] === 0) {
      // A region squeezed out of existence keeps a seed somewhere, or the
      // count drifts and ids stop lining up.
      seeds.push(landTiles[Math.floor((landTiles.length * id) / count)]);
      continue;
    }
    const cx = Math.round(sumX[id] / totals[id]);
    const cy = Math.round(sumY[id] / totals[id]);
    const centre = cy * width + cx;
    // The centre of mass can land in water on a crescent-shaped county; fall
    // back to the nearest tile the county actually holds.
    seeds.push(isLand(terrain[centre]) && ids[centre] === id ? centre : nearestTileOf(ids, id, centre, landTiles, width));
  }
  return seeds;
}

function nearestTileOf(ids: Uint16Array, id: number, near: number, landTiles: number[], width: number): number {
  let best = landTiles[0];
  let bestDistance = Infinity;
  const nx = near % width;
  const ny = Math.floor(near / width);

  for (const tile of landTiles) {
    if (ids[tile] !== id) continue;
    const dx = (tile % width) - nx;
    const dy = Math.floor(tile / width) - ny;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = tile;
    }
  }
  return best;
}

/** Collects per-county facts the game needs: seat, size, neighbours, coastline. */
function describeCounties(
  ids: Uint16Array,
  terrain: Uint8Array,
  width: number,
  height: number,
  count: number,
): County[] {
  const sumX = new Float64Array(count);
  const sumY = new Float64Array(count);
  const totals = new Int32Array(count);
  const coastal = new Uint8Array(count);
  const neighbours: Array<Set<number>> = Array.from({ length: count }, () => new Set<number>());

  for (let tile = 0; tile < ids.length; tile++) {
    const id = ids[tile];
    if (id === NO_COUNTY) continue;

    const x = tile % width;
    const y = (tile - x) / width;
    sumX[id] += x;
    sumY[id] += y;
    totals[id]++;

    const check = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
      const neighbour = ny * width + nx;
      if (!isLand(terrain[neighbour])) {
        coastal[id] = 1;
        return;
      }
      const other = ids[neighbour];
      if (other !== NO_COUNTY && other !== id) neighbours[id].add(other);
    };
    check(x - 1, y);
    check(x + 1, y);
    check(x, y - 1);
    check(x, y + 1);
  }

  const counties: County[] = [];
  for (let id = 0; id < count; id++) {
    if (totals[id] === 0) continue;
    const cx = Math.round(sumX[id] / totals[id]);
    const cy = Math.round(sumY[id] / totals[id]);
    const centre = cy * width + cx;
    counties.push({
      id,
      seatTile: ids[centre] === id ? centre : firstTileOf(ids, id),
      tileCount: totals[id],
      neighbours: [...neighbours[id]].sort((a, b) => a - b),
      coastal: coastal[id] === 1,
    });
  }
  return counties;
}

function firstTileOf(ids: Uint16Array, id: number): number {
  for (let tile = 0; tile < ids.length; tile++) if (ids[tile] === id) return tile;
  return 0;
}
