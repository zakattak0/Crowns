import type { Personality } from '../ai/Personality';
import { BuildingType } from '../economy/BuildingType';
import type { Execution, SimulationContext } from '../execution/Execution';
import type { PlayerId } from '../Game';
import type { GameState } from '../GameState';
import { Relation } from './Diplomacy';

/**
 * How the AI answers a proposal. Nations aren't pushovers -- an alliance with
 * the runaway leader or a truce while you're winning are both bad deals, and
 * a nation that took either would make the diplomacy meaningless.
 */
export interface ProposalJudge {
  personalityOf(playerId: PlayerId): Personality | undefined;
}

/** How far ahead this nation is of its nearest competitor. */
const RUNAWAY_LEADER_RATIO = 2.2;

/** Below this appetite for a free hand, a nation will sign an alliance. */
const ALLIANCE_WILLINGNESS_THRESHOLD = 0.2;

/** Below this interest in profit, a nation turns down a trade pact. */
const TRADE_APPETITE_THRESHOLD = 0.35;

/**
 * Whether a nation dwarfs every other still standing. Measured against the
 * next-largest rival rather than a share of claimed land: early on, two
 * nations each hold half of everything settled without either being close to
 * winning, and a share test reads that as dominance.
 */
function dominatesEveryone(state: GameState, playerId: PlayerId): boolean {
  const own = state.players.get(playerId)?.tileCount ?? 0;
  let largestRival = 0;
  for (const player of state.players.values()) {
    if (player.id !== playerId) largestRival = Math.max(largestRival, player.tileCount);
  }
  return own > largestRival * RUNAWAY_LEADER_RATIO;
}

/**
 * Proposes an alliance. Alliances forbid attacks in both directions and
 * lapse on their own, so they're a real commitment rather than a permanent
 * safe border.
 */
export class ProposeAllianceExecution implements Execution {
  readonly type = 'propose-alliance';
  readonly playerId: PlayerId;
  readonly targetId: PlayerId;
  private readonly judge: ProposalJudge;

  constructor(playerId: PlayerId, targetId: PlayerId, judge: ProposalJudge) {
    this.playerId = playerId;
    this.targetId = targetId;
    this.judge = judge;
  }

  apply({ state, diplomacy, tick, updates }: SimulationContext): void {
    const proposer = state.players.get(this.playerId);
    const target = state.players.get(this.targetId);
    if (!proposer || !target || this.playerId === this.targetId) return;

    const reject = (reason: string) => {
      updates.push({ type: 'proposal-rejected', from: this.playerId, to: this.targetId, kind: 'alliance', reason });
    };

    const relation = diplomacy.relation(this.playerId, this.targetId);
    if (relation === Relation.Alliance) {
      reject('You are already allied.');
      return;
    }
    if (relation === Relation.War) {
      reject('You are at war — sue for peace before proposing an alliance.');
      return;
    }

    const personality = this.judge.personalityOf(this.targetId);
    // No personality means another human-controlled nation; nothing to ask.
    if (!personality) {
      reject('They will not answer.');
      return;
    }

    // Nobody ties themselves to whoever is about to win outright. Measured
    // against claimed land, so it tracks who is actually dominant rather than
    // how much of the map happens to be settled.
    if (dominatesEveryone(state, this.playerId)) {
      reject('They fear you are already too strong, and will not tie themselves to you.');
      return;
    }

    // A nation that can offer nothing is not worth a commitment.
    if (proposer.tileCount < target.tileCount * 0.25) {
      reject('They see nothing to gain from allying with someone so small.');
      return;
    }

    // Aggressive nations want a free hand; cautious ones want cover. Tuned so
    // the archetypes genuinely differ: a warlike nation declines, an economic
    // one accepts, and the middle sits close enough to the line that trait
    // jitter makes individual rivals unpredictable.
    const willingness = 0.72 - personality.aggression * 0.55 - personality.riskTolerance * 0.15;
    if (willingness <= ALLIANCE_WILLINGNESS_THRESHOLD) {
      reject('They have no interest in tying their hands.');
      return;
    }

    if (!diplomacy.formAlliance(this.playerId, this.targetId, tick)) {
      reject('They will not answer.');
      return;
    }
    updates.push({
      type: 'diplomacy-changed',
      a: this.playerId,
      b: this.targetId,
      relation: 'alliance',
      event: 'formed',
      expiresAtTick: diplomacy.standing(this.playerId, this.targetId).expiresAtTick,
    });
  }
}

/**
 * Sues for peace, ending a war and binding both sides to a treaty they can't
 * attack through until it lapses.
 */
export class SueForPeaceExecution implements Execution {
  readonly type = 'sue-for-peace';
  readonly playerId: PlayerId;
  readonly targetId: PlayerId;
  private readonly judge: ProposalJudge;

  constructor(playerId: PlayerId, targetId: PlayerId, judge: ProposalJudge) {
    this.playerId = playerId;
    this.targetId = targetId;
    this.judge = judge;
  }

