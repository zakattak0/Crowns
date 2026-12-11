import { overextension } from './RealmEconomy';
import { TICKS_PER_TURN } from './Turns';

/** How long land taken from a crown stays restless: three years. */
export const RESTLESS_TICKS = 36 * TICKS_PER_TURN;

/** Monthly chance a restless county rises, at an overextension of 1 (see `overextension`). */
export const REVOLT_CHANCE_PER_MONTH = 0.03;

/** The fewest of its holder's men standing in a restless county that keep it quiet. */
export const REVOLT_QUELLED_BY = 90;

/**
 * The monthly chance an unguarded restless county rises against a holder of
 * this many counties: none within `ADMIN_FREE_COUNTIES`, then climbing with
 * every county past it — see `RealmSimulation.stirUnrest`.
 */
export function revoltChance(holderCountyCount: number): number {
  return REVOLT_CHANCE_PER_MONTH * overextension(holderCountyCount);
}
