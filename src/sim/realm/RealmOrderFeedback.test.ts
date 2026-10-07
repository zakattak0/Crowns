import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { RealmSimulation } from './RealmSimulation';

function chainMap(count = 3): CountyMap {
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

/**
 * Now that ticks only run on End Turn, an order's effects have to be
 * reported the instant it's given — `flushPending()` is what the worker
 * calls for that. Without it, a player who trains a settler or raises a
 * levy sees nothing change (gold, population, the muster badge) until they
 * end a turn they haven't actually acted in yet.
 */
describe('flushPending', () => {
  it('reports a muster the moment it is raised, with no ticks advanced', () => {
    const sim = new RealmSimulation(chainMap(), 1);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.state.kingdoms.get(1)!.gold = 1000;
    // Give the settlement enough people without waiting real ticks for it.
    sim.state.county(0)!.settlement!.population = 900;

    expect(sim.raiseArmy(1, 0, 100)).toBeUndefined();
    const updates = sim.flushPending();
    expect(updates.some((u) => u.type === 'muster-changed')).toBe(true);
    expect(sim.currentTick).toBe(0);
  });

  it('reports gold and population spent on a settler immediately, not after the next tick', () => {
    const sim = new RealmSimulation(chainMap(), 2);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 1000;
    sim.state.county(0)!.settlement!.population = 900;

    const goldBefore = kingdom.gold;
    expect(sim.trainSettler(1, 0)).toBeUndefined();
    expect(kingdom.gold).toBeLessThan(goldBefore);

    const updates = sim.flushPending();
    expect(updates.some((u) => u.type === 'settler-training-changed')).toBe(true);
  });

  /**
   * The treasury shown on screen is only as fresh as the last reported
   * figure — if an order spends gold without reporting the new total, a
   * *second* order given right after would be judged, on screen, against
   * money that already isn't there. `announceTreasury` closes that gap.
   */
  it('reports the treasury itself the instant an order spends out of it', () => {
    const sim = new RealmSimulation(chainMap(), 8);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 1000;
    sim.state.county(0)!.settlement!.population = 900;
    sim.flushPending();

    expect(sim.trainWorker(1, 0)).toBeUndefined();
    const updates = sim.flushPending();
    const treasury = updates.find((u) => u.type === 'treasury-changed');
    expect(treasury).toMatchObject({ playerId: 1, gold: kingdom.gold });
  });

  it('never lets a second order be judged against gold the first one already spent', () => {
    const sim = new RealmSimulation(chainMap(), 9);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.state.setOwner(1, 1);
    sim.state.county(1)!.settlement = { tier: 'village', population: 90 };
    const kingdom = sim.state.kingdoms.get(1)!;
    // Just enough for one building, not two.
    kingdom.gold = 140;
    sim.flushPending();

    expect(sim.buildBuilding(1, 0, 'granary')).toBeUndefined();
    const firstTreasury = sim.flushPending().find((u) => u.type === 'treasury-changed');
    expect(firstTreasury).toMatchObject({ gold: 0 });

    // A client that believed anything *other* than what the first order just
    // reported — stale or otherwise — would wrongly think this affordable.
    expect(sim.buildBuilding(1, 1, 'granary')).toContain('Not enough gold');
  });

  it('reports a chosen research target immediately, before any Research has gone toward it', () => {
    const sim = new RealmSimulation(chainMap(), 4);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.flushPending(); // drain founding's own announcements

    expect(sim.selectResearch(1, 'bronze_tools')).toBeUndefined();
    const updates = sim.flushPending();
    const changed = updates.find((u) => u.type === 'research-changed');
    expect(changed).toMatchObject({ playerId: 1, currentResearch: 'bronze_tools' });
    expect(sim.currentTick).toBe(0);
  });

  it('announces every crown\'s starting village immediately, before a single tick runs', () => {
    const sim = new RealmSimulation(chainMap(3), 5);
    sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: 0 });
    sim.foundAIKingdom({ id: 2, name: 'Rival', color: 2, homeCounty: 2, seed: 99 });

    const updates = sim.announceInitialState();
    const owners = updates.filter((u) => u.type === 'county-owner-changed');
    expect(owners.some((u) => u.type === 'county-owner-changed' && u.countyId === 0 && u.owner === 1)).toBe(true);
    expect(owners.some((u) => u.type === 'county-owner-changed' && u.countyId === 2 && u.owner === 2)).toBe(true);

    const stats = updates.filter((u) => u.type === 'realm-stats');
    expect(stats.map((u) => u.type === 'realm-stats' && u.playerId)).toEqual(expect.arrayContaining([1, 2]));
    expect(sim.currentTick).toBe(0);

    // A second call has nothing left to add — it was all reported the first time.
    expect(sim.announceInitialState().filter((u) => u.type !== 'realm-stats')).toEqual([]);
  });

  it('reports a march order immediately, so the plotted route shows before any tick runs', () => {
    const sim = new RealmSimulation(chainMap(3), 6);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.flushPending();
    const army = sim.armies.raise(1, 0, 100);

    expect(sim.moveArmy(1, army.id, 2)).toBeUndefined();
    const updates = sim.flushPending();
    const moved = updates.find((u) => u.type === 'army-moved');
    expect(moved).toMatchObject({ armyId: army.id, marchingTo: 1, route: [1, 2] });
    expect(sim.currentTick).toBe(0);
  });

  it('reports a settler march order immediately, the same way an army does', () => {
    const sim = new RealmSimulation(chainMap(3), 7);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.flushPending();
    const settler = sim.settlers.raise(1, 0, 'settler');

    expect(sim.moveSettler(1, settler.id, 2)).toBeUndefined();
    const updates = sim.flushPending();
    const moved = updates.find((u) => u.type === 'settler-moved');
    expect(moved).toMatchObject({ settlerId: settler.id, route: [1, 2] });
  });

  it('leaves nothing to flush a second time, once everything has already been reported', () => {
    const sim = new RealmSimulation(chainMap(), 3);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.flushPending(); // drains what founding itself announced
    expect(sim.flushPending()).toEqual([]);
  });
});
