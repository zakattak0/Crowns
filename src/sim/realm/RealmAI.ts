import type { Personality } from '../ai/Personality';
import type { PlayerId } from '../Game';
import { PseudoRandom } from '../PseudoRandom';
import type { Army } from './Armies';
import { buildingsAvailableIn } from './Buildings';
import { countyTravelTicks } from './CountyPath';
import { MONUMENTS, type Monument } from './Monuments';
import {
  CASTLE_BUILD_COST,
  nextTier,
  SETTLER_GOLD_COST,
  SETTLER_POPULATION_COST,
  TIERS,
  UNCLAIMED,
  WORKER_GOLD_COST,
  WORKER_POPULATION_COST,
  UPGRADE_FULLNESS,
  upgradeCost,
  SettlementTier,
  tierAtLeast,
} from './Realm';
import { ARMY_UPKEEP_PER_MAN, ARMY_UPKEEP_SCALE_MEN, assessRealm, levyAvailable } from './RealmEconomy';
import type { RealmSimulation } from './RealmSimulation';
import { ColonistRole } from './Settlers';
import { CORONATION_GOLD } from './Victory';
import { supplyLimit } from './Supply';
import { TICKS_PER_TURN } from './Turns';
import { marchMultiplier, unitAvailableAt, UnitType, type Composition } from './UnitTypes';

/** Men a kingdom wants standing before it starts a war of its own. */
const WAR_READY_MEN = 260;

/**
 * Below this a host is a warband, not an army: too small to take anything
 * held, so it goes and joins a bigger one instead of dying on its own.
 */
export const WARBAND = 90;

/**
 * How much a ruler wants over the defence before it commits. Attacking into
 * even odds is how an army gets fed into a county piecemeal and destroyed,
 * which is the single ugliest thing a strategy AI can do.
 */
const ATTACK_MARGIN = 1.25;

/** How much of the threat a defence tries to bring, so relief actually relieves. */
const RELIEF_MARGIN = 1.15;

/** A host fighting an enemy more than twice its strength pulls back rather than being ground away. */
const RETREAT_BELOW = 0.5;

/** The share of its taxes a ruler is willing to spend keeping men under arms. */
const UPKEEP_SHARE = 0.5;

/** A ruler would spend its whole treasury on upkeep over this many ticks: two years. */
const TREASURY_DRAW_TICKS = 24 * TICKS_PER_TURN;

/** The most men whose upkeep (see `armyUpkeep`) comes to `goldPerTick`. */
function sustainableMen(goldPerTick: number): number {
  // armyUpkeep(n) = b·n·(1 + n/S) = goldPerTick, solved for n.
  const b = ARMY_UPKEEP_PER_MAN;
  const a = b / ARMY_UPKEEP_SCALE_MEN;
  return (-b + Math.sqrt(b * b + 4 * a * Math.max(0, goldPerTick))) / (2 * a);
}

/** How much further a levy will form up to be in a settlement that can muster horse: two months' march. */
const MUSTER_DETOUR_TICKS = 2 * TICKS_PER_TURN;

/** How much of a crown about to win the age a ruler must match in the field to join the war on it. */
const STOP_THE_LEADER_MARGIN = 0.6;

/**
 * Extra worth of the city where a crown about to win is preparing its
 * coronation — enough to outweigh any other objective and the longest march.
 */
const CORONATION_TARGET_BONUS = 100;

/** How far into open, unclaimed country a ruler will send settlers: four months' walk. Its own land, any distance. */
const SETTLING_REACH_TICKS = 4 * TICKS_PER_TURN;

/** A county more than this many turns' march away, at the host's own pace, is not this army's problem. */
const REACH_TURNS = 7;

/** How often rulers used to decide, in ticks — kept only to state `warChancePerTurn` against the rate it was balanced at. */
const LEGACY_DECISION_TICKS = 30;

/**
 * The chance, each turn, that a ruler ready for war and with a weak enough
 * neighbour actually starts one. Stated per turn rather than per decision so
 * war frequency doesn't depend on how often a ruler happens to decide —
 * `think` runs exactly once a turn, so this is applied once a turn.
 *
 * Calibrated to the rate the game was balanced at, when rulers decided every
 * 30 ticks with a flat 0.6 × aggression roll each time: over one 36-tick
 * turn that compounds to 1 − (1 − 0.6 × aggression)^(36 / 30).
 */
function warChancePerTurn(aggression: number): number {
  const perOldDecision = aggression * 0.6;
  return 1 - (1 - perOldDecision) ** (TICKS_PER_TURN / LEGACY_DECISION_TICKS);
}

interface Threat {
  countyId: number;
  strength: number;
}

/** Where a host will end up: the last leg of its route, or where it stands. */
function destinationOf(army: Army): number {
  return army.route[army.route.length - 1] ?? army.countyId;
}

/**
 * A rival crown. It plays by exactly the same rules the player does — found
 * villages, raise them up, wall the frontier, muster levies, and march — so
 * there is no separate AI path that can drift from the game being played.
 *
 * Its doctrine, in order: answer an invasion, concentrate what is scattered,
 * then take what it can hold. The ordering is the whole design — a ruler that
 * chases conquests while its own counties are being occupied looks broken,
 * however good its attacks are.
 */
export class RealmAI {
  /** Where this ruler means to raise walls next — the Worker standing (or training) there is kept for it. */
  private wallSite: number | undefined;

  readonly playerId: PlayerId;
  private readonly personality: Personality;
  private readonly rng: PseudoRandom;

