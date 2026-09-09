import { Terrain } from '../src/sim/TileMap.js';

/**
 * Deterministic value-noise fBm. Natural Earth's vector data has no
 * elevation, so terrain relief is generated procedurally -- seeded per map so
 * a given map always looks identical between builds.
 */
function makeNoise(seed: number) {
  const hash = (x: number, y: number) => {
    let h = seed + x * 374761393 + y * 668265263;
    h = (h ^ (h >> 13)) * 1274126177;
    return ((h ^ (h >> 16)) >>> 0) / 4294967296;
  };

  const smooth = (t: number) => t * t * (3 - 2 * t);

  const valueNoise = (x: number, y: number) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smooth(x - x0);
    const fy = smooth(y - y0);
    const top = hash(x0, y0) * (1 - fx) + hash(x0 + 1, y0) * fx;
    const bottom = hash(x0, y0 + 1) * (1 - fx) + hash(x0 + 1, y0 + 1) * fx;
    return top * (1 - fy) + bottom * fy;
  };

  return (x: number, y: number, octaves = 4, baseScale = 0.035) => {
    let total = 0;
    let amplitude = 1;
    let scale = baseScale;
    let maxAmplitude = 0;
    for (let i = 0; i < octaves; i++) {
      total += valueNoise(x * scale, y * scale) * amplitude;
      maxAmplitude += amplitude;
      amplitude *= 0.5;
      scale *= 2;
    }
    return total / maxAmplitude;
  };
}

/**
 * Multi-source BFS outward from the coastline, giving each land tile its
 * distance (in tiles) from the nearest water. Used to keep coastlines low
 * and push mountains toward continental interiors, which is what makes the
 * relief read as plausible rather than as random speckle.
 */
function computeDistanceToCoast(landMask: Uint8Array, width: number, height: number): Int32Array {
  const distance = new Int32Array(width * height).fill(-1);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;

  for (let i = 0; i < landMask.length; i++) {
    if (landMask[i] !== 0) continue;
    distance[i] = 0;
    queue[tail++] = i;
  }

  while (head < tail) {
    const tile = queue[head++];
    const x = tile % width;
    const y = (tile - x) / width;
    const nextDistance = distance[tile] + 1;

    for (const [dx, dy] of [
      [0, -1],
      [1, 0],
      [0, 1],
      [-1, 0],
    ]) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const neighbor = ny * width + nx;
      if (distance[neighbor] !== -1) continue;
      distance[neighbor] = nextDistance;
      queue[tail++] = neighbor;
    }
  }

  return distance;
}

export interface TerrainOptions {
  seed: number;
  /** Fraction of land that becomes mountain (roughly). */
  mountainShare?: number;
  /** Fraction of land that becomes highland (roughly). */
  highlandShare?: number;
}

/**
 * Turns a binary land mask into plains/highland/mountain. Elevation blends
 * fBm noise with distance-from-coast, then thresholds are picked from the
 * actual elevation distribution so each map hits the requested terrain mix
 * regardless of its shape or size.
 */
export function generateTerrain(
  landMask: Uint8Array,
  width: number,
  height: number,
  { seed, mountainShare = 0.09, highlandShare = 0.24 }: TerrainOptions,
): Uint8Array {
  const noise = makeNoise(seed);
  const distance = computeDistanceToCoast(landMask, width, height);

  const elevations: number[] = [];
  const elevationByTile = new Float32Array(width * height);

  for (let i = 0; i < landMask.length; i++) {
    if (landMask[i] === 0) continue;
    const x = i % width;
    const y = (i - x) / width;
    // Coast factor saturates ~12 tiles inland so only interiors can go high.
    const coastFactor = Math.min(1, distance[i] / 12);
    const elevation = noise(x, y) * 0.72 + coastFactor * 0.28;
    elevationByTile[i] = elevation;
    elevations.push(elevation);
  }

  elevations.sort((a, b) => a - b);
  const mountainThreshold = elevations[Math.floor(elevations.length * (1 - mountainShare))] ?? 1;
  const highlandThreshold = elevations[Math.floor(elevations.length * (1 - mountainShare - highlandShare))] ?? 1;

  const terrain = new Uint8Array(width * height);
  for (let i = 0; i < landMask.length; i++) {
    if (landMask[i] === 0) {
      terrain[i] = Terrain.Ocean;
      continue;
    }
    const elevation = elevationByTile[i];
    if (elevation >= mountainThreshold) terrain[i] = Terrain.Mountain;
    else if (elevation >= highlandThreshold) terrain[i] = Terrain.Highland;
    else terrain[i] = Terrain.Plains;
  }

  return terrain;
}
