import type { PlayerId } from '../Game';
import type { CountyMap } from './CountyMap';

/** Ticks an army takes to march from one county to the next. */
const MARCH_TICKS = 34;

/** Smallest force worth keeping as its own host, so a split can't leave a rump of nobody. */
export const MIN_HOST = 10;

export interface Army {
  id: number;
  ownerId: PlayerId;
  /** County the army stands in. */
  countyId: number;
  men: number;
  /** Where it is marching, if anywhere. Always equal to `route[0]` while on the road. */
  marchingTo?: number;
  marchProgress: number;
  /**
   * Counties still to be crossed, in order, the destination last. A march to
   * a county that doesn't border you is just a route with several legs.
   */
  route: number[];
}

export interface ArmyArrival {
  army: Army;
  from: number;
  /** True when this was the last leg — the army has reached where it was sent. */
  journeyComplete: boolean;
}

/**
 * Field armies. A kingdom's strength is these, not an abstract troop counter:
 * they occupy a county, they take time to march, and they can only be in one
 * place — so a war is fought by choosing where your men actually are.
 *
 * Hosts of the same crown that end up in the same county combine, so a
 * campaign doesn't slowly silt up into a dozen overlapping markers. Splitting
 * one is the deliberate way back out of that.
 */
export class Armies {
  private readonly armies = new Map<number, Army>();
  private nextId = 1;

  raise(ownerId: PlayerId, countyId: number, men: number): Army {
    const army: Army = { id: this.nextId++, ownerId, countyId, men, marchProgress: 0, route: [] };
    this.armies.set(army.id, army);
    return army;
  }

  get(id: number): Army | undefined {
    return this.armies.get(id);
  }

  all(): readonly Army[] {
    return [...this.armies.values()];
  }

  of(ownerId: PlayerId): Army[] {
    return this.all().filter((army) => army.ownerId === ownerId);
  }

  /** Armies standing in a county, ignoring any still on the road. */
  in(countyId: number): Army[] {
    return this.all().filter((army) => army.countyId === countyId && army.marchingTo === undefined);
  }

  strengthIn(countyId: number, ownerId: PlayerId): number {
    return this.in(countyId)
      .filter((army) => army.ownerId === ownerId)
      .reduce((total, army) => total + army.men, 0);
  }

  /** Orders a march to an adjacent county. Returns false if it isn't adjacent. */
  order(map: CountyMap, armyId: number, target: number): boolean {
    return this.orderRoute(map, armyId, [target]);
  }

  /**
   * Sends an army along a road of several legs. The first leg must border
   * where it stands — everything beyond that was already checked when the
   * route was found.
   */
  orderRoute(map: CountyMap, armyId: number, route: number[]): boolean {
    const army = this.armies.get(armyId);
    if (!army || army.marchingTo !== undefined) return false;
    if (route.length === 0) return false;
    if (!map.areNeighbours(army.countyId, route[0])) return false;

    army.route = [...route];
    army.marchingTo = route[0];
    army.marchProgress = 0;
    return true;
  }

  /**
   * Changes where an army is bound while it is between counties. The leg it
   * is already walking can't be recalled — men don't turn round mid-road —
   * so the new route continues from wherever it was heading.
   */
  reroute(armyId: number, onwards: number[]): boolean {
    const army = this.armies.get(armyId);
    if (!army || army.marchingTo === undefined) return false;

    army.route = [army.marchingTo, ...onwards];
    return true;
  }

  /** Abandons the rest of a route, stopping the army once its current leg ends. */
  halt(armyId: number): void {
    const army = this.armies.get(armyId);
    if (!army) return;
    army.route = army.marchingTo === undefined ? [] : [army.marchingTo];
  }

  /** Starts the next leg of a route the army has already been given. */
  continueRoute(map: CountyMap, armyId: number): boolean {
    const army = this.armies.get(armyId);
    if (!army || army.marchingTo !== undefined || army.route.length === 0) return false;
    if (!map.areNeighbours(army.countyId, army.route[0])) return false;

    army.marchingTo = army.route[0];
    army.marchProgress = 0;
    return true;
  }

  /**
   * Combines every host a crown has standing in one county into a single
   * army, and reports the ones that were absorbed so they can be struck off
   * the map. The largest host swallows the rest, so the marker the player has
   * been watching is the one that survives.
   */
  mergeIn(countyId: number, ownerId: PlayerId): number[] {
    const present = this.in(countyId).filter((army) => army.ownerId === ownerId);
    if (present.length < 2) return [];

    present.sort((a, b) => b.men - a.men || a.id - b.id);
    const [host, ...absorbed] = present;

    for (const army of absorbed) {
      host.men += army.men;
      this.armies.delete(army.id);
    }
    return absorbed.map((army) => army.id);
  }

  /**
   * Peels men off a standing army into a host of their own, so a player can
   * garrison one county and press on with the rest. Returns undefined when
   * either side of the split would be too small to be an army at all.
   */
  split(armyId: number, men: number): Army | undefined {
    const army = this.armies.get(armyId);
    if (!army || army.marchingTo !== undefined) return undefined;
    if (men < MIN_HOST || army.men - men < MIN_HOST) return undefined;

    army.men -= men;
    return this.raise(army.ownerId, army.countyId, men);
  }

  disband(armyId: number): void {
    this.armies.delete(armyId);
  }

  /** Removes an army that has been wiped out, returning true if it was. */
  private cull(army: Army): boolean {
    if (army.men > 0.5) return false;
    this.armies.delete(army.id);
    return true;
  }

  /** Advances every march; returns the armies that finished a leg this tick. */
  step(): ArmyArrival[] {
    const arrivals: ArmyArrival[] = [];

    for (const army of this.all()) {
      if (this.cull(army)) continue;
      if (army.marchingTo === undefined) continue;

      army.marchProgress += 1;
      if (army.marchProgress < MARCH_TICKS) continue;

      const from = army.countyId;
      army.countyId = army.marchingTo;
      army.marchingTo = undefined;
      army.marchProgress = 0;
      army.route.shift();
      arrivals.push({ army, from, journeyComplete: army.route.length === 0 });
    }

    return arrivals;
  }

  /** How far along its march an army is, 0..1, for drawing it between counties. */
  marchFraction(army: Army): number {
    return army.marchingTo === undefined ? 0 : Math.min(1, army.marchProgress / MARCH_TICKS);
  }

  removeAllOf(ownerId: PlayerId): void {
    for (const army of this.all()) {
      if (army.ownerId === ownerId) this.armies.delete(army.id);
    }
  }
}

export { MARCH_TICKS };
