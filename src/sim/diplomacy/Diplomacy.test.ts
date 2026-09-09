import { describe, expect, it } from 'vitest';
import { ALLIANCE_DURATION_TICKS, Diplomacy, Relation, TRUCE_DURATION_TICKS } from './Diplomacy';

describe('Diplomacy', () => {
  it('starts every pair at peace, not at war', () => {
    const diplomacy = new Diplomacy();
    expect(diplomacy.relation(1, 2)).toBe(Relation.Neutral);
    expect(diplomacy.atWar(1, 2)).toBe(false);
    // ...but neutral is not protection: attacking is still allowed.
    expect(diplomacy.canAttack(1, 2)).toBe(true);
  });

  it('reads the same from either side', () => {
    const diplomacy = new Diplomacy();
    diplomacy.declareWar(1, 2);
    expect(diplomacy.atWar(1, 2)).toBe(true);
    expect(diplomacy.atWar(2, 1)).toBe(true);
  });

  it('a treaty forbids attacks in both directions', () => {
    const diplomacy = new Diplomacy();
    diplomacy.declareWar(1, 2);
    diplomacy.agreePeace(1, 2, 0);

    expect(diplomacy.atWar(1, 2)).toBe(false);
    expect(diplomacy.canAttack(1, 2)).toBe(false);
    expect(diplomacy.canAttack(2, 1)).toBe(false);
    expect(diplomacy.attackBlockedReason(2, 1)).toContain('peace treaty');
  });

  it('an alliance forbids attacks and names itself as the reason', () => {
    const diplomacy = new Diplomacy();
    diplomacy.formAlliance(1, 2, 0);

    expect(diplomacy.allied(1, 2)).toBe(true);
    expect(diplomacy.canAttack(1, 2)).toBe(false);
    expect(diplomacy.attackBlockedReason(1, 2)).toContain('allied');
  });

  it('will not declare war through a treaty or an alliance', () => {
    const truce = new Diplomacy();
    truce.agreePeace(1, 2, 0);
    expect(truce.declareWar(1, 2)).toBe(false);
    expect(truce.atWar(1, 2)).toBe(false);

    const allied = new Diplomacy();
    allied.formAlliance(1, 2, 0);
    expect(allied.declareWar(1, 2)).toBe(false);
  });

  it('refuses an alliance with someone you are actively fighting', () => {
    const diplomacy = new Diplomacy();
    diplomacy.declareWar(1, 2);
    expect(diplomacy.formAlliance(1, 2, 0)).toBe(false);
  });

  it('lapses treaties and alliances back to neutral, so the map never freezes', () => {
    const diplomacy = new Diplomacy();
    diplomacy.agreePeace(1, 2, 0);
    diplomacy.formAlliance(3, 4, 0);

    expect(diplomacy.step(10)).toHaveLength(0); // both still running

    const lapsed = diplomacy.step(Math.max(TRUCE_DURATION_TICKS, ALLIANCE_DURATION_TICKS) + 1);
    expect(lapsed).toHaveLength(2);
    expect(diplomacy.relation(1, 2)).toBe(Relation.Neutral);
    expect(diplomacy.relation(3, 4)).toBe(Relation.Neutral);
    // and war is possible again afterwards
    expect(diplomacy.declareWar(1, 2)).toBe(true);
  });

  it('a war has no expiry — it runs until someone ends it', () => {
    const diplomacy = new Diplomacy();
    diplomacy.declareWar(1, 2);
    expect(diplomacy.step(999_999)).toHaveLength(0);
    expect(diplomacy.atWar(1, 2)).toBe(true);
  });

  it('lists a nation’s allies, and forgets a nation that is wiped out', () => {
    const diplomacy = new Diplomacy();
    diplomacy.formAlliance(1, 2, 0);
    diplomacy.formAlliance(1, 3, 0);
    diplomacy.declareWar(1, 4);

    expect(diplomacy.alliesOf(1).sort()).toEqual([2, 3]);

    diplomacy.forget(1);
    expect(diplomacy.alliesOf(1)).toHaveLength(0);
    expect(diplomacy.relation(1, 4)).toBe(Relation.Neutral);
  });

  it('never lets a nation form a relation with itself', () => {
    const diplomacy = new Diplomacy();
    expect(diplomacy.declareWar(1, 1)).toBe(false);
    expect(diplomacy.formAlliance(1, 1, 0)).toBe(false);
    expect(diplomacy.agreePeace(1, 1, 0)).toBe(false);
  });
});
