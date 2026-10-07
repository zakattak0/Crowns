import { Era, ERA_ORDER } from './Technology';
import { TICKS_PER_TURN } from './Turns';

/**
 * The ordinary buildings a settlement raises for itself as its crown moves
 * through the eras — one per era, unlike a wonder: any number of a crown's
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
 * Deliberately a flatter set of effects than a tech's, the same way a
 * monument's is — one simple, permanent bonus to *this* county alone, not a
 * kingdom-wide one. `siegeDefense` is distinct from a castle's garrison
 * bonus (from Fortification or the Grand Cathedral): it doesn't make the
 * garrison bigger, it makes a siege wear it down slower.
 */
export type BuildingEffect =
  | { kind: 'growth'; bonus: number }
  | { kind: 'tax'; bonus: number }
  | { kind: 'siegeDefense'; bonus: number }
  | { kind: 'production'; bonus: number };

export interface BuildingDef {
  id: BuildingId;
  name: string;
  /** The era a crown has to have reached before this building may be raised. */
  era: Era;
  description: string;
  goldCost: number;
  buildTicks: number;
  effect: BuildingEffect;
}

export const BUILDINGS: BuildingDef[] = [
  {
    id: BuildingId.Granary,
    name: 'Granary',
    era: Era.Ancient,
    description: 'Stores against a lean season. +35% population growth here, forever.',
    goldCost: 140,
    buildTicks: 5 * TICKS_PER_TURN,
    effect: { kind: 'growth', bonus: 0.35 },
  },
  {
    id: BuildingId.Marketplace,
    name: 'Marketplace',
    era: Era.Classical,
    description: 'Trade drawn through the settlement itself. +30% tax income here, forever.',
    goldCost: 220,
    buildTicks: 6 * TICKS_PER_TURN,
    effect: { kind: 'tax', bonus: 0.3 },
  },
  {
    id: BuildingId.Walls,
    name: 'Walls',
    era: Era.Medieval,
    description: 'Stone raised around the settlement itself, not just the castle. A siege here wears the garrison down 40% slower.',
    goldCost: 300,
    buildTicks: 7 * TICKS_PER_TURN,
    effect: { kind: 'siegeDefense', bonus: 0.4 },
  },
  {
    id: BuildingId.Workshop,
    name: 'Workshop',
    era: Era.Renaissance,
    description: 'Tools and trades organized under one roof. +50% Production here, forever.',
    goldCost: 380,
    buildTicks: 8 * TICKS_PER_TURN,
    effect: { kind: 'production', bonus: 0.5 },
  },
];

export function findBuilding(id: string): BuildingDef | undefined {
  return BUILDINGS.find((building) => building.id === id);
}

/** Every building a crown that has reached this era may raise. */
export function buildingsAvailableIn(era: Era): BuildingDef[] {
  const eraIndex = ERA_ORDER.indexOf(era);
  return BUILDINGS.filter((building) => ERA_ORDER.indexOf(building.era) <= eraIndex);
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
