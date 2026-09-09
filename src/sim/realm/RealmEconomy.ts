import type { PlayerId } from '../Game';
import type { RealmState } from './RealmState';
import { TIERS } from './Realm';

/** How fast population climbs toward its cap. Logistic, so growth stalls when full. */
const GROWTH_RATE = 0.0055;

/** A county with no settlement still yields a little from its farms and tolls. */
const RURAL_INCOME_PER_COUNTY = 0.012;

/**
 * Gold per man per tick to keep an army in the field. Standing armies are the
 * main thing a crown spends on: without this a kingdom at peace simply hoards
 * until money stops being a decision at all.
 */
export const ARMY_UPKEEP_PER_MAN = 0.0009;

export interface RealmIncome {
  /** Gold added this tick, after castle upkeep. */
  net: number;
  taxes: number;
  upkeep: number;
  population: number;
}

/**
 * One tick of peacetime: settlements grow, taxes come in, castles eat some of
 * it. Castles costing real upkeep is what stops a kingdom simply walling
 * every county it owns.
 */
export function collectIncome(state: RealmState, playerId: PlayerId, menInField = 0): RealmIncome {
  let taxes = 0;
  let upkeep = 0;
  let population = 0;

  for (const countyId of state.countiesOf(playerId)) {
    const county = state.county(countyId);
    if (!county) continue;

    taxes += RURAL_INCOME_PER_COUNTY;

    if (county.settlement) {
      const profile = TIERS[county.settlement.tier];
      // Logistic growth: quickest when there's room, stalling as it fills.
      const room = 1 - county.settlement.population / profile.populationCap;
      county.settlement.population += Math.max(0, county.settlement.population * GROWTH_RATE * room) + 0.05;
      county.settlement.population = Math.min(profile.populationCap, county.settlement.population);

      population += county.settlement.population;
      taxes += county.settlement.population * profile.taxPerHead;
    }

    if (county.castle) upkeep += county.castle.upkeep;
  }

  upkeep += menInField * ARMY_UPKEEP_PER_MAN;

  const kingdom = state.kingdoms.get(playerId);
  const net = taxes - upkeep;
  if (kingdom) kingdom.gold = Math.max(0, kingdom.gold + net);

  return { net, taxes, upkeep, population };
}

/** Men a kingdom could call up right now, across all its settlements. */
export function levyAvailable(state: RealmState, playerId: PlayerId): number {
  let total = 0;
  for (const countyId of state.countiesOf(playerId)) {
    const settlement = state.county(countyId)?.settlement;
    if (!settlement) continue;
    total += settlement.population * TIERS[settlement.tier].levyShare;
  }
  return total;
}

/** Gold per man when raising a levy — armies cost money as well as people. */
export const LEVY_GOLD_PER_MAN = 0.16;

/**
 * Calls up men from a kingdom's settlements, taking them out of the
 * population that pays its taxes. An army is people who have stopped farming,
 * which is what makes a long war expensive.
 */
export function drawLevy(state: RealmState, playerId: PlayerId, men: number): number {
  let remaining = men;
  let drawn = 0;

  for (const countyId of state.countiesOf(playerId)) {
    if (remaining <= 0) break;
    const settlement = state.county(countyId)?.settlement;
    if (!settlement) continue;

    const available = settlement.population * TIERS[settlement.tier].levyShare;
    const take = Math.min(available, remaining);
    settlement.population -= take;
    remaining -= take;
    drawn += take;
  }

  return drawn;
}
