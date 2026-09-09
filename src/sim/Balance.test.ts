import { describe, expect, it } from 'vitest';
import { BUILDING_DEFINITIONS, BUILDING_EDGE_GAP, buildingCost } from './economy/BuildingType';
import {
  FACTORY_SUPPLIES_PER_TICK,
  FARM_FOOD_PER_TICK,
  FOOD_PER_POPULATION,
  goldFromWorkers,
  SUPPLIES_PER_TROOP,
} from './economy/Economy';
import { maxPopulation } from './Population';

const TICKS_PER_SECOND = 12;
const TROOP_SHARE = 0.85;

/** Ground one building denies to the next: its footprint plus the required gap. */
function reservedTiles(type: 'farm' | 'factory'): number {
  const span = (BUILDING_DEFINITIONS[type].footprintRadius + BUILDING_EDGE_GAP) * 2 + 1;
  return span * span;
}

/** What a nation of this size has to build, earn, and find room for. */
function demandAt(tiles: number) {
  const cities = Math.min(4, Math.floor(tiles / 300));
  const rail = Math.min(6, Math.floor(tiles / 250));
  const pop = maxPopulation(tiles, cities, rail);

  const farms = Math.ceil((pop * FOOD_PER_POPULATION) / FARM_FOOD_PER_TICK);
  const factories = Math.ceil((pop * TROOP_SHARE * SUPPLIES_PER_TROOP) / FACTORY_SUPPLIES_PER_TICK);

  let cost = 0;
  for (let i = 0; i < farms; i++) cost += buildingCost('farm', i);
  for (let i = 0; i < factories; i++) cost += buildingCost('factory', i);

  const goldPerSecond = goldFromWorkers(pop * (1 - TROOP_SHARE)) * TICKS_PER_SECOND;
  const landUsed = (farms * reservedTiles('farm') + factories * reservedTiles('factory')) / tiles;

  return { pop, farms, factories, cost, goldPerSecond, landUsed, secondsToBuildOut: cost / goldPerSecond };
}

describe('economic balance', () => {
  it('squeezes small nations for space but leaves large ones room to spare', () => {
    // The whole point of sublinear population: if buildings scaled straight
    // with territory, every nation would spend the same share of itself on
    // industry and all of them would run out of room at once.
    const small = demandAt(150);
    const medium = demandAt(800);
    const large = demandAt(3000);

    expect(small.landUsed).toBeGreaterThan(0.7); // genuinely cramped
    expect(medium.landUsed).toBeLessThan(small.landUsed);
    expect(large.landUsed).toBeLessThan(medium.landUsed);
    expect(large.landUsed).toBeLessThan(0.5); // room to spare
  });

  it('keeps the number of buildings a nation needs manageable at every size', () => {
    // A large empire needing dozens of farms is what made building feel like
    // paperwork rather than a decision.
    expect(demandAt(800).farms + demandAt(800).factories).toBeLessThanOrEqual(10);
    expect(demandAt(3000).farms + demandAt(3000).factories).toBeLessThanOrEqual(20);
  });

  it('makes gold, not space, the thing a growing empire runs short of', () => {
    // Building out should cost real time at every size — never so cheap that
    // gold stops being a decision.
    for (const tiles of [400, 800, 1600, 3000]) {
      const { secondsToBuildOut } = demandAt(tiles);
      expect(secondsToBuildOut).toBeGreaterThan(30);
      expect(secondsToBuildOut).toBeLessThan(400);
    }
  });

  it('gives a young nation enough income to afford its first farm promptly', () => {
    // Early game is already tight on food; it must not also be gold-starved.
    const { goldPerSecond } = demandAt(60);
    expect(buildingCost('farm', 0) / goldPerSecond).toBeLessThan(45);
  });

  it('has income grow slower than population, so a big empire cannot out-earn every cost', () => {
    const smallIncome = demandAt(150).goldPerSecond;
    const largeIncome = demandAt(3000).goldPerSecond;
    const popRatio = demandAt(3000).pop / demandAt(150).pop;

    expect(largeIncome).toBeGreaterThan(smallIncome);
    expect(largeIncome / smallIncome).toBeLessThan(popRatio);
  });
});
