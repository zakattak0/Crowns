import type { PlayerId } from '../Game';
import type { CountyMap } from './CountyMap';
import { legTicks, MARCH_TICKS } from './Armies';
import { TICKS_PER_TURN, wholeTurns } from './Turns';

/**
 * Ticks a settler or a worker takes to walk into a neighbouring plains
 * county — the same pace as a plain infantry host. Every actual leg goes
 * through `legTicks`, the same as an army's, so straits and highland slow a
 * colonist down exactly as much as they slow a host.
 */
const SETTLER_MARCH_TICKS = MARCH_TICKS;

/** The two kinds of colonist: one spent founding a village, one that stays in the field improving land. */
export const ColonistRole = { Settler: 'settler', Worker: 'worker' } as const;
export type ColonistRole = (typeof ColonistRole)[keyof typeof ColonistRole];

/**
 * A colonist band on the road — a Settler on its way to found a village, or a
 * Worker on its way to raise a county's output. Deliberately much simpler
 * than an `Army`: it never fights, is never made of more than one kind of
 * thing, and moves the same way regardless of which role it is.
 */
export interface Settler {
  id: number;
  ownerId: PlayerId;
  role: ColonistRole;
  countyId: number;
  marchingTo?: number;
  marchProgress: number;
  route: number[];
  /** Ticks this leg takes — longer over difficult ground, the same as an army's. */
  legTicks: number;
}

export interface SettlerArrival {
  settler: Settler;
  journeyComplete: boolean;
}

/** Settlers in play — walked the same way an army is, just never fought over. */
export class Settlers {
  private readonly settlers = new Map<number, Settler>();
  private nextId = 1;

  raise(ownerId: PlayerId, countyId: number, role: ColonistRole): Settler {
    const settler: Settler = {
      id: this.nextId++,
      ownerId,
      role,
      countyId,
      marchProgress: 0,
      route: [],
      legTicks: SETTLER_MARCH_TICKS,
    };
    this.settlers.set(settler.id, settler);
    return settler;
  }

  get(id: number): Settler | undefined {
    return this.settlers.get(id);
  }

  all(): readonly Settler[] {
    return [...this.settlers.values()];
  }

  of(ownerId: PlayerId): Settler[] {
    return this.all().filter((settler) => settler.ownerId === ownerId);
  }

  /** Settlers standing in a county, ignoring any still on the road. */
  in(countyId: number): Settler[] {
    return this.all().filter((settler) => settler.countyId === countyId && settler.marchingTo === undefined);
  }

  orderRoute(map: CountyMap, settlerId: number, route: number[]): boolean {
    const settler = this.settlers.get(settlerId);
    if (!settler || settler.marchingTo !== undefined) return false;
    if (route.length === 0) return false;
    if (!map.areNeighbours(settler.countyId, route[0])) return false;

    settler.route = [...route];
    settler.marchingTo = route[0];
    settler.marchProgress = 0;
    settler.legTicks = legTicks(map, settler.countyId, route[0]);
    return true;
  }

  reroute(settlerId: number, onwards: number[]): boolean {
    const settler = this.settlers.get(settlerId);
    if (!settler || settler.marchingTo === undefined) return false;
    settler.route = [settler.marchingTo, ...onwards];
    return true;
  }

  halt(settlerId: number): void {
    const settler = this.settlers.get(settlerId);
    if (!settler) return;
    settler.route = settler.marchingTo === undefined ? [] : [settler.marchingTo];
  }

  continueRoute(map: CountyMap, settlerId: number): boolean {
    const settler = this.settlers.get(settlerId);
    if (!settler || settler.marchingTo !== undefined || settler.route.length === 0) return false;
    if (!map.areNeighbours(settler.countyId, settler.route[0])) return false;

    settler.marchingTo = settler.route[0];
    settler.marchProgress = 0;
    settler.legTicks = legTicks(map, settler.countyId, settler.route[0]);
    return true;
  }

  remove(settlerId: number): void {
    this.settlers.delete(settlerId);
  }

  /** Removes a fallen crown's settlers, returning their ids so the map can clear them. */
  removeAllOf(ownerId: PlayerId): number[] {
    const removed: number[] = [];
    for (const settler of this.all()) {
      if (settler.ownerId !== ownerId) continue;
      this.settlers.delete(settler.id);
      removed.push(settler.id);
    }
    return removed;
  }

