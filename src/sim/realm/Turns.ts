/**
 * Ticks a single turn advances the simulation by, once play is turn-based
 * rather than continuous. A plain infantry march into a neighbouring plains
 * county (`MARCH_TICKS` in Armies.ts) takes exactly one turn, and a siege
 * (`SIEGE_TICKS` in Warfare.ts) a small handful of them — long,
 * Civilization-style turns rather than a clock.
 *
 * This lives outside both `render/` and `worker/` because it's read by the
 * store (to turn a tick count into a turn number), the HUD (to show rates
 * "per turn" instead of "per second"), and the session (to know how many
 * ticks one press of "End Turn" advances) without any of those needing to
 * depend on each other.
 */
export const TICKS_PER_TURN = 36;

/**
 * Rounds a duration to whole turns (at least one). Orders are only ever
 * given between turns, so anything sized in whole turns finishes exactly as
 * a turn ends — "3 turns" on its bar means three presses of End Turn, never
 * two and a half.
 */
export function wholeTurns(ticks: number): number {
  return Math.max(1, Math.round(ticks / TICKS_PER_TURN)) * TICKS_PER_TURN;
}
