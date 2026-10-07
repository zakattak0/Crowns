import type { ResourceType } from './Realm';

/**
 * What an army is made of. Infantry is the baseline every existing test and
 * every AI levy still raises by default; the other three give the player (and
 * eventually the AI) a real tactical choice, each strong somewhere and weak
 * somewhere else rather than simply "better":
 *
 *  - Cavalry marches fast and hits hard in the open field, but is nearly
 *    useless breaking a siege, and needs Iron to arm.
 *  - Archers hold their own in a fight better than plain foot and are decent
 *    at forcing a wall — the one type that costs nothing beyond gold, as
 *    ready a choice as Infantry itself.
 *  - Siege Engines are the only real answer to a castle's walls, but are
 *    fragile in the open field, slow the whole host down to their pace, and
 *    are the most Iron-hungry type of all to build.
 */
export const UnitType = {
  Infantry: 'infantry',
  Cavalry: 'cavalry',
  Archers: 'archers',
  Siege: 'siege',
} as const;
export type UnitType = (typeof UnitType)[keyof typeof UnitType];

export const UNIT_TYPES: UnitType[] = [UnitType.Infantry, UnitType.Cavalry, UnitType.Archers, UnitType.Siege];

/** How many men of each type an army (or a levy being raised) has. */
export type Composition = Record<UnitType, number>;

export function emptyComposition(): Composition {
  return { infantry: 0, cavalry: 0, archers: 0, siege: 0 };
}

export interface UnitStats {
  displayName: string;
  /** Relative weight in a field battle — this, not head count, decides who wins and how badly the loser bleeds. */
  strength: number;
  /** Relative weight breaking down a castle's walls under siege. */
  siegeBonus: number;
  /** How long a leg takes for a host made ENTIRELY of this type, relative to the standard march. Below 1 is faster. */
  pureMarchMultiplier: number;
  /** Resources, beyond the standard gold-and-population levy cost, to raise one of this type. */
  costPerMan: Partial<Record<ResourceType, number>>;
}

/**
 * Iron per man for a type that needs it, chosen so raising a proper warband
 * of that type (a few dozen men) costs a small, deliberate handful of Iron —
 * "spend 1 Iron to put a legion of Knights in the field" — rather than a
 * per-capita drain that scales however large the levy gets.
 */
const IRON_PER_MAN_CAVALRY = 0.02;
const IRON_PER_MAN_SIEGE = 0.05;

export const UNIT_STATS: Record<UnitType, UnitStats> = {
  infantry: {
    displayName: 'Infantry',
    strength: 1,
    siegeBonus: 1,
    pureMarchMultiplier: 1,
    costPerMan: {},
  },
  cavalry: {
    displayName: 'Cavalry',
    strength: 1.3,
    siegeBonus: 0.3,
    pureMarchMultiplier: 0.6,
    costPerMan: { iron: IRON_PER_MAN_CAVALRY },
  },
  archers: {
    displayName: 'Archers',
    strength: 1.15,
    siegeBonus: 0.7,
    pureMarchMultiplier: 1,
    costPerMan: {},
  },
  siege: {
    displayName: 'Siege Engines',
    strength: 0.4,
    siegeBonus: 3.5,
    pureMarchMultiplier: 1.8,
    costPerMan: { iron: IRON_PER_MAN_SIEGE },
  },
};

export function totalOf(composition: Composition): number {
  return UNIT_TYPES.reduce((sum, type) => sum + composition[type], 0);
}

/** What a composition is actually worth in a field battle — used for the fight, never for the head count shown on the map. */
export function fieldStrength(composition: Composition): number {
  return UNIT_TYPES.reduce((sum, type) => sum + composition[type] * UNIT_STATS[type].strength, 0);
}

/** What a composition is worth battering down a castle's walls. */
export function siegeStrength(composition: Composition): number {
  return UNIT_TYPES.reduce((sum, type) => sum + composition[type] * UNIT_STATS[type].siegeBonus, 0);
}

/**
 * The pace the whole host moves at. A type present at all sets a floor on the
 * march time at its own pace, so mixing in one slow siege engine is enough to
 * slow an entire army down to it — and only a host with nothing BUT a fast
 * type in it (cavalry alone) actually marches faster than normal.
 */
export function marchMultiplier(composition: Composition): number {
  const present = UNIT_TYPES.filter((type) => composition[type] > 0);
  if (present.length === 0) return 1;
  return Math.max(...present.map((type) => UNIT_STATS[type].pureMarchMultiplier));
}

/** Extra resources (beyond gold and the population itself) a composition costs to raise. */
export function extraResourceCost(composition: Composition): Partial<Record<ResourceType, number>> {
  const cost: Partial<Record<ResourceType, number>> = {};
  for (const type of UNIT_TYPES) {
    const count = composition[type];
    if (count <= 0) continue;
    for (const [resource, perMan] of Object.entries(UNIT_STATS[type].costPerMan)) {
      const key = resource as ResourceType;
      cost[key] = (cost[key] ?? 0) + count * (perMan ?? 0);
    }
  }
  return cost;
}

/**
 * Fills in a partial composition. With no `total` given, missing types are
 * just zero. With one given, whatever isn't already spoken for is assumed to
 * be Infantry — so asking for "50 cavalry" out of a 200-man levy quietly
 * gives you 150 infantry alongside it, rather than losing the other 150 men.
 *
 * Deliberately not rounded: population, levies and losses are all continuous
 * quantities elsewhere in the simulation (a settlement can have 437.6 people),
 * and rounding here would just throw away precision other code relies on.
 * Rounding is for display only, at the UI layer.
 */
export function normalizeComposition(partial: Partial<Composition>, total?: number): Composition {
  const composition = emptyComposition();
  for (const type of UNIT_TYPES) composition[type] = Math.max(0, partial[type] ?? 0);
  if (total !== undefined) {
    const specified = totalOf(composition) - composition.infantry;
    composition.infantry = Math.max(0, total - specified);
  }
  return composition;
}

/** Scales every type by the same factor, keeping the composition's proportions exact. */
export function scaleComposition(composition: Composition, scale: number): Composition {
  if (scale <= 0) return emptyComposition();
  const scaled = emptyComposition();
  for (const type of UNIT_TYPES) scaled[type] = composition[type] * scale;
  return scaled;
}
