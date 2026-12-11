import { SettlementTier } from './Realm';
import { TICKS_PER_TURN } from './Turns';

/**
 * The wonders of the age — four, each buildable by only one crown in the
 * whole world, and each needing a settlement grown far enough to raise it. Unlike a castle or a settlement, a monument isn't bought
 * outright: it is a long, visible project (see `RealmSimulation`'s
 * `monumentsInProgress`), and whichever crown finishes it first keeps its
 * bonus forever, even if the county it stands in is later lost. Everyone
 * else racing for the same wonder has simply wasted the gold they put into
 * it — the risk is the whole point of racing for one at all.
 */
export const MonumentId = {
  GreatZiggurat: 'great_ziggurat',
  Colossus: 'colossus',
  GrandCathedral: 'grand_cathedral',
  RoyalArmory: 'royal_armory',
} as const;
export type MonumentId = (typeof MonumentId)[keyof typeof MonumentId];

/**
 * Deliberately a small, flat set of effects — a monument is one big,
 * simple, permanent bonus, not a composable system of its own.
 * `fieldStrength` applies uniformly to a kingdom's whole army rather than
 * per unit type.
 */
export type MonumentEffect =
  | { kind: 'economy'; resource: 'gold' | 'iron'; bonus: number }
  | { kind: 'fieldStrength'; bonus: number }
  | { kind: 'castleGarrison'; bonus: number }
  | { kind: 'armyUpkeep'; reduction: number };

export interface Monument {
  id: MonumentId;
  name: string;
  /** The smallest settlement it may be raised in. */
  tier: SettlementTier;
  description: string;
  goldCost: number;
  buildTicks: number;
  effect: MonumentEffect;
}

export const MONUMENTS: Monument[] = [
  {
    id: MonumentId.GreatZiggurat,
    name: 'The Great Ziggurat',
    tier: SettlementTier.Village,
    description: 'A towering seat of the crown\'s wealth. +25% Gold income, forever.',
    goldCost: 500,
    buildTicks: 10 * TICKS_PER_TURN,
    effect: { kind: 'economy', resource: 'gold', bonus: 0.25 },
  },
  {
    id: MonumentId.Colossus,
    name: 'The Colossus',
    tier: SettlementTier.Town,
    description: 'A wonder of the age, its bronze worked from the realm\'s own ore. +30% Iron income, forever.',
    goldCost: 1000,
    buildTicks: 12 * TICKS_PER_TURN,
    effect: { kind: 'economy', resource: 'iron', bonus: 0.3 },
  },
  {
    id: MonumentId.GrandCathedral,
    name: 'The Grand Cathedral',
    tier: SettlementTier.City,
    description: 'Every castle in the realm stands behind it, in spirit if not in stone. +40% castle garrisons, forever.',
    goldCost: 1800,
    buildTicks: 14 * TICKS_PER_TURN,
    effect: { kind: 'castleGarrison', bonus: 0.4 },
  },
  {
    id: MonumentId.RoyalArmory,
    name: 'The Royal Armory',
    tier: SettlementTier.City,
    description: 'Arms and drills every host the crown fields. +15% strength in every battle, forever.',
    goldCost: 2400,
    buildTicks: 16 * TICKS_PER_TURN,
    effect: { kind: 'fieldStrength', bonus: 0.15 },
  },
];

export function findMonument(id: string): Monument | undefined {
  return MONUMENTS.find((monument) => monument.id === id);
}

/** Combined bonus to a resource's income from every monument a kingdom has finished. */
export function monumentEconomyBonus(built: ReadonlySet<string>, resource: 'gold' | 'iron'): number {
  let bonus = 0;
  for (const monument of MONUMENTS) {
    if (!built.has(monument.id)) continue;
    if (monument.effect.kind === 'economy' && monument.effect.resource === resource) bonus += monument.effect.bonus;
  }
  return bonus;
}

/** Combined bonus to a kingdom's whole field strength from every monument it has finished. */
export function monumentFieldStrengthBonus(built: ReadonlySet<string>): number {
  let bonus = 0;
  for (const monument of MONUMENTS) {
    if (built.has(monument.id) && monument.effect.kind === 'fieldStrength') bonus += monument.effect.bonus;
  }
  return bonus;
}

/** Combined bonus to a freshly built castle's garrison from every monument a kingdom has finished. */
export function monumentCastleGarrisonBonus(built: ReadonlySet<string>): number {
  let bonus = 0;
  for (const monument of MONUMENTS) {
    if (built.has(monument.id) && monument.effect.kind === 'castleGarrison') bonus += monument.effect.bonus;
  }
  return bonus;
}

/** Combined reduction to army upkeep from every monument a kingdom has finished. */
export function monumentUpkeepReduction(built: ReadonlySet<string>): number {
  let reduction = 0;
  for (const monument of MONUMENTS) {
    if (built.has(monument.id) && monument.effect.kind === 'armyUpkeep') reduction += monument.effect.reduction;
  }
  return reduction;
}
