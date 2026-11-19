import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { RealmSimulation } from './RealmSimulation';

/** A chain 0…11: Aldoria at 0, Baronia at 3 — each far short of dominating it. */
function chain(): RealmSimulation {
  const count = 12;
  const counties: CountyInfo[] = [];
  for (let id = 0; id < count; id++) {
    const neighbours = [id - 1, id + 1].filter((n) => n >= 0 && n < count);
    counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false });
  }
  const ids = new Uint16Array(count * 10);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  const sim = new RealmSimulation(new CountyMap(count * 10, 1, ids, counties), 42);
  sim.foundKingdom({ id: 1, name: 'Aldoria', color: 1, homeCounty: 0 });
  sim.foundKingdom({ id: 2, name: 'Baronia', color: 2, homeCounty: 3 });
  // Baronia's own land, so the two crowns stand side by side.
  return sim;
}

describe('the end of the reign', () => {
  it('reports every crown’s standing: the victor’s conquests and the fallen’s fate', () => {
    const sim = chain();
    sim.state.setOwner(1, 1);
    sim.state.setOwner(2, 2);
    sim.declareWar(2, 1);
    sim.armies.raise(1, 0, 40); // a few defenders, so there's a fight to record
    sim.armies.raise(2, 0, 800);

    let over;
    for (let i = 0; i < 400 && !over; i++) {
      over = sim.step().find((u) => u.type === 'game-over');
    }
    expect(over?.type).toBe('game-over');
    if (over?.type !== 'game-over') return;

    expect(over.winnerId).toBe(2);
    expect(over.tick).toBeGreaterThan(0);
    expect(over.standings.map((s) => s.playerId).sort()).toEqual([1, 2]);
    const victor = over.standings.find((s) => s.playerId === 2)!;
    const fallen = over.standings.find((s) => s.playerId === 1)!;

    expect(victor.counties).toBe(4);
    expect(victor.peakCounties).toBe(4);
    expect(victor.conquered).toBe(2); // the village, then the open county surrendered with it
    expect(victor.menKilled).toBeGreaterThan(0);
    expect(fallen.lost).toBe(2);
    expect(fallen.menLost).toBeCloseTo(victor.menKilled, 5);
    expect(fallen.counties).toBe(0);
    expect(fallen.peakCounties).toBe(2);
    expect(fallen.fellAt).toBeGreaterThan(0);
    expect(victor.fellAt).toBeUndefined();
  });
});
