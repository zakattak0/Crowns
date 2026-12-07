import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isLand, Terrain } from '../src/sim/TileMap.js';
import {
  fetchNaturalEarthCountries,
  fetchNaturalEarthLakes,
  toMultiPolygon,
  type NaturalEarthScale,
  type MultiPolygonCoords,
  type NaturalEarthFeature,
} from './fetch-natural-earth.js';
import { japaneseCountyName } from './county-names.js';
import { fetchGeoNamesCities, type GeoPlace } from './fetch-geonames.js';
import { generateCounties } from './generate-counties.js';
import { generateTerrain } from './generate-terrain.js';
import { nameCountiesFromRealPlaces } from './real-place-names.js';
import { rasterizeMultiPolygons, type GeoBBox } from './rasterize.js';

const MIP_SCALE = 4;

interface MapSpec {
  id: string;
  displayName: string;
  description: string;
  /** Explicit bbox, or omit to fit tightly around `onlyCountries`. */
  bbox?: GeoBBox;
  pixelsPerDegree: number;
  /** ISO A3 codes to include; omit for the whole world. */
  onlyCountries?: string[];
  seed: number;
  /**
   * Land tiles per county. Set to carve the map into the game's unit of
   * territory; omit to ship the map without counties for now.
   */
  tilesPerCounty?: number;
  /**
   * ISO A3 codes whose land may be carved into counties. Every other
   * country inside the bbox is still drawn as land, but belongs to no
   * county — nobody can enter, settle or own it. Omit to make all land
   * playable.
   */
  playableCountries?: string[];
  /** Keep only the largest connected piece of the playable land — the mainland, not its islands. */
  mainlandOnly?: boolean;
  /** Cut Natural Earth's lakes out of the land, so the Great Lakes are water rather than a plain. */
  subtractLakes?: boolean;
  /**
   * The procedural name scheme to fall back to for a county with no real
   * place anywhere nearby — a safety net that practically never fires (see
   * `nameCountiesFromRealPlaces`), since GeoNames' gazetteer runs far denser
   * than any map's county count. English-medieval names, or romanized
   * Japanese ones.
   */
  names?: 'english' | 'japanese';
  /**
   * GeoNames alpha-2 codes a county's name may be drawn from; omit to allow
   * any country inside the bbox (right for a multi-country map like Europe,
   * where a county's nearest real town may be just over a border). Required
   * for a map whose bbox reaches past its own playable country — Japan's
   * catches the tip of Korea and the south of Sakhalin, neither of which may
   * ever name a Japanese county.
   */
  nameCountryCodes?: string[];
  /** How finely the coast is traced (see `NaturalEarthScale`); 1:110m unless set. */
  detail?: NaturalEarthScale;
  /**
   * Playable islands smaller than this many tiles are left as unplayable
   * land: at fine detail a coast carries hundreds of islets, each of which
   * would otherwise become a county reached by its own ferry.
   */
  minIslandTiles?: number;
}

/**
 * Every playable map comes in three sizes: the same geography carved into
 * bigger or smaller counties — fewer, larger places to fight over for a short
 * game, more and smaller ones for a long one. Normal is the reference the
 * game's balance is measured on.
 */
const MAP_SIZES = [
  { suffix: 's', name: 'Small', countyScale: 1.65 },
  { suffix: 'm', name: 'Normal', countyScale: 1 },
  { suffix: 'l', name: 'Large', countyScale: 0.6 },
] as const;

function inThreeSizes(spec: MapSpec & { tilesPerCounty: number }): MapSpec[] {
  return MAP_SIZES.map((size) => ({
    ...spec,
    id: `${spec.id}-${size.suffix}`,
    displayName: `${spec.displayName} (${size.name})`,
    tilesPerCounty: Math.round(spec.tilesPerCounty * size.countyScale),
  }));
}

