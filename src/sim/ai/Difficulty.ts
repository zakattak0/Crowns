export const DIFFICULTIES = ['easy', 'normal', 'hard'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export interface DifficultyModifiers {
  /** Ticks between AI decision cycles -- lower means it reacts faster. */
  thinkIntervalTicks: number;
  /** Multiplier on AI gold income. */
  goldMultiplier: number;
  /** Chance per think cycle that the AI simply fumbles its turn. */
  blunderChance: number;
  displayName: string;
  description: string;
}

/**
 * Difficulty layers on top of personality rather than replacing it: an
 * "easy" aggressor is still recognizably an aggressor, just slower and
 * prone to wasting turns. Deliberate blunders (rather than only nerfed
 * multipliers) are what keep low difficulty feeling beatable instead of
 * merely slow.
 */
export const DIFFICULTY_MODIFIERS: Record<Difficulty, DifficultyModifiers> = {
  easy: {
    thinkIntervalTicks: 22,
    goldMultiplier: 0.7,
    blunderChance: 0.35,
    displayName: 'Easy',
    description: 'AI reacts slowly and makes frequent mistakes.',
  },
  normal: {
    thinkIntervalTicks: 12,
    goldMultiplier: 1,
    blunderChance: 0.1,
    displayName: 'Normal',
    description: 'A fair fight — no bonuses for anyone.',
  },
  hard: {
    thinkIntervalTicks: 6,
    goldMultiplier: 1.35,
    blunderChance: 0,
    displayName: 'Hard',
    description: 'AI thinks twice as fast and out-earns you.',
  },
};
