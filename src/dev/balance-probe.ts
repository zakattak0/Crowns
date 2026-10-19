/// <reference types="node" />
/**
 * Dev-only balance probe: plays several whole AI-vs-AI games on the real map
 * and averages what happened, so a rules change can be judged by numbers
 * rather than by one lucky or unlucky seed. Nothing in the game imports this
 * file, so it never ends up in the build.
 *
 *   npm run balance-probe                        # print the six-game averages
 *   npm run balance-probe -- --save before.json  # ...and keep them
 *   npm run balance-probe -- --compare before.json  # before/after table
 *
 * Options: --seeds 99,7,1234  --ticks 9000
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadCompiledCounties } from '../sim/realm/loadCompiledCounties';
import { RealmSimulation } from '../sim/realm/RealmSimulation';
import { ERA_ORDER } from '../sim/realm/Technology';

type Metrics = Record<string, number>;

const DEFAULT_SEEDS = [99, 7, 1234, 42, 2026, 555];
const DEFAULT_TICKS = 9000;
const IDLE_KINGDOM = 1;

/** What each metric means, in the order the table prints them. */
const METRICS: Array<[key: string, label: string]> = [
  ['wars', 'Wars declared'],
  ['peaces', 'Peace treaties'],
  ['battles', 'Battles (distinct engagements)'],
  ['battleTicks', 'Ticks spent in battle'],
  ['countyChanges', 'County ownership changes'],
  ['aiCounties', 'Counties held by AI'],
  ['biggestAI', 'Largest AI kingdom (counties)'],
  ['aliveAI', 'AI kingdoms alive (of 5)'],
  ['settled', 'Settlements on the map'],
  ['avgEra', 'Average AI era (0 = Ancient, 3 = Renaissance)'],
  ['wonders', 'Wonders built'],
  ['menInField', 'AI men in the field at the end'],
];

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function playGame(seed: number, ticks: number): Metrics {
  const map = loadCompiledCounties('europe-small');
  const sim = new RealmSimulation(map, seed);
  const spread = [...map.counties].sort((a, b) => a.seatTile - b.seatTile);
  const homes = [0, 1, 2, 3, 4, 5].map((i) => spread[Math.floor((spread.length * (i + 0.5)) / 6)].id);
  // One passive crown that never acts, standing in for the player's seat.
  sim.foundKingdom({ id: IDLE_KINGDOM, name: 'Idle', color: 1, homeCounty: homes[0] });
  for (let i = 1; i < 6; i++) {
    sim.foundAIKingdom({ id: i + 1, name: `AI${i}`, color: i, homeCounty: homes[i], seed: seed * 31 + i * 733 });
  }

  let wars = 0;
  let peaces = 0;
  let battles = 0;
  let battleTicks = 0;
  let countyChanges = 0;
  let fightingLastTick = new Set<number>();
  for (let t = 0; t < ticks; t++) {
    const fighting = new Set<number>();
    for (const update of sim.step()) {
      if (update.type === 'battle-fought') {
        battleTicks++;
        fighting.add(update.countyId);
        if (!fightingLastTick.has(update.countyId)) battles++;
      }
      if (update.type === 'county-owner-changed') countyChanges++;
      if (update.type === 'diplomacy-changed' && update.event === 'declared') wars++;
      if (update.type === 'diplomacy-changed' && update.event !== 'declared') peaces++;
    }
    fightingLastTick = fighting;
  }

  const ai = [...sim.state.kingdoms.values()].filter((k) => k.id !== IDLE_KINGDOM);
  const counties = ai.map((k) => k.countyCount);
  return {
    wars,
    peaces,
    battles,
    battleTicks,
    countyChanges,
    aiCounties: counties.reduce((a, b) => a + b, 0),
    biggestAI: Math.max(...counties),
    aliveAI: counties.filter((c) => c > 0).length,
    settled: [...sim.state.counties.values()].filter((c) => c.settlement).length,
    avgEra: ai.reduce((sum, k) => sum + ERA_ORDER.indexOf(k.era), 0) / ai.length,
    wonders: sim.state.monumentsBuilt.size,
    menInField: sim.armies.all().filter((a) => a.ownerId !== IDLE_KINGDOM).reduce((sum, a) => sum + a.men, 0),
  };
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toString() : (Math.round(n * 10) / 10).toString());

const seeds = argValue('seeds')?.split(',').map(Number) ?? DEFAULT_SEEDS;
const ticks = Number(argValue('ticks') ?? DEFAULT_TICKS);
const rows = seeds.map((seed) => playGame(seed, ticks));
const mean: Metrics = Object.fromEntries(
  METRICS.map(([key]) => [key, rows.reduce((sum, row) => sum + row[key], 0) / rows.length]),
);

console.log(`${seeds.length} games, ${ticks} ticks each, seeds ${seeds.join(', ')}`);
for (let i = 0; i < rows.length; i++) {
  console.log(`  seed ${seeds[i]}: ${METRICS.map(([key]) => `${key}=${fmt(rows[i][key])}`).join(' ')}`);
}

const compareFile = argValue('compare');
if (compareFile) {
  const before = JSON.parse(readFileSync(compareFile, 'utf-8')) as { mean: Metrics };
  console.log(`\n| Metric | Before | After | Change |\n|---|---|---|---|`);
  for (const [key, label] of METRICS) {
    const b = before.mean[key];
    const a = mean[key];
    const change = b === 0 ? '—' : `${a >= b ? '+' : ''}${Math.round(((a - b) / b) * 100)}%`;
    console.log(`| ${label} | ${fmt(b)} | ${fmt(a)} | ${change} |`);
  }
} else {
  console.log(`\nAverages:`);
  for (const [key, label] of METRICS) console.log(`  ${label}: ${fmt(mean[key])}`);
}

const saveFile = argValue('save');
if (saveFile) {
  writeFileSync(saveFile, JSON.stringify({ seeds, ticks, mean, rows }, null, 2));
  console.log(`\nSaved to ${saveFile}`);
}