  step(): SettlerArrival[] {
    const arrivals: SettlerArrival[] = [];
    for (const settler of this.all()) {
      if (settler.marchingTo === undefined) continue;
      settler.marchProgress += 1;
      if (settler.marchProgress < settler.legTicks) continue;

      settler.countyId = settler.marchingTo;
      settler.marchingTo = undefined;
      settler.marchProgress = 0;
      settler.legTicks = SETTLER_MARCH_TICKS;
      settler.route.shift();
      arrivals.push({ settler, journeyComplete: settler.route.length === 0 });
    }
    return arrivals;
  }

  marchFraction(settler: Settler): number {
    return settler.marchingTo === undefined ? 0 : Math.min(1, settler.marchProgress / Math.max(1, settler.legTicks));
  }
}

export { SETTLER_MARCH_TICKS };

/**
 * Ticks a Settler takes to train, at the very start of a crown's first
 * expansion — two turns. Unlike a Worker, this is never sped
 * up by Production: a colonizing venture takes about as long as it takes
 * regardless of how productive the sending settlement is.
 */
export const SETTLER_TRAIN_BASE_TICKS = 2 * TICKS_PER_TURN;

/**
 * How much longer training drags on with every settlement a crown already
 * runs and every settler it already has out — training or walking, not yet
 * spent founding something. This is the throttle on endless expansion:
 * founding a village itself costs no gold at all (see `foundVillage` in
 * RealmSimulation.ts), so without this a rich crown could queue settlers in
 * every settlement at once and paper the map in an instant. A crown can
 * still colonize as much as it likes; it just cannot do it all at once.
 */
const SETTLER_TRAIN_SPACING = 0.3;
const SETTLER_TRAIN_POWER = 1.5;

/**
 * `settlementsHeld` excludes the crown's first settlement — training the
 * very first settler, to found a second home, happens at the plain base
 * rate. `settlersOut` counts every Settler already raised or in training,
 * so queuing several in parallel doesn't dodge the throttle.
 */
export function settlerTrainTicks(settlementsHeld: number, settlersOut: number): number {
  const scale = Math.max(0, settlementsHeld - 1) + Math.max(0, settlersOut);
  return wholeTurns(SETTLER_TRAIN_BASE_TICKS * (1 + scale * SETTLER_TRAIN_SPACING) ** SETTLER_TRAIN_POWER);
}

/** Work a Worker takes to train, before Production is applied — see `musterWork` in Musters.ts for the same idea. */
const WORKER_TRAIN_WORK = 70;
const MIN_WORKER_TRAIN_TICKS = 6;

/** Ticks training a Worker actually takes, given the settlement's current Production rate. */
export function workerTrainTicks(productionPerTick: number): number {
  return wholeTurns(Math.max(MIN_WORKER_TRAIN_TICKS, WORKER_TRAIN_WORK / Math.max(0.01, productionPerTick)));
}

/** A colonist being trained: paid for and drawn from the population, but not walking anywhere yet. */
export interface SettlerTraining {
  id: number;
  ownerId: PlayerId;
  role: ColonistRole;
  countyId: number;
  ticksRemaining: number;
  totalTicks: number;
}

/** Colonists on order, the same shape as `Musters` but simpler — nothing to divide up by type. */
export class SettlerTrainingQueue {
  private readonly training = new Map<number, SettlerTraining>();
  private nextId = 1;

  begin(ownerId: PlayerId, countyId: number, role: ColonistRole, totalTicks: number): SettlerTraining {
    const order: SettlerTraining = {
      id: this.nextId++,
      ownerId,
      role,
      countyId,
      ticksRemaining: totalTicks,
      totalTicks,
    };
    this.training.set(order.id, order);
    return order;
  }

  all(): readonly SettlerTraining[] {
    return [...this.training.values()];
  }

  abandon(id: number): void {
    this.training.delete(id);
  }

  removeAllOf(ownerId: PlayerId): void {
    for (const order of this.all()) if (order.ownerId === ownerId) this.training.delete(order.id);
  }

  /** Advances every order in training; returns the ones that finished this tick. */
  /** Advances every training a tick — except those `paused` holds back (a county under siege), which wait where they are. */
  step(paused: (countyId: number) => boolean = () => false): SettlerTraining[] {
    const ready: SettlerTraining[] = [];
    for (const order of this.all()) {
      if (paused(order.countyId)) continue;
      order.ticksRemaining -= 1;
      if (order.ticksRemaining > 0) continue;
      this.training.delete(order.id);
      ready.push(order);
    }
    return ready;
  }
}
