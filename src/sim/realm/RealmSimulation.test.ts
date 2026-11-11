import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { SettlementTier, TIERS, UNCLAIMED, upgradeCost } from './Realm';
import { MARCH_TICKS } from './Armies';
import { musterTicks } from './Musters';
import { MIN_LEVY, RealmSimulation } from './RealmSimulation';
import { levyAvailable } from './RealmEconomy';
import { OCCUPATION_TICKS, occupationTicks, SIEGE_TICKS } from './Warfare';
import { TICKS_PER_TURN } from './Turns';

/**
 * A chain of counties in a row: 0-1-2-3-4. Adjacency is obvious, so tests can
 * reason about marching without a real map.
 */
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

/** Two kingdoms at opposite ends of the chain. */
function twoKingdoms(count = 5) {
  const sim = new RealmSimulation(chainMap(count), 42);
  sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
  sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: count - 1 });
  return sim;
}

/**
 * Calls up a levy and waits for it to gather. Men no longer appear the
 * instant they are paid for, so every test that wants an army in the field
 * has to let the muster finish.
 */
function muster(sim: RealmSimulation, playerId: number, countyId: number, men: number): string | undefined {
  const refusal = sim.raiseArmy(playerId, countyId, men);
  if (refusal) return refusal;
  // Production rate 1 is a Village's — the slowest a settlement musters at —
  // so this always waits long enough even for a Town or a City.
  run(sim, musterTicks(men, 1) + 2);
  return undefined;
}

/** Runs the sim, letting settlements grow and coffers fill. */
function run(sim: RealmSimulation, ticks: number) {
  const updates = [];
  for (let i = 0; i < ticks; i++) updates.push(...sim.step());
  return updates;
}

describe('founding a kingdom', () => {
  it('starts with one county holding a village, and nothing else', () => {
    const sim = twoKingdoms();
    const home = sim.state.county(0)!;

    expect(home.owner).toBe(1);
    expect(home.settlement?.tier).toBe(SettlementTier.Village);
    expect(home.settlement!.population).toBeGreaterThan(0);
    expect(home.castle).toBeUndefined();
    expect(sim.state.kingdoms.get(1)!.countyCount).toBe(1);
  });

  it('leaves every other county unclaimed', () => {
    const sim = twoKingdoms();
    expect(sim.state.ownerOf(2)).toBe(UNCLAIMED);
  });
});

describe('the peacetime economy', () => {
  it('grows the village and collects tax from it', () => {
    const sim = twoKingdoms();
    const before = sim.state.county(0)!.settlement!.population;
    const goldBefore = sim.state.kingdoms.get(1)!.gold;

    run(sim, 200);

    expect(sim.state.county(0)!.settlement!.population).toBeGreaterThan(before);
    expect(sim.state.kingdoms.get(1)!.gold).toBeGreaterThan(goldBefore);
  });

  it('stops growing once the settlement fills its tier', () => {
    const sim = twoKingdoms();
    run(sim, 4000);
    const population = sim.state.county(0)!.settlement!.population;
    expect(population).toBeLessThanOrEqual(TIERS.village.populationCap);
    expect(population).toBeGreaterThan(TIERS.village.populationCap * 0.8);
  });

  it('a town holds more people and pays better than a village', () => {
    const sim = twoKingdoms();
    run(sim, 600);
    sim.state.kingdoms.get(1)!.gold = 5000;

    expect(sim.upgradeSettlement(1, 0)).toBeUndefined();
    // Raising a town takes time: still a village, and still growing into one.
    expect(sim.state.county(0)!.settlement!.tier).toBe(SettlementTier.Village);
    expect(sim.upgradeSettlement(1, 0)).toContain('already growing');
    run(sim, TIERS.town.upgradeTicks);
    expect(sim.state.county(0)!.settlement!.tier).toBe(SettlementTier.Town);

    run(sim, 2000);
    expect(sim.state.county(0)!.settlement!.population).toBeGreaterThan(TIERS.village.populationCap);
  });

  it('takes longer to raise a city than a town', () => {
    expect(TIERS.town.upgradeTicks).toBeGreaterThan(0);
    expect(TIERS.city.upgradeTicks).toBeGreaterThan(TIERS.town.upgradeTicks);
  });

  it('abandons an upgrade when the county is lost', () => {
    const sim = twoKingdoms();
    run(sim, 600);
    sim.state.kingdoms.get(1)!.gold = 5000;
    expect(sim.upgradeSettlement(1, 0)).toBeUndefined();
    sim.state.setOwner(0, 2);
    run(sim, TIERS.town.upgradeTicks + 1);
    expect(sim.state.county(0)!.settlement!.tier).toBe(SettlementTier.Village);
    expect(sim.hasUpgradeInProgress(0)).toBe(false);
  });

  it('refuses to upgrade a county you do not hold', () => {
    const sim = twoKingdoms();
    sim.state.kingdoms.get(1)!.gold = 5000;
    expect(sim.upgradeSettlement(1, 4)).toContain('not yours');
  });

  it('a castle costs gold to build and gold every tick to hold', () => {
    const sim = twoKingdoms();
    sim.state.kingdoms.get(1)!.gold = 5000;

    expect(sim.buildCastle(1, 0)).toBe('A worker must stand here to raise the walls.');
    const worker = sim.settlers.raise(1, 0, 'worker');
    expect(sim.buildCastle(1, 0)).toBeUndefined();
    expect(sim.state.county(0)!.castle!.garrison).toBeGreaterThan(0);
    // The worker went into the walls.
    expect(sim.settlers.get(worker.id)).toBeUndefined();

    const withCastle = sim.step().find((u) => u.type === 'realm-stats' && u.playerId === 1);
    expect(withCastle?.type === 'realm-stats' && withCastle.upkeep).toBeGreaterThan(0);
  });
});

