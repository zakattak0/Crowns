/// <reference types="node" />
/**
 * Dev-only map audit: prints the shape of a compiled county map — terrain
 * mix, county sizes, how connected it is, and where the chokepoints are —
 * so map changes can be judged by numbers. Never imported by the game.
 *
 *   npx tsx src/dev/map-audit.ts [mapId]
 */
import { loadCompiledCounties } from '../sim/realm/loadCompiledCounties';

const mapId = process.argv[2] ?? 'europe-m';
const map = loadCompiledCounties(mapId);
const counties = map.counties;

const count = (pred: (c: (typeof counties)[number]) => boolean) => counties.filter(pred).length;
const pct = (n: number) => `${n} (${Math.round((n / counties.length) * 100)}%)`;
const quantiles = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return `min ${s[0]}  p10 ${q(0.1)}  median ${q(0.5)}  p90 ${q(0.9)}  max ${s[s.length - 1]}`;
};

console.log(`${mapId}: ${counties.length} counties, ${map.crossings.length} straits`);
console.log(`terrain: plains ${pct(count((c) => (c.terrain ?? 'plains') === 'plains'))}, highland ${pct(count((c) => c.terrain === 'highland'))}, mountain ${pct(count((c) => c.terrain === 'mountain'))}`);
console.log(`resources: ${[...new Set(counties.map((c) => c.resource).filter(Boolean))].map((r) => `${r} ${count((c) => c.resource === r)}`).join(', ') || 'none'}`);
console.log(`coastal: ${pct(count((c) => c.coastal))}`);
console.log(`size (tiles): ${quantiles(counties.map((c) => c.tileCount))}`);
const passable = counties.filter((c) => c.terrain !== 'mountain');
const degree = passable.map((c) => map.connections(c.id).filter((n) => map.info(n)!.terrain !== 'mountain').length);
console.log(`connections per passable county: ${quantiles(degree)}; dead ends ${degree.filter((d) => d === 1).length}`);

// Articulation points over passable ground: counties whose loss splits the map.
const ids = passable.map((c) => c.id);
const disc = new Map<number, number>();
const low = new Map<number, number>();
const cut = new Set<number>();
let time = 0;
const ok = (id: number) => map.info(id)!.terrain !== 'mountain';
function dfs(u: number, parent: number) {
  disc.set(u, time);
  low.set(u, time++);
  let children = 0;
  for (const v of map.connections(u)) {
    if (!ok(v)) continue;
    if (!disc.has(v)) {
      children++;
      dfs(v, u);
      low.set(u, Math.min(low.get(u)!, low.get(v)!));
      if (parent !== -1 && low.get(v)! >= disc.get(u)!) cut.add(u);
    } else if (v !== parent) low.set(u, Math.min(low.get(u)!, disc.get(v)!));
  }
  if (parent === -1 && children > 1) cut.add(u);
}
for (const id of ids) if (!disc.has(id)) dfs(id, -1);
console.log(`chokepoint counties (losing one splits the map): ${cut.size}`);

// Start fairness, using the same seating rule the game uses for rivals
// (see seatRivals and RealmSession.begin).
import { countyTravelTicks } from '../sim/realm/CountyPath';
import { seatQuality, seatRivals } from '../sim/realm/Seating';
import { TICKS_PER_TURN } from '../sim/realm/Turns';

const rivalCount = Number(process.argv[3] ?? 6);
const nearestRival = (seat: number, others: number[]) => {
  const travel = countyTravelTicks(map, seat, { passable: ok });
  return Math.min(...others.filter((o) => o !== seat).map((o) => (travel.get(o) ?? Infinity) / TICKS_PER_TURN));
};

let seats = 0;
const rivalSpreads: number[] = [];
const spreads: number[] = [];
const wheatSpreads: number[] = [];
const rivalGaps: number[] = [];
const plainsHomes = passable.filter((c) => c.terrain !== 'highland');
for (let i = 0; i < 40; i++) {
  const home = plainsHomes[Math.floor((i * plainsHomes.length) / 40)].id;
  const rivals = seatRivals(map, home, rivalCount);
  const all = [home, ...rivals];
  const q = all.map((s) => seatQuality(map, s));
  seats += rivals.length;
  const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
  rivalSpreads.push(spread(q.slice(1).map((x) => x.land)));
  spreads.push(spread(q.map((x) => x.land)));
  wheatSpreads.push(spread(q.slice(1).map((x) => x.wheat)));
  rivalGaps.push(...all.map((s) => nearestRival(s, all)).filter(Number.isFinite).map((t) => Math.round(t * 10) / 10));
}
console.log(`\nstart fairness over 40 games of ${rivalCount} rivals (${seats} rival seats):`);
console.log(`  land within 3 months of a seat, best minus worst rival: ${quantiles(rivalSpreads)}`);
console.log(`  the same, counting the player's own seat: ${quantiles(spreads)}`);
console.log(`  wheat within 3 months, best minus worst rival: ${quantiles(wheatSpreads)}`);
console.log(`  months' march to the nearest other seat: ${quantiles(rivalGaps)}`);
