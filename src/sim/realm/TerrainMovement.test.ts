import { describe, expect, it } from 'vitest';
import { CountyMap, CountyTerrain, type CountyInfo } from './CountyMap';
import { MARCH_TICKS, HIGHLAND_MARCH_MULTIPLIER } from './Armies';
import { RealmSimulation } from './RealmSimulation';

/** A chain of three counties: 0 (plains) - 1 (given terrain) - 2 (plains). */
function chainMap(middleTerrain: CountyTerrain): CountyMap {
  const counties: CountyInfo[] = [
    { id: 0, name: 'Lowlands', seatTile: 0, tileCount: 100, neighbours: [1], coastal: false, terrain: CountyTerrain.Plains },
    { id: 1, name: 'Passage', seatTile: 10, tileCount: 100, neighbours: [0, 2], coastal: false, terrain: middleTerrain },
    { id: 2, name: 'Farside', seatTile: 20, tileCount: 100, neighbours: [1], coastal: false, terrain: CountyTerrain.Plains },
  ];
  const ids = new Uint16Array(30);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  return new CountyMap(30, 1, ids, counties);
}

function run(sim: RealmSimulation, ticks: number) {
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('terrain slows a march down', () => {
  it('takes the ordinary MARCH_TICKS to enter a plains county', () => {
    const sim = new RealmSimulation(chainMap(CountyTerrain.Plains), 1);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const army = sim.armies.raise(1, 0, 100);
    sim.moveArmy(1, army.id, 1);
    run(sim, MARCH_TICKS - 1);
    expect(sim.armies.get(army.id)!.countyId).toBe(0);
    run(sim, 2);
    expect(sim.armies.get(army.id)!.countyId).toBe(1);
  });

  it('refuses to march an army into a mountain county at all', () => {
    const sim = new RealmSimulation(chainMap(CountyTerrain.Mountain), 2);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const army = sim.armies.raise(1, 0, 100);

    expect(sim.moveArmy(1, army.id, 1)).toContain('No road leads there');

    // Not just refused up front — genuinely never arrives, no matter how
    // long is given.
    run(sim, MARCH_TICKS * 5);
    expect(sim.armies.get(army.id)!.countyId).toBe(0);
  });

  it('takes a middling amount of extra time into highland, between plains and mountain', () => {
    const sim = new RealmSimulation(chainMap(CountyTerrain.Highland), 3);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const army = sim.armies.raise(1, 0, 100);
    sim.moveArmy(1, army.id, 1);

    run(sim, MARCH_TICKS + 1);
    expect(sim.armies.get(army.id)!.countyId).toBe(0);

    run(sim, Math.round(MARCH_TICKS * HIGHLAND_MARCH_MULTIPLIER) - MARCH_TICKS + 2);
    expect(sim.armies.get(army.id)!.countyId).toBe(1);
  });

  it('refuses to march a settler into a mountain county, the same as an army', () => {
    const sim = new RealmSimulation(chainMap(CountyTerrain.Mountain), 4);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const settler = sim.settlers.raise(1, 0, 'settler');

    expect(sim.moveSettler(1, settler.id, 1)).toContain('No road leads there');
    run(sim, MARCH_TICKS * 5);
    expect(sim.settlers.get(settler.id)!.countyId).toBe(0);
  });

  it('never lets a mountain county be founded, chosen as a seat, or owned at all', () => {
    const map = chainMap(CountyTerrain.Mountain);
    expect(map.connections(1)).toEqual([]);
    expect(map.connections(0)).not.toContain(1);
    expect(map.connections(2)).not.toContain(1);
  });

  it('leaves an old map with no terrain data marching at the ordinary pace', () => {
    // No `terrain` field at all on any county — the way every test elsewhere
    // in the suite already builds its maps.
    const counties: CountyInfo[] = [
      { id: 0, name: 'A', seatTile: 0, tileCount: 100, neighbours: [1], coastal: false },
      { id: 1, name: 'B', seatTile: 10, tileCount: 100, neighbours: [0], coastal: false },
    ];
    const ids = new Uint16Array(20);
    for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
    const map = new CountyMap(20, 1, ids, counties);

    const sim = new RealmSimulation(map, 5);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const army = sim.armies.raise(1, 0, 100);
    sim.moveArmy(1, army.id, 1);
    run(sim, MARCH_TICKS - 1);
    expect(sim.armies.get(army.id)!.countyId).toBe(0);
    run(sim, 2);
    expect(sim.armies.get(army.id)!.countyId).toBe(1);
  });
});

describe('a mountain pass', () => {
  /** 0 (plains) - [mountain 1] - 2 (plains), with a pass straight from 0 to 2 over the range. */
  function passMap(): CountyMap {
    const counties: CountyInfo[] = [
      { id: 0, name: 'Westvale', seatTile: 0, tileCount: 100, neighbours: [1], coastal: false, terrain: CountyTerrain.Plains },
      { id: 1, name: 'Peaks', seatTile: 10, tileCount: 100, neighbours: [0, 2], coastal: false, terrain: CountyTerrain.Mountain },
      { id: 2, name: 'Eastvale', seatTile: 20, tileCount: 100, neighbours: [1], coastal: false, terrain: CountyTerrain.Plains },
    ];
    const ids = new Uint16Array(30);
    for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
    return new CountyMap(30, 1, ids, counties, [], [{ a: 0, b: 2 }]);
  }

  it('is as slow to cross as climbing into highland, even down onto plains', () => {
    const sim = new RealmSimulation(passMap(), 1);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const army = sim.armies.raise(1, 0, 100);
    expect(sim.moveArmy(1, army.id, 2)).toBeUndefined();

    const passTicks = Math.round(MARCH_TICKS * HIGHLAND_MARCH_MULTIPLIER);
    run(sim, passTicks - 1);
    expect(sim.armies.get(army.id)!.countyId).toBe(0);
    run(sim, 1);
    expect(sim.armies.get(army.id)!.countyId).toBe(2);
  });
});
