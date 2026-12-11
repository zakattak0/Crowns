import { BuildingId } from './Buildings';
import { SettlementTier, tierAtLeast, type ResourceType } from './Realm';

/**
 * What an army is made of. Infantry is the baseline every existing test and
 * every AI levy still raises by default; the other three give the player (and
 * eventually the AI) a real tactical choice, each strong somewhere and weak
 * somewhere else rather than simply "better":
 *
 *  - Cavalry marches fast and hits hard in the open field, but is nearly
 *    useless breaking a siege, costs dear in gold and Iron, and can only be
 *    mustered in a Town or bigger.
 *  - Archers hold their own in a fight better than plain foot and are decent
 *    at forcing a wall — as cheap and as ready a choice as Infantry itself.
 *  - Catapults are the real answer to a castle's walls — enough of them cut
 *    a siege's clock by half — but are fragile in the open field, slow the
 *    whole host down to their pace, cost the most gold and Iron of all, and
 *    need a City (or a Town with a Workshop) to build.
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
  /** Gold to raise one of this type. */
  goldPerMan: number;
  /** Resources besides gold (and the man himself) to raise one of this type. */
  costPerMan: Partial<Record<ResourceType, number>>;
}

/** Gold per man for the plain types, Infantry and Archers. */
export const LEVY_GOLD_PER_MAN = 0.16;

/**
 * Gold and Iron per man for the strong types. A crown has a few hundred
 * Iron by month 50 and a thousand or so by month 100 (more with Mines), so
 * five hundred horse is most of an early stockpile and a real decision —
 * Iron is what keeps the strong types rare, and Mines worth digging.
 * Catapults are dearer still: halving a 220-man castle's siege takes a crew
 * per defender (see `DEFENDERS_PER_CATAPULT`), 550 gold and 330 Iron — a
 * couple of months of a mid-game realm's income and a third of its Iron.
 */
const GOLD_PER_MAN_CAVALRY = 0.6;
const IRON_PER_MAN_CAVALRY = 0.3;
const GOLD_PER_MAN_CATAPULTS = 2.5;
const IRON_PER_MAN_CATAPULTS = 1.5;

export const UNIT_STATS: Record<UnitType, UnitStats> = {
  infantry: {
    displayName: 'Infantry',
    strength: 1,
    siegeBonus: 1,
    pureMarchMultiplier: 1,
    goldPerMan: LEVY_GOLD_PER_MAN,
    costPerMan: {},
  },
  cavalry: {
    displayName: 'Cavalry',
    strength: 1.3,
    siegeBonus: 0.3,
    pureMarchMultiplier: 0.5,
    goldPerMan: GOLD_PER_MAN_CAVALRY,
    costPerMan: { iron: IRON_PER_MAN_CAVALRY },
  },
  archers: {
    displayName: 'Archers',
    strength: 1.15,
    siegeBonus: 0.7,
    pureMarchMultiplier: 1,
    goldPerMan: LEVY_GOLD_PER_MAN,
    costPerMan: {},
  },
  siege: {
    displayName: 'Catapults',
    strength: 0.4,
    siegeBonus: 3.5,
    pureMarchMultiplier: 2,
    goldPerMan: GOLD_PER_MAN_CATAPULTS,
    costPerMan: { iron: IRON_PER_MAN_CATAPULTS },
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
 * march time at its own pace, so mixing in one slow catapult is enough to
 * slow an entire army down to it — and only a host with nothing BUT a fast
 * type in it (cavalry alone) actually marches faster than normal.
 */
export function marchMultiplier(composition: Composition): number {
  const present = UNIT_TYPES.filter((type) => composition[type] > 0);
  if (present.length === 0) return 1;
  return Math.max(...present.map((type) => UNIT_STATS[type].pureMarchMultiplier));
}

/** Gold a composition costs to raise. */
export function levyGoldCost(composition: Composition): number {
  return UNIT_TYPES.reduce((sum, type) => sum + composition[type] * UNIT_STATS[type].goldPerMan, 0);
}

/**
 * Whether a settlement may muster a unit type: Infantry and Archers anywhere,
 * Cavalry in a Town or bigger, Catapults in a City — or a Town with a
 * Workshop. It is the settlement doing the mustering that counts, so where a
 * crown calls its men up is part of the choice.
 */
export function unitAvailableAt(type: UnitType, tier: SettlementTier | undefined, buildings?: ReadonlySet<string>): boolean {
  if (type === UnitType.Cavalry) return tierAtLeast(tier, SettlementTier.Town);
  if (type === UnitType.Siege) {
    return tierAtLeast(tier, SettlementTier.City) || (tierAtLeast(tier, SettlementTier.Town) && (buildings?.has(BuildingId.Workshop) ?? false));
  }
  return tier !== undefined;
}

/** What a settlement still needs before it may muster a type, in words — for a clear refusal. */
export function unitRequirement(type: UnitType): string {
  if (type === UnitType.Cavalry) return 'a Town or bigger';
  if (type === UnitType.Siege) return 'a City, or a Town with a Workshop';
  return 'a settlement';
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
