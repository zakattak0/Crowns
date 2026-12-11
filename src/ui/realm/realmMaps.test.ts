import { describe, expect, it } from 'vitest';
import { BANNER_COLORS, EXTRA_RIVAL_COLORS, MAX_RIVALS, RIVALS_BY_SIZE } from './realmMaps';

describe('rival crowns', () => {
  it('allows the ranges asked for on each map size', () => {
    expect(RIVALS_BY_SIZE.small).toMatchObject({ min: 1, max: 10 });
    expect(RIVALS_BY_SIZE.normal).toMatchObject({ min: 4, max: 14 });
    expect(RIVALS_BY_SIZE.large.max).toBeGreaterThan(RIVALS_BY_SIZE.normal.max);
    for (const range of Object.values(RIVALS_BY_SIZE)) {
      expect(range.default).toBeGreaterThanOrEqual(range.min);
      expect(range.default).toBeLessThanOrEqual(range.max);
    }
  });

  it('has a distinct colour for every rival in the biggest game, whichever banner the player picks', () => {
    for (const player of BANNER_COLORS) {
      const rivals = [...BANNER_COLORS.map((b) => b.color).filter((c) => c !== player.color), ...EXTRA_RIVAL_COLORS];
      expect(rivals.length).toBeGreaterThanOrEqual(MAX_RIVALS);
      expect(new Set(rivals).size).toBe(rivals.length);
      expect(rivals).not.toContain(player.color);
    }
  });
});
