import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { SettlementTier, TIERS, UNCLAIMED, villageFoundCost } from './Realm';
import { MARCH_TICKS } from './Armies';
import { musterTicks } from './Musters';
import { MIN_LEVY, RealmSimulation } from './RealmSimulation';
import { levyAvailable } from './RealmEconomy';
import { OCCUPATION_TICKS, SIEGE_TICKS } from './Warfare';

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
  run(sim, musterTicks(men) + 2);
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
    expect(sim.state.county(0)!.settlement!.tier).toBe(SettlementTier.Town);

    run(sim, 2000);
    expect(sim.state.county(0)!.settlement!.population).toBeGreaterThan(TIERS.village.populationCap);
  });

  it('refuses to upgrade a county you do not hold', () => {
    const sim = twoKingdoms();
    sim.state.kingdoms.get(1)!.gold = 5000;
    expect(sim.upgradeSettlement(1, 4)).toContain('not yours');
  });

  it('a castle costs gold to build and gold every tick to hold', () => {
    const sim = twoKingdoms();
    sim.state.kingdoms.get(1)!.gold = 5000;

    expect(sim.buildCastle(1, 0)).toBeUndefined();
    expect(sim.state.county(0)!.castle!.garrison).toBeGreaterThan(0);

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
    expect(muster(sim, 1, 0, 100)).toBeUndefined();

    expect(sim.armies.of(1)).toHaveLength(1);
    expect(sim.state.populationOf(1)).toBeLessThan(populationBefore);
    expect(sim.state.kingdoms.get(1)!.gold).toBeLessThan(5000);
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

  it('combines two of a crown\'s hosts when one marches in on the other', () => {
    const sim = twoHosts();
    muster(sim, 1, 0, 150);
    const resident = sim.armies.of(1)[0];

    // A second host raised elsewhere, marched onto the first.
    sim.state.setOwner(2, 1);
    muster(sim, 1, 2, 120);
    const marcher = sim.armies.of(1).find((a) => a.id !== resident.id)!;
    const total = resident.men + marcher.men;

    sim.moveArmy(1, marcher.id, 0);
    run(sim, MARCH_TICKS * 2 + 4);

    const remaining = sim.armies.of(1);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].men).toBeCloseTo(total, 3);
  });

  it('leaves a host alone when another only passes through on its way elsewhere', () => {
    const sim = twoHosts();
    sim.state.setOwner(1, 1);
    sim.state.setOwner(2, 1);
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
    run(sim, OCCUPATION_TICKS + 5);
    expect(sim.state.ownerOf(2)).toBe(1); // taken
  });

  it('a castle holds out far longer than an open county', () => {
    const sim = readyForWar();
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
    run(sim, 60);
    expect(sim.armies.get(first.id)!.countyId).toBe(1);
    expect(sim.armies.get(second.id)!.countyId).toBe(1);

    const before = sim.armies.all().reduce((sum, a) => sum + a.men, 0);
    const updates = run(sim, 5);

    expect(updates.some((u) => u.type === 'battle-fought')).toBe(true);
    expect(sim.armies.all().reduce((sum, a) => sum + a.men, 0)).toBeLessThan(before);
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

    run(sim, OCCUPATION_TICKS + 5);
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
    const sim = twoKingdoms(6);
    run(sim, 500);
    sim.state.kingdoms.get(1)!.gold = 1_000_000;
    for (let county = 1; county <= 4; county++) sim.state.setOwner(county, 1);
    return sim;
  }

  it('charges more for each new village than the last', () => {
    const sim = rich();
    const paid: number[] = [];

    for (let county = 1; county <= 4; county++) {
      const before = sim.state.kingdoms.get(1)!.gold;
      expect(sim.foundVillage(1, county)).toBeUndefined();
      paid.push(before - sim.state.kingdoms.get(1)!.gold);
    }

    for (let i = 1; i < paid.length; i++) expect(paid[i]).toBeGreaterThan(paid[i - 1]);
    // And steeply enough to be felt, not just noticed.
    expect(paid[paid.length - 1]).toBeGreaterThan(paid[0] * 2);
  });

  it('counts conquered settlements too, so a sprawling realm pays sprawling prices', () => {
    const sim = rich();
    const alone = villageFoundCost(sim.state.settlementCount(1));

    // Two of Baronia's settled counties change hands.
    for (const county of [4, 5]) {
      sim.state.county(county)!.settlement = { tier: SettlementTier.Village, population: 200 };
      sim.state.setOwner(county, 1);
    }

    expect(villageFoundCost(sim.state.settlementCount(1))).toBeGreaterThan(alone);
  });

  it('refuses a village the crown cannot pay for', () => {
    const sim = rich();
    sim.state.kingdoms.get(1)!.gold = 10;
    expect(sim.foundVillage(1, 1)).toContain('Not enough gold');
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

    run(sim, musterTicks(200) + 2);
    expect(sim.armies.of(1)).toHaveLength(1);
    expect(sim.musteringMen(1)).toBe(0);
  });

  it('takes longer to gather a great host than a warband', () => {
    expect(musterTicks(600)).toBeGreaterThan(musterTicks(60));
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
    run(sim, musterTicks(120) + 2);
    expect(sim.armies.of(1)[0].men).toBeCloseTo(menCalled, 3);
  });

  it('a kingdom with no settlements can raise nobody', () => {
    const sim = twoKingdoms();
    run(sim, 2000);
    sim.state.kingdoms.get(1)!.gold = 9000;
    delete sim.state.county(0)!.settlement;

    expect(sim.raiseArmy(1, 0, 200)).toContain('Not enough men');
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
