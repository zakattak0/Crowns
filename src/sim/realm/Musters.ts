import type { PlayerId } from '../Game';

/** Ticks to call up a levy at all, before its size is counted. */
export const MUSTER_BASE_TICKS = 26;

/**
 * Ticks per man on top of that. Word has to reach the villages and the men
 * have to walk in, so a great host takes noticeably longer to gather than a
 * warband — which is what makes calling one up a decision made in advance
 * rather than the instant an enemy appears.
 */
export const MUSTER_TICKS_PER_MAN = 0.11;

export function musterTicks(men: number): number {
  return Math.round(MUSTER_BASE_TICKS + men * MUSTER_TICKS_PER_MAN);
}

/** Men on their way to the muster field, not yet an army. */
export interface Muster {
  id: number;
  ownerId: PlayerId;
  countyId: number;
  men: number;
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

  begin(ownerId: PlayerId, countyId: number, men: number): Muster {
    const totalTicks = musterTicks(men);
    const muster: Muster = { id: this.nextId++, ownerId, countyId, men, ticksRemaining: totalTicks, totalTicks };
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
  step(): Muster[] {
    const ready: Muster[] = [];
    for (const muster of this.all()) {
      muster.ticksRemaining -= 1;
      if (muster.ticksRemaining > 0) continue;
      this.musters.delete(muster.id);
      ready.push(muster);
    }
    return ready;
  }
}
