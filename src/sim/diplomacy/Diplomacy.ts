import type { PlayerId } from '../Game';

/**
 * How two nations stand toward each other. Nations begin at `neutral` -- not
 * friends, but not fighting either -- so a war is something a player chooses
 * to start rather than the default state of the map.
 */
export const Relation = {
  /** No agreement either way. Attacking from here starts a war. */
  Neutral: 'neutral',
  War: 'war',
  /** A peace treaty: neither side may attack until it lapses. */
  Truce: 'truce',
  Alliance: 'alliance',
} as const;
export type Relation = (typeof Relation)[keyof typeof Relation];

/** Ticks a peace treaty holds before lapsing back to neutral. ~2.5 minutes at 12 ticks/s. */
export const TRUCE_DURATION_TICKS = 1800;

/** Alliances run the same length, so both agreements feel like the same kind of commitment. */
export const ALLIANCE_DURATION_TICKS = 1800;

/** Nations must wait this long after a war ends before the same pair can fight again. */
export interface Standing {
  relation: Relation;
  /** Tick the current agreement lapses; ignored for neutral and war. */
  expiresAtTick: number;
  /** Tick this standing began, so a war's age can be asked about. */
  sinceTick: number;
}

const NEUTRAL_STANDING: Standing = { relation: Relation.Neutral, expiresAtTick: 0, sinceTick: 0 };

/** Unordered pair key, so a relation is symmetric by construction. */
function pairKey(a: PlayerId, b: PlayerId): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

export interface StandingChange {
  a: PlayerId;
  b: PlayerId;
  relation: Relation;
}

/**
 * The diplomatic state of the world. Relations are symmetric and stored once
 * per pair, which is what makes "are we at war?" impossible to answer
 * differently depending on which side you ask.
 */
export class Diplomacy {
  private readonly standings = new Map<string, Standing>();
  /**
   * Trade pacts sit alongside the war/peace standing rather than replacing
   * it: two neutral nations can trade, and an alliance doesn't imply one.
   * They don't expire — but war tears them up, which is what gives a pact
   * something to lose.
   */
  private readonly tradePacts = new Set<string>();

  hasTradePact(a: PlayerId, b: PlayerId): boolean {
    return this.tradePacts.has(pairKey(a, b));
  }

  formTradePact(a: PlayerId, b: PlayerId): boolean {
    if (a === b || this.atWar(a, b) || this.hasTradePact(a, b)) return false;
    this.tradePacts.add(pairKey(a, b));
    return true;
  }

  breakTradePact(a: PlayerId, b: PlayerId): boolean {
    return this.tradePacts.delete(pairKey(a, b));
  }

  /** Every nation this player currently trades with. */
  tradePartnersOf(playerId: PlayerId): PlayerId[] {
    const partners: PlayerId[] = [];
    for (const key of this.tradePacts) {
      const [a, b] = key.split(':').map(Number);
      if (a === playerId) partners.push(b);
      else if (b === playerId) partners.push(a);
    }
    return partners;
  }

  standing(a: PlayerId, b: PlayerId): Standing {
    return this.standings.get(pairKey(a, b)) ?? NEUTRAL_STANDING;
  }

  relation(a: PlayerId, b: PlayerId): Relation {
    return this.standing(a, b).relation;
  }

  atWar(a: PlayerId, b: PlayerId): boolean {
    return this.relation(a, b) === Relation.War;
  }

  /**
   * How long two nations have been fighting. A war that can be called off the
   * moment it is declared is not a war, so callers use this to refuse a peace
   * nobody has yet bled for.
   */
  warAge(a: PlayerId, b: PlayerId, tick: number): number {
    const standing = this.standing(a, b);
    return standing.relation === Relation.War ? tick - standing.sinceTick : 0;
  }

  allied(a: PlayerId, b: PlayerId): boolean {
    return this.relation(a, b) === Relation.Alliance;
  }

  /**
   * Whether `attacker` is permitted to attack `defender` at all. A treaty or
   * an alliance forbids it; anything else is fair game, declaring war if
   * they weren't already fighting.
   */
  canAttack(attacker: PlayerId, defender: PlayerId): boolean {
    const relation = this.relation(attacker, defender);
    return relation !== Relation.Truce && relation !== Relation.Alliance;
  }

