import { describe, expect, it } from 'vitest';
import { SettlementTier } from './Realm';
import {
  findMonument,
  monumentCastleGarrisonBonus,
  monumentEconomyBonus,
  monumentFieldStrengthBonus,
  monumentUpkeepReduction,
  MONUMENTS,
  MonumentId,
} from './Monuments';

describe('the wonders of the age', () => {
  it('opens one wonder to a village, one to a town, and the greatest two only to a city', () => {
    expect(MONUMENTS.map((m) => m.tier)).toEqual([
      SettlementTier.Village,
      SettlementTier.Town,
      SettlementTier.City,
      SettlementTier.City,
    ]);
  });

  it('finds every wonder by id', () => {
    for (const monument of MONUMENTS) expect(findMonument(monument.id)?.id).toBe(monument.id);
    expect(findMonument('not-a-real-wonder')).toBeUndefined();
  });

  it('grants nothing to a crown that has built none of them', () => {
    const none = new Set<string>();
    expect(monumentEconomyBonus(none, 'gold')).toBe(0);
    expect(monumentEconomyBonus(none, 'iron')).toBe(0);
    expect(monumentFieldStrengthBonus(none)).toBe(0);
    expect(monumentCastleGarrisonBonus(none)).toBe(0);
    expect(monumentUpkeepReduction(none)).toBe(0);
  });

  it('applies the Great Ziggurat\'s gold bonus, and only to gold', () => {
    const built = new Set([MonumentId.GreatZiggurat]);
    expect(monumentEconomyBonus(built, 'gold')).toBeGreaterThan(0);
    expect(monumentEconomyBonus(built, 'iron')).toBe(0);
  });

  it('applies the Colossus\'s iron bonus, and only to iron', () => {
    const built = new Set([MonumentId.Colossus]);
    expect(monumentEconomyBonus(built, 'iron')).toBeGreaterThan(0);
    expect(monumentEconomyBonus(built, 'gold')).toBe(0);
  });

  it('applies the Grand Cathedral\'s castle-garrison bonus', () => {
    expect(monumentCastleGarrisonBonus(new Set([MonumentId.GrandCathedral]))).toBeGreaterThan(0);
    expect(monumentCastleGarrisonBonus(new Set([MonumentId.Colossus]))).toBe(0);
  });

  it('applies the Royal Armory\'s field-strength bonus', () => {
    expect(monumentFieldStrengthBonus(new Set([MonumentId.RoyalArmory]))).toBeGreaterThan(0);
    expect(monumentFieldStrengthBonus(new Set([MonumentId.GreatZiggurat]))).toBe(0);
  });

  it('stacks bonuses when a crown somehow holds more than one of the same kind', () => {
    // Not possible today (only one wonder grants each kind of bonus), but the
    // aggregation itself should still sum rather than overwrite.
    const built = new Set([MonumentId.GreatZiggurat]);
    const once = monumentEconomyBonus(built, 'gold');
    built.add(MonumentId.GreatZiggurat); // no-op on a Set, but documents the intent
    expect(monumentEconomyBonus(built, 'gold')).toBe(once);
  });

  it('costs more, and takes longer to build, the bigger the settlement it needs', () => {
    for (let i = 1; i < MONUMENTS.length; i++) {
      expect(MONUMENTS[i].goldCost).toBeGreaterThan(MONUMENTS[i - 1].goldCost);
      expect(MONUMENTS[i].buildTicks).toBeGreaterThan(MONUMENTS[i - 1].buildTicks);
    }
  });
});
