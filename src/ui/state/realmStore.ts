import { create } from 'zustand';
import type { Relation } from '../../sim/diplomacy/Diplomacy';
import type { CountyInfo } from '../../sim/realm/CountyMap';
import { UNCLAIMED, type SettlementTier } from '../../sim/realm/Realm';
import type { RealmOrder } from '../../worker/RealmProtocol';

export interface RealmSetup {
  mapId: string;
  kingdomName: string;
  rivalCount: number;
}

export interface RealmStats {
  gold: number;
  income: number;
  taxes: number;
  upkeep: number;
  population: number;
  countyCount: number;
  settlementCount: number;
  levyAvailable: number;
  menInField: number;
}

const EMPTY_STATS: RealmStats = {
  gold: 0,
  income: 0,
  taxes: 0,
  upkeep: 0,
  population: 0,
  countyCount: 0,
  settlementCount: 0,
  levyAvailable: 0,
  menInField: 0,
};

export interface CountyView {
  owner: number;
  tier?: SettlementTier;
  population?: number;
  garrison?: number;
  siege?: { progress: number; besieger: number; kind: 'siege' | 'occupation' };
  battle?: { attacker: number; defender: number; attackerStrength: number; defenderStrength: number };
}

export interface ArmyView {
  id: number;
  ownerId: number;
  countyId: number;
  men: number;
  marchingTo?: number;
  /** Counties still to cross, so the panel and the map agree on where it is bound. */
  route: number[];
}

/** A levy gathering in a county — paid for, but not yet in the field. */
export interface MusterView {
  id: number;
  ownerId: number;
  countyId: number;
  men: number;
  ticksRemaining: number;
  totalTicks: number;
}

export interface KingdomView {
  id: number;
  name: string;
  color: number;
  isPlayer: boolean;
}

export interface FeedEntry {
  id: number;
  text: string;
  tone: 'war' | 'peace' | 'loss' | 'neutral';
}

export type RealmPhase = 'menu' | 'choosing-seat' | 'reigning';

interface RealmStore {
  phase: RealmPhase;
  setup: RealmSetup;
  startSetup: (setup: RealmSetup) => void;
  returnToMenu: () => void;
  restartCount: number;
  restart: () => void;

  counties: Record<number, CountyInfo>;
  setCounties: (counties: CountyInfo[]) => void;
  countyState: Record<number, CountyView>;
  setCountyOwner: (countyId: number, owner: number) => void;
  setSettlement: (countyId: number, tier: SettlementTier, population: number) => void;
  setCastle: (countyId: number, garrison: number | undefined) => void;
  setSiege: (countyId: number, siege: CountyView['siege']) => void;
  setBattle: (countyId: number, battle: CountyView['battle']) => void;

  armies: Record<number, ArmyView>;
  setArmy: (army: ArmyView) => void;
  removeArmy: (armyId: number) => void;
  selectedArmy: number | null;
  selectArmy: (armyId: number | null) => void;

  musters: Record<number, MusterView>;
  setMuster: (muster: MusterView) => void;
  removeMuster: (musterId: number) => void;

  kingdoms: Record<number, KingdomView>;
  kingdomName: (id: number) => string;
  relations: Record<number, Relation>;
  setRelation: (otherId: number, relation: Relation) => void;

  stats: RealmStats;
  setStats: (playerId: number, stats: RealmStats) => void;

  selectedCounty: number | null;
  selectCounty: (countyId: number | null) => void;
  hoveredCounty: number | undefined;
  setHoveredCounty: (countyId: number | undefined) => void;

  tick: number;
  setTick: (tick: number) => void;
  isPaused: boolean;
  setPaused: (paused: boolean) => void;
  speedMultiplier: number;
  setSpeedMultiplier: (multiplier: number) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;

  feed: FeedEntry[];
  pushFeed: (text: string, tone: FeedEntry['tone']) => void;
  notice: string | null;
  showNotice: (message: string) => void;
  clearNotice: () => void;

  gameOver: { winnerId: number; reason: 'domination' | 'elimination' } | null;
  setGameOver: (outcome: { winnerId: number; reason: 'domination' | 'elimination' }) => void;

  /** Set by the session so panels can issue orders without holding the worker. */
  order: (order: RealmOrder) => void;
  bindOrders: (send: (order: RealmOrder) => void) => void;
  beginReign: (kingdoms: KingdomView[], homeCounty: number) => void;
}

