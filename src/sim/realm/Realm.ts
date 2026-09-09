import type { PlayerId } from '../Game';

export const UNCLAIMED = -1;

/**
 * How a settlement grows. Each tier holds more people and pays more tax, and
 * upgrading is the main thing a peaceful kingdom spends money on.
 */
export const SettlementTier = {
  Village: 'village',
  Town: 'town',
  City: 'city',
} as const;
export type SettlementTier = (typeof SettlementTier)[keyof typeof SettlementTier];

export const TIER_ORDER: SettlementTier[] = [SettlementTier.Village, SettlementTier.Town, SettlementTier.City];

export interface TierProfile {
  displayName: string;
  /** People this tier can support. Population grows toward it. */
  populationCap: number;
  /** Gold per head per tick. Larger settlements are richer per person, not just bigger. */
  taxPerHead: number;
  /** Gold to raise the settlement to this tier. Village is founded, not upgraded. */
  upgradeCost: number;
  /** Men this settlement can furnish for the levy. */
  levyShare: number;
}

export const TIERS: Record<SettlementTier, TierProfile> = {
  village: { displayName: 'Village', populationCap: 900, taxPerHead: 0.00034, upgradeCost: 0, levyShare: 0.12 },
  town: { displayName: 'Town', populationCap: 2600, taxPerHead: 0.00044, upgradeCost: 220, levyShare: 0.14 },
  city: { displayName: 'City', populationCap: 7000, taxPerHead: 0.00056, upgradeCost: 640, levyShare: 0.16 },
};

export interface Settlement {
  tier: SettlementTier;
  population: number;
}

export interface Castle {
  /** Men holding the walls. A siege grinds this down. */
  garrison: number;
  /** Gold per tick to keep the garrison fed and the walls sound. */
  upkeep: number;
}

/**
 * Founding a village. The price climbs with every settlement a crown already
 * administers: clearing new ground, finding people willing to move to it and
 * governing it from further away all get harder the more of it there is. It
 * is what stops a rich kingdom simply papering the map in villages, and makes
 * raising the settlements you have a real alternative to founding more.
 *
 * The curve is a power, not a doubling. Compounding bites hardest exactly
 * where it should — the second village costs twice the first — but a great
 * realm can still grow, where a geometric price would have put its thirtieth
 * village beyond any treasury the game can produce.
 */
export const VILLAGE_BASE_COST = 140;
const VILLAGE_COST_SPACING = 0.55;
const VILLAGE_COST_POWER = 1.7;

export function villageFoundCost(settlementsHeld: number): number {
  const held = Math.max(0, settlementsHeld);
  return Math.round(VILLAGE_BASE_COST * (1 + held * VILLAGE_COST_SPACING) ** VILLAGE_COST_POWER);
}

/** Cost and standing profile of a castle. */
export const CASTLE_BUILD_COST = 260;
export const CASTLE_GARRISON = 220;
export const CASTLE_UPKEEP_PER_TICK = 0.12;

export interface CountyState {
  id: number;
  owner: PlayerId;
  settlement?: Settlement;
  castle?: Castle;
  /** Ticks an enemy army has been camped outside the walls. */
  siegeProgress: number;
}

export interface Kingdom {
  id: PlayerId;
  name: string;
  color: number;
  gold: number;
  /** Counties held, kept in step with county ownership. */
  countyCount: number;
}

export function createKingdom(id: PlayerId, name: string, color: number, gold = 120): Kingdom {
  return { id, name, color, gold, countyCount: 0 };
}

/** Total people across a kingdom's settlements — its levy pool and its tax base. */
export function nextTier(tier: SettlementTier): SettlementTier | undefined {
  const index = TIER_ORDER.indexOf(tier);
  return TIER_ORDER[index + 1];
}
