import { describe, expect, it } from 'vitest';
import { BuildingId } from './Buildings';
import { CountyMap, CountyResource, type CountyInfo } from './CountyMap';
import { RealmSimulation } from './RealmSimulation';
import { musterTicks } from './Musters';
import { collectIncome, lumberYardsBeside, productionRate } from './RealmEconomy';
import {
  SettlementTier,
  FARM_INCOME_BONUS,
  improvementKindFor,
  LUMBER_PRODUCTION_BONUS,
  MINE_IRON_BONUS,
  TIERS,
  UNCLAIMED,
  WORKER_GOLD_COST,
  WORKER_POPULATION_COST,
} from './Realm';
import { settlerTrainTicks, workerTrainTicks } from './Settlers';

function chainMap(count = 3, resources: Partial<Record<number, CountyResource>> = {}): CountyMap {
  const counties: CountyInfo[] = [];
  for (let id = 0; id < count; id++) {
    const neighbours: number[] = [];
    if (id > 0) neighbours.push(id - 1);
    if (id < count - 1) neighbours.push(id + 1);
    counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false, resource: resources[id] });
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

describe('Production and training time', () => {
  it('musters faster in a more developed settlement, for the exact same levy', () => {
    const sim = new RealmSimulation(chainMap(), 1);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 100_000;
    run(sim, 3000); // let the village fill out enough to afford the upgrade

    const villageRate = productionRate(sim.state.county(0)!);
    sim.upgradeSettlement(1, 0);
    run(sim, TIERS.town.upgradeTicks);
    const cityRate = productionRate(sim.state.county(0)!);
    expect(cityRate).toBeGreaterThan(villageRate);

    expect(musterTicks(200, cityRate)).toBeLessThan(musterTicks(200, villageRate));
  });

  it('trains a worker faster in a more productive settlement too', () => {
    expect(workerTrainTicks(2.4)).toBeLessThan(workerTrainTicks(1));
  });

  it('never lets Production speed up how long a settler takes — only expansion itself does', () => {
    // A single settlement with no settlers out yet trains at the plain base rate.
    const base = settlerTrainTicks(1, 0);
    expect(settlerTrainTicks(1, 0)).toBe(base);

    // Every settlement already held, and every settler already out, drags it out further.
    expect(settlerTrainTicks(3, 0)).toBeGreaterThan(base);
    expect(settlerTrainTicks(1, 2)).toBeGreaterThan(base);
  });
});