/** Merges a change into one county's view, defaulting anything not yet known. */
function patch(
  state: { countyState: Record<number, CountyView> },
  countyId: number,
  change: Partial<CountyView>,
): Record<number, CountyView> {
  const existing = state.countyState[countyId] ?? { owner: UNCLAIMED };
  return { ...state.countyState, [countyId]: { ...existing, ...change } };
}

const DEFAULT_SETUP: RealmSetup = { mapId: 'europe-small', kingdomName: 'Your Realm', rivalCount: 6 };
const FEED_LIMIT = 40;

const freshReign = {
  countyState: {} as Record<number, CountyView>,
  armies: {} as Record<number, ArmyView>,
  musters: {} as Record<number, MusterView>,
  kingdoms: {} as Record<number, KingdomView>,
  relations: {} as Record<number, Relation>,
  stats: EMPTY_STATS,
  selectedCounty: null,
  selectedArmy: null,
  feed: [] as FeedEntry[],
  notice: null,
  gameOver: null,
  isPaused: false,
  speedMultiplier: 1,
  menuOpen: false,
  tick: 0,
};

export const useRealmStore = create<RealmStore>((set, get) => ({
  phase: 'menu',
  setup: DEFAULT_SETUP,
  startSetup: (setup) => set({ setup, phase: 'choosing-seat', ...freshReign }),
  returnToMenu: () => set({ phase: 'menu', ...freshReign }),
  restartCount: 0,
  restart: () => set((state) => ({ restartCount: state.restartCount + 1, phase: 'choosing-seat', ...freshReign })),

  counties: {},
  setCounties: (counties) => set({ counties: Object.fromEntries(counties.map((c) => [c.id, c])) }),
  countyState: {},
  setCountyOwner: (countyId, owner) => set((state) => ({ countyState: patch(state, countyId, { owner }) })),
  setSettlement: (countyId, tier, population) =>
    set((state) => ({ countyState: patch(state, countyId, { tier, population }) })),
  setCastle: (countyId, garrison) => set((state) => ({ countyState: patch(state, countyId, { garrison }) })),
  setSiege: (countyId, siege) => set((state) => ({ countyState: patch(state, countyId, { siege }) })),
  setBattle: (countyId, battle) => set((state) => ({ countyState: patch(state, countyId, { battle }) })),

  armies: {},
  setArmy: (army) => set((state) => ({ armies: { ...state.armies, [army.id]: army } })),
  removeArmy: (armyId) =>
    set((state) => {
      const armies = { ...state.armies };
      delete armies[armyId];
      return { armies, selectedArmy: state.selectedArmy === armyId ? null : state.selectedArmy };
    }),
  selectedArmy: null,
  selectArmy: (armyId) => set({ selectedArmy: armyId }),

  musters: {},
  setMuster: (muster) => set((state) => ({ musters: { ...state.musters, [muster.id]: muster } })),
  removeMuster: (musterId) =>
    set((state) => {
      const musters = { ...state.musters };
      delete musters[musterId];
      return { musters };
    }),

  kingdoms: {},
  kingdomName: (id) => get().kingdoms[id]?.name ?? 'A rival crown',
  relations: {},
  setRelation: (otherId, relation) => set((state) => ({ relations: { ...state.relations, [otherId]: relation } })),

  stats: EMPTY_STATS,
  setStats: (playerId, stats) => set((state) => (playerId === 1 ? { stats } : state)),

  selectedCounty: null,
  selectCounty: (countyId) => set({ selectedCounty: countyId }),
  hoveredCounty: undefined,
  setHoveredCounty: (countyId) => set({ hoveredCounty: countyId }),

  tick: 0,
  setTick: (tick) => set({ tick }),
  isPaused: false,
  setPaused: (paused) => set({ isPaused: paused }),
  speedMultiplier: 1,
  setSpeedMultiplier: (multiplier) => set({ speedMultiplier: multiplier, isPaused: false }),
  menuOpen: false,
  setMenuOpen: (open) => set({ menuOpen: open, isPaused: open }),

  feed: [],
  pushFeed: (text, tone) =>
    set((state) => ({ feed: [{ id: state.feed.length + Date.now(), text, tone }, ...state.feed].slice(0, FEED_LIMIT) })),
  notice: null,
  showNotice: (message) => set({ notice: message }),
  clearNotice: () => set({ notice: null }),

  gameOver: null,
  setGameOver: (outcome) => set({ gameOver: outcome, isPaused: true }),

  order: () => {},
  bindOrders: (send) => set({ order: send }),
  beginReign: (kingdoms, homeCounty) =>
    set({
      phase: 'reigning',
      kingdoms: Object.fromEntries(kingdoms.map((k) => [k.id, k])),
      selectedCounty: homeCounty,
    }),
}));
