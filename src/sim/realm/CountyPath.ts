import { legTicks } from './Armies';
import type { CountyMap } from './CountyMap';

/** Whether an army may set foot in a county at all. */
export type Passable = (countyId: number) => boolean;

/**
 * The fastest road from one county to another, as the list of counties a
 * marcher crosses — the starting county excluded, the destination last.
 *
 * Legs don't all cost the same — highland and sea crossings are slower — so
 * this is Dijkstra over each leg's real length (`legTicks`). A marcher's own
 * speed scales every leg by the same factor, so the fastest road is the
 * same for a cavalry host as for a siege train, and there's no need to know
 * who's marching. Ties go to the road crossing fewer counties, then to
 * search order, so the same order always picks the same road.
 *
 * Counties the marcher may not enter are left out of the graph, which is
 * what makes a neutral kingdom's land a wall rather than a shortcut.
 * Returns undefined when no such road exists — an island, or a way barred
 * by neutrals.
 */
export function findCountyPath(
  map: CountyMap,
  from: number,
  to: number,
  passable: Passable,
): number[] | undefined {
  if (from === to) return [];
  if (!passable(to)) return undefined;

  const cost = new Map<number, number>([[from, 0]]);
  const hops = new Map<number, number>([[from, 0]]);
  const cameFrom = new Map<number, number>([[from, from]]);
  const settled = new Set<number>();
  const frontier: number[] = [from];

  while (frontier.length > 0) {
    // County maps are a few hundred counties at most — a linear scan for
    // the cheapest frontier entry is simpler than a heap and plenty fast.
    let bestIndex = 0;
    for (let i = 1; i < frontier.length; i++) {
      const a = frontier[i];
      const b = frontier[bestIndex];
      if (cost.get(a)! < cost.get(b)! || (cost.get(a) === cost.get(b) && hops.get(a)! < hops.get(b)!)) bestIndex = i;
    }
    const current = frontier.splice(bestIndex, 1)[0];
    if (current === to) return retrace(cameFrom, from, to);
    settled.add(current);

    for (const neighbour of map.connections(current)) {
      if (settled.has(neighbour)) continue;
      // The destination is checked above, so it is always allowed to be the
      // final step even if the search would otherwise skip it.
      if (neighbour !== to && !passable(neighbour)) continue;

      const nextCost = cost.get(current)! + legTicks(map, current, neighbour);
      const nextHops = hops.get(current)! + 1;
      const known = cost.get(neighbour);
      if (known !== undefined && (known < nextCost || (known === nextCost && hops.get(neighbour)! <= nextHops))) continue;

      if (known === undefined) frontier.push(neighbour);
      cost.set(neighbour, nextCost);
      hops.set(neighbour, nextHops);
      cameFrom.set(neighbour, current);
    }
  }

  return undefined;
}

function retrace(cameFrom: Map<number, number>, from: number, to: number): number[] {
  const path: number[] = [];
  let step = to;
  while (step !== from) {
    path.push(step);
    step = cameFrom.get(step)!;
  }
  return path.reverse();
}

/**
 * How long, in ticks for a speed-1 marcher, it takes to get between one
 * county and every other one it can reach — the real travel time, highland
 * and straits and passes included, not a count of counties. Multiply by a
 * host's own speed to get its actual time.
 *
 * `direction` 'from' times every trip *out of* `origin`; 'to' times every
 * trip *into* it (legs aren't symmetric — climbing into highland is slower
 * than coming down out of it).
 *
 * `halts` marks counties a march can end in but never pass through — an
 * enemy host standing there stops anyone who walks in (see the zone of
 * control in `RealmSimulation.step`). Such a county still gets a time of its
 * own, so it can be chosen as a target; nothing beyond it is reached through
 * it. `origin` itself is never treated as a halt.
 *
 * `within` stops the sweep at that many ticks, for questions that only care
 * about the neighbourhood.
 */
export function countyTravelTicks(
  map: CountyMap,
  origin: number,
  options: { direction?: 'from' | 'to'; passable?: Passable; halts?: Passable; within?: number } = {},
): Map<number, number> {
  const { direction = 'from', passable, halts, within = Infinity } = options;
  const time = new Map<number, number>([[origin, 0]]);
  const settled = new Set<number>();
  const frontier: number[] = [origin];

  while (frontier.length > 0) {
    let bestIndex = 0;
    for (let i = 1; i < frontier.length; i++) {
      if (time.get(frontier[i])! < time.get(frontier[bestIndex])!) bestIndex = i;
    }
    const current = frontier.splice(bestIndex, 1)[0];
    settled.add(current);
    if (current !== origin && halts?.(current)) continue;

    for (const neighbour of map.connections(current)) {
      if (settled.has(neighbour)) continue;
      if (passable && !passable(neighbour)) continue;
      const leg = direction === 'from' ? legTicks(map, current, neighbour) : legTicks(map, neighbour, current);
      const next = time.get(current)! + leg;
      if (next > within) continue;
      const known = time.get(neighbour);
      if (known !== undefined && known <= next) continue;
      if (known === undefined) frontier.push(neighbour);
      time.set(neighbour, next);
    }
  }

  return time;
}

/**
 * How many counties away everything is from one county, as a breadth-first
 * sweep. Rulers use it to answer "which of my armies is nearest that
 * invasion" and "is that worth marching to" without pathfinding to every
 * candidate in turn.
 *
 * Passing `passable` restricts the sweep to ground an army could actually
 * cross, so a county that shows up here is one it can really reach.
 */
export function countyDistances(map: CountyMap, from: number, passable?: Passable): Map<number, number> {
  const distances = new Map<number, number>([[from, 0]]);
  const queue: number[] = [from];

  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    const next = distances.get(current)! + 1;
    for (const neighbour of map.connections(current)) {
      if (distances.has(neighbour)) continue;
      if (passable && !passable(neighbour)) continue;
      distances.set(neighbour, next);
      queue.push(neighbour);
    }
  }

  return distances;
}
