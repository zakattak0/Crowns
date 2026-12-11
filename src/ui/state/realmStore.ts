import { create } from 'zustand';
import type { VictoryReason } from '../../sim/realm/Victory';
import type { Standing } from '../../sim/realm/RealmEvents';
import type { Relation } from '../../sim/diplomacy/Diplomacy';
import type { CountyInfo } from '../../sim/realm/CountyMap';
import { UNCLAIMED, type SettlementTier } from '../../sim/realm/Realm';
import type { ImprovementKind } from '../../sim/realm/Realm';
import type { GameSpeed } from '../gameTime';
import type { RealmOrder } from '../../worker/RealmProtocol';

export interface RealmSetup {
  mapId: string;
  kingdomName: string;
  /** The banner colour the player chose — rivals are dealt the others. */
  color: number;
  rivalCount: number;
  /** A guided first reign — see `Tutorial.tsx`. */
  tutorial?: boolean;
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
  iron: number;
  builtMonuments: string[];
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
  iron: 0,
  builtMonuments: [],
};

export interface CountyView {
  owner: number;
  tier?: SettlementTier;
  /** A name the crown chose for its settlement, overriding the county's own map name. */
  settlementName?: string;
  population?: number;
  /** Whether a Worker has raised this tract's own rural output — only ever set on land with no settlement. */
  improved?: boolean;
  /** Which kind of improvement a Worker raised here — set together with `improved`. */
  improvementKind?: ImprovementKind;
  /** Buildings this settlement has finished raising for itself — see `Buildings.ts`. */
  buildings?: string[];
  /** The wonder finished here, if any — see `Monuments.ts`. */
  monumentBuilt?: string;
  garrison?: number;
  siege?: { progress: number; besieger: number; kind: 'siege' | 'occupation'; ticksRemaining: number; totalTicks: number };
  battle?: { attacker: number; defender: number; attackerStrength: number; defenderStrength: number };
  /** Taken from `formerOwner` by force, and liable to rise back to it until tick `until`. */
  restless?: { formerOwner: number; until: number };
}

/** How the reign ended, and how every crown stood — see `StandingSchema`. */
export interface GameOverView {
  winnerId: number;
  reason: VictoryReason;
  standings: Standing[];
  /** The tick it ended on. */
  tick: number;
}

export interface CoronationView {
  /** The City it is being prepared in. */
  countyId: number;
  progress: number;
  totalTicks: number;
}

export interface CompositionView {
  infantry: number;
  cavalry: number;
  archers: number;
  siege: number;
}

export interface ArmyView {
  id: number;
  ownerId: number;
  countyId: number;
  men: number;
  composition?: CompositionView;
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

/** A settler or a worker, marching or standing. */
export interface SettlerView {
  id: number;
  ownerId: number;
  role: 'settler' | 'worker';
  countyId: number;
  marchingTo?: number;
  route: number[];
}

/** A settler or a worker being trained in a county's own settlement. */
export interface SettlerTrainingView {
  id: number;
  ownerId: number;
  role: 'settler' | 'worker';
  countyId: number;
  ticksRemaining: number;
  totalTicks: number;
}

/** A worker's improvement under way in a county it stands in. */
export interface ImprovementView {
  countyId: number;
  ownerId: number;
  kind: ImprovementKind;
  ticksRemaining: number;
  totalTicks: number;
}

/** A wonder under construction in a county — see `Monuments.ts`. */
export interface MonumentView {
  countyId: number;
  ownerId: number;
  monumentId: string;
  ticksRemaining: number;
  totalTicks: number;
}

/** A settlement being raised to its next tier. */
export interface UpgradeView {
  countyId: number;
  ownerId: number;
  target: SettlementTier;
  ticksRemaining: number;
  totalTicks: number;
}

/** A settlement's own building under construction in a county — see `Buildings.ts`. */
export interface BuildingWorkView {
  countyId: number;
  ownerId: number;
  buildingId: string;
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
  /** The tick it happened on, for its date in the notification center. */
  tick: number;
  /** `alert` is something the player has to answer — what the clock stopped for. */
  tone: 'war' | 'peace' | 'loss' | 'neutral' | 'alert';
}

export type RealmPhase = 'menu' | 'choosing-seat' | 'reigning';

export interface RealmStore {
  phase: RealmPhase;
  setup: RealmSetup;
  startSetup: (setup: RealmSetup) => void;
  /** The tutorial step showing, or null when there is no tutorial (or it's done). */
  tutorialStep: number | null;
  setTutorialStep: (step: number | null) => void;
  returnToMenu: () => void;
  restartCount: number;
  restart: () => void;

