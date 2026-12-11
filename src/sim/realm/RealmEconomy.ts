import type { PlayerId } from '../Game';
import { growthBonusFrom, populationCapOf, productionBonusFrom, taxBonusFrom } from './Buildings';
import type { CountyResource } from './CountyMap';
import type { RealmState } from './RealmState';
import { monumentEconomyBonus, monumentUpkeepReduction } from './Monuments';
import { FARM_INCOME_BONUS, MINE_IRON_BONUS, TIERS, type CountyState, LUMBER_PRODUCTION_BONUS } from './Realm';


/** How fast population climbs toward its cap. Logistic, so growth stalls when full. */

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
/**
 * Each this many men already under arms adds the base upkeep again to every
 * man — see `armyUpkeep`. Steep enough that gold buys a great realm a
 * somewhat bigger host, not a vastly bigger one.
 */
export const ARMY_UPKEEP_SCALE_MEN = 250;

/**
 * The crown's own estates: a flat stipend of gold every living
 * kingdom draws each tick, however small. It's what gives a one-village
 * realm a real decision every few turns instead of thirty turns of saving
 * for its first settler — and, being flat, it matters less and less as a
 * kingdom grows, which also leaves a beaten-down crown a way back.
 */
export const CROWN_GOLD_PER_TICK = 0.28;

/**
 * Administration: a realm this many counties large runs at full efficiency…
 */
export const ADMIN_FREE_COUNTIES = 20;
/** …and this many counties past that, it runs at half. */
export const ADMIN_SPRAWL_COUNTIES = 60;
/**
 * The share of its men a realm's settlements answer a call-up with. Past
 * `ADMIN_FREE_COUNTIES`, stewards, roads and loyalty all thin out, so every
 * county adds fewer men than the one before — a realm of 80 counties raises
 * half of what its people hold. Growing still helps, just ever more slowly,
 * which keeps one runaway crown from snowballing and gives a smaller crown
 * time to catch up.
 */
export function administrationEfficiency(countyCount: number): number {
  return 1 / (1 + overextension(countyCount));
}

/**
 * How far past its means a realm has spread: 0 up to `ADMIN_FREE_COUNTIES`,
 * 1 at `ADMIN_SPRAWL_COUNTIES` beyond that. Restless land rises in revolt in
 * proportion to it — see `RealmSimulation.stirUnrest`.
 */
export function overextension(countyCount: number): number {
  return Math.max(0, countyCount - ADMIN_FREE_COUNTIES) / ADMIN_SPRAWL_COUNTIES;
}

export interface RealmIncome {
  /** Gold added this tick, after castle upkeep. */
  net: number;
  taxes: number;
  upkeep: number;
  population: number;
  iron: number;
}

/**
 * One tick of peacetime: settlements grow, taxes come in, castles and hosts
 * eat some of it. Castles costing real upkeep is what stops a kingdom simply
 * walling every county it owns.
 */
export function collectIncome(state: RealmState, playerId: PlayerId, menInField = 0): RealmIncome {
  growSettlements(state, playerId);
  const income = assessRealm(state, playerId, menInField);
  const kingdom = state.kingdoms.get(playerId);
  if (kingdom) {
    kingdom.gold = Math.max(0, kingdom.gold + income.net);
    kingdom.resources.iron += income.iron;
  }
  return income;
}

/**
 * Logistic growth in every settlement: quickest when there's room, stalling
 * as it fills — faster with a Granary raised there. (Fertile ground gives a
 * settlement nothing: the village was built over it — see `landResourceOf`.)
 */
function growSettlements(state: RealmState, playerId: PlayerId): void {
  for (const countyId of state.countiesOf(playerId)) {
    const settlement = state.county(countyId)?.settlement;
    if (!settlement) continue;
    const county = state.county(countyId)!;
    const profile = TIERS[settlement.tier];
    const cap = populationCapOf(profile.populationCap, county.buildings);
    const room = 1 - settlement.population / cap;
    const growthMultiplier = 1 + growthBonusFrom(county.buildings);
    settlement.population += Math.max(0, settlement.population * profile.growthRate * room) * growthMultiplier + 0.05;
    settlement.population = Math.min(cap, settlement.population);
  }
}

/**
 * What a realm yields and costs per tick as it stands, changing nothing —
 * the same sums `collectIncome` banks, and what a ruler plans its hosts by.
 */
