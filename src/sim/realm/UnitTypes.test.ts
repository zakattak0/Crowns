import { describe, expect, it } from 'vitest';
import { BuildingId } from './Buildings';
import { SettlementTier } from './Realm';
import {
  extraResourceCost,
  fieldStrength,
  levyGoldCost,
  marchMultiplier,
  normalizeComposition,
  scaleComposition,
  totalOf,
  unitAvailableAt,
  UnitType,
} from './UnitTypes';

describe('normalizeComposition', () => {
  it('fills the rest as infantry when a total is given', () => {
    const composition = normalizeComposition({ cavalry: 50 }, 200);
    expect(composition).toEqual({ infantry: 150, cavalry: 50, archers: 0, siege: 0 });
  });

  it('never invents men the total does not have', () => {
    // Asked for more cavalry than the whole levy — infantry floors at zero.
    const composition = normalizeComposition({ cavalry: 300 }, 200);
    expect(composition.infantry).toBe(0);
    expect(totalOf(composition)).toBe(300);
  });
});

describe('scaleComposition', () => {
  it('keeps the total exactly proportional, with no rounding to throw precision away', () => {
    const composition = { infantry: 10, cavalry: 10, archers: 10, siege: 1 };
    const scaled = scaleComposition(composition, 1 / 3);
    expect(totalOf(scaled)).toBeCloseTo(totalOf(composition) / 3, 10);
  });

  it('scales every type down together, not just the largest', () => {
    const composition = { infantry: 100, cavalry: 100, archers: 0, siege: 0 };
    const half = scaleComposition(composition, 0.5);
    expect(half.infantry).toBeCloseTo(50, 0);
    expect(half.cavalry).toBeCloseTo(50, 0);
  });
});

describe('fieldStrength', () => {
  it('is exactly the head count for an all-infantry army', () => {
    // This is what keeps every pre-existing test — which never specifies a
    // composition — numerically identical to before unit types existed.
    const composition = { infantry: 137, cavalry: 0, archers: 0, siege: 0 };
    expect(fieldStrength(composition)).toBe(137);
  });

  it('gives an equal-numbered cavalry force a real edge over infantry', () => {
    const infantry = fieldStrength({ infantry: 100, cavalry: 0, archers: 0, siege: 0 });
    const cavalry = fieldStrength({ infantry: 0, cavalry: 100, archers: 0, siege: 0 });
    expect(cavalry).toBeGreaterThan(infantry);
  });
});

describe('marchMultiplier', () => {
  it('is normal pace for plain infantry', () => {
    expect(marchMultiplier({ infantry: 100, cavalry: 0, archers: 0, siege: 0 })).toBe(1);
  });

  it('is faster for a host that is nothing but cavalry', () => {
    expect(marchMultiplier({ infantry: 0, cavalry: 100, archers: 0, siege: 0 })).toBeLessThan(1);
  });

  it('drops back to normal pace the moment any infantry joins the cavalry', () => {
    const mixed = marchMultiplier({ infantry: 1, cavalry: 100, archers: 0, siege: 0 });
    expect(mixed).toBe(1);
  });

  it('is slower than normal once a catapult tags along', () => {
    const withSiege = marchMultiplier({ infantry: 100, cavalry: 0, archers: 0, siege: 1 });
    expect(withSiege).toBeGreaterThan(1);
  });
});

describe('extraResourceCost', () => {
  it('costs nothing extra for plain infantry', () => {
    expect(extraResourceCost({ infantry: 500, cavalry: 0, archers: 0, siege: 0 })).toEqual({});
  });

  it('charges iron for cavalry and catapults, the only two that need it', () => {
    const cost = extraResourceCost({ infantry: 0, cavalry: 10, archers: 0, siege: 10 });
    expect(cost.iron).toBeGreaterThan(0);
    expect(Object.keys(cost)).toEqual(['iron']);
  });

  it('costs nothing extra for archers either', () => {
    expect(extraResourceCost({ infantry: 0, cavalry: 0, archers: 200, siege: 0 })).toEqual({});
  });
});

describe('where the strong types can be mustered', () => {
  it('raises Infantry and Archers in any settlement, Cavalry from a Town up, Catapults in a City or a Town with a Workshop', () => {
    for (const type of [UnitType.Infantry, UnitType.Archers]) {
      expect(unitAvailableAt(type, SettlementTier.Village)).toBe(true);
      expect(unitAvailableAt(type, undefined)).toBe(false);
    }
    expect(unitAvailableAt(UnitType.Cavalry, SettlementTier.Village)).toBe(false);
    expect(unitAvailableAt(UnitType.Cavalry, SettlementTier.Town)).toBe(true);
    expect(unitAvailableAt(UnitType.Siege, SettlementTier.Town)).toBe(false);
    expect(unitAvailableAt(UnitType.Siege, SettlementTier.Town, new Set([BuildingId.Workshop]))).toBe(true);
    expect(unitAvailableAt(UnitType.Siege, SettlementTier.Village, new Set([BuildingId.Workshop]))).toBe(false);
    expect(unitAvailableAt(UnitType.Siege, SettlementTier.City)).toBe(true);
  });

  it('charges far more gold for the strong types than for plain foot', () => {
    const plain = levyGoldCost({ infantry: 100, cavalry: 0, archers: 0, siege: 0 });
    expect(levyGoldCost({ infantry: 0, cavalry: 0, archers: 100, siege: 0 })).toBe(plain);
    expect(levyGoldCost({ infantry: 0, cavalry: 100, archers: 0, siege: 0 })).toBeGreaterThan(3 * plain);
    expect(levyGoldCost({ infantry: 0, cavalry: 0, archers: 0, siege: 100 })).toBeGreaterThan(levyGoldCost({ infantry: 0, cavalry: 100, archers: 0, siege: 0 }));
  });
});
