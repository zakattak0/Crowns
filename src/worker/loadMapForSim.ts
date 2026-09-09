import { TileMap } from '../sim/TileMap';

interface MapManifestLite {
  width: number;
  height: number;
}

/**
 * The sim layer stays IO-free by design; the worker is the boundary that's
 * allowed side effects, so it does the fetching and hands the sim a plain
 * TileMap.
 */
export async function loadMapForSim(mapId: string): Promise<TileMap> {
  const base = `/maps/${mapId}`;
  const [manifest, terrainBuffer] = await Promise.all([
    fetch(`${base}/manifest.json`).then((r) => r.json() as Promise<MapManifestLite>),
    fetch(`${base}/map.bin`).then((r) => r.arrayBuffer()),
  ]);
  return new TileMap(manifest.width, manifest.height, new Uint8Array(terrainBuffer));
}
