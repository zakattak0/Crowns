import { describe, expect, it } from 'vitest';
import { PseudoRandom } from './PseudoRandom';

describe('PseudoRandom', () => {
  it('produces the same sequence for the same seed', () => {
    const a = new PseudoRandom(42);
    const b = new PseudoRandom(42);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
  });

  it('produces different sequences for different seeds', () => {
    const a = new PseudoRandom(1);
    const b = new PseudoRandom(2);
    expect(a.next()).not.toBe(b.next());
  });

  it('nextInt stays within [min, max)', () => {
    const rng = new PseudoRandom(7);
    for (let i = 0; i < 200; i++) {
      const n = rng.nextInt(3, 9);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThan(9);
    }
  });
});
