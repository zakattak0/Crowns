import { BufferImageSource, Texture } from 'pixi.js';
import { isLand, Terrain } from '../sim/TileMap';

type Rgb = readonly [number, number, number];

/** Distinct enough that terrain reads at a glance, muted enough that nation colors stay dominant. */
const TERRAIN_COLORS: Record<number, Rgb> = {
  [Terrain.Void]: [10, 20, 32],
  [Terrain.Ocean]: [22, 45, 71],
  [Terrain.Plains]: [86, 125, 70],
  [Terrain.Highland]: [124, 122, 74],
  [Terrain.Mountain]: [122, 116, 112],
};

const FALLBACK: Rgb = TERRAIN_COLORS[Terrain.Ocean];

/** Shallows ringing every landmass, so coastlines read instead of ending abruptly. */
const SHALLOW_WATER: Rgb = [38, 74, 108];
const SHALLOW_WATER_FAR: Rgb = [29, 59, 89];

/** A pale strip of shore on the land side of the same line. */
const SHORE: Rgb = [112, 141, 92];

/**
 * Cheap directional relief: land is lifted where the ground rises to the
 * north-west and sunk where it falls away, which gives flat colour bands the
 * suggestion of terrain without a heightmap or a shader.
 */
const RELIEF_STRENGTH = 13;

/**
 * Converts a terrain typed-array grid into an RGBA pixel buffer and uploads
 * it as a single GPU texture -- the perf-critical path for rendering a large
 * per-pixel grid without one sprite per tile.
 */
export function buildTerrainTexture(terrain: Uint8Array, width: number, height: number): Texture {
  const rgba = new Uint8Array(width * height * 4);
  const distance = distanceToCoast(terrain, width, height);

  for (let i = 0; i < width * height; i++) {
    const type = terrain[i];
    let color = TERRAIN_COLORS[type] ?? FALLBACK;

    if (type === Terrain.Ocean) {
      // Two bands of shallows fading out to open sea.
      if (distance[i] === 1) color = SHALLOW_WATER;
      else if (distance[i] === 2) color = SHALLOW_WATER_FAR;
    } else if (isLand(type) && distance[i] === 1 && type === Terrain.Plains) {
      color = SHORE;
    }

    let [r, g, b] = color;
    if (isLand(type)) {
      const lift = relief(terrain, width, i);
      r += lift;
      g += lift;
      b += lift;
    }

    const o = i * 4;
    rgba[o] = clampByte(r);
    rgba[o + 1] = clampByte(g);
    rgba[o + 2] = clampByte(b);
    rgba[o + 3] = 255;
  }

  const source = new BufferImageSource({
    resource: rgba,
    width,
    height,
    format: 'rgba8unorm',
    scaleMode: 'nearest',
  });
  return new Texture({ source });
}

const clampByte = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

/**
 * Rings of distance from the land/water line, out to two tiles. A full BFS
 * would be wasted here -- only the first couple of rings are ever drawn.
 */
function distanceToCoast(terrain: Uint8Array, width: number, height: number): Uint8Array {
  const distance = new Uint8Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const land = isLand(terrain[index]);
      for (let dy = -1; dy <= 1 && distance[index] === 0; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (isLand(terrain[ny * width + nx]) !== land) {
            distance[index] = 1;
            break;
          }
        }
      }
    }
  }

  // Second ring: water touching the first ring.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (distance[index] !== 0 || isLand(terrain[index])) continue;
      for (let dy = -1; dy <= 1 && distance[index] === 0; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (distance[ny * width + nx] === 1 && !isLand(terrain[ny * width + nx])) {
            distance[index] = 2;
            break;
          }
        }
      }
    }
  }

  return distance;
}

/** Lightens ground that rises toward the north-west, darkens ground that falls away. */
function relief(terrain: Uint8Array, width: number, index: number): number {
  const x = index % width;
  const y = (index - x) / width;
  if (x === 0 || y === 0) return 0;

  const here = terrain[index];
  const northWest = terrain[index - width - 1];
  if (!isLand(northWest)) return 0;

  return Math.sign(here - northWest) * -RELIEF_STRENGTH;
}