  constructor(playerId: PlayerId, personality: Personality, seed: number) {
    this.playerId = playerId;
    this.personality = personality;
    this.rng = new PseudoRandom(seed);
  }

  /**
   * One turn's worth of decisions. Called by the simulation once per turn,
   * at the turn boundary — the same moment, and the same end-of-turn view of
   * the world, the player gives orders from. Never mid-turn: a ruler that
   * could redirect a relief column halfway through a turn would be playing
   * a faster game than the player can.
   */
  think(sim: RealmSimulation): void {
    const kingdom = sim.state.kingdoms.get(this.playerId);
    if (!kingdom || kingdom.countyCount === 0) return;

    this.develop(sim, kingdom.gold);
    this.crown(sim);
    this.negotiate(sim);
    this.muster(sim, kingdom.gold);
    this.buildWonder(sim, kingdom.id);
    this.command(sim);
  }

  /**
   * A wonder is worth starting once the treasury can afford one with real
   * room to spare — settling, walling and keeping an army fed all come
   * first, the same priority a player would give them. Cheapest wonder its
   * settlements are big enough for first: ambition scaled to what's actually
   * been built up, not a fixed target every crown chases regardless.
   */
  private buildWonder(sim: RealmSimulation, playerId: PlayerId): void {
    const kingdom = sim.state.kingdoms.get(playerId);
    if (!kingdom || sim.hasMonumentInProgress(playerId)) return;
    if (this.savingForCoronation(sim, kingdom.gold)) return;

    const sites = [...sim.state.countiesOf(playerId)].filter((id) => {
      const county = sim.state.county(id);
      return county?.settlement && !county.monumentBuilt && !sim.isBesieged(id);
    });
    const siteFor = (monument: Monument) =>
      sites.find((id) => tierAtLeast(sim.state.county(id)?.settlement?.tier, monument.tier));
    const candidates = MONUMENTS.filter(
      (monument) =>
        !sim.state.monumentsBuilt.has(monument.id) && !kingdom.builtMonuments.has(monument.id) && siteFor(monument) !== undefined,
    );
    if (candidates.length === 0) return;

    const target = candidates.reduce((a, b) => (a.goldCost <= b.goldCost ? a : b));
    // A real surplus, not the whole vault — a wonder must never be the thing
    // that leaves a kingdom unable to answer a war the moment one starts.
    if (kingdom.gold < target.goldCost * 1.4) return;
    sim.buildMonument(playerId, siteFor(target)!, target.id);
  }

  // --- Peace ------------------------------------------------------------

  /** Peacetime: settle empty land, raise up what's there, wall the border. */
  private develop(sim: RealmSimulation, gold: number): void {
    const held = [...sim.state.countiesOf(this.playerId)];

    // Settling is the best return there is, and founding itself costs no
    // gold at all — but only while it's actually making progress. A settler
    // already training takes several turns, growing longer the more of them
    // there already are (`settlerTrainTicks`), and the realm shouldn't just
    // sit idle for all of it — see `fortify`'s own boolean return for why
    // this doesn't simply claim the whole turn regardless.
    // A realm's first Town and first City come before anything else: they
    // are what let it muster Cavalry and Catapults at all (`unitAvailableAt`).
    const firstOf = this.firstTierWanted(sim);
    if (firstOf && this.upgradeOne(sim, held, gold, firstOf)) return;

    if (this.settle(sim, held, gold)) return;

    // A settlement that has outgrown its walls is worth raising up.
    if (this.upgradeOne(sim, held, gold)) return;

    // Walls come before polish: a castle is survival, an improvement is a
    // standing return that can wait one more cycle to start collecting.
    if (this.fortify(sim, held, gold)) return;
    this.improveSettlements(sim, held, gold);
  }

  /**
   * With a City and the gold, and nobody else's coronation under way, a
   * ruler begins its own at once — it is the surest road to winning the
   * land, and it costs mostly time.
   */
  private crown(sim: RealmSimulation): void {
    const kingdom = sim.state.kingdoms.get(this.playerId);
    if (!kingdom || !sim.coronationOpenTo(this.playerId) || kingdom.gold < CORONATION_GOLD) return;
    const city = [...sim.state.countiesOf(this.playerId)]
      .filter((id) => sim.state.county(id)?.settlement?.tier === SettlementTier.City && !sim.isBesieged(id))
      .sort((a, b) => (sim.state.county(b)!.settlement!.population - sim.state.county(a)!.settlement!.population))[0];
    if (city !== undefined) sim.beginCoronation(this.playerId, city);
  }

  /** Whether a ruler with a City, free to begin a coronation, is saving its gold for one. */
  private savingForCoronation(sim: RealmSimulation, gold: number): boolean {
    if (!sim.coronationOpenTo(this.playerId) || gold >= CORONATION_GOLD) return false;
    return sim.state.settlementsAtLeast(this.playerId, SettlementTier.City) > 0;
  }

  /** The tier this realm has none of yet — its first Town, then its first City. */
  private firstTierWanted(sim: RealmSimulation): SettlementTier | undefined {
    if (sim.state.settlementsAtLeast(this.playerId, SettlementTier.Town) === 0) return SettlementTier.Town;
    if (sim.state.settlementsAtLeast(this.playerId, SettlementTier.City) === 0) return SettlementTier.City;
    return undefined;
  }

