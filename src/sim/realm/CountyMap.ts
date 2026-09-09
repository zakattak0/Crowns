/** Marks tiles that belong to no county — water, and anything unassigned. */
export const NO_COUNTY = 0xffff;

export interface CountyInfo {
  id: number;
  name: string;
  /** Tile the county's settlement and army marker sit on. */
  seatTile: number;
  tileCount: number;
  /** Counties sharing a land border — the only places an army can march to. */
  neighbours: number[];
  coastal: boolean;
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
  private readonly byId = new Map<number, CountyInfo>();

  constructor(width: number, height: number, ids: Uint16Array, counties: CountyInfo[]) {
    this.width = width;
    this.height = height;
    this.ids = ids;
    this.counties = counties;
    for (const county of counties) this.byId.set(county.id, county);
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

  areNeighbours(a: number, b: number): boolean {
    return this.info(a)?.neighbours.includes(b) ?? false;
  }
}
