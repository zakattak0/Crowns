import type { PlayerId } from '../Game';
import { isLand, type TileMap } from '../TileMap';
import { BuildingType } from './BuildingType';
import type { Economy } from './Economy';

/** How far a factory will run track to find something worth connecting. */
export const RAIL_RADIUS = 26;

/**
 * What rail connects. Farms are left off deliberately: rail is about
 * concentrating industry and people, and a farm belt shouldn't read as a
 * dense industrial heartland.
 */
const RAIL_CONNECTS: BuildingType[] = [BuildingType.Factory, BuildingType.City, BuildingType.Port];

/**
 * Payoff per link. A connected cluster supports more people and earns more --
 * which is the point: it turns a stretch of map into a heartland worth
 * defending, and worth someone else taking off you.
 */
export const POPULATION_PER_RAIL_LINK = 420;
export const GOLD_PER_RAIL_LINK_PER_TICK = 0.03;

export interface RailLink {
  id: number;
  ownerId: PlayerId;
  fromTile: number;
  toTile: number;
  /** Tiles the track runs through, for drawing and for blast damage. */
  tiles: number[];
}

/**
 * The rail network. Laying a factory wires it to every eligible building in
 * range that shares its owner, so industry clumps into corridors instead of
 * being scattered evenly across a nation's whole territory.
 */
export class Railroads {
  private readonly links: RailLink[] = [];
  private nextId = 1;

  all(): readonly RailLink[] {
    return this.links;
  }

  linkCount(playerId: PlayerId): number {
    let count = 0;
    for (const link of this.links) if (link.ownerId === playerId) count++;
    return count;
  }

  /**
   * Wires a newly placed building into the rail network. Track always runs
   * between a **factory** and something worth serving, so this works from
   * either end: lay a factory and it reaches out to the cities and ports
   * already around it; lay a city next to an existing factory and the factory
   * reaches out to it. Building order stops mattering, which it shouldn't.
   */
  connect(map: TileMap, economy: Economy, origin: number): RailLink[] {
    const placed = economy.buildingAt(origin);
    if (!placed) return [];

    const isFactory = placed.type === BuildingType.Factory;
    // A factory serves anything eligible; anything else is only served by factories.
    if (!isFactory && !RAIL_CONNECTS.includes(placed.type)) return [];

    const from = map.coordsOf(origin);
    const added: RailLink[] = [];

    for (const building of economy.buildings.values()) {
      if (building.origin === origin) continue;
      if (building.owner !== placed.owner) continue;

      const eligible = isFactory ? RAIL_CONNECTS.includes(building.type) : building.type === BuildingType.Factory;
      if (!eligible) continue;

      const to = map.coordsOf(building.origin);
      if (Math.hypot(to.x - from.x, to.y - from.y) > RAIL_RADIUS) continue;
      if (this.isLinked(origin, building.origin)) continue;

      // Track has to run over land the whole way -- no rail across open water.
      const tiles = orthogonalTrack(map, origin, building.origin);
      if (!tiles) continue;

      // The factory is always the "from" end, so a link reads the same however
      // it came to be built.
      const factoryEnd = isFactory ? origin : building.origin;
      const servedEnd = isFactory ? building.origin : origin;

      const link: RailLink = {
        id: this.nextId++,
        ownerId: placed.owner,
        fromTile: factoryEnd,
        toTile: servedEnd,
        tiles,
      };
      this.links.push(link);
      added.push(link);
    }

    return added;
  }

  /** Drops every link touching a building that no longer exists. */
  buildingRemoved(origin: number): RailLink[] {
    const removed: RailLink[] = [];
    for (let i = this.links.length - 1; i >= 0; i--) {
      const link = this.links[i];
      if (link.fromTile !== origin && link.toTile !== origin) continue;
      removed.push(link);
      this.links.splice(i, 1);
    }
    return removed;
  }

  private isLinked(a: number, b: number): boolean {
    return this.links.some(
      (link) => (link.fromTile === a && link.toTile === b) || (link.fromTile === b && link.toTile === a),
    );
  }
}

/**
 * An L-shaped route between two buildings: one straight run, one right-angle
 * turn, one more straight run. Real track is laid in straight sections, and a
 * diagonal staircase of tiles reads as a scribble at this scale rather than
 * as a railway.
 *
 * Both corners are tried -- across then down, or down then across -- and the
 * first that stays on land wins. Nothing is returned if neither does, because
 * rail doesn't cross open water.
 */
function orthogonalTrack(map: TileMap, fromTile: number, toTile: number): number[] | undefined {
  const from = map.coordsOf(fromTile);
  const to = map.coordsOf(toTile);

  return (
    runThroughCorner(map, from, to, { x: to.x, y: from.y }) ?? runThroughCorner(map, from, to, { x: from.x, y: to.y })
  );
}

interface Point {
  x: number;
  y: number;
}

/** Walks from -> corner -> to in straight steps, failing on the first water tile. */
function runThroughCorner(map: TileMap, from: Point, to: Point, corner: Point): number[] | undefined {
  const tiles: number[] = [];

  const walk = (start: Point, end: Point, skipFirst: boolean): boolean => {
    const stepX = Math.sign(end.x - start.x);
    const stepY = Math.sign(end.y - start.y);
    let { x, y } = start;

    for (let guard = 0; guard < 4096; guard++) {
      const first = x === start.x && y === start.y;
      if (!(skipFirst && first)) {
        if (!map.isInBounds(x, y)) return false;
        const tile = map.index(x, y);
        if (!isLand(map.terrain[tile])) return false;
        tiles.push(tile);
      }
      if (x === end.x && y === end.y) return true;
      x += stepX;
      y += stepY;
    }
    return false;
  };

  if (!walk(from, corner, false)) return undefined;
  if (!walk(corner, to, true)) return undefined;
  return tiles;
}
