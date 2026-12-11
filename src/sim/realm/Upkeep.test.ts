import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { armyUpkeep, ARMY_UPKEEP_PER_MAN, assessRealm, collectIncome } from './RealmEconomy';
import { RealmSimulation } from './RealmSimulation';

describe('army upkeep', () => {
  it('costs each man more the bigger the realm’s hosts already are', () => {
    expect(armyUpkeep(0)).toBe(0);
    expect(armyUpkeep(10)).toBeCloseTo(10 * ARMY_UPKEEP_PER_MAN, 3);
    expect(armyUpkeep(4000)).toBeGreaterThan(4 * armyUpkeep(1000));
  });

  it('is read by a ruler without changing anything, and banked the same way', () => {
    const counties: CountyInfo[] = [0, 1].map((id) => ({ id, name: `C${id}`, seatTile: id, tileCount: 1, neighbours: [1 - id], coastal: false }));
    const sim = new RealmSimulation(new CountyMap(2, 1, new Uint16Array([0, 1]), counties), 1);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    const people = sim.state.county(0)!.settlement!.population;
    const gold = kingdom.gold;

    const assessed = assessRealm(sim.state, 1, 500);
    expect(kingdom.gold).toBe(gold);
    expect(sim.state.county(0)!.settlement!.population).toBe(people);
    expect(assessed.upkeep).toBeCloseTo(armyUpkeep(500), 6);

    const collected = collectIncome(sim.state, 1, 500);
    expect(kingdom.gold).toBeCloseTo(Math.max(0, gold + collected.net), 6);
  });
});
