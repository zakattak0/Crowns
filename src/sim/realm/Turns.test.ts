import { describe, expect, it } from 'vitest';
import { MARCH_TICKS, SEA_CROSSING_TICKS } from './Armies';
import { marchMultiplier } from './UnitTypes';
import { MIN_WAR_TICKS, PEACE_OFFER_TICKS } from './RealmSimulation';
import { TICKS_PER_TURN } from './Turns';

describe('a turn, once play is turn-based', () => {
  it('marches an infantry host into a plains county in exactly one turn', () => {
    expect(MARCH_TICKS).toBe(TICKS_PER_TURN);
  });

  it('marches cavalry in half a turn and a siege train in two', () => {
    const cavalry = marchMultiplier({ infantry: 0, cavalry: 100, archers: 0, siege: 0 });
    const siege = marchMultiplier({ infantry: 0, cavalry: 0, archers: 0, siege: 100 });
    expect((MARCH_TICKS * cavalry) / TICKS_PER_TURN).toBe(0.5);
    expect((MARCH_TICKS * siege) / TICKS_PER_TURN).toBe(2);
  });

  it('takes exactly two turns to ferry a host across a strait', () => {
    expect(SEA_CROSSING_TICKS).toBe(2 * TICKS_PER_TURN);
  });

  it('gives every cooldown a sensible number of turns, not zero and not hundreds', () => {
    expect(Math.ceil(MIN_WAR_TICKS / TICKS_PER_TURN)).toBeGreaterThan(5);
    expect(Math.ceil(MIN_WAR_TICKS / TICKS_PER_TURN)).toBeLessThan(40);
    expect(Math.ceil(PEACE_OFFER_TICKS / TICKS_PER_TURN)).toBeGreaterThan(3);
  });
});