describe('raising and marching armies', () => {
  it('takes men out of the population and gold out of the treasury', () => {
    const sim = twoKingdoms();
    run(sim, 1200);
    sim.state.kingdoms.get(1)!.gold = 5000;

    const populationBefore = sim.state.populationOf(1);
    expect(sim.raiseArmy(1, 0, 100)).toBeUndefined();
    // Paid for the moment it's ordered — checked before the crown's own
    // income has a chance to refill the treasury while the men gather.
    expect(sim.state.kingdoms.get(1)!.gold).toBeLessThan(5000);
    run(sim, musterTicks(100, 1) + 2);

    expect(sim.armies.of(1)).toHaveLength(1);
    expect(sim.state.populationOf(1)).toBeLessThan(populationBefore);
  });

  it('musters only as many men as the realm can spare, however many are asked for', () => {
    const sim = twoKingdoms();
    sim.state.kingdoms.get(1)!.gold = 5000;
    const spare = levyAvailable(sim.state, 1);

    // The village a kingdom starts with can raise a warband on the first day.
    expect(sim.raiseArmy(1, 0, 5000)).toBeUndefined();
    expect(sim.musteringMen(1)).toBeCloseTo(spare, 3);
  });

  it('refuses a levy the realm has no men at all for', () => {
    const sim = twoKingdoms();
    sim.state.kingdoms.get(1)!.gold = 5000;
    sim.state.county(0)!.settlement!.population = 10; // barely a hamlet
    expect(sim.raiseArmy(1, 0, 200)).toContain('Not enough men');
  });

  it('takes time to march, a county at a time', () => {
    const sim = twoKingdoms();
    run(sim, 1500);
    sim.state.kingdoms.get(1)!.gold = 9000;
    muster(sim, 1, 0, MIN_LEVY + 20);
    const army = sim.armies.of(1)[0];

    expect(sim.moveArmy(1, army.id, 1)).toBeUndefined();
    expect(sim.armies.get(army.id)!.countyId).toBe(0); // still on the road

    run(sim, 60);
    expect(sim.armies.get(army.id)!.countyId).toBe(1);
  });
});

describe('marching across the map', () => {
  /** A kingdom with money and men to spend on it. */
  function withArmy(men = 200, count = 5) {
    const sim = new RealmSimulation(chainMap(count), 42);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
    sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: count - 1 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    sim.state.kingdoms.get(2)!.gold = 20_000;
    muster(sim, 1, 0, men);
    return sim;
  }

  it('routes an army to a county it does not border, crossing the ones between', () => {
    const sim = withArmy();
    const army = sim.armies.of(1)[0];

    expect(sim.moveArmy(1, army.id, 3)).toBeUndefined();
    expect(army.route).toEqual([1, 2, 3]);

    run(sim, MARCH_TICKS * 3 + 2);
    expect(sim.armies.get(army.id)!.countyId).toBe(3);
    expect(sim.armies.get(army.id)!.route).toEqual([]);
  });

  it('refuses a road that only runs through a kingdom it is not at war with', () => {
    const sim = withArmy();
    // Baronia holds the far end, and county 3 is walled off behind it.
    sim.state.setOwner(1, 2);
    const army = sim.armies.of(1)[0];

    expect(sim.moveArmy(1, army.id, 3)).toContain('No road');
  });

  it('takes the road that avoids a neutral kingdom when one exists', () => {
    // A ring: 0-1-2-3-0, so there are two ways round.
    const ring: CountyInfo[] = [0, 1, 2, 3].map((id) => ({
      id,
      name: `County ${id}`,
      seatTile: id,
      tileCount: 100,
      neighbours: [(id + 3) % 4, (id + 1) % 4],
      coastal: false,
    }));
    const sim = new RealmSimulation(new CountyMap(4, 1, new Uint16Array([0, 1, 2, 3]), ring), 7);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
    sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 1 });
    run(sim, 2000);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    muster(sim, 1, 0, 150);
    const army = sim.armies.of(1)[0];

    // County 1 is Baronia's and there is no war, so the army goes the long way.
    expect(sim.moveArmy(1, army.id, 2)).toBeUndefined();
    expect(army.route).toEqual([3, 2]);
  });

  it('halts an army mid-route when the road ahead closes behind it', () => {
    const sim = withArmy();
    const army = sim.armies.of(1)[0];

    sim.moveArmy(1, army.id, 3);
    expect(army.route).toEqual([1, 2, 3]);

    // While it is still on the first leg, county 2 falls to a crown Aldoria
    // has no quarrel with — so the road closes ahead of the army.
    run(sim, 4);
    sim.foundKingdom({ id: 3, name: 'Ostmark', color: 3, homeCounty: 2 });
    run(sim, MARCH_TICKS * 2);

    expect(sim.armies.get(army.id)!.countyId).toBe(1);
    expect(sim.armies.get(army.id)!.route).toEqual([]);
  });
});

