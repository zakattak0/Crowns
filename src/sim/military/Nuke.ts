import { BuildingType } from '../economy/BuildingType';
import type { Economy } from '../economy/Economy';
import { NEUTRAL, type PlayerId } from '../Game';
import type { GameState } from '../GameState';
import type { PseudoRandom } from '../PseudoRandom';
import { isLand, type TileMap } from '../TileMap';

export const NUKE_GOLD_COST = 420;

/**
 * Inside this radius nothing survives -- land is stripped, every building is
 * levelled. This is the part of the strike you can plan around.
 */
export const NUKE_BLAST_RADIUS = 6;

/**
 * Out to here damage is a coin-flip that worsens the closer you are. The
 * ragged edge is the point: a strike is a bet on a wide area rather than a
 * cookie-cutter circle, so it's never quite clear what will be left standing.
 */
export const NUKE_FALLOUT_RADIUS = 13;

/** Troops the owner loses per tile stripped from them. */
const CASUALTY_PER_TILE = 2;

/** Tiles a warhead covers per tick, and the floor on how long a launch takes. */
const MISSILE_SPEED = 2.4;
const MIN_FLIGHT_TICKS = 18;

export interface Missile {
  id: number;
  playerId: PlayerId;
  /** Silo it was fired from. */
  originTile: number;
  targetTile: number;
  /** Ticks elapsed and total, so the arc can be drawn from progress alone. */
  travelled: number;
  flightTicks: number;
}

export interface BlastResult {
  /** Origins of every building levelled. */
  destroyedBuildings: number[];
  /** Tiles returned to neutral, with who lost them. */
  strippedTiles: Array<{ tile: number; previousOwner: PlayerId }>;
}

/**
 * Warheads in flight. A nuke that lands the instant you click it reads as a
 * cheat code; giving it a visible arc and a travel time makes it a committed
 * decision your target can watch coming.
 */
export class Nukes {
  private readonly missiles: Missile[] = [];
  private nextId = 1;

  launch(playerId: PlayerId, originTile: number, targetTile: number, map: TileMap): Missile {
    const from = map.coordsOf(originTile);
    const to = map.coordsOf(targetTile);
    const distance = Math.hypot(to.x - from.x, to.y - from.y);

    const missile: Missile = {
      id: this.nextId++,
      playerId,
      originTile,
      targetTile,
      travelled: 0,
      flightTicks: Math.max(MIN_FLIGHT_TICKS, Math.round(distance / MISSILE_SPEED)),
    };
    this.missiles.push(missile);
    return missile;
  }

  active(): readonly Missile[] {
    return this.missiles;
  }

  /** Advances every warhead, returning those that arrived this tick. */
  step(): Missile[] {
    const landed: Missile[] = [];
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const missile = this.missiles[i];
      missile.travelled += 1;
      if (missile.travelled < missile.flightTicks) continue;
      this.missiles.splice(i, 1);
      landed.push(missile);
    }
    return landed;
  }
}

/** How far along its flight a warhead is, 0..1. */
export function missileProgress(missile: Missile): number {
  return Math.min(1, missile.travelled / missile.flightTicks);
}

/** Ground-track position; the renderer lifts this into an arc. */
export function missilePosition(missile: Missile, map: TileMap): { x: number; y: number } {
  const from = map.coordsOf(missile.originTile);
  const to = map.coordsOf(missile.targetTile);
  const t = missileProgress(missile);
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}

/**
 * Applies a detonation. Everything within the blast radius is destroyed
 * outright; beyond it, out to the fallout radius, each tile is rolled for
 * independently with the odds tailing off to nothing at the edge.
 *
 * The roll uses the simulation's seeded generator, so a replay of the same
 * game produces the same crater.
 */
export function detonate(
  state: GameState,
  economy: Economy,
  random: PseudoRandom,
  targetTile: number,
  attacker: PlayerId,
): BlastResult {
  const { map } = state;
  const { x: centerX, y: centerY } = map.coordsOf(targetTile);
  const destroyedBuildings = new Set<number>();
  const strippedTiles: BlastResult['strippedTiles'] = [];

  for (let dy = -NUKE_FALLOUT_RADIUS; dy <= NUKE_FALLOUT_RADIUS; dy++) {
    for (let dx = -NUKE_FALLOUT_RADIUS; dx <= NUKE_FALLOUT_RADIUS; dx++) {
      const distance = Math.hypot(dx, dy);
      if (distance > NUKE_FALLOUT_RADIUS) continue;

      const x = centerX + dx;
      const y = centerY + dy;
      if (!map.isInBounds(x, y)) continue;
      const tile = map.index(x, y);
      if (!isLand(map.terrain[tile])) continue;

      if (!isHit(distance, random)) continue;

      // Buildings are levelled whoever they belong to -- a nuke doesn't check
      // ownership before flattening a factory, including the firer's own.
      const destroyed = economy.removeCovering(map, tile);
      if (destroyed !== undefined) destroyedBuildings.add(destroyed);

      const owner = state.ownerOf(tile);
      if (owner === NEUTRAL || owner === attacker) continue; // land only changes hands for enemies

      state.setOwner(tile, NEUTRAL);
      strippedTiles.push({ tile, previousOwner: owner });
    }
  }

  return { destroyedBuildings: [...destroyedBuildings], strippedTiles };
}

/** Certain inside the blast, tailing off linearly across the fallout band. */
function isHit(distance: number, random: PseudoRandom): boolean {
  if (distance <= NUKE_BLAST_RADIUS) return true;
  const falloff = (distance - NUKE_BLAST_RADIUS) / (NUKE_FALLOUT_RADIUS - NUKE_BLAST_RADIUS);
  return random.next() > falloff;
}

/** Troops a nation loses for the ground taken off it. */
export function casualtiesFor(tilesLost: number): number {
  return tilesLost * CASUALTY_PER_TILE;
}

/** The player's own silo nearest the target — where the missile actually flies from. */
export function nearestSilo(economy: Economy, map: TileMap, playerId: PlayerId, targetTile: number): number | undefined {
  const target = map.coordsOf(targetTile);
  let best: number | undefined;
  let bestDistance = Infinity;

  for (const building of economy.buildings.values()) {
    if (building.owner !== playerId || building.type !== BuildingType.Silo) continue;
    const { x, y } = map.coordsOf(building.origin);
    const distance = (x - target.x) ** 2 + (y - target.y) ** 2;
    if (distance >= bestDistance) continue;
    bestDistance = distance;
    best = building.origin;
  }
  return best;
}
