import { TICKS_PER_TURN } from '../sim/realm/Turns';

/**
 * The game runs in real time. The simulation still counts in ticks, and
 * the old "turn" — 36 ticks, one plains march — is now a month on the
 * calendar: the unit every duration on screen is told in.
 */
export const TICKS_PER_MONTH = TICKS_PER_TURN;

/**
 * At 1× a month takes this many real seconds. Slow enough to watch: a march
 * leg is a quarter of a minute and a typical battle several seconds, so the
 * map can be followed and answered without pausing, and a 150-month match
 * runs about 35–40 minutes.
 */
const SECONDS_PER_MONTH_AT_1X = 15;

/**
 * The game speeds, slowest first — keys 1, 2 and 3 pick them. The fastest
 * (a month in 3 seconds) is for the quiet stretches.
 */
export const GAME_SPEEDS = [
  { label: '1×', multiplier: 1 },
  { label: '2×', multiplier: 2 },
  { label: '5×', multiplier: 5 },
] as const;
export type GameSpeed = 0 | 1 | 2;

export function ticksPerSecond(speed: GameSpeed): number {
  return (GAME_SPEEDS[speed].multiplier * TICKS_PER_MONTH) / SECONDS_PER_MONTH_AT_1X;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The date of the reign — "Year 3, March" — counted from the founding of the crown's seat. */
export function formatDate(tick: number): string {
  const month = Math.floor(tick / TICKS_PER_MONTH);
  return `Year ${Math.floor(month / 12) + 1}, ${MONTHS[month % 12]}`;
}

/**
 * Time left on anything in progress, in whole months, rounded up — never a
 * percentage. "1 month" means it finishes before the next month is out.
 */
export function formatDuration(ticksRemaining: number): string {
  const months = Math.max(1, Math.ceil(ticksRemaining / TICKS_PER_MONTH));
  return `${months} month${months === 1 ? '' : 's'}`;
}
