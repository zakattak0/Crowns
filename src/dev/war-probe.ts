/// <reference types="node" />
/**
 * Dev-only war probe: what fighting actually looks like as a game goes on —
 * how big hosts get, how lopsided battles are, who wins them and how fast,
 * and how quickly land changes hands. The mid-game "one huge stack tramples
 * everything" problem shows up here as numbers. Never imported by the game.
 *
 *   npx tsx src/dev/war-probe.ts [--map europe-m] [--rivals 5]
 */
import { loadCompiledCounties } from '../sim/realm/loadCompiledCounties';
import { RealmSimulation } from '../sim/realm/RealmSimulation';
import { TICKS_PER_TURN } from '../sim/realm/Turns';

const SEEDS = [99, 7, 1234, 42, 2026, 555];
const argValue = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const mapId = argValue('map') ?? 'europe-m';
const rivals = Number(argValue('rivals') ?? 5);
const MONTHS = 250;
const PHASES = [
  { name: 'early (months 1-60)', from: 0, to: 60 },
  { name: 'mid (61-150)', from: 61, to: 150 },
  { name: 'late (151-250)', from: 151, to: 250 },
];

interface Battle {
  month: number;
  ratio: number; // bigger side's men / smaller side's at the start
  biggerWon: boolean;
  ticks: number;
  winnerLossShare: number; // share of the winner's starting men it lost
}

const battles: Battle[] = [];
const armySizes: Record<number, number[]> = {};
const fieldMen: Record<number, number[]> = {};
const takenByPhase = [0, 0, 0];

for (const seed of SEEDS) {
  const map = loadCompiledCounties(mapId);
  const sim = new RealmSimulation(map, seed);
  const kingdoms = rivals + 1;
  const spread = [...map.counties].filter((c) => c.terrain !== 'mountain').sort((a, b) => a.seatTile - b.seatTile);
  const homes = Array.from({ length: kingdoms }, (_, i) => spread[Math.floor((spread.length * (i + 0.5)) / kingdoms)].id);
  sim.foundKingdom({ id: 1, name: 'Idle', color: 1, homeCounty: homes[0] });
  for (let i = 1; i < kingdoms; i++) sim.foundAIKingdom({ id: i + 1, name: `AI${i}`, color: i, homeCounty: homes[i], seed: seed * 31 + i * 733 });

  // Open battles by county: who started on which side with how many men.
  const open = new Map<number, { start: number; a: number; b: number; aMen: number; bMen: number; lastTick: number }>();
  for (let tick = 1; tick <= MONTHS * TICKS_PER_TURN; tick++) {
    const month = Math.ceil(tick / TICKS_PER_TURN);
    const seen = new Set<number>();
    for (const u of sim.step()) {
      if (u.type === 'battle-fought') {
        seen.add(u.countyId);
        const b = open.get(u.countyId);
        if (!b) open.set(u.countyId, { start: tick, a: u.attacker, b: u.defender, aMen: u.attackerStrength, bMen: u.defenderStrength, lastTick: tick });
        else b.lastTick = tick;
      }
      if (u.type === 'county-owner-changed') {
        const phase = PHASES.findIndex((p) => month >= p.from && month <= p.to);
        if (phase >= 0 && tick > 5) takenByPhase[phase]++;
      }
    }
    for (const [countyId, b] of open) {
      if (seen.has(countyId)) continue;
      open.delete(countyId);
      const aLeft = sim.armies.in(countyId).filter((x) => x.ownerId === b.a).reduce((s, x) => s + x.men, 0);
      const bLeft = sim.armies.in(countyId).filter((x) => x.ownerId === b.b).reduce((s, x) => s + x.men, 0);
      const aWon = aLeft >= bLeft;
      const bigger = b.aMen >= b.bMen ? 'a' : 'b';
      const winnerStart = aWon ? b.aMen : b.bMen;
      const winnerLeft = aWon ? aLeft : bLeft;
      battles.push({
        month,
        ratio: Math.max(b.aMen, b.bMen) / Math.max(1, Math.min(b.aMen, b.bMen)),
        biggerWon: (bigger === 'a') === aWon,
        ticks: b.lastTick - b.start + 1,
        winnerLossShare: winnerStart > 0 ? Math.max(0, 1 - winnerLeft / winnerStart) : 0,
      });
    }
    if (tick % TICKS_PER_TURN === 0 && month % 25 === 0) {
      const ai = sim.armies.all().filter((a) => a.ownerId !== 1);
      (armySizes[month] ??= []).push(...ai.map((a) => a.men));
      for (let id = 2; id <= kingdoms; id++) (fieldMen[month] ??= []).push(ai.filter((a) => a.ownerId === id).reduce((s, a) => s + a.men, 0));
    }
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '—');

console.log(`${mapId}, ${rivals} AI crowns, ${SEEDS.length} games of ${MONTHS} months\n`);
console.log('| Month | Biggest host | Median host | Median men in the field per crown |\n|---|---|---|---|');
for (const month of Object.keys(armySizes).map(Number)) {
  console.log(`| ${month} | ${Math.round(Math.max(...armySizes[month]))} | ${Math.round(median(armySizes[month]))} | ${Math.round(median(fieldMen[month]))} |`);
}
console.log('\n| Phase | Battles | Median size ratio | Lopsided (3:1+) | Bigger side won | Median length (ticks) | Winner\'s median losses | Counties changing hands |\n|---|---|---|---|---|---|---|---|');
PHASES.forEach((phase, i) => {
  const b = battles.filter((x) => x.month >= phase.from && x.month <= phase.to);
  console.log(
    `| ${phase.name} | ${b.length} | ${median(b.map((x) => x.ratio)).toFixed(1)}:1 | ${pct(b.filter((x) => x.ratio >= 3).length, b.length)} | ${pct(b.filter((x) => x.biggerWon).length, b.length)} | ${median(b.map((x) => x.ticks))} | ${pct(median(b.map((x) => x.winnerLossShare)) * 100, 100)} | ${takenByPhase[i]} |`,
  );
});
