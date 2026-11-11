import type { PlayerId } from '../Game';
import { CountyTerrain, type CountyMap } from './CountyMap';
import { TICKS_PER_TURN } from './Turns';
import { UNIT_TYPES, marchMultiplier, normalizeComposition, scaleComposition, totalOf, type Composition } from './UnitTypes';

/**
 * How much longer a leg takes ending in Highland — rough but passable
 * ground. Mountain is a step further: not slow, but a wall. `CountyMap`
 * drops every link touching a Mountain county from the graph entirely, so a
 * march into one is never offered as a route to begin with — see its
 * mountain-pass handling for how the map stays connected around them.
 */
export const HIGHLAND_MARCH_MULTIPLIER = 1.5;

/**
 * Ticks a plain infantry host takes to march into a neighbouring plains
 * county — exactly one turn, so "one county per turn" is the literal rule
 * rather than an approximation that drifts a few ticks every leg.
 */
const MARCH_TICKS = TICKS_PER_TURN;

/** Hosts of one owner allowed to stand together in a county before they're folded down. */
export const MAX_STACK = 3;

/**
 * A sea crossing takes longer than the same distance overland: boats have to
 * be found, the host ferried over in loads, and landed on the far shore. It
 * is what stops a strait being simply another road. Exactly two turns.
 */
export const SEA_CROSSING_TICKS = MARCH_TICKS * 2;

/**
 * A mountain pass is a road over the range, not round it — slow going, the
 * same as climbing into highland. Doesn't stack with the destination's own
 * terrain: a pass that comes down into highland is still just 1.5×.
 */
export const MOUNTAIN_PASS_MARCH_MULTIPLIER = HIGHLAND_MARCH_MULTIPLIER;

/** Smallest force worth keeping as its own host, so a split can't leave a rump of nobody. */
export const MIN_HOST = 10;

export interface Army {
  id: number;
  ownerId: PlayerId;
  /** County the army stands in. */
  countyId: number;
  /** Always exactly the sum of `composition` — kept in step on every mutation. */
  men: number;
  /** What the host is made of. An army raised without saying otherwise is all Infantry. */
  composition: Composition;
  /** Where it is marching, if anywhere. Always equal to `route[0]` while on the road. */
  marchingTo?: number;
  marchProgress: number;
  /**
   * Counties still to be crossed, in order, the destination last. A march to
   * a county that doesn't border you is just a route with several legs.
   */
  route: number[];
  /** Ticks this leg takes — longer when the host is crossing water, and shaped by what it's made of. */
  legTicks: number;
}

/**
 * How much longer marching into a county's own terrain takes, on top of
 * everything else. Mountain never reaches this — nothing can path there —
 * but the check stays harmless rather than assuming it can't happen.
 */
export function terrainMarchMultiplier(map: CountyMap, countyId: number): number {
  const terrain = map.terrainOf(countyId);
  if (terrain === CountyTerrain.Highland) return HIGHLAND_MARCH_MULTIPLIER;
  return 1;
}

/**
 * How long one leg of a march takes, from one county into a neighbouring
 * one: the water it may cross, the ground it ends on, and how fast the
 * marcher is (`speed` — 1 for infantry and colonists, below 1 faster,
 * above 1 slower). The one place a leg's length is decided, shared by
 * armies, settlers, pathfinding and the route preview, so they can never
 * disagree about how long a march takes.
 */
export function legTicks(map: CountyMap, from: number, to: number, speed = 1): number {
  const base = map.isSeaCrossing(from, to) ? SEA_CROSSING_TICKS : MARCH_TICKS;
  const ground = Math.max(
    terrainMarchMultiplier(map, to),
    map.isMountainPass(from, to) ? MOUNTAIN_PASS_MARCH_MULTIPLIER : 1,
  );
  return Math.round(base * speed * ground);
}

