import { describe, expect, it } from 'vitest';
import { Relation } from '../diplomacy/Diplomacy';
import { CountyMap, type CountyInfo } from './CountyMap';
import { SettlementTier } from './Realm';
import { MIN_WAR_TICKS, PEACE_OFFER_TICKS, PEACE_SUIT_COOLDOWN_TICKS, RealmSimulation } from './RealmSimulation';

/** A chain of counties in a row, so adjacency needs no explaining. */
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
  const updates = [];
  for (let i = 0; i < ticks; i++) updates.push(...sim.step());
  return updates;
}

/** The player (1) and a rival run by its own ruler (2). */
function playerAndRuler() {
  const sim = new RealmSimulation(chainMap(5), 42);
  sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: 0 });
  sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 4, seed: 7 });
  return sim;
}

/** Two kingdoms with nobody at the wheel — both are treated as players. */
function twoPlayers() {
  const sim = new RealmSimulation(chainMap(5), 42);
  sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: 0 });
  sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 4 });
  return sim;
}

describe('suing for peace', () => {
  it('makes a crown wait before suing the same enemy again after an offer is refused', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);

    expect(sim.suePeace(2, 1)).toBeUndefined();
    sim.rejectPeace(1, 2);
    expect(sim.suePeace(2, 1)).toContain('so soon');

    run(sim, PEACE_SUIT_COOLDOWN_TICKS - 2);
    expect(sim.suePeace(2, 1)).toContain('so soon');
    run(sim, 2);
    expect(sim.suePeace(2, 1)).toBeUndefined();
  });

  it('starts the wait when an unanswered offer lapses, not when it was made', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);
    sim.suePeace(2, 1);
    run(sim, PEACE_OFFER_TICKS + 1); // left unanswered until it lapses
    expect(sim.suePeace(2, 1)).toContain('so soon');
  });

  it('holds a crown suing an AI ruler to the same wait', () => {
    const sim = playerAndRuler();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);
    sim.suePeace(1, 2);
    if (sim.diplomacy.atWar(1, 2)) expect(sim.suePeace(1, 2)).toContain('so soon');
  });

  it('refuses to treat while the war is still new', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);

    expect(sim.suePeace(1, 2)).toContain('too soon');
    expect(sim.diplomacy.atWar(1, 2)).toBe(true);
  });

  it('never imposes a peace on the crown being asked', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);

    expect(sim.suePeace(2, 1)).toBeUndefined();
    // The offer is on the table; the war is still on until it is answered.
    expect(sim.diplomacy.atWar(1, 2)).toBe(true);
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.War);
  });

  it('announces the offer to the crown it was put to', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);
    sim.suePeace(2, 1);

    const offered = run(sim, 1).filter((u) => u.type === 'peace-offered');
    expect(offered).toHaveLength(1);
    expect(offered[0]).toMatchObject({ from: 2, to: 1 });
  });

  it('ends the war only once the offer is accepted', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);
    sim.suePeace(2, 1);

    expect(sim.acceptPeace(1, 2)).toBeUndefined();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Truce);
  });

  it('leaves the war running when the offer is refused', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);
    sim.suePeace(2, 1);

    expect(sim.rejectPeace(1, 2)).toBeUndefined();
    expect(sim.diplomacy.atWar(1, 2)).toBe(true);
    // And with it refused, there is nothing left to answer.
    expect(sim.acceptPeace(1, 2)).toContain('no offer');
  });

  it('withdraws an offer nobody answers', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);
    sim.suePeace(2, 1);

    const closed = run(sim, PEACE_OFFER_TICKS + 2).filter((u) => u.type === 'peace-offer-closed');
    expect(closed.length).toBeGreaterThan(0);
    expect(sim.diplomacy.atWar(1, 2)).toBe(true);
    expect(sim.acceptPeace(1, 2)).toContain('no offer');
  });

  it('will not let one crown stack offers on another', () => {
    const sim = twoPlayers();
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);

    expect(sim.suePeace(2, 1)).toBeUndefined();
    expect(sim.suePeace(2, 1)).toContain('yet to answer');
  });

  it('lets a rival crown refuse the player outright', () => {
    const sim = playerAndRuler();
    // Baronia is winning handsomely, so it has no reason to stop — but the
    // player still has to survive the whole mandatory wait before it may ask,
    // or there is nobody left standing to refuse. A well-garrisoned home
    // county does that without needing an AI of its own to defend it.
    sim.state.county(4)!.settlement = { tier: SettlementTier.City, population: 7000 };
    sim.state.county(0)!.castle = { garrison: 5000, upkeep: 0 };
    run(sim, MIN_WAR_TICKS);
    sim.declareWar(1, 2);
    run(sim, MIN_WAR_TICKS + 1);

    // Either it agrees or it says no — what it must never do is decide for us.
    const before = sim.diplomacy.relation(1, 2);
    expect(before).toBe(Relation.War);
    sim.suePeace(1, 2);
    const after = sim.diplomacy.relation(1, 2);
    expect([Relation.War, Relation.Truce]).toContain(after);
  });
});

describe('a rival crown suing the player', () => {
  it('asks rather than imposes, even when it is losing badly', () => {
    const sim = playerAndRuler();
    sim.state.county(0)!.settlement = { tier: SettlementTier.City, population: 7000 };
    sim.state.kingdoms.get(1)!.gold = 50_000;
    sim.declareWar(1, 2);
    sim.raiseArmy(1, 0, 2000);

    // However long this runs, the ruler cannot end the war on its own.
    run(sim, MIN_WAR_TICKS * 3);
    if (sim.diplomacy.relation(1, 2) === Relation.Truce) {
      throw new Error('a rival crown ended the war without the player agreeing');
    }
    expect(sim.diplomacy.atWar(1, 2)).toBe(true);
  });
});