const MAP_SPECS: MapSpec[] = [
  {
    id: 'world',
    displayName: 'World',
    description: 'The whole globe. Long games, lots of room to expand.',
    // Antarctica is trimmed off -- it's a huge unplayable band under equirectangular projection.
    bbox: { minLon: -180, maxLon: 180, minLat: -58, maxLat: 84 },
    pixelsPerDegree: 4.5,
    seed: 1337,
  },
  {
    id: 'europe',
    displayName: 'Europe',
    description: 'Dense borders and tight chokepoints. Fast, aggressive games.',
    bbox: { minLon: -25, maxLon: 45, minLat: 34, maxLat: 71 },
    pixelsPerDegree: 19,
    seed: 4242,
  },
  ...inThreeSizes({
    id: 'europe',
    displayName: 'Europe',
    description: 'The heart of Europe, tightly drawn. Short games with nowhere to hide.',
    // Trimmed to the crowded core -- Iberia through Poland, Ireland down to
    // Greece -- dropping the empty far north and east that make the full map
    // a long game.
    bbox: { minLon: -11, maxLon: 32, minLat: 35, maxLat: 61 },
    pixelsPerDegree: 12,
    seed: 8121,
    // ~94k land tiles / 340 => roughly 275 counties at Normal size, which
    // reads like a medieval political map rather than a grid.
    tilesPerCounty: 340,
  }),
  ...inThreeSizes({
    id: 'usa',
    displayName: 'United States',
    description: 'The lower 48 states, coast to coast. Canada and Mexico frame the board but cannot be entered.',
    // The contiguous United States with a margin of Canada, Mexico and the
    // Caribbean around it for context.
    bbox: { minLon: -126, maxLon: -65, minLat: 23, maxLat: 50.5 },
    pixelsPerDegree: 10,
    seed: 1776,
    // ~83k mainland tiles / 300 => roughly 275 counties, the same scale as
    // the Europe map.
    tilesPerCounty: 300,
    playableCountries: ['USA'],
    mainlandOnly: true,
    subtractLakes: true,
    nameCountryCodes: ['US'],
  }),
  ...inThreeSizes({
    id: 'japan',
    displayName: 'Japan',
    description: 'The home islands, Kyushu to Hokkaido. Narrow straits, mountain spines, crowded plains.',
    // Kyushu up to Hokkaido, with the tip of Korea and the south of
    // Sakhalin round the edges for context. The southern islands are left
    // off: they would stretch the map for a handful of counties.
    bbox: { minLon: 128.5, maxLon: 146, minLat: 30.8, maxLat: 45.8 },
    pixelsPerDegree: 34,
    seed: 1603,
    // ~43k playable tiles / 162 => roughly 265 counties at Normal size, the
    // same scale as Europe.
    tilesPerCounty: 162,
    playableCountries: ['JPN'],
    names: 'japanese',
    nameCountryCodes: ['JP'],
    // Traced from Natural Earth's 1:10m coast, so the islands read as Japan;
    // Sado, Tsushima, Awaji and the Goto islands stay, the specks don't.
    detail: '10m',
    minIslandTiles: 60,
  }),
  {
    id: 'australia',
    displayName: 'Australia',
    description: 'An isolated continent. Good for learning the systems.',
    onlyCountries: ['AUS'],
    pixelsPerDegree: 12,
    seed: 777,
  },
];

const BBOX_PADDING_DEGREES = 1;

/** The manifest speaks in plain terrain names, not `Terrain`'s numeric encoding. */
function terrainName(terrain: number): 'plains' | 'highland' | 'mountain' {
  if (terrain === Terrain.Mountain) return 'mountain';
  if (terrain === Terrain.Highland) return 'highland';
  return 'plains';
}

