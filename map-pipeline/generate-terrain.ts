import { Terrain } from '../src/sim/TileMap.js';
import type { GeoBBox } from './rasterize.js';

/**
 * Real mountain ranges, so "the Alps" means something rather than being
 * wherever procedural noise happened to pile up. Natural Earth's country
 * polygons carry no elevation, so this is a small, hand-placed bias added to
 * the noise before thresholding — not real relief data, but enough that the
 * famous ranges reliably come out mountainous rather than by coincidence.
 * Radius and strength are both in degrees / elevation units. A negative
 * strength pulls ground *down* instead — a great river plain the noise
 * mustn't raise.
 */
interface MountainRange {
  name: string;
  lon: number;
  lat: number;
  radius: number;
  strength: number;
}

const MOUNTAIN_RANGES: MountainRange[] = [
  // The Alps proper, as a barrier between Italy and the rest of the
  // continent — a chain of tight bumps along the real arc, from the
  // Maritime Alps above Nice round through Mont Blanc, the Swiss and
  // Austrian Alps to the eastern Alps. A single circle wide enough to span
  // them (the old radius-3.4 "Alps (west)") reached all the way down to
  // 43°N and buried the Po Valley under mountains. Keep a bump at
  // `{ lon: 9.5, lat: 46.3 }` — generate-terrain.test.ts pins a test there.
  { name: 'Alps (maritime)', lon: 7.1, lat: 44.4, radius: 0.7, strength: 0.9 },
  { name: 'Alps (Mont Blanc)', lon: 7.0, lat: 45.8, radius: 0.8, strength: 1.4 },
  { name: 'Alps (Valais)', lon: 7.6, lat: 46.2, radius: 0.75, strength: 1.4 },
  { name: 'Alps (central)', lon: 9.5, lat: 46.3, radius: 0.8, strength: 1.4 },
  { name: 'Alps (Tyrol)', lon: 11.2, lat: 46.9, radius: 0.9, strength: 1.3 },
  { name: 'Alps (Hohe Tauern)', lon: 12.9, lat: 47.1, radius: 0.85, strength: 1.25 },
  { name: 'Alps (east)', lon: 14.6, lat: 47.3, radius: 0.85, strength: 1.05 },
  // A lowland pull: the Po Valley is one of the flattest, most farmed
  // plains in Europe, and noise alone shouldn't be able to pile a mountain
  // on it between the Alps and the Apennines.
  { name: 'Po Valley (west, Piedmont-Lombardy)', lon: 8.7, lat: 45.35, radius: 1.0, strength: -1.0 },
  { name: 'Po Valley (east, Lombardy-Veneto)', lon: 11.1, lat: 45.35, radius: 1.1, strength: -0.85 },
  { name: 'Pyrenees', lon: 0.5, lat: 42.7, radius: 1.9, strength: 1.0 },
  { name: 'Carpathians', lon: 24, lat: 47.3, radius: 3.8, strength: 0.85 },
  // The Apennines run the length of Italy, but as a narrow spine, not a
  // blob the width of the whole peninsula — three smaller bumps down the
  // centre line leave the Po Valley, and the coastal lowlands on both
  // sides the whole way down, properly habitable.
  { name: 'Apennines (north)', lon: 11, lat: 44.3, radius: 0.95, strength: 0.65 },
  { name: 'Apennines (central)', lon: 13.3, lat: 42.2, radius: 0.95, strength: 0.65 },
  { name: 'Apennines (south)', lon: 16, lat: 39.6, radius: 0.95, strength: 0.6 },
  // Hugs the eastern Adriatic coast — kept narrow so it doesn't reach
  // across the sea onto Italy's own coastline opposite it.
  { name: 'Dinaric Alps', lon: 17.3, lat: 43.8, radius: 1.4, strength: 0.6 },
  { name: 'Scottish Highlands', lon: -4.5, lat: 57, radius: 2.1, strength: 0.85 },
  { name: 'Massif Central', lon: 3, lat: 45, radius: 2, strength: 0.55 },
  { name: 'Scandinavian Mountains', lon: 8, lat: 62, radius: 4, strength: 0.9 },
  { name: 'Caucasus', lon: 44, lat: 42.5, radius: 3, strength: 1.0 },
  { name: 'Ural Mountains', lon: 59, lat: 60, radius: 3.5, strength: 0.7 },
  { name: 'Atlas Mountains', lon: -5, lat: 32, radius: 3, strength: 0.7 },

  // The rest of the world — only the `world` map's bbox is wide enough to
  // reach most of these, but they're harmless everywhere else (the cutoff
  // at `radius * 2` means a range nowhere near a given map's bbox costs
  // nothing to compute and biases nothing). Long ranges get several
  // smaller bumps down their spine rather than one big circle, the same
  // fix the Apennines needed — a single Gaussian wide enough to cover the
  // whole length of the Andes or the Rockies would swallow every lowland
  // next to them too.
  { name: 'Rocky Mountains (north)', lon: -116, lat: 51, radius: 2.6, strength: 0.85 },
  { name: 'Rocky Mountains (central)', lon: -108.5, lat: 40, radius: 2.4, strength: 0.85 },
  { name: 'Rocky Mountains (south)', lon: -106, lat: 35.5, radius: 1.8, strength: 0.7 },
  { name: 'Sierra Nevada / Cascades', lon: -120.5, lat: 42, radius: 2.2, strength: 0.75 },
  // The rest of North America's relief, for the United States map: the
  // Appalachians as three bumps down their long diagonal, the northern
  // Rockies across Montana and Wyoming, and the Sierra Nevada and Cascades
  // split apart along their real line.
  { name: 'Appalachians (north)', lon: -75, lat: 43.3, radius: 1.3, strength: 0.6 },
  { name: 'Appalachians (central)', lon: -79.3, lat: 39, radius: 1.3, strength: 0.65 },
  { name: 'Appalachians (south)', lon: -83, lat: 35.7, radius: 1.2, strength: 0.7 },
  { name: 'Ozarks', lon: -92.6, lat: 36.2, radius: 1.1, strength: 0.35 },
  { name: 'Rocky Mountains (Montana-Wyoming)', lon: -111, lat: 45, radius: 2.2, strength: 0.85 },
  { name: 'Sierra Nevada', lon: -118.9, lat: 37.4, radius: 1.2, strength: 0.75 },
  { name: 'Cascades', lon: -121.6, lat: 46.5, radius: 1.3, strength: 0.7 },
  { name: 'Andes (north)', lon: -76, lat: 2, radius: 2, strength: 0.9 },
  { name: 'Andes (central)', lon: -69.5, lat: -18, radius: 2.4, strength: 1.0 },
  { name: 'Andes (south)', lon: -71, lat: -40, radius: 2.2, strength: 0.85 },
  // One radius-4 circle here used to reach all the way down into the
  // Indo-Gangetic plain and make Delhi mountainous — split along the real
  // arc instead, the same fix the Apennines needed.
  { name: 'Himalayas (west)', lon: 77, lat: 33, radius: 1.7, strength: 1.0 },
  { name: 'Himalayas (central)', lon: 84, lat: 28.5, radius: 1.9, strength: 1.1 },
  { name: 'Himalayas (east)', lon: 92, lat: 27.5, radius: 1.7, strength: 0.95 },
  { name: 'Karakoram / Hindu Kush', lon: 72, lat: 36, radius: 2, strength: 0.9 },
  { name: 'Zagros Mountains', lon: 47.5, lat: 33, radius: 2.4, strength: 0.7 },
  { name: 'Japanese Alps', lon: 137.8, lat: 36.2, radius: 1.3, strength: 0.8 },
  // The rest of Japan's spine, and its plains pulled low so the rice
  // country isn't buried: Kanto round Edo, Nobi round Nagoya, and the Kinai
  // round Osaka and Kyoto.
  { name: 'Ou Mountains', lon: 140.9, lat: 39.4, radius: 1.1, strength: 0.6 },
  { name: 'Hokkaido (Daisetsu)', lon: 142.8, lat: 43.6, radius: 0.9, strength: 0.7 },
  { name: 'Chugoku Mountains', lon: 133.0, lat: 35.0, radius: 0.9, strength: 0.45 },
  { name: 'Shikoku Mountains', lon: 133.4, lat: 33.75, radius: 0.6, strength: 0.55 },
  { name: 'Kyushu Mountains', lon: 131.2, lat: 32.6, radius: 0.7, strength: 0.55 },
  { name: 'Kanto Plain', lon: 139.7, lat: 36.0, radius: 0.9, strength: -0.9 },
  { name: 'Nobi Plain', lon: 136.8, lat: 35.25, radius: 0.5, strength: -0.8 },
  { name: 'Kinai', lon: 135.6, lat: 34.7, radius: 0.5, strength: -0.7 },
  { name: 'Great Dividing Range (north)', lon: 145.5, lat: -17, radius: 2, strength: 0.6 },
  { name: 'Great Dividing Range (south)', lon: 148.5, lat: -36, radius: 2.2, strength: 0.65 },
  { name: 'Southern Alps (NZ)', lon: 170.5, lat: -43.5, radius: 1.6, strength: 0.9 },
  { name: 'Ethiopian Highlands', lon: 39, lat: 9, radius: 2.4, strength: 0.6 },
  { name: 'Drakensberg', lon: 29, lat: -29, radius: 1.8, strength: 0.6 },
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
