import type { Personality } from '../ai/Personality';
import type { PlayerId } from '../Game';
import { PseudoRandom } from '../PseudoRandom';
import type { Army } from './Armies';
import { countyDistances } from './CountyPath';
import { CASTLE_BUILD_COST, nextTier, TIERS, UNCLAIMED, villageFoundCost } from './Realm';
import { levyAvailable } from './RealmEconomy';
import { MIN_LEVY, type RealmSimulation } from './RealmSimulation';

/** Ticks between decisions. Rulers deliberate; they don't twitch. */
const THINK_INTERVAL = 30;

/** Men a kingdom wants standing before it starts a war of its own. */
const WAR_READY_MEN = 260;

/**
 * Below this a host is a warband, not an army: too small to take anything
 * held, so it goes and joins a bigger one instead of dying on its own.
 */
const WARBAND = 90;

/**
 * How much a ruler wants over the defence before it commits. Attacking into
 * even odds is how an army gets fed into a county piecemeal and destroyed,
 * which is the single ugliest thing a strategy AI can do.
 */
const ATTACK_MARGIN = 1.25;

/** How much of the threat a defence tries to bring, so relief actually relieves. */
const RELIEF_MARGIN = 1.15;

/** A county this many marches away is not this army's problem. */
const REACH = 7;

interface Threat {
  countyId: number;
  strength: number;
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
  readonly playerId: PlayerId;
  private readonly personality: Personality;
  private readonly rng: PseudoRandom;
  private readonly offset: number;

  constructor(playerId: PlayerId, personality: Personality, seed: number) {
    this.playerId = playerId;
    this.personality = personality;
    this.rng = new PseudoRandom(seed);
    this.offset = seed % THINK_INTERVAL;
  }

  think(sim: RealmSimulation, tick: number): void {
    if (tick % THINK_INTERVAL !== this.offset) return;

    const kingdom = sim.state.kingdoms.get(this.playerId);
    if (!kingdom || kingdom.countyCount === 0) return;

    this.develop(sim, kingdom.gold);
    this.negotiate(sim);
    this.muster(sim, kingdom.gold);
    this.command(sim);
  }

  // --- Peace ------------------------------------------------------------

  /** Peacetime: settle empty land, raise up what's there, wall the border. */
  private develop(sim: RealmSimulation, gold: number): void {
    const held = [...sim.state.countiesOf(this.playerId)];

    // Somewhere unsettled is the best return on a purse.
    const empty = held.filter((id) => !sim.state.county(id)?.settlement);
    if (empty.length > 0 && gold >= villageFoundCost(sim.state.settlementCount(this.playerId))) {
      sim.foundVillage(this.playerId, empty[this.rng.nextInt(0, empty.length)]);
      return;
    }

    // A settlement that has outgrown its walls is worth raising up.
    for (const id of held) {
      const settlement = sim.state.county(id)?.settlement;
      if (!settlement) continue;
      const target = nextTier(settlement.tier);
      if (!target) continue;

      const full = settlement.population >= TIERS[settlement.tier].populationCap * 0.75;
      if (full && gold >= TIERS[target].upgradeCost) {
        sim.upgradeSettlement(this.playerId, id);
        return;
      }
    }

    this.fortify(sim, held, gold);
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
  private fortify(sim: RealmSimulation, held: number[], gold: number): void {
    // Never the last of the treasury: walls are the thing to buy with a
    // surplus, not the thing to go broke on.
    if (gold < CASTLE_BUILD_COST * 3) return;
    if (sim.state.castleCount(this.playerId) >= Math.max(1, Math.floor(sim.state.settlementCount(this.playerId) / 2))) {
      return;
    }

    const unwalled = held.filter((id) => {
      const county = sim.state.county(id);
      return !(county?.castle && county.castle.garrison > 0);
    });

    const embattled = unwalled.filter((id) =>
      (sim.state.map.info(id)?.neighbours ?? []).some((n) => {
        const owner = sim.state.ownerOf(n);
        return owner !== this.playerId && owner !== UNCLAIMED && sim.diplomacy.atWar(this.playerId, owner);
      }),
    );
    if (embattled.length > 0) {
      sim.buildCastle(this.playerId, embattled[this.rng.nextInt(0, embattled.length)]);
      return;
    }

    if (this.rng.next() > this.personality.defensiveness) return;
    const frontier = unwalled.filter((id) =>
      (sim.state.map.info(id)?.neighbours ?? []).some((n) => sim.state.ownerOf(n) !== this.playerId),
    );
    if (frontier.length > 0) sim.buildCastle(this.playerId, frontier[this.rng.nextInt(0, frontier.length)]);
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

      // Losing badly is a reason to treat, not a reason to try harder.
      const theirs = this.fieldStrength(sim, other.id);
      const outmatched = theirs > mine * (1.7 + this.personality.riskTolerance * 0.6);
      if (outmatched && this.rng.next() < 0.6) sim.makePeace(this.playerId, other.id);
    }

    if (mine < WAR_READY_MEN) return;
    if (this.rng.next() > this.personality.aggression * 0.6) return;

    const target = this.weakestNeighbour(sim);
    if (target === undefined) return;

    // A bold ruler needs less of an edge before it starts something, but
    // nobody sane declares war while plainly weaker.
    const edge = ATTACK_MARGIN - this.personality.riskTolerance * 0.35;
    if (mine < this.fieldStrength(sim, target) * edge) return;
    sim.declareWar(this.playerId, target);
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

    // A deep treasury buys more men rather than sitting idle — otherwise a
    // large realm simply hoards and gold stops meaning anything to it. The
    // ceiling has to keep climbing well past what a small kingdom can afford,
    // or a rich crown that has run out of things to build just sits on it.
    const ceiling = WAR_READY_MEN * (1 + Math.min(12, gold / 1000));
    if (inField >= ceiling) return;
    if (levyAvailable(sim.state, this.playerId) < MIN_LEVY) return;
    if (this.rng.next() > 0.5 + this.personality.aggression * 0.4) return;

    const focus = this.threats(sim)[0]?.countyId ?? this.frontierFocus(sim);
    const where = this.musterCounty(sim, focus);
    if (where !== undefined) sim.raiseArmy(this.playerId, where, ceiling - inField);
  }

