import type { PlayerId } from '../../Game';
import type { Execution, SimulationContext } from '../Execution';

export const MAX_CITY_NAME_LENGTH = 24;

/** Renames a city the player owns. */
export class RenameCityExecution implements Execution {
  readonly type = 'rename-city';
  readonly playerId: PlayerId;
  readonly tile: number;
  readonly name: string;

  constructor(playerId: PlayerId, tile: number, name: string) {
    this.playerId = playerId;
    this.tile = tile;
    this.name = name;
  }

  apply({ economy, updates }: SimulationContext): void {
    const building = economy.buildingAt(this.tile);
    if (!building || building.owner !== this.playerId) return;

    const trimmed = this.name.trim().slice(0, MAX_CITY_NAME_LENGTH);
    if (trimmed.length === 0) return;
    if (!economy.rename(this.tile, trimmed)) return;

    updates.push({ type: 'city-renamed', tile: this.tile, name: trimmed });
  }
}
