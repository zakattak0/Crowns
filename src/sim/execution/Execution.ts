import type { Economy } from '../economy/Economy';
import type { Railroads } from '../economy/Railroads';
import type { Diplomacy } from '../diplomacy/Diplomacy';
import type { GameUpdate } from '../events/GameUpdate';
import type { GameState } from '../GameState';
import type { NavalInvasions } from '../military/NavalInvasion';
import type { Nukes } from '../military/Nuke';
import type { TerritoryExpansion } from '../territory/TerritoryExpansion';

export interface SimulationContext {
  state: GameState;
  territoryExpansion: TerritoryExpansion;
  navalInvasions: NavalInvasions;
  nukes: Nukes;
  economy: Economy;
  railroads: Railroads;
  diplomacy: Diplomacy;
  /** Current tick, for dating treaties and alliances. */
  tick: number;
  /** Executions push events here (e.g. building-placed) for the tick's update batch. */
  updates: GameUpdate[];
}

/**
 * Every player or AI action (build, attack, trade, scout, ...) is one of
 * these. Routing all state mutation through a single validated command type
 * is what lets AI reuse the exact same rules path as the player, and gives
 * save/replay a clean seam later.
 */
export interface Execution {
  readonly type: string;
  apply(context: SimulationContext): void;
}