  apply({ state, diplomacy, tick, updates }: SimulationContext): void {
    const suer = state.players.get(this.playerId);
    const target = state.players.get(this.targetId);
    if (!suer || !target || this.playerId === this.targetId) return;

    const reject = (reason: string) => {
      updates.push({ type: 'proposal-rejected', from: this.playerId, to: this.targetId, kind: 'peace', reason });
    };

    const relation = diplomacy.relation(this.playerId, this.targetId);
    if (relation === Relation.Truce) {
      reject('A treaty already holds between you.');
      return;
    }
    if (relation === Relation.Alliance) {
      reject('You are allied — there is no war to end.');
      return;
    }
    if (relation !== Relation.War) {
      // Peace with someone you aren't fighting is just a non-aggression pact.
      if (!diplomacy.agreePeace(this.playerId, this.targetId, tick)) {
        reject('They will not answer.');
        return;
      }
      updates.push({
        type: 'diplomacy-changed',
        a: this.playerId,
        b: this.targetId,
        relation: 'truce',
        event: 'agreed',
        expiresAtTick: diplomacy.standing(this.playerId, this.targetId).expiresAtTick,
      });
      return;
    }

    const personality = this.judge.personalityOf(this.targetId);
    if (!personality) {
      reject('They will not answer.');
      return;
    }

    // A nation that is winning the war has no reason to stop fighting it --
    // and it's *their* position that decides, not the suer's.
    const suerShare = suer.tileCount / Math.max(1, suer.tileCount + target.tileCount);
    const targetIsWinning = suerShare < 0.45;
    const appetite = personality.aggression * 0.6 + personality.riskTolerance * 0.2;

    if (targetIsWinning && appetite > 0.45) {
      reject('They believe they are winning and fight on.');
      return;
    }

    if (!diplomacy.agreePeace(this.playerId, this.targetId, tick)) {
      reject('They will not answer.');
      return;
    }
    updates.push({
      type: 'diplomacy-changed',
      a: this.playerId,
      b: this.targetId,
      relation: 'truce',
      event: 'agreed',
      expiresAtTick: diplomacy.standing(this.playerId, this.targetId).expiresAtTick,
    });
  }
}

/**
 * Proposes a trade pact: merchant shipping between the two nations' ports.
 * Both sides must actually have a port, because the pact is worthless
 * otherwise -- there would be nowhere for the ships to sail from or to.
 */
export class ProposeTradePactExecution implements Execution {
  readonly type = 'propose-trade-pact';
  readonly playerId: PlayerId;
  readonly targetId: PlayerId;
  private readonly judge: ProposalJudge;

  constructor(playerId: PlayerId, targetId: PlayerId, judge: ProposalJudge) {
    this.playerId = playerId;
    this.targetId = targetId;
    this.judge = judge;
  }

  apply({ state, economy, diplomacy, updates }: SimulationContext): void {
    const proposer = state.players.get(this.playerId);
    const target = state.players.get(this.targetId);
    if (!proposer || !target || this.playerId === this.targetId) return;

    const reject = (reason: string) => {
      updates.push({ type: 'proposal-rejected', from: this.playerId, to: this.targetId, kind: 'trade', reason });
    };

    if (diplomacy.hasTradePact(this.playerId, this.targetId)) {
      reject('You already trade with them.');
      return;
    }
    if (diplomacy.atWar(this.playerId, this.targetId)) {
      reject('You are at war — there is no trade to be had.');
      return;
    }

    // A pact needs a harbour at both ends or no ship can ever sail.
    if (economy.countOwnedByType(this.playerId, BuildingType.Port) === 0) {
      reject('You have no port for the ships to sail from.');
      return;
    }
    if (economy.countOwnedByType(this.targetId, BuildingType.Port) === 0) {
      reject('They have no port for your ships to reach.');
      return;
    }

    const personality = this.judge.personalityOf(this.targetId);
    if (!personality) {
      reject('They will not answer.');
      return;
    }

    // Trade is an easy yes for a commercial nation and a shrug for a warlike
    // one, but nobody refuses money outright the way they refuse an alliance.
    const appetite = 0.45 + personality.economicFocus * 0.5 - personality.aggression * 0.25;
    if (appetite <= TRADE_APPETITE_THRESHOLD) {
      reject('They see no profit in it.');
      return;
    }

    if (!diplomacy.formTradePact(this.playerId, this.targetId)) {
      reject('They will not answer.');
      return;
    }
    updates.push({ type: 'trade-pact-changed', a: this.playerId, b: this.targetId, active: true });
  }
}

/** Ends a trade pact, stopping shipping between the two nations. */
export class BreakTradePactExecution implements Execution {
  readonly type = 'break-trade-pact';
  readonly playerId: PlayerId;
  readonly targetId: PlayerId;

  constructor(playerId: PlayerId, targetId: PlayerId) {
    this.playerId = playerId;
    this.targetId = targetId;
  }

  apply({ diplomacy, updates }: SimulationContext): void {
    if (!diplomacy.breakTradePact(this.playerId, this.targetId)) return;
    updates.push({ type: 'trade-pact-changed', a: this.playerId, b: this.targetId, active: false });
  }
}

/** Breaks an alliance early, returning both sides to neutral. */
export class BreakAllianceExecution implements Execution {
  readonly type = 'break-alliance';
  readonly playerId: PlayerId;
  readonly targetId: PlayerId;

  constructor(playerId: PlayerId, targetId: PlayerId) {
    this.playerId = playerId;
    this.targetId = targetId;
  }

  apply({ diplomacy, updates }: SimulationContext): void {
    if (diplomacy.relation(this.playerId, this.targetId) !== Relation.Alliance) return;
    diplomacy.reset(this.playerId, this.targetId);
    updates.push({
      type: 'diplomacy-changed',
      a: this.playerId,
      b: this.targetId,
      relation: 'neutral',
      event: 'broken',
      expiresAtTick: 0,
    });
  }
}
