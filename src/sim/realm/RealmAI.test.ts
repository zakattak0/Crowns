import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { SettlementTier } from './Realm';
import { RealmSimulation } from './RealmSimulation';
import { loadCompiledCounties } from './loadCompiledCounties';
import { MIN_MUSTER_TICKS } from './Musters';
import { WARBAND } from './RealmAI';

/** A chain of counties in a row: 0-1-2-3-4-5-6. */
function chainMap(count = 7): CountyMap {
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
  for (let i = 0; i < ticks; i++) sim.step();
}

/**
 * A player in the west and a rival crown holding the east, both with cities
 * and deep purses, so neither is limited by anything but its own judgement.
 */
function board(seed = 7) {
  const sim = new RealmSimulation(chainMap(7), 42);
  sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: 0 });
  sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 6, seed });

  for (const county of [4, 5]) sim.state.setOwner(county, 2);
  for (const county of [4, 5, 6]) {
    sim.state.county(county)!.settlement = { tier: SettlementTier.City, population: 7000 };
  }
  sim.state.county(0)!.settlement = { tier: SettlementTier.City, population: 7000 };

  sim.state.kingdoms.get(1)!.gold = 100_000;
  sim.state.kingdoms.get(2)!.gold = 100_000;
  return sim;
}

/**
 * Puts a host straight on the board. Deliberately not through the levy: these
 * tests are about what a ruler *does* with an army, and waiting out a muster
 * would hand the rival dozens of free turns to rearrange the board first.
 */
function host(sim: RealmSimulation, playerId: number, countyId: number, men: number) {
  return sim.armies.raise(playerId, countyId, men);
}

/**
 * Men a crown has committed to a county: those standing in it, and those on
 * their way. Both count as answering an invasion — a host that is already
 * there and stays there has answered it too.
 */
function defendersOf(sim: RealmSimulation, playerId: number, countyId: number): number {
  return sim.armies
    .of(playerId)
    .filter((army) => (army.route[army.route.length - 1] ?? army.countyId) === countyId)
    .reduce((sum, army) => sum + army.men, 0);
}

describe('a rival crown under invasion', () => {
  it('marches on a county of its own that an enemy host has entered', () => {
    const sim = board();
    sim.declareWar(1, 2);
    host(sim, 2, 6, 400);

    // A player host walks into Baronia's county 4, at the far end of its lands.
    host(sim, 1, 0, 300);
    const invader = sim.armies.of(1)[0];
    invader.countyId = 4;

    // Long enough for a think, short enough that the relief is still marching.
    run(sim, 40);
    expect(defendersOf(sim, 2, 4)).toBeGreaterThan(0);
  });

  it('answers an invasion while it is still on the road, not after it lands', () => {
    const sim = board();
    sim.declareWar(1, 2);
    host(sim, 2, 6, 400);

    // The invader is between counties, bound for Baronia's county 4.
    host(sim, 1, 0, 300);
    const invader = sim.armies.of(1)[0];
    invader.countyId = 3;
    invader.marchingTo = 4;
    invader.route = [4];

    run(sim, 40);
    expect(defendersOf(sim, 2, 4)).toBeGreaterThan(0);
  });

  it('throws the invasion back out and keeps the county', () => {
    const sim = board();
    sim.declareWar(1, 2);
    host(sim, 2, 6, 500);

    host(sim, 1, 0, 250);
    const invader = sim.armies.of(1)[0];
    invader.countyId = 4;

    run(sim, 260); // time to march the length of its lands and fight
    expect(sim.state.ownerOf(4)).toBe(2);
    expect(sim.armies.get(invader.id)).toBeUndefined();
  });

  it('sends enough men to beat the invasion rather than feeding in one band', () => {
    const sim = board();
    sim.declareWar(1, 2);
    // Three modest hosts, none of which could win alone, all equally far off.
    for (const county of [6, 6, 6]) host(sim, 2, county, 200);
    for (const army of sim.armies.of(2)) army.men = 200;

    host(sim, 1, 0, 500);
    const invader = sim.armies.of(1)[0];
    invader.countyId = 4;

    run(sim, 70);
    expect(defendersOf(sim, 2, 4)).toBeGreaterThan(invader.men);
  });
});