describe('hosts combining and dividing', () => {
  function twoHosts() {
    const sim = new RealmSimulation(chainMap(5), 42);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    return sim;
  }

  it('combines two hosts the moment one marches onto the other, when they\'re made of the same unit type', () => {
    const sim = twoHosts();
    muster(sim, 1, 0, 150); // plain Infantry, like every muster without a composition
    const resident = sim.armies.of(1)[0];

    sim.state.setOwner(1, 1); // the road home is ours, so nothing is claimed on the way
    sim.state.setOwner(2, 1);
    sim.state.county(2)!.settlement = { tier: SettlementTier.Village, population: 900 }; // a muster needs one to form up in
    muster(sim, 1, 2, 120);
    const marcher = sim.armies.of(1).find((a) => a.id !== resident.id)!;
    const total = resident.men + marcher.men;

    sim.moveArmy(1, marcher.id, 0);
    run(sim, MARCH_TICKS * 2 + 4);

    // One Infantry host, not two sitting on top of each other — there was
    // never a reason to track them apart once they shared a county.
    const remaining = sim.armies.of(1);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].countyId).toBe(0);
    expect(remaining[0].men).toBeCloseTo(total, 3);
  });

  it('keeps two of a crown\'s hosts distinct when they\'re different unit types, well under the stacking cap', () => {
    const sim = twoHosts();
    const resident = sim.armies.raise(1, 0, 150); // Infantry
    const marcher = sim.armies.raise(1, 2, 120, { cavalry: 120 });
    sim.state.setOwner(1, 1);
    sim.state.setOwner(2, 1);
    const total = resident.men + marcher.men;

    sim.moveArmy(1, marcher.id, 0);
    run(sim, MARCH_TICKS * 2 + 4);

    // Different makeups are two markers worth keeping distinct, not
    // something to fold together just because they share a county.
    const remaining = sim.armies.of(1);
    expect(remaining).toHaveLength(2);
    expect(remaining.every((a) => a.countyId === 0)).toBe(true);
    expect(remaining.reduce((sum, a) => sum + a.men, 0)).toBeCloseTo(total, 3);
  });

  it('folds the smallest hosts together once a crown has more than the stacking limit standing in one place', () => {
    const sim = twoHosts();
    // Three hosts, right at the cap — distinct unit types, so same-type
    // merging doesn't collapse them before the cap is even in play.
    sim.armies.raise(1, 0, 100, { cavalry: 100 });
    sim.armies.raise(1, 0, 110, { archers: 110 });
    sim.armies.raise(1, 0, 120);
    expect(sim.armies.of(1)).toHaveLength(3);
    const totalBefore = sim.armies.of(1).reduce((sum, a) => sum + a.men, 0);

    // A fourth host, marched in from elsewhere, tips it over the limit.
    sim.state.setOwner(1, 1);
    sim.state.setOwner(2, 1);
    const incoming = sim.armies.raise(1, 2, 90, { siege: 90 });
    const incomingMen = incoming.men;
    sim.moveArmy(1, incoming.id, 0); // two legs: county 2 to 1 to 0, slowed by the Catapults in it
    run(sim, MARCH_TICKS * 2 * 2 + 4);

    // Still no more than three markers, and not a single man was lost —
    // folding two hosts together is bookkeeping, not a battle.
    const remaining = sim.armies.of(1);
    expect(remaining.length).toBeLessThanOrEqual(3);
    expect(remaining.reduce((sum, a) => sum + a.men, 0)).toBeCloseTo(totalBefore + incomingMen, 1);
  });

  it('leaves a host alone when another only passes through on its way elsewhere', () => {
    const sim = twoHosts();
    sim.state.setOwner(1, 1);
    sim.state.setOwner(2, 1);
    sim.state.county(1)!.settlement = { tier: SettlementTier.Village, population: 900 }; // a muster needs one to form up in
    muster(sim, 1, 1, 150); // stands in the middle of the road
    const standing = sim.armies.of(1)[0];
    const standingMen = standing.men;

    muster(sim, 1, 0, 120);
    const marcher = sim.armies.of(1).find((a) => a.id !== standing.id)!;

    // County 1 is on the way, but county 2 is where it was sent.
    sim.moveArmy(1, marcher.id, 2);
    run(sim, MARCH_TICKS * 2 + 4);

    expect(sim.armies.of(1)).toHaveLength(2);
    expect(sim.armies.get(standing.id)!.men).toBeCloseTo(standingMen, 3);
    expect(sim.armies.get(marcher.id)!.countyId).toBe(2);
  });

  it('divides a host into two, keeping every man', () => {
    const sim = twoHosts();
    muster(sim, 1, 0, 200);
    const army = sim.armies.of(1)[0];
    const before = army.men;

    expect(sim.splitArmy(1, army.id, 60)).toBeUndefined();
    const hosts = sim.armies.of(1);
    expect(hosts).toHaveLength(2);
    expect(hosts.reduce((sum, a) => sum + a.men, 0)).toBeCloseTo(before, 3);
    expect(hosts.some((a) => Math.round(a.men) === 60)).toBe(true);
  });

  it('refuses a division that would leave either half too small to be a host', () => {
    const sim = twoHosts();
    muster(sim, 1, 0, 200);
    const army = sim.armies.of(1)[0];

    expect(sim.splitArmy(1, army.id, 1)).toContain('at least');
    expect(sim.splitArmy(1, army.id, army.men)).toContain('at least');
    expect(sim.armies.of(1)).toHaveLength(1);
  });

  it('will not divide a host on the march', () => {
    const sim = twoHosts();
    muster(sim, 1, 0, 200);
    const army = sim.armies.of(1)[0];
    sim.moveArmy(1, army.id, 1);

    expect(sim.splitArmy(1, army.id, 80)).toContain('on the march');
  });

  it('sends divided hosts to different counties', () => {
    const sim = twoHosts();
    muster(sim, 1, 0, 200);
    const army = sim.armies.of(1)[0];
    sim.splitArmy(1, army.id, 80);
    const [a, b] = sim.armies.of(1);

    sim.moveArmy(1, a.id, 1);
    sim.moveArmy(1, b.id, 2);
    run(sim, MARCH_TICKS * 2 + 4);

    expect(sim.armies.get(a.id)!.countyId).toBe(1);
    expect(sim.armies.get(b.id)!.countyId).toBe(2);
  });
});

