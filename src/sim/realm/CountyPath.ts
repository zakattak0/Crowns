import type { CountyMap } from './CountyMap';

/** Whether an army may set foot in a county at all. */
export type Passable = (countyId: number) => boolean;

/**
 * The overland road from one county to another, as the list of counties an
 * army crosses — the starting county excluded, the destination last.
 *
 * Every leg of a march costs the same, so this is a plain breadth-first
 * search: the fewest counties crossed is the fastest road. Counties the army
 * may not enter are simply absent from the graph, which is what makes a
 * neutral kingdom's land a wall rather than a shortcut.
 *
 * Returns undefined when no such road exists — an island, or a way barred by
 * neutrals.
 */
export function findCountyPath(
  map: CountyMap,
  from: number,
  to: number,
  passable: Passable,
): number[] | undefined {
  if (from === to) return [];
  if (!passable(to)) return undefined;

  const cameFrom = new Map<number, number>([[from, from]]);
  const queue: number[] = [from];

  for (let head = 0; head < queue.length; head++) {
    const current = queue[head];
    for (const neighbour of map.info(current)?.neighbours ?? []) {
      if (cameFrom.has(neighbour)) continue;
      // The destination is checked above, so it is always allowed to be the
      // final step even if the search would otherwise skip it.
      if (neighbour !== to && !passable(neighbour)) continue;

      cameFrom.set(neighbour, current);
      if (neighbour === to) return retrace(cameFrom, from, to);
      queue.push(neighbour);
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
    for (const neighbour of map.info(current)?.neighbours ?? []) {
      if (distances.has(neighbour)) continue;
      if (passable && !passable(neighbour)) continue;
      distances.set(neighbour, next);
      queue.push(neighbour);
    }
  }

  return distances;
}
