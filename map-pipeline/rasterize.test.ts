import { describe, expect, it } from 'vitest';
import type { Ring } from './fetch-natural-earth.js';
import { rasterizeMultiPolygons } from './rasterize.js';

const LAND = 1;
const WATER = 0;

describe('rasterizeMultiPolygons', () => {
  const bbox = { minLon: 0, maxLon: 10, minLat: 0, maxLat: 10 };

  it('fills a simple square polygon', () => {
    const squareRing: Ring = [
      [2, 2],
      [8, 2],
      [8, 8],
      [2, 8],
    ];
    // one feature -> one multipolygon -> one polygon -> one ring (no holes)
    const grid = rasterizeMultiPolygons([[[squareRing]]], { width: 10, height: 10, bbox });

    expect(grid[5 * 10 + 5]).toBe(LAND);
    expect(grid[0]).toBe(WATER);
    expect(grid[9 * 10 + 9]).toBe(WATER);
  });

  it('leaves a hole unfilled (even-odd rule across rings)', () => {
    const outerRing: Ring = [
      [1, 1],
      [9, 1],
      [9, 9],
      [1, 9],
    ];
    const holeRing: Ring = [
      [4, 4],
      [6, 4],
      [6, 6],
      [4, 6],
    ];
    const grid = rasterizeMultiPolygons([[[outerRing, holeRing]]], { width: 10, height: 10, bbox });

    expect(grid[2 * 10 + 2]).toBe(LAND); // inside outer, outside hole
    expect(grid[5 * 10 + 5]).toBe(WATER); // inside the hole
  });

  it('handles multiple disjoint polygons (e.g. mainland + island)', () => {
    // lon [0,3] x lat [0,3] -> low latitude, so it rasterizes near the
    // BOTTOM of the grid (y is flipped so north stays up)
    const mainlandRing: Ring = [
      [0, 0],
      [3, 0],
      [3, 3],
      [0, 3],
    ];
    // lon [7,9] x lat [7,9] -> high latitude, rasterizes near the top
    const islandRing: Ring = [
      [7, 7],
      [9, 7],
      [9, 9],
      [7, 9],
    ];
    const grid = rasterizeMultiPolygons([[[mainlandRing], [islandRing]]], { width: 10, height: 10, bbox });

    expect(grid[8 * 10 + 1]).toBe(LAND); // mainland: bottom-left
    expect(grid[2 * 10 + 8]).toBe(LAND); // island: top-right
    expect(grid[5 * 10 + 5]).toBe(WATER);
  });

  it('ignores polygons entirely outside the bbox', () => {
    const farAway: Ring = [
      [100, 100],
      [110, 100],
      [110, 110],
      [100, 110],
    ];
    const grid = rasterizeMultiPolygons([[[farAway]]], { width: 10, height: 10, bbox });

    expect(grid.every((v) => v === WATER)).toBe(true);
  });
});