function computeBBox(multiPolygons: MultiPolygonCoords[]): GeoBBox {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const multiPolygon of multiPolygons) {
    for (const polygon of multiPolygon) {
      for (const ring of polygon) {
        for (const [lon, lat] of ring) {
          if (lon < minLon) minLon = lon;
          if (lon > maxLon) maxLon = lon;
          if (lat < minLat) minLat = lat;
          if (lat > maxLat) maxLat = lat;
        }
      }
    }
  }
  return {
    minLon: minLon - BBOX_PADDING_DEGREES,
    maxLon: maxLon + BBOX_PADDING_DEGREES,
    minLat: minLat - BBOX_PADDING_DEGREES,
    maxLat: maxLat + BBOX_PADDING_DEGREES,
  };
}

/** Downsamples by taking the highest terrain value in each block so coastlines and peaks survive. */
function buildMip(terrain: Uint8Array, width: number, height: number, scale: number) {
  const mipWidth = Math.ceil(width / scale);
  const mipHeight = Math.ceil(height / scale);
  const mip = new Uint8Array(mipWidth * mipHeight);
  for (let my = 0; my < mipHeight; my++) {
    for (let mx = 0; mx < mipWidth; mx++) {
      let value = 0;
      for (let dy = 0; dy < scale; dy++) {
        const y = my * scale + dy;
        if (y >= height) break;
        for (let dx = 0; dx < scale; dx++) {
          const x = mx * scale + dx;
          if (x >= width) break;
          value = Math.max(value, terrain[y * width + x]);
        }
      }
      mip[my * mipWidth + mx] = value;
    }
  }
  return { mip, mipWidth, mipHeight };
}

function isFeatureIncluded(feature: NaturalEarthFeature, onlyCountries?: string[]): boolean {
  if (!onlyCountries) return true;
  const iso = feature.properties.ISO_A3 ?? feature.properties.ADM0_A3;
  return iso !== undefined && onlyCountries.includes(iso);
}

/** Feature bbox test, so world/regional maps skip polygons entirely outside the view. */
function intersectsBBox(multiPolygon: MultiPolygonCoords, bbox: GeoBBox): boolean {
  for (const polygon of multiPolygon) {
    for (const ring of polygon) {
      for (const [lon, lat] of ring) {
        if (lon >= bbox.minLon && lon <= bbox.maxLon && lat >= bbox.minLat && lat <= bbox.maxLat) return true;
      }
    }
  }
  return false;
}

/**
 * Which land tiles may become counties: the playable countries' own land
 * (lakes already removed), and with `mainlandOnly` just its largest
 * 4-connected piece — the same connectivity counties grow by, so an island
 * that only touches the mainland at a corner stays off the board too.
 */
function playableMask(
  spec: MapSpec,
  collection: Awaited<ReturnType<typeof fetchNaturalEarthCountries>>,
  landMask: Uint8Array,
  width: number,
  height: number,
  bbox: GeoBBox,
): Uint8Array {
  const own = collection.features
    .filter((f: NaturalEarthFeature) => isFeatureIncluded(f, spec.playableCountries))
    .map((f: NaturalEarthFeature) => toMultiPolygon(f.geometry))
    .filter((mp: MultiPolygonCoords) => intersectsBBox(mp, bbox));
  const mask = rasterizeMultiPolygons(own, { width, height, bbox });
  for (let i = 0; i < mask.length; i++) if (!landMask[i]) mask[i] = 0;
  if (!spec.mainlandOnly && !spec.minIslandTiles) return mask;

  const component = new Int32Array(mask.length).fill(-1);
  const sizes: number[] = [];
  const queue = new Int32Array(mask.length);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || component[start] !== -1) continue;
    const label = sizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    component[start] = label;
    while (head < tail) {
      const tile = queue[head++];
      const x = tile % width;
      for (const next of [x > 0 ? tile - 1 : -1, x < width - 1 ? tile + 1 : -1, tile - width, tile + width]) {
        if (next < 0 || next >= mask.length || !mask[next] || component[next] !== -1) continue;
        component[next] = label;
        queue[tail++] = next;
      }
    }
    sizes.push(tail);
  }
  if (spec.mainlandOnly) {
    const mainland = sizes.indexOf(Math.max(...sizes));
    for (let i = 0; i < mask.length; i++) mask[i] = component[i] === mainland ? 1 : 0;
  } else {
    // Too small to hold a county: drawn as sea rather than as closed land.
    const minimum = spec.minIslandTiles ?? 0;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || sizes[component[i]] >= minimum) continue;
      mask[i] = 0;
      landMask[i] = 0;
    }
  }
  return mask;
}

