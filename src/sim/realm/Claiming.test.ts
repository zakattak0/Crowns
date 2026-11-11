import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { UNCLAIMED } from './Realm';
import { RealmSimulation } from './RealmSimulation';
import { TICKS_PER_TURN } from './Turns';
import { CLAIM_CASUALTY_RATE, CLAIM_TICKS, OCCUPATION_TICKS } from './Warfare';

/** A chain 0…6: Aldoria at 0, Baronia at 6, open land between. */
function chain(): RealmSimulation {
  const count = 7;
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
  return sim;
}

const run = (sim: RealmSimulation, ticks: number) => {
  for (let i = 0; i < ticks; i++) sim.step();
};

describe('claiming open land on the march', () => {
  it('claims every unclaimed county a host marches across, at a small cost in men', () => {
    const sim = chain();
    const host = sim.armies.raise(1, 0, 500);
    sim.moveArmy(1, host.id, 4);
    run(sim, 4 * TICKS_PER_TURN + 4);

    for (const id of [1, 2, 3, 4]) expect(sim.state.ownerOf(id)).toBe(1);
    expect(host.men).toBeCloseTo(500 * (1 - CLAIM_CASUALTY_RATE) ** 4, 0);
  });

  it('claims open land standing still in a month, no slower than taking a rival county', () => {
    expect(CLAIM_TICKS).toBeLessThanOrEqual(OCCUPATION_TICKS);
    const sim = chain();
    sim.armies.raise(1, 2, 500);
    run(sim, CLAIM_TICKS + 1);
    expect(sim.state.ownerOf(2)).toBe(1);
  });

  it('takes nothing in passing from a rival, even at war: that still has to be occupied', () => {
    const sim = chain();
    sim.state.setOwner(1, 2);
    sim.declareWar(1, 2);
    const host = sim.armies.raise(1, 0, 500);
    sim.moveArmy(1, host.id, 3);
    run(sim, 3 * TICKS_PER_TURN + 4);
    expect(sim.state.ownerOf(1)).toBe(2);
    expect(sim.state.ownerOf(2)).toBe(1); // the open land beyond it is still claimed
  });

  it('leaves open land alone where another crown already has men standing', () => {
    const sim = chain();
    sim.armies.raise(2, 2, 300);
    const host = sim.armies.raise(1, 0, 500);
    sim.moveArmy(1, host.id, 3);
    run(sim, 2 * TICKS_PER_TURN + 2);
    expect(sim.state.ownerOf(2)).not.toBe(1);
    expect([UNCLAIMED, 2]).toContain(sim.state.ownerOf(2));
  });
});
