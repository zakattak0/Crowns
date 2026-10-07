import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isLand, Terrain } from '../src/sim/TileMap.js';
import {
  fetchNaturalEarthCountries,
  toMultiPolygon,
  type MultiPolygonCoords,
  type NaturalEarthFeature,
} from './fetch-natural-earth.js';
import { countyName } from './county-names.js';
import { generateCounties } from './generate-counties.js';
import { generateTerrain } from './generate-terrain.js';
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
  {
    id: 'europe-small',
    displayName: 'Europe (Small)',
    description: 'The heart of Europe, tightly drawn. Short games with nowhere to hide.',
    // Trimmed to the crowded core -- Iberia through Poland, Ireland down to
    // Greece -- dropping the empty far north and east that make the full map
    // a long game.
    bbox: { minLon: -11, maxLon: 32, minLat: 35, maxLat: 61 },
    pixelsPerDegree: 12,
    seed: 8121,
    // ~94k land tiles / 340 => roughly 275 counties, which reads like a
    // medieval political map rather than a grid.
    tilesPerCounty: 340,
  },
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

async function compileMap(spec: MapSpec, collection: Awaited<ReturnType<typeof fetchNaturalEarthCountries>>) {
  const included = collection.features.filter((f: NaturalEarthFeature) => isFeatureIncluded(f, spec.onlyCountries));
  if (included.length === 0) throw new Error(`Map "${spec.id}" matched no countries`);

  const multiPolygons = included.map((f: NaturalEarthFeature) => toMultiPolygon(f.geometry));
  const bbox = spec.bbox ?? computeBBox(multiPolygons);

  const visible = included.filter((_: NaturalEarthFeature, i: number) => intersectsBBox(multiPolygons[i], bbox));
  const visiblePolygons = multiPolygons.filter((mp: MultiPolygonCoords) => intersectsBBox(mp, bbox));

  const width = Math.round((bbox.maxLon - bbox.minLon) * spec.pixelsPerDegree);
  const height = Math.round((bbox.maxLat - bbox.minLat) * spec.pixelsPerDegree);

  const landMask = rasterizeMultiPolygons(visiblePolygons, { width, height, bbox });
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
    ? generateCounties(terrain, width, height, { targetTilesPerCounty: spec.tilesPerCounty, seed: spec.seed, bbox })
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
    source: 'Natural Earth 1:110m Cultural Vectors (public domain), via nvkelso/natural-earth-vector',
    countryNames,
    counties: countyGrid
      ? countyGrid.counties.map((county, index) => ({
          id: county.id,
          name: countyName(index),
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
  const collection = await fetchNaturalEarthCountries();
  for (const spec of MAP_SPECS) {
    await compileMap(spec, collection);
  }
  console.log(`\nCompiled ${MAP_SPECS.length} maps into public/maps/`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
