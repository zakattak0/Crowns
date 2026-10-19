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
