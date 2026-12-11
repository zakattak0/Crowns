import type { PlayerId } from '../Game';
import { TICKS_PER_TURN } from './Turns';

export const UNCLAIMED = -1;

/**
 * The kingdom's stockpiles besides gold: Iron — a strategic material mined
 * rather than taxed, that only the strong unit types (Cavalry, Catapults)
 * need at all. Deliberately not a shelf of building-material resources:
 * buildings and settlements run on gold alone, so this stays the answer to
 * "what makes one army different to raise from another," not another thing
 * to budget for every village.
 */
export const ResourceType = {
  Iron: 'iron',
} as const;
export type ResourceType = (typeof ResourceType)[keyof typeof ResourceType];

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

/** How full a settlement must be before it can be raised to the next tier — it has to outgrow what it is first. */
export const UPGRADE_FULLNESS = 0.75;

/**
 * Every town or city a crown already has makes the next one dearer — +50%
 * of the base price for each one already standing at that tier or above.
 * Cities stay something a realm builds a few of, deliberately, instead of
 * what every settlement turns into once the treasury fills up.
 */
export const UPGRADE_COST_GROWTH = 0.5;

export function upgradeCost(target: SettlementTier, alreadyAtTarget: number): number {
  return Math.round(TIERS[target].upgradeCost * (1 + UPGRADE_COST_GROWTH * alreadyAtTarget));
}

export const TIER_ORDER: SettlementTier[] = [SettlementTier.Village, SettlementTier.Town, SettlementTier.City];

export interface TierProfile {
  displayName: string;
  /** People this tier can support. Population grows toward it. */
  populationCap: number;
  /**
   * How fast its people multiply, per tick, while there's room. Larger
   * settlements grow more slowly, so a realm's towns and cities fill in over
   * the middle and late game rather than all at once.
   */
  growthRate: number;
  /**
   * Gold per head per tick. A town or city is only a little richer per
   * person than a village: its wealth is its many more people. A per-head
   * rate that also climbed steeply multiplied with the population, and late
   * income ran to a hundred times the early game's, past anything to spend it on.
   */
  taxPerHead: number;
  /** Gold to raise the settlement to this tier. Village is founded, not upgraded. */
  upgradeCost: number;
  /**
   * How long raising a settlement *to* this tier takes, in ticks — longer
   * the higher it goes. A town isn't declared, it's built: new streets,
   * a market, walls of a sort. Village is founded, not raised.
   */
  upgradeTicks: number;
  /** Men this settlement can furnish for the levy. */
  levyShare: number;
  /** Iron a settlement of this tier's mines and smithies bring in per tick, flat regardless of headcount. */
  ironPerCounty: number;
  /**
   * Production — the rate work gets done at, in the same "work" units a
   * muster is costed in (`musterWork` in Musters.ts). Chosen so a Village
   * musters at exactly the pace the game always had; a Town or City, or a
   * county a Worker has improved, gets through the same levy faster. Not a
   * stockpile — read fresh whenever something is ordered, the same way tax
   * and Iron rates are looked up rather than banked in advance.
   */
  productionPerCounty: number;
}

export const TIERS: Record<SettlementTier, TierProfile> = {
  village: {
    displayName: 'Village',
    populationCap: 900,
    growthRate: 0.0055,
    taxPerHead: 0.00034,
    upgradeCost: 0,
    upgradeTicks: 0,
    levyShare: 0.12,
    ironPerCounty: 0.015,
    productionPerCounty: 1,
  },
  town: {
    displayName: 'Town',
    populationCap: 2600,
    growthRate: 0.0028,
    taxPerHead: 0.00038,
    upgradeCost: 220,
    upgradeTicks: 3 * TICKS_PER_TURN,
    levyShare: 0.14,
    ironPerCounty: 0.028,
    productionPerCounty: 1.6,
  },
  city: {
    displayName: 'City',
    populationCap: 7000,
    growthRate: 0.0014,
    taxPerHead: 0.0004,
    upgradeCost: 640,
    upgradeTicks: 5 * TICKS_PER_TURN,
    levyShare: 0.16,
    ironPerCounty: 0.045,
    productionPerCounty: 2.4,
  },
};

export interface Settlement {
  tier: SettlementTier;
  population: number;
  /** A name the crown chose for it, overriding the county's own map name — see `renameSettlement`. */
  name?: string;
}

/** How long a crown may rename a settlement to — enough for a real name, not an essay. */
export const SETTLEMENT_NAME_MAX_LENGTH = 24;

export interface Castle {
  /** Men holding the walls. A siege grinds this down. */
  garrison: number;
  /**
   * The garrison the castle was built with — what it recovers back toward,
   * a share every turn, once a siege is lifted. Absent on a slighted castle
   * (one taken by storm), which has no garrison left to rebuild.
   */
  fullGarrison?: number;
  /** Gold per tick to keep the garrison fed and the walls sound. */
  upkeep: number;
}

