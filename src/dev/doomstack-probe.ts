/// <reference types="node" />
/**
 * Dev-only: the mid-game "doom stack" test. At month 120 a passive crown is
 * handed one enormous host and sent straight at its nearest rival, a county
 * at a time, for two years — what a player who masses everything into one
 * army and tramples forward actually gets out of it. Never imported by the
 * game.
 *
 *   npx tsx src/dev/doomstack-probe.ts [--men 3000] [--split 3] [--map europe-m]
 *
 * `--split N` fields the same men as N separate hosts, each sent after a
 * different county — the alternative a balanced game should reward.
 */
import { loadCompiledCounties } from '../sim/realm/loadCompiledCounties';
import { RealmSimulation } from '../sim/realm/RealmSimulation';
import { countyDistances } from '../sim/realm/CountyPath';
import { TICKS_PER_TURN } from '../sim/realm/Turns';
import { UNCLAIMED } from '../sim/realm/Realm';

const argValue = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const mapId = argValue('map') ?? 'europe-m';
const MEN = Number(argValue('men') ?? 3000);
const SPLIT = Number(argValue('split') ?? 1);
const START_MONTH = 120;
const CAMPAIGN_MONTHS = 24;
const SEEDS = [99, 7, 1234, 42, 2026, 555];

const rows: Array<{ taken: number; menLeft: number; settlementsTaken: number }> = [];
for (const seed of SEEDS) {
  const map = loadCompiledCounties(mapId);
  const sim = new RealmSimulation(map, seed);
  const spread = [...map.counties].filter((c) => c.terrain !== 'mountain').sort((a, b) => a.seatTile - b.seatTile);
  const homes = [0, 1, 2, 3, 4, 5].map((i) => spread[Math.floor((spread.length * (i + 0.5)) / 6)].id);
  sim.foundKingdom({ id: 1, name: 'Player', color: 1, homeCounty: homes[0] });
  for (let i = 1; i < 6; i++) sim.foundAIKingdom({ id: i + 1, name: `AI${i}`, color: i, homeCounty: homes[i], seed: seed * 31 + i * 733 });
  for (let t = 0; t < START_MONTH * TICKS_PER_TURN; t++) sim.step();

  // The stack (or stacks), and a war on whoever is nearest.
  const hosts = Array.from({ length: SPLIT }, () => sim.armies.raise(1, homes[0], MEN / SPLIT));
  const hops = countyDistances(map, homes[0]);
  const enemyCounties = map.counties.filter((c) => {
    const owner = sim.state.ownerOf(c.id);
    return owner !== UNCLAIMED && owner !== 1;
  });
  const nearest = enemyCounties.sort((a, b) => (hops.get(a.id) ?? 1e9) - (hops.get(b.id) ?? 1e9))[0];
  const enemy = sim.state.ownerOf(nearest.id);
  sim.declareWar(1, enemy);

  let taken = 0;
  let settlementsTaken = 0;
  for (let month = 0; month < CAMPAIGN_MONTHS; month++) {
    // Each month: every host not already taking a county marches on the
    // nearest enemy county no other host of ours is bound for.
    const claimed = new Set<number>();
    for (const host of hosts) {
      const live = sim.armies.get(host.id);
      if (live) claimed.add(live.route[live.route.length - 1] ?? live.countyId);
    }
    for (const host of hosts) {
      const live = sim.armies.get(host.id);
      if (!live || live.marchingTo !== undefined || sim.state.ownerOf(live.countyId) === enemy) continue;
      const from = countyDistances(map, live.countyId, (id) => {
        const owner = sim.state.ownerOf(id);
        return owner === 1 || owner === UNCLAIMED || owner === enemy;
      });
      const target = map.counties
        .filter((c) => sim.state.ownerOf(c.id) === enemy && from.has(c.id) && !claimed.has(c.id))
        .sort((a, b) => from.get(a.id)! - from.get(b.id)!)[0];
      if (!target) continue;
      claimed.add(target.id);
      sim.moveArmy(1, live.id, target.id);
    }
    for (let t = 0; t < TICKS_PER_TURN; t++) {
      for (const u of sim.step()) {
        if (u.type !== 'county-owner-changed' || u.owner !== 1) continue;
        taken++;
        if (sim.state.county(u.countyId)?.settlement) settlementsTaken++;
      }
    }
  }
  const menLeft = hosts.reduce((sum, host) => sum + (sim.armies.get(host.id)?.men ?? 0), 0);
  rows.push({ taken, menLeft: Math.round(menLeft), settlementsTaken });
}

const mean = (key: keyof (typeof rows)[number]) => Math.round((rows.reduce((s, r) => s + r[key], 0) / rows.length) * 10) / 10;
console.log(
  `${mapId}: ${MEN} men as ${SPLIT === 1 ? 'one stack' : `${SPLIT} hosts`}, sent at the nearest rival from month ${START_MONTH} for ${CAMPAIGN_MONTHS} months (${SEEDS.length} games)`,
);
for (const [i, r] of rows.entries()) console.log(`  seed ${SEEDS[i]}: took ${r.taken} counties (${r.settlementsTaken} settlements), ${r.menLeft} men left`);
console.log(`  average: ${mean('taken')} counties, ${mean('settlementsTaken')} settlements, ${mean('menLeft')} of ${MEN} men left`);
