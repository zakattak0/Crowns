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
 * Options: --seeds 99,7,1234  --ticks 9000  --map europe-m  --rivals 5
 *          --seating fair|spread (fair, the default, is the game's own rule)
 *          --player ai|idle (who sits in the player's seat: a ruler like the
 *            rest, the default, or a crown that never acts)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { loadCompiledCounties } from '../sim/realm/loadCompiledCounties';
import { RealmSimulation } from '../sim/realm/RealmSimulation';
import { seatRivals } from '../sim/realm/Seating';
import { assessRealm, levyAvailable } from '../sim/realm/RealmEconomy';
import { normalizeComposition, UNIT_TYPES, type Composition } from '../sim/realm/UnitTypes';

type Metrics = Record<string, number>;

const DEFAULT_SEEDS = [99, 7, 1234, 42, 2026, 555];
const DEFAULT_TICKS = 9000;
/** The crown in the player's seat. */
const PLAYER_SEAT = 1;

/** What each metric means, in the order the table prints them. */
const METRICS: Array<[key: string, label: string]> = [
  ['wars', 'Wars declared'],
  ['peaces', 'Peace treaties'],
  ['battles', 'Battles (distinct engagements)'],
  ['battleTicks', 'Ticks spent in battle'],
  ['countyChanges', 'County ownership changes'],
  ['revolts', 'Restless counties that rose in revolt'],
  ['openAt100', 'Open (non-mountain) counties nobody had claimed by month 100'],
  ['aiCounties', 'Counties held by AI'],
  ['biggestAI', 'Largest AI kingdom (counties)'],
  ['smallestAI', 'Smallest surviving AI kingdom (counties)'],
  ['aliveAI', 'AI kingdoms alive'],
  ['settled', 'Settlements on the map'],
  ['villages', 'Villages at the end'],
  ['towns', 'Towns at the end'],
  ['cities', 'Cities at the end'],
  ['firstCity', 'Month the first City was raised'],
  ['infantry', 'Infantry raised (men)'],
  ['archers', 'Archers raised (men)'],
  ['cavalry', 'Cavalry raised (men)'],
  ['siege', 'Catapults raised (men)'],
  ['wonders', 'Wonders built'],
  ['wonder1', 'Month the first wonder was finished'],
  ['wonder3', 'Month the third wonder was finished'],
  ['menInField', 'AI men in the field at the end'],
  ['goldBanked', 'Gold banked per AI at the end'],
  ['gold50', 'Gold banked per AI, month 50'],
  ['gold100', 'Gold banked per AI, month 100'],
  ['gold150', 'Gold banked per AI, month 150'],
  ['gold200', 'Gold banked per AI, month 200'],
  ['income150', 'Gold income per AI per month, month 150'],
  ['endMonth', 'Month the game was won (the last month if nobody won)'],
  ['coronationsStarted', 'Coronations started'],
  ['coronationsStopped', 'Coronations stopped (city taken)'],
  ['coronationWins', 'Games won by coronation'],
  ['dominationWins', 'Games won by domination'],
  ['lastStandingWins', 'Games won as the last crown standing'],
  ['reignWins', 'Games won by holding the most land when the reign ran out'],
  ['undecided', 'Games nobody had won by the last month'],
  ['winnerSeat', 'Seat that won (1 is the player\'s seat; averaged, so read the per-game lines)'],
];

function argValue(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const mapId = argValue('map') ?? 'europe-m';
const rivalCount = Number(argValue('rivals') ?? 5);
const seating = argValue('seating') ?? 'fair';
/**
 * Who plays the player's seat. A crown that never acts hands the land it
 * never claims to whoever sits beside it, which decided most games and made
 * one seat look far stronger than it is — so by default a ruler plays it.
 */
const playerSeat = argValue('player') ?? 'ai';
/** The crown left out of the per-AI figures: the idle one, when there is one. */
const IDLE_KINGDOM = playerSeat === 'idle' ? PLAYER_SEAT : -1;

function playGame(seed: number, ticks: number): Metrics {
  const map = loadCompiledCounties(mapId);
  const sim = new RealmSimulation(map, seed);
  const kingdoms = rivalCount + 1;
  const spread = [...map.counties].filter((c) => c.terrain !== 'mountain').sort((a, b) => a.seatTile - b.seatTile);
  const spaced = Array.from({ length: kingdoms }, (_, i) => spread[Math.floor((spread.length * (i + 0.5)) / kingdoms)].id);
  // The first crown takes the player's place; the rest are seated around it
  // the way the game seats rivals around the player.
  const homes = seating === 'spread' ? spaced : [spaced[0], ...seatRivals(map, spaced[0], rivalCount)];
  if (playerSeat === 'idle') sim.foundKingdom({ id: PLAYER_SEAT, name: 'Idle', color: 1, homeCounty: homes[0] });
  else sim.foundAIKingdom({ id: PLAYER_SEAT, name: 'AI0', color: 0, homeCounty: homes[0], seed: seed * 31 });
  for (let i = 1; i < kingdoms; i++) {
    sim.foundAIKingdom({ id: i + 1, name: `AI${i}`, color: i, homeCounty: homes[i], seed: seed * 31 + i * 733 });
  }

  let wars = 0;
  let peaces = 0;
  let battles = 0;
  let battleTicks = 0;
  let countyChanges = 0;
  let revolts = 0;
  let started = 0;
  let stopped = 0;
  let openAt100 = 0;
  const goldAt: Record<number, number> = {};
  const incomeAt: Record<number, number> = {};
  let outcome: { tick: number; reason: string; winner: number } | undefined;
  let firstCity: number | undefined;
  const wondersDone: number[] = [];

  // Every levy any AI crown calls up, by unit type — read off the order
  // itself, the same way raiseArmy clamps it to the men the land can spare.
  const raised: Record<string, number> = Object.fromEntries(UNIT_TYPES.map((type) => [type, 0]));
  const raiseArmy = sim.raiseArmy.bind(sim);
  sim.raiseArmy = (playerId, countyId, requested) => {
    const wanted = typeof requested === 'number' ? normalizeComposition({}, requested) : normalizeComposition(requested);
    const total = UNIT_TYPES.reduce((sum, type) => sum + wanted[type], 0);
    const scale = total > 0 ? Math.min(1, levyAvailable(sim.state, playerId) / total) : 0;
    const refused = raiseArmy(playerId, countyId, requested);
    if (refused === undefined && playerId !== IDLE_KINGDOM) {
      for (const type of UNIT_TYPES) raised[type] += (wanted as Composition)[type] * scale;
    }
    return refused;
  };

  let fightingLastTick = new Set<number>();
  // A won game stops there: the probe measures matches, not what comes after.
  for (let t = 0; t < ticks && !outcome; t++) {
    const fighting = new Set<number>();
    for (const update of sim.step()) {
      if (update.type === 'battle-fought') {
        battleTicks++;
        fighting.add(update.countyId);
        if (!fightingLastTick.has(update.countyId)) battles++;
      }
      if (update.type === 'county-owner-changed') countyChanges++;
      if (update.type === 'monument-finished') wondersDone.push(t / 36);
      if (update.type === 'game-over' && !outcome) outcome = { tick: t, reason: update.reason, winner: update.winnerId };
      if (update.type === 'notice' && update.message.includes('has risen against your rule')) revolts++;
      if (update.type === 'coronation-changed' && update.active && update.progress === 0) started++;
      if (update.type === 'coronation-changed' && !update.active) stopped++;
      if (update.type === 'diplomacy-changed' && update.event === 'declared') wars++;
      if (update.type === 'diplomacy-changed' && update.event !== 'declared') peaces++;
    }
    fightingLastTick = fighting;
    if (firstCity === undefined && [...sim.state.counties.values()].some((c) => c.settlement?.tier === 'city')) firstCity = t / 36;
    if (t > 0 && t % (50 * 36) === 0) {
      const living = [...sim.state.kingdoms.values()].filter((k) => k.id !== IDLE_KINGDOM && k.countyCount > 0);
      goldAt[t / 36] = living.reduce((sum, k) => sum + k.gold, 0) / Math.max(1, living.length);
      incomeAt[t / 36] = (living.reduce((sum, k) => sum + assessRealm(sim.state, k.id).taxes, 0) / Math.max(1, living.length)) * 36;
    }
    if (t === 100 * 36) {
      openAt100 = [...sim.state.counties.values()].filter((c) => c.owner === -1 && map.info(c.id)?.terrain !== 'mountain').length;
    }
  }

  const tierCount = (tier: string) => [...sim.state.counties.values()].filter((c) => c.settlement?.tier === tier).length;
  const ai = [...sim.state.kingdoms.values()].filter((k) => k.id !== IDLE_KINGDOM);
  const counties = ai.map((k) => k.countyCount);
  return {
    wars,
    peaces,
    battles,
    battleTicks,
    countyChanges,
    revolts,
    openAt100,
    coronationsStarted: started,
    coronationsStopped: stopped,
    aiCounties: counties.reduce((a, b) => a + b, 0),
    biggestAI: Math.max(...counties),
    aliveAI: counties.filter((c) => c > 0).length,
    smallestAI: Math.min(...counties.filter((c) => c > 0)),
    settled: [...sim.state.counties.values()].filter((c) => c.settlement).length,
    villages: tierCount('village'),
    towns: tierCount('town'),
    cities: tierCount('city'),
    firstCity: firstCity ?? NaN,
    wonder1: wondersDone[0] ?? NaN,
    wonder3: wondersDone[2] ?? NaN,
    ...raised,
    wonders: sim.state.monumentsBuilt.size,
    endMonth: Math.round((outcome?.tick ?? ticks) / 36),
    coronationWins: outcome?.reason === 'coronation' ? 1 : 0,
    dominationWins: outcome?.reason === 'domination' ? 1 : 0,
    lastStandingWins: outcome?.reason === 'elimination' ? 1 : 0,
    reignWins: outcome?.reason === 'reign' ? 1 : 0,
    undecided: outcome ? 0 : 1,
    winnerSeat: outcome?.winner ?? NaN,
    // Past a game's end there is nothing to report: NaN, left out of the mean.
    gold50: goldAt[50] ?? NaN,
    gold100: goldAt[100] ?? NaN,
    gold150: goldAt[150] ?? NaN,
    gold200: goldAt[200] ?? NaN,
    income150: incomeAt[150] ?? NaN,
    goldBanked: ai.reduce((sum, k) => sum + k.gold, 0) / ai.length,
    menInField: sim.armies.all().filter((a) => a.ownerId !== IDLE_KINGDOM).reduce((sum, a) => sum + a.men, 0),
  };
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toString() : (Math.round(n * 10) / 10).toString());

const seeds = argValue('seeds')?.split(',').map(Number) ?? DEFAULT_SEEDS;
const ticks = Number(argValue('ticks') ?? DEFAULT_TICKS);
const rows = seeds.map((seed) => playGame(seed, ticks));
// A metric a game never reached (gold at month 200 in a game won at 150)
// is NaN, and left out of the mean rather than counted as zero.
const mean: Metrics = Object.fromEntries(
  METRICS.map(([key]) => {
    const values = rows.map((row) => row[key]).filter((value) => Number.isFinite(value));
    return [key, values.length > 0 ? values.reduce((sum, value) => sum + value, 0) / values.length : NaN];
  }),
);

console.log(`${mapId}, ${rivalCount} AI crowns, ${seating} seating, ${playerSeat === 'idle' ? 'an idle crown' : 'a ruler'} in the player's seat, ${seeds.length} games, ${ticks} ticks each, seeds ${seeds.join(', ')}`);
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

// A fair board gives no seat a standing advantage: one seat winning most
// games means the seating (or the probe) is deciding them, not the play.
const tally = new Map<number, number>();
for (const row of rows) if (Number.isFinite(row.winnerSeat)) tally.set(row.winnerSeat, (tally.get(row.winnerSeat) ?? 0) + 1);
console.log(`\nWins by seat: ${[...tally.entries()].sort((a, b) => a[0] - b[0]).map(([seat, wins]) => `seat ${seat}: ${wins}`).join(', ') || 'none'}`);

const saveFile = argValue('save');
if (saveFile) {
  writeFileSync(saveFile, JSON.stringify({ seeds, ticks, mean, rows }, null, 2));
  console.log(`\nSaved to ${saveFile}`);
}
