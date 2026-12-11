import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import type { RealmUpdate } from './RealmUpdate';
import { RealmSimulation } from './RealmSimulation';
import { SettlementTier } from './Realm';
import { TICKS_PER_TURN } from './Turns';
import { CORONATION_ENABLED, CORONATION_GOLD, CORONATION_RETRY_TICKS, CORONATION_TICKS, REIGN_TICKS, reignLeader } from './Victory';

/** A chain 0…9: Aldoria at 0, Baronia at 9, open land between. */
function world(): RealmSimulation {
  const count = 10;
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

function runUntilOver(sim: RealmSimulation, ticks: number): Extract<RealmUpdate, { type: 'game-over' }> | undefined {
  for (let i = 0; i < ticks; i++) {
    const over = sim.step().find((u) => u.type === 'game-over');
    if (over?.type === 'game-over') return over;
  }
  return undefined;
}

/** Makes Aldoria's home a City, and gives it the gold to be crowned there. */
function cityAtHome(sim: RealmSimulation) {
  sim.state.county(0)!.settlement!.tier = SettlementTier.City;
  sim.state.kingdoms.get(1)!.gold = CORONATION_GOLD + 1000;
}

describe.skipIf(!CORONATION_ENABLED)('the coronation', () => {
  it('needs a City, and costs its gold up front', () => {
    const sim = world();
    sim.state.kingdoms.get(1)!.gold = CORONATION_GOLD + 1000;
    expect(sim.beginCoronation(1, 0)).toContain('City');

    sim.state.county(0)!.settlement!.tier = SettlementTier.City;
    expect(sim.beginCoronation(1, 0)).toBeUndefined();
    expect(sim.state.kingdoms.get(1)!.gold).toBe(1000);
    expect(sim.beginCoronation(1, 0)).toContain('already');
  });

  it('wins the land once the city has been held for the whole of it', () => {
    const sim = world();
    cityAtHome(sim);
    sim.beginCoronation(1, 0);
    expect(runUntilOver(sim, CORONATION_TICKS - 2)).toBeUndefined();
    expect(runUntilOver(sim, 4)).toMatchObject({ winnerId: 1, reason: 'coronation' });
  });

  it('is stopped outright when its city falls: the race opens again, and its crown must wait to try again', () => {
    const sim = world();
    cityAtHome(sim);
    sim.state.setOwner(1, 1);
    sim.state.county(1)!.settlement = { tier: SettlementTier.City, population: 100 };
    sim.beginCoronation(1, 0);
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.coronation!.progress = 1000;

    sim.state.setOwner(0, 2);
    const updates = sim.step();
    expect(kingdom.coronation).toBeUndefined();
    expect(sim.crowningNow()).toBeUndefined();
    expect(updates.some((u) => u.type === 'notice' && u.important && u.message.includes('open again'))).toBe(true);
    expect(updates.some((u) => u.type === 'coronation-changed' && !u.active)).toBe(true);

    // Not again for a while, even with a City and the gold.
    kingdom.gold = CORONATION_GOLD * 2;
    expect(sim.beginCoronation(1, 1)).toContain('may not begin another');
    for (let i = 0; i < CORONATION_RETRY_TICKS; i++) sim.step();
    expect(sim.beginCoronation(1, 1)).toBeUndefined();
  });

  it('allows only one in the world at a time, and names the crown in the way', () => {
    const sim = world();
    cityAtHome(sim);
    sim.beginCoronation(1, 0);
    sim.state.county(9)!.settlement!.tier = SettlementTier.City;
    sim.state.kingdoms.get(2)!.gold = CORONATION_GOLD * 2;
    expect(sim.beginCoronation(2, 9)).toContain('Aldoria');
  });

  it('stands still while its city is besieged', () => {
    const sim = world();
    cityAtHome(sim);
    sim.beginCoronation(1, 0);
    sim.declareWar(2, 1);
    sim.armies.raise(2, 0, 5000);
    const before = sim.state.kingdoms.get(1)!.coronation!.progress;
    sim.step();
    expect(sim.state.kingdoms.get(1)!.coronation!.progress).toBe(before);
  });

  it('stops sheltering behind a peace treaty once it is more than halfway', () => {
    const sim = world();
    cityAtHome(sim);
    sim.beginCoronation(1, 0);
    sim.diplomacy.agreePeace(1, 2, sim.currentTick);
    expect(sim.declareWar(2, 1)).toContain('treaty');

    sim.state.kingdoms.get(1)!.coronation!.progress = CORONATION_TICKS * 0.6;
    expect(sim.declareWar(2, 1)).toBeUndefined();
    expect(sim.diplomacy.atWar(1, 2)).toBe(true);
  });

  it('marks its crown as the one to stop once it passes the first alarm', () => {
    const sim = world();
    cityAtHome(sim);
    sim.beginCoronation(1, 0);
    expect(sim.nearingVictory(1)).toBe(false);
    sim.state.kingdoms.get(1)!.coronation!.progress = CORONATION_TICKS * 0.3;
    expect(sim.nearingVictory(1)).toBe(true);
  });
});

describe.skipIf(!CORONATION_ENABLED)('rulers facing a crown about to win', () => {
  it('go to war with it from next door, even when it would be too strong to attack for land', () => {
    const count = 10;
    const counties: CountyInfo[] = [];
    for (let id = 0; id < count; id++) {
      const neighbours = [id - 1, id + 1].filter((n) => n >= 0 && n < count);
      counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false });
    }
    const ids = new Uint16Array(count * 10);
    for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
    const sim = new RealmSimulation(new CountyMap(count * 10, 1, ids, counties), 42);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
    sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 9, seed: 7 });
    for (let id = 1; id < 5; id++) sim.state.setOwner(id, 1);
    for (let id = 5; id < 9; id++) sim.state.setOwner(id, 2);
    // Aldoria's coronation is well under way.
    cityAtHome(sim);
    sim.beginCoronation(1, 0);
    sim.state.kingdoms.get(1)!.coronation!.progress = CORONATION_TICKS * 0.3;
    sim.armies.raise(2, 9, 600);
    // Too strong to be worth attacking for land alone (see ATTACK_MARGIN).
    sim.armies.raise(1, 0, 800);

    for (let i = 0; i < 2 * TICKS_PER_TURN; i++) sim.step();
    expect(sim.diplomacy.atWar(2, 1)).toBe(true);
  });
});

