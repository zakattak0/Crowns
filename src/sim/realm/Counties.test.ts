import { describe, expect, it } from 'vitest';
import { loadCompiledCounties } from './loadCompiledCounties';


describe('the shipped Europe (Small) map', () => {
  const map = loadCompiledCounties('europe-small');

  it('is carved into counties of broadly similar size', () => {
    expect(map.count).toBeGreaterThan(150);

    const sizes = map.counties.map((c) => c.tileCount).sort((a, b) => a - b);
    const median = sizes[Math.floor(sizes.length / 2)];
    // Most counties should sit close to the median — the point of relaxing the
    // partition is that no county is wildly larger than its neighbours.
    const typical = sizes.filter((s) => s > median * 0.4 && s < median * 1.8).length;
    expect(typical / sizes.length).toBeGreaterThan(0.85);
  });

  it('gives every county a seat on its own land and at least one neighbour', () => {
    const mainland = map.counties.filter((c) => c.neighbours.length > 0);
    expect(mainland.length / map.count).toBeGreaterThan(0.9); // only islands stand alone

    for (const county of map.counties) {
      expect(map.countyAt(county.seatTile)).toBe(county.id);
    }
  });

  it('has symmetric adjacency, so marching is never one-way', () => {
    for (const county of map.counties) {
      for (const neighbour of county.neighbours) {
        expect(map.info(neighbour)!.neighbours).toContain(county.id);
      }
    }
  });
});