  /**
   * Whether the treasury is being saved for that first Town or City: a
   * settlement is full enough to raise, and only the gold is missing.
   */
  private savingForFirstTier(sim: RealmSimulation, gold: number): boolean {
    const wanted = this.firstTierWanted(sim);
    if (!wanted) return false;
    const cost = upgradeCost(wanted, 0);
    if (gold >= cost) return false;
    return [...sim.state.countiesOf(this.playerId)].some((id) => {
      const settlement = sim.state.county(id)?.settlement;
      return (
        settlement !== undefined &&
        nextTier(settlement.tier) === wanted &&
        !sim.hasUpgradeInProgress(id) &&
        settlement.population >= TIERS[settlement.tier].populationCap * UPGRADE_FULLNESS
      );
    });
  }

  /**
   * Raises one full settlement a tier — to `only` that tier, if given —
   * when the treasury can pay for it. Whether one was started.
   */
  private upgradeOne(sim: RealmSimulation, held: number[], gold: number, only?: SettlementTier): boolean {
    if (held.some((id) => sim.hasUpgradeInProgress(id) && only !== undefined)) return false;
    for (const id of held) {
      const settlement = sim.state.county(id)?.settlement;
      if (!settlement) continue;
      const target = nextTier(settlement.tier);
      if (!target || (only !== undefined && target !== only) || sim.hasUpgradeInProgress(id)) continue;

      const full = settlement.population >= TIERS[settlement.tier].populationCap * UPGRADE_FULLNESS;
      if (full && gold >= upgradeCost(target, sim.state.settlementsAtLeast(this.playerId, target))) {
        return sim.upgradeSettlement(this.playerId, id) === undefined;
      }
    }
    return false;
  }

  /**
   * Sends a settler to the nearest place a village may go — land of our own
   * or open country nobody holds, with open land between it and every other
   * settlement — and founds one there, training a settler first if there's
   * none to send and somewhere worth sending it.
   */
  private settle(sim: RealmSimulation, held: number[], gold: number): boolean {
    const settlers = sim.settlers.of(this.playerId).filter((s) => s.role === ColonistRole.Settler);

    const arrived = settlers.find((s) => s.marchingTo === undefined && this.canSettle(sim, s.countyId));
    if (arrived) {
      sim.foundVillage(this.playerId, arrived.countyId);
      return true;
    }

    const idle = settlers.find((s) => s.marchingTo === undefined);
    if (idle) {
      // An enemy host anywhere on the road stops colonists where it stands,
      // so only send them where the way is clear.
      const site = this.settlingSites(sim, idle.countyId).find((id) => this.roadIsClear(sim, idle.countyId, id));
      if (site === undefined) return false;
      sim.moveSettler(this.playerId, idle.id, site);
      return true;
    }

    const training = sim.settlerTraining.all().some((t) => t.ownerId === this.playerId && t.role === ColonistRole.Settler);
    if (training || gold < SETTLER_GOLD_COST) return false;
    // Train only where there's somewhere within reach to send them.
    const home = held.find(
      (id) =>
        (sim.state.county(id)?.settlement?.population ?? 0) >= SETTLER_POPULATION_COST && this.settlingSites(sim, id).length > 0,
    );
    if (home === undefined) return false;
    sim.trainSettler(this.playerId, home);
    return true;
  }

  /** Whether a village of ours may go on this county right now. */
  private canSettle(sim: RealmSimulation, countyId: number): boolean {
    const county = sim.state.county(countyId);
    const owner = sim.state.ownerOf(countyId);
    if (!county || county.settlement) return false;
    if (owner !== this.playerId && owner !== UNCLAIMED) return false;
    if (sim.state.map.info(countyId)?.terrain === 'mountain') return false;
    return sim.state.neighbouringSettlement(countyId) === undefined;
  }

  /**
   * Places a village may go from `from`, nearest first: anywhere in our own
   * lands, however far, and open country nobody holds within a few months'
   * walk — near enough to stay ours, not a long trek into the wild.
   */
  private settlingSites(sim: RealmSimulation, from: number): number[] {
    const travel = countyTravelTicks(sim.state.map, from, {
      passable: (id) => this.canEnter(sim, id),
      halts: (id) => this.hostileStrengthIn(sim, id) > 0,
    });
    return [...travel.entries()]
      .filter(([id, ticks]) => {
        if (!this.canSettle(sim, id)) return false;
        return sim.state.ownerOf(id) === this.playerId || ticks <= SETTLING_REACH_TICKS;
      })
      .sort((a, b) => a[1] - b[1])
      .map(([id]) => id);
  }

