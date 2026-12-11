import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const CITIES_URL = 'https://download.geonames.org/export/dump/cities1000.zip';
const ZIP_CACHE_PATH = path.resolve(process.cwd(), 'map-pipeline/.cache/cities1000.zip');
const TXT_CACHE_PATH = path.resolve(process.cwd(), 'map-pipeline/.cache/cities1000.txt');

export interface GeoPlace {
  /** The place's own name, in its own script -- shown to nobody, kept for reference. */
  name: string;
  /** Romanized, punctuation-safe form -- what a county is actually named after. */
  asciiName: string;
  lat: number;
  lon: number;
  population: number;
  /** ISO 3166-1 alpha-2, e.g. "JP" -- GeoNames' own code, not Natural Earth's alpha-3. */
  countryCode: string;
}

/**
 * GeoNames' "cities1000" dump (CC BY 4.0): every place on Earth with a
 * population of 1,000 or more, or that is some level of administrative
 * seat regardless of size -- real towns and cities at their real
 * coordinates, for naming counties after the place actually there. Natural
 * Earth's own gazetteer (~7,000 places worldwide) is too sparse for this:
 * a map of a few hundred counties would run out of nearby names well before
 * running out of counties. Cached to disk after the first fetch.
 */
export async function fetchGeoNamesCities(): Promise<GeoPlace[]> {
  const text = await loadCitiesText();
  const places: GeoPlace[] = [];
  for (const line of text.split('\n')) {
    if (!line) continue;
    // GeoNames' tab-separated columns: geonameid, name, asciiname,
    // alternatenames, latitude, longitude, feature class, feature code,
    // country code, cc2, admin1-4 codes, population, elevation, dem,
    // timezone, modification date.
    const cols = line.split('\t');
    const name = cols[1];
    const asciiName = cols[2];
    const lat = Number(cols[4]);
    const lon = Number(cols[5]);
    const countryCode = cols[8];
    const population = Number(cols[14]);
    if (!asciiName || !countryCode || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    places.push({ name, asciiName, lat, lon, population, countryCode });
  }
  return places;
}

async function loadCitiesText(): Promise<string> {
  if (existsSync(TXT_CACHE_PATH)) return readFileSync(TXT_CACHE_PATH, 'utf-8');

  if (!existsSync(ZIP_CACHE_PATH)) {
    const res = await fetch(CITIES_URL);
    if (!res.ok) throw new Error(`Failed to fetch GeoNames cities: ${res.status} ${res.statusText}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    mkdirSync(path.dirname(ZIP_CACHE_PATH), { recursive: true });
    writeFileSync(ZIP_CACHE_PATH, buffer);
  }

  // GeoNames ships the dump as a zip; Node has no built-in unzip (zlib
  // handles gzip/deflate streams, not the zip container), and adding a
  // dependency for one build-time extraction isn't worth it when `unzip`
  // is already on every machine this pipeline runs on.
  let text: string;
  try {
    text = execFileSync('unzip', ['-p', ZIP_CACHE_PATH, 'cities1000.txt'], {
      maxBuffer: 1024 * 1024 * 64,
      encoding: 'utf-8',
    });
  } catch (err) {
    throw new Error(
      `Failed to extract cities1000.txt from ${ZIP_CACHE_PATH} -- is "unzip" installed? (${(err as Error).message})`,
    );
  }
  writeFileSync(TXT_CACHE_PATH, text);
  return text;
}