describe('war', () => {
  /** A kingdom with a real army standing next to its rival. */
  function readyForWar() {
    const sim = twoKingdoms(3);
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    sim.state.kingdoms.get(2)!.gold = 20_000;
    return sim;
  }

  it('will not march into a neutral kingdom without declaring war', () => {
    const sim = readyForWar();
    muster(sim, 1, 0, 120);
    const army = sim.armies.of(1)[0];
    // County 1 is unclaimed, so marching there is fine...
    expect(sim.moveArmy(1, army.id, 1)).toBeUndefined();
    run(sim, 60);
    // ...but county 2 is Baronia's, and there is no war.
    expect(sim.moveArmy(1, army.id, 2)).toContain('declare war');
  });

  it('occupies an undefended county after holding it a while', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    muster(sim, 1, 0, 200);
    const army = sim.armies.of(1)[0];

    sim.moveArmy(1, army.id, 1);
    run(sim, 60);
    sim.moveArmy(1, army.id, 2);
    run(sim, 60);
    expect(sim.armies.get(army.id)!.countyId).toBe(2);

    expect(sim.state.ownerOf(2)).toBe(2); // not yet
    run(sim, occupationTicks(sim.state.county(2)!) + 5);
    expect(sim.state.ownerOf(2)).toBe(1); // taken
  });

  it('a castle holds out far longer than an open county', () => {
    const sim = readyForWar();
    sim.settlers.raise(2, 2, 'worker');
    sim.buildCastle(2, 2);
    sim.declareWar(1, 2);
    muster(sim, 1, 0, 400);
    const army = sim.armies.of(1)[0];

    sim.moveArmy(1, army.id, 1);
    run(sim, 60);
    sim.moveArmy(1, army.id, 2);
    run(sim, 60);

    // Well past the time an open county would have fallen.
    run(sim, OCCUPATION_TICKS + 20);
    expect(sim.state.ownerOf(2)).toBe(2);

    run(sim, SIEGE_TICKS + 40);
    expect(sim.state.ownerOf(2)).toBe(1); // the walls finally break
  });

  it('two armies at war in the same county fight, and both take losses', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    // Men are mustered at home, then marched into the disputed middle county.
    muster(sim, 1, 0, 300);
    muster(sim, 2, 2, 300);
    const first = sim.armies.of(1)[0];
    const second = sim.armies.of(2)[0];
    sim.moveArmy(1, first.id, 1);
    sim.moveArmy(2, second.id, 1);
    run(sim, MARCH_TICKS + 1);
    expect(sim.armies.get(first.id)!.countyId).toBe(1);
    expect(sim.armies.get(second.id)!.countyId).toBe(1);

    const before = sim.armies.all().reduce((sum, a) => sum + a.men, 0);
    const updates = run(sim, 5);

    expect(updates.some((u) => u.type === 'battle-fought')).toBe(true);
    expect(sim.armies.all().reduce((sum, a) => sum + a.men, 0)).toBeLessThan(before);
  });

  it('reports what each side brought, so the map can draw the balance', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    // Comfortably under what either kingdom's lands can furnish, so the
    // difference asked for is the difference that actually shows up — a
    // request big enough to be clamped to the same ceiling on both sides
    // would make them equal regardless of what was asked.
    muster(sim, 1, 0, 100);
    muster(sim, 2, 2, 50);
    const first = sim.armies.of(1)[0];
    const second = sim.armies.of(2)[0];
    sim.moveArmy(1, first.id, 1);
    sim.moveArmy(2, second.id, 1);
    run(sim, MARCH_TICKS + 1);

    const battle = run(sim, 1).find((u) => u.type === 'battle-fought')!;
    expect(battle).toBeDefined();

    // Strengths are the men each side brought, not what it lost — the overlay
    // draws a balance from them, and a bar fed casualties would show the
    // fight backwards.
    expect(battle.attackerStrength).toBeGreaterThan(0);
    expect(battle.defenderStrength).toBeGreaterThan(0);
    expect(battle.attackerLosses).toBeLessThan(battle.attackerStrength);
    expect(battle.defenderLosses).toBeLessThan(battle.defenderStrength);

    // The side that mustered more is reported as the larger of the two.
    const menOf = new Map([
      [battle.attacker, battle.attackerStrength],
      [battle.defender, battle.defenderStrength],
    ]);
    expect(menOf.get(1)!).toBeGreaterThan(menOf.get(2)!);
  });

  it('strikes a wiped-out host off the map instead of leaving a ghost behind', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    muster(sim, 1, 0, 600);
    muster(sim, 2, 2, 40);
    const big = sim.armies.of(1)[0];
    const doomed = sim.armies.of(2)[0];
    sim.moveArmy(1, big.id, 1);
    sim.moveArmy(2, doomed.id, 1);

    // March in, meet, and fight it out.
    const updates = run(sim, MARCH_TICKS + 60);

    expect(sim.armies.get(doomed.id)).toBeUndefined();
    // And the map was told, so no marker is left standing with nobody in it.
    expect(updates.some((u) => u.type === 'army-disbanded' && u.armyId === doomed.id)).toBe(true);
  });

  it('never reports an army with no men left in it', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    muster(sim, 1, 0, 600);
    muster(sim, 2, 2, 40);
    sim.moveArmy(1, sim.armies.of(1)[0].id, 1);
    sim.moveArmy(2, sim.armies.of(2)[0].id, 1);

    const updates = run(sim, 500);
    const ghosts = updates.filter((u) => u.type === 'army-moved' && u.men <= 0.5);
    expect(ghosts).toEqual([]);
  });

  it('reports the whole side, not one host, so hosts joining raise the number', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    muster(sim, 1, 0, 600);
    const ours = sim.armies.of(1)[0];
    sim.moveArmy(1, ours.id, 1);
    run(sim, 60);

    // Two separate hosts of ours stand in the disputed county.
    expect(sim.splitArmy(1, ours.id, Math.floor(ours.men / 3))).toBeUndefined();
    expect(sim.armies.of(1).filter((a) => a.countyId === 1)).toHaveLength(2);

    muster(sim, 2, 2, 150);
    sim.moveArmy(2, sim.armies.of(2)[0].id, 1);
    run(sim, MARCH_TICKS + 1);

    // What the battle reports for our side is the sum of both hosts, so a
    // host marching in makes the number go up rather than replacing it.
    const ourTotal = sim.armies.strengthIn(1, 1);
    const theirTotal = sim.armies.strengthIn(1, 2);
    const battle = run(sim, 1).find((u) => u.type === 'battle-fought')!;
    expect(battle).toBeDefined();

    const reported = new Map([
      [battle.attacker, battle.attackerStrength],
      [battle.defender, battle.defenderStrength],
    ]);
    expect(reported.get(1)!).toBeCloseTo(ourTotal, 3);
    expect(reported.get(2)!).toBeCloseTo(theirTotal, 3);
    // And it really is a sum: neither of our hosts alone accounts for it.
    for (const host of sim.armies.of(1).filter((a) => a.countyId === 1)) {
      expect(host.men).toBeLessThan(reported.get(1)!);
    }
  });

  it('makes an evenly matched battle ruinous for the winner too', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    // Two hosts of nearly equal size, placed directly so nothing else
    // influences the outcome.
    const ours = sim.armies.raise(1, 1, 500);
    const theirs = sim.armies.raise(2, 1, 480);

    run(sim, 400);

    const survivor = sim.armies.get(ours.id) ?? sim.armies.get(theirs.id);
    expect(survivor).toBeDefined();
    // Winning a near-even fight must cost most of your army. A victor that
    // walks away with the bulk of its men makes numbers meaningless and every
    // close battle a formality.
    const started = survivor!.ownerId === 1 ? 500 : 480;
    expect(survivor!.men).toBeLessThan(started * 0.6);
  });

  it('still wins a clearly one-sided fight without being mauled', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    const ours = sim.armies.raise(1, 1, 400);
    sim.armies.raise(2, 1, 100);

    run(sim, 400);

    const survivor = sim.armies.get(ours.id);
    expect(survivor).toBeDefined();
    // Four to one should still be decisive and comparatively cheap.
    expect(survivor!.men).toBeGreaterThan(400 * 0.75);
  });

  it('sweeps a remnant aside at once, and barely feels it', () => {
    const sim = readyForWar();
    sim.declareWar(1, 2);
    muster(sim, 1, 0, 600);
    muster(sim, 2, 2, 100);
    const host = sim.armies.of(1)[0];
    const remnant = sim.armies.of(2)[0];
    sim.moveArmy(1, host.id, 1);
    sim.moveArmy(2, remnant.id, 1);
    run(sim, MARCH_TICKS + 1);

    // A couple of men left standing against a whole host. Composition is set
    // alongside `men` — it, not the head count, is what a battle now weighs.
    remnant.men = 2;
    remnant.composition = { infantry: 2, cavalry: 0, archers: 0, siege: 0 };
    const hostBefore = host.men;
    run(sim, 12);

    // They are gone almost immediately...
    expect(sim.armies.get(remnant.id)).toBeUndefined();
    // ...and cost the host next to nothing: a handful of men cannot kill
    // dozens just by refusing to die.
    expect(hostBefore - sim.armies.get(host.id)!.men).toBeLessThan(2);
  });

  it('declares a winner once one kingdom is wiped out', () => {
    const sim = twoKingdoms(2);
    sim.declareWar(1, 2);
    sim.state.setOwner(1, 1); // Baronia loses its only county

    const updates = run(sim, 10);
    expect(updates.some((u) => u.type === 'nation-eliminated' && u.playerId === 2)).toBe(true);
    expect(updates.some((u) => u.type === 'game-over' && u.winnerId === 1)).toBe(true);
  });
});

