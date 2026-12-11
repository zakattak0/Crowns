import { SettlementTier, tierAtLeast } from './Realm';
import { TICKS_PER_TURN } from './Turns';

/**
 * The ordinary buildings a settlement raises for itself, more of them open
 * to it as it grows from village to town to city — unlike a wonder: any number of a crown's
 * settlements may each raise their own copy, and any number of crowns may
 * raise the same one. Gold alone, like a castle, and it takes several turns
 * the same way raising a castle or a wonder does.
 */
export const BuildingId = {
  Granary: 'granary',
  Marketplace: 'marketplace',
  Walls: 'walls',
  Workshop: 'workshop',
} as const;
export type BuildingId = (typeof BuildingId)[keyof typeof BuildingId];

/**
 * Deliberately a flat set of effects, the same way a
 * monument's is — one simple, permanent bonus to *this* county alone, not a
 * kingdom-wide one. `siegeDefense` is distinct from a castle's garrison
 * bonus (from the Grand Cathedral): it doesn't make the
 * garrison bigger, it makes a siege wear it down slower.
 */
export type BuildingEffect =
  /** Faster growth, and room for more people — a Granary pays off at once, even in a full settlement. */
  | { kind: 'growth'; bonus: number; capacityBonus: number }
  | { kind: 'tax'; bonus: number }
  | { kind: 'siegeDefense'; bonus: number }
  | { kind: 'production'; bonus: number };

export interface BuildingDef {
  id: BuildingId;
  name: string;
  /** The smallest settlement that may raise it. */
  tier: SettlementTier;
  description: string;
  goldCost: number;
  buildTicks: number;
  effect: BuildingEffect;
}

export const BUILDINGS: BuildingDef[] = [
  {
    id: BuildingId.Granary,
    name: 'Granary',
    tier: SettlementTier.Village,
    description: 'Stores against a lean season. Room for 25% more people here, and +35% population growth, forever.',
    goldCost: 140,
    buildTicks: 5 * TICKS_PER_TURN,
    effect: { kind: 'growth', bonus: 0.35, capacityBonus: 0.25 },
  },
  {
    id: BuildingId.Marketplace,
    name: 'Marketplace',
    tier: SettlementTier.Town,
    description: 'Trade drawn through the settlement itself. +30% tax income here, forever.',
    goldCost: 220,
    buildTicks: 6 * TICKS_PER_TURN,
    effect: { kind: 'tax', bonus: 0.3 },
  },
  {
    id: BuildingId.Walls,
    name: 'Walls',
    tier: SettlementTier.City,
    description: 'Stone raised around the settlement itself, not just the castle. A siege here wears the garrison down 40% slower.',
    goldCost: 300,
    buildTicks: 7 * TICKS_PER_TURN,
    effect: { kind: 'siegeDefense', bonus: 0.4 },
  },
  {
    id: BuildingId.Workshop,
    name: 'Workshop',
    tier: SettlementTier.Town,
    description: 'Tools and trades organized under one roof. +50% Production here, forever, and a Town with one may muster Catapults.',
    goldCost: 380,
    buildTicks: 8 * TICKS_PER_TURN,
    effect: { kind: 'production', bonus: 0.5 },
  },
];

export function findBuilding(id: string): BuildingDef | undefined {
  return BUILDINGS.find((building) => building.id === id);
}

/** Every building a settlement of this tier may raise. */
export function buildingsAvailableIn(tier: SettlementTier | undefined): BuildingDef[] {
  return BUILDINGS.filter((building) => tierAtLeast(tier, building.tier));
}

/** Combined population-growth bonus from whatever a county's settlement has built. */
export function growthBonusFrom(buildings?: ReadonlySet<string>): number {
  if (!buildings) return 0;
  let bonus = 0;
  for (const building of BUILDINGS) {
    if (buildings.has(building.id) && building.effect.kind === 'growth') bonus += building.effect.bonus;
  }
  return bonus;
}

/** Combined extra population capacity from whatever a county's settlement has built, as a share of its tier's own. */
export function capacityBonusFrom(buildings?: ReadonlySet<string>): number {
  if (!buildings) return 0;
  let bonus = 0;
  for (const building of BUILDINGS) {
    if (buildings.has(building.id) && building.effect.kind === 'growth') bonus += building.effect.capacityBonus;
  }
  return bonus;
}

/** Combined tax bonus from whatever a county's settlement has built. */
export function taxBonusFrom(buildings?: ReadonlySet<string>): number {
  if (!buildings) return 0;
  let bonus = 0;
  for (const building of BUILDINGS) {
    if (buildings.has(building.id) && building.effect.kind === 'tax') bonus += building.effect.bonus;
  }
  return bonus;
}

/** Combined reduction to how fast a siege wears down this county's garrison. */
export function siegeDefenseBonusFrom(buildings?: ReadonlySet<string>): number {
  if (!buildings) return 0;
  let bonus = 0;
  for (const building of BUILDINGS) {
    if (buildings.has(building.id) && building.effect.kind === 'siegeDefense') bonus += building.effect.bonus;
  }
  return bonus;
}

/** Combined Production bonus from whatever a county's settlement has built. */
export function productionBonusFrom(buildings?: ReadonlySet<string>): number {
  if (!buildings) return 0;
  let bonus = 0;
  for (const building of BUILDINGS) {
    if (buildings.has(building.id) && building.effect.kind === 'production') bonus += building.effect.bonus;
  }
  return bonus;
}

/**
 * How many people a settlement can hold: its tier's capacity, plus whatever
 * its buildings add (a Granary). Growth fills toward this; the bar for
 * raising it a tier stays the tier's own capacity, so a Granary also gets a
 * settlement there sooner.
 */
export function populationCapOf(tierCap: number, buildings?: ReadonlySet<string>): number {
  return tierCap * (1 + capacityBonusFrom(buildings));
}