  counties: Record<number, CountyInfo>;
  setCounties: (counties: CountyInfo[]) => void;
  countyState: Record<number, CountyView>;
  setCountyOwner: (countyId: number, owner: number) => void;
  setSettlement: (
    countyId: number,
    tier: SettlementTier,
    population: number,
    buildings: string[],
    name?: string,
    monumentBuilt?: string,
  ) => void;
  setRural: (countyId: number, improved: boolean, kind?: ImprovementKind) => void;
  setCastle: (countyId: number, garrison: number | undefined) => void;
  setRestless: (countyId: number, restless: CountyView['restless']) => void;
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

  settlers: Record<number, SettlerView>;
  setSettler: (settler: SettlerView) => void;
  removeSettler: (settlerId: number) => void;
  selectedSettler: number | null;
  selectSettler: (settlerId: number | null) => void;

  settlerTraining: Record<number, SettlerTrainingView>;
  setSettlerTraining: (training: SettlerTrainingView) => void;
  removeSettlerTraining: (trainingId: number) => void;

  /** Keyed by countyId — only one improvement project can be under way in a county at once. */
  improvements: Record<number, ImprovementView>;
  setImprovement: (improvement: ImprovementView) => void;
  removeImprovement: (countyId: number) => void;

  /** Keyed by countyId — only one wonder can be under construction in a county at once. */
  monuments: Record<number, MonumentView>;
  setMonument: (monument: MonumentView) => void;
  removeMonument: (countyId: number) => void;

  /** Keyed by countyId — only one building can be under construction in a county at once. */
  buildings: Record<number, BuildingWorkView>;
  setBuilding: (building: BuildingWorkView) => void;
  removeBuilding: (countyId: number) => void;
  upgrades: Record<number, UpgradeView>;
  setUpgrade: (upgrade: UpgradeView) => void;
  removeUpgrade: (countyId: number) => void;

  kingdoms: Record<number, KingdomView>;
  kingdomName: (id: number) => string;
  relations: Record<number, Relation>;
  setRelation: (otherId: number, relation: Relation, atTick: number) => void;
  /** Tick each standing began, so the panel knows how old a war is. */
  relationSince: Record<number, number>;
  /** Crowns that have put terms to you and are waiting on an answer. */
  peaceOffers: number[];
  addPeaceOffer: (fromId: number) => void;
  removePeaceOffer: (fromId: number) => void;

  stats: RealmStats;
  setStats: (playerId: number, stats: RealmStats) => void;
  /** For whatever an order just spent, without waiting for the next tick's full stats report — see `treasury-changed`. */
  setTreasury: (gold: number, iron: number) => void;

  /** Every wonder claimed so far, world-wide — monumentId -> whoever finished it. */
  worldMonuments: Record<string, number>;
  /** Every crown's coronation under way, by crown — see `Victory.ts`. */
  coronations: Record<number, CoronationView>;
  setCoronation: (playerId: number, coronation: CoronationView) => void;
  /** A coronation stopped: gone from the race, and — if it was ours — the tick before which we may not try again. */
  endCoronation: (playerId: number, barredUntil?: number) => void;
  /** The tick before which the player may not begin another coronation. */
  coronationBarredUntil: number;
  setWorldMonuments: (claimed: Array<{ monumentId: string; ownerId: number }>) => void;