  /**
   * Output going uncollected forever, not just this turn. Lower priority
   * than settling or raising a tier, since growing the realm always beats
   * polishing what it already has. A settlement raises its own buildings
   * directly, gold alone, and so is checked first; raw land still needs a
   * Worker sent to it, the same as it would for a player — never a
   * settlement, which Workers no longer touch at all.
   */
  private improveSettlements(sim: RealmSimulation, held: number[], gold: number): boolean {
    const kingdom = sim.state.kingdoms.get(this.playerId);
    if (kingdom) {
      const missing = buildingsAvailableIn(SettlementTier.City)
        .filter((building) => gold >= building.goldCost)
        .sort((a, b) => a.goldCost - b.goldCost);

      for (const building of missing) {
        const candidates = held.filter((id) => {
          const county = sim.state.county(id);
          return (
            county?.settlement &&
            tierAtLeast(county.settlement.tier, building.tier) &&
            !county.buildings?.has(building.id) &&
            !sim.hasBuildingInProgress(id)
          );
        });
        if (candidates.length === 0) continue;
        sim.buildBuilding(this.playerId, candidates[this.rng.nextInt(0, candidates.length)], building.id);
        return true;
      }
    }

    const unimproved = held.filter((id) => {
      const county = sim.state.county(id);
      return county && !county.settlement && !county.improved && !sim.hasImprovementInProgress(id);
    });
    if (unimproved.length === 0) return false;

    const workers = sim.settlers.of(this.playerId).filter((s) => s.role === ColonistRole.Worker);

    // A worker already mid-improvement is doing exactly what it should be —
    // it just doesn't look "busy" from its route alone, the way a marching
    // one does, so it has to be checked for separately.
    const arrived = workers.find(
      (w) => w.marchingTo === undefined && !sim.isWorkerBusy(w.id) && unimproved.includes(w.countyId),
    );
    if (arrived) {
      sim.buildImprovement(this.playerId, arrived.id, arrived.countyId);
      return true;
    }

    // The Worker trained to raise walls stays put for that, not for a farm.
    const idle = workers.find((w) => w.marchingTo === undefined && !sim.isWorkerBusy(w.id) && w.countyId !== this.wallSite);
    if (idle) {
      const reachable = unimproved.filter((id) => this.roadIsClear(sim, idle.countyId, id));
      if (reachable.length === 0) return false;
      sim.moveSettler(this.playerId, idle.id, reachable[this.rng.nextInt(0, reachable.length)]);
      return true;
    }

    const settled = held.find((id) => (sim.state.county(id)?.settlement?.population ?? 0) >= WORKER_POPULATION_COST);
    const training = sim.settlerTraining.all().some((t) => t.ownerId === this.playerId && t.role === ColonistRole.Worker);
    if (!training && settled !== undefined && gold >= WORKER_GOLD_COST) {
      sim.trainWorker(this.playerId, settled);
      return true;
    }
    return false;
  }

  /**
   * Walls go up where they are needed. A county facing a kingdom this one is
   * actually at war with is worth a castle whatever the ruler's temperament;
   * a quiet border is a matter of taste.
   *
   * Castles are rationed against the settlements paying for them. A castle
   * earns nothing and costs gold every tick, so a ruler that walls every
   * frontier county ends the century with a magnificent border and an empty
   * treasury — which is exactly what an unrationed one did.
   */
  private fortify(sim: RealmSimulation, held: number[], gold: number): boolean {
    // Never the last of the treasury: walls are the thing to buy with a
    // surplus, not the thing to go broke on.
    if (gold < CASTLE_BUILD_COST * 3) return false;
    if (sim.state.castleCount(this.playerId) >= Math.max(1, Math.floor(sim.state.settlementCount(this.playerId) / 2))) {
      return false;
    }

    const unwalled = held.filter((id) => {
      const county = sim.state.county(id);
      return !(county?.castle && county.castle.garrison > 0);
    });

    const embattled = unwalled.filter((id) =>
      // A shore facing a hostile strait is as much a frontier as a land border.
      sim.state.map.connections(id).some((n) => {
        const owner = sim.state.ownerOf(n);
        return owner !== this.playerId && owner !== UNCLAIMED && sim.diplomacy.atWar(this.playerId, owner);
      }),
    );
    if (embattled.length > 0) return this.raiseWalls(sim, embattled);

    if (this.rng.next() > this.personality.defensiveness) return false;
    const frontier = unwalled.filter((id) =>
      sim.state.map.connections(id).some((n) => sim.state.ownerOf(n) !== this.playerId),
    );
    if (frontier.length === 0) return false;
    return this.raiseWalls(sim, frontier);
  }

  /**
   * Walls need a Worker on the spot, the same rule the player plays by. Builds
   * wherever one of ours already stands ready among the candidates;
   * otherwise trains one in a candidate settlement and keeps it there (see
   * `wallSite`) until the walls go up.
   */
  private raiseWalls(sim: RealmSimulation, candidates: number[]): boolean {
    const ready = candidates.filter((id) => sim.idleWorkerIn(id, this.playerId));
    if (ready.length > 0) {
      const site = ready.includes(this.wallSite ?? -1) ? this.wallSite! : ready[this.rng.nextInt(0, ready.length)];
      const built = sim.buildCastle(this.playerId, site) === undefined;
      if (built) this.wallSite = undefined;
      return built;
    }

    const trainingAt = (id: number) =>
      sim.settlerTraining.all().some((t) => t.ownerId === this.playerId && t.role === ColonistRole.Worker && t.countyId === id);
    if (this.wallSite !== undefined && candidates.includes(this.wallSite) && trainingAt(this.wallSite)) return false;

    const site = candidates.find((id) => sim.state.county(id)?.settlement && !trainingAt(id));
    if (site === undefined || sim.trainWorker(this.playerId, site) !== undefined) return false;
    this.wallSite = site;
    return true;
  }

  // --- Diplomacy --------------------------------------------------------

