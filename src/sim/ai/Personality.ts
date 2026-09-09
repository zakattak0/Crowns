import type { PseudoRandom } from '../PseudoRandom';

export interface Personality {
  aggression: number;
  economicFocus: number;
  defensiveness: number;
  opportunism: number;
  riskTolerance: number;
}

export const PERSONALITY_ARCHETYPES = {
  aggressor: { aggression: 0.9, economicFocus: 0.25, defensiveness: 0.3, opportunism: 0.7, riskTolerance: 0.8 },
  economist: { aggression: 0.25, economicFocus: 0.9, defensiveness: 0.7, opportunism: 0.3, riskTolerance: 0.2 },
  opportunist: { aggression: 0.55, economicFocus: 0.5, defensiveness: 0.4, opportunism: 0.9, riskTolerance: 0.6 },
  balanced: { aggression: 0.5, economicFocus: 0.5, defensiveness: 0.5, opportunism: 0.5, riskTolerance: 0.5 },
} as const satisfies Record<string, Personality>;

export type PersonalityArchetype = keyof typeof PERSONALITY_ARCHETYPES;

export const ARCHETYPE_NAMES = Object.keys(PERSONALITY_ARCHETYPES) as PersonalityArchetype[];

const TRAIT_JITTER = 0.18;

/**
 * Picks a random archetype and jitters its traits, so a lobby of 20 AI
 * nations reads as 20 distinct rivals rather than 5 copies of 4 templates.
 */
export function randomPersonality(rng: PseudoRandom): { archetype: PersonalityArchetype; personality: Personality } {
  const archetype = ARCHETYPE_NAMES[rng.nextInt(0, ARCHETYPE_NAMES.length)];
  const base = PERSONALITY_ARCHETYPES[archetype];
  const jitter = (value: number) => Math.max(0, Math.min(1, value + (rng.next() * 2 - 1) * TRAIT_JITTER));

  return {
    archetype,
    personality: {
      aggression: jitter(base.aggression),
      economicFocus: jitter(base.economicFocus),
      defensiveness: jitter(base.defensiveness),
      opportunism: jitter(base.opportunism),
      riskTolerance: jitter(base.riskTolerance),
    },
  };
}
