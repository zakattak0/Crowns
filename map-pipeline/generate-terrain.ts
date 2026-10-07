import { Terrain } from '../src/sim/TileMap.js';
import type { GeoBBox } from './rasterize.js';

/**
 * Real mountain ranges, so "the Alps" means something rather than being
 * wherever procedural noise happened to pile up. Natural Earth's country
 * polygons carry no elevation, so this is a small, hand-placed bias added to
 * the noise before thresholding — not real relief data, but enough that the
 * famous ranges reliably come out mountainous rather than by coincidence.
 * Radius and strength are both in degrees / elevation units.
 */
interface MountainRange {
  name: string;
  lon: number;
  lat: number;
  radius: number;
  strength: number;
}

const MOUNTAIN_RANGES: MountainRange[] = [
  { name: 'Alps', lon: 9.5, lat: 46.3, radius: 3.4, strength: 1.1 },
  { name: 'Pyrenees', lon: 0.5, lat: 42.7, radius: 1.9, strength: 1.0 },
  { name: 'Carpathians', lon: 24, lat: 47.3, radius: 3.8, strength: 0.85 },
  { name: 'Apennines', lon: 13, lat: 42.8, radius: 2.6, strength: 0.75 },
  { name: 'Dinaric Alps', lon: 17.5, lat: 44, radius: 2.8, strength: 0.8 },
  { name: 'Scottish Highlands', lon: -4.5, lat: 57, radius: 2.1, strength: 0.85 },
  { name: 'Massif Central', lon: 3, lat: 45, radius: 2, strength: 0.55 },
  { name: 'Scandinavian Mountains', lon: 8, lat: 62, radius: 4, strength: 0.9 },
  { name: 'Caucasus', lon: 44, lat: 42.5, radius: 3, strength: 1.0 },
  { name: 'Ural Mountains', lon: 59, lat: 60, radius: 3.5, strength: 0.7 },
  { name: 'Atlas Mountains', lon: -5, lat: 32, radius: 3, strength: 0.7 },
];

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
  /** Geographic bounds of the map, in lon/lat — required for real mountain ranges to be placed at all. */
  bbox?: GeoBBox;
}

/**
 * A bump added to elevation near a real mountain range's centre, falling off
 * smoothly with distance — a Gaussian per range, summed. Cheap to compute
 * because each range only actually contributes within a few multiples of its
 * own radius; everywhere else this is exactly zero, leaving pure noise.
 */
function computeGeoBias(width: number, height: number, bbox: GeoBBox): Float32Array {
  const bias = new Float32Array(width * height);
  const lonOf = (x: number) => bbox.minLon + (x / width) * (bbox.maxLon - bbox.minLon);
  const latOf = (y: number) => bbox.maxLat - (y / height) * (bbox.maxLat - bbox.minLat);

  for (let y = 0; y < height; y++) {
    const lat = latOf(y);
    for (let x = 0; x < width; x++) {
      const lon = lonOf(x);
      let value = 0;
      for (const range of MOUNTAIN_RANGES) {
        const dx = lon - range.lon;
        const dy = lat - range.lat;
        const distanceSquared = dx * dx + dy * dy;
        const radiusSquared = range.radius * range.radius;
        if (distanceSquared > radiusSquared * 4) continue;
        value += range.strength * Math.exp(-distanceSquared / (2 * radiusSquared));
      }
      bias[y * width + x] = value;
    }
  }
  return bias;
}

/**
 * Turns a binary land mask into plains/highland/mountain. Elevation blends
 * fBm noise, distance-from-coast, and (when a bbox is given) a bump near
 * real mountain ranges, then thresholds are picked from the actual elevation
 * distribution so each map hits the requested terrain mix regardless of its
 * shape or size — the geography changes *where* the relief goes, not how
 * much of it there is.
 */
export function generateTerrain(
  landMask: Uint8Array,
  width: number,
  height: number,
  { seed, mountainShare = 0.09, highlandShare = 0.24, bbox }: TerrainOptions,
): Uint8Array {
  const noise = makeNoise(seed);
  const distance = computeDistanceToCoast(landMask, width, height);
  const geoBias = bbox ? computeGeoBias(width, height, bbox) : undefined;

  const elevations: number[] = [];
  const elevationByTile = new Float32Array(width * height);

  for (let i = 0; i < landMask.length; i++) {
    if (landMask[i] === 0) continue;
    const x = i % width;
    const y = (i - x) / width;
    // Coast factor saturates ~12 tiles inland so only interiors can go high.
    const coastFactor = Math.min(1, distance[i] / 12);
    const elevation = noise(x, y) * 0.72 + coastFactor * 0.28 + (geoBias ? geoBias[i] : 0);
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
