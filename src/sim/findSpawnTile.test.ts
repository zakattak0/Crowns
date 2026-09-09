import { describe, expect, it } from 'vitest';
import { findSpawnTile } from './findSpawnTile';
import { Terrain, TileMap } from './TileMap';

describe('findSpawnTile', () => {
  it('returns the starting tile if it is already land', () => {
    const map = new TileMap(5, 5, new Uint8Array(25).fill(Terrain.Plains));
    expect(findSpawnTile(map, 2, 2)).toBe(map.index(2, 2));
  });

  it('spirals outward to the nearest land tile when the start is water', () => {
    const terrain = new Uint8Array(25).fill(Terrain.Ocean);
    const map = new TileMap(5, 5, terrain);
    map.terrain[map.index(4, 2)] = Terrain.Plains; // 2 tiles east of center

    expect(findSpawnTile(map, 2, 2)).toBe(map.index(4, 2));
  });

  it('throws when the map has no land at all', () => {
    const map = new TileMap(3, 3, new Uint8Array(9).fill(Terrain.Ocean));
    expect(() => findSpawnTile(map, 1, 1)).toThrow();
  });
});