describe('a rival crown raising men', () => {
  it('always gathers a host where it can be seen coming, never conjures one', () => {
    const map = loadCompiledCounties('europe-m');
    const sim = new RealmSimulation(map, 99);
    const spread = [...map.counties].sort((one, two) => one.seatTile - two.seatTile);
    const homes = [0, 1, 2, 3, 4, 5].map((i) => spread[Math.floor((spread.length * (i + 0.5)) / 6)].id);
    sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: homes[0] });
    for (let i = 1; i < 6; i++) {
      sim.foundAIKingdom({ id: i + 1, name: `AI${i}`, color: i, homeCounty: homes[i], seed: i * 733 });
    }

    const seen = new Set<number>();
    const sizes: number[] = [];
    const warnings: number[] = [];
    for (let tick = 0; tick < 6000; tick++) {
      for (const update of sim.step()) {
        if (update.type !== 'muster-changed' || seen.has(update.musterId)) continue;
        seen.add(update.musterId);
        sizes.push(update.men);
        warnings.push(update.totalTicks);
      }
    }

    expect(sizes.length).toBeGreaterThan(20);
    // No trickle: a crown does not top its host up twenty men at a time, which
    // is invisible growth however honestly the men were paid for.
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(WARBAND);
    // And every levy stands on the muster field long enough to be noticed —
    // however productive the settlement raising it, never less than the
    // floor a muster is guaranteed to take.
    expect(Math.min(...warnings)).toBeGreaterThanOrEqual(MIN_MUSTER_TICKS);
  }, 20_000); // a 6000-tick, 6-kingdom run — generous headroom against a loaded machine, not a hang
});

describe('a rival crown deciding on war', () => {
  it('does not declare war on a crown plainly stronger than itself', () => {
    const sim = board();
    // No treasury to buy its way level: a rich crown turns gold into men
    // (see `sustainableMen`), and then it isn't plainly weaker any more.
    sim.state.kingdoms.get(2)!.gold = 0;
    host(sim, 2, 6, 300);
    host(sim, 1, 0, 4000);

    run(sim, 400);
    expect(sim.diplomacy.atWar(1, 2)).toBe(false);
  });
});

describe('a rival crown putting workers to use', () => {
  it('raises one of its own settlement\'s buildings directly, spending no worker at all', () => {
    const sim = board();
    // Up to the moment the first building finishes (a Granary, within 300
    // ticks), no worker was ever put to work on a settlement: it raises its
    // own buildings from the treasury, and a worker only ever improves open
    // land — which the crown may well send one to, once its hosts claim some.
    const built = () => [...sim.state.countiesOf(2)].some((id) => (sim.state.county(id)?.buildings?.size ?? 0) > 0);
    let workedOnSettlement = false;
    for (let t = 0; t < 300 && !built(); t++) {
      for (const update of sim.step()) {
        if (update.type === 'improvement-changed' && sim.state.county(update.countyId)?.settlement) workedOnSettlement = true;
      }
    }
    expect(built()).toBe(true);
    expect(workedOnSettlement).toBe(false);
  });

  it('sends a worker to improve land that has no settlement on it at all', () => {
    // A deliberately poor crown: a settler costs 120g, just out of reach, so
    // there is nothing competing with a Worker (90g) for the extra,
    // unsettled county it holds.
    const sim = new RealmSimulation(chainMap(), 20);
    sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 0, seed: 20 });
    const kingdom = sim.state.kingdoms.get(2)!;
    kingdom.gold = 100; // enough for a Worker, never enough for a Settler
    sim.state.setOwner(1, 2);

    // The crown's own income does eventually afford a settler, who may then
    // found a village there and clear the farm away — so watch for the
    // moment the improvement finishes rather than the end of the run.
    let improvedAt: number | undefined;
    for (let t = 0; t < 600 && improvedAt === undefined; t++) {
      sim.step();
      if (sim.state.county(1)?.improved) improvedAt = t;
    }
    expect(improvedAt).toBeDefined();
    expect(sim.state.county(1)?.improvementKind).toBe('lumber'); // plain ground, no wheat
    expect(sim.settlers.of(2).some((s) => s.role === 'worker')).toBe(true);
  });

  it('leaves a worker standing still once it is actually mid-improvement, rather than reassigning it', () => {
    const sim = board();
    sim.state.setOwner(2, 2); // a second unsettled county the AI could otherwise wander this worker toward
    sim.state.setOwner(3, 2);
    // Put a worker to work directly, rather than waiting on the AI's own
    // timing to get there — this isolates the one thing under test: once
    // `isWorkerBusy` says yes, the doctrine leaves that worker alone.
    const worker = sim.settlers.raise(2, 3, 'worker');
    expect(sim.buildImprovement(2, worker.id, 3)).toBeUndefined();
    expect(sim.isWorkerBusy(worker.id)).toBe(true);

    run(sim, 50); // at least one think-cycle, well short of the ~75 ticks the work itself takes
    expect(sim.settlers.get(worker.id)?.countyId).toBe(3);
    expect(sim.settlers.get(worker.id)?.marchingTo).toBeUndefined();
  });
});