  /**
   * Wars are entered on purpose and left when they are lost. A ruler that
   * declares war on whoever it happens to border and then fights to the last
   * man is not playing the game, it is just generating noise.
   */
  private negotiate(sim: RealmSimulation): void {
    const mine = this.fieldStrength(sim, this.playerId);

    for (const other of sim.state.kingdoms.values()) {
      if (other.id === this.playerId || other.countyCount === 0) continue;
      if (!sim.diplomacy.atWar(this.playerId, other.id)) continue;

      // Losing badly is a reason to treat, not a reason to try harder. The
      // other crown still has to agree, so this asks rather than decides.
      const theirs = this.fieldStrength(sim, other.id);
      const outmatched = theirs > mine * (1.7 + this.personality.riskTolerance * 0.6);
      if (outmatched && this.rng.next() < 0.6) sim.suePeace(this.playerId, other.id);
    }

    // A crown more than halfway to its coronation is everyone's war, near or
    // far, treaty or no treaty, strong or weak — see `CORONATION_OPEN_WAR`.
    for (const other of sim.state.kingdoms.values()) {
      if (other.id === this.playerId || sim.diplomacy.atWar(this.playerId, other.id)) continue;
      if (sim.crowningPastOpenWar(other.id)) sim.declareWar(this.playerId, other.id);
    }

    if (mine < WAR_READY_MEN) return;

    // A crown about to win the age by its coronation or its wonders is
    // everyone's enemy: a ruler on its border joins in without waiting for
    // the mood to take it, and without needing the usual edge, since it
    // won't be fighting alone.
    const frontRunner = this.frontRunnerOnBorder(sim);
    if (frontRunner !== undefined) {
      if (mine >= this.fieldStrength(sim, frontRunner) * STOP_THE_LEADER_MARGIN) {
        sim.declareWar(this.playerId, frontRunner);
      }
      return;
    }

    if (this.rng.next() > warChancePerTurn(this.personality.aggression)) return;

    const target = this.weakestNeighbour(sim);
    if (target === undefined) return;

    // A bold ruler needs less of an edge before it starts something, but
    // nobody sane declares war while plainly weaker.
    const edge = ATTACK_MARGIN - this.personality.riskTolerance * 0.35;
    if (mine < this.fieldStrength(sim, target) * edge) return;
    sim.declareWar(this.playerId, target);
  }

  /** A crown on our border, not yet at war with us, that is close to winning — see `nearingVictory`. */
  private frontRunnerOnBorder(sim: RealmSimulation): PlayerId | undefined {
    for (const countyId of sim.state.bordersOf(this.playerId)) {
      const owner = sim.state.ownerOf(countyId);
      if (owner === UNCLAIMED || owner === this.playerId) continue;
      if (sim.diplomacy.atWar(this.playerId, owner)) continue;
      if (sim.diplomacy.attackBlockedReason(this.playerId, owner)) continue;
      if (sim.nearingVictory(owner)) return owner;
    }
    return undefined;
  }

  /**
   * Whether this crown accepts terms someone has put to it. A ruler that is
   * winning has little reason to stop, one that is losing has every reason,
   * and an even war is a coin toss — so peace is something the player can
   * actually be refused.
   */
  considerPeace(sim: RealmSimulation, fromId: PlayerId): boolean {
    // No peace for a crown about to win the age: that's what the war is for.
    if (sim.nearingVictory(fromId)) return false;
    const mine = this.fieldStrength(sim, this.playerId);
    const theirs = this.fieldStrength(sim, fromId);

    if (mine > theirs * 1.4) return this.rng.next() < 0.15 + this.personality.defensiveness * 0.2;
    if (theirs > mine * 1.4) return this.rng.next() < 0.85;
    return this.rng.next() < 0.5;
  }

  /** The crown on our border with the least in the field, and no truce in the way. */
  private weakestNeighbour(sim: RealmSimulation): PlayerId | undefined {
    let weakest: PlayerId | undefined;
    let least = Infinity;

    for (const countyId of sim.state.bordersOf(this.playerId)) {
      const owner = sim.state.ownerOf(countyId);
      if (owner === UNCLAIMED || owner === this.playerId) continue;
      if (sim.diplomacy.atWar(this.playerId, owner)) continue;
      if (sim.diplomacy.attackBlockedReason(this.playerId, owner)) continue;

      const strength = this.fieldStrength(sim, owner);
      if (strength < least) {
        least = strength;
        weakest = owner;
      }
    }
    return weakest;
  }

  // --- Men --------------------------------------------------------------

