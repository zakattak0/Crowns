import { describe, expect, it } from 'vitest';
import { pickCityName } from './CityNames';

describe('pickCityName', () => {
  it('gives cities real place names, not numbered nation labels', () => {
    const name = pickCityName(1, 12_345, new Set());
    expect(name).not.toMatch(/\b(I{1,3}|IV|V)\b/);
    expect(name.length).toBeGreaterThan(2);
  });

  it('is deterministic, so a replayed game names its cities identically', () => {
    expect(pickCityName(3, 900, new Set())).toBe(pickCityName(3, 900, new Set()));
  });

  it('varies by tile and by nation', () => {
    const names = new Set([
      pickCityName(1, 100, new Set()),
      pickCityName(1, 8_000, new Set()),
      pickCityName(2, 100, new Set()),
    ]);
    expect(names.size).toBeGreaterThan(1);
  });

  it('never hands a nation a name it is already using', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const name = pickCityName(1, i * 977, taken);
      expect(taken.has(name)).toBe(false);
      taken.add(name);
    }
  });
});
