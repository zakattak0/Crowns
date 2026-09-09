import { Diplomacy } from '../diplomacy/Diplomacy';
import type { PlayerId } from '../Game';
import { PseudoRandom } from '../PseudoRandom';
import { PERSONALITY_ARCHETYPES, randomPersonality, type PersonalityArchetype } from '../ai/Personality';
import { Armies, MIN_HOST } from './Armies';
import { findCountyPath } from './CountyPath';
import type { CountyMap } from './CountyMap';
import {
  CASTLE_GARRISON,
  CASTLE_BUILD_COST,
  CASTLE_UPKEEP_PER_TICK,
  createKingdom,
  nextTier,
  SettlementTier,
  TIERS,
  UNCLAIMED,
  villageFoundCost,
} from './Realm';
import { collectIncome, drawLevy, levyAvailable, LEVY_GOLD_PER_MAN } from './RealmEconomy';
import { Musters, type Muster } from './Musters';
import { RealmState } from './RealmState';
import type { RealmUpdate } from './RealmUpdate';
import { RealmAI } from './RealmAI';
import { resolveWarfare } from './Warfare';

/** Share of all counties a kingdom must hold to win outright. */
const DOMINATION_SHARE = 0.7;

/**
 * Smallest levy worth raising. Low enough that the village a kingdom starts
 * with can call up a warband on the first day — a crown that has to sit and
 * wait before it may do anything at all just reads as a broken button.
 */
export const MIN_LEVY = 20;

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

/**
 * A tick of the medieval game: settlements grow and pay tax, armies march,
 * battles and sieges resolve, and counties change hands. Framework-agnostic —
 * the worker just calls step().
 */
export class RealmSimulation {
  readonly state: RealmState;
  readonly armies = new Armies();
  readonly musters = new Musters();
  readonly diplomacy = new Diplomacy();
  private readonly random: PseudoRandom;
  private readonly eliminated = new Set<PlayerId>();
  private readonly rulers: RealmAI[] = [];
  /** Announcements raised by orders between ticks, flushed on the next step. */
  private pending: RealmUpdate[] = [];
  private tick = 0;
  private gameOverAnnounced = false;

  constructor(map: CountyMap, seed = 1337) {
    this.state = new RealmState(map);
    this.random = new PseudoRandom(seed);
  }

  get currentTick(): number {
    return this.tick;
  }

  /** Founds a kingdom: it takes its home county and raises a village there. */
  foundKingdom(setup: KingdomSetup): void {
    const kingdom = createKingdom(setup.id, setup.name, setup.color);
    this.state.addKingdom(kingdom);
    this.state.setOwner(setup.homeCounty, setup.id);

    const county = this.state.county(setup.homeCounty);
    if (county) county.settlement = { tier: SettlementTier.Village, population: 320 };

    // The founding has to be announced, or the map never learns the crown
    // exists and the county shows as unclaimed.
    this.pending.push({ type: 'county-owner-changed', countyId: setup.homeCounty, owner: setup.id });
    this.announceCounty(setup.homeCounty);
  }

