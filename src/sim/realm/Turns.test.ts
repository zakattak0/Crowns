import { describe, expect, it } from 'vitest';
import { MARCH_TICKS, SEA_CROSSING_TICKS } from './Armies';
import { MIN_WAR_TICKS, PEACE_OFFER_TICKS } from './RealmSimulation';
import { TICKS_PER_TURN } from './Turns';

describe('a turn, once play is turn-based', () => {
  it('is long enough that a march leg finishes in about one turn', () => {
    expect(MARCH_TICKS / TICKS_PER_TURN).toBeGreaterThan(0.75);
    expect(MARCH_TICKS / TICKS_PER_TURN).toBeLessThan(1.5);
  });

  it('still takes more than one turn to ferry a host across a strait', () => {
    // A sea crossing should read as a real event on the turn clock, not
    // something that finishes in the same turn a march would.
    expect(Math.ceil(SEA_CROSSING_TICKS / TICKS_PER_TURN)).toBeGreaterThan(Math.ceil(MARCH_TICKS / TICKS_PER_TURN));
  });

  it('gives every cooldown a sensible number of turns, not zero and not hundreds', () => {
    expect(Math.ceil(MIN_WAR_TICKS / TICKS_PER_TURN)).toBeGreaterThan(5);
    expect(Math.ceil(MIN_WAR_TICKS / TICKS_PER_TURN)).toBeLessThan(40);
    expect(Math.ceil(PEACE_OFFER_TICKS / TICKS_PER_TURN)).toBeGreaterThan(3);
  });
});