/** Cost and standing profile of a castle. Gold alone, like every other building. */
export const CASTLE_BUILD_COST = 260;
export const CASTLE_GARRISON = 220;
export const CASTLE_UPKEEP_PER_TICK = 0.12;

/** Share of a castle's full garrison it recovers at the end of each turn with no enemy at the walls — full again in four turns. */
export const CASTLE_RECOVERY_PER_TURN = 0.25;

/** What it costs a settlement to send out a band of colonists. */
export const SETTLER_GOLD_COST = 120;
export const SETTLER_POPULATION_COST = 60;

/** What it costs a settlement to send out a Worker. */
export const WORKER_GOLD_COST = 90;
export const WORKER_POPULATION_COST = 40;

/** Work a Worker has to put in to finish an improvement — same units a muster's cost is measured in. */
export const WORKER_IMPROVEMENT_WORK = 180;

/**
 * What a Worker raises on a tract of open land. Which one is decided by the
 * ground itself (see `improvementKindFor`): a Farm on fertile wheat land, a
 * Mine in the highlands, a Lumber Yard on ordinary plains and woodland.
 */
export type ImprovementKind = 'farm' | 'mine' | 'lumber';

export const IMPROVEMENT_NAME: Record<ImprovementKind, string> = {
  farm: 'Farm',
  mine: 'Mine',
  lumber: 'Lumber Yard',
};

/** The improvement a Worker raises on ground like this. */
export function improvementKindFor(terrain: string | undefined, resource: string | undefined): ImprovementKind {
  if (resource === 'wheat') return 'farm';
  if (terrain === 'highland') return 'mine';
  return 'lumber';
}

/**
 * What each improvement adds, once finished. A Farm adds to the tract's own
 * rural income and a Mine to its iron. A Lumber Yard pays out somewhere else:
 * timber for the settlements beside it, +25% Production in each of the
 * crown's settlements that borders it — so where one goes is a real choice.
 * A settlement raises its own output a different way — see `Buildings.ts`.
 */
export const FARM_INCOME_BONUS = 0.8;
export const MINE_IRON_BONUS = 0.8;
export const LUMBER_PRODUCTION_BONUS = 0.25;

export interface CountyState {
  id: number;
  owner: PlayerId;
  settlement?: Settlement;
  castle?: Castle;
  /** Ticks an enemy army has been camped outside the walls. */
  siegeProgress: number;
  /**
   * Whether a Worker has raised this tract's own rural output. Only ever set
   * on land with no settlement — a Worker never improves a settlement; see
   * `buildings` for how a settlement raises its own output instead.
   */
  improved?: boolean;
  /** Which kind of improvement a Worker raised here — set together with `improved`. */
  improvementKind?: ImprovementKind;
  /** Buildings this settlement has finished raising for itself — see `Buildings.ts`. */
  buildings?: Set<string>;
  /** The wonder finished here, if any — permanent, even if the county later changes hands. */
  monumentBuilt?: string;
  /**
   * Land taken by force stays restless for a while, and may rise against an
   * overstretched conqueror — see `RealmSimulation.stirUnrest`.
   */
  unrest?: { formerOwner: PlayerId; until: number };
}

export interface Kingdom {
  id: PlayerId;
  name: string;
  color: number;
  gold: number;
  /** Stockpiles of everything besides gold — see `ResourceType`. */
  resources: Record<ResourceType, number>;
  /** Counties held, kept in step with county ownership. */
  countyCount: number;
  /** Wonders this crown has finished — see `Monuments.ts`. Kept even if the county holding one is later lost. */
  builtMonuments: Set<string>;
  /**
   * The coronation under way, if any — see `Victory.ts`. `seat` is the City
   * it is being prepared in; `progress` is in ticks.
   */
  coronation?: { seat: number; progress: number };
  /** The tick before which this crown may not begin another coronation, after one was stopped. */
  coronationBarredUntil?: number;
}

/** Gold a crown starts its reign with. */
export const STARTING_GOLD = 250;

export function createKingdom(id: PlayerId, name: string, color: number, gold = STARTING_GOLD): Kingdom {
  return {
    id,
    name,
    color,
    gold,
    countyCount: 0,
    resources: { iron: 0 },
    builtMonuments: new Set(),
  };
}

/** Total people across a kingdom's settlements — its levy pool and its tax base. */
/**
 * Whether a settlement of `tier` is at least `needed` — what unlocks units,
 * buildings and wonders. No settlement at all is never enough.
 */
export function tierAtLeast(tier: SettlementTier | undefined, needed: SettlementTier): boolean {
  return tier !== undefined && TIER_ORDER.indexOf(tier) >= TIER_ORDER.indexOf(needed);
}

export function nextTier(tier: SettlementTier): SettlementTier | undefined {
  const index = TIER_ORDER.indexOf(tier);
  return TIER_ORDER[index + 1];
}
