import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { ADMIN_FREE_COUNTIES, administrationEfficiency, levyAvailable } from './RealmEconomy';
import { RealmSimulation } from './RealmSimulation';
import { TICKS_PER_TURN } from './Turns';
import { RESTLESS_TICKS, REVOLT_QUELLED_BY, revoltChance } from './Unrest';

/**
 * A chain of `count` counties: Aldoria holds the first `held`, Baronia the
 * rest — a realm as wide as a test needs, without playing a game to get it.
 */
function realm(count: number, held: number): RealmSimulation {
  const counties: CountyInfo[] = [];
  for (let id = 0; id < count; id++) {
    const neighbours = [id - 1, id + 1].filter((n) => n >= 0 && n < count);
    counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false });
  }
  const ids = new Uint16Array(count * 10);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  const sim = new RealmSimulation(new CountyMap(count * 10, 1, ids, counties), 42);
  sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
  sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: count - 1 });
  for (let id = 1; id < held; id++) sim.state.setOwner(id, 1);
  for (let id = held; id < count - 1; id++) sim.state.setOwner(id, 2);
  return sim;
}

/** Marks `ids` as taken from Baronia just now. */
function restless(sim: RealmSimulation, ids: number[]) {
  for (const id of ids) sim.state.county(id)!.unrest = { formerOwner: 2, until: RESTLESS_TICKS };
}

const run = (sim: RealmSimulation, ticks: number) => {
  for (let i = 0; i < ticks; i++) sim.step();
};
const restlessIds = Array.from({ length: 20 }, (_, i) => 10 + i);

describe('administration', () => {
  it('runs a small realm at full strength and a sprawling one at half', () => {
    expect(administrationEfficiency(ADMIN_FREE_COUNTIES)).toBe(1);
    expect(administrationEfficiency(80)).toBeCloseTo(0.5);
    expect(revoltChance(ADMIN_FREE_COUNTIES)).toBe(0);
    expect(revoltChance(80)).toBeGreaterThan(revoltChance(40));
  });

  it('calls up fewer men per head from a sprawling realm', () => {
    const small = realm(100, 20);
    const wide = realm(100, 80);
    expect(levyAvailable(wide.state, 1)).toBeCloseTo(levyAvailable(small.state, 1) * 0.5, 5);
  });
});

describe('unrest', () => {
  it('sends restless land back to its old crown when the conqueror has spread too thin to hold it', () => {
    const sim = realm(100, 90);
    restless(sim, restlessIds);
    run(sim, 36 * TICKS_PER_TURN);
    const returned = restlessIds.filter((id) => sim.state.ownerOf(id) === 2);
    expect(returned.length).toBeGreaterThan(3);
    for (const id of returned) expect(sim.state.county(id)!.unrest).toBeUndefined();
  });

  it('never stirs in a realm within its means', () => {
    const sim = realm(100, ADMIN_FREE_COUNTIES);
    restless(sim, [10, 11, 12]);
    run(sim, 36 * TICKS_PER_TURN);
    for (const id of [10, 11, 12]) expect(sim.state.ownerOf(id)).toBe(1);
  });

  it('stays quiet where the conqueror keeps troops', () => {
    const sim = realm(100, 90);
    restless(sim, restlessIds);
    for (const id of restlessIds) sim.armies.raise(1, id, REVOLT_QUELLED_BY);
    run(sim, 36 * TICKS_PER_TURN);
    for (const id of restlessIds) expect(sim.state.ownerOf(id)).toBe(1);
  });

  it('settles down for good once its five years are up', () => {
    const sim = realm(100, 90);
    for (const id of restlessIds) sim.state.county(id)!.unrest = { formerOwner: 2, until: TICKS_PER_TURN };
    run(sim, 36 * TICKS_PER_TURN);
    for (const id of restlessIds) {
      expect(sim.state.ownerOf(id)).toBe(1);
      expect(sim.state.county(id)!.unrest).toBeUndefined();
    }
  });

  it('marks land taken from a crown as restless, but not land taken from nobody', () => {
    const sim = realm(10, 4);
    sim.state.setOwner(5, -1); // open land between the two crowns
    sim.declareWar(1, 2);
    sim.armies.raise(1, 5, 500);
    sim.armies.raise(1, 6, 500);
    run(sim, 12 * TICKS_PER_TURN);
    expect(sim.state.ownerOf(5)).toBe(1);
    expect(sim.state.county(5)!.unrest).toBeUndefined();
    expect(sim.state.ownerOf(6)).toBe(1);
    expect(sim.state.county(6)!.unrest?.formerOwner).toBe(2);
  });
});