describe('a rival crown racing for a wonder', () => {
  it('starts and finishes a wonder once its treasury can bear it', () => {
    const sim = board();
    // Peace, so nothing else competes for the treasury's attention.
    run(sim, 600);
    expect(sim.state.kingdoms.get(2)!.builtMonuments.size).toBeGreaterThan(0);
  }, 20_000);

  it('checks for one already under way before ever starting another', () => {
    const sim = board();
    const kingdom = sim.state.kingdoms.get(2)!;
    const seat = [...sim.state.countiesOf(2)][0];
    expect(sim.buildMonument(2, seat, 'great_ziggurat')).toBeUndefined();

    // Several think-cycles, plenty of chances to (wrongly) start a second.
    run(sim, 60);

    // Still the one wonder rising — the doctrine saw it under way and left
    // it alone, rather than sinking the treasury into a second ambition on
    // top of the first.
    expect(sim.hasMonumentInProgress(2)).toBe(true);
    expect(kingdom.builtMonuments.size).toBe(0);
  });
});

describe("a rival crown's levy composition", () => {
  it('mixes Archers into a fresh levy, which any settlement can muster', () => {
    const sim = board();
    run(sim, 300); // enough for levyAvailable to clear WARBAND, a think to muster, and the men to gather
    const composition = sim.armies.of(2).reduce(
      (sum, army) => ({
        infantry: sum.infantry + army.composition.infantry,
        archers: sum.archers + army.composition.archers,
      }),
      { infantry: 0, archers: 0 },
    );
    expect(composition.archers).toBeGreaterThan(0);
  });

  it('mixes in Cavalry and Catapults where its cities can muster them and Iron allows', () => {
    const sim = board();
    const kingdom = sim.state.kingdoms.get(2)!;
    kingdom.resources.iron = 10_000;

    // A deep treasury means a large first levy, so gathering it legitimately
    // takes longer than the plain-infantry case — see `musterTicks`.
    run(sim, 260);
    const composition = sim.armies.of(2).reduce(
      (sum, army) => ({
        cavalry: sum.cavalry + army.composition.cavalry,
        siege: sum.siege + army.composition.siege,
      }),
      { cavalry: 0, siege: 0 },
    );
    expect(composition.cavalry).toBeGreaterThan(0);
    expect(composition.siege).toBeGreaterThan(0);
  });
});