describe('workers', () => {
  function board() {
    const sim = new RealmSimulation(chainMap(3, { 1: CountyResource.Wheat }), 3);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 100_000;
    return sim;
  }

  it('takes gold and colonists up front, and appears only once training finishes', () => {
    const sim = board();
    const kingdom = sim.state.kingdoms.get(1)!;
    const goldBefore = kingdom.gold;
    const popBefore = sim.state.county(0)!.settlement!.population;

    expect(sim.trainWorker(1, 0)).toBeUndefined();
    expect(kingdom.gold).toBeCloseTo(goldBefore - WORKER_GOLD_COST, 3);
    expect(sim.state.county(0)!.settlement!.population).toBeCloseTo(popBefore - WORKER_POPULATION_COST, 3);
    expect(sim.settlers.of(1)).toHaveLength(0);

    run(sim, 80);
    const workers = sim.settlers.of(1);
    expect(workers).toHaveLength(1);
    expect(workers[0].role).toBe('worker');
  });

  it('never lets a worker improve a settlement — only open land', () => {
    const sim = board();
    sim.trainWorker(1, 0);
    run(sim, 80);
    const worker = sim.settlers.of(1)[0];

    // County 0 has a settlement standing on it — the worker's own home.
    expect(sim.buildImprovement(1, worker.id, 0)).toContain('open land');
  });

  it('raises a Farm on fertile ground, and a Lumber Yard on plain land — never spending the worker', () => {
    const sim = board();
    sim.state.setOwner(1, 1); // fertile, owned, unsettled
    sim.state.setOwner(2, 1); // plain, owned, unsettled
    sim.trainWorker(1, 0);
    run(sim, 80);
    const worker = sim.settlers.of(1)[0];
    sim.moveSettler(1, worker.id, 1);
    run(sim, 40);

    expect(sim.state.county(1)!.settlement).toBeUndefined();
    const before = productionRate(sim.state.county(1)!);
    expect(sim.buildImprovement(1, worker.id, 1)).toBeUndefined();
    run(sim, 400);

    expect(sim.state.county(1)!.improved).toBe(true);
    expect(sim.state.county(1)!.improvementKind).toBe('farm');
    // Raising this never touches Production, which only a settlement has use for.
    expect(productionRate(sim.state.county(1)!)).toBe(before);
    // The worker itself is still standing, free to be sent elsewhere.
    expect(sim.settlers.get(worker.id)).toBeDefined();

    sim.moveSettler(1, worker.id, 2);
    run(sim, 40);
    expect(sim.buildImprovement(1, worker.id, 2)).toBeUndefined();
    run(sim, 400);
    expect(sim.state.county(2)!.improvementKind).toBe('lumber');
  });

  it('picks the improvement from the ground itself: a Farm on wheat, a Mine in the highlands, a Lumber Yard elsewhere', () => {
    expect(improvementKindFor('plains', 'wheat')).toBe('farm');
    expect(improvementKindFor('highland', undefined)).toBe('mine');
    expect(improvementKindFor('plains', undefined)).toBe('lumber');
  });

  it("speeds up a settlement's Production with each of its crown's Lumber Yards beside it", () => {
    const sim = board();
    const seat = sim.state.county(0)!;
    const alone = productionRate(seat, lumberYardsBeside(sim.state, 0));

    const land = sim.state.county(1)!;
    sim.state.setOwner(1, 1);
    land.improved = true;
    land.improvementKind = 'lumber';
    const beside = productionRate(seat, lumberYardsBeside(sim.state, 0));
    expect(beside).toBeCloseTo(alone * (1 + LUMBER_PRODUCTION_BONUS), 5);

    // Someone else's Lumber Yard next door does nothing for you.
    sim.state.setOwner(1, 2);
    expect(productionRate(seat, lumberYardsBeside(sim.state, 0))).toBeCloseTo(alone, 5);
  });

  it('refuses to improve a county twice, and refuses a worker that is not actually standing there', () => {
    const sim = board();
    sim.state.setOwner(1, 1);
    sim.state.setOwner(2, 1);
    sim.trainWorker(1, 0);
    run(sim, 80);
    const worker = sim.settlers.of(1)[0];
    sim.moveSettler(1, worker.id, 1);
    run(sim, 40);

    sim.buildImprovement(1, worker.id, 1);
    run(sim, 400);
    expect(sim.state.county(1)!.improved).toBe(true);
    expect(sim.buildImprovement(1, worker.id, 1)).toContain('already improved');

    sim.trainWorker(1, 0);
    run(sim, 80);
    const second = sim.settlers.of(1).find((s) => s.id !== worker.id)!;
    expect(sim.buildImprovement(1, second.id, 2)).toContain('standing here');
  });

  it('does not let a worker found a village — only a settler can', () => {
    const sim = board();
    sim.trainWorker(1, 0);
    run(sim, 80);
    const worker = sim.settlers.of(1)[0];
    sim.moveSettler(1, worker.id, 1);
    run(sim, 40);

    expect(sim.foundVillage(1, 1)).toContain('settler');
  });

  it('claims genuinely unclaimed land for the crown, the same way founding a village does', () => {
    const sim = board();
    sim.trainWorker(1, 0);
    run(sim, 80);
    const worker = sim.settlers.of(1)[0];
    sim.moveSettler(1, worker.id, 1); // never owned by anyone — no setOwner call

    expect(sim.state.ownerOf(1)).toBe(UNCLAIMED);
    run(sim, 40);

    expect(sim.buildImprovement(1, worker.id, 1)).toBeUndefined();
    expect(sim.state.ownerOf(1)).toBe(1);
    run(sim, 400);
    expect(sim.state.county(1)!.improved).toBe(true);
  });

  it('a Farm raises a tract\'s own rural income; a Mine raises its iron — never both from the one project', () => {
    const plain = new RealmSimulation(chainMap(), 11);
    plain.foundKingdom({ id: 1, name: 'A', color: 1, homeCounty: 0 });
    plain.state.setOwner(1, 1);

    const farmed = new RealmSimulation(chainMap(), 11);
    farmed.foundKingdom({ id: 1, name: 'A', color: 1, homeCounty: 0 });
    farmed.state.setOwner(1, 1);
    farmed.state.county(1)!.improved = true;
    farmed.state.county(1)!.improvementKind = 'farm';

    const mined = new RealmSimulation(chainMap(), 11);
    mined.foundKingdom({ id: 1, name: 'A', color: 1, homeCounty: 0 });
    mined.state.setOwner(1, 1);
    mined.state.county(1)!.improved = true;
    mined.state.county(1)!.improvementKind = 'mine';

    const base = collectIncome(plain.state, 1);
    const afterFarm = collectIncome(farmed.state, 1);
    const afterMine = collectIncome(mined.state, 1);

    expect(afterFarm.net).toBeGreaterThan(base.net);
    expect(afterFarm.iron).toBe(base.iron);
    expect(afterMine.iron).toBeGreaterThan(base.iron);
    expect(afterMine.net).toBe(base.net);

    expect(FARM_INCOME_BONUS).toBeGreaterThan(0);
    expect(MINE_IRON_BONUS).toBeGreaterThan(0);
  });
});

