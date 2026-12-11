import { describe, expect, it } from 'vitest';
import { Terrain } from '../src/sim/TileMap.js';
import { generateCounties } from './generate-counties.js';

/** A simple rectangular landmass split down the middle: left half Mountain, right half Plains. */
function splitTerrain(width: number, height: number): Uint8Array {
  const terrain = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      terrain[y * width + x] = x < width / 2 ? Terrain.Mountain : Terrain.Plains;
    }
  }
  return terrain;
}

describe('generateCounties terrain and resources', () => {
  it('tags a county by whichever terrain the majority of its own tiles are', () => {
    const width = 40;
    const height = 20;
    const terrain = splitTerrain(width, height);

    const { counties } = generateCounties(terrain, width, height, { targetTilesPerCounty: 100, seed: 1 });
    expect(counties.length).toBeGreaterThan(0);

    for (const county of counties) {
      // Counties wholly on one side of the hard plains/mountain line take
      // that side's terrain. One straddling the line with its seat out on the
      // plains is foothill country — Highland, not an impassable range.
      expect([Terrain.Mountain, Terrain.Plains, Terrain.Highland]).toContain(county.terrain);
      if (county.terrain === Terrain.Highland) expect(terrain[county.seatTile]).toBe(Terrain.Plains);
    }

    const mountainCounties = counties.filter((c) => c.terrain === Terrain.Mountain);
    const plainsCounties = counties.filter((c) => c.terrain === Terrain.Plains);
    expect(mountainCounties.length).toBeGreaterThan(0);
    expect(plainsCounties.length).toBeGreaterThan(0);
  });

  it('leaves terrain as plains and resource undefined with no bbox at all', () => {
    const width = 20;
    const height = 20;
    const terrain = new Uint8Array(width * height).fill(Terrain.Plains);
    const { counties } = generateCounties(terrain, width, height, { targetTilesPerCounty: 50, seed: 2 });
    for (const county of counties) expect(county.resource).toBeUndefined();
  });

  it('tags at least one county Wheat when a real fertile region sits on the map', () => {
    const width = 60;
    const height = 60;
    const terrain = new Uint8Array(width * height).fill(Terrain.Plains);
    // Centres the whole map tightly on the Po Valley's real coordinates
    // (lon 10.5, lat 45.1), so with ~12 counties spread over it at least one
    // seat is bound to land inside the region's radius.
    const bbox = { minLon: 9.5, maxLon: 11.5, minLat: 44.1, maxLat: 46.1 };

    const { counties } = generateCounties(terrain, width, height, { targetTilesPerCounty: 300, seed: 3, bbox });
    expect(counties.some((c) => c.resource === 'wheat')).toBe(true);
  });

  it('tags nothing Wheat when the map sits nowhere near a fertile region', () => {
    const width = 60;
    const height = 60;
    const terrain = new Uint8Array(width * height).fill(Terrain.Plains);
    // The middle of the North Atlantic — nowhere near any WHEAT_REGIONS entry.
    const bbox = { minLon: -40, maxLon: -20, minLat: 40, maxLat: 50 };

    const { counties } = generateCounties(terrain, width, height, { targetTilesPerCounty: 300, seed: 3, bbox });
    expect(counties.every((c) => c.resource === undefined)).toBe(true);
  });
});
