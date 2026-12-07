import { Diplomacy } from '../diplomacy/Diplomacy';
import type { PlayerId } from '../Game';
import { PseudoRandom } from '../PseudoRandom';
import { PERSONALITY_ARCHETYPES, randomPersonality, type PersonalityArchetype } from '../ai/Personality';
import { Armies, MAX_STACK, MIN_HOST, type Army, type ArmyArrival } from './Armies';
import { findBuilding } from './Buildings';
import { findCountyPath } from './CountyPath';
import type { CountyMap } from './CountyMap';
import {
  CASTLE_GARRISON,
  CASTLE_BUILD_COST,
  CASTLE_RECOVERY_PER_TURN,
  CASTLE_UPKEEP_PER_TICK,
  createKingdom,
  nextTier,
  type ResourceType,
  SETTLEMENT_NAME_MAX_LENGTH,
  SettlementTier,
  SETTLER_GOLD_COST,
  SETTLER_POPULATION_COST,
  TIERS,
  tierAtLeast,
  UNCLAIMED,
  WORKER_GOLD_COST,
  WORKER_IMPROVEMENT_WORK,
  WORKER_POPULATION_COST,
  UPGRADE_FULLNESS,
  type CountyState,
  upgradeCost,
  improvementKindFor,
  type ImprovementKind,
  type Kingdom,
} from './Realm';
import {
  collectIncome,
  drawLevy,
  landResourceOf,
  levyAvailable,
  lumberYardsBeside,
  productionRate,
} from './RealmEconomy';
import { findMonument, monumentCastleGarrisonBonus } from './Monuments';
import { Musters, type Muster } from './Musters';
import { RESTLESS_TICKS, REVOLT_QUELLED_BY, revoltChance } from './Unrest';
import {
  CORONATION_ALARM,
  CORONATION_ENABLED,
  CORONATION_GOLD,
  CORONATION_RETRY_TICKS,
  CORONATION_MILESTONES,
  CORONATION_OPEN_WAR,
  CORONATION_TICKS,
  DOMINATION_SHARE,
  REIGN_TICKS,
  REIGN_WARNINGS_MONTHS,
  reignLeader,
  type VictoryReason,
} from './Victory';
import {
  ColonistRole,
  Settlers,
  settlerTrainTicks,
  SettlerTrainingQueue,
  workerTrainTicks,
  type Settler,
  type SettlerTraining,
} from './Settlers';
import { RealmState } from './RealmState';
import type { RealmUpdate } from './RealmUpdate';
import { RealmAI } from './RealmAI';
import { monthlyAttrition, supplyLimit } from './Supply';
import { TICKS_PER_TURN } from './Turns';
import {
  extraResourceCost,
  levyGoldCost,
  normalizeComposition,
  scaleComposition,
  totalOf,
  UNIT_STATS,
  unitAvailableAt,
  unitRequirement,
  type Composition,
} from './UnitTypes';
import { CLAIM_CASUALTY_RATE, fightRoadBattle, resolveWarfare, type BattleOutcome } from './Warfare';
import type { Standing } from './RealmEvents';

/** One crown's record over the whole reign — see `RealmSimulation.chronicleOf`. */
interface Chronicle {
  conquered: number;
  lost: number;
  menLost: number;
  menKilled: number;
  peakCounties: number;
  fellAt?: number;
}

/**
 * Ticks a war must run before either side may sue for peace. Without it a
 * crown can be talked out of a war it declared seconds ago, which reads as
 * the game undoing your decision for you.
 */
export const MIN_WAR_TICKS = 12 * TICKS_PER_TURN;

/** Ticks a peace offer stands before it is withdrawn unanswered. */
export const PEACE_OFFER_TICKS = 480;

/** A standing offer of terms, waiting on the other crown to answer. */
interface PeaceOffer {
  from: PlayerId;
  to: PlayerId;
  expiresAtTick: number;
}

/** Offers are directed — who asked whom — so both sides can have one out. */
function offerKey(from: PlayerId, to: PlayerId): string {
  return `${from}>${to}`;
}

/**
 * Smallest levy worth raising. Low enough that the village a kingdom starts
 * with can call up a warband on the first day — a crown that has to sit and
 * wait before it may do anything at all just reads as a broken button.
 */
export const MIN_LEVY = 20;

/** People in a crown's first village. */
export const STARTING_POPULATION = 500;

export interface KingdomSetup {
  id: PlayerId;
  name: string;
  color: number;
  /** County the kingdom is founded in; it starts with a village there. */
  homeCounty: number;
}

export interface AIKingdomSetup extends KingdomSetup {
  seed: number;
  archetype?: PersonalityArchetype;
}

/** A Worker's improvement under way on a tract of raw land. */
interface ImprovementWork {
  workerId: number;
  countyId: number;
  ownerId: PlayerId;
  kind: ImprovementKind;
  ticksRemaining: number;
  totalTicks: number;
}

/** A wonder under construction — see `Monuments.ts`. */
interface MonumentWork {
  countyId: number;
  ownerId: PlayerId;
  monumentId: string;
  ticksRemaining: number;
  totalTicks: number;
}

/** A settlement's own building under construction — see `Buildings.ts`. */
interface BuildingWork {
  countyId: number;
  ownerId: PlayerId;
  buildingId: string;
  ticksRemaining: number;
  totalTicks: number;
}

/** A settlement being raised a tier — paid for, under way, and not done until its time is up. */
interface UpgradeWork {
  countyId: number;
  ownerId: PlayerId;
  target: SettlementTier;
  ticksRemaining: number;
  totalTicks: number;
}

/**
 * A tick of the medieval game: settlements grow and pay tax, armies march,
 * battles and sieges resolve, and counties change hands. Framework-agnostic —
 * the worker just calls step().
 */
/**
 * Raises a fresh village. The settlement takes the ground over outright: a
 * Worker's old Farm or Mine is cleared away, and whatever the land itself
 * offered — the wheat a Farm would have drawn on — is built over for good
 * (see `landResourceOf`). Settling fertile ground is a trade, not a bonus.
 */
function raiseVillage(county: CountyState): void {
  county.settlement = { tier: SettlementTier.Village, population: 90 };
  county.improved = undefined;
  county.improvementKind = undefined;
}

/**
 * A host breaking away from an enemy is cut at as it goes: what the enemy
 * would kill over this many ticks of battle (see `KILL_RATE_WINNING` in
 * Warfare.ts), and never more than this share of the retreating host.
 */
const PURSUIT_KILLS_PER_MAN = 0.035 * 6;
const PURSUIT_MAX_SHARE = 0.4;

/** A host marching out of a county is still catchable there until it is this far down the road. */
const CAUGHT_LEAVING_FRACTION = 0.5;

/**
 * How long a crown must wait after suing another for peace before it may
 * sue that crown again — six months, whatever the answer was. Without it, a
 * losing crown could put an offer to its enemy every few days and keep the
 * war stalled on paperwork.
 */
export const PEACE_SUIT_COOLDOWN_TICKS = 6 * TICKS_PER_TURN;

export class RealmSimulation {
  readonly state: RealmState;
  readonly armies = new Armies();
  readonly musters = new Musters();
  readonly settlers = new Settlers();
  readonly settlerTraining = new SettlerTrainingQueue();
  readonly diplomacy = new Diplomacy();
  private readonly random: PseudoRandom;
  private readonly eliminated = new Set<PlayerId>();
  private readonly rulers: RealmAI[] = [];
  /** Announcements raised by orders between ticks, flushed on the next step. */
  private pending: RealmUpdate[] = [];
  /** Peace offers on the table, keyed by who offered them to whom. */
  private readonly offers = new Map<string, PeaceOffer>();
  /** When each crown last sued each other crown for peace — see `PEACE_SUIT_COOLDOWN_TICKS`. */
  private readonly lastSuedAt = new Map<string, number>();
  /** A Worker's improvement under way, keyed by the county it's raising. */
  private readonly improvements = new Map<number, ImprovementWork>();
  /** A wonder under construction, keyed by the county raising it. */
  private readonly monumentsInProgress = new Map<number, MonumentWork>();
  /** A settlement's own building under construction, keyed by its county. */
  private readonly buildingsInProgress = new Map<number, BuildingWork>();
  private readonly upgradesInProgress = new Map<number, UpgradeWork>();
  /** Men each crown has lost to hunger in each county so far this month, keyed `owner:county`. */
  private readonly starvedThisMonth = new Map<string, number>();
  /** Where each host a fight stopped short was bound — picked back up if it wins. */
  private readonly suspendedMarches = new Map<number, number>();
  private tick = 0;
  private gameOverAnnounced = false;
  /** Each crown's record over the whole reign, for the end screen — see `chronicleOf`. */
  private readonly chronicle = new Map<PlayerId, Chronicle>();
  /** Hosts fighting on a road: each to the host it's fighting, and the county the fight is reported at — see `fightOnTheRoad`. */
  private readonly roadClashes = new Map<number, { enemy: number; at: number }>();
  /** Counties anyone could ever hold — the measure of domination (see `DOMINATION_SHARE`). */
  private readonly openCounties: number;
  /** Whether the rulers have made their decisions for turn one yet — see `thinkAll`. */
  private openingDecided = false;

  constructor(map: CountyMap, seed = 1337) {
    this.state = new RealmState(map);
    this.random = new PseudoRandom(seed);
    this.openCounties = Math.max(1, map.counties.filter((c) => c.terrain !== 'mountain').length);
  }

  get currentTick(): number {
    return this.tick;
  }

  /**
   * Hands back whatever an order just announced, without advancing a single
   * tick. Orders take effect the instant they're given (that was already
   * true), but now that ticks only run on End Turn, "took effect" has to be
   * reported the instant it happens too — gold spent, colonists drawn, a
   * muster appearing — or the player sees nothing change until they end a
   * turn they haven't actually done anything in yet.
   */
  flushPending(): RealmUpdate[] {
    const updates = this.pending;
    this.pending = [];
    return updates;
  }

  /**
   * Reports the world exactly as founding left it, before a single tick has
   * run. Without this, choosing a seat leaves the map blank until the first
   * End Turn — the player's own new village, and every rival's, exist in the
   * simulation but are never announced anywhere, which reads as the game
   * being broken rather than simply not yet advanced.
   */
  announceInitialState(): RealmUpdate[] {
    // The rulers make their opening decisions now, before the player can
    // give any orders of their own — the same as every later turn.
    if (!this.openingDecided) this.thinkAll();
    const updates = this.flushPending();
    for (const kingdom of this.state.kingdoms.values()) {
      updates.push({
        type: 'realm-stats',
        playerId: kingdom.id,
        gold: kingdom.gold,
        income: 0,
        taxes: 0,
        upkeep: 0,
        population: this.state.populationOf(kingdom.id),
        countyCount: kingdom.countyCount,
        settlementCount: this.state.settlementCount(kingdom.id),
        levyAvailable: levyAvailable(this.state, kingdom.id),
        menInField: 0,
        iron: kingdom.resources.iron,
        builtMonuments: [...kingdom.builtMonuments],
      });
    }
    return updates;
  }

  /** Founds a kingdom: it takes its home county and raises a village there. */
  foundKingdom(setup: KingdomSetup): void {
    const kingdom = createKingdom(setup.id, setup.name, setup.color);
    this.state.addKingdom(kingdom);
    this.state.setOwner(setup.homeCounty, setup.id);

    const county = this.state.county(setup.homeCounty);
    if (county) county.settlement = { tier: SettlementTier.Village, population: STARTING_POPULATION };

    // The founding has to be announced, or the map never learns the crown
    // exists and the county shows as unclaimed.
    this.pending.push({ type: 'county-owner-changed', countyId: setup.homeCounty, owner: setup.id });
    this.announceCounty(setup.homeCounty);
  }

