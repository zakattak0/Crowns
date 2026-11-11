import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { RealmSimulation } from './RealmSimulation';
import { SettlementTier, SETTLER_GOLD_COST, SETTLER_POPULATION_COST, TIERS } from './Realm';

function chainMap(count = 5): CountyMap {
  const counties: CountyInfo[] = [];
  for (let id = 0; id < count; id++) {
    const neighbours: number[] = [];
    if (id > 0) neighbours.push(id - 1);
    if (id < count - 1) neighbours.push(id + 1);
    counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false });
  }
  const ids = new Uint16Array(count * 10);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  return new CountyMap(count * 10, 1, ids, counties);
}

function run(sim: RealmSimulation, ticks: number) {
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('resources besides gold', () => {
  it('a kingdom starts with no Iron banked yet — it is earned, never given', () => {
    const sim = new RealmSimulation(chainMap(), 1);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    expect(kingdom.resources.iron).toBe(0);
  });

  it('accumulates iron over time from a settled county', () => {
    const sim = new RealmSimulation(chainMap(), 4);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;

    run(sim, 500);

    expect(kingdom.resources.iron).toBeGreaterThan(0);
  });

  it('never touches iron when founding villages, upgrading, or building castles — gold alone', () => {
    const sim = new RealmSimulation(chainMap(), 2);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.state.setOwner(2, 1);
    sim.settlers.raise(1, 2, 'settler');
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 1_000_000;
    kingdom.resources.iron = 0;

    expect(sim.foundVillage(1, 2)).toBeUndefined();
    sim.settlers.raise(1, 0, 'worker');
    expect(sim.buildCastle(1, 0)).toBeUndefined();
    // A settlement has to fill up before it can be raised a tier.
    sim.state.county(0)!.settlement!.population = TIERS.village.populationCap;
    expect(sim.upgradeSettlement(1, 0)).toBeUndefined();

    expect(kingdom.resources.iron).toBe(0);
  });
});

describe('unit types that need iron', () => {
  it('refuses to raise cavalry without iron in the bank, even with gold to spare', () => {
    const sim = new RealmSimulation(chainMap(), 3);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    run(sim, 2500); // grow the levy pool
    kingdom.gold = 100_000;
    kingdom.resources.iron = 0;
    // A Town, so Cavalry may be mustered here at all — it's specifically the
    // Iron shortage under test here, not the tier gate.
    sim.state.county(0)!.settlement!.tier = SettlementTier.Town;

    expect(sim.raiseArmy(1, 0, { cavalry: 100 })).toContain('iron');

    kingdom.resources.iron = 100;
    expect(sim.raiseArmy(1, 0, { cavalry: 100 })).toBeUndefined();
  });

  it('refuses to raise cavalry at all in a mere village, iron or no iron', () => {
    const sim = new RealmSimulation(chainMap(), 6);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    run(sim, 2500);
    kingdom.gold = 100_000;
    kingdom.resources.iron = 1000;

    expect(sim.raiseArmy(1, 0, { cavalry: 100 })).toContain('Town');

    sim.state.county(0)!.settlement!.tier = SettlementTier.Town;
    expect(sim.raiseArmy(1, 0, { cavalry: 100 })).toBeUndefined();
  });

  it('raises plain infantry the same way it always could, with no iron in the world at all', () => {
    const sim = new RealmSimulation(chainMap(), 5);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 100_000;

    expect(sim.raiseArmy(1, 0, 100)).toBeUndefined();
  });
});

describe('settlers', () => {
  function board() {
    const sim = new RealmSimulation(chainMap(3), 7);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    run(sim, 2500); // let the capital grow enough people to send out
    sim.state.kingdoms.get(1)!.gold = 100_000;
    return sim;
  }

  it('takes gold and colonists up front, and appears only once training finishes', () => {
    const sim = board();
    const goldBefore = sim.state.kingdoms.get(1)!.gold;
    const popBefore = sim.state.county(0)!.settlement!.population;

    expect(sim.trainSettler(1, 0)).toBeUndefined();
    expect(sim.state.kingdoms.get(1)!.gold).toBeCloseTo(goldBefore - SETTLER_GOLD_COST, 3);
    expect(sim.state.county(0)!.settlement!.population).toBeCloseTo(popBefore - SETTLER_POPULATION_COST, 3);
    expect(sim.settlers.of(1)).toHaveLength(0);

    run(sim, 200);
    expect(sim.settlers.of(1)).toHaveLength(1);
  });

  it('founds a village on unclaimed land, claiming it in the same act, and is spent doing it', () => {
    const sim = board();
    sim.trainSettler(1, 0);
    run(sim, 200);
    const settler = sim.settlers.of(1)[0];

    // Two counties out: a village needs open land between it and the seat.
    expect(sim.state.ownerOf(2)).toBe(-1); // unclaimed to start
    sim.moveSettler(1, settler.id, 2);
    run(sim, 80);
    expect(sim.settlers.get(settler.id)!.countyId).toBe(2);

    expect(sim.foundVillage(1, 2)).toBeUndefined();
    expect(sim.state.ownerOf(2)).toBe(1);
    expect(sim.state.county(2)!.settlement).toBeDefined();
    expect(sim.settlers.get(settler.id)).toBeUndefined();
  });

  it('refuses to found a village on unclaimed land without a settler standing there', () => {
    const sim = board();
    expect(sim.foundVillage(1, 1)).toContain('settler');
  });
});
