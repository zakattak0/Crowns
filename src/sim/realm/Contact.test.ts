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
  it('reports a fight on the road with the two hosts in it, so it can be drawn where they met', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const west = sim.armies.raise(1, 2, 400);
    const east = sim.armies.raise(2, 3, 400);
    sim.moveArmy(1, west.id, 3);
    sim.moveArmy(2, east.id, 2);

    const fights = run(sim, MARCH_TICKS / 2 + 3).filter((u) => u.type === 'battle-fought');
    expect(fights.length).toBeGreaterThan(0);
    for (const fight of fights) {
      expect(fight.type === 'battle-fought' && [...(fight.armies ?? [])].sort()).toEqual([west.id, east.id].sort());
    }
  });

  it('reports a fight in a county without any hosts named — it is drawn on the seat', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    sim.armies.raise(1, 3, 400);
    sim.armies.raise(2, 3, 400);
    const fights = run(sim, 2).filter((u) => u.type === 'battle-fought');
    expect(fights.length).toBeGreaterThan(0);
    expect(fights.every((u) => u.type === 'battle-fought' && u.armies === undefined)).toBe(true);
  });

  it('meets head-on hosts halfway and holds them there on the road to fight — neither is pulled back', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const west = sim.armies.raise(1, 2, 400);
    const east = sim.armies.raise(2, 3, 400);
    sim.moveArmy(1, west.id, 3);
    sim.moveArmy(2, east.id, 2);

    const updates = run(sim, MARCH_TICKS / 2 + 1);
    const westAlong = sim.armies.marchFraction(west);
    const eastAlong = sim.armies.marchFraction(east);
    const more = run(sim, 5);

    // Still on their roads, where they met, and no further along.
    expect([west.countyId, west.marchingTo]).toEqual([2, 3]);
    expect([east.countyId, east.marchingTo]).toEqual([3, 2]);
    expect(westAlong).toBeGreaterThan(0.4);
    expect(sim.armies.marchFraction(west)).toBe(westAlong);
    expect(sim.armies.marchFraction(east)).toBe(eastAlong);
    expect(battlesAt([...updates, ...more], 3)).toBeGreaterThan(0);
    expect(updates.filter((u) => u.type === 'notice' && u.message.includes('met an enemy host')).length).toBe(2);
  });

  it('reports the fight at the faster host’s destination when one outpaces the other', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const foot = sim.armies.raise(1, 2, 400);
    const horse = sim.armies.raise(2, 3, 400, { cavalry: 400 });
    sim.moveArmy(1, foot.id, 3);
    sim.moveArmy(2, horse.id, 2);

    const updates = run(sim, MARCH_TICKS / 2 + 1);

    // Cavalry covers its leg twice as fast, so it's two thirds of the way
    // to county 2 when the two meet — nearer there, so that's where the
    // fight is reported. Both stay on the road where they met.
    expect(battlesAt(updates, 2)).toBeGreaterThan(0);
    expect([foot.countyId, foot.marchingTo]).toEqual([2, 3]);
    expect([horse.countyId, horse.marchingTo]).toEqual([3, 2]);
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
  it('takes settlers who walk into an enemy host: they stop there and serve the captor', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    sim.armies.raise(2, 3, 400);
    const settler = sim.settlers.raise(1, 1, ColonistRole.Settler);
    expect(sim.moveSettler(1, settler.id, 5)).toBeUndefined();

    const updates = run(sim, MARCH_TICKS * 4 + 2);

    expect(sim.settlers.get(settler.id)).toBeDefined();
    expect(settler.countyId).toBe(3);
    expect(settler.marchingTo).toBeUndefined();
    expect(settler.ownerId).toBe(2);
    expect(updates.some((u) => u.type === 'notice' && u.playerId === 1 && u.message.includes('seized'))).toBe(true);
  });

  it('takes a worker when an enemy host merely marches through its county', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const worker = sim.settlers.raise(1, 3, ColonistRole.Worker);
    const host = sim.armies.raise(2, 4, 400);
    sim.moveArmy(2, host.id, 1); // west, straight through county 3

    run(sim, MARCH_TICKS + 2);
    expect(worker.ownerId).toBe(2);
  });

  it('pulls a captured worker off the job it was doing', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const worker = sim.settlers.raise(1, 3, ColonistRole.Worker);
    expect(sim.buildImprovement(1, worker.id, 3)).toBeUndefined();
    sim.armies.raise(2, 3, 400);

    const updates = run(sim, 2);
    expect(worker.ownerId).toBe(2);
    expect(updates.some((u) => u.type === 'improvement-ended' && u.countyId === 3)).toBe(true);
    expect(sim.isWorkerBusy(worker.id)).toBe(false);
  });

  it('never takes colonists from a crown it is at peace with', () => {
    const sim = chain();
    const worker = sim.settlers.raise(1, 3, ColonistRole.Worker);
    sim.armies.raise(2, 3, 400);
    run(sim, 5);
    expect(worker.ownerId).toBe(1);
  });

  it('lets them past a host of a kingdom at peace', () => {
    const sim = chain();
    // The host stands on our own ground, so it can't claim the road out
    // from under the worker (see `claimInPassing`).
    sim.state.setOwner(3, 1);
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

describe('breaking away from a fight', () => {
  it('costs the host that marches off from an enemy standing in its county', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const leaving = sim.armies.raise(1, 3, 500);
    const staying = sim.armies.raise(2, 3, 500);
    sim.moveArmy(1, leaving.id, 2);

    const updates = run(sim, 1);

    expect(leaving.men).toBeLessThan(500 * 0.9);
    expect(leaving.men).toBeGreaterThanOrEqual(500 * 0.6); // never more than the capped share
    expect(staying.men).toBe(500);
    expect(updates.some((u) => u.type === 'notice' && u.playerId === 1 && u.message.includes('breaking away'))).toBe(true);
  });

  it('costs nothing to march away from a crown at peace', () => {
    const sim = chain();
    const leaving = sim.armies.raise(1, 3, 500);
    sim.armies.raise(2, 3, 500);
    sim.moveArmy(1, leaving.id, 2);
    run(sim, 1);
    expect(leaving.men).toBe(500);
  });
});

describe('crossing paths', () => {
  /** A crossroads: county 0 in the middle, 1 west, 2 east, 3 north, 4 south. */
  function crossroads(): RealmSimulation {
    const counties: CountyInfo[] = [
      { id: 0, name: 'Crossroads', seatTile: 0, tileCount: 300, neighbours: [1, 2, 3, 4], coastal: false },
      { id: 1, name: 'West', seatTile: 10, tileCount: 300, neighbours: [0], coastal: false },
      { id: 2, name: 'East', seatTile: 20, tileCount: 300, neighbours: [0], coastal: false },
      { id: 3, name: 'North', seatTile: 30, tileCount: 300, neighbours: [0], coastal: false },
      { id: 4, name: 'South', seatTile: 40, tileCount: 300, neighbours: [0], coastal: false },
      { id: 5, name: 'Aldhome', seatTile: 50, tileCount: 300, neighbours: [], coastal: false },
      { id: 6, name: 'Barhome', seatTile: 60, tileCount: 300, neighbours: [], coastal: false },
    ];
    const ids = new Uint16Array(70);
    for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
    const sim = new RealmSimulation(new CountyMap(70, 1, ids, counties), 42);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 5 });
    sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 6 });
    sim.declareWar(1, 2);
    return sim;
  }

  it('catches a host just out of a crossroads without pulling it back into it', () => {
    const sim = crossroads();
    const westward = sim.armies.raise(1, 1, 500);
    const southward = sim.armies.raise(2, 3, 500);
    sim.moveArmy(1, westward.id, 2); // west to east, through the crossroads
    run(sim, 5); // ...a few days' start on the other
    sim.moveArmy(2, southward.id, 4); // north to south, through the same crossroads

    const updates = run(sim, MARCH_TICKS + 2);

    // The arriver stops in the crossroads; the leaver is held on its road out.
    expect([southward.countyId, southward.marchingTo]).toEqual([0, undefined]);
    expect([westward.countyId, westward.marchingTo]).toEqual([0, 2]);
    expect(sim.armies.marchFraction(westward)).toBeGreaterThan(0);
    expect(battlesAt(updates, 0)).toBeGreaterThan(0);
  });

  it('lets a host already well down the road beyond the crossing get away', () => {
    const sim = crossroads();
    const westward = sim.armies.raise(1, 1, 500);
    const southward = sim.armies.raise(2, 3, 500);
    sim.moveArmy(1, westward.id, 2);
    run(sim, MARCH_TICKS / 2 + 6); // through the crossroads and more than halfway on
    sim.moveArmy(2, southward.id, 4);

    const updates = run(sim, MARCH_TICKS * 2);
    expect(updates.some((u) => u.type === 'notice' && u.message.includes('caught'))).toBe(false);
    expect(westward.countyId).toBe(2);
  });
});