describe('the cost of conquest', () => {
  /** Two adjacent counties, one held by each crown, with a ready army. */
  function invasion(withCastle: boolean) {
    const sim = new RealmSimulation(chainMap(2), 7);
    sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
    sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 1 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    if (withCastle) {
      sim.state.kingdoms.get(2)!.gold = 20_000;
      sim.settlers.raise(2, 1, 'worker');
      sim.buildCastle(2, 1);
    }

    sim.declareWar(1, 2);
    muster(sim, 1, 0, 600);
    const army = sim.armies.of(1)[0];
    sim.moveArmy(1, army.id, 1);
    run(sim, 60);
    return { sim, armyId: army.id };
  }

  it('taking a county costs the victor men', () => {
    const { sim, armyId } = invasion(false);
    const before = sim.armies.get(armyId)!.men;

    run(sim, occupationTicks(sim.state.county(1)!) + 5);
    expect(sim.state.ownerOf(1)).toBe(1); // taken

    const after = sim.armies.get(armyId)?.men ?? 0;
    expect(after).toBeLessThan(before); // and it was paid for in men
  });

  it('storming walls costs far more than walking into open country', () => {
    const openLosses = (() => {
      const { sim, armyId } = invasion(false);
      const before = sim.armies.get(armyId)!.men;
      run(sim, OCCUPATION_TICKS + 5);
      return before - (sim.armies.get(armyId)?.men ?? 0);
    })();

    const stormLosses = (() => {
      const { sim, armyId } = invasion(true);
      const before = sim.armies.get(armyId)!.men;
      run(sim, SIEGE_TICKS + 60);
      expect(sim.state.ownerOf(1)).toBe(1);
      return before - (sim.armies.get(armyId)?.men ?? 0);
    })();

    expect(stormLosses).toBeGreaterThan(openLosses);
  });
});

