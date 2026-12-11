import { Terrain, isLand } from '../src/sim/TileMap.js';
import type { GeoBBox } from './rasterize.js';

/** No county id; water and unassigned land use this. */
export const NO_COUNTY = 0xffff;

/**
 * A patch of unusually good farmland, real geography behind it the same way
 * mountain ranges are — the Po Valley, the Paris Basin, East Anglia. Nothing
 * elaborate: it names a bonus a Worker's improvement draws extra strength
 * from, not a whole second resource-management layer.
 */
export const CountyResource = { Wheat: 'wheat' } as const;
export type CountyResource = (typeof CountyResource)[keyof typeof CountyResource];

export interface County {
  id: number;
  /** Tile index of the county's centre of mass — where its settlement sits. */
  seatTile: number;
  tileCount: number;
  /** County ids sharing a border, for army movement and adjacency rules. */
  neighbours: number[];
  /** True when any tile of the county touches water — ports, landings, sieges by sea. */
  coastal: boolean;
  /** Counties reachable by a short sea crossing rather than overland. */
  seaLinks: number[];
  /** Whatever terrain the majority of the county's tiles actually are. */
  terrain: Exclude<Terrain, typeof Terrain.Void | typeof Terrain.Ocean>;
  /** A farming bonus tied to real fertile ground, if this county sits on any. */
  resource?: CountyResource;
}

/**
 * A narrow water crossing between two counties — Sicily to the toe of Italy,
 * Dover to Calais, Ireland to Scotland. Recorded with the actual shore tiles
 * at each end so the map can draw the crossing where it really is rather than
 * a line between two inland seats.
 */
export interface SeaCrossing {
  a: number;
  b: number;
  /** Shore tile on `a`'s side, and on `b`'s. */
  fromTile: number;
  toTile: number;
  /** Tiles of open water between the two shores. */
  distance: number;
}

/**
 * A pass through an otherwise-impassable mountain range: a direct link
 * between the two counties on either side, with no road through the
 * mountain county itself. Exists purely so the map stays fully connected —
 * mountains block passage, but a mountain range was never meant to cut a
 * kingdom's lands in two forever.
 */
export interface MountainPass {
  a: number;
  b: number;
}

export interface CountyGrid {
  /** Per-tile county id, NO_COUNTY for water. */
  ids: Uint16Array;
  counties: County[];
  crossings: SeaCrossing[];
  mountainPasses: MountainPass[];
}

interface Options {
  /** Roughly how many land tiles each county should hold. */
  targetTilesPerCounty: number;
  seed: number;
  /** Lloyd relaxation passes. Each one evens the sizes out further. */
  relaxations?: number;
  /** Geographic bounds, in lon/lat — needed to place resources by real geography; terrain majority works without it. */
  bbox?: GeoBBox;
  /**
   * Per-tile 1 where counties may be carved, 0 where they may not. Land
   * outside it stays land — drawn as such, and a wall to sea crossings —
   * but belongs to no county, so nobody can ever enter, settle or own it:
   * the neighbouring countries around a one-nation map. Omit to make all
   * land playable.
   */
  playable?: Uint8Array;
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
  { targetTilesPerCounty, seed, relaxations = 6, bbox, playable }: Options,
): CountyGrid {
  const claimable = (tile: number) => isLand(terrain[tile]) && (!playable || playable[tile] === 1);
  const landTiles: number[] = [];
  for (let i = 0; i < terrain.length; i++) {
    if (claimable(i)) landTiles.push(i);
  }

  const countyCount = Math.max(1, Math.round(landTiles.length / targetTilesPerCounty));
  let seeds = pickSeeds(landTiles, countyCount, seed, width);
  let ids: Uint16Array<ArrayBuffer> = new Uint16Array(terrain.length).fill(NO_COUNTY);

  for (let pass = 0; pass <= relaxations; pass++) {
    ids = growRegions(claimable, terrain.length, width, height, seeds);
    if (pass === relaxations) break;
    seeds = recentreSeeds(ids, landTiles, seeds.length, width, terrain);
  }

  const counties = describeCounties(ids, terrain, width, height, seeds.length, bbox);
  const crossings = findSeaCrossings(ids, terrain, width, height, counties);
  const mountainPasses = findMountainPasses(counties, crossings, width);
  return { ids, counties, crossings, mountainPasses };
}

