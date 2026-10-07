import { describe, expect, it } from 'vitest';
import { loadCompiledCounties } from './loadCompiledCounties';
import { RealmSimulation } from './RealmSimulation';


describe('a full game on the real map', () => {
  it('rival crowns settle, muster, declare war and take counties off each other', () => {
    const map = loadCompiledCounties('europe-small');
    const sim = new RealmSimulation(map, 99);

    const spread = [...map.counties].sort((a, b) => a.seatTile - b.seatTile);
    const homes = [0, 1, 2, 3, 4, 5].map((i) => spread[Math.floor((spread.length * (i + 0.5)) / 6)].id);
    sim.foundKingdom({ id: 1, name: 'You', color: 1, homeCounty: homes[0] });
    for (let i = 1; i < 6; i++) {
      sim.foundAIKingdom({ id: i + 1, name: `AI${i}`, color: i, homeCounty: homes[i], seed: i * 733 });
    }

    let battles = 0;
    let conquests = 0;
    let wars = 0;
    for (let i = 0; i < 9000; i++) {
      for (const update of sim.step()) {
        if (update.type === 'battle-fought') battles++;
        if (update.type === 'county-owner-changed') conquests++;
        if (update.type === 'diplomacy-changed' && update.event === 'declared') wars++;
      }
    }

    const held = [...sim.state.kingdoms.values()];
    const settled = [...sim.state.counties.values()].filter((c) => c.settlement).length;
    const castles = [...sim.state.counties.values()].filter((c) => c.castle?.garrison).length;
    console.log(
      `wars=${wars} battles=${battles} conquests=${conquests} settled=${settled} castles=${castles} ` +
        `wonders=${sim.state.monumentsBuilt.size}\n` +
        `  ${held.map((k) => `${k.name}:${k.countyCount}c ${Math.round(k.gold)}g era=${k.era} wonders=[${[...k.builtMonuments].join(',')}]`).join('\n  ')}`,
    );

    // The AI crowns run the whole world on their own.
    expect(held.reduce((sum, k) => sum + k.countyCount, 0)).toBeGreaterThan(20);
    expect(settled).toBeGreaterThan(20);
    expect(conquests).toBeGreaterThan(15);
    expect(wars).toBeGreaterThan(0);
    expect(battles).toBeGreaterThan(0);
    expect(castles).toBeGreaterThan(0);

    // The tech race actually runs on its own too — some crown has moved past
    // Ancient, and at least one has something researched.
    expect(held.some((k) => k.era !== 'ancient')).toBe(true);
    expect(held.some((k) => k.researchedTechs.size > 0)).toBe(true);

    // And a crown with the treasury to spare races for a wonder.
    expect(sim.state.monumentsBuilt.size).toBeGreaterThan(0);
  }, 20_000); // a 9000-tick, 6-kingdom game is real work — generous headroom against a loaded machine, not a hang
});
