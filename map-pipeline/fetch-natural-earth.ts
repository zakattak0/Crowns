import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * How finely a map's coastlines are traced. 1:110m is plenty for a
 * continent; a map of islands needs 1:10m, which follows the real coast
 * closely enough to read as the country it is.
 */
export type NaturalEarthScale = '110m' | '10m';

const sourceUrl = (scale: NaturalEarthScale) =>
  `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_${scale}_admin_0_countries.geojson`;
const cachePath = (scale: NaturalEarthScale) =>
  path.resolve(process.cwd(), `map-pipeline/.cache/ne_${scale}_admin_0_countries.geojson`);

export type LonLat = [number, number];
export type Ring = LonLat[];
export type PolygonCoords = Ring[];
export type MultiPolygonCoords = PolygonCoords[];

export interface NaturalEarthFeature {
  type: 'Feature';
  properties: Record<string, unknown> & {
    ISO_A3?: string;
    ADM0_A3?: string;
    ADMIN?: string;
    NAME?: string;
  };
  geometry:
    | { type: 'Polygon'; coordinates: PolygonCoords }
    | { type: 'MultiPolygon'; coordinates: MultiPolygonCoords };
}

export interface NaturalEarthCollection {
  type: 'FeatureCollection';
  features: NaturalEarthFeature[];
}

/**
 * Fetches Natural Earth's admin-0 country boundaries (public domain) at the
 * given scale. Cached to disk after the first fetch so re-running the map
 * pipeline doesn't hit the network every time.
 */
export async function fetchNaturalEarthCountries(scale: NaturalEarthScale = '110m'): Promise<NaturalEarthCollection> {
  const CACHE_PATH = cachePath(scale);
  if (existsSync(CACHE_PATH)) {
    return JSON.parse(readFileSync(CACHE_PATH, 'utf-8'));
  }

  const res = await fetch(sourceUrl(scale));
  if (!res.ok) {
    throw new Error(`Failed to fetch Natural Earth data: ${res.status} ${res.statusText}`);
  }
  const text = await res.text();

  mkdirSync(path.dirname(CACHE_PATH), { recursive: true });
  writeFileSync(CACHE_PATH, text);

  return JSON.parse(text);
}

const LAKES_URL = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_110m_lakes.geojson';
const LAKES_CACHE_PATH = path.resolve(process.cwd(), 'map-pipeline/.cache/ne_110m_lakes.geojson');

/**
 * Natural Earth's 1:110m lakes (public domain) — the country outlines run
 * straight across lakes, so a map that wants the Great Lakes to be water
 * has to cut these back out of the land. Cached the same way as countries.
 */
export async function fetchNaturalEarthLakes(): Promise<NaturalEarthCollection> {
  if (existsSync(LAKES_CACHE_PATH)) {
    return JSON.parse(readFileSync(LAKES_CACHE_PATH, 'utf-8'));
  }

  const res = await fetch(LAKES_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Natural Earth lakes: ${res.status} ${res.statusText}`);
  }
  const text = await res.text();

  mkdirSync(path.dirname(LAKES_CACHE_PATH), { recursive: true });
  writeFileSync(LAKES_CACHE_PATH, text);

  return JSON.parse(text);
}

/** Normalizes a Polygon or MultiPolygon feature to a flat list of polygons. */
export function toMultiPolygon(geometry: NaturalEarthFeature['geometry']): MultiPolygonCoords {
  return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
}