/**
 * Mountains block passage entirely — see `CountyMap`, which drops every link
 * touching a Mountain county from the graph armies actually march on. That is
 * exactly the kind of thing that can silently wall off a whole region behind
 * a range, the way a sea already could before sea crossings existed. This
 * finds whatever the mountains would otherwise cut off and punches a pass
 * through: the shortest link between the two nearest non-mountain counties
 * on either side, added one at a time until nothing is left stranded.
 */
function findMountainPasses(counties: County[], crossings: SeaCrossing[], width: number): MountainPass[] {
  const byId = new Map(counties.map((county) => [county.id, county]));
  const isMountain = (id: number) => byId.get(id)?.terrain === Terrain.Mountain;
  const passableIds = new Set(counties.filter((county) => !isMountain(county.id)).map((county) => county.id));

  const baseLinks = new Map<number, number[]>();
  for (const county of counties) baseLinks.set(county.id, [...county.neighbours]);
  for (const crossing of crossings) {
    baseLinks.get(crossing.a)?.push(crossing.b);
    baseLinks.get(crossing.b)?.push(crossing.a);
  }

  const seatOf = (id: number) => {
    const tile = byId.get(id)!.seatTile;
    return { x: tile % width, y: Math.floor(tile / width) };
  };

  const passes: MountainPass[] = [];

  for (let attempt = 0; attempt < counties.length; attempt++) {
    const extra = new Map<number, number[]>();
    for (const pass of passes) {
      if (!extra.has(pass.a)) extra.set(pass.a, []);
      if (!extra.has(pass.b)) extra.set(pass.b, []);
      extra.get(pass.a)!.push(pass.b);
      extra.get(pass.b)!.push(pass.a);
    }

    // Non-mountain counties only, connected however armies would actually
    // move once mountains are walls: roads, sea crossings, and any pass
    // already punched through on an earlier attempt.
    const seen = new Set<number>();
    const groups: number[][] = [];
    for (const id of passableIds) {
      if (seen.has(id)) continue;
      const group: number[] = [];
      const stack = [id];
      seen.add(id);
      while (stack.length > 0) {
        const current = stack.pop()!;
        group.push(current);
        for (const next of [...(baseLinks.get(current) ?? []), ...(extra.get(current) ?? [])]) {
          if (!passableIds.has(next) || seen.has(next)) continue;
          seen.add(next);
          stack.push(next);
        }
      }
      groups.push(group);
    }

    if (groups.length <= 1) break; // fully connected without the mountains
    groups.sort((one, two) => two.length - one.length);
    const mainland = groups[0];

    // The nearest pair of seats across the whole gap becomes the pass —
    // whichever stranded pocket is closest to reconnecting, exactly like a
    // sea lifeline picks its shortest available crossing first.
    let best: (MountainPass & { distance: number }) | undefined;
    for (const group of groups.slice(1)) {
      for (const a of group) {
        const seatA = seatOf(a);
        for (const b of mainland) {
          const seatB = seatOf(b);
          const distance = Math.hypot(seatA.x - seatB.x, seatA.y - seatB.y);
          if (!best || distance < best.distance) best = { a, b, distance };
        }
      }
    }
    if (!best) break;
    passes.push({ a: best.a, b: best.b });
  }

  return passes;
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

/** Multi-source BFS over claimable land, so every county comes out connected. */
function growRegions(
  claimable: (tile: number) => boolean,
  tileCount: number,
  width: number,
  height: number,
  seeds: number[],
): Uint16Array<ArrayBuffer> {
  const ids = new Uint16Array(tileCount).fill(NO_COUNTY);
  const queue = new Int32Array(tileCount);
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
      if (!claimable(neighbour)) return;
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

/**
 * Real fertile basins, the same idea as `MOUNTAIN_RANGES` in
 * generate-terrain.ts — a county whose seat falls near enough to one of
 * these gets tagged Wheat, which is what a Worker's improvement there draws
 * an extra bonus from.
 */
interface WheatRegion {
  name: string;
  lon: number;
  lat: number;
  radius: number;
}

const WHEAT_REGIONS: WheatRegion[] = [
  { name: 'Po Valley', lon: 10.5, lat: 45.1, radius: 2.2 },
  { name: 'Paris Basin', lon: 2.3, lat: 48.7, radius: 2.4 },
  { name: 'Aquitaine', lon: 0.3, lat: 44.2, radius: 1.8 },
  { name: 'East Anglia', lon: 1, lat: 52.3, radius: 1.6 },
  { name: 'Pannonian Basin', lon: 19.5, lat: 47, radius: 2.6 },
  { name: 'Andalusia', lon: -5, lat: 37.6, radius: 2 },
  { name: 'Pontic Steppe', lon: 26, lat: 49.5, radius: 3 },
  { name: 'Corn Belt', lon: -91, lat: 41.5, radius: 3 },
  { name: 'Kansas wheat', lon: -98.5, lat: 38.3, radius: 2.4 },
  { name: 'Red River Valley', lon: -97, lat: 47.2, radius: 1.4 },
  { name: 'Central Valley', lon: -120.6, lat: 37.3, radius: 1.3 },
  { name: 'Mississippi Delta', lon: -90.8, lat: 33.4, radius: 1.4 },
  { name: 'Palouse', lon: -117.4, lat: 46.9, radius: 0.9 },
  // Japan's rice plains — the same farmland rule, a different grain.
  { name: 'Kanto Plain', lon: 139.7, lat: 36.0, radius: 0.8 },
  { name: 'Echigo Plain', lon: 139.0, lat: 37.8, radius: 0.6 },
  { name: 'Nobi Plain', lon: 136.8, lat: 35.25, radius: 0.45 },
  { name: 'Kinai', lon: 135.6, lat: 34.7, radius: 0.45 },
  { name: 'Ishikari Plain', lon: 141.6, lat: 43.2, radius: 0.5 },
];

function wheatRegionAt(lon: number, lat: number): boolean {
  for (const region of WHEAT_REGIONS) {
    const dx = lon - region.lon;
    const dy = lat - region.lat;
    if (dx * dx + dy * dy <= region.radius * region.radius) return true;
  }
  return false;
}

/** Collects per-county facts the game needs: seat, size, neighbours, coastline, terrain, resources. */
function describeCounties(
  ids: Uint16Array,
  terrain: Uint8Array,
  width: number,
  height: number,
  count: number,
  bbox?: GeoBBox,
): County[] {
  const sumX = new Float64Array(count);
  const sumY = new Float64Array(count);
  const totals = new Int32Array(count);
  const coastal = new Uint8Array(count);
  const neighbours: Array<Set<number>> = Array.from({ length: count }, () => new Set<number>());
  // Tallied so the county's terrain is whatever the majority of its own
  // tiles are, not just whatever the seat tile happens to land on.
  const plainsCount = new Int32Array(count);
  const highlandCount = new Int32Array(count);
  const mountainCount = new Int32Array(count);

  for (let tile = 0; tile < ids.length; tile++) {
    const id = ids[tile];
    if (id === NO_COUNTY) continue;

    const x = tile % width;
    const y = (tile - x) / width;
    sumX[id] += x;
    sumY[id] += y;
    totals[id]++;

    if (terrain[tile] === Terrain.Mountain) mountainCount[id]++;
    else if (terrain[tile] === Terrain.Highland) highlandCount[id]++;
    else plainsCount[id]++;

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

  const lonOf = (x: number) => (bbox ? bbox.minLon + (x / width) * (bbox.maxLon - bbox.minLon) : 0);
  const latOf = (y: number) => (bbox ? bbox.maxLat - (y / height) * (bbox.maxLat - bbox.minLat) : 0);

  const counties: County[] = [];
  for (let id = 0; id < count; id++) {
    if (totals[id] === 0) continue;
    const cx = Math.round(sumX[id] / totals[id]);
    const cy = Math.round(sumY[id] / totals[id]);
    const centre = cy * width + cx;
    const seatTile = ids[centre] === id ? centre : firstTileOf(ids, id);

    // Mountain and Highland are rarer than Plains by design, so a county
    // only needs a real presence of either — not an outright majority — to
    // read as mountainous or hilly rather than "mostly plains with some
    // mountain tiles in it". But a county is where its seat stands: one whose
    // seat lies out on an open plain, with mountains taking up less than half
    // of it, is foothill country (Highland — settleable, slow going), not an
    // impassable range. That's what keeps the Po Valley's counties open even
    // where one reaches up into the Alps behind it, while a county seated up
    // in the hills stays the range it is.
    const mountainShare = mountainCount[id] / totals[id];
    const seatOnPlain = terrain[seatTile] === Terrain.Plains;
    const terrainKind: County['terrain'] =
      mountainShare >= 0.5 || (mountainShare >= 0.35 && !seatOnPlain)
        ? Terrain.Mountain
        : (mountainCount[id] + highlandCount[id]) / totals[id] >= 0.45
          ? Terrain.Highland
          : Terrain.Plains;

    const seatX = seatTile % width;
    const seatY = (seatTile - seatX) / width;
    const resource = bbox && wheatRegionAt(lonOf(seatX), latOf(seatY)) ? CountyResource.Wheat : undefined;

    counties.push({
      id,
      seatTile,
      tileCount: totals[id],
      neighbours: [...neighbours[id]].sort((a, b) => a - b),
      coastal: coastal[id] === 1,
      seaLinks: [],
      terrain: terrainKind,
      resource,
    });
  }
  return counties;
}

function firstTileOf(ids: Uint16Array, id: number): number {
  for (let tile = 0; tile < ids.length; tile++) if (ids[tile] === id) return tile;
  return 0;
}


/**
 * How far a host will put to sea, in tiles. Wide enough for the crossings a
 * medieval army actually made — Messina, Dover to Calais, the North Channel,
 * the Danish sounds — and no wider, so the Mediterranean does not quietly
 * become a road.
 */
const MAX_CROSSING_TILES = 11;

/** Shortest crossing worth having; below this the two shores all but touch. */
const MIN_CROSSING_TILES = 2;

/**
 * Crossings a single county may have. Without a cap a shredded coastline —
 * the Aegean, the Norwegian fjords — sprouts a dozen ferries and the map
 * stops meaning anything.
 */
const MAX_CROSSINGS_PER_COUNTY = 3;

/**
 * How far a lifeline may stretch. An island nothing can reach is a dead seat:
 * whoever starts there can never leave and nobody can ever come for them. So
 * once the natural straits are drawn, anything still cut off gets its single
 * shortest link to the rest of the world, however long that has to be.
 */
const MAX_LIFELINE_TILES = 44;

interface Candidate extends SeaCrossing {}

/**
 * Finds the narrow straits between counties that no road connects. A pair
 * qualifies when their shores lie within `MAX_CROSSING_TILES` of each other
 * and the line between those shores is open water the whole way — so a
 * crossing is always somewhere you could actually row.
 *
 * Shortest crossings are taken first, which is what keeps the famous ones and
 * discards the incidental.
 */
function findSeaCrossings(
  ids: Uint16Array,
  terrain: Uint8Array,
  width: number,
  height: number,
  counties: County[],
): SeaCrossing[] {
  const landNeighbours = new Map<number, Set<number>>();
  for (const county of counties) landNeighbours.set(county.id, new Set(county.neighbours));

  // Shore tiles only: everything inland is irrelevant to a crossing.
  const shore: number[] = [];
  for (let tile = 0; tile < ids.length; tile++) {
    if (ids[tile] === NO_COUNTY) continue;
    const x = tile % width;
    const y = (tile - x) / width;
    const touchesWater =
      (x > 0 && !isLand(terrain[tile - 1])) ||
      (x < width - 1 && !isLand(terrain[tile + 1])) ||
      (y > 0 && !isLand(terrain[tile - width])) ||
      (y < height - 1 && !isLand(terrain[tile + width]));
    if (touchesWater) shore.push(tile);
  }

  // Bucket the shore so each tile only looks at the ones that could be close
  // enough; comparing every shore tile with every other is quadratic and slow.
  const cell = MAX_CROSSING_TILES;
  const buckets = new Map<number, number[]>();
  const columns = Math.ceil(width / cell) + 1;
  const bucketOf = (x: number, y: number) => Math.floor(y / cell) * columns + Math.floor(x / cell);
  for (const tile of shore) {
    const key = bucketOf(tile % width, Math.floor(tile / width));
    const list = buckets.get(key);
    if (list) list.push(tile);
    else buckets.set(key, [tile]);
  }

  const best = new Map<string, Candidate>();
  for (const tile of shore) {
    const x = tile % width;
    const y = (tile - x) / width;
    const a = ids[tile];

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const near = buckets.get(bucketOf(Math.max(0, x + dx * cell), Math.max(0, y + dy * cell)));
        if (!near) continue;

        for (const other of near) {
          const b = ids[other];
          if (b <= a) continue; // each unordered pair once
          if (landNeighbours.get(a)?.has(b)) continue; // a road already joins them

          const ox = other % width;
          const oy = (other - ox) / width;
          const distance = Math.hypot(ox - x, oy - y);
          if (distance < MIN_CROSSING_TILES || distance > MAX_CROSSING_TILES) continue;

          const key = `${a}:${b}`;
          const standing = best.get(key);
          if (standing && standing.distance <= distance) continue;
          if (!isOpenWaterBetween(terrain, width, tile, other)) continue;

          best.set(key, { a, b, fromTile: tile, toTile: other, distance });
        }
      }
    }
  }

  // Shortest first, so when a county runs out of room it keeps its narrowest
  // straits rather than whichever happened to be found first.
  const ranked = [...best.values()].sort((one, two) => one.distance - two.distance);
  const used = new Map<number, number>();
  const crossings: SeaCrossing[] = [];

  for (const candidate of ranked) {
    const countA = used.get(candidate.a) ?? 0;
    const countB = used.get(candidate.b) ?? 0;
    if (countA >= MAX_CROSSINGS_PER_COUNTY || countB >= MAX_CROSSINGS_PER_COUNTY) continue;

    used.set(candidate.a, countA + 1);
    used.set(candidate.b, countB + 1);
    crossings.push(candidate);
  }

  crossings.push(...connectStrandedRegions(ids, terrain, width, counties, crossings, shore));

  for (const county of counties) county.seaLinks = [];
  const byId = new Map(counties.map((county) => [county.id, county]));
  for (const crossing of crossings) {
    byId.get(crossing.a)?.seaLinks.push(crossing.b);
    byId.get(crossing.b)?.seaLinks.push(crossing.a);
  }
  for (const county of counties) county.seaLinks.sort((one, two) => one - two);

  return crossings;
}

/**
 * Joins anything the natural straits left stranded to the main body of the
 * map, one lifeline at a time, shortest first. Runs until everything is
 * reachable or no open water route exists at all.
 */
function connectStrandedRegions(
  ids: Uint16Array,
  terrain: Uint8Array,
  width: number,
  counties: County[],
  crossings: SeaCrossing[],
  shore: number[],
): SeaCrossing[] {
  const added: SeaCrossing[] = [];
  const shoreOf = new Map<number, number[]>();
  for (const tile of shore) {
    const id = ids[tile];
    const list = shoreOf.get(id);
    if (list) list.push(tile);
    else shoreOf.set(id, [tile]);
  }

  for (let attempt = 0; attempt < counties.length; attempt++) {
    const groups = regionsOf(counties, [...crossings, ...added]);
    if (groups.length <= 1) break;

    groups.sort((one, two) => two.size - one.size);
    const mainland = groups[0];

    let best: SeaCrossing | undefined;
    for (const group of groups.slice(1)) {
      for (const id of group) {
        for (const tile of shoreOf.get(id) ?? []) {
          const x = tile % width;
          const y = (tile - x) / width;

          for (const other of shore) {
            if (!mainland.has(ids[other])) continue;
            const ox = other % width;
            const oy = (other - ox) / width;
            const distance = Math.hypot(ox - x, oy - y);
            if (distance > MAX_LIFELINE_TILES) continue;
            if (best && best.distance <= distance) continue;
            if (!isOpenWaterBetween(terrain, width, tile, other)) continue;

            best = { a: ids[tile], b: ids[other], fromTile: tile, toTile: other, distance };
          }
        }
      }
    }

    if (!best) break; // genuinely unreachable; nothing more to be done
    added.push(best);
  }

  return added;
}

/** Groups counties by what can reach what, over roads and the straits so far. */
function regionsOf(counties: County[], crossings: SeaCrossing[]): Array<Set<number>> {
  const links = new Map<number, number[]>();
  for (const county of counties) links.set(county.id, [...county.neighbours]);
  for (const crossing of crossings) {
    links.get(crossing.a)?.push(crossing.b);
    links.get(crossing.b)?.push(crossing.a);
  }

  const seen = new Set<number>();
  const groups: Array<Set<number>> = [];
  for (const county of counties) {
    if (seen.has(county.id)) continue;

    const group = new Set<number>([county.id]);
    const queue = [county.id];
    seen.add(county.id);
    for (let head = 0; head < queue.length; head++) {
      for (const next of links.get(queue[head]) ?? []) {
        if (seen.has(next) || !links.has(next)) continue;
        seen.add(next);
        group.add(next);
        queue.push(next);
      }
    }
    groups.push(group);
  }
  return groups;
}

/**
 * Whether the straight line between two shore tiles is water the whole way.
 * It is what stops a "crossing" being drawn straight over an intervening
 * headland, which would look like a road and behave like a lie.
 */
function isOpenWaterBetween(terrain: Uint8Array, width: number, from: number, to: number): boolean {
  const x0 = from % width;
  const y0 = (from - x0) / width;
  const x1 = to % width;
  const y1 = (to - x1) / width;

  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let step = 1; step < steps; step++) {
    const x = Math.round(x0 + ((x1 - x0) * step) / steps);
    const y = Math.round(y0 + ((y1 - y0) * step) / steps);
    if (isLand(terrain[y * width + x])) return false;
  }
  return true;
}
