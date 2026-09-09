export const BuildingType = {
  Farm: 'farm',
  Factory: 'factory',
  City: 'city',
  Port: 'port',
  Silo: 'silo',
} as const;
export type BuildingType = (typeof BuildingType)[keyof typeof BuildingType];

export interface BuildingDefinition {
  type: BuildingType;
  displayName: string;
  icon: string;
  baseGoldCost: number;
  description: string;
  /** Half-width of the building's square footprint: 1 => 3x3 tiles. */
  footprintRadius: number;
  /** Port-style buildings must touch water. */
  requiresCoast: boolean;
  /** Cities carry a player-chosen name shown on the map. */
  nameable: boolean;
}

export const BUILDING_DEFINITIONS: Record<BuildingType, BuildingDefinition> = {
  farm: {
    type: 'farm',
    displayName: 'Farm',
    icon: '🌾',
    baseGoldCost: 80,
    description: 'Grows food. Your population starves without enough of it',
    footprintRadius: 2,
    requiresCoast: false,
    nameable: false,
  },
  factory: {
    type: 'factory',
    displayName: 'Factory',
    icon: '🏭',
    baseGoldCost: 230,
    description: 'Makes supplies, and lays rail to nearby cities, ports and factories',
    footprintRadius: 3,
    requiresCoast: false,
    nameable: false,
  },
  city: {
    type: 'city',
    displayName: 'City',
    icon: '🏙️',
    baseGoldCost: 240,
    description: 'Raises your population cap sharply and collects taxes',
    footprintRadius: 3,
    requiresCoast: false,
    nameable: true,
  },
  port: {
    type: 'port',
    displayName: 'Port',
    icon: '⚓',
    baseGoldCost: 190,
    description: 'Sends trade ships to other ports, and exports surplus. Coastal only',
    footprintRadius: 3,
    requiresCoast: true,
    nameable: false,
  },
  silo: {
    type: 'silo',
    displayName: 'Silo',
    icon: '🚀',
    baseGoldCost: 380,
    description: 'Unlocks nuclear strikes',
    footprintRadius: 3,
    requiresCoast: false,
    nameable: false,
  },
};

/**
 * Each additional building of a type costs more, so gold has a real sink and
 * spam is self-limiting. Gentle, because buildings are large enough now that
 * space is its own limit -- the price shouldn't also run away.
 */
export const COST_ESCALATION_PER_BUILDING = 0.45;

export function buildingCost(type: BuildingType, existingCount: number): number {
  return Math.round(BUILDING_DEFINITIONS[type].baseGoldCost * (1 + COST_ESCALATION_PER_BUILDING * existingCount));
}

/** Clear tiles required between the edges of two buildings, on top of their footprints. */
export const BUILDING_EDGE_GAP = 1;

/** How far past its own footprint a port will look for water. */
export const COAST_SEARCH_RADIUS = 2;

/**
 * How far from a port's centre its shipping can reach open water. A port is
 * allowed to sit this far inland, so anything routing ships must look at
 * least this far out or it will conclude the harbour has no sea.
 */
export const HARBOUR_REACH = BUILDING_DEFINITIONS.port.footprintRadius + COAST_SEARCH_RADIUS;
