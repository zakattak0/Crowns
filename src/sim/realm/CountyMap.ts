/** Marks tiles that belong to no county — water, and anything unassigned. */
export const NO_COUNTY = 0xffff;

/** What most of a county's own ground actually is — see `MARCH_TERRAIN_MULTIPLIER` in Armies.ts for what Mountain costs a marching host. */
export const CountyTerrain = { Plains: 'plains', Highland: 'highland', Mountain: 'mountain' } as const;
export type CountyTerrain = (typeof CountyTerrain)[keyof typeof CountyTerrain];

/** A farming bonus tied to real fertile ground — see `RESOURCE_GROWTH_BONUS` in RealmEconomy.ts. */
export const CountyResource = { Wheat: 'wheat' } as const;
export type CountyResource = (typeof CountyResource)[keyof typeof CountyResource];

export interface CountyInfo {
  id: number;
  name: string;
  /** Tile the county's settlement and army marker sit on. */
  seatTile: number;
  tileCount: number;
  /** Counties sharing a land border. */
  neighbours: number[];
  coastal: boolean;
  /** Counties across a narrow strait, reachable by sea but not by road. */
  seaLinks?: number[];
  /** Absent on maps generated before terrain existed, or in tests — treated as Plains. */
  terrain?: CountyTerrain;
  resource?: CountyResource;
}

/** A named strait, with the shores at each end so the map can draw it. */
export interface SeaCrossing {
  a: number;
  b: number;
  fromTile: number;
  toTile: number;
}

/**
 * A route around a Mountain county rather than through it — see
 * `CountyMap`'s constructor, which drops every link touching a Mountain
 * county from the graph armies actually march on. Without this, a range
 * placed across the only land bridge between two regions would wall one off
 * from the other for good.
 */
export interface MountainPass {
  a: number;
  b: number;
}

function passKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/**
 * The political geography of a map: which county each tile belongs to, and
 * how the counties join up. Territory is owned by the county, never by the
 * tile, so a border moves in whole provinces and the map stays readable.
 */
export class CountyMap {
  readonly width: number;
  readonly height: number;
  /** Tile -> county id. */
  readonly ids: Uint16Array;
  readonly counties: CountyInfo[];
  readonly crossings: SeaCrossing[];
  private readonly byId = new Map<number, CountyInfo>();
  /** Every county a county can reach, by road or by sea. */
  private readonly links = new Map<number, number[]>();
  /** Mountain passes, keyed either way round — see `passKey`. */
  private readonly passes = new Set<string>();

  constructor(
    width: number,
    height: number,
    ids: Uint16Array,
    counties: CountyInfo[],
    crossings: SeaCrossing[] = [],
    mountainPasses: MountainPass[] = [],
  ) {
    this.width = width;
    this.height = height;
    this.ids = ids;
    this.counties = counties;
    this.crossings = crossings;
    for (const county of counties) this.byId.set(county.id, county);

    // Mountains are a wall, not slow going: a county's own roads and sea
    // links never reach a Mountain county, and a Mountain county has none of
    // its own either — nobody marches into one, settles one, or starts
    // there. A pass is the one exception, a deliberate shortcut straight
    // between the two counties either side of a range so the mountains
    // narrow the map instead of cutting a piece of it off entirely.
    const isMountain = (id: number) => this.byId.get(id)?.terrain === CountyTerrain.Mountain;
    for (const county of counties) {
      const open = isMountain(county.id)
        ? []
        : [...county.neighbours, ...(county.seaLinks ?? [])].filter((id) => !isMountain(id));
      this.links.set(county.id, open);
    }
    for (const pass of mountainPasses) {
      this.links.get(pass.a)?.push(pass.b);
      this.links.get(pass.b)?.push(pass.a);
      this.passes.add(passKey(pass.a, pass.b));
    }
  }

  /** Whether getting from one to the other means crossing a mountain pass. */
  isMountainPass(a: number, b: number): boolean {
    return this.passes.has(passKey(a, b));
  }

  countyAt(tile: number): number {
    return this.ids[tile] ?? NO_COUNTY;
  }

  /** County under a map position, or undefined for sea. */
  countyAtPoint(x: number, y: number): number | undefined {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return undefined;
    const id = this.ids[y * this.width + x];
    return id === NO_COUNTY ? undefined : id;
  }

  info(id: number): CountyInfo | undefined {
    return this.byId.get(id);
  }

  get count(): number {
    return this.counties.length;
  }

  /**
   * Everywhere an army can go from here in one march: counties sharing a
   * border, and counties across a strait narrow enough to row. Movement asks
   * this rather than `neighbours`, so a sea crossing is a real road on the
   * map rather than a special case bolted onto the rules.
   */
  connections(id: number): readonly number[] {
    return this.links.get(id) ?? [];
  }

  areNeighbours(a: number, b: number): boolean {
    return this.links.get(a)?.includes(b) ?? false;
  }

  /** Whether getting from one to the other means putting to sea. */
  isSeaCrossing(a: number, b: number): boolean {
    return (this.info(a)?.seaLinks ?? []).includes(b);
  }

  /** What most of a county's ground actually is — Plains for anything the map data doesn't say otherwise. */
  terrainOf(id: number): CountyTerrain {
    return this.info(id)?.terrain ?? CountyTerrain.Plains;
  }
}