describe.skipIf(!CORONATION_ENABLED)('a rival crown with a City', () => {
  it('begins its coronation as soon as it can pay for it', () => {
    const count = 4;
    const counties: CountyInfo[] = [];
    for (let id = 0; id < count; id++) {
      const neighbours = [id - 1, id + 1].filter((n) => n >= 0 && n < count);
      counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false });
    }
    const ids = new Uint16Array(count * 10);
    for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
    const sim = new RealmSimulation(new CountyMap(count * 10, 1, ids, counties), 42);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
    sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 3, seed: 7 });
    sim.state.county(3)!.settlement!.tier = SettlementTier.City;
    sim.state.kingdoms.get(2)!.gold = CORONATION_GOLD + 500;

    for (let i = 0; i < 2 * TICKS_PER_TURN; i++) sim.step();
    expect(sim.coronationSeatOf(2)).toBe(3);
  });
});

describe('the end of the reign', () => {
  it('goes to the crown holding the most land when the months run out', () => {
    const sim = world();
    sim.state.setOwner(8, 2); // Baronia: 2 counties to Aldoria's 1, short of dominating
    let over;
    for (let i = 0; i < REIGN_TICKS + 2 && !over; i++) over = sim.step().find((u) => u.type === 'game-over');
    expect(over).toMatchObject({ type: 'game-over', winnerId: 2, reason: 'reign' });
    if (over?.type === 'game-over') expect(over.tick).toBe(REIGN_TICKS);
  });

  it('warns every crown as the end nears, naming who leads', () => {
    const sim = world();
    sim.state.setOwner(8, 2);
    const warnings: string[] = [];
    for (let i = 0; i < REIGN_TICKS; i++) {
      for (const u of sim.step()) if (u.type === 'notice' && u.playerId === 1 && u.message.startsWith('The reign ends')) warnings.push(u.message);
    }
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('2 years');
    expect(warnings.every((w) => w.includes('Baronia'))).toBe(true);
  });

  it('breaks a tie on land by people, then by men under arms', () => {
    expect(
      reignLeader([
        { id: 1, counties: 10, population: 500, men: 0 },
        { id: 2, counties: 10, population: 900, men: 0 },
        { id: 3, counties: 9, population: 9000, men: 900 },
      ])?.id,
    ).toBe(2);
  });
});
