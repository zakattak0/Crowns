import type { GeoPlace } from './fetch-geonames.js';
import type { GeoBBox } from './rasterize.js';
import { countyName } from './county-names.js';

export type FallbackName = (index: number) => string;

/** How far outside a map's own bbox a candidate place may sit -- a real town
 * just past the edge is still the right name for a county right at the
 * border; one any farther out wouldn't be. */
const CANDIDATE_BBOX_PADDING_DEGREES = 1;

/** How many of a county's nearest candidates are considered in the first,
 * priority-ordered pass -- see `nameCountiesFromRealPlaces`. */
const TOP_K = 60;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/** Great-circle distance in kilometres -- plain lon/lat distance would favour
 * east-west moves too heavily once a map reaches Japan's or Europe's latitudes. */
function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadiusKm = 6371;
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * earthRadiusKm * Math.asin(Math.sqrt(a));
}

/** A county's seat tile, decoded back to the real-world coordinate it sits at. */
export function tileToLonLat(tile: number, width: number, height: number, bbox: GeoBBox): [lon: number, lat: number] {
  const x = tile % width;
  const y = (tile - x) / width;
  const lon = bbox.minLon + ((x + 0.5) / width) * (bbox.maxLon - bbox.minLon);
  const lat = bbox.maxLat - ((y + 0.5) / height) * (bbox.maxLat - bbox.minLat);
  return [lon, lat];
}

/**
 * Names every county after the real place nearest its seat tile, rather than
 * a plausible-sounding invention -- the point being accuracy to the map's
 * actual geography, not just a name that reads as the right nationality.
 *
 * Assignment is greedy across the *whole* map at once, by ascending distance,
 * so the closest county/place pairs everywhere lock in before any place is
 * ruled out -- a crowded region doesn't use up a name that a remote county
 * would otherwise have been the closest claimant of. Each real place and each
 * resulting name is used at most once, so no two counties on the same map end
 * up named the same real town.
 *
 * `countryCodes` restricts candidates to those GeoNames alpha-2 codes --
 * essential for a map like Japan's, whose bbox also catches the tip of Korea
 * and the south of Sakhalin, which must never supply a Japanese county's name.
 * Omit it for a map whose playable land already spans several countries (a
 * county there should be named after whichever real country's town is
 * actually closest).
 */
export function nameCountiesFromRealPlaces(
  seatTiles: number[],
  width: number,
  height: number,
  bbox: GeoBBox,
  places: GeoPlace[],
  options: { countryCodes?: string[]; fallbackName?: FallbackName } = {},
): string[] {
  const padded: GeoBBox = {
    minLon: bbox.minLon - CANDIDATE_BBOX_PADDING_DEGREES,
    maxLon: bbox.maxLon + CANDIDATE_BBOX_PADDING_DEGREES,
    minLat: bbox.minLat - CANDIDATE_BBOX_PADDING_DEGREES,
    maxLat: bbox.maxLat + CANDIDATE_BBOX_PADDING_DEGREES,
  };
  const candidates = places.filter((p) => {
    if (p.lon < padded.minLon || p.lon > padded.maxLon || p.lat < padded.minLat || p.lat > padded.maxLat) return false;
    if (options.countryCodes && !options.countryCodes.includes(p.countryCode)) return false;
    return true;
  });

  const seatPoints = seatTiles.map((tile) => tileToLonLat(tile, width, height, bbox));
  const distances = seatPoints.map(([lon, lat]) =>
    candidates
      .map((place, placeIndex) => ({ placeIndex, distance: haversineKm(lat, lon, place.lat, place.lon) }))
      .sort((a, b) => a.distance - b.distance),
  );

  const names = new Array<string | undefined>(seatPoints.length).fill(undefined);
  const usedPlaces = new Set<number>();
  const usedNames = new Set<string>();

  const claim = (county: number, placeIndex: number): boolean => {
    if (names[county] !== undefined || usedPlaces.has(placeIndex)) return false;
    const place = candidates[placeIndex];
    const key = place.asciiName.trim().toLowerCase();
    if (!key || usedNames.has(key)) return false;
    names[county] = place.asciiName.trim();
    usedPlaces.add(placeIndex);
    usedNames.add(key);
    return true;
  };

  // Priority pass: every county's nearest candidates, in one global queue
  // ordered by distance, so the truly closest pairs anywhere are settled
  // first regardless of which county they belong to.
  const priorityPairs: { county: number; placeIndex: number; distance: number }[] = [];
  for (let county = 0; county < distances.length; county++) {
    for (const { placeIndex, distance } of distances[county].slice(0, TOP_K)) priorityPairs.push({ county, placeIndex, distance });
  }
  priorityPairs.sort((a, b) => a.distance - b.distance);
  for (const { county, placeIndex } of priorityPairs) claim(county, placeIndex);

  // Leftover pass: a county whose nearest candidates were all claimed by
  // closer rivals (rare, but possible in a dense cluster) just takes the
  // nearest name still free, however far down its own list that is.
  for (let county = 0; county < distances.length; county++) {
    if (names[county] !== undefined) continue;
    for (const { placeIndex } of distances[county]) if (claim(county, placeIndex)) break;
  }

  // Last resort: no real place was available at all (the candidate pool ran
  // dry) -- falls back to a procedural name rather than leaving a county
  // blank. Shouldn't happen at any map's actual county counts.
  const fallbackName = options.fallbackName ?? countyName;
  return names.map((name, index) => name ?? fallbackName(index));
}
