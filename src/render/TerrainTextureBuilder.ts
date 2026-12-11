import { BufferImageSource, Texture } from 'pixi.js';
import { NO_COUNTY } from '../sim/realm/CountyMap';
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
 * A deterministic per-tile hash in [0, 1) — the same cheap trick used to
 * seed the terrain generator's own noise, just inlined here so the texture
 * builder doesn't need its own RNG. Called a great many times (once or
 * twice per land tile, over maps with hundreds of thousands of them), so
 * it stays pure integer math rather than anything that allocates.
 */
function hash01(x: number, y: number, salt: number): number {
  let h = salt + x * 374761393 + y * 668265263;
  h = (h ^ (h >> 13)) * 1274126177;
  return ((h ^ (h >> 16)) >>> 0) / 4294967296;
}

/**
 * Fine grain plus sparse flecks, so a field of Plains doesn't read as one
 * flat green rectangle at any zoom level a player actually plays at — grass
 * texture and the occasional darker clump standing in for a tree line or a
 * hedgerow, rock speckle for Highland and Mountain, all without a single
 * new art asset. Every number here is a small, deliberately subtle offset:
 * the terrain's own base colour and the relief shading still carry the
 * read, this just keeps it from looking like flat-filled vector art.
 */
function textureOffset(type: number, x: number, y: number): Rgb {
  const grain = (hash01(x, y, 1) - 0.5) * 2 * GRAIN_STRENGTH[type];
  const fleckChance = FLECK_CHANCE[type];
  const fleck = fleckChance > 0 && hash01(x, y, 97) < fleckChance ? FLECK_STRENGTH[type] : 0;
  return [grain + fleck, grain + fleck, grain + fleck];
}

const GRAIN_STRENGTH: Record<number, number> = {
  [Terrain.Plains]: 6,
  [Terrain.Highland]: 7,
  [Terrain.Mountain]: 9,
};

/** How often a tile gets a darker (tree-line / scree) fleck on top of its grain. */
const FLECK_CHANCE: Record<number, number> = {
  [Terrain.Plains]: 0.12,
  [Terrain.Highland]: 0.09,
  [Terrain.Mountain]: 0.16,
};

const FLECK_STRENGTH: Record<number, number> = {
  [Terrain.Plains]: -16,
  [Terrain.Highland]: -14,
  [Terrain.Mountain]: 20,
};

/**
 * Converts a terrain typed-array grid into an RGBA pixel buffer and uploads
 * it as a single GPU texture -- the perf-critical path for rendering a large
 * per-pixel grid without one sprite per tile.
 */
/** How far land outside the playable map is pulled toward grey, and darkened — it frames the board without inviting anyone onto it. */
const FOREIGN_GREY_MIX = 0.7;
const FOREIGN_DARKEN = 0.6;
const FOREIGN_HATCH_SPACING = 4;
const FOREIGN_HATCH_DARKEN = 0.45;

/**
 * Paints the terrain. With `countyIds`, land that belongs to no county —
 * the neighbouring countries around a one-nation map — is drawn greyed and
 * dark, so it reads plainly as off the board.
 */
export function buildTerrainTexture(terrain: Uint8Array, width: number, height: number, countyIds?: Uint16Array): Texture {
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

      if (type === Terrain.Plains || type === Terrain.Highland || type === Terrain.Mountain) {
        const x = i % width;
        const y = (i - x) / width;
        const [tr, tg, tb] = textureOffset(type, x, y);
        r += tr;
        g += tg;
        b += tb;
      }
    }

    if (countyIds && isLand(type) && countyIds[i] === NO_COUNTY) {
      const grey = r * 0.299 + g * 0.587 + b * 0.114;
      r = (r * (1 - FOREIGN_GREY_MIX) + grey * FOREIGN_GREY_MIX) * FOREIGN_DARKEN;
      g = (g * (1 - FOREIGN_GREY_MIX) + grey * FOREIGN_GREY_MIX) * FOREIGN_DARKEN;
      b = (b * (1 - FOREIGN_GREY_MIX) + grey * FOREIGN_GREY_MIX) * FOREIGN_DARKEN;
      // A diagonal hatch, the mapmaker's mark for "not part of the territory" —
      // so it reads as off the board even beside fogged land that's darker still.
      const x = i % width;
      const y = (i - x) / width;
      if ((x + y) % FOREIGN_HATCH_SPACING === 0) {
        r *= FOREIGN_HATCH_DARKEN;
        g *= FOREIGN_HATCH_DARKEN;
        b *= FOREIGN_HATCH_DARKEN;
      }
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