describe('founding villages', () => {
  /** A crown with a purse deep enough that only the price is in question. */
  function rich() {
    const sim = twoKingdoms(8);
    run(sim, 500);
    sim.state.kingdoms.get(1)!.gold = 1_000_000;
    for (let county = 1; county <= 5; county++) sim.state.setOwner(county, 1);
    return sim;
  }

  it('costs no gold at all, on owned land already held or on conquered ground alike', () => {
    const sim = rich();

    // Every other county, so each has open land between it and the next.
    for (const county of [2, 4]) {
      sim.settlers.raise(1, county, 'settler');
      const before = sim.state.kingdoms.get(1)!.gold;
      expect(sim.foundVillage(1, county)).toBeUndefined();
      expect(sim.state.kingdoms.get(1)!.gold).toBe(before);
    }
  });

  it('refuses a village on owned land with no settler standing there, however rich the crown is', () => {
    const sim = rich();
    expect(sim.foundVillage(1, 2)).toContain('settler');
  });

  it("refuses a village right next to another settlement, anyone's — it needs open land between", () => {
    const sim = rich();
    sim.settlers.raise(1, 1, 'settler');
    expect(sim.foundVillage(1, 1)).toContain('Too close');
    expect(sim.state.county(1)!.settlement).toBeUndefined();
    // The settler isn't spent on a refusal.
    expect(sim.settlers.of(1)).toHaveLength(1);
  });

  it('makes each further town or city dearer than the last', () => {
    expect(upgradeCost(SettlementTier.City, 0)).toBe(TIERS.city.upgradeCost);
    expect(upgradeCost(SettlementTier.City, 2)).toBeGreaterThan(upgradeCost(SettlementTier.City, 1));
    expect(upgradeCost(SettlementTier.City, 1)).toBeGreaterThan(upgradeCost(SettlementTier.City, 0));
  });
});

describe('mustering a levy', () => {
  function readyToMuster() {
    const sim = twoKingdoms();
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    return sim;
  }

  it('puts nobody in the field until the men have gathered', () => {
    const sim = readyToMuster();
    expect(sim.raiseArmy(1, 0, 200)).toBeUndefined();

    // Paid for and off the farms, but not yet an army.
    expect(sim.armies.of(1)).toHaveLength(0);
    expect(sim.musteringMen(1)).toBeGreaterThan(0);

    run(sim, musterTicks(200, 1) + 2);
    expect(sim.armies.of(1)).toHaveLength(1);
    expect(sim.musteringMen(1)).toBe(0);
  });

  it('takes longer to gather a great host than a warband, at the same Production rate', () => {
    expect(musterTicks(600, 1)).toBeGreaterThan(musterTicks(60, 1));
  });

  it('gathers faster in a more productive settlement, all else equal', () => {
    expect(musterTicks(200, 2)).toBeLessThan(musterTicks(200, 1));
  });

  it('reports the muster while it gathers, so the crown can see it coming', () => {
    const sim = readyToMuster();
    sim.raiseArmy(1, 0, 200);
    const updates = run(sim, 3);

    const reports = updates.filter((u) => u.type === 'muster-changed');
    expect(reports.length).toBeGreaterThan(0);
    expect(reports[reports.length - 1].ticksRemaining).toBeLessThan(reports[0].ticksRemaining);
  });

  it('abandons a muster when the county it was called in is lost', () => {
    const sim = readyToMuster();
    sim.raiseArmy(1, 0, 200);
    expect(sim.musteringMen(1)).toBeGreaterThan(0);

    sim.state.setOwner(0, 2); // the village changes hands mid-muster
    run(sim, 2);

    expect(sim.musteringMen(1)).toBe(0);
    expect(sim.armies.of(1)).toHaveLength(0);
  });
});

