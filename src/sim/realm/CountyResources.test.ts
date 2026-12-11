import { describe, expect, it } from 'vitest';
import { CountyMap, CountyResource, type CountyInfo } from './CountyMap';
import { createKingdom, TIERS } from './Realm';
import { landResourceOf } from './RealmEconomy';
import { RealmSimulation } from './RealmSimulation';

function chainMap(resource?: CountyResource): CountyMap {
  const counties: CountyInfo[] = [{ id: 0, name: 'Home', seatTile: 0, tileCount: 100, neighbours: [], coastal: false, resource }];
  const ids = new Uint16Array(10).fill(0);
  return new CountyMap(10, 1, ids, counties);
}

function run(sim: RealmSimulation, ticks: number) {
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('a county on real farmland', () => {
  it('is built over by a settlement: the village grows no faster for the wheat beneath it', () => {
    const plain = new RealmSimulation(chainMap(undefined), 1);
    plain.foundKingdom({ id: 1, name: 'Plain', color: 1, homeCounty: 0 });

    const fertile = new RealmSimulation(chainMap(CountyResource.Wheat), 1);
    fertile.foundKingdom({ id: 1, name: 'Fertile', color: 1, homeCounty: 0 });

    run(plain, 500);
    run(fertile, 500);

    expect(fertile.state.county(0)!.settlement!.population).toBe(plain.state.county(0)!.settlement!.population);
    expect(landResourceOf(fertile.state, 0)).toBeUndefined();
  });

  it('still counts as wheat while it is open land', () => {
    const sim = new RealmSimulation(chainMap(CountyResource.Wheat), 1);
    expect(landResourceOf(sim.state, 0)).toBe(CountyResource.Wheat);
  });

  it('loses its Farm, and its wheat, when settlers found a village on it', () => {
    const sim = new RealmSimulation(chainMap(CountyResource.Wheat), 1);
    sim.state.kingdoms.set(1, createKingdom(1, 'Founders', 1));
    sim.state.setOwner(0, 1);
    const county = sim.state.county(0)!;
    county.improved = true;
    county.improvementKind = 'farm';
    sim.settlers.raise(1, 0, 'settler');

    expect(sim.foundVillage(1, 0)).toBeUndefined();
    expect(county.improved).toBeUndefined();
    expect(county.improvementKind).toBeUndefined();
    expect(landResourceOf(sim.state, 0)).toBeUndefined();
  });
});

describe('a Granary', () => {
  it('pays off the moment it stands, even in a full settlement: room for more people', () => {
    const plain = new RealmSimulation(chainMap(undefined), 1);
    plain.foundKingdom({ id: 1, name: 'Plain', color: 1, homeCounty: 0 });
    const stored = new RealmSimulation(chainMap(undefined), 1);
    stored.foundKingdom({ id: 1, name: 'Stored', color: 1, homeCounty: 0 });

    // Both villages full to the brim, then one gets a Granary.
    for (const sim of [plain, stored]) sim.state.county(0)!.settlement!.population = TIERS.village.populationCap;
    stored.state.county(0)!.buildings = new Set(['granary']);

    run(plain, 600);
    run(stored, 600);
    expect(plain.state.county(0)!.settlement!.population).toBeCloseTo(TIERS.village.populationCap, 0);
    expect(stored.state.county(0)!.settlement!.population).toBeGreaterThan(TIERS.village.populationCap * 1.1);
  });
});
