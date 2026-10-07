import { describe, expect, it } from 'vitest';
import { CountyMap, CountyResource, type CountyInfo } from './CountyMap';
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
  it('grows its population faster than an identical county with no resource', () => {
    const plain = new RealmSimulation(chainMap(undefined), 1);
    plain.foundKingdom({ id: 1, name: 'Plain', color: 1, homeCounty: 0 });

    const fertile = new RealmSimulation(chainMap(CountyResource.Wheat), 1);
    fertile.foundKingdom({ id: 1, name: 'Fertile', color: 1, homeCounty: 0 });

    run(plain, 500);
    run(fertile, 500);

    expect(fertile.state.county(0)!.settlement!.population).toBeGreaterThan(plain.state.county(0)!.settlement!.population);
  });
});
