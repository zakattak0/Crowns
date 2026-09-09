import { isLand, type TileMap } from './TileMap';

/** Spirals outward in square rings from (startX, startY) to find the nearest land tile. */
export function findSpawnTile(map: TileMap, startX: number, startY: number): number {
  if (map.isInBounds(startX, startY) && isLand(map.terrainAt(startX, startY))) {
    return map.index(startX, startY);
  }

  const maxRadius = Math.max(map.width, map.height);
  for (let radius = 1; radius <= maxRadius; radius++) {
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue; // ring perimeter only
        const x = startX + dx;
        const y = startY + dy;
        if (!map.isInBounds(x, y)) continue;
        if (isLand(map.terrainAt(x, y))) return map.index(x, y);
      }
    }
  }
  throw new Error('findSpawnTile: no land tile found on this map');
}

/**
 * Picks spawn tiles for AI nations that are spread out across the map and
 * away from the player, so a 20-nation lobby doesn't pile everyone into one
 * corner. Uses a deterministic jittered grid over the map's land.
 */
export function pickSpreadSpawnTiles(
  map: TileMap,
  count: number,
  avoid: number[],
  random: () => number,
  minSeparation = 12,
): number[] {
  const chosen: number[] = [];
  const taken = [...avoid];

  const farEnough = (tile: number, separation: number) => {
    const { x, y } = map.coordsOf(tile);
    return taken.every((other) => {
      const o = map.coordsOf(other);
      return Math.hypot(x - o.x, y - o.y) >= separation;
    });
  };

  // Relax the separation requirement if the map is too cramped to honor it,
  // so a 20-nation lobby on a small map still gets everyone a spawn.
  for (let separation = minSeparation; chosen.length < count && separation >= 1; separation = Math.floor(separation / 2)) {
    const maxAttempts = count * 400;
    for (let attempt = 0; attempt < maxAttempts && chosen.length < count; attempt++) {
      const x = Math.floor(random() * map.width);
      const y = Math.floor(random() * map.height);
      if (!map.isInBounds(x, y)) continue;
      const tile = map.index(x, y);
      if (!isLand(map.terrain[tile])) continue;
      if (!farEnough(tile, separation)) continue;
      chosen.push(tile);
      taken.push(tile);
    }
  }

  return chosen;
}