  /**
   * Calls up men, and calls them up where they are wanted — at the county
   * nearest whatever is going on. A levy raised on the far side of the realm
   * spends its whole life walking.
   */
  private muster(sim: RealmSimulation, gold: number): void {
    const inField = this.fieldStrength(sim, this.playerId) + sim.musteringMen(this.playerId);

    // As many men as the realm can keep: up to a share of its taxes in
    // upkeep, plus whatever its treasury would pay out over a couple of
    // years. Upkeep climbs with the size of the host (see `armyUpkeep`), so
    // a richer realm fields more men, but ever fewer per gold — and a deep
    // treasury turns into men rather than sitting idle.
    const taxes = assessRealm(sim.state, this.playerId).taxes;
    const ceiling = Math.max(WAR_READY_MEN, sustainableMen(taxes * UPKEEP_SHARE + gold / TREASURY_DRAW_TICKS));
    // Topping a host up by a score of men at a time is the same invisible
    // growth by another route, so a muster is only worth calling at all when
    // there is a band's worth of room for it.
    if (ceiling - inField < WARBAND) return;

    // Saving for a first Town or City, or for its coronation, a ruler only
    // calls men up to meet a threat.
    const saving = this.savingForFirstTier(sim, gold) || this.savingForCoronation(sim, gold);
    if (saving && this.threats(sim).length === 0) return;

    // Wait until the realm can furnish a band worth calling up. Raising the
    // twenty men it can spare every few seconds grows a host invisibly, which
    // is what makes a rival army look like it came from nowhere.
    if (levyAvailable(sim.state, this.playerId) < WARBAND) return;
    if (this.rng.next() > 0.5 + this.personality.aggression * 0.4) return;

    const focus = this.threats(sim)[0]?.countyId ?? this.frontierFocus(sim);
    // Where a Town (or better) is nearly as close, the levy forms up there
    // instead, so it can take horse — and Catapults, if it can raise those.
    const canMuster = (type: UnitType) => (id: number) => {
      const county = sim.state.county(id);
      return unitAvailableAt(type, county?.settlement?.tier, county?.buildings);
    };
    const where = this.musterCounty(sim, focus, canMuster(UnitType.Cavalry));
    if (where === undefined) return;

    const men = ceiling - inField;
    // Where the settlement can muster a strong type at all, a ruler puts
    // some of every fresh levy into it rather than raising Infantry forever.
    // Archers cost no more than Infantry, so they're always worth mixing in;
    // Cavalry and Catapults cost dear in gold and Iron, so the richest
    // combined-arms levy is tried first and eased back a type at a time if
    // the treasury can't cover it — a plain levy is still better than
    // raising nobody at all.
    const cavalryUnlocked = canMuster(UnitType.Cavalry)(where);
    const siegeUnlocked = canMuster(UnitType.Siege)(where);

    const attempts: Partial<Composition>[] = [];
    if (cavalryUnlocked && siegeUnlocked) {
      attempts.push({ cavalry: Math.round(men * 0.3), siege: Math.round(men * 0.1), archers: Math.round(men * 0.2) });
    }
    if (cavalryUnlocked) attempts.push({ cavalry: Math.round(men * 0.3), archers: Math.round(men * 0.2) });
    attempts.push({ archers: Math.round(men * 0.2) });

    for (const composition of attempts) {
      const spoken = Object.values(composition).reduce((sum, n) => sum + (n ?? 0), 0);
      const refused = sim.raiseArmy(this.playerId, where, { ...composition, infantry: men - spoken });
      if (refused === undefined) return; // this levy went through
    }
    sim.raiseArmy(this.playerId, where, men);
  }