describe('where levies come from', () => {
  it('draws men out of the settlements, not from nowhere', () => {
    const sim = twoKingdoms();
    run(sim, 2000);
    sim.state.kingdoms.get(1)!.gold = 9000;

    const populationBefore = sim.state.county(0)!.settlement!.population;
    expect(sim.raiseArmy(1, 0, 120)).toBeUndefined();

    const populationAfter = sim.state.county(0)!.settlement!.population;
    const menCalled = sim.musteringMen(1);

    expect(populationAfter).toBeLessThan(populationBefore);
    // Every man called up is a head that left the village...
    expect(populationBefore - populationAfter).toBeCloseTo(menCalled, 3);

    // ...and exactly those men are the ones who show up.
    run(sim, musterTicks(120, 1) + 2);
    expect(sim.armies.of(1)[0].men).toBeCloseTo(menCalled, 3);
  });

  it('refuses to muster on owned land with no settlement, improved or not', () => {
    const sim = twoKingdoms();
    run(sim, 2000);
    sim.state.kingdoms.get(1)!.gold = 9000;
    sim.state.setOwner(1, 1); // owned, but nothing built there
    sim.state.county(1)!.improved = true; // a Worker's Farm or Mine — still no one to organize a muster

    expect(sim.raiseArmy(1, 1, 50)).toContain('settlement');
  });

  it('a kingdom with no settlements can raise nobody', () => {
    const sim = twoKingdoms();
    run(sim, 2000);
    sim.state.kingdoms.get(1)!.gold = 9000;
    delete sim.state.county(0)!.settlement;

    // Refused outright, before the levy's own size is even in question — a
    // muster needs a settlement to form up in, and this kingdom hasn't got one.
    expect(sim.raiseArmy(1, 0, 200)).toContain('settlement');
  });

  it('bigger settlements furnish bigger levies', () => {
    const sim = twoKingdoms();
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 20_000;
    const asVillage = levyAvailable(sim.state, 1);

    sim.upgradeSettlement(1, 0);
    run(sim, 3000); // the town fills out
    expect(levyAvailable(sim.state, 1)).toBeGreaterThan(asVillage);
  });
});

describe('debug grants', () => {
  it('adds whatever resources are asked for, to that crown alone', () => {
    const sim = twoKingdoms();
    const mine = sim.state.kingdoms.get(1)!;
    const rival = sim.state.kingdoms.get(2)!;
    const goldBefore = mine.gold;
    const rivalGoldBefore = rival.gold;

    sim.debugGrant(1, { gold: 10_000, iron: 50 });

    expect(mine.gold).toBeCloseTo(goldBefore + 10_000, 3);
    expect(mine.resources.iron).toBeCloseTo(50, 3);
    // Nothing granted to one crown ever reaches another.
    expect(rival.gold).toBe(rivalGoldBefore);
  });

  it('never lets a grant drive a stockpile down — only up', () => {
    const sim = twoKingdoms();
    const kingdom = sim.state.kingdoms.get(1)!;
    const goldBefore = kingdom.gold;

    sim.debugGrant(1, { gold: -5000, iron: 0 });

    expect(kingdom.gold).toBe(goldBefore);
    expect(kingdom.resources.iron).toBe(0);
  });
});

describe('capture progress when the besieger leaves', () => {
  function stepTo(sim: RealmSimulation, tick: number) {
    while (sim.currentTick < tick) sim.step();
  }

  it('resets to zero at the end of a turn with no hostile army left standing there', () => {
    const sim = twoKingdoms();
    const army = sim.armies.raise(1, 1, 100); // standing in unclaimed county 1
    stepTo(sim, 20);
    expect(sim.state.county(1)!.siegeProgress).toBeGreaterThan(0);

    sim.moveArmy(1, army.id, 0); // marches off mid-turn
    stepTo(sim, TICKS_PER_TURN);
    expect(sim.state.county(1)!.siegeProgress).toBe(0);
  });

  it('keeps building across a turn boundary while the besieger stays', () => {
    const sim = twoKingdoms();
    // An enemy's village, which takes longer than a month to occupy — open
    // land would already have fallen (see OCCUPATION_TICKS).
    sim.state.setOwner(1, 2);
    sim.state.county(1)!.settlement = { tier: SettlementTier.Village, population: 100 };
    sim.declareWar(1, 2);
    sim.armies.raise(1, 1, 100);
    stepTo(sim, TICKS_PER_TURN + 4);
    expect(sim.state.county(1)!.siegeProgress).toBe(TICKS_PER_TURN + 4);
  });
});

describe('a castle after its siege is lifted', () => {
  function castled() {
    const sim = twoKingdoms();
    sim.state.kingdoms.get(1)!.gold = 5000;
    sim.settlers.raise(1, 0, 'worker');
    expect(sim.buildCastle(1, 0)).toBeUndefined();
    const castle = sim.state.county(0)!.castle!;
    const full = castle.fullGarrison!;
    castle.garrison = full * 0.2; // worn down by a siege that's since been abandoned
    return { sim, castle, full };
  }

  it('regains a quarter of its full garrison each turn with no enemy at the walls, until full', () => {
    const { sim, castle, full } = castled();
    while (sim.currentTick < TICKS_PER_TURN) sim.step();
    expect(castle.garrison).toBeCloseTo(full * 0.45, 3);
    while (sim.currentTick < TICKS_PER_TURN * 5) sim.step();
    expect(castle.garrison).toBeCloseTo(full, 3);
  });

  it('does not recover while an enemy still stands outside', () => {
    const { sim, castle, full } = castled();
    sim.declareWar(2, 1);
    sim.armies.raise(2, 0, 5); // too few to make the siege move fast, but a siege all the same
    while (sim.currentTick < TICKS_PER_TURN) sim.step();
    expect(castle.garrison).toBeLessThanOrEqual(full * 0.2);
  });
});

