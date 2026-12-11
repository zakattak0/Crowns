import { describe, expect, it } from 'vitest';
import { loadCompiledCounties } from './loadCompiledCounties';
import { seatQuality, seatRivals } from './Seating';

describe('rival seating', () => {
  const map = loadCompiledCounties('europe-m');
  const homes = map.counties.filter((c) => c.terrain === 'plains').filter((_, i) => i % 25 === 0);

  it('never seats a rival on a mountain, beside another seat, or twice', () => {
    for (const home of homes) {
      const seats = [home.id, ...seatRivals(map, home.id, 6)];
      expect(seats).toHaveLength(7);
      expect(new Set(seats).size).toBe(7);
      for (const seat of seats.slice(1)) {
        expect(map.info(seat)!.terrain).not.toBe('mountain');
        for (const other of seats) if (other !== seat) expect(map.info(other)!.neighbours).not.toContain(seat);
      }
    }
  });

  it('gives rivals comparable open land, unlike seating by distance alone', () => {
    const spreads = homes.map((home) => {
      const lands = seatRivals(map, home.id, 6).map((seat) => seatQuality(map, seat).land);
      return Math.max(...lands) - Math.min(...lands);
    });
    spreads.sort((a, b) => a - b);
    // Seating by distance alone left a median gap of 18 counties on this map.
    expect(spreads[Math.floor(spreads.length / 2)]).toBeLessThanOrEqual(6);
  });

  it('stops short rather than crowding a map with no room left', () => {
    const small = loadCompiledCounties('europe-s');
    const seats = seatRivals(small, small.counties.find((c) => c.terrain === 'plains')!.id, 200);
    expect(seats.length).toBeGreaterThan(5);
    expect(seats.length).toBeLessThan(200);
  });
});