  /**
   * A settled county near the action with no enemy standing in it — a
   * muster needs a settlement to form up in. One that passes `prefer` wins
   * if it's within `MUSTER_DETOUR_TICKS` of the nearest.
   */
  private musterCounty(sim: RealmSimulation, focus: number | undefined, prefer?: (id: number) => boolean): number | undefined {
    const settled = [...sim.state.countiesOf(this.playerId)].filter((id) => sim.state.county(id)?.settlement);
    if (settled.length === 0) return undefined;

    const safe = settled.filter((id) => !this.hostileStrengthIn(sim, id));
    const pool = safe.length > 0 ? safe : settled;
    if (focus === undefined) return pool[0];

    // Travel time from each candidate to the focus, the way the levy would
    // actually march it — not a count of counties.
    const distances = countyTravelTicks(sim.state.map, focus, {
      direction: 'to',
      passable: (id) => this.canEnter(sim, id),
      halts: (id) => this.hostileStrengthIn(sim, id) > 0,
    });
    const nearest = (ids: number[]) => {
      let best = ids[0];
      let bestDistance = Infinity;
      for (const id of ids) {
        const distance = distances.get(id) ?? Infinity;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = id;
        }
      }
      return { best, bestDistance };
    };
    const any = nearest(pool);
    const preferred = prefer ? pool.filter(prefer) : [];
    if (preferred.length > 0) {
      const better = nearest(preferred);
      if (better.bestDistance <= any.bestDistance + MUSTER_DETOUR_TICKS) return better.best;
    }
    return any.best;
  }

  // --- War --------------------------------------------------------------

  /**
   * Where every host goes. Relief first and in enough strength to matter,
   * then whatever is left either takes something or goes to join the men who
   * can.
   */
  private command(sim: RealmSimulation): void {
    const all = sim.armies.of(this.playerId);
    if (all.length === 0) return;

    // Defence may recall a host that is already on the road — an invasion is
    // precisely when an army turns round. Fresh conquests are only handed to
    // hosts standing still, so nothing dithers between two objectives.
    const committed = new Set<number>();

    // A host in the middle of a fight sees it through — breaking off costs
    // men (see the pursuit rule) and wins nothing. Only one plainly losing
    // pulls back, to the nearest settlement of its own.
    for (const army of all) {
      if (army.marchingTo !== undefined) continue;
      const enemy = this.hostileStrengthIn(sim, army.countyId);
      if (enemy <= 0) continue;
      committed.add(army.id);
      if (army.men < enemy * RETREAT_BELOW) this.fallBack(sim, army);
    }

    this.defend(sim, all, committed);

    for (const army of all) {
      if (army.marchingTo !== undefined) continue;
      if (committed.has(army.id)) continue;

      // A warband is not worth spending on its own.
      if (army.men < WARBAND && this.rally(sim, army)) continue;

      const target = this.objectiveFor(sim, army);
      if (target !== undefined) {
        this.sendOnlyWhatItNeeds(sim, army, target);
        if (this.march(sim, army, target)) continue;
      }

      // Nothing it can take alone — go and make a bigger host of it.
      this.rally(sim, army);
    }
  }

  /**
   * Before a host sets out for `target`, splits off the men it doesn't need
   * there: enough to win with room to spare, and no more than the ground can
   * feed. The rest stays behind as a host of its own for the next objective,
   * which is what puts a big realm on several fronts rather than marching
   * one enormous, starving stack about the map.
   */
  private sendOnlyWhatItNeeds(sim: RealmSimulation, army: Army, target: number): void {
    const needed = Math.max(WARBAND * 2, this.defenceOf(sim, target) * ATTACK_MARGIN * 1.5);
    const keep = Math.max(needed, Math.min(army.men, supplyLimit(sim.state, target, this.playerId)));
    const surplus = Math.floor(army.men - keep);
    if (surplus < WARBAND) return;
    sim.splitArmy(this.playerId, army.id, surplus);
  }

  /** Pulls a beaten host back toward the nearest settlement of its own. */
  private fallBack(sim: RealmSimulation, army: Army): void {
    const travel = countyTravelTicks(sim.state.map, army.countyId, { passable: (id) => this.canEnter(sim, id) });
    let best: number | undefined;
    let bestTicks = Infinity;
    for (const [countyId, ticks] of travel) {
      if (countyId === army.countyId || ticks >= bestTicks) continue;
      const county = sim.state.county(countyId);
      if (county?.owner !== this.playerId || !county.settlement) continue;
      best = countyId;
      bestTicks = ticks;
    }
    if (best !== undefined) this.march(sim, army, best);
  }

  /**
   * Sends hosts to counties of ours an enemy has entered or is marching on,
   * nearest first, until enough men are on the way to actually beat them.
   * Answering an invasion with one band at a time is worse than not answering.
   */
  private defend(sim: RealmSimulation, armies: readonly Army[], committed: Set<number>): void {
    for (const threat of this.threats(sim)) {
      // Men standing there, plus men already on their way, are the relief the
      // county has coming. Counting the latter is what stops a ruler ordering
      // its whole army to one county over and over.
      let relief = sim.armies.strengthIn(threat.countyId, this.playerId);
      for (const army of armies) {
        if (committed.has(army.id)) continue;

        // Men already standing in the county are holding the line: claim them
        // so no conquest can order them out of it while the enemy is there.
        if (army.countyId === threat.countyId && army.marchingTo === undefined) {
          committed.add(army.id);
          continue;
        }
        if (destinationOf(army) !== threat.countyId) continue;
        committed.add(army.id);
        relief += army.men;
      }
      if (relief >= threat.strength * RELIEF_MARGIN) continue;

      // How long each host would take to get there, at its own pace — with
      // any county holding an enemy host counted as the end of the road.
      const travel = countyTravelTicks(sim.state.map, threat.countyId, {
        direction: 'to',
        passable: (id) => this.canEnter(sim, id),
        halts: (id) => this.hostileStrengthIn(sim, id) > 0,
      });
      const available = armies
        .filter((army) => !committed.has(army.id) && army.countyId !== threat.countyId)
        .map((army) => ({ army, turns: this.turnsFor(army, travel.get(army.marchingTo ?? army.countyId)) }))
        .filter((entry) => entry.turns <= REACH_TURNS)
        .sort((a, b) => a.turns - b.turns || b.army.men - a.army.men);

      for (const { army } of available) {
        if (relief >= threat.strength * RELIEF_MARGIN) break;
        if (!this.march(sim, army, threat.countyId)) continue;
        committed.add(army.id);
        relief += army.men;
      }
    }
  }

  /** Our counties with an enemy standing in them or bearing down on them. */
  private threats(sim: RealmSimulation): Threat[] {
    const byCounty = new Map<number, number>();

    for (const army of sim.armies.all()) {
      if (army.ownerId === this.playerId) continue;
      if (!sim.diplomacy.atWar(this.playerId, army.ownerId)) continue;

      // Where it stands if it has stopped, where it is headed if it hasn't —
      // so an invasion is answered while it is still on the road.
      const countyId = army.marchingTo ?? army.countyId;
      if (sim.state.ownerOf(countyId) !== this.playerId) continue;
      byCounty.set(countyId, (byCounty.get(countyId) ?? 0) + army.men);
    }

    return [...byCounty.entries()]
      .map(([countyId, strength]) => ({ countyId, strength }))
      .sort((a, b) => b.strength - a.strength);
  }

  /**
   * The best thing this host could go and take. Free land is cheap and needs
   * no war; a held county is worth more but costs men, so it is only worth
   * marching on when the host can plainly win there.
   */
  private objectiveFor(sim: RealmSimulation, army: Army): number | undefined {
    // Real travel time, at this host's own pace. A county holding an enemy
    // host can be the target itself, but nothing beyond it is reachable
    // through it — whoever walks in stops there.
    const travel = countyTravelTicks(sim.state.map, army.countyId, {
      passable: (id) => this.canEnter(sim, id),
      halts: (id) => this.hostileStrengthIn(sim, id) > 0,
    });

    let best: number | undefined;
    let bestScore = -Infinity;

    // Borders, plus the coronation city of any crown we're at war with that
    // is about to win — however deep in its land, if a host can get there.
    const candidates = new Set(sim.state.bordersOf(this.playerId));
    for (const kingdom of sim.state.kingdoms.values()) {
      const seat = sim.coronationSeatOf(kingdom.id);
      if (seat !== undefined && sim.nearingVictory(kingdom.id) && sim.diplomacy.atWar(this.playerId, kingdom.id)) {
        candidates.add(seat);
      }
    }

    for (const countyId of candidates) {
      const owner = sim.state.ownerOf(countyId);
      if (owner === this.playerId) continue;
      if (owner !== UNCLAIMED && !sim.diplomacy.atWar(this.playerId, owner)) continue;

      const turns = this.turnsFor(army, travel.get(countyId));
      // A coronation city being prepared is worth any march: an army merely
      // standing in it stops the clock, and taking it burns half the work.
      const coronationSeat = owner !== UNCLAIMED && sim.nearingVictory(owner) && sim.coronationSeatOf(owner) === countyId;
      if (turns > REACH_TURNS && !(coronationSeat && Number.isFinite(turns))) continue;

      const defence = this.defenceOf(sim, countyId);
      if (defence > 0 && army.men < defence * ATTACK_MARGIN) continue;

      // Near beats far, empty beats defended, and a walled county is a job
      // for a host with men to spare.
      let score = owner === UNCLAIMED ? 10 : 7;
      score -= turns * 1.6;
      score -= defence / 150;
      // The city where a crown about to win is preparing its coronation
      // outweighs everything: taking it burns half the work.
      if (coronationSeat) score += CORONATION_TARGET_BONUS;

      if (score > bestScore) {
        bestScore = score;
        best = countyId;
      }
    }
    return best;
  }

  /**
   * Sends a host to join a bigger one. Only ever toward a strictly larger
   * host, so two bands can never set off to join each other and spend the war
   * walking past one another.
   */
  private rally(sim: RealmSimulation, army: Army): boolean {
    let rallyPoint: Army | undefined;
    for (const other of sim.armies.of(this.playerId)) {
      if (other.id === army.id || other.countyId === army.countyId) continue;
      if (other.men <= army.men) continue;
      if (!rallyPoint || other.men > rallyPoint.men) rallyPoint = other;
    }
    if (!rallyPoint) return false;

    // Joining up is only worth it while the combined host can still be fed.
    const destination = rallyPoint.marchingTo ?? rallyPoint.countyId;
    if (army.men + rallyPoint.men > supplyLimit(sim.state, destination, this.playerId)) return false;
    return this.march(sim, army, destination);
  }

  /**
   * Orders a march down the same road the player's own order would take —
   * but never blindly into an enemy host standing on the way. That host
   * stops whoever walks in (the zone of control), so it's the real end of
   * the march: go and fight it on purpose if this host can win there, and
   * otherwise don't go at all, rather than sending men down a road they'll
   * only be stopped on.
   */
  private march(sim: RealmSimulation, army: Army, target: number): boolean {
    // Already there (or bound there): staying put *is* the order — a host
    // pressing a siege must keep pressing it, not wander off to rally.
    const origin = army.marchingTo ?? army.countyId;
    if (origin === target) return sim.moveArmy(this.playerId, army.id, target) === undefined;

    const route = sim.routeFor(this.playerId, origin, target);
    if (!route) return false;

    let destination = target;
    const blockedAt = route.findIndex((id, i) => i < route.length - 1 && this.hostileStrengthIn(sim, id) > 0);
    if (blockedAt >= 0) {
      destination = route[blockedAt];
      if (army.men < this.defenceOf(sim, destination) * ATTACK_MARGIN) return false;
    }
    return sim.moveArmy(this.playerId, army.id, destination) === undefined;
  }

  /** Whether a colonist could walk from one county to another without an enemy host anywhere on the road stopping it. */
  private roadIsClear(sim: RealmSimulation, from: number, to: number): boolean {
    const route = sim.routeFor(this.playerId, from, to);
    return route !== undefined && route.every((id) => this.hostileStrengthIn(sim, id) === 0);
  }

  /** Turns a host would take to cover `ticks` of standard marching, at its own pace — Infinity when it can't get there at all. */
  private turnsFor(army: Army, ticks: number | undefined): number {
    if (ticks === undefined) return Infinity;
    return (ticks * marchMultiplier(army.composition)) / TICKS_PER_TURN;
  }

  // --- Reading the board ------------------------------------------------

  private canEnter(sim: RealmSimulation, countyId: number): boolean {
    const owner = sim.state.ownerOf(countyId);
    if (owner === this.playerId || owner === UNCLAIMED) return true;
    return sim.diplomacy.atWar(this.playerId, owner);
  }

  /** Men a crown has under arms, gathering levies included. */
  private fieldStrength(sim: RealmSimulation, playerId: PlayerId): number {
    return sim.armies.of(playerId).reduce((sum, army) => sum + army.men, 0);
  }

  /** What would have to be beaten to take a county: its defenders and its walls. */
  private defenceOf(sim: RealmSimulation, countyId: number): number {
    const owner = sim.state.ownerOf(countyId);
    let total = 0;
    for (const army of sim.armies.in(countyId)) {
      if (army.ownerId !== this.playerId) total += army.men;
    }
    if (owner !== UNCLAIMED) total += sim.state.county(countyId)?.castle?.garrison ?? 0;
    return total;
  }

  private hostileStrengthIn(sim: RealmSimulation, countyId: number): number {
    let total = 0;
    for (const army of sim.armies.in(countyId)) {
      if (army.ownerId !== this.playerId && sim.diplomacy.atWar(this.playerId, army.ownerId)) total += army.men;
    }
    return total;
  }

  /** A county on our border worth pointing the next levy at. */
  private frontierFocus(sim: RealmSimulation): number | undefined {
    const borders = sim.state.bordersOf(this.playerId).filter((id) => this.canEnter(sim, id));
    if (borders.length === 0) return undefined;
    return borders[this.rng.nextInt(0, borders.length)];
  }
}
