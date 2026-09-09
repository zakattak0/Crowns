import { describe, expect, it } from 'vitest';
import { NEUTRAL } from '../Game';
import { Terrain, TileMap } from '../TileMap';
import { buildingCost } from './BuildingType';
import { applyShortages, Economy, POPULATION_PER_CITY } from './Economy';

/** All-land map, so ownership/coast are the only variables under test. */
function landMap(size = 40) {
  return new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
}

/** Land with an ocean column on the left edge, for coastal placement tests. */
function coastalMap(size = 40) {
  const map = landMap(size);
  for (let y = 0; y < size; y++) map.terrain[map.index(0, y)] = Terrain.Ocean;
  return map;
}

const ownedByOne = () => 1;

const EMPTY = { gold: 0, food: 0, supplies: 0 };

describe('Economy production and upkeep', () => {
  const map = landMap();

  it('farms grow food', () => {
    const economy = new Economy();
    economy.place(map, map.index(5, 5), 'farm', 1);

    const { resources } = economy.step(1, EMPTY, 0, 0);
    expect(resources.food).toBeGreaterThan(0);
  });

  it('factories make supplies', () => {
    const economy = new Economy();
    economy.place(map, map.index(5, 5), 'factory', 1);

    const { resources } = economy.step(1, EMPTY, 0, 0);
    expect(resources.supplies).toBeGreaterThan(0);
  });

  it('population eats food, and running out flags a shortage', () => {
    const economy = new Economy(); // no farms at all
    const { resources, foodShortage } = economy.step(1, { ...EMPTY, food: 0 }, 5000, 5000);

    expect(foodShortage).toBe(true);
    expect(resources.food).toBe(0); // clamped, never negative
  });

  it('a well-fed population reports no shortage', () => {
    const economy = new Economy();
    const { foodShortage } = economy.step(1, { ...EMPTY, food: 500 }, 100, 100);
    expect(foodShortage).toBe(false);
  });

  it('troops consume supplies, and running out flags a shortage', () => {
    const economy = new Economy();
    const { supplyShortage } = economy.step(1, { ...EMPTY, food: 9999, supplies: 0 }, 0, 5000);
    expect(supplyShortage).toBe(true);
  });

  it('workers, not territory, generate gold', () => {
    const economy = new Economy();
    const withWorkers = economy.step(1, EMPTY, 1000, 0);
    const withoutWorkers = economy.step(1, EMPTY, 0, 0);

    expect(withWorkers.resources.gold).toBeGreaterThan(0);
    expect(withoutWorkers.resources.gold).toBe(0);
  });

  it('cities collect taxes and raise the population ceiling', () => {
    const economy = new Economy();
    economy.place(map, map.index(5, 5), 'city', 1);

    const { resources } = economy.step(1, EMPTY, 0, 0);
    expect(resources.gold).toBeGreaterThan(0);
    expect(POPULATION_PER_CITY).toBeGreaterThan(0);
  });

  it('a port turns genuine surplus into gold without starving anyone', () => {
    const economy = new Economy();
    economy.place(map, map.index(25, 5), 'port', 1);

    // plenty banked, small population -> the surplus gets exported
    const { resources, foodShortage } = economy.step(1, { gold: 0, food: 200, supplies: 200 }, 50, 50);
    expect(resources.gold).toBeGreaterThan(0);
    expect(foodShortage).toBe(false);
  });

  it('only counts buildings owned by the requested player', () => {
    const oneFarm = new Economy();
    oneFarm.place(map, map.index(5, 5), 'farm', 1);
    oneFarm.place(map, map.index(15, 5), 'farm', 2); // other player's

    const twoFarms = new Economy();
    twoFarms.place(map, map.index(5, 5), 'farm', 1);
    twoFarms.place(map, map.index(15, 5), 'farm', 1);

    expect(twoFarms.step(1, EMPTY, 0, 0).resources.food).toBeGreaterThan(oneFarm.step(1, EMPTY, 0, 0).resources.food);
  });
});

describe('applyShortages', () => {
  it('starves both workers and troops when food runs out', () => {
    const player = { workers: 1000, troops: 1000 };
    applyShortages(player, { foodShortage: true, supplyShortage: false });

    expect(player.workers).toBeLessThan(1000);
    expect(player.troops).toBeLessThan(1000);
  });

  it('deserts only troops when supplies run out', () => {
    const player = { workers: 1000, troops: 1000 };
    applyShortages(player, { foodShortage: false, supplyShortage: true });

    expect(player.workers).toBe(1000); // civilians don't need military supplies
    expect(player.troops).toBeLessThan(1000);
  });

  it('leaves a well-provisioned nation untouched', () => {
    const player = { workers: 1000, troops: 1000 };
    applyShortages(player, { foodShortage: false, supplyShortage: false });

    expect(player.workers).toBe(1000);
    expect(player.troops).toBe(1000);
  });
});

