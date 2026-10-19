import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { findCountyPath } from './CountyPath';

/** Builds a county map from an adjacency list, so a test can draw its own shape. */
function mapOf(neighbours: number[][]): CountyMap {
  const counties: CountyInfo[] = neighbours.map((list, id) => ({
    id,
    name: `County ${id}`,
    seatTile: id,
    tileCount: 100,
    neighbours: list,
    coastal: false,
  }));
  const ids = new Uint16Array(neighbours.length);
  for (let i = 0; i < ids.length; i++) ids[i] = i;
  return new CountyMap(neighbours.length, 1, ids, counties);
}

/** 0-1-2-3-4 in a row. */
const chain = mapOf([[1], [0, 2], [1, 3], [2, 4], [3]]);

describe('findCountyPath', () => {
  const open = () => true;

  it('gives an empty road when the army is already there', () => {
    expect(findCountyPath(chain, 2, 2, open)).toEqual([]);
  });

  it('lists every county crossed, the destination last', () => {
    expect(findCountyPath(chain, 0, 3, open)).toEqual([1, 2, 3]);
  });

  it('takes the shorter way round when there are two', () => {
    // A ring of six, so one way is two hops and the other four.
    const ring = mapOf([
      [5, 1],
      [0, 2],
      [1, 3],
      [2, 4],
      [3, 5],
      [4, 0],
    ]);
    expect(findCountyPath(ring, 0, 2, open)).toEqual([1, 2]);
    expect(findCountyPath(ring, 0, 4, open)).toEqual([5, 4]);
  });

  it('takes the faster road even when it crosses more counties', () => {
    // 0 can reach 2 in two hops by sea (0~1~2), or in three by road
    // (0-3-4-2). Two strait crossings take longer than three land legs, so
    // the road wins despite crossing more counties.
    const counties: CountyInfo[] = [
      { id: 0, name: 'A', seatTile: 0, tileCount: 100, neighbours: [3], coastal: true, seaLinks: [1] },
      { id: 1, name: 'B', seatTile: 1, tileCount: 100, neighbours: [], coastal: true, seaLinks: [0, 2] },
      { id: 2, name: 'C', seatTile: 2, tileCount: 100, neighbours: [4], coastal: true, seaLinks: [1] },
      { id: 3, name: 'D', seatTile: 3, tileCount: 100, neighbours: [0, 4], coastal: false },
      { id: 4, name: 'E', seatTile: 4, tileCount: 100, neighbours: [3, 2], coastal: false },
    ];
    const ids = new Uint16Array([0, 1, 2, 3, 4]);
    const map = new CountyMap(5, 1, ids, counties);
    expect(findCountyPath(map, 0, 2, open)).toEqual([3, 4, 2]);
  });

  it('routes around a county it may not enter', () => {
    const ring = mapOf([
      [3, 1],
      [0, 2],
      [1, 3],
      [2, 0],
    ]);
    // County 1 is barred, so the only way to 2 is the long way through 3.
    expect(findCountyPath(ring, 0, 2, (id) => id !== 1)).toEqual([3, 2]);
  });

  it('finds no road when the only way is barred', () => {
    expect(findCountyPath(chain, 0, 4, (id) => id !== 2)).toBeUndefined();
  });

  it('finds no road to a county the army may not enter at all', () => {
    expect(findCountyPath(chain, 0, 3, (id) => id !== 3)).toBeUndefined();
  });

  it('finds no road to a county with no land connection', () => {
    const islands = mapOf([[1], [0], [3], [2]]);
    expect(findCountyPath(islands, 0, 3, open)).toBeUndefined();
  });
});
