import { describe, expect, it } from 'vitest';
import { Terrain, TileMap } from '../TileMap';
import { findWaterPath, isCoastal } from './WaterPath';

/** All ocean, so land is only what a test deliberately adds. */
function ocean(size = 40) {
  return new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Ocean));
}

describe('findWaterPath', () => {
  it('never routes a ship over land', () => {
    const map = ocean();
    // A wall down the middle with a gap only at the very top.
    for (let y = 5; y < 40; y++) map.terrain[map.index(20, y)] = Terrain.Plains;
    map.terrain[map.index(5, 20)] = Terrain.Plains; // origin shore
    map.terrain[map.index(35, 20)] = Terrain.Plains; // destination shore

    const path = findWaterPath(map, map.index(5, 20), map.index(35, 20));
    expect(path).toBeDefined();
    for (const tile of path!) {
      expect(map.terrain[tile]).toBe(Terrain.Ocean);
    }
  });

  it('goes around an obstacle rather than through it', () => {
    const map = ocean();
    for (let y = 5; y < 40; y++) map.terrain[map.index(20, y)] = Terrain.Plains;
    map.terrain[map.index(5, 20)] = Terrain.Plains;
    map.terrain[map.index(35, 20)] = Terrain.Plains;

    const path = findWaterPath(map, map.index(5, 20), map.index(35, 20))!;
    // The only gap is above y=5, so the route has to climb to reach it.
    const highest = Math.min(...path.map((tile) => map.coordsOf(tile).y));
    expect(highest).toBeLessThan(5);
    // and that detour makes it longer than the 30-tile straight line
    expect(path.length).toBeGreaterThan(30);
  });

  it('reports no route when the destination sits on a separate sea', () => {
    const map = ocean();
    // A sealed ring of land enclosing a private lake with a shore inside it.
    for (let x = 28; x <= 36; x++) {
      map.terrain[map.index(x, 28)] = Terrain.Plains;
      map.terrain[map.index(x, 36)] = Terrain.Plains;
    }
    for (let y = 28; y <= 36; y++) {
      map.terrain[map.index(28, y)] = Terrain.Plains;
      map.terrain[map.index(36, y)] = Terrain.Plains;
    }
    map.terrain[map.index(32, 32)] = Terrain.Plains; // island in the lake
    map.terrain[map.index(5, 5)] = Terrain.Plains; // shore out on the open sea

    expect(findWaterPath(map, map.index(5, 5), map.index(32, 32))).toBeUndefined();
  });

  it('crosses a one-tile strait between adjacent shores', () => {
    const map = ocean(10);
    map.terrain[map.index(4, 5)] = Terrain.Plains;
    map.terrain[map.index(6, 5)] = Terrain.Plains;

    const path = findWaterPath(map, map.index(4, 5), map.index(6, 5))!;
    expect(path).toBeDefined();
    expect(path.every((tile) => map.terrain[tile] === Terrain.Ocean)).toBe(true);
  });

  it('knows which tiles can put to sea', () => {
    const map = ocean(20);
    for (let y = 8; y <= 12; y++) {
      for (let x = 8; x <= 12; x++) map.terrain[map.index(x, y)] = Terrain.Plains;
    }
    expect(isCoastal(map, map.index(8, 8))).toBe(true); // edge of the island
    expect(isCoastal(map, map.index(10, 10))).toBe(false); // its interior
  });
});
