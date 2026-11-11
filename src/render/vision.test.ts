import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from '../sim/realm/CountyMap';
import { visibleFrom } from './vision';

/** 0 - 1 - [2 mountain] - 3 - 4, with a pass straight from 1 to 3 over the range. */
function range(): CountyMap {
  const terrain = ['plains', 'plains', 'mountain', 'plains', 'plains'] as const;
  const counties: CountyInfo[] = terrain.map((t, id) => ({
    id,
    name: `County ${id}`,
    seatTile: id * 10,
    tileCount: 100,
    neighbours: [id - 1, id + 1].filter((n) => n >= 0 && n < terrain.length),
    coastal: false,
    terrain: t,
  }));
  const ids = new Uint16Array(50);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  return new CountyMap(50, 1, ids, counties, [], [{ a: 1, b: 3 }]);
}

describe('what a crown can see', () => {
  it('sees a mountain range bordering its land, but nothing behind it — not even through a pass', () => {
    const seen = visibleFrom(range(), [0], 2);
    expect(seen.has(1)).toBe(true);
    expect(seen.has(2)).toBe(true); // the mountains themselves
    expect(seen.has(3)).toBe(false); // the land behind them
    expect(seen.has(4)).toBe(false);
  });

  it('sees the mountains as a skyline even just beyond its own reach', () => {
    const seen = visibleFrom(range(), [0], 1);
    expect(seen.has(1)).toBe(true);
    expect(seen.has(2)).toBe(true);
    expect(seen.has(3)).toBe(false);
  });

  it('sees the far side once someone stands there', () => {
    const seen = visibleFrom(range(), [0, 4], 1);
    expect(seen.has(3)).toBe(true);
  });
});