describe('taking a settlement', () => {
  it('takes longer than open country, and longer the bigger the settlement', () => {
    const open = { id: 0, owner: 2, siegeProgress: 0 };
    const village = { ...open, settlement: { tier: SettlementTier.Village, population: 500 } };
    const town = { ...open, settlement: { tier: SettlementTier.Town, population: 2000 } };
    const city = { ...open, settlement: { tier: SettlementTier.City, population: 6000 } };

    expect(occupationTicks(open)).toBe(OCCUPATION_TICKS);
    expect(occupationTicks(village)).toBeGreaterThan(occupationTicks(open));
    expect(occupationTicks(town)).toBeGreaterThan(occupationTicks(village));
    expect(occupationTicks(city)).toBeGreaterThan(occupationTicks(town));
  });

  it('holds out past the time open country would have fallen', () => {
    const sim = twoKingdoms(2);
    sim.declareWar(1, 2);
    sim.armies.raise(1, 1, 500);

    run(sim, OCCUPATION_TICKS + 5);
    expect(sim.state.ownerOf(1)).toBe(2); // a village still standing

    run(sim, occupationTicks(sim.state.county(1)!));
    expect(sim.state.ownerOf(1)).toBe(1);
  });
});

describe('a county under siege', () => {
  function besieged() {
    const sim = twoKingdoms();
    run(sim, 600);
    sim.state.kingdoms.get(1)!.gold = 100_000;
    sim.state.county(0)!.settlement!.population = TIERS.village.populationCap;
    sim.declareWar(2, 1);
    return sim;
  }

  it('can start nothing while an enemy host stands in it — no levy, no training, no building, no upgrade, no walls', () => {
    const sim = besieged();
    sim.settlers.raise(1, 0, 'worker');
    sim.armies.raise(2, 0, 50);

    expect(sim.raiseArmy(1, 0, 20)).toContain('enemy host');
    expect(sim.trainSettler(1, 0)).toContain('enemy host');
    expect(sim.trainWorker(1, 0)).toContain('enemy host');
    expect(sim.buildBuilding(1, 0, 'granary')).toContain('enemy host');
    expect(sim.upgradeSettlement(1, 0)).toContain('enemy host');
    expect(sim.buildCastle(1, 0)).toContain('enemy host');
  });

  it('holds work already under way until the enemy is gone', () => {
    const sim = besieged();
    expect(sim.raiseArmy(1, 0, 20)).toBeUndefined();
    expect(sim.buildBuilding(1, 0, 'granary')).toBeUndefined();
    const enemy = sim.armies.raise(2, 0, 50);

    // Longer than the levy needs, shorter than the village would take to fall.
    expect(musterTicks(20, 1)).toBeLessThan(60);
    run(sim, 60);
    expect(sim.state.ownerOf(0)).toBe(1);
    expect(sim.armies.of(1)).toHaveLength(0); // the levy never finished gathering
    expect(sim.state.county(0)!.buildings?.has('granary') ?? false).toBe(false);

    sim.disbandArmy(2, enemy.id); // the siege is lifted
    run(sim, 300);
    expect(sim.armies.of(1).length).toBeGreaterThan(0);
  });

  it('carries on as normal at peace, even with a foreign host standing there', () => {
    const sim = twoKingdoms();
    run(sim, 600);
    sim.state.kingdoms.get(1)!.gold = 100_000;
    sim.armies.raise(2, 0, 50);
    expect(sim.raiseArmy(1, 0, 20)).toBeUndefined();
  });
});

describe('taking an empire\'s last settlement', () => {
  /** Aldoria at 0; Baronia's only settlement at 6, with open land of its own at 2, 3 and 4. */
  function lastStand() {
    const sim = twoKingdoms(7);
    for (const county of [2, 3, 4]) sim.state.setOwner(county, 2);
    sim.declareWar(1, 2);
    sim.armies.raise(1, 6, 900);
    return sim;
  }

  it('hands the conqueror every county the fallen crown still held, and the crown falls', () => {
    const sim = lastStand();
    const updates = run(sim, occupationTicks(sim.state.county(6)!) + 5);

    expect(sim.state.ownerOf(6)).toBe(1);
    for (const county of [2, 3, 4]) expect(sim.state.ownerOf(county)).toBe(1);
    expect(sim.state.kingdoms.get(2)!.countyCount).toBe(0);
    expect(updates.some((u) => u.type === 'nation-eliminated' && u.playerId === 2)).toBe(true);
    expect(updates.some((u) => u.type === 'notice' && u.playerId === 1 && u.message.includes('remaining 3 counties'))).toBe(true);
  });

  it('leaves the rest alone while the crown still has a settlement standing elsewhere', () => {
    const sim = lastStand();
    sim.state.county(3)!.settlement = { tier: SettlementTier.Village, population: 300 };
    run(sim, occupationTicks(sim.state.county(6)!) + 5);

    expect(sim.state.ownerOf(6)).toBe(1);
    for (const county of [2, 3, 4]) expect(sim.state.ownerOf(county)).toBe(2);
  });
});
