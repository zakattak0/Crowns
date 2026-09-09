import { POPULATION_PER_CITY } from './economy/Economy';
import { POPULATION_PER_RAIL_LINK } from './economy/Railroads';
import { population, type PlayerState } from './Game';

const BASE_MAX_POPULATION = 120;

/**
 * Territory feeds population with diminishing returns. Straight-line scaling
 * meant the buildings a nation needed grew exactly as fast as its land, so
 * every empire spent the same ~50% of itself on industry and *all* of them
 * ran out of room. Sublinear growth keeps space a real squeeze on a small
 * nation while a large one has slack to spare -- and a city or a rail hub is
 * how you buy headroom back.
 */
const POPULATION_PER_TILE = 90;
const TERRITORY_POPULATION_EXPONENT = 0.8;

/**
 * OpenFront's growth curve: fast when small, tapering to nothing at the cap.
 * Scaled down because we tick faster than the reference game does.
 */
const GROWTH_TICK_SCALE = 0.35;

/** Workers reproduce faster than troops, so an economy focus compounds. */
const WORKER_GROWTH_ADVANTAGE = 1.3;

/** How quickly the existing population migrates toward the slider's target split. */
const RATIO_CONVERSION_RATE = 0.03;

export const TROOP_BONUS_PER_FACTORY = 0.2;

export function maxPopulation(tileCount: number, cityCount = 0, railLinks = 0): number {
  return (
    BASE_MAX_POPULATION +
    Math.pow(Math.max(0, tileCount), TERRITORY_POPULATION_EXPONENT) * POPULATION_PER_TILE +
    cityCount * POPULATION_PER_CITY +
    railLinks * POPULATION_PER_RAIL_LINK
  );
}

/**
 * Grows population along OpenFront's curve, splits the new growth between
 * troops and workers per the player's ratio slider, and migrates existing
 * population toward that split so moving the slider actually converts
 * soldiers into civilians and back.
 */
export function growPlayer(player: PlayerState, factoryCount = 0, cityCount = 0, railLinks = 0): void {
  const max = maxPopulation(player.tileCount, cityCount, railLinks);
  const pop = population(player);

  if (pop < max) {
    const raw = (10 + Math.pow(Math.max(pop, 1), 0.73) / 4) * (1 - pop / max);
    const growth = Math.max(0, raw) * GROWTH_TICK_SCALE;

    // Weight the split so workers out-reproduce troops at the same ratio.
    const troopShare = player.targetTroopRatio;
    const workerShare = (1 - troopShare) * WORKER_GROWTH_ADVANTAGE;
    const totalWeight = troopShare + workerShare;

    if (totalWeight > 0) {
      player.troops += growth * (troopShare / totalWeight);
      player.workers += growth * (workerShare / totalWeight);
    } else {
      player.workers += growth;
    }
  }

  // Factories accelerate mobilization -- the economy's payoff into the military.
  player.troops += factoryCount * TROOP_BONUS_PER_FACTORY;

  migrateTowardTargetRatio(player);
  clampToMax(player, max);
}

function migrateTowardTargetRatio(player: PlayerState): void {
  const pop = population(player);
  if (pop <= 0) return;

  const desiredTroops = pop * player.targetTroopRatio;
  const delta = (desiredTroops - player.troops) * RATIO_CONVERSION_RATE;

  // Never migrate more than the source side actually has.
  const applied = delta >= 0 ? Math.min(delta, player.workers) : Math.max(delta, -player.troops);
  player.troops += applied;
  player.workers -= applied;
}

function clampToMax(player: PlayerState, max: number): void {
  const pop = population(player);
  if (pop <= max) return;
  const scale = max / pop;
  player.troops *= scale;
  player.workers *= scale;
}