export function assessRealm(state: RealmState, playerId: PlayerId, menInField = 0): RealmIncome {
  let taxes = 0;
  let upkeep = 0;
  let population = 0;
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
      population += county.settlement.population;
      taxes += county.settlement.population * profile.taxPerHead * (1 + taxBonusFrom(county.buildings));
      ironProduced += profile.ironPerCounty;
    }

    if (county.castle) upkeep += county.castle.upkeep;
  }

  if (kingdom && kingdom.countyCount > 0) taxes += CROWN_GOLD_PER_TICK;

  const monuments = kingdom?.builtMonuments ?? new Set<string>();
  taxes *= 1 + monumentEconomyBonus(monuments, 'gold');
  ironProduced *= 1 + monumentEconomyBonus(monuments, 'iron');
  upkeep += armyUpkeep(menInField) * Math.max(0, 1 - monumentUpkeepReduction(monuments));

  return { net: taxes - upkeep, taxes, upkeep, population, iron: ironProduced };
}

/**
 * Gold per tick to keep `men` under arms across a whole realm. Each man
 * costs more the bigger the realm's hosts already are — pay, fodder and
 * officers for ten thousand is a different thing from a few hundred — so a
 * rich crown can field more men, but its gold buys ever fewer of them. That
 * makes gold the limit on a great realm's armies, where before nothing was.
 */
export function armyUpkeep(men: number): number {
  return men * ARMY_UPKEEP_PER_MAN * (1 + men / ARMY_UPKEEP_SCALE_MEN);
}

/** The share of its men a realm's settlements will answer a call-up with — see `administrationEfficiency`. */
function levyEfficiency(state: RealmState, playerId: PlayerId): number {
  return administrationEfficiency(state.kingdoms.get(playerId)?.countyCount ?? 0);
}

/** Men a kingdom could call up right now, across all its settlements. */
export function levyAvailable(state: RealmState, playerId: PlayerId): number {
  const efficiency = levyEfficiency(state, playerId);
  let total = 0;
  for (const countyId of state.countiesOf(playerId)) {
    const settlement = state.county(countyId)?.settlement;
    if (!settlement) continue;
    total += settlement.population * TIERS[settlement.tier].levyShare * efficiency;
  }
  return total;
}

/**
 * How fast a county's own Production works through whatever is being raised
 * there right now. Not banked — looked up fresh the moment a muster or a
 * Worker's improvement begins, the same way a tax rate is, rather than
 * accumulated in a stockpile that could run dry.
 */
/**
 * How many of a settlement's own crown's Lumber Yards border it — each one
 * adds `LUMBER_PRODUCTION_BONUS` to its Production.
 */
export function lumberYardsBeside(state: RealmState, countyId: number): number {
  const owner = state.ownerOf(countyId);
  let count = 0;
  for (const neighbour of state.map.info(countyId)?.neighbours ?? []) {
    const county = state.county(neighbour);
    if (county?.owner === owner && !county.settlement && county.improvementKind === 'lumber') count++;
  }
  return count;
}

export function productionRate(county: CountyState, lumberYardsNearby = 0): number {
  // A muster needs a settlement to form up in (see `raiseArmy`), but a
  // Worker's Farm or Mine is raised on open land with nobody living there at
  // all — this is what paces that instead, at the same baseline (Village)
  // rate a muster would use. A Workshop is the only thing that raises
  // Production, and only a settlement can raise one.
  const base = county.settlement ? TIERS[county.settlement.tier].productionPerCounty : TIERS.village.productionPerCounty;
  const lumber = county.settlement ? lumberYardsNearby * LUMBER_PRODUCTION_BONUS : 0;
  return base * (1 + productionBonusFrom(county.buildings) + lumber);
}


/**
 * Calls up men from a kingdom's settlements, taking them out of the
 * population that pays its taxes. An army is people who have stopped farming,
 * which is what makes a long war expensive.
 */
export function drawLevy(state: RealmState, playerId: PlayerId, men: number): number {
  const efficiency = levyEfficiency(state, playerId);
  let remaining = men;
  let drawn = 0;

  for (const countyId of state.countiesOf(playerId)) {
    if (remaining <= 0) break;
    const settlement = state.county(countyId)?.settlement;
    if (!settlement) continue;

    const available = settlement.population * TIERS[settlement.tier].levyShare * efficiency;
    const take = Math.min(available, remaining);
    settlement.population -= take;
    remaining -= take;
    drawn += take;
  }

  return drawn;
}

/**
 * What the land in a county offers on its own — the wheat on fertile
 * ground — or nothing once a settlement stands there: raising a village
 * builds over whatever the ground held, for good.
 */
export function landResourceOf(state: RealmState, countyId: number): CountyResource | undefined {
  if (state.county(countyId)?.settlement) return undefined;
  return state.map.info(countyId)?.resource;
}