describe('a rival crown with scattered hosts', () => {
  it('gathers a warband into a bigger host instead of spending it alone', () => {
    const sim = board();
    const main = host(sim, 2, 6, 700);
    // A lone band, far from the main host and much too small to take anything.
    const band = host(sim, 2, 4, 30);

    // One think, and no time for anyone to arrive anywhere.
    run(sim, 32);

    // The band is bound for the main host — wherever that host is itself
    // headed — rather than off attacking something on its own.
    expect(band.route.length).toBeGreaterThan(0);
    expect(band.route[band.route.length - 1]).toBe(main.marchingTo ?? main.countyId);
  });
});

describe('a rival crown on a road an enemy host is standing on', () => {
  /** Where every one of a crown's hosts is bound — its last stop, or where it stands. */
  const destinations = (sim: RealmSimulation, playerId: number) =>
    sim.armies.of(playerId).map((army) => army.route[army.route.length - 1] ?? army.countyId);

  it('does not send a host down a road a stronger enemy host blocks', () => {
    const sim = board();
    sim.declareWar(1, 2);
    host(sim, 2, 6, 600);
    // A host the rival cannot hope to beat, on open ground squarely across
    // the only road west — and beyond it, a small raid on Baronia's own
    // county 4 that it would otherwise ride out to meet.
    sim.state.setOwner(5, -1);
    host(sim, 1, 5, 5000);
    host(sim, 1, 4, 100);

    run(sim, 36 * 3);

    // Anything of Baronia's bound for the raid would only be stopped at the
    // blocker on the way. Nothing goes west of its own seat.
    for (const destination of destinations(sim, 2)) expect(destination).toBe(6);
  });

  it('still marches on a blocking host it can beat', () => {
    const sim = board();
    sim.declareWar(1, 2);
    host(sim, 2, 5, 2000);
    host(sim, 1, 2, 150);

    run(sim, 36 * 8);

    // It takes the open county between them first, then goes for the host: the blocker is gone.
    expect(sim.armies.of(1).filter((army) => army.countyId === 2)).toEqual([]);
  });
});

describe('a rival crown pressing a siege', () => {
  it('keeps its host in the enemy county it is taking, rather than wandering off to rally', () => {
    const sim = board();
    sim.declareWar(1, 2);
    sim.state.setOwner(3, 1);
    // A host already camped in the player's county 3, and a bigger one back
    // home — exactly where a stray "rally" order would walk it off to.
    const besieger = host(sim, 2, 3, 900);
    host(sim, 2, 6, 3000);

    run(sim, 2); // the opening think, and a step

    expect(besieger.countyId).toBe(3);
    expect(besieger.marchingTo).toBeUndefined();
  });
});

describe('a rival crown raising walls', () => {
  it('trains a worker to build them, the same rule the player plays by, and spends it on the walls', () => {
    const sim = board();
    sim.declareWar(1, 2);
    host(sim, 1, 3, 300); // an enemy at the gates makes walls worth having

    let workerTrained = false;
    for (let t = 0; t < 36 * 8 && sim.state.castleCount(2) === 0; t++) {
      for (const update of sim.step()) {
        if (update.type === 'settler-training-changed' && update.ownerId === 2 && update.role === 'worker') workerTrained = true;
      }
    }
    expect(workerTrained).toBe(true);
    expect(sim.state.castleCount(2)).toBeGreaterThan(0);
  });
});

describe('a rival crown settling', () => {
  it('only ever founds villages with open land between them and every other settlement', () => {
    const map = loadCompiledCounties('europe-m');
    const sim = new RealmSimulation(map, 3);
    sim.foundAIKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: map.counties.find((c) => c.terrain === 'plains')!.id, seed: 3 });
    for (let t = 0; t < 36 * 80; t++) sim.step();

    const settled = map.counties.filter((c) => sim.state.county(c.id)?.settlement).map((c) => c.id);
    expect(settled.length).toBeGreaterThan(2);
    for (const id of settled) {
      for (const neighbour of map.info(id)!.neighbours) expect(sim.state.county(neighbour)?.settlement).toBeUndefined();
    }
  });
});