async function compileMap(
  spec: MapSpec,
  collection: Awaited<ReturnType<typeof fetchNaturalEarthCountries>>,
  places: GeoPlace[],
) {
  const included = collection.features.filter((f: NaturalEarthFeature) => isFeatureIncluded(f, spec.onlyCountries));
  if (included.length === 0) throw new Error(`Map "${spec.id}" matched no countries`);

  const multiPolygons = included.map((f: NaturalEarthFeature) => toMultiPolygon(f.geometry));
  const bbox = spec.bbox ?? computeBBox(multiPolygons);

  const visible = included.filter((_: NaturalEarthFeature, i: number) => intersectsBBox(multiPolygons[i], bbox));
  const visiblePolygons = multiPolygons.filter((mp: MultiPolygonCoords) => intersectsBBox(mp, bbox));

  const width = Math.round((bbox.maxLon - bbox.minLon) * spec.pixelsPerDegree);
  const height = Math.round((bbox.maxLat - bbox.minLat) * spec.pixelsPerDegree);

  const landMask = rasterizeMultiPolygons(visiblePolygons, { width, height, bbox });
  if (spec.subtractLakes) {
    const lakes = await fetchNaturalEarthLakes();
    const lakePolygons = lakes.features
      .map((f: NaturalEarthFeature) => toMultiPolygon(f.geometry))
      .filter((mp: MultiPolygonCoords) => intersectsBBox(mp, bbox));
    const lakeMask = rasterizeMultiPolygons(lakePolygons, { width, height, bbox });
    for (let i = 0; i < landMask.length; i++) if (lakeMask[i]) landMask[i] = 0;
  }
  // Playable land first: dropping a playable country's islets turns them to
  // sea, which the terrain has to be generated from.
  const playable = spec.playableCountries ? playableMask(spec, collection, landMask, width, height, bbox) : undefined;
  const terrain = generateTerrain(landMask, width, height, { seed: spec.seed, bbox });

  const counts = { plains: 0, highland: 0, mountain: 0 };
  let landTileCount = 0;
  for (const value of terrain) {
    if (!isLand(value)) continue;
    landTileCount++;
    if (value === Terrain.Plains) counts.plains++;
    else if (value === Terrain.Highland) counts.highland++;
    else counts.mountain++;
  }

  const { mip, mipWidth, mipHeight } = buildMip(terrain, width, height, MIP_SCALE);

  const countyGrid = spec.tilesPerCounty
    ? generateCounties(terrain, width, height, {
        targetTilesPerCounty: spec.tilesPerCounty,
        seed: spec.seed,
        bbox,
        playable,
      })
    : undefined;

  // Real places, not a plausible invention — see `nameCountiesFromRealPlaces`.
  const countyNames = countyGrid
    ? nameCountiesFromRealPlaces(
        countyGrid.counties.map((c) => c.seatTile),
        width,
        height,
        bbox,
        places,
        {
          countryCodes: spec.nameCountryCodes,
          fallbackName: spec.names === 'japanese' ? japaneseCountyName : undefined,
        },
      )
    : undefined;

  const outDir = path.resolve(process.cwd(), 'public/maps', spec.id);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, 'map.bin'), Buffer.from(terrain.buffer, terrain.byteOffset, terrain.byteLength));
  writeFileSync(path.join(outDir, 'mip.bin'), Buffer.from(mip.buffer, mip.byteOffset, mip.byteLength));
  if (countyGrid) {
    writeFileSync(
      path.join(outDir, 'counties.bin'),
      Buffer.from(countyGrid.ids.buffer, countyGrid.ids.byteOffset, countyGrid.ids.byteLength),
    );
  }

  const countryNames = visible
    .map((f: NaturalEarthFeature) => (f.properties.ADMIN ?? f.properties.NAME) as string | undefined)
    .filter((name: string | undefined): name is string => Boolean(name))
    .sort();

  const manifest = {
    id: spec.id,
    displayName: spec.displayName,
    description: spec.description,
    format: 'wcg-map-v2',
    width,
    height,
    bbox,
    projection: 'equirectangular',
    totalTileCount: width * height,
    landTileCount,
    terrainCounts: counts,
    mip: { scale: MIP_SCALE, width: mipWidth, height: mipHeight },
    source: `Natural Earth 1:${spec.detail ?? '110m'} Cultural Vectors (public domain), via nvkelso/natural-earth-vector` +
      (countyGrid ? '; county names from GeoNames.org (CC BY 4.0)' : ''),
    countryNames,
    counties: countyGrid
      ? countyGrid.counties.map((county, index) => ({
          id: county.id,
          name: countyNames![index],
          seatTile: county.seatTile,
          tileCount: county.tileCount,
          neighbours: county.neighbours,
          coastal: county.coastal,
          seaLinks: county.seaLinks,
          terrain: terrainName(county.terrain),
          resource: county.resource,
        }))
      : undefined,
    seaCrossings: countyGrid?.crossings.map((crossing) => ({
      a: crossing.a,
      b: crossing.b,
      fromTile: crossing.fromTile,
      toTile: crossing.toTile,
    })),
    mountainPasses: countyGrid?.mountainPasses.map((pass) => ({ a: pass.a, b: pass.b })),
    generatedAt: new Date().toISOString(),
  };
  writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));

  if (countyGrid) {
    const sizes = countyGrid.counties.map((c) => c.tileCount).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)];
    console.log(
      `${' '.repeat(11)}${countyGrid.counties.length} counties, ` +
        `${sizes[0]}-${sizes[sizes.length - 1]} tiles (median ${median}), ` +
        `${countyGrid.crossings.length} sea crossings, ${countyGrid.mountainPasses.length} mountain passes`,
    );
  }

  const pct = (n: number) => ((n / landTileCount) * 100).toFixed(0);
  console.log(
    `${spec.displayName.padEnd(10)} ${String(width).padStart(5)}x${String(height).padEnd(5)} ` +
      `${String(landTileCount).padStart(8)} land tiles  ` +
      `(plains ${pct(counts.plains)}% / highland ${pct(counts.highland)}% / mountain ${pct(counts.mountain)}%)  ` +
      `${countryNames.length} countries`,
  );
}

async function main() {
  // `npm run build-maps -- --only usa` rebuilds one map without touching
  // the others' files.
  const onlyIndex = process.argv.indexOf('--only');
  const only = onlyIndex >= 0 ? process.argv[onlyIndex + 1]?.split(',') : undefined;
  const specs = only ? MAP_SPECS.filter((spec) => only.includes(spec.id)) : MAP_SPECS;
  if (specs.length === 0) throw new Error(`No map matches --only ${only?.join(',')}`);

  const collections = new Map<NaturalEarthScale, Awaited<ReturnType<typeof fetchNaturalEarthCountries>>>();
  // Only maps with counties need real places to name them after; skip the
  // fetch and parse entirely when rebuilding one that doesn't.
  const places = specs.some((spec) => spec.tilesPerCounty) ? await fetchGeoNamesCities() : [];
  for (const spec of specs) {
    const scale = spec.detail ?? '110m';
    if (!collections.has(scale)) collections.set(scale, await fetchNaturalEarthCountries(scale));
    await compileMap(spec, collections.get(scale)!, places);
  }
  console.log(`\nCompiled ${specs.length} map${specs.length === 1 ? '' : 's'} into public/maps/`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
