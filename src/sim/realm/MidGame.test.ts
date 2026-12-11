import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { SettlementTier } from './Realm';
import { RealmSimulation } from './RealmSimulation';
import { ATTRITION_PER_MONTH, supplyLimitFor, SUPPLY_BASE } from './Supply';
import { TICKS_PER_TURN } from './Turns';
import { CATAPULT_CLOCK_CUT, DEFENDERS_PER_CATAPULT, frontage, FRONTAGE_MIN, SIEGE_TICKS, siegeClockTicks } from './Warfare';

/** A chain 0-1-2-3-4-5-6: Aldoria at 0, Baronia at 6, open land between. */
function chain(terrain: Partial<Record<number, 'highland'>> = {}): RealmSimulation {
  const count = 7;
  const counties: CountyInfo[] = [];
  for (let id = 0; id < count; id++) {
    const neighbours = [id - 1, id + 1].filter((n) => n >= 0 && n < count);
    counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false, terrain: terrain[id] });
  }
  const ids = new Uint16Array(count * 10);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  const sim = new RealmSimulation(new CountyMap(count * 10, 1, ids, counties), 42);
  sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
  sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: count - 1 });
  return sim;
}

function run(sim: RealmSimulation, ticks: number) {
  for (let i = 0; i < ticks; i++) sim.step();
}

describe('frontage', () => {
  it('never lets a host bring more than a set share of its men to bear on a smaller one', () => {
    expect(frontage(100)).toBe(FRONTAGE_MIN);
    expect(frontage(1000)).toBeGreaterThan(1000);
    expect(frontage(1000, 'highland')).toBeLessThan(frontage(1000));
  });

  it('makes a vast host grind a small one down over days rather than wiping it out in a morning', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    sim.armies.raise(1, 3, 3000);
    const small = sim.armies.raise(2, 3, 400);
    run(sim, 3);
    expect(sim.armies.get(small.id)?.men ?? 0).toBeGreaterThan(300);
  });

  it('kills no faster at 6:1 than at 3:1 against the same small host', () => {
    const lossesAt = (attackers: number) => {
      const sim = chain();
      sim.declareWar(1, 2);
      sim.armies.raise(1, 3, attackers);
      const small = sim.armies.raise(2, 3, 400);
      run(sim, 1);
      return 400 - (sim.armies.get(small.id)?.men ?? 0);
    };
    expect(lossesAt(2400)).toBeCloseTo(lossesAt(1200), 5);
  });
});

describe('supply', () => {
  it('feeds the most men at home among your own cities, fewer on open ground, fewer still in the hills or on enemy land', () => {
    const city = supplyLimitFor('plains', SettlementTier.City, true);
    const open = supplyLimitFor('plains', undefined, true);
    expect(open).toBe(SUPPLY_BASE);
    expect(city).toBeGreaterThan(open);
    expect(supplyLimitFor('highland', undefined, true)).toBeLessThan(open);
    expect(supplyLimitFor('plains', undefined, false)).toBeLessThan(open);
    // An enemy's city feeds the invader no better than open enemy ground.
    expect(supplyLimitFor('plains', SettlementTier.City, false)).toBe(supplyLimitFor('plains', undefined, false));
  });

  it('starves a host bigger than the ground can feed, a share of the excess each month', () => {
    const sim = chain();
    sim.state.setOwner(3, 2); // Baronia's open ground, at peace: foreign, and nobody's to occupy
    const host = sim.armies.raise(1, 3, 3000);
    const limit = supplyLimitFor(undefined, undefined, false);
    run(sim, TICKS_PER_TURN);
    const expected = 3000 - (3000 - limit) * ATTRITION_PER_MONTH;
    expect(host.men).toBeLessThan(3000);
    expect(host.men).toBeGreaterThan(expected - 20); // compounding a tick at a time lands just under the simple estimate
  });

  it('costs nothing to a host within what the land can feed', () => {
    const sim = chain();
    const host = sim.armies.raise(1, 0, 500); // at home: nothing to occupy, well within what it can feed
    run(sim, TICKS_PER_TURN * 3);
    expect(host.men).toBe(500);
  });

  it('counts every host a crown has in the county together', () => {
    const sim = chain();
    const a = sim.armies.raise(1, 3, 600);
    const b = sim.armies.raise(1, 3, 600); // each alone fits; together they don't
    run(sim, TICKS_PER_TURN);
    expect(a.men + b.men).toBeLessThan(1200);
  });
});

describe('a rival crown in the field', () => {
  it('stays in a fight it is winning instead of wandering off to the next objective', () => {
    const sim = new RealmSimulation(chain().state.map, 7);
    sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: 0 });
    sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 6, seed: 7 });
    sim.declareWar(1, 2);
    const rival = sim.armies.raise(2, 3, 900);
    sim.armies.raise(1, 3, 600);
    run(sim, 2); // through its first decision, with the fight under way
    expect(sim.armies.get(rival.id)?.countyId).toBe(3);
    expect(sim.armies.get(rival.id)?.marchingTo).toBeUndefined();
  });

  it('sends only what an objective needs, and keeps the rest back as a second host', () => {
    const sim = new RealmSimulation(chain().state.map, 7);
    sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: 0 });
    sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 6, seed: 7 });
    sim.state.kingdoms.get(2)!.gold = 0; // nothing else to spend on
    sim.declareWar(2, 1);
    sim.armies.raise(2, 6, 4000);
    run(sim, TICKS_PER_TURN + 2);
    expect(sim.armies.of(2).length).toBeGreaterThan(1);
  });
});

describe('catapults', () => {
  it('cut the siege clock by up to half, with a crew for every few defenders', () => {
    expect(siegeClockTicks(0, 220)).toBe(SIEGE_TICKS);
    expect(siegeClockTicks(220 / DEFENDERS_PER_CATAPULT / 2, 220)).toBeLessThan(SIEGE_TICKS);
    expect(siegeClockTicks(220 / DEFENDERS_PER_CATAPULT, 220)).toBe(Math.round(SIEGE_TICKS * (1 - CATAPULT_CLOCK_CUT)));
    expect(siegeClockTicks(10_000, 220)).toBe(Math.round(SIEGE_TICKS * (1 - CATAPULT_CLOCK_CUT)));
  });
});