  selectedCounty: number | null;
  selectCounty: (countyId: number | null) => void;
  hoveredCounty: number | undefined;
  setHoveredCounty: (countyId: number | undefined) => void;
  /** Screen position of the pointer, so the hover card can follow it — see `HoverInfo`. */
  hoverScreenX: number;
  hoverScreenY: number;
  setHoverScreenPos: (x: number, y: number) => void;

  tick: number;
  setTick: (tick: number) => void;
  /**
   * The game runs in real time; this stops the clock. A reign starts paused
   * so the player can take in the map, and the session pauses it on its own
   * when something needs the player's attention.
   */
  paused: boolean;
  setPaused: (paused: boolean) => void;
  togglePause: () => void;
  /** Index into `GAME_SPEEDS` — kept across reigns, like a setting. */
  speed: GameSpeed;
  setSpeed: (speed: GameSpeed) => void;
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;
  /** Lifts the fog of war and is meant for testing — not reset by starting a new reign. */
  debugMode: boolean;
  setDebugMode: (enabled: boolean) => void;

  feed: FeedEntry[];
  pushFeed: (text: string, tone: FeedEntry['tone']) => void;
  clearFeed: () => void;
  /** Takes one entry back out of the feed — one that has stopped being true. */
  dropFeed: (id: number) => void;
  notice: string | null;
  showNotice: (message: string) => void;
  clearNotice: () => void;

  gameOver: GameOverView | null;
  setGameOver: (outcome: GameOverView) => void;
  /** Whether the results are tucked away so the finished map can be looked over. */
  resultsHidden: boolean;
  setResultsHidden: (hidden: boolean) => void;