  /** Reports whatever now stands in a county: its settlement (or its raw land) and its walls. */
  private announceCounty(countyId: number): void {
    const county = this.state.county(countyId);
    if (!county) return;

    if (county.settlement) {
      this.pending.push({
        type: 'settlement-changed',
        countyId,
        tier: county.settlement.tier,
        population: county.settlement.population,
        buildings: [...(county.buildings ?? [])],
        name: county.settlement.name,
        monumentBuilt: county.monumentBuilt,
      });
    } else {
      this.pending.push({
        type: 'rural-changed',
        countyId,
        improved: county.improved ?? false,
        kind: county.improvementKind,
      });
    }
    this.pending.push({
      type: 'castle-changed',
      countyId,
      garrison: county.castle?.garrison ?? 0,
      standing: (county.castle?.garrison ?? 0) > 0,
    });
  }

  /**
   * Reports a crown's treasury the instant an order spends out of it. Without
   * this, the gold (or Iron) shown on screen is only ever as
   * fresh as the last tick — fine for one order at a time, but a second order
   * given right after the first would be judged against money that already
   * isn't there, and refused for a reason the number on screen flatly denies.
   */
  private announceTreasury(playerId: PlayerId): void {
    const kingdom = this.state.kingdoms.get(playerId);
    if (!kingdom) return;
    this.pending.push({
      type: 'treasury-changed',
      playerId,
      gold: kingdom.gold,
      iron: kingdom.resources.iron,
    });
  }

  /** Founds a rival crown, run by its own ruler. */
  foundAIKingdom(setup: AIKingdomSetup): void {
    this.foundKingdom(setup);
    const personality = setup.archetype
      ? PERSONALITY_ARCHETYPES[setup.archetype]
      : randomPersonality(new PseudoRandom(setup.seed)).personality;
    this.rulers.push(new RealmAI(setup.id, personality, setup.seed));
  }

  // --- Orders ------------------------------------------------------------

  /** Raises or upgrades the settlement in a county the kingdom holds. */
  upgradeSettlement(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'That county is not yours.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (!county.settlement) return 'There is nothing here to raise up.';

    const target = nextTier(county.settlement.tier);
    if (!target) return 'A city is as large as a settlement grows.';
    if (this.upgradesInProgress.has(countyId)) return `It is already growing into a ${TIERS[target].displayName.toLowerCase()}.`;

    const needed = Math.ceil(TIERS[county.settlement.tier].populationCap * UPGRADE_FULLNESS);
    if (county.settlement.population < needed) {
      return `It has to outgrow itself first — ${needed.toLocaleString()} people needed.`;
    }
    const cost = upgradeCost(target, this.state.settlementsAtLeast(playerId, target));
    if (kingdom.gold < cost) return `Not enough gold — that costs ${cost}.`;

    kingdom.gold -= cost;
    const work: UpgradeWork = {
      countyId,
      ownerId: playerId,
      target,
      ticksRemaining: TIERS[target].upgradeTicks,
      totalTicks: TIERS[target].upgradeTicks,
    };
    this.upgradesInProgress.set(countyId, work);
    this.pending.push({ type: 'upgrade-changed', ...work });
    this.announceTreasury(playerId);
    return undefined;
  }

  hasUpgradeInProgress(countyId: number): boolean {
    return this.upgradesInProgress.has(countyId);
  }

  /**
   * Founds a village. No gold changes hands either way, whether the ground
   * is already the crown's (typically won by conquest) or unclaimed — a
   * Settler is the whole cost of founding, spent training it and spent again
   * the moment the village is raised. See `settlerTrainTicks` for the thing
   * that actually throttles how fast a crown can do this.
   */
  foundVillage(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.settlement) return 'This county already has a settlement.';

    const settler = this.settlers.in(countyId).find((s) => s.ownerId === playerId && s.role === ColonistRole.Settler);

    const crowded = this.state.neighbouringSettlement(countyId);
    const tooClose =
      crowded === undefined
        ? undefined
        : `Too close to ${this.countyName(crowded)} — a village needs open land between it and any other settlement.`;

    if (county.owner === playerId) {
      if (!settler) return 'A settler must stand here before a village can be raised.';
      if (tooClose) return tooClose;

      this.settlers.remove(settler.id);
      this.pending.push({ type: 'settler-disbanded', settlerId: settler.id });
      raiseVillage(county);
      this.announceCounty(countyId);
      return undefined;
    }

    if (county.owner !== UNCLAIMED) return 'That county is not yours.';
    if (!settler) return 'Unclaimed land needs a settler standing on it before a village can be raised there.';
    if (tooClose) return tooClose;

