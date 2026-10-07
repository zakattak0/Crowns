import { describe, expect, it } from 'vitest';
import { UnitType } from './UnitTypes';
import {
  armyUpkeepMultiplier,
  castleGarrisonMultiplier,
  economyMultiplier,
  eraComplete,
  ERA_ORDER,
  findTech,
  nextEra,
  techAdjustedFieldStrength,
  TECHS,
  unitUnlocked,
  unlockRequirement,
} from './Technology';

describe('eras', () => {
  it('run in a fixed order, Ancient to Renaissance, with nothing after', () => {
    expect(ERA_ORDER).toEqual(['ancient', 'classical', 'medieval', 'renaissance']);
    expect(nextEra('renaissance')).toBeUndefined();
    expect(nextEra('ancient')).toBe('classical');
  });

  it('is complete only once every one of its techs is researched', () => {
    const ids = TECHS.ancient.map((t) => t.id);
    const partial = new Set([ids[0]]);
    expect(eraComplete('ancient', partial)).toBe(false);
    expect(eraComplete('ancient', new Set(ids))).toBe(true);
  });

  it('finds every tech by id, across every era', () => {
    for (const era of ERA_ORDER) {
      for (const tech of TECHS[era]) {
        expect(findTech(tech.id)?.id).toBe(tech.id);
      }
    }
    expect(findTech('not-a-real-tech')).toBeUndefined();
  });
});

describe('unit unlocks', () => {
  it('Infantry and Archers are always available, with nothing to research', () => {
    expect(unitUnlocked(new Set(), UnitType.Infantry)).toBe(true);
    expect(unitUnlocked(new Set(), UnitType.Archers)).toBe(true);
  });

  it('Cavalry and Siege Engines start locked and need a specific tech', () => {
    expect(unitUnlocked(new Set(), UnitType.Cavalry)).toBe(false);
    expect(unitUnlocked(new Set(), UnitType.Siege)).toBe(false);
    expect(unlockRequirement(UnitType.Cavalry)?.id).toBe('animal_husbandry');
    expect(unlockRequirement(UnitType.Siege)?.id).toBe('siege_craft');
    expect(unitUnlocked(new Set(['animal_husbandry']), UnitType.Cavalry)).toBe(true);
    expect(unitUnlocked(new Set(['animal_husbandry']), UnitType.Siege)).toBe(false);
  });
});

describe('economy and combat bonuses', () => {
  it('is exactly 1x with nothing researched', () => {
    expect(economyMultiplier(new Set(), 'gold')).toBe(1);
    expect(armyUpkeepMultiplier(new Set())).toBe(1);
    expect(castleGarrisonMultiplier(new Set())).toBe(1);
  });

  it('stacks every matching tech researched so far, additively', () => {
    // Bronze Tools and Currency both bonus gold — researching both should
    // beat either one alone, not just repeat the same number.
    const oneTech = economyMultiplier(new Set(['bronze_tools']), 'gold');
    const bothTechs = economyMultiplier(new Set(['bronze_tools', 'currency']), 'gold');
    expect(bothTechs).toBeGreaterThan(oneTech);
    expect(oneTech).toBeGreaterThan(1);
  });

  it('gives an army a real, measurable edge once Chivalry is researched', () => {
    const composition = { infantry: 0, cavalry: 100, archers: 0, siege: 0 };
    const before = techAdjustedFieldStrength(composition, new Set());
    const after = techAdjustedFieldStrength(composition, new Set(['chivalry']));
    expect(after).toBeGreaterThan(before);
  });

  it('never touches a unit type the tech does not mention', () => {
    const composition = { infantry: 100, cavalry: 0, archers: 0, siege: 0 };
    const before = techAdjustedFieldStrength(composition, new Set());
    const after = techAdjustedFieldStrength(composition, new Set(['chivalry'])); // a Cavalry-only bonus
    expect(after).toBe(before);
  });

  it('reduces upkeep once Standing Armies is researched, but never below zero', () => {
    expect(armyUpkeepMultiplier(new Set(['standing_armies']))).toBeLessThan(1);
    expect(armyUpkeepMultiplier(new Set(['standing_armies']))).toBeGreaterThan(0);
  });
});