function legTicksFor(map: CountyMap, army: Army, next: number): number {
  return legTicks(map, army.countyId, next, marchMultiplier(army.composition));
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
 * Up to `MAX_STACK` of a crown's hosts may stand together in one county at
 * once — enough to keep a garrison and a field army distinct — beyond that
 * they fold together, so a campaign never silts up into an unbounded pile of
 * overlapping markers. Splitting one apart is the deliberate way to get more
 * than one host standing somewhere in the first place.
 */
export class Armies {
  private readonly armies = new Map<number, Army>();
  private nextId = 1;

  /**
   * Raises a new host. `composition` may be partial — anything unspecified is
   * assumed to be Infantry — or omitted entirely, which is every existing
   * caller: a plain `men` number still raises a plain Infantry host, exactly
   * as it always has.
   */
  raise(ownerId: PlayerId, countyId: number, men: number, composition?: Partial<Composition>): Army {
    const filled = normalizeComposition(composition ?? {}, men);
    const army: Army = {
      id: this.nextId++,
      ownerId,
      countyId,
      men: totalOf(filled),
      composition: filled,
      marchProgress: 0,
      route: [],
      legTicks: MARCH_TICKS,
    };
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
    army.legTicks = legTicksFor(map, army, route[0]);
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

  /**
   * Ends a march on the spot: the army stands in `countyId` — the county it
   * was leaving or the one it was heading into — with its route cleared.
   * Used when two hosts meet on a road (see `interceptOpposingMarches`).
   */
  stopAt(armyId: number, countyId: number): void {
    const army = this.armies.get(armyId);
    if (!army) return;
    army.countyId = countyId;
    army.marchingTo = undefined;
    army.marchProgress = 0;
    army.legTicks = MARCH_TICKS;
    army.route = [];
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
    army.legTicks = legTicksFor(map, army, army.route[0]);
    return true;
  }

  /**
   * Keeps a crown's hosts standing in one county tidy, and reports every one
   * folded away so it can be struck off the map. Two rules, in order:
   *
   * First, hosts made of exactly the same unit type always combine on
   * sight — there is never a reason to track two identical Infantry stacks
   * (or two identical Cavalry ones) separately, the moment one arrives
   * where the other already stands.
   *
   * Second, whatever's left is capped at `MAX_STACK` distinct armies — a
   * garrison and a field army of genuinely different makeups are two
   * markers worth keeping apart, not clutter to tidy away the instant
   * anything else happens in that county, but a county doesn't silt up
   * into an unbounded pile of overlapping markers either. Only once a new
   * arrival would make a fourth does anything beyond rule one actually
   * combine, smallest hosts first, so the ones a player is most likely
   * tracking (the largest) survive as themselves.
   */
  mergeIn(countyId: number, ownerId: PlayerId): number[] {
    const present = this.in(countyId).filter((army) => army.ownerId === ownerId);
    const removed: number[] = [];

    const bySignature = new Map<string, Army>();
    for (const army of present) {
      const signature = UNIT_TYPES.filter((type) => army.composition[type] > 0).join(',');
      const sink = bySignature.get(signature);
      if (!sink) {
        bySignature.set(signature, army);
        continue;
      }
      sink.men += army.men;
      for (const type of UNIT_TYPES) sink.composition[type] += army.composition[type];
      this.armies.delete(army.id);
      removed.push(army.id);
    }

    const remaining = [...bySignature.values()];
    if (remaining.length > MAX_STACK) {
      remaining.sort((a, b) => b.men - a.men || a.id - b.id);
      const sink = remaining[MAX_STACK - 1];
      const overflow = remaining.slice(MAX_STACK);
      for (const army of overflow) {
        sink.men += army.men;
        for (const type of UNIT_TYPES) sink.composition[type] += army.composition[type];
        this.armies.delete(army.id);
        removed.push(army.id);
      }
    }
    return removed;
  }

  /**
   * Peels men off a standing army into a host of their own, so a player can
   * garrison one county and press on with the rest. Returns undefined when
   * either side of the split would be too small to be an army at all. The
   * composition is split in the same proportion as the host it came from —
   * you cannot conjure a detachment of pure cavalry out of a mixed army by
   * splitting it.
   */
  split(armyId: number, men: number): Army | undefined {
    const army = this.armies.get(armyId);
    if (!army || army.marchingTo !== undefined) return undefined;
    if (men < MIN_HOST || army.men - men < MIN_HOST) return undefined;

    const moved = scaleComposition(army.composition, army.men > 0 ? men / army.men : 0);
    const movedMen = totalOf(moved);
    for (const type of UNIT_TYPES) army.composition[type] -= moved[type];
    army.men = totalOf(army.composition);
    return this.raise(army.ownerId, army.countyId, movedMen, moved);
  }

  disband(armyId: number): void {
    this.armies.delete(armyId);
  }

  /**
   * Strikes off every host that has been wiped out, returning their ids so
   * they can be struck off the map too. An army whose last man has fallen has
   * to be *announced* gone, not merely deleted — a marker nobody was told
   * about becomes a ghost standing on the field with no men in it.
   */
  cullEmpty(): number[] {
    const destroyed: number[] = [];
    for (const army of this.all()) {
      if (army.men > 0.5) continue;
      this.armies.delete(army.id);
      destroyed.push(army.id);
    }
    return destroyed;
  }

  /**
   * Advances every march; returns the armies that finished a leg this tick.
   * A host `held` (one fighting on the road) stays where it is on its leg.
   */
  step(held?: (army: Army) => boolean): ArmyArrival[] {
    const arrivals: ArmyArrival[] = [];

    for (const army of this.all()) {
      if (army.marchingTo === undefined) continue;
      if (held?.(army)) continue;

      army.marchProgress += 1;
      if (army.marchProgress < army.legTicks) continue;

      const from = army.countyId;
      army.countyId = army.marchingTo;
      army.marchingTo = undefined;
      army.marchProgress = 0;
      army.legTicks = MARCH_TICKS;
      army.route.shift();
      arrivals.push({ army, from, journeyComplete: army.route.length === 0 });
    }

    return arrivals;
  }

  /** How far along its march an army is, 0..1, for drawing it between counties. */
  marchFraction(army: Army): number {
    return army.marchingTo === undefined ? 0 : Math.min(1, army.marchProgress / Math.max(1, army.legTicks));
  }

  /** Removes a fallen crown's hosts, returning their ids so the map can clear them. */
  removeAllOf(ownerId: PlayerId): number[] {
    const removed: number[] = [];
    for (const army of this.all()) {
      if (army.ownerId !== ownerId) continue;
      this.armies.delete(army.id);
      removed.push(army.id);
    }
    return removed;
  }
}

export { MARCH_TICKS };