describe('after the fight', () => {
  it('sends the winner of a meeting on the road on to where it was going', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    const strong = sim.armies.raise(1, 2, 900);
    const weak = sim.armies.raise(2, 3, 60);
    sim.moveArmy(1, strong.id, 5);
    sim.moveArmy(2, weak.id, 1);

    const updates = run(sim, MARCH_TICKS * 6);

    expect(sim.armies.get(weak.id)).toBeUndefined(); // beaten
    expect(strong.countyId).toBe(5); // and the winner marched on, from where it fought
    expect(battlesAt(updates, 3)).toBeGreaterThan(0);
  });

  it('sends a host that cut through a blocker on along its road', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    sim.armies.raise(2, 3, 60);
    const marcher = sim.armies.raise(1, 1, 900);
    sim.moveArmy(1, marcher.id, 5);

    run(sim, MARCH_TICKS * 8);
    expect(marcher.countyId).toBe(5);
  });

  it('drops the old march if the host is given new orders mid-fight', () => {
    const sim = chain();
    sim.declareWar(1, 2);
    sim.armies.raise(2, 3, 500); // enough to still be fighting when the order comes
    const marcher = sim.armies.raise(1, 1, 900);
    sim.moveArmy(1, marcher.id, 5);
    run(sim, MARCH_TICKS * 2 + 1); // stopped at the blocker in county 3, fighting
    expect(marcher.countyId).toBe(3);
    sim.haltArmy(1, marcher.id);

    run(sim, MARCH_TICKS * 6);
    expect(marcher.countyId).toBe(3);
  });
});
