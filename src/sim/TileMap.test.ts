import { describe, expect, it } from 'vitest';
import { Terrain, TileMap } from './TileMap';

describe('TileMap', () => {
  it('round-trips index <-> coordinates', () => {
    const map = new TileMap(10, 7);
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const idx = map.index(x, y);
        expect(map.coordsOf(idx)).toEqual({ x, y });
      }
    }
  });

  it('reports terrain set on the backing typed array', () => {
    const map = new TileMap(4, 4);
    map.terrain[map.index(2, 1)] = Terrain.Plains;
    expect(map.terrainAt(2, 1)).toBe(Terrain.Plains);
    expect(map.terrainAt(0, 0)).toBe(Terrain.Void);
  });

  it('returns only in-bounds 4-connected neighbors', () => {
    const map = new TileMap(3, 3);
    expect(map.neighbors4(map.index(0, 0))).toEqual([map.index(1, 0), map.index(0, 1)]);
    expect(map.neighbors4(map.index(1, 1))).toHaveLength(4);
  });
});
