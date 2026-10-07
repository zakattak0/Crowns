import { describe, expect, it } from 'vitest';
import { CountyMap, type CountyInfo } from './CountyMap';
import { MONUMENTS, MonumentId } from './Monuments';
import { RealmSimulation } from './RealmSimulation';
import { Era } from './Technology';

function chainMap(count = 3): CountyMap {
  const counties: CountyInfo[] = [];
  for (let id = 0; id < count; id++) {
    const neighbours: number[] = [];
    if (id > 0) neighbours.push(id - 1);
    if (id < count - 1) neighbours.push(id + 1);
    counties.push({ id, name: `County ${id}`, seatTile: id * 10, tileCount: 300, neighbours, coastal: false });
  }
  const ids = new Uint16Array(count * 10);
  for (let i = 0; i < ids.length; i++) ids[i] = Math.floor(i / 10);
  return new CountyMap(count * 10, 1, ids, counties);
}

function run(sim: RealmSimulation, ticks: number) {
  for (let i = 0; i < ticks; i++) sim.step();
}

const ZIGGURAT = MONUMENTS.find((m) => m.id === MonumentId.GreatZiggurat)!;

describe('raising a wonder', () => {
  it('refuses a wonder in a county with no settlement yet', () => {
    const sim = new RealmSimulation(chainMap(), 1);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    sim.state.kingdoms.get(1)!.gold = 100_000;
    sim.state.kingdoms.get(1)!.resources.research = 10_000;
    sim.state.setOwner(1, 1);

    expect(sim.buildMonument(1, 1, ZIGGURAT.id)).toContain('settlement');
  });

  it('refuses a wonder whose era has not been reached yet', () => {
    const sim = new RealmSimulation(chainMap(), 2);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 100_000;
    kingdom.resources.research = 10_000;

    expect(sim.buildMonument(1, 0, MonumentId.Colossus)).toContain('Classical');
  });

  it('spends gold and research up front, the moment construction begins', () => {
    const sim = new RealmSimulation(chainMap(), 3);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 100_000;
    kingdom.resources.research = 10_000;

    const goldBefore = kingdom.gold;
    const researchBefore = kingdom.resources.research;
    expect(sim.buildMonument(1, 0, ZIGGURAT.id)).toBeUndefined();
    expect(kingdom.gold).toBe(goldBefore - ZIGGURAT.goldCost);
    expect(kingdom.resources.research).toBe(researchBefore - ZIGGURAT.researchCost);
  });

  it('refuses to start a second wonder on top of one already rising in the same county', () => {
    const sim = new RealmSimulation(chainMap(), 4);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 100_000;
    kingdom.resources.research = 10_000;
    kingdom.era = Era.Classical;

    expect(sim.buildMonument(1, 0, ZIGGURAT.id)).toBeUndefined();
    expect(sim.buildMonument(1, 0, MonumentId.Colossus)).toContain('already being raised');
  });

  it('finishes after its full build time, claims the wonder, and applies its bonus', () => {
    const sim = new RealmSimulation(chainMap(), 5);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 100_000;
    kingdom.resources.research = 10_000;

    expect(sim.buildMonument(1, 0, ZIGGURAT.id)).toBeUndefined();
    run(sim, ZIGGURAT.buildTicks - 1);
    expect(kingdom.builtMonuments.has(ZIGGURAT.id)).toBe(false);
    expect(sim.state.county(0)!.monumentBuilt).toBeUndefined();

    run(sim, 2);
    expect(kingdom.builtMonuments.has(ZIGGURAT.id)).toBe(true);
    expect(sim.state.county(0)!.monumentBuilt).toBe(ZIGGURAT.id);
    expect(sim.state.monumentsBuilt.get(ZIGGURAT.id)).toBe(1);
  });

  it('refuses to build a wonder someone has already finished, anywhere', () => {
    const sim = new RealmSimulation(chainMap(5), 6);
    sim.foundKingdom({ id: 1, name: 'First', color: 1, homeCounty: 0 });
    sim.foundKingdom({ id: 2, name: 'Second', color: 2, homeCounty: 4 });
    for (const id of [1, 2]) {
      const kingdom = sim.state.kingdoms.get(id)!;
      kingdom.gold = 100_000;
      kingdom.resources.research = 10_000;
    }

    expect(sim.buildMonument(1, 0, ZIGGURAT.id)).toBeUndefined();
    run(sim, ZIGGURAT.buildTicks);
    expect(sim.state.kingdoms.get(1)!.builtMonuments.has(ZIGGURAT.id)).toBe(true);

    expect(sim.buildMonument(2, 4, ZIGGURAT.id)).toContain('already been raised');
  });

  it('wastes a losing racer\'s work when the other side finishes first', () => {
    const sim = new RealmSimulation(chainMap(5), 7);
    sim.foundKingdom({ id: 1, name: 'First', color: 1, homeCounty: 0 });
    sim.foundKingdom({ id: 2, name: 'Second', color: 2, homeCounty: 4 });
    for (const id of [1, 2]) {
      const kingdom = sim.state.kingdoms.get(id)!;
      kingdom.gold = 100_000;
      kingdom.resources.research = 10_000;
    }

    expect(sim.buildMonument(1, 0, ZIGGURAT.id)).toBeUndefined();
    run(sim, 10);
    expect(sim.buildMonument(2, 4, ZIGGURAT.id)).toBeUndefined();

    run(sim, ZIGGURAT.buildTicks);
    // The first kingdom, having started earlier, finishes and claims it.
    expect(sim.state.kingdoms.get(1)!.builtMonuments.has(ZIGGURAT.id)).toBe(true);
    expect(sim.state.kingdoms.get(2)!.builtMonuments.has(ZIGGURAT.id)).toBe(false);
    // The second kingdom's own county never got the wonder either.
    expect(sim.state.county(4)!.monumentBuilt).toBeUndefined();
  });

  it('abandons construction outright if the county it rises in is lost', () => {
    const sim = new RealmSimulation(chainMap(), 8);
    sim.foundKingdom({ id: 1, name: 'Founders', color: 1, homeCounty: 0 });
    const kingdom = sim.state.kingdoms.get(1)!;
    kingdom.gold = 100_000;
    kingdom.resources.research = 10_000;

    expect(sim.buildMonument(1, 0, ZIGGURAT.id)).toBeUndefined();
    sim.state.setOwner(0, 2); // conquered out from under the project
    run(sim, ZIGGURAT.buildTicks + 5);
    expect(kingdom.builtMonuments.has(ZIGGURAT.id)).toBe(false);
  });
});