  /** A held county near the action with no enemy standing in it. */
  private musterCounty(sim: RealmSimulation, focus: number | undefined): number | undefined {
    const held = [...sim.state.countiesOf(this.playerId)];
    if (held.length === 0) return undefined;

    const safe = held.filter((id) => !this.hostileStrengthIn(sim, id));
    const pool = safe.length > 0 ? safe : held;
    if (focus === undefined) return pool[0];

    const distances = countyDistances(sim.state.map, focus);
    let best = pool[0];
    let bestDistance = Infinity;
    for (const id of pool) {
      const distance = distances.get(id) ?? Infinity;
      // A settled county is a better staging post than empty ground.
      const settled = sim.state.county(id)?.settlement ? 0 : 0.5;
      if (distance + settled < bestDistance) {
        bestDistance = distance + settled;
        best = id;
      }
    }
    return best;
  }

  // --- War --------------------------------------------------------------

  /**
   * Where every host goes. Relief first and in enough strength to matter,
   * then whatever is left either takes something or goes to join the men who
   * can.
   */
  private command(sim: RealmSimulation): void {
    const idle = sim.armies.of(this.playerId).filter((army) => army.marchingTo === undefined);
    if (idle.length === 0) return;

    const committed = new Set<number>();
    this.defend(sim, idle, committed);

    for (const army of idle) {
      if (committed.has(army.id)) continue;

      // A warband is not worth spending on its own.
      if (army.men < WARBAND && this.rally(sim, army)) continue;

      const target = this.objectiveFor(sim, army);
      if (target !== undefined) {
        sim.moveArmy(this.playerId, army.id, target);
        continue;
      }

      // Nothing it can take alone — go and make a bigger host of it.
      this.rally(sim, army);
    }
  }

  /**
   * Sends hosts to counties of ours an enemy has entered or is marching on,
   * nearest first, until enough men are on the way to actually beat them.
   * Answering an invasion with one band at a time is worse than not answering.
   */
  private defend(sim: RealmSimulation, idle: readonly Army[], committed: Set<number>): void {
    for (const threat of this.threats(sim)) {
      let relief = sim.armies.strengthIn(threat.countyId, this.playerId);
      if (relief >= threat.strength * RELIEF_MARGIN) continue;

      const distances = countyDistances(sim.state.map, threat.countyId, (id) => this.canEnter(sim, id));
      const available = idle
        .filter((army) => !committed.has(army.id) && army.countyId !== threat.countyId)
        .map((army) => ({ army, hops: distances.get(army.countyId) ?? Infinity }))
        .filter((entry) => entry.hops <= REACH)
        .sort((a, b) => a.hops - b.hops || b.army.men - a.army.men);

      for (const { army } of available) {
        if (relief >= threat.strength * RELIEF_MARGIN) break;
        if (sim.moveArmy(this.playerId, army.id, threat.countyId) !== undefined) continue;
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
    const distances = countyDistances(sim.state.map, army.countyId, (id) => this.canEnter(sim, id));

    let best: number | undefined;
    let bestScore = -Infinity;

    for (const countyId of sim.state.bordersOf(this.playerId)) {
      const owner = sim.state.ownerOf(countyId);
      if (owner !== UNCLAIMED && !sim.diplomacy.atWar(this.playerId, owner)) continue;

      const hops = distances.get(countyId);
      if (hops === undefined || hops > REACH) continue;

      const defence = this.defenceOf(sim, countyId);
      if (defence > 0 && army.men < defence * ATTACK_MARGIN) continue;

      // Near beats far, empty beats defended, and a walled county is a job
      // for a host with men to spare.
      let score = owner === UNCLAIMED ? 10 : 7;
      score -= hops * 1.6;
      score -= defence / 150;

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

    const destination = rallyPoint.marchingTo ?? rallyPoint.countyId;
    return sim.moveArmy(this.playerId, army.id, destination) === undefined;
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
