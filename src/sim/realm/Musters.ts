import type { PlayerId } from '../Game';
import { normalizeComposition, totalOf, type Composition } from './UnitTypes';
import { wholeTurns } from './Turns';

/**
 * Work to call up a levy at all, before its size is counted. Turned into
 * ticks by dividing by the settlement's Production rate, so it is always
 * visible gathering for a while before it exists — a rival army that appears
 * between one glance and the next looks conjured, however honestly its men
 * were paid for.
 */
export const MUSTER_BASE_WORK = 40;

/**
 * Work per man on top of that. Word has to reach the villages and the men
 * have to walk in, so a great host takes noticeably longer to gather than a
 * warband — which is what makes calling one up a decision made in advance
 * rather than the instant an enemy appears.
 */
export const MUSTER_WORK_PER_MAN = 0.11;

/** However productive the settlement, a muster is never announced and ready in the same breath. */
export const MIN_MUSTER_TICKS = 8;

/** Work required to raise a levy of this size — what a settlement's Production has to work through. */
export function musterWork(men: number): number {
  return MUSTER_BASE_WORK + men * MUSTER_WORK_PER_MAN;
}

/**
 * Ticks a muster of this size actually takes, given the settlement's current
 * Production rate. A village musters at the same pace the game always had;
 * a city, or a county a Worker has improved, calls up the same host faster —
 * training time is no longer a plain function of the levy's size alone.
 */
export function musterTicks(men: number, productionPerTick: number): number {
  return wholeTurns(Math.max(MIN_MUSTER_TICKS, musterWork(men) / Math.max(0.01, productionPerTick)));
}

/** Men on their way to the muster field, not yet an army. */
export interface Muster {
  id: number;
  ownerId: PlayerId;
  countyId: number;
  men: number;
  /** What it will be once it arrives — Infantry unless raised otherwise. */
  composition: Composition;
  ticksRemaining: number;
  totalTicks: number;
}

/**
 * Levies being gathered. They are deliberately not armies yet: the gold and
 * the men are already spent, but nothing stands in the field until the
 * mustering is done — so a crown that waits until the enemy is at the border
 * has waited too long.
 */
export class Musters {
  private readonly musters = new Map<number, Muster>();
  private nextId = 1;

  begin(
    ownerId: PlayerId,
    countyId: number,
    men: number,
    productionPerTick: number,
    composition?: Partial<Composition>,
  ): Muster {
    const totalTicks = musterTicks(men, productionPerTick);
    const filled = normalizeComposition(composition ?? {}, men);
    const muster: Muster = {
      id: this.nextId++,
      ownerId,
      countyId,
      men: totalOf(filled),
      composition: filled,
      ticksRemaining: totalTicks,
      totalTicks,
    };
    this.musters.set(muster.id, muster);
    return muster;
  }

  all(): readonly Muster[] {
    return [...this.musters.values()];
  }

  in(countyId: number): Muster[] {
    return this.all().filter((muster) => muster.countyId === countyId);
  }

  /** Men a crown has gathering but not yet under arms. */
  gatheringFor(ownerId: PlayerId): number {
    return this.all()
      .filter((muster) => muster.ownerId === ownerId)
      .reduce((total, muster) => total + muster.men, 0);
  }

  /** Called when the county is lost — a muster needs a village to muster in. */
  abandon(musterId: number): void {
    this.musters.delete(musterId);
  }

  removeAllOf(ownerId: PlayerId): void {
    for (const muster of this.all()) {
      if (muster.ownerId === ownerId) this.musters.delete(muster.id);
    }
  }

  /** Advances every muster; returns the ones that finished this tick. */
  /** Advances every muster a tick — except those `paused` holds back (a county under siege), which wait where they are. */
  step(paused: (countyId: number) => boolean = () => false): Muster[] {
    const ready: Muster[] = [];
    for (const muster of this.all()) {
      if (paused(muster.countyId)) continue;
      muster.ticksRemaining -= 1;
      if (muster.ticksRemaining > 0) continue;
      this.musters.delete(muster.id);
      ready.push(muster);
    }
    return ready;
  }
}
