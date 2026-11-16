import { describe, expect, it } from 'vitest';
import { formationOffsets } from './formation';

describe('formations of hosts and colonists in one county', () => {
  it('puts one on the seat, two side by side, three in a triangle, four in a square', () => {
    expect(formationOffsets(1)).toEqual([{ x: 0, y: 0 }]);

    const two = formationOffsets(2);
    expect(two[0].y).toBe(two[1].y);
    expect(two[0].x).toBeCloseTo(-two[1].x);

    const three = formationOffsets(3);
    const rows3 = new Set(three.map((p) => p.y));
    expect(rows3.size).toBe(2);
    expect(three.filter((p) => p.y === Math.min(...rows3))).toHaveLength(1); // the point on top

    const four = formationOffsets(4);
    expect(new Set(four.map((p) => p.y)).size).toBe(2);
    expect(new Set(four.map((p) => p.x)).size).toBe(2);
  });

  it('never stacks two on one spot, and stays centred on the seat, however many there are', () => {
    for (let n = 1; n <= 12; n++) {
      const offsets = formationOffsets(n);
      expect(offsets).toHaveLength(n);
      expect(new Set(offsets.map((p) => `${p.x},${p.y}`)).size).toBe(n);
      const ys = offsets.map((p) => p.y);
      expect(Math.min(...ys)).toBeCloseTo(-Math.max(...ys));
    }
  });
});
