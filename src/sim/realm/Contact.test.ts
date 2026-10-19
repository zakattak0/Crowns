import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { MARCH_TICKS } from './Armies';
import { countyTravelTicks } from './CountyPath';
import { RealmSimulation } from './RealmSimulation';
import { ColonistRole } from './Settlers';
import type { RealmUpdate } from './RealmUpdate';

/**
 * A chain 0-1-2-3-4-5-6, Aldoria at 0 and Baronia at 6, everything between
 * unclaimed — open ground both sides may march across, at war or not.
 */
function chain(): RealmSimulation {
  const count = 7;
  const counties: CountyInfo[] = [];
  for (let id = 0; id < count; id++) {
    const neighbours: number[] = [];
    if (id > 0) neighbours.push(id - 1);
    if (id < count - 1) neighbours.push(id + 1);
    counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false });
  }
  const ids = new Uint16Array(count * 10);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  const sim = new RealmSimulation(new CountyMap(count * 10, 1, ids, counties), 42);
  sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
  sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: count - 1 });
  return sim;
}

function run(sim: RealmSimulation, ticks: number): RealmUpdate[] {
  const updates: RealmUpdate[] = [];
  for (let i = 0; i < ticks; i++) updates.push(...sim.step());
  return updates;
}

const battlesAt = (updates: RealmUpdate[], countyId: number) =>
  updates.filter((u) => u.type === 'battle-fought' && u.countyId === countyId).length;

describe('zone of control', () => {
  it('stops a host passing through a county where an enemy host stands, and they fight', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const blocker = sim.armies.raise(2, 3, 400);
    const marcher = sim.armies.raise(1, 1, 400);
    expect(sim.moveArmy(1, marcher.id, 5)).toBeUndefined();

    const updates = run(sim, MARCH_TICKS * 2 + 2);

    expect(marcher.countyId).toBe(3);
    expect(marcher.marchingTo).toBeUndefined();
    expect(marcher.route).toEqual([]);
    expect(battlesAt(updates, 3)).toBeGreaterThan(0);
    expect(sim.armies.get(blocker.id)).toBeDefined();
    expect(updates.some((u) => u.type === 'notice' && u.playerId === 1 && u.message.includes('ran into an enemy host'))).toBe(
      true,
    );
  });

  it('lets kingdoms at peace walk straight past each other', () => {
    const sim = chain();
    sim.armies.raise(2, 3, 400);
    const marcher = sim.armies.raise(1, 1, 400);
    sim.moveArmy(1, marcher.id, 5);

    const updates = run(sim, MARCH_TICKS * 4 + 2);

    expect(marcher.countyId).toBe(5);
    expect(battlesAt(updates, 3)).toBe(0);
  });

  it('stops two enemy hosts that reach the same county on the same tick, both of them', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const west = sim.armies.raise(1, 2, 400);
    const east = sim.armies.raise(2, 4, 400);
    sim.moveArmy(1, west.id, 5);
    sim.moveArmy(2, east.id, 1);

    const updates = run(sim, MARCH_TICKS + 2);

    expect(west.countyId).toBe(3);
    expect(east.countyId).toBe(3);
    expect(west.marchingTo).toBeUndefined();
    expect(east.marchingTo).toBeUndefined();
    expect(battlesAt(updates, 3)).toBeGreaterThan(0);
  });
});

describe('interception on the road', () => {
  it('meets head-on hosts of equal pace halfway, and stops them where the older one was heading', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const west = sim.armies.raise(1, 2, 400);
    const east = sim.armies.raise(2, 3, 400);
    sim.moveArmy(1, west.id, 3);
    sim.moveArmy(2, east.id, 2);

    const updates = run(sim, MARCH_TICKS / 2 + 1);

    expect(west.countyId).toBe(3);
    expect(east.countyId).toBe(3);
    expect(west.marchingTo).toBeUndefined();
    expect(east.marchingTo).toBeUndefined();
    expect(battlesAt(updates, 3)).toBeGreaterThan(0);
    expect(updates.filter((u) => u.type === 'notice' && u.message.includes('met an enemy host')).length).toBe(2);
  });

  it('meets them in the faster host’s destination when one outpaces the other', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const foot = sim.armies.raise(1, 2, 400);
    const horse = sim.armies.raise(2, 3, 400, { cavalry: 400 });
    sim.moveArmy(1, foot.id, 3);
    sim.moveArmy(2, horse.id, 2);

    run(sim, MARCH_TICKS / 2 + 1);

    // Cavalry covers its leg twice as fast, so it's two thirds of the way
    // to county 2 when the two meet — that's where both stop.
    expect(foot.countyId).toBe(2);
    expect(horse.countyId).toBe(2);
    expect(foot.marchingTo).toBeUndefined();
    expect(horse.marchingTo).toBeUndefined();
  });

  it('never stops hosts marching the same way down the road', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const leader = sim.armies.raise(2, 3, 400, { cavalry: 400 });
    const follower = sim.armies.raise(1, 2, 400);
    sim.moveArmy(2, leader.id, 5);
    sim.moveArmy(1, follower.id, 4);

    // Short of the cavalry's own leg, so both are still on their first road.
    run(sim, MARCH_TICKS / 4);

    expect(leader.marchingTo).toBe(4);
    expect(follower.marchingTo).toBe(3);
  });

  it('lets hosts of kingdoms at peace pass each other on the road', () => {
    const sim = chain();
    const west = sim.armies.raise(1, 2, 400);
    const east = sim.armies.raise(2, 3, 400);
    sim.moveArmy(1, west.id, 3);
    sim.moveArmy(2, east.id, 2);

    const updates = run(sim, MARCH_TICKS + 2);

    expect(west.countyId).toBe(3);
    expect(east.countyId).toBe(2);
    expect(updates.some((u) => u.type === 'battle-fought')).toBe(false);
  });
});

describe('colonists and enemy hosts', () => {
  it('stops settlers walking into an enemy host, and leaves them alive', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    sim.armies.raise(2, 3, 400);
    const settler = sim.settlers.raise(1, 1, ColonistRole.Settler);
    expect(sim.moveSettler(1, settler.id, 5)).toBeUndefined();

    const updates = run(sim, MARCH_TICKS * 4 + 2);

    expect(sim.settlers.get(settler.id)).toBeDefined();
    expect(settler.countyId).toBe(3);
    expect(settler.marchingTo).toBeUndefined();
    expect(updates.some((u) => u.type === 'notice' && u.playerId === 1 && u.message.includes('stopped by an enemy host'))).toBe(
      true,
    );
  });

  it('lets them past a host of a kingdom at peace', () => {
    const sim = chain();
    sim.armies.raise(2, 3, 400);
    const worker = sim.settlers.raise(1, 1, ColonistRole.Worker);
    sim.moveSettler(1, worker.id, 5);

    run(sim, MARCH_TICKS * 4 + 2);

    expect(worker.countyId).toBe(5);
  });
});

describe('travel time between counties', () => {
  it('ends the road at a county marked as a halt, though the halt itself is still reachable', () => {
    const sim = chain();
    const times = countyTravelTicks(sim.state.map, 1, { halts: (id) => id === 3 });
    expect(times.get(2)).toBe(MARCH_TICKS);
    expect(times.get(3)).toBe(MARCH_TICKS * 2);
    expect(times.has(4)).toBe(false);
  });
});