  /** Ends a peace treaty early, leaving the two crowns merely at peace. Anything else is left as it is. */
  endTruce(a: PlayerId, b: PlayerId): void {
    if (this.relation(a, b) === Relation.Truce) this.standings.delete(pairKey(a, b));
  }

  /** Reason an attack is forbidden, for a message the player can act on. */
  attackBlockedReason(attacker: PlayerId, defender: PlayerId): string | undefined {
    const relation = this.relation(attacker, defender);
    if (relation === Relation.Alliance) return 'You are allied with them — break the alliance first.';
    if (relation === Relation.Truce) return 'A peace treaty holds between you — you cannot attack yet.';
    return undefined;
  }

  declareWar(a: PlayerId, b: PlayerId, tick = 0): boolean {
    if (a === b || !this.canAttack(a, b)) return false;
    if (this.relation(a, b) === Relation.War) return false;
    this.standings.set(pairKey(a, b), { relation: Relation.War, expiresAtTick: 0, sinceTick: tick });
    // You don't keep trading with someone you've just invaded.
    this.tradePacts.delete(pairKey(a, b));
    return true;
  }

  agreePeace(a: PlayerId, b: PlayerId, tick: number): boolean {
    if (a === b) return false;
    if (this.relation(a, b) === Relation.Alliance) return false; // already better than peace
    this.standings.set(pairKey(a, b), {
      relation: Relation.Truce,
      expiresAtTick: tick + TRUCE_DURATION_TICKS,
      sinceTick: tick,
    });
    return true;
  }

  formAlliance(a: PlayerId, b: PlayerId, tick: number): boolean {
    if (a === b) return false;
    if (this.relation(a, b) === Relation.War) return false; // make peace first
    this.standings.set(pairKey(a, b), {
      relation: Relation.Alliance,
      expiresAtTick: tick + ALLIANCE_DURATION_TICKS,
      sinceTick: tick,
    });
    return true;
  }

  /** Ends a war outright, e.g. when one side is wiped off the map. */
  reset(a: PlayerId, b: PlayerId): void {
    this.standings.delete(pairKey(a, b));
  }

  /** Drops every agreement involving a nation that no longer exists. */
  forget(playerId: PlayerId): void {
    for (const key of [...this.standings.keys()]) {
      const [a, b] = key.split(':');
      if (Number(a) === playerId || Number(b) === playerId) this.standings.delete(key);
    }
    for (const key of [...this.tradePacts]) {
      const [a, b] = key.split(':');
      if (Number(a) === playerId || Number(b) === playerId) this.tradePacts.delete(key);
    }
  }

  /**
   * Lapses expired treaties and alliances back to neutral. Both are temporary
   * on purpose: a permanent alliance would freeze the map, and a permanent
   * truce would make the first peace deal the last move of the game.
   */
  step(tick: number): StandingChange[] {
    const lapsed: StandingChange[] = [];

    for (const [key, standing] of this.standings) {
      const temporary = standing.relation === Relation.Truce || standing.relation === Relation.Alliance;
      if (!temporary || tick < standing.expiresAtTick) continue;

      this.standings.delete(key);
      const [a, b] = key.split(':').map(Number);
      lapsed.push({ a, b, relation: standing.relation });
    }

    return lapsed;
  }

  /** Every nation this player is currently allied with. */
  alliesOf(playerId: PlayerId): PlayerId[] {
    const allies: PlayerId[] = [];
    for (const [key, standing] of this.standings) {
      if (standing.relation !== Relation.Alliance) continue;
      const [a, b] = key.split(':').map(Number);
      if (a === playerId) allies.push(b);
      else if (b === playerId) allies.push(a);
    }
    return allies;
  }

  /** Snapshot of everything involving this player, for the HUD. */
  standingsFor(playerId: PlayerId): Array<{ other: PlayerId; relation: Relation; expiresAtTick: number }> {
    const result: Array<{ other: PlayerId; relation: Relation; expiresAtTick: number }> = [];
    for (const [key, standing] of this.standings) {
      const [a, b] = key.split(':').map(Number);
      if (a === playerId) result.push({ other: b, ...standing });
      else if (b === playerId) result.push({ other: a, ...standing });
    }
    return result;
  }
}