describe('a settlement raising its own buildings', () => {
  function board() {
    const sim = new RealmSimulation(chainMap(), 4);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    run(sim, 2500);
    sim.state.kingdoms.get(1)!.gold = 100_000;
    return sim;
  }

  it('costs gold alone, finishes into the county\'s own building set, and spends no worker', () => {
    const sim = board();
    const kingdom = sim.state.kingdoms.get(1)!;
    const goldBefore = kingdom.gold;
    const before = productionRate(sim.state.county(0)!);

    expect(sim.buildBuilding(1, 0, BuildingId.Granary)).toBeUndefined();
    expect(kingdom.gold).toBeLessThan(goldBefore);
    expect(sim.settlers.of(1)).toHaveLength(0); // nobody was trained or sent

    run(sim, 400);
    expect(sim.state.county(0)!.buildings?.has(BuildingId.Granary)).toBe(true);

    // A Granary doesn't raise Production — only a Workshop does.
    expect(productionRate(sim.state.county(0)!)).toBe(before);
  });

  it('a Workshop is what raises Production, the way the old self-improvement used to', () => {
    const sim = board();
    sim.state.county(0)!.settlement!.tier = SettlementTier.Town;
    const before = productionRate(sim.state.county(0)!);

    expect(sim.buildBuilding(1, 0, BuildingId.Workshop)).toBeUndefined();
    run(sim, 400);
    expect(productionRate(sim.state.county(0)!)).toBeGreaterThan(before);
  });

  it('refuses a county with no settlement, a settlement too small, and doubling up on the same building', () => {
    const sim = board();
    sim.state.setOwner(1, 1); // owned, unsettled
    expect(sim.buildBuilding(1, 1, BuildingId.Granary)).toContain('settlement');

    expect(sim.buildBuilding(1, 0, BuildingId.Workshop)).toContain('Town');
    expect(sim.buildBuilding(1, 0, BuildingId.Walls)).toContain('City');

    expect(sim.buildBuilding(1, 0, BuildingId.Granary)).toBeUndefined();
    expect(sim.buildBuilding(1, 0, BuildingId.Granary)).toContain('already being raised');
  });

  it('lets a settlement raise more than one building over time', () => {
    const sim = board();
    expect(sim.buildBuilding(1, 0, BuildingId.Granary)).toBeUndefined();
    run(sim, 400);
    sim.state.county(0)!.settlement!.tier = SettlementTier.Town;
    expect(sim.buildBuilding(1, 0, BuildingId.Marketplace)).toBeUndefined();
    run(sim, 400);

    const buildings = sim.state.county(0)!.buildings;
    expect(buildings?.has(BuildingId.Granary)).toBe(true);
    expect(buildings?.has(BuildingId.Marketplace)).toBe(true);
  });
});
