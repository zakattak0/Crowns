import type { CountyMap } from './CountyMap';
import { countyTravelTicks } from './CountyPath';
import { TICKS_PER_TURN } from './Turns';

/** How far out a seat's "own" land is counted: three months' march. */
export const SEAT_REACH_TICKS = 3 * TICKS_PER_TURN;

/** How far a rival seat's land may stray from the target before it's passed over. */
export const SEAT_LAND_TOLERANCE = 2;

/**
 * How much closer than the best open seat a fair one may sit before the land
 * tolerance widens: fair land is no use to a rival seated on your doorstep.
 */
export const SEAT_SPACING_FLOOR = 0.65;

export interface SeatQuality {
  /** Settleable counties within three months' march, the seat excluded. */
  land: number;
  /** How many of those carry wheat. */
  wheat: number;
}

const passable = (map: CountyMap) => (id: number) => map.info(id)!.terrain !== 'mountain';

/** The open land a crown seated here could reach early on. */
export function seatQuality(map: CountyMap, seat: number): SeatQuality {
  const near = [...countyTravelTicks(map, seat, { passable: passable(map), within: SEAT_REACH_TICKS }).keys()].filter(
    (id) => id !== seat,
  );
  return { land: near.length, wheat: near.filter((id) => map.info(id)!.resource).length };
}

/**
 * Picks seats for `count` rivals once the player has chosen `home`.
 *
 * Every rival gets about the same open land and wheat within reach — the
 * player's own, held to the middle half of the map's seats so a player who
 * starts on a cramped peninsula (or a wide plain) doesn't hand that to every
 * rival too. Among the seats that are fair, the one farthest from every seat
 * already taken wins; when fairness would cost too much room (see
 * SEAT_SPACING_FLOOR), the tolerance widens until it doesn't. No seat is a
 * mountain, an unconnected county, or borders another seat (the same open
 * land every new village needs). Returns fewer than `count` when the map is
 * too crowded for more.
 */
export function seatRivals(map: CountyMap, home: number, count: number): number[] {
  const candidates = map.counties.filter((c) => map.connections(c.id).length > 0 && c.terrain !== 'mountain');
  const quality = new Map<number, SeatQuality>();
  const qualityOf = (id: number) => {
    let q = quality.get(id);
    if (!q) {
      q = seatQuality(map, id);
      quality.set(id, q);
    }
    return q;
  };

  const middleHalf = (values: number[], own: number) => {
    const sorted = [...values].sort((a, b) => a - b);
    const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    return Math.min(at(0.75), Math.max(at(0.25), own));
  };
  const all = candidates.map((c) => qualityOf(c.id));
  const targetLand = middleHalf(all.map((q) => q.land), qualityOf(home).land);
  const targetWheat = middleHalf(all.map((q) => q.wheat), qualityOf(home).wheat);
  const unfairness = (id: number) => {
    const q = qualityOf(id);
    return Math.max(Math.abs(q.land - targetLand), Math.abs(q.wheat - targetWheat));
  };

  const taken = [home];
  const crowded = (countyId: number) =>
    taken.some((seat) => seat === countyId || map.info(seat)!.neighbours.includes(countyId));
  const spacing = (countyId: number) => {
    const tile = map.info(countyId)!.seatTile;
    let nearest = Infinity;
    for (const other of taken) {
      const seat = map.info(other)!.seatTile;
      const dx = (tile % map.width) - (seat % map.width);
      const dy = Math.floor(tile / map.width) - Math.floor(seat / map.width);
      nearest = Math.min(nearest, Math.sqrt(dx * dx + dy * dy));
    }
    return nearest;
  };

  const rivals: number[] = [];
  for (let i = 0; i < count; i++) {
    const open = candidates
      .filter((c) => !crowded(c.id))
      .map((c) => ({ id: c.id, spacing: spacing(c.id), unfairness: unfairness(c.id) }));
    if (open.length === 0) break;
    const roomiest = Math.max(...open.map((c) => c.spacing));

    let tolerance = SEAT_LAND_TOLERANCE;
    for (;;) {
      const fair = open.filter((c) => c.unfairness <= tolerance);
      const best = fair.reduce<(typeof fair)[number] | undefined>(
        (top, c) => (!top || c.spacing > top.spacing ? c : top),
        undefined,
      );
      if (best && best.spacing >= roomiest * SEAT_SPACING_FLOOR) {
        taken.push(best.id);
        rivals.push(best.id);
        break;
      }
      tolerance += 1;
    }
  }
  return rivals;
}
