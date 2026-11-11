/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCompiledCounties } from './loadCompiledCounties';
import { NO_COUNTY } from './CountyMap';
import { isLand } from '../TileMap';

/**
 * The United States map: only the contiguous mainland is carved into
 * counties. Canada, Mexico and every island — American or not — are drawn
 * as land but belong to no county, so nothing can ever enter, settle or own
 * them. Checked against real places rather than tile counts, so a pipeline
 * change that shifts a border shows up as a named city on the wrong side.
 */
describe('the United States map', () => {
  const base = path.resolve(process.cwd(), 'public/maps/usa-m');
  const manifest = JSON.parse(readFileSync(path.join(base, 'manifest.json'), 'utf8'));
  const terrain = new Uint8Array(readFileSync(path.join(base, 'map.bin')));
  const map = loadCompiledCounties('usa-m');

  const tileAt = (lon: number, lat: number) => {
    const { minLon, maxLon, minLat, maxLat } = manifest.bbox;
    const x = Math.floor(((lon - minLon) / (maxLon - minLon)) * manifest.width);
    const y = Math.floor(((maxLat - lat) / (maxLat - minLat)) * manifest.height);
    return y * manifest.width + x;
  };
  const countyAt = (lon: number, lat: number) => map.ids[tileAt(lon, lat)];

  it('is carved into a few hundred counties, the same scale as Europe', () => {
    expect(map.count).toBeGreaterThan(240);
    expect(map.count).toBeLessThan(310);
  });

  it.each([
    ['Kansas City', -94.6, 39.1],
    ['Denver', -104.99, 39.74],
    ['Atlanta', -84.4, 33.75],
    ['Seattle', -122.3, 47.6],
    ['Boston', -71.1, 42.36],
    ['Dallas', -96.8, 32.8],
  ])('gives %s a county', (_name, lon, lat) => {
    expect(countyAt(lon, lat)).not.toBe(NO_COUNTY);
  });

  it.each([
    ['Toronto', -79.4, 43.7],
    ['Montreal', -73.6, 45.5],
    ['Winnipeg', -97.1, 49.9],
    ['Monterrey', -100.3, 25.7],
    ['Chihuahua', -106.1, 28.6],
    ['Havana', -82.4, 23.1],
  ])('draws %s as land no one can hold', (_name, lon, lat) => {
    expect(isLand(terrain[tileAt(lon, lat)])).toBe(true);
    expect(countyAt(lon, lat)).toBe(NO_COUNTY);
  });

  it('cuts the Great Lakes out as water', () => {
    expect(isLand(terrain[tileAt(-87.0, 43.8)])).toBe(false); // Lake Michigan
    expect(isLand(terrain[tileAt(-87.5, 47.6)])).toBe(false); // Lake Superior
  });

  it('never links a county to anywhere off the mainland, and leaves no county unreachable', () => {
    const passable = map.counties.filter((c) => c.terrain !== 'mountain').map((c) => c.id);
    const seen = new Set([passable[0]]);
    const queue = [passable[0]];
    for (let head = 0; head < queue.length; head++) {
      for (const next of map.connections(queue[head])) {
        expect(map.info(next)).toBeDefined();
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    expect(seen.size).toBe(passable.length);
  });
});
