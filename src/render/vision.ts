import { CountyTerrain, type CountyMap } from '../sim/realm/CountyMap';

/**
 * Every county a crown can see from the counties it has eyes in, `radius`
 * borders out. Sight spreads over real borders and short sea crossings.
 * Mountains stand out against the sky — a range bordering anything in view
 * is seen itself — but nothing is seen through or over one, not even by a
 * pass: the land behind a range stays dark until someone goes and looks.
 */
export function visibleFrom(map: CountyMap, sources: Iterable<number>, radius: number): Set<number> {
  const visible = new Set(sources);
  let frontier = [...visible];
  for (let hop = 0; hop < radius; hop++) {
    const next: number[] = [];
    for (const id of frontier) {
      const info = map.info(id);
      for (const neighbour of [...(info?.neighbours ?? []), ...(info?.seaLinks ?? [])]) {
        if (visible.has(neighbour)) continue;
        visible.add(neighbour);
        if (map.terrainOf(neighbour) !== CountyTerrain.Mountain) next.push(neighbour);
      }
    }
    frontier = next;
  }
  // A range just past the last border looked across is still a skyline.
  for (const id of [...visible]) {
    if (map.terrainOf(id) === CountyTerrain.Mountain) continue;
    for (const neighbour of map.info(id)?.neighbours ?? []) {
      if (map.terrainOf(neighbour) === CountyTerrain.Mountain) visible.add(neighbour);
    }
  }
  return visible;
}
