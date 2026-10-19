import { describe, expect, it } from 'vitest';
import { loadCompiledCounties } from './loadCompiledCounties';
import { CountyMap, type CountyInfo } from './CountyMap';
import { findCountyPath } from './CountyPath';
import { MARCH_TICKS, SEA_CROSSING_TICKS } from './Armies';
import { RealmSimulation } from './RealmSimulation';

/**
 * Two islands: counties 0-1 on one, 2-3 on the other, with a strait joining
 * 1 and 2. Nothing else connects them, so any crossing must use the strait.
 */
function strait(): CountyMap {
  const counties: CountyInfo[] = [
    { id: 0, name: 'Westhome', seatTile: 0, tileCount: 100, neighbours: [1], coastal: true, seaLinks: [] },
    { id: 1, name: 'Westshore', seatTile: 10, tileCount: 100, neighbours: [0], coastal: true, seaLinks: [2] },
    { id: 2, name: 'Eastshore', seatTile: 20, tileCount: 100, neighbours: [3], coastal: true, seaLinks: [1] },
    { id: 3, name: 'Easthome', seatTile: 30, tileCount: 100, neighbours: [2], coastal: true, seaLinks: [] },
  ];
  const ids = new Uint16Array(40);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  return new CountyMap(40, 1, ids, counties, [{ a: 1, b: 2, fromTile: 14, toTile: 25 }]);
}

function run(sim: RealmSimulation, ticks: number) {
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('straits on the compiled map', () => {
  const map = loadCompiledCounties('europe-small');

  it('finds crossings, and not too many of them', () => {
    expect(map.crossings.length).toBeGreaterThan(10);
    expect(map.crossings.length).toBeLessThan(60);
  });

  it('records each strait on both shores, so it can be crossed either way', () => {
    for (const crossing of map.crossings) {
      expect(map.isSeaCrossing(crossing.a, crossing.b)).toBe(true);
      expect(map.isSeaCrossing(crossing.b, crossing.a)).toBe(true);
    }
  });

  it('never makes a strait out of two counties that already share a road', () => {
    for (const crossing of map.crossings) {
      expect(map.info(crossing.a)!.neighbours).not.toContain(crossing.b);
    }
  });

  it('only joins counties that touch the sea', () => {
    for (const crossing of map.crossings) {
      expect(map.info(crossing.a)!.coastal).toBe(true);
      expect(map.info(crossing.b)!.coastal).toBe(true);
    }
  });

  it('gives no county more crossings than it can plausibly hold', () => {
    for (const county of map.counties) {
      expect((county.seaLinks ?? []).length).toBeLessThanOrEqual(3);
    }
  });

  it('leaves nowhere settleable unreachable, so no seat is a dead end', () => {
    // Every county that can actually be settled must be reachable from every
    // other by road and strait together — a player who picks an island
    // otherwise can never leave it, and nobody can ever come for them.
    // Mountains are the one deliberate exception: impassable by design, see
    // `CountyMap`'s mountain-pass handling, which keeps everything *else*
    // connected around them.
    const settleable = map.counties.filter((county) => county.terrain !== 'mountain');
    const seen = new Set<number>([settleable[0].id]);
    const queue = [settleable[0].id];
    for (let head = 0; head < queue.length; head++) {
      for (const next of map.connections(queue[head])) {
        if (seen.has(next)) continue;
        seen.add(next);
        queue.push(next);
      }
    }
    expect(seen.size).toBe(settleable.length);
  });

  it('never gives a Mountain county anywhere to go, or lets anywhere reach it', () => {
    const mountains = map.counties.filter((county) => county.terrain === 'mountain');
    expect(mountains.length).toBeGreaterThan(0);
    for (const mountain of mountains) {
      expect(map.connections(mountain.id)).toEqual([]);
    }
    for (const county of map.counties) {
      if (county.terrain === 'mountain') continue;
      for (const mountain of mountains) expect(map.connections(county.id)).not.toContain(mountain.id);
    }
  });

  it('connects islands to the mainland that no road could reach', () => {
    // Somewhere in Europe there is a county reachable only by sea — Sicily,
    // Ireland, Sardinia. Without crossings such a place is unplayable.
    const islands = map.counties.filter((county) => county.neighbours.length === 0);
    const reachable = islands.filter((county) => (county.seaLinks ?? []).length > 0);
    if (islands.length > 0) expect(reachable.length).toBeGreaterThan(0);

    // And the crossings genuinely enlarge what can be reached on foot.
    const byRoad = new Set<number>();
    const queue = [map.counties[0].id];
    byRoad.add(queue[0]);
    for (let head = 0; head < queue.length; head++) {
      for (const next of map.info(queue[head])!.neighbours) {
        if (byRoad.has(next)) continue;
        byRoad.add(next);
        queue.push(next);
      }
    }
    const byAnyMeans = new Set<number>();
    const queue2 = [map.counties[0].id];
    byAnyMeans.add(queue2[0]);
    for (let head = 0; head < queue2.length; head++) {
      for (const next of map.connections(queue2[head])) {
        if (byAnyMeans.has(next)) continue;
        byAnyMeans.add(next);
        queue2.push(next);
      }
    }
    expect(byAnyMeans.size).toBeGreaterThan(byRoad.size);
  });
});

describe('crossing a strait', () => {
  it('routes across the water when there is no road', () => {
    const map = strait();
    expect(findCountyPath(map, 0, 3, () => true)).toEqual([1, 2, 3]);
  });

  it('takes longer to ferry a host over than to march it the same step', () => {
    expect(SEA_CROSSING_TICKS).toBeGreaterThan(MARCH_TICKS);
  });

  it('actually lands the army on the far shore', () => {
    const sim = new RealmSimulation(strait(), 42);
    sim.foundKingdom({ id: 1, name: 'Westerly', color: 1, homeCounty: 0 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    sim.raiseArmy(1, 0, 150);
    run(sim, 120);

    const army = sim.armies.of(1)[0];
    expect(sim.moveArmy(1, army.id, 3)).toBeUndefined();
    expect(army.route).toEqual([1, 2, 3]);

    run(sim, MARCH_TICKS * 2 + SEA_CROSSING_TICKS + 4);
    expect(sim.armies.get(army.id)!.countyId).toBe(3);
  });

  it('spends the extra time on the water leg, not the land ones', () => {
    const sim = new RealmSimulation(strait(), 42);
    sim.foundKingdom({ id: 1, name: 'Westerly', color: 1, homeCounty: 1 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    sim.raiseArmy(1, 1, 150);
    run(sim, 120);

    const army = sim.armies.of(1)[0];
    sim.moveArmy(1, army.id, 2);

    // Still at sea when a land march of the same length would have arrived.
    run(sim, MARCH_TICKS + 1);
    expect(sim.armies.get(army.id)!.countyId).toBe(1);

    run(sim, SEA_CROSSING_TICKS - MARCH_TICKS + 2);
    expect(sim.armies.get(army.id)!.countyId).toBe(2);
  });

  it('slows a settler on the water leg exactly as much as an army', () => {
    const sim = new RealmSimulation(strait(), 42);
    sim.foundKingdom({ id: 1, name: 'Westerly', color: 1, homeCounty: 1 });
    const settler = sim.settlers.raise(1, 1, 'settler');
    expect(sim.moveSettler(1, settler.id, 2)).toBeUndefined();

    run(sim, MARCH_TICKS + 1);
    expect(sim.settlers.get(settler.id)!.countyId).toBe(1);

    run(sim, SEA_CROSSING_TICKS - MARCH_TICKS + 2);
    expect(sim.settlers.get(settler.id)!.countyId).toBe(2);
  });
});
