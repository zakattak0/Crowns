import type { PlayerId } from '../Game';
import { Era } from './Technology';

export const UNCLAIMED = -1;

/**
 * The kingdom's stockpiles besides gold: Research, spent on the tech tree,
 * and Iron, the first of what eras will add more of — a strategic material
 * mined rather than taxed, that only a handful of elite unit types need at
 * all. Deliberately not a shelf of building-material resources: buildings
 * and settlements run on gold alone, so this stays the answer to "what makes
 * one army different to raise from another," not another thing to budget for
 * every village.
 */
export const ResourceType = {
  Research: 'research',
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
  /** Research per head per tick — larger settlements support more scholars. */
  researchPerHead: number;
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
    taxPerHead: 0.00034,
    upgradeCost: 0,
    levyShare: 0.12,
    researchPerHead: 0.00004,
    ironPerCounty: 0.015,
    productionPerCounty: 1,
  },
  town: {
    displayName: 'Town',
    populationCap: 2600,
    taxPerHead: 0.00044,
    upgradeCost: 220,
    levyShare: 0.14,
    researchPerHead: 0.00008,
    ironPerCounty: 0.028,
    productionPerCounty: 1.6,
  },
  city: {
    displayName: 'City',
    populationCap: 7000,
    taxPerHead: 0.00056,
    upgradeCost: 640,
    levyShare: 0.16,
    researchPerHead: 0.00014,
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
 * What a Worker's improvement adds to a tract of raw land's own rural
 * income or iron, once finished — never both from the one improvement.
 * Which it adds depends on what's actually there: a Farm on ground the map
 * marks as fertile (see `CountyResource.Wheat`), a Mine on anything else. A
 * settlement raises its own output a different way — see `Buildings.ts`.
 */
export const FARM_INCOME_BONUS = 0.8;
export const MINE_IRON_BONUS = 0.8;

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
  improvementKind?: 'farm' | 'mine';
  /** Buildings this settlement has finished raising for itself — see `Buildings.ts`. */
  buildings?: Set<string>;
  /** The wonder finished here, if any — permanent, even if the county later changes hands. */
  monumentBuilt?: string;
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
  /** Every crown starts Ancient and researches its own way forward — see `Technology.ts`. */
  era: Era;
  researchedTechs: Set<string>;
  /** The one tech currently being aimed at — its cost is drawn from the Research stockpile as that accumulates. */
  currentResearch?: string;
  /** Wonders this crown has finished — see `Monuments.ts`. Kept even if the county holding one is later lost. */
  builtMonuments: Set<string>;
}

export function createKingdom(id: PlayerId, name: string, color: number, gold = 120): Kingdom {
  return {
    id,
    name,
    color,
    gold,
    countyCount: 0,
    resources: { research: 0, iron: 0 },
    era: Era.Ancient,
    researchedTechs: new Set(),
    builtMonuments: new Set(),
  };
}

/** Total people across a kingdom's settlements — its levy pool and its tax base. */
export function nextTier(tier: SettlementTier): SettlementTier | undefined {
  const index = TIER_ORDER.indexOf(tier);
  return TIER_ORDER[index + 1];
}
