import { create } from 'zustand';
import type { Difficulty } from '../../sim/ai/Difficulty';
import type { BuildingType } from '../../sim/economy/BuildingType';
import type { Relation } from '../../sim/diplomacy/Diplomacy';
import type { BuildingCounts } from '../../sim/economy/Economy';

export interface PlayerStatsState {
  troops: number;
  workers: number;
  population: number;
  maxPopulation: number;
  committedForce: number;
  tileCount: number;
  gold: number;
  food: number;
  supplies: number;
  foodBalance: number;
  supplyBalance: number;
  foodShortage: boolean;
  supplyShortage: boolean;
  /** Owned count per building type — the build menu prices escalation off this. */
  buildingCounts: BuildingCounts;
  /** Rail links connecting this nation's industry. */
  railLinks: number;
  targetTroopRatio: number;
  attackRatio: number;
}

const EMPTY_STATS: PlayerStatsState = {
  troops: 0,
  workers: 0,
  population: 0,
  maxPopulation: 0,
  committedForce: 0,
  tileCount: 0,
  gold: 0,
  food: 0,
  supplies: 0,
  foodBalance: 0,
  supplyBalance: 0,
  foodShortage: false,
  supplyShortage: false,
  buildingCounts: { farm: 0, factory: 0, city: 0, port: 0, silo: 0 },
  railLinks: 0,
  targetTroopRatio: 0.85,
  attackRatio: 0.25,
};

/** What the next map click does: null = expand/attack, a BuildingType = place that building, 'nuke' = launch. */
export type ActionMode = BuildingType | 'nuke' | null;

/** menu -> pick your starting tile -> playing. */
export type GamePhase = 'menu' | 'placing-spawn' | 'playing';

export interface GameSetup {
  mapId: string;
  aiCount: number;
  /** Minor powers seeded between the great powers. Zero for a straight contest. */
  cityStateCount: number;
  difficulty: Difficulty;
}

export interface NationInfo {
  id: number;
  name: string;
  color: number;
  isHuman: boolean;
  /** City state: a minor power, listed separately from the real contenders. */
  isMinor: boolean;
  stats: PlayerStatsState;
}

/** One line in the notification feed. */
export interface FeedEntry {
  id: number;
  text: string;
  tone: 'war' | 'peace' | 'alliance' | 'loss' | 'neutral';
}

/** Where the right-click menu is open, and on whom. */
export interface ContextMenuState {
  screenX: number;
  screenY: number;
  tile: number;
  /** Nation under the cursor, or null for wilderness/water. */
  targetId: number | null;
}

/** How many lines the feed keeps before old news scrolls away. */
const FEED_LIMIT = 40;

export const SPEED_OPTIONS = [1, 2, 4] as const;
export const MAX_AI_COUNT = 20;
export const MAX_CITY_STATE_COUNT = 35;

interface GameStore {
  phase: GamePhase;
  setup: GameSetup;
  startSetup: (setup: GameSetup) => void;
  beginPlaying: () => void;
  returnToMenu: () => void;

  playerStats: PlayerStatsState;
  setPlayerStats: (stats: PlayerStatsState) => void;
  actionMode: ActionMode;
  setActionMode: (mode: ActionMode) => void;

  /** Standing toward every other nation, keyed by their player id. */
  relations: Record<number, { relation: Relation; expiresAtTick: number }>;
  setRelation: (otherId: number, relation: Relation, expiresAtTick: number) => void;
  /** Nations you currently hold a trade pact with. */
  tradePacts: Record<number, boolean>;
  setTradePact: (otherId: number, active: boolean) => void;
  currentTick: number;
  setCurrentTick: (tick: number) => void;

  /** Newest-first log of wars, treaties, alliances and nations lost. */
  feed: FeedEntry[];
  pushFeed: (text: string, tone: FeedEntry['tone']) => void;

  contextMenu: ContextMenuState | null;
  openContextMenu: (menu: ContextMenuState) => void;
  closeContextMenu: () => void;

  /** Coarse public stats for every nation, keyed by player id. */
  nations: Record<number, NationInfo>;
  initNations: (nations: Array<Omit<NationInfo, 'stats' | 'isMinor'> & { isMinor?: boolean }>) => void;
  updateNationStats: (id: number, stats: PlayerStatsState) => void;
  statsPanelOpen: boolean;
  setStatsPanelOpen: (open: boolean) => void;

  isPaused: boolean;
  setPaused: (paused: boolean) => void;

