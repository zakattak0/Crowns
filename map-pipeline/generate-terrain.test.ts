import { describe, expect, it } from 'vitest';
import { isLand, Terrain } from '../src/sim/TileMap.js';
import { generateTerrain } from './generate-terrain.js';

/** A solid land blob with a water border, so there's a real coastline to measure from. */
function blobMask(size: number) {
  const mask = new Uint8Array(size * size);
  for (let y = 2; y < size - 2; y++) {
    for (let x = 2; x < size - 2; x++) {
      mask[y * size + x] = 1;
    }
  }
  return mask;
}

describe('generateTerrain', () => {
  const size = 60;

  it('marks every water tile as Ocean and every land tile as a land type', () => {
    const mask = blobMask(size);
    const terrain = generateTerrain(mask, size, size, { seed: 1 });

    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) expect(terrain[i]).toBe(Terrain.Ocean);
      else expect(isLand(terrain[i])).toBe(true);
    }
  });

  it('is deterministic for a given seed and differs across seeds', () => {
    const mask = blobMask(size);
    const a = generateTerrain(mask, size, size, { seed: 7 });
    const b = generateTerrain(mask, size, size, { seed: 7 });
    const c = generateTerrain(mask, size, size, { seed: 8 });

    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
  });

  it('produces roughly the requested terrain mix', () => {
    const mask = blobMask(size);
    const terrain = generateTerrain(mask, size, size, { seed: 3, mountainShare: 0.1, highlandShare: 0.25 });

    let land = 0;
    let mountain = 0;
    let highland = 0;
    for (let i = 0; i < terrain.length; i++) {
      if (!isLand(terrain[i])) continue;
      land++;
      if (terrain[i] === Terrain.Mountain) mountain++;
      if (terrain[i] === Terrain.Highland) highland++;
    }

    expect(mountain / land).toBeGreaterThan(0.05);
    expect(mountain / land).toBeLessThan(0.16);
    expect(highland / land).toBeGreaterThan(0.18);
    expect(highland / land).toBeLessThan(0.33);
  });

  it('keeps coastlines lower than interiors on average', () => {
    const mask = blobMask(size);
    const terrain = generateTerrain(mask, size, size, { seed: 11 });

    // sample the outermost land ring vs the deep interior
    let coastSum = 0;
    let coastCount = 0;
    let interiorSum = 0;
    let interiorCount = 0;
    for (let y = 2; y < size - 2; y++) {
      for (let x = 2; x < size - 2; x++) {
        const value = terrain[y * size + x];
        const isEdge = x === 2 || y === 2 || x === size - 3 || y === size - 3;
        if (isEdge) {
          coastSum += value;
          coastCount++;
        } else if (x > size / 2 - 5 && x < size / 2 + 5 && y > size / 2 - 5 && y < size / 2 + 5) {
          interiorSum += value;
          interiorCount++;
        }
      }
    }

    expect(coastSum / coastCount).toBeLessThan(interiorSum / interiorCount);
  });

  it('makes a real mountain range mountainous when a bbox places it on the map', () => {
    // A bbox chosen so the blob's centre tile (30, 30) sits exactly on the
    // Alps' real coordinates (lon 9.5, lat 46.3) — see MOUNTAIN_RANGES.
    const bbox = { minLon: -0.5, maxLon: 19.5, minLat: 36.3, maxLat: 56.3 };
    const mask = blobMask(size);

    // The crest itself, not a box wide enough to take in the lowlands either side.
    const nearAlpsRate = averageOver(mask, size, bbox, 30, 30, 2);
    const farFromAnyRangeRate = averageOver(mask, size, bbox, 10, 50, 2);

    expect(nearAlpsRate).toBeGreaterThan(farFromAnyRangeRate);
    expect(nearAlpsRate).toBeGreaterThan(0.5);
  });

  it('keeps the Po Valley, just south of the Alps, open lowland rather than mountains', () => {
    // Same bbox: 3 tiles per degree, so the valley floor (lon 10.0, lat 45.2)
    // sits at tile (31.5, 33.3).
    const bbox = { minLon: -0.5, maxLon: 19.5, minLat: 36.3, maxLat: 56.3 };
    const mask = blobMask(size);
    expect(averageOver(mask, size, bbox, 31, 33, 1)).toBeLessThan(0.2);
  });

  it('does not bias anything when no bbox is given, same as before this feature existed', () => {
    const mask = blobMask(size);
    const withoutBias = generateTerrain(mask, size, size, { seed: 42 });
    const explicitlyNoBias = generateTerrain(mask, size, size, { seed: 42, bbox: undefined });
    expect(Array.from(withoutBias)).toEqual(Array.from(explicitlyNoBias));
  });
});

/** Fraction of tiles within `radius` of (cx, cy) that come out Mountain, averaged over a few seeds. */
function averageOver(
  mask: Uint8Array,
  size: number,
  bbox: { minLon: number; maxLon: number; minLat: number; maxLat: number },
  cx: number,
  cy: number,
  radius: number,
): number {
  const seeds = [1, 2, 3, 4, 5];
  let mountain = 0;
  let total = 0;
  for (const seed of seeds) {
    const terrain = generateTerrain(mask, size, size, { seed, bbox });
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const value = terrain[y * size + x];
        if (!isLand(value)) continue;
        total++;
        if (value === Terrain.Mountain) mountain++;
      }
    }
  }
  return total > 0 ? mountain / total : 0;
}