  /** Reports whatever now stands in a county: its settlement and its walls. */
  private announceCounty(countyId: number): void {
    const county = this.state.county(countyId);
    if (!county) return;

    if (county.settlement) {
      this.pending.push({
        type: 'settlement-changed',
        countyId,
        tier: county.settlement.tier,
        population: county.settlement.population,
      });
    }
    this.pending.push({
      type: 'castle-changed',
      countyId,
      garrison: county.castle?.garrison ?? 0,
      standing: (county.castle?.garrison ?? 0) > 0,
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
    if (!county.settlement) return 'There is nothing here to raise up.';

    const target = nextTier(county.settlement.tier);
    if (!target) return 'A city is as large as a settlement grows.';

    const cost = TIERS[target].upgradeCost;
    if (kingdom.gold < cost) return `Not enough gold — that costs ${cost}.`;

    kingdom.gold -= cost;
    county.settlement.tier = target;
    this.announceCounty(countyId);
    return undefined;
  }

  /** Founds a village in a held county that has no settlement yet. */
  foundVillage(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'That county is not yours.';
    if (county.settlement) return 'This county already has a settlement.';

    const cost = villageFoundCost(this.state.settlementCount(playerId));
    if (kingdom.gold < cost) return `Not enough gold — that costs ${cost}.`;

    kingdom.gold -= cost;
    county.settlement = { tier: SettlementTier.Village, population: 90 };
    this.announceCounty(countyId);
    return undefined;
  }

  buildCastle(playerId: PlayerId, countyId: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'That county is not yours.';
    if (county.castle && county.castle.garrison > 0) return 'A castle already stands here.';
    if (kingdom.gold < CASTLE_BUILD_COST) return `Not enough gold — a castle costs ${CASTLE_BUILD_COST}.`;

    kingdom.gold -= CASTLE_BUILD_COST;
    county.castle = { garrison: CASTLE_GARRISON, upkeep: CASTLE_UPKEEP_PER_TICK };
    this.announceCounty(countyId);
    return undefined;
  }

  /** Calls up a levy in a county, taking men out of the kingdom's population. */
  raiseArmy(playerId: PlayerId, countyId: number, requested: number): string | undefined {
    const county = this.state.county(countyId);
    const kingdom = this.state.kingdoms.get(playerId);
    if (!county || !kingdom) return 'No such county.';
    if (county.owner !== playerId) return 'You can only raise men in your own lands.';

    const available = levyAvailable(this.state, playerId);
    const men = Math.min(requested, available);
    if (men < MIN_LEVY) return 'Not enough men to muster — your lands need to grow.';

    const cost = men * LEVY_GOLD_PER_MAN;
    if (kingdom.gold < cost) return `Not enough gold — mustering ${Math.round(men)} men costs ${Math.round(cost)}.`;

    kingdom.gold -= cost;
    const drawn = drawLevy(this.state, playerId, men);

    // The men are paid for and off the farms, but they are not an army yet —
    // they have to gather first, and a bigger host gathers more slowly.
    const muster = this.musters.begin(playerId, countyId, drawn);
    this.pending.push({ type: 'muster-changed', ...musterFields(muster) });
    return undefined;
  }

  /** Men a crown has called up but not yet gathered. */
  musteringMen(playerId: PlayerId): number {
    return this.musters.gatheringFor(playerId);
  }

  /**
   * Peels men off a host into one of their own, so a player can leave a
   * garrison behind and press on with the rest.
   */
  splitArmy(playerId: PlayerId, armyId: number, men: number): string | undefined {
    const army = this.armies.get(armyId);
    if (!army || army.ownerId !== playerId) return 'No such army.';
    if (army.marchingTo !== undefined) return 'You cannot divide a host on the march.';

    const split = this.armies.split(armyId, Math.round(men));
    if (!split) return `Each host must keep at least ${MIN_HOST} men.`;
    return undefined;
  }

  /** Merges a crown's hosts standing in one county, announcing the ones absorbed. */
  private absorb(countyId: number, ownerId: PlayerId): void {
    for (const armyId of this.armies.mergeIn(countyId, ownerId)) {
      this.pending.push({ type: 'army-disbanded', armyId });
    }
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

    const owner = this.state.ownerOf(target);
    if (!this.canEnter(playerId, target)) {
      const blocked = this.diplomacy.attackBlockedReason(playerId, owner);
      return blocked ?? 'You are not at war with them — declare war first.';
    }

    const origin = army.marchingTo ?? army.countyId;
    if (origin === target) {
      if (army.marchingTo !== undefined) this.armies.halt(armyId);
      return undefined;
    }

    const route = findCountyPath(this.state.map, origin, target, (id) => this.canEnter(playerId, id));
    if (!route) return 'No road leads there — the way is barred.';

    if (army.marchingTo !== undefined) {
      this.armies.reroute(armyId, route);
      return undefined;
    }
    if (!this.armies.orderRoute(this.state.map, armyId, route)) return 'They cannot reach that county.';
    return undefined;
  }

  /** Calls an army off the road; it stops at the end of the leg it is walking. */
  haltArmy(playerId: PlayerId, armyId: number): void {
    const army = this.armies.get(armyId);
    if (army && army.ownerId === playerId) this.armies.halt(armyId);
  }

  disbandArmy(playerId: PlayerId, armyId: number): void {
    const army = this.armies.get(armyId);
    if (army && army.ownerId === playerId) this.armies.disband(armyId);
  }

  /**
   * Declares war. Queued as an announcement rather than applied silently: a
   * war nobody is told about may as well not have happened, and the feed and
   * the AI both learn of it here.
   */
  declareWar(playerId: PlayerId, targetId: PlayerId): string | undefined {
    const blocked = this.diplomacy.attackBlockedReason(playerId, targetId);
    if (blocked) return blocked;
    if (!this.diplomacy.declareWar(playerId, targetId)) return 'You are already at war with them.';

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

  makePeace(playerId: PlayerId, targetId: PlayerId): string | undefined {
    if (!this.diplomacy.atWar(playerId, targetId)) return 'You are not at war with them.';
    if (!this.diplomacy.agreePeace(playerId, targetId, this.tick)) return 'They will not treat with you.';

    this.pending.push({
      type: 'diplomacy-changed',
      a: playerId,
      b: targetId,
      relation: 'truce',
      event: 'agreed',
      expiresAtTick: this.diplomacy.standing(playerId, targetId).expiresAtTick,
    });
    return undefined;
  }

  // --- Tick --------------------------------------------------------------

  step(): RealmUpdate[] {
    this.tick++;
    const updates: RealmUpdate[] = [];

    for (const ruler of this.rulers) ruler.think(this, this.tick);

    updates.push(...this.pending);
    this.pending = [];

    // A muster needs the village it was called in: lose the county and the
    // men never arrive.
    for (const muster of this.musters.all()) {
      if (this.state.ownerOf(muster.countyId) === muster.ownerId) continue;
      this.musters.abandon(muster.id);
      updates.push({ type: 'muster-ended', musterId: muster.id, countyId: muster.countyId });
    }

    for (const muster of this.musters.step()) {
      this.armies.raise(muster.ownerId, muster.countyId, muster.men);
      // New men join whatever host already stands there rather than forming a
      // second marker on the same spot; dividing is the way back out of that.
      this.absorb(muster.countyId, muster.ownerId);
      updates.push({ type: 'muster-ended', musterId: muster.id, countyId: muster.countyId });
    }
    for (const muster of this.musters.all()) {
      updates.push({ type: 'muster-changed', ...musterFields(muster) });
    }

    const arrivals = this.armies.step();

    // Everything still travelling goes back on the road first. Two hosts can
    // finish a leg in the same county on the same tick, and a host merely
    // passing through must never be counted as standing there — so nothing
    // merges until every marcher has set off again.
    for (const arrival of arrivals) {
      if (arrival.journeyComplete) continue;
      const { army } = arrival;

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

    const warfare = resolveWarfare(this.state, this.armies, this.diplomacy, this.random);
    for (const battle of warfare.battles) {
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
      });
    }
    for (const change of warfare.taken) {
      updates.push({ type: 'county-owner-changed', countyId: change.countyId, owner: change.to });
      const county = this.state.county(change.countyId);
      if (county?.castle) {
        updates.push({
          type: 'castle-changed',
          countyId: change.countyId,
          garrison: county.castle.garrison,
          standing: county.castle.garrison > 0,
        });
      }
    }

    // Armies wiped out in battle stop existing.
    for (const army of this.armies.all()) {
      updates.push({
        type: 'army-moved',
        armyId: army.id,
        ownerId: army.ownerId,
        countyId: army.countyId,
        marchingTo: army.marchingTo,
        fraction: this.armies.marchFraction(army),
        men: army.men,
        route: army.route,
      });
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
      });

      if (kingdom.countyCount === 0 && !this.eliminated.has(kingdom.id)) {
        this.eliminated.add(kingdom.id);
        this.diplomacy.forget(kingdom.id);
        this.armies.removeAllOf(kingdom.id);
        this.musters.removeAllOf(kingdom.id);
        updates.push({ type: 'nation-eliminated', playerId: kingdom.id });
      }
    }

    if (!this.gameOverAnnounced) {
      const outcome = this.checkVictory();
      if (outcome) {
        this.gameOverAnnounced = true;
        updates.push({ type: 'game-over', winnerId: outcome.winnerId, reason: outcome.reason });
      }
    }

    updates.push({ type: 'tick', tick: this.tick });
    return updates;
  }

  private checkVictory(): { winnerId: PlayerId; reason: 'domination' | 'elimination' } | undefined {
    if (this.state.kingdoms.size < 2) return undefined;

    for (const kingdom of this.state.kingdoms.values()) {
      if (kingdom.countyCount / this.state.map.count >= DOMINATION_SHARE) {
        return { winnerId: kingdom.id, reason: 'domination' };
      }
    }

    const standing = [...this.state.kingdoms.values()].filter((k) => k.countyCount > 0);
    if (standing.length === 1) return { winnerId: standing[0].id, reason: 'elimination' };
    return undefined;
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

/** How often settlement populations and garrisons are re-reported. */
const SETTLEMENT_REFRESH_TICKS = 12;