    this.settlers.remove(settler.id);
    this.pending.push({ type: 'settler-disbanded', settlerId: settler.id });
    this.state.setOwner(countyId, playerId);
    this.pending.push({ type: 'county-owner-changed', countyId, owner: playerId });
    raiseVillage(county);
    this.announceCounty(countyId);
    return undefined;
  }

  /**
   * Trains a settler in a county's own settlement: gold and colonists both
   * spent up front, the settler itself only appearing once training finishes
   * — exactly the same shape as raising a levy, because sending people out to
   * found a new home is every bit as much a commitment as sending them to war.
   */
  trainSettler(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'You can only train settlers in your own lands.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (!county.settlement) return 'There is no settlement here to draw colonists from.';
    if (kingdom.gold < SETTLER_GOLD_COST) return `Not enough gold — a settler costs ${SETTLER_GOLD_COST}.`;
    if (county.settlement.population < SETTLER_POPULATION_COST) {
      return 'Not enough people here to send out as settlers.';
    }

    kingdom.gold -= SETTLER_GOLD_COST;
    county.settlement.population -= SETTLER_POPULATION_COST;
    const settlersOut =
      this.settlers.of(playerId).filter((s) => s.role === ColonistRole.Settler).length +
      this.settlerTraining.all().filter((t) => t.ownerId === playerId && t.role === ColonistRole.Settler).length;
    const ticks = settlerTrainTicks(this.state.settlementCount(playerId), settlersOut);
    const training = this.settlerTraining.begin(playerId, countyId, ColonistRole.Settler, ticks);
    this.pending.push({ type: 'settler-training-changed', ...settlerTrainingFields(training) });
    this.announceCounty(countyId);
    this.announceTreasury(playerId);
    return undefined;
  }

  /**
   * Trains a Worker: cheaper and faster than a Settler, and — unlike a
   * Settler — trains at the settlement's own Production rate, since it is
   * ordinary labour being readied rather than a whole colonizing venture.
   */
  trainWorker(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'You can only train workers in your own lands.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (!county.settlement) return 'There is no settlement here to draw a worker from.';
    if (kingdom.gold < WORKER_GOLD_COST) return `Not enough gold — a worker costs ${WORKER_GOLD_COST}.`;
    if (county.settlement.population < WORKER_POPULATION_COST) {
      return 'Not enough people here to spare as a worker.';
    }

    kingdom.gold -= WORKER_GOLD_COST;
    county.settlement.population -= WORKER_POPULATION_COST;
    const ticks = workerTrainTicks(productionRate(county, lumberYardsBeside(this.state, countyId)));
    const training = this.settlerTraining.begin(playerId, countyId, ColonistRole.Worker, ticks);
    this.pending.push({ type: 'settler-training-changed', ...settlerTrainingFields(training) });
    this.announceCounty(countyId);
    this.announceTreasury(playerId);
    return undefined;
  }

  /**
   * Sets a Worker to raising a tract of raw land's own rural output — open
   * ground only; a settlement raises its own output through `buildBuilding`
   * instead, never through a Worker. Takes several turns, during which the
   * Worker stays put; once finished the Worker is free to walk off and
   * improve somewhere else — it is never spent, unlike a Settler. Which kind
   * of improvement comes of it isn't a choice: a Farm on ground the map
   * marks as fertile, a Mine on anything else.
   */
  buildImprovement(playerId: PlayerId, workerId: number, countyId: number): string | undefined {
    const worker = this.settlers.get(workerId);
    if (!worker || worker.ownerId !== playerId || worker.role !== ColonistRole.Worker) return 'No such worker.';
    if (worker.marchingTo !== undefined || worker.countyId !== countyId) return 'The worker must be standing here.';

    const owner = this.state.ownerOf(countyId);
    if (owner !== playerId && owner !== UNCLAIMED) return 'You can only improve your own land.';

    const county = this.state.county(countyId);
    if (!county) return 'No such county.';
    if (county.settlement) return 'Workers only improve open land — a settlement raises its own buildings instead.';
    if (county.improved) return 'This county is already improved.';
    if (this.improvements.has(countyId)) return 'Something is already improving this county.';

    // Raising a Farm or Mine here is itself a claim to the land, the same
    // as founding a village is — there's no one else's ground to take, just
    // empty country nobody has put to use yet.
    if (owner === UNCLAIMED) {
      this.state.setOwner(countyId, playerId);
      this.pending.push({ type: 'county-owner-changed', countyId, owner: playerId });
    }

    const kind = improvementKindFor(this.state.map.info(countyId)?.terrain, landResourceOf(this.state, countyId));
    const ticks = Math.max(6, Math.round(WORKER_IMPROVEMENT_WORK / Math.max(0.01, productionRate(county))));
    this.improvements.set(countyId, { workerId, countyId, ownerId: playerId, kind, ticksRemaining: ticks, totalTicks: ticks });
    this.pending.push({
      type: 'improvement-changed',
      countyId,
      ownerId: playerId,
      kind,
      ticksRemaining: ticks,
      totalTicks: ticks,
    });
    return undefined;
  }

  /**
   * Raises one of a settlement's own buildings — gold alone, no Worker sent
   * for or walked over, since the settlement already has people of its own
   * to put to the work. Gated by the settlement's size the same way a wonder is, but unlike a
   * wonder there's nothing to race: any number of a crown's settlements, and
   * any number of crowns, may each raise their own copy of the same one.
   */
  buildBuilding(playerId: PlayerId, countyId: number, buildingId: string): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'You can only build in your own lands.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (!county.settlement) return 'A building needs a settlement to rise in.';

    const building = findBuilding(buildingId);
    if (!building) return 'No such building.';
    if (!tierAtLeast(county.settlement.tier, building.tier)) {
      return `${building.name} needs a ${TIERS[building.tier].displayName} or bigger.`;
    }
    if (county.buildings?.has(building.id)) return `${building.name} already stands here.`;
    if (this.buildingsInProgress.has(countyId)) return 'Something is already being raised here.';
    if (kingdom.gold < building.goldCost) return `Not enough gold — ${building.name} costs ${building.goldCost}.`;

    kingdom.gold -= building.goldCost;
    const work: BuildingWork = {
      countyId,
      ownerId: playerId,
      buildingId: building.id,
      ticksRemaining: building.buildTicks,
      totalTicks: building.buildTicks,
    };
    this.buildingsInProgress.set(countyId, work);
    this.pending.push({ type: 'building-changed', ...buildingWorkFields(work) });
    this.announceTreasury(playerId);
    return undefined;
  }

  /**
   * Breaks ground on a wonder. The gold is spent up front —
   * racing for one and losing is meant to sting — and only one crown in the
   * world may ever finish any given wonder; the race itself is the whole
   * point of building one at all rather than something cheaper.
   */
  buildMonument(playerId: PlayerId, countyId: number, monumentId: string): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'You can only raise a wonder in your own lands.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (!county.settlement) return 'A wonder needs a settlement to rise from.';
    if (county.monumentBuilt) return 'This county already holds a wonder.';
    if (this.monumentsInProgress.has(countyId)) return 'Something is already being raised here.';

    const monument = findMonument(monumentId);
    if (!monument) return 'No such wonder.';
    if (this.state.monumentsBuilt.has(monument.id)) return `${monument.name} has already been raised, elsewhere.`;
    if (kingdom.builtMonuments.has(monument.id)) return `You have already raised ${monument.name}.`;
    if (!tierAtLeast(county.settlement.tier, monument.tier)) {
      return `${monument.name} needs a ${TIERS[monument.tier].displayName} or bigger to rise in.`;
    }
    if (kingdom.gold < monument.goldCost) return `Not enough gold — ${monument.name} costs ${monument.goldCost}.`;

    kingdom.gold -= monument.goldCost;
    const work: MonumentWork = {
      countyId,
      ownerId: playerId,
      monumentId: monument.id,
      ticksRemaining: monument.buildTicks,
      totalTicks: monument.buildTicks,
    };
    this.monumentsInProgress.set(countyId, work);
    this.pending.push({ type: 'monument-changed', ...monumentWorkFields(work) });
    this.announceTreasury(playerId);
    return undefined;
  }

  /** The full picture of an army's position and road, as shown to the client. */
  private armyMovedUpdate(army: Army): RealmUpdate {
    return {
      type: 'army-moved',
      armyId: army.id,
      ownerId: army.ownerId,
      countyId: army.countyId,
      marchingTo: army.marchingTo,
      fraction: this.armies.marchFraction(army),
      men: army.men,
      route: army.route,
      composition: army.composition,
    };
  }

  /** The full picture of a settler's position and road, as shown to the client. */
  private settlerMovedUpdate(settler: Settler): RealmUpdate {
    return {
      type: 'settler-moved',
      settlerId: settler.id,
      ownerId: settler.ownerId,
      role: settler.role,
      countyId: settler.countyId,
      marchingTo: settler.marchingTo,
      fraction: this.settlers.marchFraction(settler),
      route: settler.route,
    };
  }

  /** Sends a settler or worker toward a county, the same way an army marches — pathfinding included. */
  moveSettler(playerId: PlayerId, settlerId: number, target: number): string | undefined {
    const settler = this.settlers.get(settlerId);
    if (!settler || settler.ownerId !== playerId) return 'No such settler.';

    if (!this.canEnter(playerId, target)) {
      const owner = this.state.ownerOf(target);
      const blocked = this.diplomacy.attackBlockedReason(playerId, owner);
      return blocked ?? 'You are not at war with them — declare war first.';
    }

    const origin = settler.marchingTo ?? settler.countyId;
    if (origin === target) {
      if (settler.marchingTo !== undefined) this.settlers.halt(settlerId);
      this.pending.push(this.settlerMovedUpdate(settler));
      return undefined;
    }

    const route = this.routeFor(playerId, origin, target);
    if (!route) return 'No road leads there — the way is barred.';

    if (settler.marchingTo !== undefined) {
      this.settlers.reroute(settlerId, route);
    } else if (!this.settlers.orderRoute(this.state.map, settlerId, route)) {
      return 'It cannot reach that county.';
    }
    // The road just plotted has to be shown the instant it's ordered, not
    // held back until the player next ends the turn — otherwise there is
    // nothing on the map to say the order was even heard.
    this.pending.push(this.settlerMovedUpdate(settler));
    return undefined;
  }

  /** Calls a settler or worker off the road; it stops at the end of the leg it is walking. */
  haltSettler(playerId: PlayerId, settlerId: number): void {
    const settler = this.settlers.get(settlerId);
    if (!settler || settler.ownerId !== playerId) return;
    this.settlers.halt(settlerId);
    this.pending.push(this.settlerMovedUpdate(settler));
  }

  disbandSettler(playerId: PlayerId, settlerId: number): void {
    const settler = this.settlers.get(settlerId);
    if (!settler || settler.ownerId !== playerId) return;
    this.settlers.remove(settlerId);
    this.pending.push({ type: 'settler-disbanded', settlerId });
  }

  /**
   * Gives a settlement a name of the crown's own choosing, overriding the
   * county's own map name wherever it's shown. Purely cosmetic — nothing
   * else about the county changes, and losing it doesn't un-name it either,
   * the same way a conquered county keeps whatever improvements stand on it.
   */
  renameSettlement(playerId: PlayerId, countyId: number, name: string): string | undefined {
    const county = this.state.county(countyId);
    if (!county || county.owner !== playerId) return 'You can only rename your own settlements.';
    if (!county.settlement) return 'There is no settlement here to rename.';

    const trimmed = name.trim();
    if (trimmed.length === 0) return 'A settlement needs a name.';
    if (trimmed.length > SETTLEMENT_NAME_MAX_LENGTH) return `Keep it to ${SETTLEMENT_NAME_MAX_LENGTH} characters or fewer.`;

    county.settlement.name = trimmed;
    this.announceCounty(countyId);
    return undefined;
  }

  /**
   * Hands a kingdom resources out of nowhere — a developer's cheat, not
   * something any real order can do. Only ever reachable through the pause
   * menu's own debug section, gated the same way fog-off is.
   */
  debugGrant(playerId: PlayerId, amounts: { gold?: number; iron?: number }): void {
    const kingdom = this.state.kingdoms.get(playerId);
    if (!kingdom) return;
    // Every real order is already trusted at the playerId it names, same as
    // this one — but unlike a real order, nothing here is paid for or
    // otherwise bounded, so a negative amount has to be refused explicitly
    // rather than relying on some other check to catch it incidentally.
    if (amounts.gold !== undefined && amounts.gold > 0) kingdom.gold += amounts.gold;
    if (amounts.iron !== undefined && amounts.iron > 0) kingdom.resources.iron += amounts.iron;
    this.announceTreasury(playerId);
  }

  buildCastle(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'That county is not yours.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (county.castle && county.castle.garrison > 0) return 'A castle already stands here.';
    const worker = this.idleWorkerIn(countyId, playerId);
    if (!worker) return 'A worker must stand here to raise the walls.';
    if (kingdom.gold < CASTLE_BUILD_COST) return `Not enough gold — a castle costs ${CASTLE_BUILD_COST}.`;

    kingdom.gold -= CASTLE_BUILD_COST;
    // The worker who raises the walls stays on as part of them — spent the
    // way a settler is spent founding a village.
    this.settlers.remove(worker.id);
    this.pending.push({ type: 'settler-disbanded', settlerId: worker.id });
    // The Grand Cathedral (or whatever else raises a fresh castle's
    // garrison) applies once, at the moment of building — a castle already
    // standing doesn't retroactively thicken its walls.
    const garrisonMultiplier = 1 + monumentCastleGarrisonBonus(kingdom.builtMonuments);
    const garrison = Math.round(CASTLE_GARRISON * garrisonMultiplier);
    county.castle = { garrison, fullGarrison: garrison, upkeep: CASTLE_UPKEEP_PER_TICK };
    this.announceCounty(countyId);
    this.announceTreasury(playerId);
    return undefined;
  }

  /**
   * Calls up a levy in a county, taking men out of the kingdom's population.
   * `requested` may be a plain number (a levy of all Infantry, as ever) or a
   * composition — allocating some of it to Cavalry, Archers or Catapults.
   * Cavalry and Catapults cost far more gold, and Iron besides, and only a
   * big enough settlement can muster them (see `unitAvailableAt`).
   */
  raiseArmy(playerId: PlayerId, countyId: number, requested: number | Partial<Composition>): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'You can only raise men in your own lands.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (!county.settlement) return 'A levy needs a settlement to muster in — raw land has no one to organize it.';

    const wantedTypes =
      typeof requested === 'number' ? [] : (Object.keys(requested) as (keyof Composition)[]).filter((type) => (requested[type] ?? 0) > 0);
    for (const type of wantedTypes) {
      if (unitAvailableAt(type, county.settlement.tier, county.buildings)) continue;
      return `${UNIT_STATS[type].displayName} can only be mustered in ${unitRequirement(type)}.`;
    }

    const wanted =
      typeof requested === 'number' ? normalizeComposition({}, requested) : normalizeComposition(requested);
    const requestedTotal = totalOf(wanted);

    const available = levyAvailable(this.state, playerId);
    const men = Math.min(requestedTotal, available);
    if (men < MIN_LEVY) return 'Not enough men to muster — your lands need to grow.';

    // Clamped to what the land can actually spare, in the same proportions
    // that were asked for.
    const scale = requestedTotal > 0 ? men / requestedTotal : 0;
    const composition = scaleComposition(wanted, scale);

    const goldCost = levyGoldCost(composition);
    if (kingdom.gold < goldCost) return `Not enough gold — mustering ${Math.round(men)} men costs ${Math.round(goldCost)}.`;

    const extraCost = extraResourceCost(composition);
    for (const [resource, amount] of Object.entries(extraCost) as [ResourceType, number][]) {
      if (kingdom.resources[resource] < amount) return `Not enough ${resource} — this levy needs ${Math.ceil(amount)}.`;
    }

    kingdom.gold -= goldCost;
    for (const [resource, amount] of Object.entries(extraCost) as [ResourceType, number][]) {
      kingdom.resources[resource] -= amount;
    }
    const drawn = drawLevy(this.state, playerId, men);
    // drawLevy should draw exactly `men`, but if population fell fractionally
    // short, the composition is rescaled to match what was actually drawn
    // rather than letting the muster's total drift from its real head count.
    const finalComposition = drawn === men ? composition : scaleComposition(composition, men > 0 ? drawn / men : 0);

    // The men are paid for and off the farms, but they are not an army yet —
    // they have to gather first, and how much slower a bigger host gathers
    // now depends on the county's own Production, not a fixed rate.
    const muster = this.musters.begin(
      playerId,
      countyId,
      totalOf(finalComposition),
      productionRate(county, lumberYardsBeside(this.state, countyId)),
      finalComposition,
    );
    this.pending.push({ type: 'muster-changed', ...musterFields(muster) });
    this.announceTreasury(playerId);
    return undefined;
  }

  /** Men a crown has called up but not yet gathered. */
  musteringMen(playerId: PlayerId): number {
    return this.musters.gatheringFor(playerId);
  }

  /**
   * Whether a crown already has a wonder rising somewhere. Nothing stops a
   * crown starting a second wonder in a different county at the same time —
   * this exists for the AI, which deliberately never does, one at a time
   * being plenty of ambition for a ruler that still has a kingdom to run.
   */
  hasMonumentInProgress(playerId: PlayerId): boolean {
    for (const work of this.monumentsInProgress.values()) {
      if (work.ownerId === playerId) return true;
    }
    return false;
  }

  /** Whether a Worker is currently mid-improvement — standing still, but not idle. */
  /** One of a crown's Workers standing in a county with nothing else in hand — free to put to a new job. */
  idleWorkerIn(countyId: number, playerId: PlayerId): Settler | undefined {
    return this.settlers
      .in(countyId)
      .find((s) => s.ownerId === playerId && s.role === ColonistRole.Worker && !this.isWorkerBusy(s.id));
  }

  isWorkerBusy(workerId: number): boolean {
    for (const work of this.improvements.values()) {
      if (work.workerId === workerId) return true;
    }
    return false;
  }

  /** Whether a Worker is already raising a Farm or Mine in this county. */
  hasImprovementInProgress(countyId: number): boolean {
    return this.improvements.has(countyId);
  }

  /** Whether a settlement already has a building rising in this county. */
  hasBuildingInProgress(countyId: number): boolean {
    return this.buildingsInProgress.has(countyId);
  }

  /**
   * Peels men off a host into one of their own, so a player can leave a
   * garrison behind and press on with the rest.
   */
  splitArmy(playerId: PlayerId, armyId: number, men: number): string | undefined {
    const army = this.armies.get(armyId);
    if (!army || army.ownerId !== playerId) return 'No such army.';
    if (army.marchingTo !== undefined) return 'You cannot divide a host on the march.';

    const standing = this.armies.in(army.countyId).filter((a) => a.ownerId === playerId);
    if (standing.length >= MAX_STACK) return `No more than ${MAX_STACK} hosts may stand together here.`;

    const split = this.armies.split(armyId, Math.round(men));
    if (!split) return `Each host must keep at least ${MIN_HOST} men.`;
    // The new host has to appear on the map right away, not just the old
    // one's shrunken count — otherwise splitting looks like it did nothing.
    this.pending.push(this.armyMovedUpdate(army), this.armyMovedUpdate(split));
    return undefined;
  }

  /**
   * At the end of every turn, a county with no hostile army left standing in
   * it — the besieger marched off, or a relief army beat it — recovers:
   *
   *  - its capture progress resets to zero, so a besieger coming back turns
   *    later starts over rather than picking up where it left off;
   *  - a castle still standing there regains a share of the garrison it was
   *    built with (`CASTLE_RECOVERY_PER_TURN`), rather than staying worn
   *    down forever by a siege nobody finished.
   */
  private recoverAtTurnEnd(): void {
    for (const county of this.state.counties.values()) {
      const castle = county.castle;
      const castleWorn = castle !== undefined && castle.garrison > 0 && castle.fullGarrison !== undefined && castle.garrison < castle.fullGarrison;
      if (county.siegeProgress === 0 && !castleWorn) continue;

      const hostilePresent = this.armies
        .in(county.id)
        .some(
          (army) =>
            army.ownerId !== county.owner &&
            (county.owner === UNCLAIMED || this.diplomacy.atWar(army.ownerId, county.owner)),
        );
      if (hostilePresent) continue;

      county.siegeProgress = 0;
      if (castleWorn) {
        castle.garrison = Math.min(castle.fullGarrison!, castle.garrison + castle.fullGarrison! * CASTLE_RECOVERY_PER_TURN);
        this.pending.push({ type: 'castle-changed', countyId: county.id, garrison: castle.garrison, standing: true });
      }
    }
  }

  /**
   * Once a month, restless land may rise against a conqueror who has spread
   * too far to hold it. Each county taken from a crown that still stands
   * stays restless for `RESTLESS_TICKS`; while it is, it rises with a chance
   * that grows with how overextended its holder is — none at all within
   * `ADMIN_FREE_COUNTIES` — and goes back to the crown it was taken from.
   * A host of the holder's own standing in it, or a manned castle, keeps it
   * quiet: holding conquered land costs men, not just the taking.
   */
  private stirUnrest(updates: RealmUpdate[]): void {
    for (const county of this.state.counties.values()) {
      const unrest = county.unrest;
      if (!unrest) continue;
      const former = this.state.kingdoms.get(unrest.formerOwner);
      if (
        this.tick >= unrest.until ||
        county.owner === unrest.formerOwner ||
        !former ||
        former.countyCount === 0 ||
        this.eliminated.has(unrest.formerOwner)
      ) {
        county.unrest = undefined;
        updates.push({ type: 'county-unrest', countyId: county.id });
        continue;
      }

      const holder = this.state.kingdoms.get(county.owner);
      if (!holder) continue;
      const chance = revoltChance(holder.countyCount);
      if (chance <= 0) continue;
      if ((county.castle?.garrison ?? 0) > 0) continue;
      if (this.armies.in(county.id).some((army) => army.ownerId === county.owner && army.men >= REVOLT_QUELLED_BY)) continue;
      if (this.random.next() >= chance) continue;

      const conqueror = county.owner;
      county.unrest = undefined;
      this.state.setOwner(county.id, unrest.formerOwner);
      updates.push({ type: 'county-owner-changed', countyId: county.id, owner: unrest.formerOwner });
      updates.push({ type: 'county-unrest', countyId: county.id });
      if (county.castle) {
        updates.push({ type: 'castle-changed', countyId: county.id, garrison: county.castle.garrison, standing: county.castle.garrison > 0 });
      }
      const name = this.countyName(county.id);
      updates.push({
        type: 'notice',
        playerId: conqueror,
        message: `${name} has risen against your rule and gone back to ${former.name}. Your realm is spread too thin to hold restless land without troops in it.`,
      });
      updates.push({
        type: 'notice',
        playerId: unrest.formerOwner,
        message: `${name} has thrown off ${holder.name}'s rule and returned to you.`,
      });
      this.surrenderRemainingLands(conqueror, unrest.formerOwner, updates);
    }
  }

  /**
   * A host that has just marched across a leg into unclaimed open land
   * claims it there and then — the march took as long as claiming it
   * standing still would (`CLAIM_TICKS`), so passing through counts. Nobody
   * else may be there: another crown's men standing in it, or arriving with
   * it, leave it to be settled the ordinary way (see `resolveWarfare`).
   * A host halted on arrival is standing there now, and claims it that way.
   */
  private claimInPassing(arrivals: ArmyArrival[], halted: ReadonlySet<number>): void {
    const arriving = new Map<number, Set<PlayerId>>();
    for (const { army } of arrivals) {
      const owners = arriving.get(army.countyId) ?? new Set<PlayerId>();
      owners.add(army.ownerId);
      arriving.set(army.countyId, owners);
    }

    for (const { army } of arrivals) {
      if (halted.has(army.id) || !this.armies.get(army.id)) continue;
      const countyId = army.countyId;
      const county = this.state.county(countyId);
      if (!county || county.owner !== UNCLAIMED || county.settlement) continue;
      if (this.state.map.info(countyId)?.terrain === 'mountain') continue;
      if ((arriving.get(countyId)?.size ?? 0) > 1) continue;
      if (this.armies.all().some((other) => other.countyId === countyId && other.ownerId !== army.ownerId)) continue;

      this.state.setOwner(countyId, army.ownerId);
      county.unrest = undefined;
      army.composition = scaleComposition(army.composition, 1 - CLAIM_CASUALTY_RATE);
      army.men = totalOf(army.composition);
      this.pending.push({ type: 'county-owner-changed', countyId, owner: army.ownerId });
    }
  }

  /** A crown's record over the reign, started empty the first time it's asked for. */
  private chronicleOf(playerId: PlayerId): Chronicle {
    let record = this.chronicle.get(playerId);
    if (!record) {
      record = { conquered: 0, lost: 0, menLost: 0, menKilled: 0, peakCounties: 0 };
      this.chronicle.set(playerId, record);
    }
    return record;
  }

  /** What one tick of a battle cost each side. */
  private recordBattle(battle: BattleOutcome): void {
    const attacker = this.chronicleOf(battle.attacker);
    const defender = this.chronicleOf(battle.defender);
    attacker.menLost += battle.attackerLosses;
    attacker.menKilled += battle.defenderLosses;
    defender.menLost += battle.defenderLosses;
    defender.menKilled += battle.attackerLosses;
  }

  /** Counties passing from one crown to another by force — land taken from nobody isn't conquest. */
  private recordConquest(from: PlayerId, to: PlayerId, counties: number): void {
    if (from === UNCLAIMED || from === to) return;
    this.chronicleOf(to).conquered += counties;
    this.chronicleOf(from).lost += counties;
  }

  /** Every crown's standing right now, the fallen included — the end screen's table. */
  standings(): Standing[] {
    return [...this.state.kingdoms.values()].map((kingdom) => {
      const record = this.chronicleOf(kingdom.id);
      const tiers = { village: 0, town: 0, city: 0 };
      for (const countyId of this.state.countiesOf(kingdom.id)) {
        const tier = this.state.county(countyId)?.settlement?.tier;
        if (tier) tiers[tier]++;
      }
      return {
        playerId: kingdom.id,
        counties: kingdom.countyCount,
        peakCounties: Math.max(record.peakCounties, kingdom.countyCount),
        villages: tiers.village,
        towns: tiers.town,
        cities: tiers.city,
        population: this.state.populationOf(kingdom.id),
        menInField: this.armies.of(kingdom.id).reduce((sum, army) => sum + army.men, 0),
        gold: kingdom.gold,
        wonders: kingdom.builtMonuments.size,
        conquered: record.conquered,
        lost: record.lost,
        menLost: record.menLost,
        menKilled: record.menKilled,
        fellAt: record.fellAt,
      };
    });
  }

  /** Merges a crown's hosts standing in one county, announcing the ones absorbed. */
  private absorb(countyId: number, ownerId: PlayerId): void {
    for (const armyId of this.armies.mergeIn(countyId, ownerId)) {
      this.pending.push({ type: 'army-disbanded', armyId });
    }
  }

  /**
   * Hostile hosts marching opposite ways down the same road meet on it,
   * instead of passing through each other unseen. They meet once their
   * combined progress along the road reaches its whole length — which,
   * since each covers its share of the road, is exactly the moment they
   * would pass — and fight there, on the road, each held where it stands
   * (see `fightOnTheRoad`). Neither is moved into a county to do it: a host
   * is never pulled back down a road it had already marched. Hosts of
   * kingdoms at peace, or marching the same way, pass freely.
   */
  private interceptOpposingMarches(): void {
    const marching = this.armies
      .all()
      .filter((army) => army.marchingTo !== undefined)
      .sort((a, b) => a.id - b.id);

    for (let i = 0; i < marching.length; i++) {
      const a = marching[i];
      if (a.marchingTo === undefined) continue;
      for (let j = i + 1; j < marching.length; j++) {
        const b = marching[j];
        if (b.marchingTo === undefined) continue;
        if (a.countyId !== b.marchingTo || a.marchingTo !== b.countyId) continue;
        if (!this.diplomacy.atWar(a.ownerId, b.ownerId)) continue;
        if (this.roadClashes.has(a.id) || this.roadClashes.has(b.id)) continue;

        // Where each will be once this tick's step is taken.
        const aAlong = (a.marchProgress + 1) / Math.max(1, a.legTicks);
        const bAlong = (b.marchProgress + 1) / Math.max(1, b.legTicks);
        if (aAlong + bAlong < 1) continue;

        // Reported at the county nearer the meeting point.
        const meeting = bAlong > aAlong ? b.marchingTo : a.marchingTo;
        this.roadClashes.set(a.id, { enemy: b.id, at: meeting });
        this.roadClashes.set(b.id, { enemy: a.id, at: meeting });
        for (const army of [a, b]) {
          this.pending.push({
            type: 'notice',
            playerId: army.ownerId,
            message: `Your army met an enemy host on the road near ${this.countyName(meeting)} and is fighting it there.`,
          });
        }
        break;
      }
    }
  }

  /**
   * One tick of every fight on a road. While it lasts, both hosts stay
   * where they met (a marching one is held on its leg — see `armies.step`).
   * It ends when either side is gone, or the crowns make peace; the host
   * left standing simply carries on — a marcher down the rest of its road,
   * one that had stopped in a county with whatever march it had left.
   */
  private fightOnTheRoad(updates: RealmUpdate[]): void {
    const fought = new Set<number>();
    for (const [armyId, clash] of this.roadClashes) {
      if (fought.has(armyId)) continue;
      fought.add(armyId);
      fought.add(clash.enemy);
      const a = this.armies.get(armyId);
      const b = this.armies.get(clash.enemy);
      if (!a || !b || a.men <= 0.5 || b.men <= 0.5 || !this.diplomacy.atWar(a.ownerId, b.ownerId)) {
        this.roadClashes.delete(armyId);
        this.roadClashes.delete(clash.enemy);
        continue;
      }
      const battle = fightRoadBattle(this.state, clash.at, a, b, this.random);
      this.recordBattle(battle);
      updates.push({ type: 'battle-fought', ...battle, armies: [a.id, b.id] });
    }
  }

  /**
   * Attrition: a crown's men in a county beyond what it can feed (see
   * `Supply.ts`) waste away, a share of the excess every month — counted a
   * tick at a time, and reported to the crown once a month as one notice per
   * county rather than a drip of tiny losses.
   */
  private starveOverSupply(updates: RealmUpdate[]): void {
    const groups = new Map<string, Army[]>();
    for (const army of this.armies.all()) {
      const key = `${army.ownerId}:${army.countyId}`;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = []));
      group.push(army);
    }
    for (const group of groups.values()) {
      const { ownerId, countyId } = group[0];
      const men = group.reduce((sum, army) => sum + army.men, 0);
      const losses = monthlyAttrition(men, supplyLimit(this.state, countyId, ownerId)) / TICKS_PER_TURN;
      if (losses <= 0 || men <= 0) continue;
      const survival = (men - losses) / men;
      for (const army of group) {
        army.composition = scaleComposition(army.composition, survival);
        army.men = totalOf(army.composition);
      }
      const key = `${ownerId}:${countyId}`;
      this.starvedThisMonth.set(key, (this.starvedThisMonth.get(key) ?? 0) + losses);
    }

    if (this.tick % TICKS_PER_TURN !== 0) return;
    for (const [key, lost] of this.starvedThisMonth) {
      const [ownerId, countyId] = key.split(':').map(Number);
      if (lost >= 1) {
        updates.push({
          type: 'notice',
          playerId: ownerId,
          message: `Your men at ${this.countyName(countyId)} are more than the land can feed — ${Math.round(lost)} lost to hunger this month.`,
        });
      }
    }
    this.starvedThisMonth.clear();
  }

  /**
   * When `fallen` has no settlement left, every county it still holds goes
   * to `conqueror` — the crown that took its last one.
   */
  private surrenderRemainingLands(fallen: PlayerId, conqueror: PlayerId, updates: RealmUpdate[]): void {
    if (fallen === UNCLAIMED || fallen === conqueror || this.state.settlementCount(fallen) > 0) return;
    const remaining = [...this.state.countiesOf(fallen)];
    if (remaining.length === 0) return;
    this.recordConquest(fallen, conqueror, remaining.length);

    for (const countyId of remaining) {
      this.state.setOwner(countyId, conqueror);
      const county = this.state.county(countyId);
      if (county) county.siegeProgress = 0;
      updates.push({ type: 'county-owner-changed', countyId, owner: conqueror });
      if (county?.castle) {
        updates.push({
          type: 'castle-changed',
          countyId,
          garrison: county.castle.garrison,
          standing: county.castle.garrison > 0,
        });
      }
    }
    const fallenName = this.state.kingdoms.get(fallen)?.name ?? 'The fallen crown';
    const conquerorName = this.state.kingdoms.get(conqueror)?.name ?? 'its conqueror';
    updates.push({
      type: 'notice',
      playerId: conqueror,
      message: `${fallenName} has lost its last settlement — its remaining ${remaining.length} ${remaining.length === 1 ? 'county is' : 'counties are'} yours.`,
    });
    updates.push({
      type: 'notice',
      playerId: fallen,
      message: `Your last settlement has fallen. ${conquerorName} takes the rest of your lands.`,
    });
  }

  /**
   * Whether an enemy its holder is at war with stands in a county — under
   * siege or being occupied. Nothing is mustered, trained, built or raised
   * there until the enemy is driven off, and work already under way waits.
   */
  isBesieged(countyId: number): boolean {
    const owner = this.state.ownerOf(countyId);
    return owner !== UNCLAIMED && this.hostileArmyIn(countyId, owner);
  }

  private besiegedRefusal(countyId: number): string {
    return `An enemy host stands in ${this.countyName(countyId)} — nothing can be raised or trained there until it is driven off.`;
  }

  /**
   * Remembers where a host was bound when a fight stopped it short at
   * `stoppedAt`, so that if it wins it can carry on (see
   * `resumeSuspendedMarches`). Nothing to remember if it was stopped where it
   * was going anyway.
   */
  private suspendMarch(army: Army, stoppedAt: number): void {
    const destination = army.route[army.route.length - 1] ?? army.marchingTo;
    if (destination === undefined || destination === stoppedAt) return;
    this.suspendedMarches.set(army.id, destination);
  }

  /**
   * A host a fight stopped short picks its march back up once the fight is
   * won — no enemy left standing with it — taking the road from where it is
   * now to where it was going. Losing (or being ordered elsewhere) ends it.
   */
  private resumeSuspendedMarches(): void {
    for (const [armyId, destination] of this.suspendedMarches) {
      const army = this.armies.get(armyId);
      if (!army || army.marchingTo !== undefined) {
        this.suspendedMarches.delete(armyId);
        continue;
      }
      if (this.hostileArmyIn(army.countyId, army.ownerId) || this.roadClashes.has(armyId)) continue; // still fighting

      this.suspendedMarches.delete(armyId);
      if (!this.canEnter(army.ownerId, destination)) continue;
      const route = this.routeFor(army.ownerId, army.countyId, destination);
      if (!route || route.length === 0 || !this.armies.orderRoute(this.state.map, armyId, route)) continue;
      this.pending.push({
        type: 'notice',
        playerId: army.ownerId,
        message: `Your army carries on its march to ${this.countyName(destination)}.`,
      });
    }
  }

  /**
   * An enemy host that stands in a county with a crown's Settlers or Worker —
   * or marches through it — takes them: they go on serving the crown whose
   * host caught them, the way a captured wagon train would. Only kingdoms at
   * war take each other's people; a Worker taken mid-job leaves the job.
   */
  private seizeColonists(armyArrivals: readonly ArmyArrival[]): void {
    for (const settler of this.settlers.all()) {
      const hostile = (army: Army) => army.ownerId !== settler.ownerId && this.diplomacy.atWar(army.ownerId, settler.ownerId);
      const passing = armyArrivals.map((arrival) => arrival.army).filter((army) => army.countyId === settler.countyId);
      const captors = [...this.armies.in(settler.countyId), ...passing].filter(hostile);
      if (captors.length === 0) continue;
      const captor = captors.reduce((biggest, army) => (army.men > biggest.men ? army : biggest));

      for (const [countyId, work] of this.improvements) {
        if (work.workerId !== settler.id) continue;
        this.improvements.delete(countyId);
        this.pending.push({ type: 'improvement-ended', countyId });
      }
      const what = settler.role === ColonistRole.Worker ? 'worker' : 'settlers';
      const where = this.countyName(settler.countyId);
      this.pending.push({
        type: 'notice',
        playerId: settler.ownerId,
        message: `Your ${what} ${what === 'worker' ? 'was' : 'were'} seized by ${this.state.kingdoms.get(captor.ownerId)?.name ?? 'the enemy'} at ${where}.`,
      });
      this.settlers.halt(settler.id);
      settler.ownerId = captor.ownerId;
      this.pending.push({ type: 'notice', playerId: captor.ownerId, message: `Your army seized enemy ${what} at ${where}.` });
    }
  }

  /**
   * Hostile hosts marching out of a county and not yet halfway down the
   * road — still close enough to it that anyone arriving there catches them.
   */
  private caughtLeaving(countyId: number, playerId: PlayerId): Army[] {
    return this.armies
      .all()
      .filter(
        (army) =>
          army.countyId === countyId &&
          army.marchingTo !== undefined &&
          army.ownerId !== playerId &&
          this.diplomacy.atWar(army.ownerId, playerId) &&
          this.armies.marchFraction(army) < CAUGHT_LEAVING_FRACTION,
      );
  }

  /**
   * A host just setting off from a county where an enemy it's at war with
   * stands takes a parting blow as it pulls away: what that enemy would
   * inflict over a few days of fighting, never more than a share of the
   * host. Breaking off is allowed — it just isn't free.
   */
  private pursueDepartures(): void {
    for (const army of this.armies.all()) {
      if (army.marchingTo === undefined || army.marchProgress !== 0 || army.men <= 0) continue;
      const pursuers = this.armies
        .in(army.countyId)
        .filter((other) => other.ownerId !== army.ownerId && this.diplomacy.atWar(other.ownerId, army.ownerId));
      const pursuingMen = pursuers.reduce((sum, other) => sum + other.men, 0);
      if (pursuingMen <= 0) continue;

      const losses = Math.min(army.men * PURSUIT_MAX_SHARE, pursuingMen * PURSUIT_KILLS_PER_MAN);
      const survival = (army.men - losses) / army.men;
      army.composition = scaleComposition(army.composition, survival);
      army.men = totalOf(army.composition);
      this.pending.push({
        type: 'notice',
        playerId: army.ownerId,
        message: `Your army lost ${Math.round(losses)} men breaking away from the enemy at ${this.countyName(army.countyId)}.`,
      });
    }
  }

  private countyName(countyId: number): string {
    return this.state.map.info(countyId)?.name ?? 'the field';
  }

  /**
   * The road a march order from `origin` to `target` would take for this
   * crown — exactly what `moveArmy` and `moveSettler` would use. Public so a
   * ruler can check a road before committing to it, the same road the player's
   * own order would take; undefined when there's no way there at all.
   */
  routeFor(playerId: PlayerId, origin: number, target: number): number[] | undefined {
    return findCountyPath(this.state.map, origin, target, (id) => this.canEnter(playerId, id));
  }

  /**
   * Whether a host of a crown at war with `playerId` is standing in a county
   * (not merely passing through it) — the condition the zone of control
   * turns on. Kingdoms at peace never block each other.
   */
  hostileArmyIn(countyId: number, playerId: PlayerId): boolean {
    return this.armies.in(countyId).some((army) => army.ownerId !== playerId && this.diplomacy.atWar(army.ownerId, playerId));
  }

  /** Whether an army of this crown may set foot in a county at all. */
  private canEnter(playerId: PlayerId, countyId: number): boolean {
    const owner = this.state.ownerOf(countyId);
    if (owner === playerId || owner === UNCLAIMED) return true;
    return this.diplomacy.atWar(playerId, owner);
  }

  /**
   * Marches an army to a county, however far off it is. Anywhere it cannot
   * simply walk into is routed around, so an order is "go there" rather than
   * "step one county left" — and an army already on the road is redirected
   * from wherever its current leg ends, since men don't turn back mid-road.
   */
  moveArmy(playerId: PlayerId, armyId: number, target: number): string | undefined {
    const army = this.armies.get(armyId);
    if (!army || army.ownerId !== playerId) return 'No such army.';
    // A fresh order replaces whatever march a battle interrupted.
    this.suspendedMarches.delete(armyId);

    const owner = this.state.ownerOf(target);
    if (!this.canEnter(playerId, target)) {
      const blocked = this.diplomacy.attackBlockedReason(playerId, owner);
      return blocked ?? 'You are not at war with them — declare war first.';
    }

    const origin = army.marchingTo ?? army.countyId;
    if (origin === target) {
      if (army.marchingTo !== undefined) this.armies.halt(armyId);
      this.pending.push(this.armyMovedUpdate(army));
      return undefined;
    }

    const route = this.routeFor(playerId, origin, target);
    if (!route) return 'No road leads there — the way is barred.';

    if (army.marchingTo !== undefined) {
      this.armies.reroute(armyId, route);
    } else if (!this.armies.orderRoute(this.state.map, armyId, route)) {
      return 'They cannot reach that county.';
    }
    // Shown the instant it's ordered — see moveSettler for why.
    this.pending.push(this.armyMovedUpdate(army));
    return undefined;
  }

  /** Calls an army off the road; it stops at the end of the leg it is walking. */
  haltArmy(playerId: PlayerId, armyId: number): void {
    const army = this.armies.get(armyId);
    if (!army || army.ownerId !== playerId) return;
    this.suspendedMarches.delete(armyId);
    this.armies.halt(armyId);
    this.pending.push(this.armyMovedUpdate(army));
  }

  disbandArmy(playerId: PlayerId, armyId: number): void {
    const army = this.armies.get(armyId);
    if (!army || army.ownerId !== playerId) return;
    this.armies.disband(armyId);
    this.pending.push({ type: 'army-disbanded', armyId });
  }

  /**
   * Declares war. Queued as an announcement rather than applied silently: a
   * war nobody is told about may as well not have happened, and the feed and
   * the AI both learn of it here.
   */
  declareWar(playerId: PlayerId, targetId: PlayerId): string | undefined {
    // No treaty shields a crown well on its way to being crowned.
    if (this.crowningPastOpenWar(targetId)) this.diplomacy.endTruce(playerId, targetId);
    const blocked = this.diplomacy.attackBlockedReason(playerId, targetId);
    if (blocked) return blocked;
    if (!this.diplomacy.declareWar(playerId, targetId, this.tick)) return 'You are already at war with them.';

    // Any offer that was on the table is void the moment swords are drawn.
    this.withdrawOffersBetween(playerId, targetId);

    this.pending.push({
      type: 'diplomacy-changed',
      a: playerId,
      b: targetId,
      relation: 'war',
      event: 'declared',
      expiresAtTick: 0,
    });
    return undefined;
  }

  /**
   * Sues for peace. Peace is *offered*, never imposed: the other crown has to
   * agree, and if that crown is a player they are asked rather than told. A
   * war that the other side can simply cancel out from under you is not a war
   * you were ever really fighting.
   */
  suePeace(playerId: PlayerId, targetId: PlayerId): string | undefined {
    if (!this.diplomacy.atWar(playerId, targetId)) return 'You are not at war with them.';
    if (this.diplomacy.warAge(playerId, targetId, this.tick) < MIN_WAR_TICKS) {
      return 'It is too soon to treat — the war has barely begun.';
    }
    if (this.offers.has(offerKey(playerId, targetId))) return 'They have yet to answer your last offer.';
    const lastSued = this.lastSuedAt.get(offerKey(playerId, targetId));
    if (lastSued !== undefined && this.tick - lastSued < PEACE_SUIT_COOLDOWN_TICKS) {
      const months = Math.ceil((PEACE_SUIT_COOLDOWN_TICKS - (this.tick - lastSued)) / TICKS_PER_TURN);
      return `They will not hear another offer from you so soon — try again in ${months} month${months === 1 ? '' : 's'}.`;
    }
    // Every suit counts, answered or not: a crown can't bury its enemy in
    // offers to keep it from ever pressing the war.
    this.lastSuedAt.set(offerKey(playerId, targetId), this.tick);

    const ruler = this.rulers.find((r) => r.playerId === targetId);
    if (!ruler) {
      // A crown with nobody at the wheel is a player: put it to them.
      this.offers.set(offerKey(playerId, targetId), {
        from: playerId,
        to: targetId,
        expiresAtTick: this.tick + PEACE_OFFER_TICKS,
      });
      this.pending.push({
        type: 'peace-offered',
        from: playerId,
        to: targetId,
        expiresAtTick: this.tick + PEACE_OFFER_TICKS,
      });
      return undefined;
    }

    if (!ruler.considerPeace(this, playerId)) {
      this.pending.push({
        type: 'proposal-rejected',
        from: playerId,
        to: targetId,
        kind: 'peace',
        reason: 'They will not treat with you.',
      });
      return undefined;
    }
    this.sealPeace(playerId, targetId);
    return undefined;
  }

  /** Takes a peace that was offered to you. */
  acceptPeace(playerId: PlayerId, fromId: PlayerId): string | undefined {
    const key = offerKey(fromId, playerId);
    if (!this.offers.has(key)) return 'There is no offer from them to accept.';
    this.offers.delete(key);
    this.pending.push({ type: 'peace-offer-closed', from: fromId, to: playerId });
    this.sealPeace(fromId, playerId);
    return undefined;
  }

  /** Refuses a peace that was offered to you, and the war goes on. */
  rejectPeace(playerId: PlayerId, fromId: PlayerId): string | undefined {
    const key = offerKey(fromId, playerId);
    if (!this.offers.has(key)) return 'There is no offer from them to refuse.';
    this.offers.delete(key);
    // The wait before they may sue again starts now, not when they asked.
    this.lastSuedAt.set(key, this.tick);
    this.pending.push({ type: 'peace-offer-closed', from: fromId, to: playerId });
    this.pending.push({
      type: 'proposal-rejected',
      from: playerId,
      to: fromId,
      kind: 'peace',
      reason: 'You refused their terms.',
    });
    return undefined;
  }

  /** Writes the treaty, once both sides have agreed to it. */
  private sealPeace(a: PlayerId, b: PlayerId): void {
    if (!this.diplomacy.agreePeace(a, b, this.tick)) return;
    this.withdrawOffersBetween(a, b);
    this.pending.push({
      type: 'diplomacy-changed',
      a,
      b,
      relation: 'truce',
      event: 'agreed',
      expiresAtTick: this.diplomacy.standing(a, b).expiresAtTick,
    });
  }

  private withdrawOffersBetween(a: PlayerId, b: PlayerId): void {
    for (const key of [offerKey(a, b), offerKey(b, a)]) {
      const offer = this.offers.get(key);
      if (!offer) continue;
      this.offers.delete(key);
      this.pending.push({ type: 'peace-offer-closed', from: offer.from, to: offer.to });
    }
  }

  // --- Tick --------------------------------------------------------------

  step(): RealmUpdate[] {
    // A simulation driven without announceInitialState (tests, mostly)
    // still has its rulers make their opening decisions before turn one runs.
    if (!this.openingDecided) this.thinkAll();

    this.tick++;
    const updates: RealmUpdate[] = [];

    updates.push(...this.pending);
    this.pending = [];

    // A muster needs the village it was called in: lose the county and the
    // men never arrive.
    for (const muster of this.musters.all()) {
      if (this.state.ownerOf(muster.countyId) === muster.ownerId) continue;
      this.musters.abandon(muster.id);
      updates.push({ type: 'muster-ended', musterId: muster.id, countyId: muster.countyId });
    }

    for (const muster of this.musters.step((countyId) => this.isBesieged(countyId))) {
      this.armies.raise(muster.ownerId, muster.countyId, muster.men, muster.composition);
      // New men join whatever host already stands there, up to the stacking
      // cap — beyond that the smallest hosts fold together.
      this.absorb(muster.countyId, muster.ownerId);
      updates.push({ type: 'muster-ended', musterId: muster.id, countyId: muster.countyId });
    }
    for (const muster of this.musters.all()) {
      updates.push({ type: 'muster-changed', ...musterFields(muster) });
    }

    // Interception: hostile hosts marching opposite ways down the same road
    // meet on it rather than slipping past each other. Checked before
    // anyone advances, so a pair that would cross this tick is caught first.
    this.interceptOpposingMarches();

    // No free retreats: a host that marches off from an enemy standing in
    // the same county is cut at as it goes.
    this.pursueDepartures();

    const arrivals = this.armies.step((army) => this.roadClashes.has(army.id));

    // Zone of control: a host arriving in a county where an enemy host is
    // standing stops there, whatever its orders said beyond it. Decided for
    // every arrival before anyone sets off again, so two enemy hosts passing
    // through the same county on the same tick both count as standing there
    // and both stop.
    const halted = new Set<number>();
    for (const arrival of arrivals) {
      if (arrival.journeyComplete) continue;
      if (this.hostileArmyIn(arrival.army.countyId, arrival.army.ownerId)) halted.add(arrival.army.id);
    }

    // Crossing paths: a host arriving in a county an enemy host is only just
    // marching out of catches it — the leaver is held where it is on the
    // road and the two fight, rather than slipping past each other a few
    // days apart. The arriver stops in the county; the leaver is never
    // pulled back into it.
    for (const arrival of arrivals) {
      if (this.roadClashes.has(arrival.army.id)) continue;
      const caught = this.caughtLeaving(arrival.army.countyId, arrival.army.ownerId).find(
        (army) => !this.roadClashes.has(army.id),
      );
      if (!caught) continue;
      const where = arrival.army.countyId;
      this.roadClashes.set(arrival.army.id, { enemy: caught.id, at: where });
      this.roadClashes.set(caught.id, { enemy: arrival.army.id, at: where });
      this.pending.push({
        type: 'notice',
        playerId: caught.ownerId,
        message: `Your army was caught by an enemy host just out of ${this.countyName(where)} and is fighting it on the road.`,
      });
      if (!arrival.journeyComplete) halted.add(arrival.army.id);
    }

    this.claimInPassing(arrivals, halted);

    // Everything still travelling goes back on the road first. Two hosts can
    // finish a leg in the same county on the same tick, and a host merely
    // passing through must never be counted as standing there — so nothing
    // merges until every marcher has set off again.
    for (const arrival of arrivals) {
      if (arrival.journeyComplete) continue;
      const { army } = arrival;

      if (halted.has(army.id)) {
        this.suspendMarch(army, army.countyId);
        this.armies.halt(army.id);
        this.pending.push({
          type: 'notice',
          playerId: army.ownerId,
          message: `Your army ran into an enemy host at ${this.countyName(army.countyId)} and halted.`,
        });
        continue;
      }

      // The next leg is checked afresh: a road that was open when the order
      // was given may since have closed behind a peace or a conquest.
      const next = army.route[0];
      if (this.canEnter(army.ownerId, next) && this.armies.continueRoute(this.state.map, army.id)) continue;

      this.armies.halt(army.id);
      this.pending.push({
        type: 'notice',
        playerId: army.ownerId,
        message: 'The road ahead is closed — your army has halted.',
      });
    }

    // Only now, with the road clear, do hosts that have actually arrived combine.
    for (const arrival of arrivals) {
      if (arrival.army.marchingTo !== undefined) continue;
      this.absorb(arrival.army.countyId, arrival.army.ownerId);
    }
    updates.push(...this.pending);
    this.pending = [];

    this.fightOnTheRoad(updates);
    const warfare = resolveWarfare(this.state, this.armies, this.diplomacy, this.random);
    for (const battle of warfare.battles) {
      this.recordBattle(battle);
      updates.push({ type: 'battle-fought', ...battle });
    }
    for (const siege of warfare.sieges) {
      updates.push({
        type: 'siege-progress',
        countyId: siege.countyId,
        besieger: siege.besieger,
        progress: siege.progress,
        kind: siege.kind,
        ticksRemaining: siege.ticksRemaining,
        totalTicks: siege.totalTicks,
      });
    }
    for (const change of warfare.taken) {
      this.recordConquest(change.from, change.to, 1);
      updates.push({ type: 'county-owner-changed', countyId: change.countyId, owner: change.to });
      const county = this.state.county(change.countyId);
      if (county) {
        // Land taken from a crown remembers it; land taken from nobody doesn't.
        const was = county.unrest;
        county.unrest =
          change.from === UNCLAIMED ? undefined : { formerOwner: change.from, until: this.tick + RESTLESS_TICKS };
        if (county.unrest || was) updates.push({ type: 'county-unrest', countyId: change.countyId, ...county.unrest });
      }
      if (county?.castle) {
        updates.push({
          type: 'castle-changed',
          countyId: change.countyId,
          garrison: county.castle.garrison,
          standing: county.castle.garrison > 0,
        });
      }
    }

    // An empire whose last settlement has just fallen is finished: what
    // land it still holds — open country, farms, mines, castles — passes to
    // whoever took that last settlement, and with nothing left the crown
    // falls (see the elimination check below).
    for (const change of warfare.taken) {
      this.surrenderRemainingLands(change.from, change.to, updates);
    }

    this.starveOverSupply(updates);

    // Armies wiped out in battle stop existing — and are announced gone, or
    // the map keeps drawing a host with nobody left in it.
    for (const armyId of this.armies.cullEmpty()) {
      updates.push({ type: 'army-disbanded', armyId });
    }

    this.resumeSuspendedMarches();

    if (this.tick % TICKS_PER_TURN === 0) {
      this.recoverAtTurnEnd();
      this.stirUnrest(updates);
      this.warnOfReignsEnd(updates);
      for (const kingdom of this.state.kingdoms.values()) {
        const record = this.chronicleOf(kingdom.id);
        record.peakCounties = Math.max(record.peakCounties, kingdom.countyCount);
      }
    }

    for (const army of this.armies.all()) updates.push(this.armyMovedUpdate(army));

    // --- Settlers: trained the same way a levy is, and just as content to
    // sit unfinished for a while — a county lost mid-training simply loses
    // the order, the same as an abandoned muster.
    for (const training of this.settlerTraining.all()) {
      if (this.state.ownerOf(training.countyId) === training.ownerId) continue;
      this.settlerTraining.abandon(training.id);
      updates.push({ type: 'settler-training-ended', trainingId: training.id, countyId: training.countyId });
    }
    for (const training of this.settlerTraining.step((countyId) => this.isBesieged(countyId))) {
      this.settlers.raise(training.ownerId, training.countyId, training.role);
      updates.push({ type: 'settler-training-ended', trainingId: training.id, countyId: training.countyId });
    }
    for (const training of this.settlerTraining.all()) {
      updates.push({ type: 'settler-training-changed', ...settlerTrainingFields(training) });
    }

    // --- Improvements: a Worker's project, ticking away where it stands.
    for (const [countyId, work] of this.improvements) {
      // Lost the county, or the worker wandered off.
      const workerGone = this.settlers.get(work.workerId)?.countyId !== countyId;
      if (this.state.ownerOf(countyId) !== work.ownerId || workerGone) {
        this.improvements.delete(countyId);
        updates.push({ type: 'improvement-ended', countyId });
        continue;
      }
      work.ticksRemaining -= 1;
      if (work.ticksRemaining > 0) continue;

      this.improvements.delete(countyId);
      const county = this.state.county(countyId);
      if (county) {
        county.improved = true;
        county.improvementKind = work.kind;
      }
      updates.push({ type: 'improvement-ended', countyId });
      this.announceCounty(countyId);
    }
    for (const work of this.improvements.values()) {
      updates.push({
        type: 'improvement-changed',
        countyId: work.countyId,
        ownerId: work.ownerId,
        kind: work.kind,
        ticksRemaining: work.ticksRemaining,
        totalTicks: work.totalTicks,
      });
    }

    // --- Upgrades: a settlement growing into the next tier. Losing the
    // county abandons it; the gold is gone either way.
    for (const [countyId, work] of this.upgradesInProgress) {
      const county = this.state.county(countyId);
      if (this.state.ownerOf(countyId) !== work.ownerId || !county?.settlement) {
        this.upgradesInProgress.delete(countyId);
        updates.push({ type: 'upgrade-ended', countyId });
        continue;
      }
      if (this.isBesieged(countyId)) continue; // nothing goes up with an enemy in the county
      work.ticksRemaining -= 1;
      if (work.ticksRemaining > 0) continue;

      this.upgradesInProgress.delete(countyId);
      county.settlement.tier = work.target;
      updates.push({ type: 'upgrade-ended', countyId });
      this.announceCounty(countyId);
    }
    for (const work of this.upgradesInProgress.values()) {
      updates.push({ type: 'upgrade-changed', ...work });
    }

    // --- Buildings: a settlement's own project, needing nobody standing
    // anywhere in particular — only the county it's held in.
    for (const [countyId, work] of this.buildingsInProgress) {
      if (this.state.ownerOf(countyId) !== work.ownerId) {
        this.buildingsInProgress.delete(countyId);
        updates.push({ type: 'building-ended', countyId });
        continue;
      }
      if (this.isBesieged(countyId)) continue; // nothing goes up with an enemy in the county
      work.ticksRemaining -= 1;
      if (work.ticksRemaining > 0) continue;

      this.buildingsInProgress.delete(countyId);
      const county = this.state.county(countyId);
      if (county) {
        county.buildings ??= new Set<string>();
        county.buildings.add(work.buildingId);
      }
      updates.push({ type: 'building-ended', countyId });
      updates.push({ type: 'building-finished', countyId, ownerId: work.ownerId, buildingId: work.buildingId });
      this.announceCounty(countyId);
    }
    for (const work of this.buildingsInProgress.values()) {
      updates.push({ type: 'building-changed', ...buildingWorkFields(work) });
    }

    // --- Monuments: a long, visible race. Losing the county it rises in
    // abandons it outright, same as a Worker's improvement would — a wonder
    // nobody holds the ground for isn't being built by anyone.
    for (const [countyId, work] of this.monumentsInProgress) {
      if (this.state.ownerOf(countyId) !== work.ownerId) {
        this.monumentsInProgress.delete(countyId);
        updates.push({ type: 'monument-ended', countyId });
        continue;
      }
      if (this.isBesieged(countyId)) continue; // nothing goes up with an enemy in the county
      work.ticksRemaining -= 1;
      if (work.ticksRemaining > 0) continue;

      this.monumentsInProgress.delete(countyId);
      updates.push({ type: 'monument-ended', countyId });

      // Somebody else finished this exact wonder first — a real risk of
      // racing for one, not a technicality. The gold already
      // spent are simply gone.
      if (this.state.monumentsBuilt.has(work.monumentId)) {
        this.pending.push({
          type: 'notice',
          playerId: work.ownerId,
          message: `${findMonument(work.monumentId)?.name ?? 'The wonder'} was finished elsewhere first — the work here comes to nothing.`,
        });
        continue;
      }

      this.state.monumentsBuilt.set(work.monumentId, work.ownerId);
      const kingdom = this.state.kingdoms.get(work.ownerId);
      kingdom?.builtMonuments.add(work.monumentId);
      const county = this.state.county(countyId);
      if (county) county.monumentBuilt = work.monumentId;
      updates.push({ type: 'monument-finished', countyId, ownerId: work.ownerId, monumentId: work.monumentId });
      updates.push({
        type: 'world-monuments',
        claimed: [...this.state.monumentsBuilt].map(([monumentId, ownerId]) => ({ monumentId, ownerId })),
      });
      this.announceCounty(countyId);
    }
    for (const work of this.monumentsInProgress.values()) {
      updates.push({ type: 'monument-changed', ...monumentWorkFields(work) });
    }
    updates.push(...this.pending);
    this.pending = [];

    const settlerArrivals = this.settlers.step();
    for (const arrival of settlerArrivals) {
      if (arrival.journeyComplete) continue;
      const { settler } = arrival;
      // Colonists can't fight their way past a host: they stop where the
      // enemy stands — and are taken there, just below.
      if (this.hostileArmyIn(settler.countyId, settler.ownerId)) {
        this.settlers.halt(settler.id);
        continue;
      }
      const next = settler.route[0];
      if (this.canEnter(settler.ownerId, next) && this.settlers.continueRoute(this.state.map, settler.id)) continue;
      this.settlers.halt(settler.id);
      this.pending.push({
        type: 'notice',
        playerId: settler.ownerId,
        message: 'The road ahead is closed — your settlers have halted.',
      });
    }
    this.seizeColonists(arrivals);
    updates.push(...this.pending);
    this.pending = [];

    for (const settler of this.settlers.all()) updates.push(this.settlerMovedUpdate(settler));

    for (const [key, offer] of this.offers) {
      if (this.tick < offer.expiresAtTick && this.diplomacy.atWar(offer.from, offer.to)) continue;
      this.offers.delete(key);
      this.lastSuedAt.set(key, this.tick);
      updates.push({ type: 'peace-offer-closed', from: offer.from, to: offer.to });
    }

    for (const lapsed of this.diplomacy.step(this.tick)) {
      updates.push({
        type: 'diplomacy-changed',
        a: lapsed.a,
        b: lapsed.b,
        relation: 'neutral',
        event: 'lapsed',
        expiresAtTick: 0,
      });
    }

    // Settlements grow continuously; reporting every county every tick would
    // be thousands of messages a second, so they're refreshed once a second.
    if (this.tick % SETTLEMENT_REFRESH_TICKS === 0) {
      for (const county of this.state.counties.values()) {
        if (!county.settlement && !county.castle) continue;
        this.announceCounty(county.id);
      }
      updates.push(...this.pending);
      this.pending = [];
    }

    for (const kingdom of this.state.kingdoms.values()) {
      const menInField = this.armies.of(kingdom.id).reduce((sum, army) => sum + army.men, 0);
      const income = collectIncome(this.state, kingdom.id, menInField);
      if (kingdom.coronation) this.advanceCoronation(kingdom, updates);

      updates.push({
        type: 'realm-stats',
        playerId: kingdom.id,
        gold: kingdom.gold,
        income: income.net,
        taxes: income.taxes,
        upkeep: income.upkeep,
        population: income.population,
        countyCount: kingdom.countyCount,
        settlementCount: this.state.settlementCount(kingdom.id),
        levyAvailable: levyAvailable(this.state, kingdom.id),
        menInField,
        iron: kingdom.resources.iron,
        builtMonuments: [...kingdom.builtMonuments],
      });

      if (kingdom.countyCount === 0 && !this.eliminated.has(kingdom.id)) {
        this.eliminated.add(kingdom.id);
        this.diplomacy.forget(kingdom.id);
        for (const armyId of this.armies.removeAllOf(kingdom.id)) {
          updates.push({ type: 'army-disbanded', armyId });
        }
        this.musters.removeAllOf(kingdom.id);
        for (const settlerId of this.settlers.removeAllOf(kingdom.id)) {
          updates.push({ type: 'settler-disbanded', settlerId });
        }
        this.settlerTraining.removeAllOf(kingdom.id);
        for (const [countyId, work] of this.improvements) {
          if (work.ownerId !== kingdom.id) continue;
          this.improvements.delete(countyId);
          updates.push({ type: 'improvement-ended', countyId });
        }
        for (const [key, offer] of this.offers) {
          if (offer.from === kingdom.id || offer.to === kingdom.id) this.offers.delete(key);
        }
        this.chronicleOf(kingdom.id).fellAt = this.tick;
        updates.push({ type: 'nation-eliminated', playerId: kingdom.id });
      }
    }

    if (!this.gameOverAnnounced) {
      const outcome = this.checkVictory();
      if (outcome) {
        this.gameOverAnnounced = true;
        updates.push({
          type: 'game-over',
          winnerId: outcome.winnerId,
          reason: outcome.reason,
          standings: this.standings(),
          tick: this.tick,
        });
      }
    }

    // A turn just ended: the rulers decide what to do next from exactly the
    // end-of-turn world the player is about to see, before the player has
    // given any orders of their own — so neither side's orders for the
    // coming turn are known to the other when it commits to its own.
    if (this.tick % TICKS_PER_TURN === 0) {
      this.thinkAll();
      updates.push(...this.pending);
      this.pending = [];
    }

    updates.push({ type: 'tick', tick: this.tick });
    return updates;
  }

  private thinkAll(): void {
    this.openingDecided = true;
    for (const ruler of this.rulers) ruler.think(this);
  }

  /**
   * Whether a crown is within sight of winning by other means than the
   * sword — its coronation past `CORONATION_ALARM`. Every crown knows (each
   * was told — see `advanceCoronation`), so rulers may turn on it, the same
   * as a player would.
   */
  nearingVictory(playerId: PlayerId): boolean {
    const kingdom = this.state.kingdoms.get(playerId);
    if (!kingdom || kingdom.countyCount === 0) return false;
    return (kingdom.coronation?.progress ?? 0) >= CORONATION_TICKS * CORONATION_ALARM;
  }

  /** Whether a crown's coronation is past `CORONATION_OPEN_WAR`, when treaties stop protecting it. */
  crowningPastOpenWar(playerId: PlayerId): boolean {
    const kingdom = this.state.kingdoms.get(playerId);
    return !!kingdom && kingdom.countyCount > 0 && (kingdom.coronation?.progress ?? 0) >= CORONATION_TICKS * CORONATION_OPEN_WAR;
  }

  /** The city a crown is preparing its coronation in, if it has begun one. */
  coronationSeatOf(playerId: PlayerId): number | undefined {
    return this.state.kingdoms.get(playerId)?.coronation?.seat;
  }

  /**
   * Begins a crown's coronation in one of its Cities — see `Victory.ts`.
   * The gold is paid up front; the rest is time.
   */
  beginCoronation(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!CORONATION_ENABLED) return 'Coronations are not part of this game.';
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'You can only be crowned in your own lands.';
    if (kingdom.coronation) return 'Your coronation is already being prepared.';
    const rival = this.crowningNow();
    if (rival) return `Only one crown may be crowned at a time, and ${rival.name}'s coronation is under way.`;
    if ((kingdom.coronationBarredUntil ?? 0) > this.tick) {
      return `Your last coronation was stopped — you may not begin another for ${Math.ceil((kingdom.coronationBarredUntil! - this.tick) / TICKS_PER_TURN)} months.`;
    }
    if (county.settlement?.tier !== SettlementTier.City) return 'A coronation needs a City.';
    if (this.isBesieged(countyId)) return this.besiegedRefusal(countyId);
    if (kingdom.gold < CORONATION_GOLD) return `Not enough gold — a coronation costs ${CORONATION_GOLD}.`;

    kingdom.gold -= CORONATION_GOLD;
    kingdom.coronation = { seat: countyId, progress: 0 };
    this.pending.push(this.coronationUpdate(kingdom));
    const months = CORONATION_TICKS / TICKS_PER_TURN;
    this.tellEveryone(
      playerId,
      this.pending,
      `Preparations for your coronation have begun in ${this.countyName(countyId)}. Hold the city for ${months} months and the land is yours.`,
      `${kingdom.name} has begun preparing a coronation in ${this.countyName(countyId)}. If it is held for ${months} months, the land is theirs.`,
    );
    this.announceTreasury(playerId);
    return undefined;
  }

  /** Whether a crown could begin a coronation now, City and gold aside: nobody else's under way, and its own wait served. */
  coronationOpenTo(playerId: PlayerId): boolean {
    const kingdom = this.state.kingdoms.get(playerId);
    return CORONATION_ENABLED && !!kingdom && !this.crowningNow() && (kingdom.coronationBarredUntil ?? 0) <= this.tick;
  }

  /** The crown preparing a coronation right now, if any — there is never more than one. */
  crowningNow(): Kingdom | undefined {
    for (const kingdom of this.state.kingdoms.values()) if (kingdom.coronation) return kingdom;
    return undefined;
  }

  /**
   * One tick of a coronation. Losing the city — or the whole realm — stops
   * it outright (see `CORONATION_RETRY_TICKS`); a siege of the city holds it
   * where it stands. Every crown hears as it passes each of
   * `CORONATION_MILESTONES`.
   */
  private advanceCoronation(kingdom: Kingdom, updates: RealmUpdate[]): void {
    const coronation = kingdom.coronation!;
    if (kingdom.countyCount === 0 || this.state.ownerOf(coronation.seat) !== kingdom.id) {
      this.stopCoronation(kingdom, updates);
      return;
    }
    if (this.isBesieged(coronation.seat)) return;

    this.addCoronationProgress(kingdom, 1, updates);
    if (this.tick % TICKS_PER_TURN === 0) updates.push(this.coronationUpdate(kingdom));
  }

  /** Ends a crown's coronation for good — its gold lost, the race open again — and tells everyone. */
  private stopCoronation(kingdom: Kingdom, updates: RealmUpdate[]): void {
    const seat = kingdom.coronation!.seat;
    const takenBy = this.state.ownerOf(seat);
    const taker = takenBy === UNCLAIMED ? undefined : this.state.kingdoms.get(takenBy);
    const how = taker ? `${taker.name} has taken ${this.countyName(seat)}` : `${this.countyName(seat)} is lost`;
    kingdom.coronationBarredUntil = this.tick + CORONATION_RETRY_TICKS;
    updates.push({ ...this.coronationUpdate(kingdom), active: false, barredUntil: kingdom.coronationBarredUntil });
    kingdom.coronation = undefined;
    this.tellEveryone(
      kingdom.id,
      updates,
      `${how}, and your coronation is stopped — its gold is lost, and you may not begin another for ${CORONATION_RETRY_TICKS / TICKS_PER_TURN} months. The race to be crowned is open again.`,
      `${how}, and ${kingdom.name}'s coronation is stopped. The race to be crowned is open again.`,
    );
  }

  /** Moves a coronation on by `ticks`, telling every crown as it passes each milestone. */
  private addCoronationProgress(kingdom: Kingdom, ticks: number, updates: RealmUpdate[]): void {
    const coronation = kingdom.coronation;
    if (!coronation) return;
    const before = coronation.progress / CORONATION_TICKS;
    coronation.progress += ticks;
    const after = coronation.progress / CORONATION_TICKS;
    const where = this.countyName(coronation.seat);
    for (const milestone of CORONATION_MILESTONES) {
      if (before >= milestone || after < milestone) continue;
      const percent = Math.round(milestone * 100);
      this.tellEveryone(
        kingdom.id,
        updates,
        `Your coronation in ${where} is ${percent}% prepared. Hold ${where} and the land is yours; lose it and half the work burns.`,
        `${kingdom.name}'s coronation in ${where} is ${percent}% prepared. Take ${where} before it is done, or the land is theirs.`,
      );
    }
  }

  /**
   * Debug only, like `debugGrant`: has a crown begin its coronation now —
   * in its biggest settlement, made a City if it isn't one, gold or no gold
   * — or, if one is already under way, moves it on by a tenth. Reachable
   * only from the pause menu's debug section.
   */
  debugCoronation(playerId: PlayerId): void {
    const kingdom = this.state.kingdoms.get(playerId);
    if (!CORONATION_ENABLED || !kingdom || kingdom.countyCount === 0) return;
    if (kingdom.coronation) {
      this.addCoronationProgress(kingdom, CORONATION_TICKS / 10, this.pending);
      this.pending.push(this.coronationUpdate(kingdom));
      return;
    }
    let seat: number | undefined;
    let most = -1;
    for (const countyId of this.state.countiesOf(playerId)) {
      const people = this.state.county(countyId)?.settlement?.population ?? -1;
      if (people > most) {
        most = people;
        seat = countyId;
      }
    }
    if (seat === undefined) return;
    const settlement = this.state.county(seat)!.settlement!;
    if (settlement.tier !== SettlementTier.City) {
      settlement.tier = SettlementTier.City;
      this.announceCounty(seat);
    }
    kingdom.gold += CORONATION_GOLD;
    this.beginCoronation(playerId, seat);
  }

  /** The same news to every living crown: one wording for the crown it's about, another for the rest. */
  private tellEveryone(about: PlayerId, updates: RealmUpdate[], toThem: string, toOthers: string): void {
    for (const other of this.state.kingdoms.values()) {
      if (other.countyCount === 0) continue;
      updates.push({ type: 'notice', playerId: other.id, message: other.id === about ? toThem : toOthers, important: true });
    }
  }

  private coronationUpdate(kingdom: Kingdom): Extract<RealmUpdate, { type: 'coronation-changed' }> {
    return {
      type: 'coronation-changed',
      playerId: kingdom.id,
      countyId: kingdom.coronation!.seat,
      progress: kingdom.coronation!.progress,
      totalTicks: CORONATION_TICKS,
      active: true,
    };
  }

  private checkVictory(): { winnerId: PlayerId; reason: VictoryReason } | undefined {
    if (this.state.kingdoms.size < 2) return undefined;

    for (const kingdom of this.state.kingdoms.values()) {
      if (kingdom.countyCount / this.openCounties >= DOMINATION_SHARE) {
        return { winnerId: kingdom.id, reason: 'domination' };
      }
      if (kingdom.countyCount > 0 && (kingdom.coronation?.progress ?? 0) >= CORONATION_TICKS) {
        return { winnerId: kingdom.id, reason: 'coronation' };
      }
    }

    const standing = [...this.state.kingdoms.values()].filter((k) => k.countyCount > 0);
    if (standing.length === 1) return { winnerId: standing[0].id, reason: 'elimination' };

    if (this.tick >= REIGN_TICKS) {
      const leader = this.reignLeader(standing);
      if (leader !== undefined) return { winnerId: leader, reason: 'reign' };
    }
    return undefined;
  }

  /** The crown that would win if the reign ended now — see `reignLeader`. */
  private reignLeader(crowns: Kingdom[]): PlayerId | undefined {
    return reignLeader(
      crowns.map((kingdom) => ({
        id: kingdom.id,
        counties: kingdom.countyCount,
        population: this.state.populationOf(kingdom.id),
        men: this.armies.of(kingdom.id).reduce((sum, army) => sum + army.men, 0),
      })),
    )?.id;
  }

  /** Once a month: tells every crown, as the reign nears its end, how long is left and who leads. */
  private warnOfReignsEnd(updates: RealmUpdate[]): void {
    const monthsLeft = Math.round((REIGN_TICKS - this.tick) / TICKS_PER_TURN);
    if (!REIGN_WARNINGS_MONTHS.includes(monthsLeft)) return;
    const standing = [...this.state.kingdoms.values()].filter((k) => k.countyCount > 0);
    const leaderId = this.reignLeader(standing);
    const leader = leaderId === undefined ? undefined : this.state.kingdoms.get(leaderId);
    if (!leader) return;
    const when = monthsLeft >= 12 ? `${monthsLeft / 12} year${monthsLeft === 12 ? '' : 's'}` : `${monthsLeft} months`;
    this.tellEveryone(
      leader.id,
      updates,
      `The reign ends in ${when}. You hold the most land, ${leader.countyCount} counties: keep the lead and the realm is yours.`,
      `The reign ends in ${when}. ${leader.name} holds the most land, ${leader.countyCount} counties: overtake them, or they win.`,
    );
  }
}

/** Flattens a muster into the shape the renderer is sent. */
function musterFields(muster: Muster) {
  return {
    musterId: muster.id,
    ownerId: muster.ownerId,
    countyId: muster.countyId,
    men: muster.men,
    ticksRemaining: muster.ticksRemaining,
    totalTicks: muster.totalTicks,
  };
}

function settlerTrainingFields(training: SettlerTraining) {
  return {
    trainingId: training.id,
    ownerId: training.ownerId,
    role: training.role,
    countyId: training.countyId,
    ticksRemaining: training.ticksRemaining,
    totalTicks: training.totalTicks,
  };
}

function monumentWorkFields(work: MonumentWork) {
  return {
    countyId: work.countyId,
    ownerId: work.ownerId,
    monumentId: work.monumentId,
    ticksRemaining: work.ticksRemaining,
    totalTicks: work.totalTicks,
  };
}

function buildingWorkFields(work: BuildingWork) {
  return {
    countyId: work.countyId,
    ownerId: work.ownerId,
    buildingId: work.buildingId,
    ticksRemaining: work.ticksRemaining,
    totalTicks: work.totalTicks,
  };
}

/** How often settlement populations and garrisons are re-reported. */
const SETTLEMENT_REFRESH_TICKS = 12;

