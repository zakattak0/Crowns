export type PlayerId = number;

/** Ownership-grid sentinel for land that no player has claimed yet. */
export const NEUTRAL: PlayerId = -1;

export interface PlayerState {
  id: PlayerId;
  name: string;
  color: number;
  spawnTile: number;
  /** Military population. Spent to attack; defends your land. */
  troops: number;
  /** Civilian population. Generates gold; does not fight. */
  workers: number;
  tileCount: number;
  gold: number;
  /** Grown by Farms, eaten by your whole population. */
  food: number;
  /** Made by Factories, consumed by troops. */
  supplies: number;
  /** Desired share of population kept as troops (0..1). Player-controlled slider. */
  targetTroopRatio: number;
  /** Share of troops committed per attack (0..1). Player-controlled slider. */
  attackRatio: number;
}

export interface PlayerSetup {
  id: PlayerId;
  name: string;
  color: number;
  spawnTile: number;
}

const STARTING_GOLD = 25;
const STARTING_POPULATION = 80;
export const DEFAULT_TROOP_RATIO = 0.85;
export const DEFAULT_ATTACK_RATIO = 0.25;

export function population(player: PlayerState): number {
  return player.troops + player.workers;
}

export function createPlayerState(setup: PlayerSetup): PlayerState {
  return {
    ...setup,
    troops: STARTING_POPULATION * DEFAULT_TROOP_RATIO,
    workers: STARTING_POPULATION * (1 - DEFAULT_TROOP_RATIO),
    // Starts at 0: GameState.setOwner is the sole authority on tileCount and
    // credits the spawn tile when the player is added.
    tileCount: 0,
    gold: STARTING_GOLD,
    // A small buffer so a new nation isn't starving on turn one.
    food: 25,
    supplies: 15,
    targetTroopRatio: DEFAULT_TROOP_RATIO,
    attackRatio: DEFAULT_ATTACK_RATIO,
  };
}
