import { TICKS_PER_TURN } from './Turns';

/** The ways a reign can end in triumph. */
export type VictoryReason = 'domination' | 'elimination' | 'coronation' | 'reign';

/** Share of the map's open (non-mountain) counties a crown must hold to win outright. */
export const DOMINATION_SHARE = 0.3;

/**
 * How long a reign lasts: 150 months, about 37 minutes at 1×. When it runs
 * out, the crown holding the most land wins — so every game ends, and the
 * last years are a race for counties rather than a slow fade.
 */
export const REIGN_TICKS = 150 * TICKS_PER_TURN;

/** Months left at which every crown is warned the reign is ending, and who leads. */
export const REIGN_WARNINGS_MONTHS = [24, 12, 3];

/**
 * Who wins when the reign runs out: most counties, then most people, then
 * most men under arms — never a tie on a real map.
 */
export function reignLeader<T extends { id: number; counties: number; population: number; men: number }>(crowns: T[]): T | undefined {
  return [...crowns].sort((a, b) => b.counties - a.counties || b.population - a.population || b.men - a.men)[0];
}

/**
 * Whether the Coronation win is in play at all. Off for now: nobody may
 * begin one, rulers don't try, and the UI shows nothing of it. Turning this
 * back on restores the whole rule as it was.
 */
export const CORONATION_ENABLED = false;

/**
 * The Coronation: a crown that holds a City may have its ruler crowned
 * there as sovereign of the whole land. It costs gold to begin, but its real
 * price is time — `CORONATION_TICKS` of the city standing, unbesieged, in
 * its hands. A realm's first City typically rises around month 80, so a
 * crown that begins soon after and is never stopped is crowned around month
 * 130–150; every crown hears as it nears, so the rest have years to stop it.
 */
export const CORONATION_GOLD = 1500;
export const CORONATION_TICKS = 40 * TICKS_PER_TURN;

/**
 * Only one crown in the world may be preparing a coronation at a time, so
 * the whole map turns on that one. Losing the coronation city to anyone
 * stops it outright — the gold is gone, and that crown may not begin
 * another for this long — and the race is open again.
 */
export const CORONATION_RETRY_TICKS = 24 * TICKS_PER_TURN;

/** Shares of the coronation at which every crown hears how close it is. */
export const CORONATION_MILESTONES = [0.25, 0.5, 0.75, 0.9];

/** The first of those: past it, every crown treats the crown being crowned as the enemy to stop. */
export const CORONATION_ALARM = CORONATION_MILESTONES[0];

/**
 * Past this share, no peace treaty protects a crown being crowned: anyone
 * may declare war on it, and every ruler does.
 */
export const CORONATION_OPEN_WAR = CORONATION_MILESTONES[1];