describe('building cost escalation', () => {
  it('charges more for each additional building of the same type', () => {
    expect(buildingCost('farm', 1)).toBeGreaterThan(buildingCost('farm', 0));
    expect(buildingCost('farm', 4)).toBeGreaterThan(buildingCost('farm', 1));
  });

  it('reports every type, so the build menu can price escalation the sim charges', () => {
    const map = landMap();
    const economy = new Economy();
    economy.place(map, map.index(5, 5), 'farm', 1);
    economy.place(map, map.index(15, 5), 'farm', 1);
    economy.place(map, map.index(25, 5), 'factory', 1);
    economy.place(map, map.index(35, 5), 'farm', 2); // another player's

    const counts = economy.countsByType(1);
    expect(counts).toEqual({ farm: 2, factory: 1, city: 0, port: 0, silo: 0 });

    // The regression: a build menu pricing off a missing count would show 45g
    // while BuildExecution charged for the third farm.
    expect(buildingCost('farm', counts.farm)).toBeGreaterThan(buildingCost('farm', 0));
  });
});

describe('building placement', () => {
  it('allows a valid placement on owned land', () => {
    const map = landMap();
    const economy = new Economy();
    expect(economy.canPlace(map, map.index(20, 20), 'farm', 1, ownedByOne)).toBeUndefined();
  });

  it('refuses placement when any footprint tile is not owned', () => {
    const map = landMap();
    const economy = new Economy();
    const origin = map.index(20, 20);
    // only the exact center is owned; the rest of the 3x3 footprint is not
    const ownerOf = (tile: number) => (tile === origin ? 1 : NEUTRAL);

    expect(economy.canPlace(map, origin, 'farm', 1, ownerOf)).toBe('not-owned');
  });

  it('refuses a building whose footprint would overlap another, plus the edge gap', () => {
    const map = landMap();
    const economy = new Economy();
    economy.place(map, map.index(20, 20), 'farm', 1); // radius 2 => 5x5

    // directly adjacent -- footprints would overlap
    expect(economy.canPlace(map, map.index(21, 20), 'farm', 1, ownedByOne)).toBe('occupied');
    // far enough that both footprints plus the gap fit
    expect(economy.canPlace(map, map.index(28, 20), 'farm', 1, ownedByOne)).toBeUndefined();
  });

  it('accounts for the larger footprint of bigger buildings', () => {
    const map = landMap();
    const economy = new Economy();
    economy.place(map, map.index(20, 20), 'factory', 1); // radius 3 => 7x7

    // a factory reserves more ground than a farm, so spacing that would suit
    // two farms is still too tight
    expect(economy.canPlace(map, map.index(27, 20), 'factory', 1, ownedByOne)).toBe('occupied');
    expect(economy.canPlace(map, map.index(32, 20), 'factory', 1, ownedByOne)).toBeUndefined();
  });

  it('refuses a Port built inland but allows one on the coast', () => {
    const map = coastalMap();
    const economy = new Economy();

    expect(economy.canPlace(map, map.index(20, 20), 'port', 1, ownedByOne)).toBe('needs-coast');
    expect(economy.canPlace(map, map.index(4, 20), 'port', 1, ownedByOne)).toBeUndefined();
  });

  it('lets non-coastal buildings sit inland freely', () => {
    const map = coastalMap();
    const economy = new Economy();
    expect(economy.canPlace(map, map.index(20, 20), 'farm', 1, ownedByOne)).toBeUndefined();
  });

  it('frees the whole footprint when a building is destroyed', () => {
    const map = landMap();
    const economy = new Economy();
    const origin = map.index(20, 20);
    economy.place(map, origin, 'factory', 1);
    expect(economy.isOccupied(map.index(22, 20))).toBe(true);

    // destroying it via any covered tile removes the whole building
    expect(economy.removeCovering(map, map.index(22, 20))).toBe(origin);
    expect(economy.isOccupied(map.index(22, 20))).toBe(false);
    expect(economy.isOccupied(origin)).toBe(false);
    expect(economy.buildingAt(origin)).toBeUndefined();
    expect(economy.canPlace(map, origin, 'factory', 1, ownedByOne)).toBeUndefined();
  });
});
