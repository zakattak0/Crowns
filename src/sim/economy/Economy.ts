import type { PlayerId } from '../Game';
import { isLand, type TileMap } from '../TileMap';
import { BUILDING_DEFINITIONS, BUILDING_EDGE_GAP, BuildingType, COAST_SEARCH_RADIUS } from './BuildingType';

export interface BuildingInstance {
  /** The tile the building is centered on. */
  origin: number;
  type: BuildingType;
  owner: PlayerId;
  /** Player-chosen label, for nameable buildings (Cities). */
  name?: string;
}

export interface EconomyResources {
  gold: number;
  food: number;
  supplies: number;
}

/**
 * Per-tick production. Each building carries a lot, on purpose: demand scales
 * with population and population scales with territory, so modest per-building
 * output meant a large empire needed dozens of farms and ran out of *room*
 * before it ran out of gold. A handful of high-output buildings keeps space a
 * constraint only where it should be -- on genuinely small nations.
 */
export const FARM_FOOD_PER_TICK = 12;
export const FACTORY_SUPPLIES_PER_TICK = 8;
const CITY_TAX_GOLD = 0.35;

/** Per-tick consumption, per head. */
export const FOOD_PER_POPULATION = 0.0016;
export const SUPPLIES_PER_TROOP = 0.0011;

/** Fraction lost per tick when a need goes unmet. */
const STARVATION_RATE = 0.008;
const DESERTION_RATE = 0.012;

/** A Port exports whatever surplus is left after everyone is fed and supplied. */
const PORT_EXPORT_PER_TICK = 2.2;
/**
 * Deliberately modest. Farms out-produce what a nation eats by a wide margin,
 * so a port always has a full hold to sell -- priced richly it would out-earn
 * the entire working population and undo the gold squeeze.
 */
const GOLD_PER_EXPORTED_UNIT = 0.12;

/**
 * Gold from workers has diminishing returns rather than scaling straight with
 * headcount. A linear rate meant a big empire's treasury grew as fast as its
 * population and gold simply stopped being a decision; the exponent keeps the
 * early game solvent while stopping late-game income running away.
 */
const GOLD_PER_WORKER_UNIT = 0.011;
const GOLD_WORKER_EXPONENT = 0.56;

export function goldFromWorkers(workers: number): number {
  return Math.pow(Math.max(0, workers), GOLD_WORKER_EXPONENT) * GOLD_PER_WORKER_UNIT;
}

/** Extra population headroom each City provides, on top of territory. */
export const POPULATION_PER_CITY = 1600;

export type PlacementRefusal = 'occupied' | 'not-owned' | 'needs-coast' | 'off-map';

/** How many of each building a player owns. Drives price escalation, so the HUD needs all of it. */
export type BuildingCounts = Record<BuildingType, number>;

export interface UpkeepOutcome {
  resources: EconomyResources;
  /** True when food ran out and population is starving off. */
  foodShortage: boolean;
  /** True when supplies ran out and troops are deserting. */
  supplyShortage: boolean;
}

export class Economy {
  /** Keyed by the building's origin tile. */
  readonly buildings = new Map<number, BuildingInstance>();
  /** Every tile covered by any building's footprint -> that building's origin. */
  private readonly occupied = new Map<number, number>();

  place(map: TileMap, origin: number, type: BuildingType, owner: PlayerId, name?: string): void {
    this.buildings.set(origin, { origin, type, owner, name });
    for (const tile of footprintTiles(map, origin, BUILDING_DEFINITIONS[type].footprintRadius)) {
      this.occupied.set(tile, origin);
    }
  }

  buildingAt(origin: number): BuildingInstance | undefined {
    return this.buildings.get(origin);
  }

  rename(origin: number, name: string): boolean {
    const building = this.buildings.get(origin);
    if (!building || !BUILDING_DEFINITIONS[building.type].nameable) return false;
    building.name = name;
    return true;
  }

  /** True if any building's footprint covers this tile. */
  isOccupied(tile: number): boolean {
    return this.occupied.has(tile);
  }

  /** Removes whichever building covers this tile, returning its origin. */
  removeCovering(map: TileMap, tile: number): number | undefined {
    const origin = this.occupied.get(tile);
    if (origin === undefined) return undefined;

    const building = this.buildings.get(origin);
    this.buildings.delete(origin);
    if (building) {
      for (const covered of footprintTiles(map, origin, BUILDING_DEFINITIONS[building.type].footprintRadius)) {
        if (this.occupied.get(covered) === origin) this.occupied.delete(covered);
      }
    }
    return origin;
  }

  countOwnedByType(playerId: PlayerId, type: BuildingType): number {
    let count = 0;
    for (const building of this.buildings.values()) {
      if (building.owner === playerId && building.type === type) count++;
    }
    return count;
  }

