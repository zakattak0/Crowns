import { BUILDING_DEFINITIONS, buildingCost, type BuildingType } from '../../economy/BuildingType';
import { pickCityName } from '../../economy/CityNames';
import type { PlacementRefusal } from '../../economy/Economy';
import type { PlayerId } from '../../Game';
import type { Execution, SimulationContext } from '../Execution';

const REFUSAL_MESSAGES: Record<PlacementRefusal, string> = {
  occupied: 'Too close to another building — leave room between them.',
  'not-owned': 'The whole building must sit inside your own territory.',
  'needs-coast': 'A Port has to be built on the coast.',
  'off-map': "There isn't enough room here.",
};

/**
 * Places a building on land the player owns, spending gold up front.
 * Rejections emit a notice so the UI can tell the player *why* nothing
 * happened rather than silently swallowing the click.
 */
export class BuildExecution implements Execution {
  readonly type = 'build';
  readonly playerId: PlayerId;
  readonly tile: number;
  readonly buildingType: BuildingType;

  constructor(playerId: PlayerId, tile: number, buildingType: BuildingType) {
    this.playerId = playerId;
    this.tile = tile;
    this.buildingType = buildingType;
  }

  apply({ state, economy, railroads, updates }: SimulationContext): void {
    const player = state.players.get(this.playerId);
    if (!player) return;

    const reject = (message: string) => {
      updates.push({ type: 'action-rejected', playerId: this.playerId, message });
    };

    const refusal = economy.canPlace(state.map, this.tile, this.buildingType, this.playerId, (tile) =>
      state.ownerOf(tile),
    );
    if (refusal) {
      reject(REFUSAL_MESSAGES[refusal]);
      return;
    }

    const cost = buildingCost(this.buildingType, economy.countOwnedByType(this.playerId, this.buildingType));
    if (player.gold < cost) {
      reject(`Not enough gold — need ${cost}.`);
      return;
    }

    player.gold -= cost;
    // Cities are founded under a real city name the owner can rename.
    const name = BUILDING_DEFINITIONS[this.buildingType].nameable
      ? pickCityName(this.playerId, this.tile, namesUsedBy(economy, this.playerId))
      : undefined;

    economy.place(state.map, this.tile, this.buildingType, this.playerId, name);
    updates.push({
      type: 'building-placed',
      tile: this.tile,
      buildingType: this.buildingType,
      owner: this.playerId,
      name,
    });

    // A new factory wires itself into the industry around it.
    for (const link of railroads.connect(state.map, economy, this.tile)) {
      updates.push({ type: 'rail-linked', linkId: link.id, ownerId: link.ownerId, tiles: link.tiles });
    }
  }
}

/** City names this player has already used, so no nation ends up with two Veronas. */
function namesUsedBy(economy: SimulationContext['economy'], playerId: PlayerId): Set<string> {
  const taken = new Set<string>();
  for (const building of economy.buildings.values()) {
    if (building.owner === playerId && building.name) taken.add(building.name);
  }
  return taken;
}