  /** Set by the session so panels can issue orders without holding the worker. */
  order: (order: RealmOrder) => void;
  bindOrders: (send: (order: RealmOrder) => void) => void;
  /** Set by the session — glides the camera to a county's seat, for the unit tray to jump to a pick. */
  panToCounty: (countyId: number) => void;
  bindPanToCounty: (fn: (countyId: number) => void) => void;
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

const DEFAULT_SETUP: RealmSetup = { mapId: 'europe-m', kingdomName: 'Your Realm', color: 0xf2c14e, rivalCount: 5 };
const FEED_LIMIT = 40;

const freshReign = {
  countyState: {} as Record<number, CountyView>,
  armies: {} as Record<number, ArmyView>,
  musters: {} as Record<number, MusterView>,
  settlers: {} as Record<number, SettlerView>,
  settlerTraining: {} as Record<number, SettlerTrainingView>,
  improvements: {} as Record<number, ImprovementView>,
  monuments: {} as Record<number, MonumentView>,
  buildings: {} as Record<number, BuildingWorkView>,
  upgrades: {} as Record<number, UpgradeView>,
  worldMonuments: {} as Record<string, number>,
  coronations: {} as Record<number, CoronationView>,
  coronationBarredUntil: 0,
  kingdoms: {} as Record<number, KingdomView>,
  relations: {} as Record<number, Relation>,
  relationSince: {} as Record<number, number>,
  peaceOffers: [] as number[],
  stats: EMPTY_STATS,
  selectedCounty: null,
  selectedArmy: null,
  selectedSettler: null,
  feed: [] as FeedEntry[],
  notice: null,
  gameOver: null,
  resultsHidden: false,
  paused: true,
  menuOpen: false,
  tick: 0,
};

export const useRealmStore = create<RealmStore>((set, get) => ({
  phase: 'menu',
  setup: DEFAULT_SETUP,
  startSetup: (setup) => set({ setup, phase: 'choosing-seat', tutorialStep: setup.tutorial ? 0 : null, ...freshReign }),
  returnToMenu: () => set({ phase: 'menu', tutorialStep: null, ...freshReign }),
  restartCount: 0,
  restart: () =>
    set((state) => ({
      restartCount: state.restartCount + 1,
      phase: 'choosing-seat',
      tutorialStep: state.setup.tutorial ? 0 : null,
      ...freshReign,
    })),
  tutorialStep: null,
  setTutorialStep: (step) => set({ tutorialStep: step }),

  counties: {},
  setCounties: (counties) => set({ counties: Object.fromEntries(counties.map((c) => [c.id, c])) }),
  countyState: {},
  setCountyOwner: (countyId, owner) => set((state) => ({ countyState: patch(state, countyId, { owner }) })),
  setSettlement: (countyId, tier, population, buildings, name, monumentBuilt) =>
    set((state) => ({
      countyState: patch(state, countyId, { tier, population, buildings, settlementName: name, monumentBuilt }),
    })),
  setRural: (countyId, improved, kind) =>
    set((state) => ({ countyState: patch(state, countyId, { improved, improvementKind: kind }) })),
  setCastle: (countyId, garrison) => set((state) => ({ countyState: patch(state, countyId, { garrison }) })),
  setRestless: (countyId, restless) => set((state) => ({ countyState: patch(state, countyId, { restless }) })),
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
  // Selecting an army and selecting a settler are mutually exclusive — the
  // map only ever has one thing "in hand" at a time.
  selectArmy: (armyId) => set({ selectedArmy: armyId, selectedSettler: armyId === null ? get().selectedSettler : null }),

  musters: {},
  setMuster: (muster) => set((state) => ({ musters: { ...state.musters, [muster.id]: muster } })),
  removeMuster: (musterId) =>
    set((state) => {
      const musters = { ...state.musters };
      delete musters[musterId];
      return { musters };
    }),

  settlers: {},
  setSettler: (settler) => set((state) => ({ settlers: { ...state.settlers, [settler.id]: settler } })),
  removeSettler: (settlerId) =>
    set((state) => {
      const settlers = { ...state.settlers };
      delete settlers[settlerId];
      return { settlers, selectedSettler: state.selectedSettler === settlerId ? null : state.selectedSettler };
    }),
  selectedSettler: null,
  selectSettler: (settlerId) => set({ selectedSettler: settlerId, selectedArmy: settlerId === null ? get().selectedArmy : null }),


  settlerTraining: {},
  setSettlerTraining: (training) =>
    set((state) => ({ settlerTraining: { ...state.settlerTraining, [training.id]: training } })),
  removeSettlerTraining: (trainingId) =>
    set((state) => {
      const settlerTraining = { ...state.settlerTraining };
      delete settlerTraining[trainingId];
      return { settlerTraining };
    }),

  improvements: {},
  setImprovement: (improvement) =>
    set((state) => ({ improvements: { ...state.improvements, [improvement.countyId]: improvement } })),
  removeImprovement: (countyId) =>
    set((state) => {
      const improvements = { ...state.improvements };
      delete improvements[countyId];
      return { improvements };
    }),

  monuments: {},
  setMonument: (monument) =>
    set((state) => ({ monuments: { ...state.monuments, [monument.countyId]: monument } })),
  removeMonument: (countyId) =>
    set((state) => {
      const monuments = { ...state.monuments };
      delete monuments[countyId];
      return { monuments };
    }),

  upgrades: {},
  setUpgrade: (upgrade) => set((state) => ({ upgrades: { ...state.upgrades, [upgrade.countyId]: upgrade } })),
  removeUpgrade: (countyId) =>
    set((state) => {
      const next = { ...state.upgrades };
      delete next[countyId];
      return { upgrades: next };
    }),
  buildings: {},
  setBuilding: (building) =>
    set((state) => ({ buildings: { ...state.buildings, [building.countyId]: building } })),
  removeBuilding: (countyId) =>
    set((state) => {
      const buildings = { ...state.buildings };
      delete buildings[countyId];
      return { buildings };
    }),

  kingdoms: {},
  kingdomName: (id) => get().kingdoms[id]?.name ?? 'A rival crown',
  relations: {},
  setRelation: (otherId, relation, atTick) =>
    set((state) => ({
      relations: { ...state.relations, [otherId]: relation },
      relationSince: { ...state.relationSince, [otherId]: atTick },
    })),
  relationSince: {},
  peaceOffers: [],
  addPeaceOffer: (fromId) =>
    set((state) => (state.peaceOffers.includes(fromId) ? state : { peaceOffers: [...state.peaceOffers, fromId] })),
  removePeaceOffer: (fromId) => set((state) => ({ peaceOffers: state.peaceOffers.filter((id) => id !== fromId) })),

  stats: EMPTY_STATS,
  setStats: (playerId, stats) => set((state) => (playerId === 1 ? { stats } : state)),
  setTreasury: (gold, iron) => set((state) => ({ stats: { ...state.stats, gold, iron } })),

  worldMonuments: {},
  coronations: {},
  setCoronation: (playerId, coronation) =>
    set((state) => ({ coronations: { ...state.coronations, [playerId]: coronation } })),
  coronationBarredUntil: 0,
  endCoronation: (playerId, barredUntil) =>
    set((state) => {
      const coronations = { ...state.coronations };
      delete coronations[playerId];
      return playerId === 1 && barredUntil !== undefined ? { coronations, coronationBarredUntil: barredUntil } : { coronations };
    }),
  setWorldMonuments: (claimed) =>
    set(() => ({ worldMonuments: Object.fromEntries(claimed.map((c) => [c.monumentId, c.ownerId])) })),

  selectedCounty: null,
  selectCounty: (countyId) => set({ selectedCounty: countyId }),
  hoveredCounty: undefined,
  setHoveredCounty: (countyId) => set({ hoveredCounty: countyId }),
  hoverScreenX: 0,
  hoverScreenY: 0,
  setHoverScreenPos: (x, y) => set({ hoverScreenX: x, hoverScreenY: y }),

  tick: 0,
  setTick: (tick) => set({ tick }),
  paused: true,
  setPaused: (paused) => set({ paused }),
  togglePause: () => set((state) => ({ paused: !state.paused })),
  speed: 0,
  // Picking a speed is also how you get going again: it un-pauses.
  setSpeed: (speed) => set({ speed, paused: false }),
  menuOpen: false,
  setMenuOpen: (open) => set({ menuOpen: open }),
  debugMode: false,
  setDebugMode: (enabled) => set({ debugMode: enabled }),

  feed: [],
  pushFeed: (text, tone) =>
    set((state) => ({
      feed: [{ id: state.feed.length + Date.now(), text, tone, tick: state.tick }, ...state.feed].slice(0, FEED_LIMIT),
    })),
  clearFeed: () => set({ feed: [] }),
  dropFeed: (id) => set((state) => ({ feed: state.feed.filter((entry) => entry.id !== id) })),
  notice: null,
  showNotice: (message) => set({ notice: message }),
  clearNotice: () => set({ notice: null }),

  gameOver: null,
  setGameOver: (outcome) => set({ gameOver: outcome, resultsHidden: false }),
  resultsHidden: false,
  setResultsHidden: (hidden) => set({ resultsHidden: hidden }),

  order: () => {},
  bindOrders: (send) => set({ order: send }),
  panToCounty: () => {},
  bindPanToCounty: (fn) => set({ panToCounty: fn }),
  beginReign: (kingdoms, homeCounty) =>
    set({
      phase: 'reigning',
      kingdoms: Object.fromEntries(kingdoms.map((k) => [k.id, k])),
      selectedCounty: homeCounty,
    }),
}));

// The running game session holds onto this exact store. A hot update that
// re-ran this module would hand the panels (and the keyboard) a fresh,
// empty store while the session kept driving the old one — the HUD would
// stop answering and the hotkeys would go dead. So an edit here during
// development reloads the page outright instead.
if (import.meta.hot) {
  import.meta.hot.accept(() => window.location.reload());
}