  /** Every type at once, in a single pass -- the HUD needs all of them to price the build menu. */
  countsByType(playerId: PlayerId): BuildingCounts {
    const counts: BuildingCounts = { farm: 0, factory: 0, city: 0, port: 0, silo: 0 };
    for (const building of this.buildings.values()) {
      if (building.owner === playerId) counts[building.type]++;
    }
    return counts;
  }

  /**
   * Validates a placement: the whole footprint must be on land the player
   * owns, must not touch another building's footprint (plus a gap), and
   * coastal buildings must actually reach water.
   */
  canPlace(
    map: TileMap,
    origin: number,
    type: BuildingType,
    owner: PlayerId,
    ownerOf: (tile: number) => PlayerId,
  ): PlacementRefusal | undefined {
    const definition = BUILDING_DEFINITIONS[type];
    const { x: ox, y: oy } = map.coordsOf(origin);
    const radius = definition.footprintRadius;

    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const x = ox + dx;
        const y = oy + dy;
        if (!map.isInBounds(x, y)) return 'off-map';
        const tile = map.index(x, y);
        if (!isLand(map.terrain[tile])) return 'off-map';
        if (ownerOf(tile) !== owner) return 'not-owned';
      }
    }

    const clearance = radius + BUILDING_EDGE_GAP;
    for (let dy = -clearance; dy <= clearance; dy++) {
      for (let dx = -clearance; dx <= clearance; dx++) {
        const x = ox + dx;
        const y = oy + dy;
        if (!map.isInBounds(x, y)) continue;
        if (this.occupied.has(map.index(x, y))) return 'occupied';
      }
    }

    // Water has to be within reach of the footprint's *edge*, not its centre:
    // a bigger dock doesn't make the sea further away.
    if (definition.requiresCoast && !isNearWater(map, origin, radius + COAST_SEARCH_RADIUS)) return 'needs-coast';
    return undefined;
  }

  /**
   * One tick of production, then upkeep. Farms feed everyone; factories keep
   * the army supplied. Running out of either has teeth -- an empire that
   * outgrows its farmland starves, and an army without supplies deserts --
   * which is what forces you to build an economy rather than only conquer.
   */
  step(playerId: PlayerId, resources: EconomyResources, workers: number, troops: number): UpkeepOutcome {
    const farms = this.countOwnedByType(playerId, BuildingType.Farm);
    const factories = this.countOwnedByType(playerId, BuildingType.Factory);
    const cities = this.countOwnedByType(playerId, BuildingType.City);
    const ports = this.countOwnedByType(playerId, BuildingType.Port);

    let food = resources.food + farms * FARM_FOOD_PER_TICK;
    let supplies = resources.supplies + factories * FACTORY_SUPPLIES_PER_TICK;
    let gold = resources.gold + goldFromWorkers(workers) + cities * CITY_TAX_GOLD;

    const population = Math.max(0, workers) + Math.max(0, troops);
    const foodNeeded = population * FOOD_PER_POPULATION;
    const suppliesNeeded = Math.max(0, troops) * SUPPLIES_PER_TROOP;

    const foodShortage = food < foodNeeded;
    const supplyShortage = supplies < suppliesNeeded;
    food = Math.max(0, food - foodNeeded);
    supplies = Math.max(0, supplies - suppliesNeeded);

    // Ports only export what's genuinely surplus, so trade never starves you.
    if (ports > 0) {
      const exportable = Math.min(ports * PORT_EXPORT_PER_TICK, food + supplies);
      if (exportable > 0) {
        const fromFood = Math.min(food, exportable / 2);
        const fromSupplies = Math.min(supplies, exportable - fromFood);
        food -= fromFood;
        supplies -= fromSupplies;
        gold += (fromFood + fromSupplies) * GOLD_PER_EXPORTED_UNIT;
      }
    }

    return { resources: { gold, food, supplies }, foodShortage, supplyShortage };
  }
}

/** Applies the consequences of unmet needs to a player's population. */
export function applyShortages(
  player: { workers: number; troops: number },
  { foodShortage, supplyShortage }: Pick<UpkeepOutcome, 'foodShortage' | 'supplyShortage'>,
): void {
  if (foodShortage) {
    player.workers = Math.max(0, player.workers * (1 - STARVATION_RATE));
    player.troops = Math.max(0, player.troops * (1 - STARVATION_RATE));
  }
  if (supplyShortage) {
    player.troops = Math.max(0, player.troops * (1 - DESERTION_RATE));
  }
}

function* footprintTiles(map: TileMap, origin: number, radius: number): Generator<number> {
  const { x: ox, y: oy } = map.coordsOf(origin);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = ox + dx;
      const y = oy + dy;
      if (map.isInBounds(x, y)) yield map.index(x, y);
    }
  }
}

function isNearWater(map: TileMap, origin: number, radius: number): boolean {
  const { x: ox, y: oy } = map.coordsOf(origin);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const x = ox + dx;
      const y = oy + dy;
      if (!map.isInBounds(x, y)) continue;
      if (!isLand(map.terrain[map.index(x, y)])) return true;
    }
  }
  return false;
}
