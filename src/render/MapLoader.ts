export interface MapManifest {
  id: string;
  displayName: string;
  description: string;
  format: string;
  width: number;
  height: number;
  bbox: { minLon: number; maxLon: number; minLat: number; maxLat: number };
  projection: string;
  totalTileCount: number;
  landTileCount: number;
  terrainCounts: { plains: number; highland: number; mountain: number };
  mip: { scale: number; width: number; height: number };
  source: string;
  countryNames: string[];
  /** Present on maps carved into counties; absent on the older pixel maps. */
  counties?: Array<{
    id: number;
    name: string;
    seatTile: number;
    tileCount: number;
    neighbours: number[];
    coastal: boolean;
    seaLinks?: number[];
  }>;
  /** Narrow straits an army can cross, with the shores at either end. */
  seaCrossings?: Array<{ a: number; b: number; fromTile: number; toTile: number }>;
  /** Direct links around a Mountain county, so a range never walls off a region entirely. */
  mountainPasses?: Array<{ a: number; b: number }>;
  generatedAt: string;
}

export interface CompiledMap {
  manifest: MapManifest;
  terrain: Uint8Array;
  mip: Uint8Array;
  /** Per-tile county id, when the map has been carved into counties. */
  countyIds?: Uint16Array;
}

/** Fetches a map compiled by `npm run build-maps` from /public/maps/<id>/. */
export async function loadCompiledMap(mapId: string): Promise<CompiledMap> {
  const base = `${import.meta.env.BASE_URL}maps/${mapId}`;
  const [manifest, terrainBuffer, mipBuffer] = await Promise.all([
    fetch(`${base}/manifest.json`).then((r) => r.json() as Promise<MapManifest>),
    fetch(`${base}/map.bin`).then((r) => r.arrayBuffer()),
    fetch(`${base}/mip.bin`).then((r) => r.arrayBuffer()),
  ]);

  // Counties ship as a separate grid, and only for maps that have them.
  let countyIds: Uint16Array | undefined;
  if (manifest.counties) {
    const buffer = await fetch(`${base}/counties.bin`).then((r) => r.arrayBuffer());
    countyIds = new Uint16Array(buffer);
  }

  return {
    manifest,
    terrain: new Uint8Array(terrainBuffer),
    mip: new Uint8Array(mipBuffer),
    countyIds,
  };
}