  /** In-game menu (resume / restart / quit). Opening it pauses the world. */
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  /**
   * Bumped to start a fresh match on the same settings. The canvas is keyed on
   * it, so React tears the whole session down and builds a new one.
   */
  restartCount: number;
  restartGame: () => void;
  speedMultiplier: number;
  setSpeedMultiplier: (multiplier: number) => void;

  notice: string | null;
  showNotice: (message: string) => void;
  clearNotice: () => void;

  /** Open naming prompt for a just-founded city, if any. */
  cityNamePrompt: { tile: number; currentName: string } | null;
  promptCityName: (tile: number, currentName: string) => void;
  closeCityNamePrompt: () => void;

  gameOver: { winnerId: number; reason: 'territory' | 'elimination' } | null;
  setGameOver: (outcome: { winnerId: number; reason: 'territory' | 'elimination' }) => void;
}

const DEFAULT_SETUP: GameSetup = { mapId: 'europe', aiCount: 5, cityStateCount: 7, difficulty: 'normal' };

export const useGameStore = create<GameStore>((set) => ({
  phase: 'menu',
  setup: DEFAULT_SETUP,
  startSetup: (setup) =>
    set({
      setup,
      phase: 'placing-spawn',
      nations: {},
      playerStats: EMPTY_STATS,
      gameOver: null,
      isPaused: false,
      speedMultiplier: 1,
      actionMode: null,
      notice: null,
      menuOpen: false,
      relations: {},
      tradePacts: {},
      feed: [],
      contextMenu: null,
    }),
  beginPlaying: () => set({ phase: 'playing' }),
  returnToMenu: () =>
    set({
      phase: 'menu',
      gameOver: null,
      nations: {},
      playerStats: EMPTY_STATS,
      menuOpen: false,
      notice: null,
      relations: {},
      tradePacts: {},
      feed: [],
      contextMenu: null,
    }),

  playerStats: EMPTY_STATS,
  setPlayerStats: (stats) => set({ playerStats: stats }),
  actionMode: null,
  setActionMode: (mode) => set({ actionMode: mode }),

  relations: {},
  setRelation: (otherId, relation, expiresAtTick) =>
    set((state) => ({ relations: { ...state.relations, [otherId]: { relation, expiresAtTick } } })),
  tradePacts: {},
  setTradePact: (otherId, active) =>
    set((state) => ({ tradePacts: { ...state.tradePacts, [otherId]: active } })),
  currentTick: 0,
  setCurrentTick: (tick) => set({ currentTick: tick }),

  feed: [],
  pushFeed: (text, tone) =>
    set((state) => ({ feed: [{ id: state.feed.length + Date.now(), text, tone }, ...state.feed].slice(0, FEED_LIMIT) })),

  contextMenu: null,
  openContextMenu: (menu) => set({ contextMenu: menu }),
  closeContextMenu: () => set({ contextMenu: null }),

  nations: {},
  initNations: (nations) =>
    set({
      nations: Object.fromEntries(
        nations.map((n) => [n.id, { ...n, isMinor: n.isMinor === true, stats: EMPTY_STATS }]),
      ),
    }),
  updateNationStats: (id, stats) =>
    set((state) => {
      const existing = state.nations[id];
      if (!existing) return state;
      return { nations: { ...state.nations, [id]: { ...existing, stats } } };
    }),
  statsPanelOpen: false,
  setStatsPanelOpen: (open) => set({ statsPanelOpen: open }),

  isPaused: false,
  setPaused: (paused) => set({ isPaused: paused }),

  menuOpen: false,
  setMenuOpen: (open) => set({ menuOpen: open, isPaused: open ? true : false }),
  restartCount: 0,
  restartGame: () =>
    set((state) => ({
      restartCount: state.restartCount + 1,
      phase: 'placing-spawn',
      menuOpen: false,
      nations: {},
      playerStats: EMPTY_STATS,
      gameOver: null,
      isPaused: false,
      speedMultiplier: 1,
      actionMode: null,
      notice: null,
      cityNamePrompt: null,
      statsPanelOpen: false,
      relations: {},
      tradePacts: {},
      feed: [],
      contextMenu: null,
    })),
  speedMultiplier: 1,
  setSpeedMultiplier: (multiplier) => set({ speedMultiplier: multiplier, isPaused: false }),

  notice: null,
  showNotice: (message) => set({ notice: message }),
  clearNotice: () => set({ notice: null }),

  cityNamePrompt: null,
  promptCityName: (tile, currentName) => set({ cityNamePrompt: { tile, currentName } }),
  closeCityNamePrompt: () => set({ cityNamePrompt: null }),

  gameOver: null,
  setGameOver: (outcome) => set({ gameOver: outcome, isPaused: true }),
}));
