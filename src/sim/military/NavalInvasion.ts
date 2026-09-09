import type { PlayerId } from '../Game';
import type { GameState } from '../GameState';
import { findWaterPath, isCoastal } from '../naval/WaterPath';
import { isLand, type TileMap } from '../TileMap';

/** Tiles of sea a transport fleet covers per tick. */
const FLEET_SPEED = 1.4;

/**
 * How many candidate embarkation points to actually path from. Coastal tiles
 * are sorted by straight-line distance first, so the nearest few are almost
 * always the right answer -- and pathing all of them on a big empire would
 * cost far more than it's worth.
 */
const EMBARK_CANDIDATES = 8;

export interface Fleet {
  id: number;
  playerId: PlayerId;
  originTile: number;
  targetTile: number;
  troops: number;
  /** Water tiles the fleet sails through, in order. */
  path: number[];
  /** Position along the path, as a float index into it. */
  progress: number;
}

export interface FleetLanding {
  fleet: Fleet;
  /** The shore tile the troops came ashore on. */
  landingTile: number;
}

/** A planned crossing: where to sail from, the sea lane, and the beach to land on. */
export interface InvasionPlan {
  embarkTile: number;
  path: number[];
  /** The shore actually stormed — the nearest beach to what was clicked. */
  landingTile: number;
}

/** How far inland from the clicked tile to look for a beach to land on. */
const LANDING_SEARCH_LIMIT = 3000;

/**
 * Transport fleets carrying troops across water. Land expansion can't cross
 * ocean at all, so this is the only way onto another landmass -- which makes
 * islands and overseas continents meaningful rather than decorative.
 *
 * Fleets follow a real sea lane found by A* over open water. A straight line
 * would let troops "sail" across whole continents, skipping the land war.
 */
export class NavalInvasions {
  private readonly fleets: Fleet[] = [];
  private nextId = 1;

  launch(playerId: PlayerId, plan: InvasionPlan, targetTile: number, troops: number): Fleet {
    const fleet: Fleet = {
      id: this.nextId++,
      playerId,
      originTile: plan.embarkTile,
      targetTile,
      troops,
      path: plan.path,
      progress: 0,
    };
    this.fleets.push(fleet);
    return fleet;
  }

  active(): readonly Fleet[] {
    return this.fleets;
  }

  /** Advances every fleet along its sea lane, returning those that reached shore. */
  step(state: GameState): FleetLanding[] {
    const landings: FleetLanding[] = [];

    for (let i = this.fleets.length - 1; i >= 0; i--) {
      const fleet = this.fleets[i];
      fleet.progress += FLEET_SPEED;
      if (fleet.progress < fleet.path.length - 1) continue;

      this.fleets.splice(i, 1);
      const landingTile = findLandingTile(state, fleet.targetTile);
      if (landingTile !== undefined) landings.push({ fleet, landingTile });
      else {
        // Nowhere to disembark -- the troops turn around and come home.
        const player = state.players.get(fleet.playerId);
        if (player) player.troops += fleet.troops;
      }
    }

    return landings;
  }

  /** Drops any fleets belonging to a player, returning their troops. */
  clearFor(playerId: PlayerId): void {
    for (let i = this.fleets.length - 1; i >= 0; i--) {
      if (this.fleets[i].playerId === playerId) this.fleets.splice(i, 1);
    }
  }
}

/** Interpolated world position of a fleet, for drawing it mid-voyage. */
export function fleetPosition(fleet: Fleet, map: TileMap): { x: number; y: number } {
  const { path } = fleet;
  if (path.length === 0) return map.coordsOf(fleet.originTile);

  const clamped = Math.max(0, Math.min(fleet.progress, path.length - 1));
  const index = Math.floor(clamped);
  const from = map.coordsOf(path[index]);
  if (index >= path.length - 1) return from;

  const to = map.coordsOf(path[index + 1]);
  const t = clamped - index;
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

/**
 * Plans a crossing: the player's own coastal tile that can actually reach the
 * target by sea, plus the lane to follow. Returns nothing when no sea route
 * exists at all -- an inland lake, or a target on water the player can't get
 * to -- so the order is refused rather than teleporting troops.
 */
export function planInvasion(state: GameState, playerId: PlayerId, targetTile: number): InvasionPlan | undefined {
  const { map } = state;

  // Troops come ashore on a beach, so an inland click resolves to the nearest
  // stretch of coast on the same landmass.
  const landingTile = findLandingSite(state, playerId, targetTile);
  if (landingTile === undefined) return undefined;

  const target = map.coordsOf(landingTile);
  const coastal: Array<{ tile: number; distance: number }> = [];
  for (const tile of state.tilesOwnedBy(playerId)) {
    if (!isCoastal(map, tile)) continue;
    const { x, y } = map.coordsOf(tile);
    coastal.push({ tile, distance: (x - target.x) ** 2 + (y - target.y) ** 2 });
  }
  if (coastal.length === 0) return undefined;

  coastal.sort((a, b) => a.distance - b.distance);

  for (const candidate of coastal.slice(0, EMBARK_CANDIDATES)) {
    const path = findWaterPath(map, candidate.tile, landingTile);
    if (path) return { embarkTile: candidate.tile, path, landingTile };
  }
  return undefined;
}

/**
 * The nearest shore to the clicked tile, walking outward over land. Clicking
 * the middle of a continent should still mount a landing on its coast rather
 * than refusing the order.
 */
function findLandingSite(state: GameState, playerId: PlayerId, targetTile: number): number | undefined {
  const { map } = state;
  if (!isLand(map.terrain[targetTile])) return undefined;

  const queue = [targetTile];
  const seen = new Set(queue);

  for (let head = 0; head < queue.length && seen.size < LANDING_SEARCH_LIMIT; head++) {
    const tile = queue[head];
    // A beach we don't already hold: landing on our own shore achieves nothing.
    if (isCoastal(map, tile) && state.ownerOf(tile) !== playerId) return tile;

    for (const neighbor of map.neighbors4(tile)) {
      if (seen.has(neighbor)) continue;
      if (!isLand(map.terrain[neighbor])) continue;
      seen.add(neighbor);
      queue.push(neighbor);
    }
  }
  return undefined;
}

/** A land tile at or beside the target that isn't already the invader's. */
function findLandingTile(state: GameState, targetTile: number): number | undefined {
  const { map } = state;
  if (isLand(map.terrain[targetTile])) return targetTile;

  for (const neighbor of map.neighbors4(targetTile)) {
    if (isLand(map.terrain[neighbor])) return neighbor;
  }
  return undefined;
}
