/// <reference types="node" />
/**
 * Dev-only check: the terrain of the counties in northern Italy's Po Valley,
 * and of the Alps just north of it, on each Europe map. Run after a terrain
 * change to see the valley stays settleable and the Alps stay mountains.
 *
 *   npx tsx src/dev/po-valley.ts
 */
import { readFileSync } from 'node:fs';
import { loadCompiledCounties } from '../sim/realm/loadCompiledCounties';

const REGIONS = [
  { name: 'Po Valley', minLon: 7.6, maxLon: 12.4, minLat: 44.6, maxLat: 45.8 },
  { name: 'Alps', minLon: 6.5, maxLon: 14.5, minLat: 46.0, maxLat: 47.5 },
];

for (const mapId of ['europe-s', 'europe-m', 'europe-l']) {
  const map = loadCompiledCounties(mapId);
  const { bbox, width, height } = JSON.parse(readFileSync(`public/maps/${mapId}/manifest.json`, 'utf8'));
  const lonOf = (tile: number) => bbox.minLon + ((tile % width) / width) * (bbox.maxLon - bbox.minLon);
  const latOf = (tile: number) => bbox.maxLat - (Math.floor(tile / width) / height) * (bbox.maxLat - bbox.minLat);
  const parts = REGIONS.map((region) => {
    const counties = map.counties.filter((c) => {
      const lon = lonOf(c.seatTile);
      const lat = latOf(c.seatTile);
      return lon >= region.minLon && lon <= region.maxLon && lat >= region.minLat && lat <= region.maxLat;
    });
    const tally = (t: string) => counties.filter((c) => (c.terrain ?? 'plains') === t).length;
    return `${region.name}: ${counties.length} counties (${tally('plains')} plains, ${tally('highland')} highland, ${tally('mountain')} mountain)`;
  });
  console.log(`${mapId}  ${parts.join('  |  ')}`);
}
