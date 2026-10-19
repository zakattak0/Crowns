import type { PlayerId } from '../Game';
import { growthBonusFrom, productionBonusFrom, taxBonusFrom } from './Buildings';
import { CountyResource } from './CountyMap';
import type { RealmState } from './RealmState';
import { monumentEconomyBonus, monumentUpkeepReduction } from './Monuments';
import { FARM_INCOME_BONUS, MINE_IRON_BONUS, TIERS, type CountyState } from './Realm';
import { armyUpkeepMultiplier, economyMultiplier } from './Technology';

/**
 * How much faster a settlement grows on ground the map actually marks as
 * good farmland — the Po Valley, the Paris Basin, and the rest of
 * `WHEAT_REGIONS` in the map pipeline. More food, more people, in the plainest
 * possible sense: a real place gives a real economic edge, not just a label.
 */
const RESOURCE_GROWTH_BONUS = 0.3;

/** How fast population climbs toward its cap. Logistic, so growth stalls when full. */
const GROWTH_RATE = 0.0055;

/** A county with no settlement still yields a little from its farms and tolls. */
const RURAL_INCOME_PER_COUNTY = 0.012;

/** Even wild, unsettled land has a little ore to be picked out of it. */
const RURAL_IRON_PER_COUNTY = 0.005;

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
  research: number;
  iron: number;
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
  let researchProduced = 0;
  let ironProduced = 0;

  const kingdom = state.kingdoms.get(playerId);

  for (const countyId of state.countiesOf(playerId)) {
    const county = state.county(countyId);
    if (!county) continue;

    // A Worker's improvement on raw land has nothing else to raise, so it
    // goes straight to what the land already yields on its own — a Farm to
    // the rural income, a Mine to the iron, never both from the one project.
    const farmed = !county.settlement && county.improvementKind === 'farm';
    const mined = !county.settlement && county.improvementKind === 'mine';
    taxes += RURAL_INCOME_PER_COUNTY * (farmed ? 1 + FARM_INCOME_BONUS : 1);
    ironProduced += RURAL_IRON_PER_COUNTY * (mined ? 1 + MINE_IRON_BONUS : 1);

    if (county.settlement) {
      const profile = TIERS[county.settlement.tier];
      // Logistic growth: quickest when there's room, stalling as it fills —
      // faster still on ground the map marks as real farmland, and faster
      // again with a Granary raised here.
      const room = 1 - county.settlement.population / profile.populationCap;
      const fertile = state.map.info(countyId)?.resource === CountyResource.Wheat;
      const growthMultiplier = 1 + (fertile ? RESOURCE_GROWTH_BONUS : 0) + growthBonusFrom(county.buildings);
      county.settlement.population +=
        Math.max(0, county.settlement.population * GROWTH_RATE * room) * growthMultiplier + 0.05;
      county.settlement.population = Math.min(profile.populationCap, county.settlement.population);

      population += county.settlement.population;
      taxes += county.settlement.population * profile.taxPerHead * (1 + taxBonusFrom(county.buildings));
      researchProduced += county.settlement.population * profile.researchPerHead;
      ironProduced += profile.ironPerCounty;
    }

    if (county.castle) upkeep += county.castle.upkeep;
  }

  const techs = kingdom?.researchedTechs ?? new Set<string>();
  const monuments = kingdom?.builtMonuments ?? new Set<string>();
  taxes *= economyMultiplier(techs, 'gold') + monumentEconomyBonus(monuments, 'gold');
  researchProduced *= economyMultiplier(techs, 'research') + monumentEconomyBonus(monuments, 'research');
  ironProduced *= economyMultiplier(techs, 'iron') + monumentEconomyBonus(monuments, 'iron');
  const upkeepMultiplier = Math.max(0, armyUpkeepMultiplier(techs) - monumentUpkeepReduction(monuments));
  upkeep += menInField * ARMY_UPKEEP_PER_MAN * upkeepMultiplier;

  const net = taxes - upkeep;
  if (kingdom) {
    kingdom.gold = Math.max(0, kingdom.gold + net);
    kingdom.resources.research += researchProduced;
    kingdom.resources.iron += ironProduced;
  }

  return { net, taxes, upkeep, population, research: researchProduced, iron: ironProduced };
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

/**
 * How fast a county's own Production works through whatever is being raised
 * there right now. Not banked — looked up fresh the moment a muster or a
 * Worker's improvement begins, the same way a tax rate is, rather than
 * accumulated in a stockpile that could run dry.
 */
export function productionRate(county: CountyState): number {
  // A muster needs a settlement to form up in (see `raiseArmy`), but a
  // Worker's Farm or Mine is raised on open land with nobody living there at
  // all — this is what paces that instead, at the same baseline (Village)
  // rate a muster would use. A Workshop is the only thing that raises
  // Production, and only a settlement can raise one.
  const base = county.settlement ? TIERS[county.settlement.tier].productionPerCounty : TIERS.village.productionPerCounty;
  return base * (1 + productionBonusFrom(county.buildings));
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
