import { describe, expect, it } from 'vitest';
import { NEUTRAL } from '../Game';
import { Simulation } from '../Simulation';
import { Terrain, TileMap } from '../TileMap';
import { NUKE_BLAST_RADIUS, NUKE_FALLOUT_RADIUS, NUKE_GOLD_COST } from './Nuke';

/** A map big enough that a full fallout circle fits well inside it. */
function setup(size = 90) {
  const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
  const sim = new Simulation(map);
  sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(10, 10) });
  sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(60, 60) });
  return { map, sim };
}

/** Gives player 1 a silo far from the target, and the gold to fire it. */
function armPlayer(sim: Simulation, map: TileMap, siloTile = map.index(10, 10)) {
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      sim.state.setOwner(map.index((siloTile % map.width) + dx, Math.floor(siloTile / map.width) + dy), 1);
    }
  }
  sim.economy.place(map, siloTile, 'silo', 1);
  sim.state.players.get(1)!.gold = 5000;
  return siloTile;
}

/** Runs until the warhead lands, returning every update produced on the way. */
function flyToImpact(sim: Simulation, maxTicks = 400) {
  const all = [];
  for (let i = 0; i < maxTicks; i++) {
    const updates = sim.step();
    all.push(...updates);
    if (updates.some((u) => u.type === 'nuke-detonated')) break;
  }
  return all;
}

describe('nuclear strikes', () => {
  it('refuses to launch without a silo, and charges nothing', () => {
    const { map, sim } = setup();
    sim.state.players.get(1)!.gold = 5000;

    sim.enqueueNuke(1, map.index(60, 60));
    const updates = sim.step();

    expect(updates.some((u) => u.type === 'nuke-launched')).toBe(false);
    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);
    // Income lands during the tick, so assert nothing was *spent* rather than
    // pinning an exact balance.
    expect(sim.state.players.get(1)!.gold).toBeGreaterThanOrEqual(5000);
  });

  it('refuses to launch without the gold', () => {
    const { map, sim } = setup();
    armPlayer(sim, map);
    sim.state.players.get(1)!.gold = NUKE_GOLD_COST - 1;

    sim.enqueueNuke(1, map.index(60, 60));
    const updates = sim.step();
    expect(updates.some((u) => u.type === 'nuke-launched')).toBe(false);
    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);
  });

  it('puts a missile in the air that takes real time to arrive', () => {
    const { map, sim } = setup();
    armPlayer(sim, map);

    sim.enqueueNuke(1, map.index(60, 60));
    const launchTick = sim.step();
    const launched = launchTick.find((u) => u.type === 'nuke-launched');
    expect(launched?.type === 'nuke-launched' && launched.flightTicks).toBeGreaterThan(10);
    // Nothing has been destroyed yet -- the warhead is still flying.
    expect(launchTick.some((u) => u.type === 'nuke-detonated')).toBe(false);

    let ticks = 0;
    let detonated = false;
    while (!detonated && ticks < 400) {
      detonated = sim.step().some((u) => u.type === 'nuke-detonated');
      ticks++;
    }
    expect(detonated).toBe(true);
    expect(ticks).toBeGreaterThan(10);
  });

  it('flies from the silo nearest the target when several are available', () => {
    const { map, sim } = setup();
    armPlayer(sim, map, map.index(10, 10));
    armPlayer(sim, map, map.index(50, 50)); // much closer to the target

    sim.enqueueNuke(1, map.index(60, 60));
    const launched = sim.step().find((u) => u.type === 'nuke-launched');
    expect(launched?.type === 'nuke-launched' && launched.originTile).toBe(map.index(50, 50));
  });

  it('wipes out everything inside the guaranteed blast radius', () => {
    const { map, sim } = setup();
    armPlayer(sim, map);
    const target = map.index(60, 60);
    for (let dy = -NUKE_BLAST_RADIUS; dy <= NUKE_BLAST_RADIUS; dy++) {
      for (let dx = -NUKE_BLAST_RADIUS; dx <= NUKE_BLAST_RADIUS; dx++) {
        if (dx * dx + dy * dy > NUKE_BLAST_RADIUS * NUKE_BLAST_RADIUS) continue;
        sim.state.setOwner(map.index(60 + dx, 60 + dy), 2);
      }
    }

    sim.enqueueNuke(1, target);
    flyToImpact(sim);

    // Every tile well inside the blast is stripped, with no exceptions.
    for (let dy = -NUKE_BLAST_RADIUS + 1; dy <= NUKE_BLAST_RADIUS - 1; dy++) {
      for (let dx = -NUKE_BLAST_RADIUS + 1; dx <= NUKE_BLAST_RADIUS - 1; dx++) {
        if (dx * dx + dy * dy > (NUKE_BLAST_RADIUS - 1) ** 2) continue;
        expect(sim.state.ownerOf(map.index(60 + dx, 60 + dy))).toBe(NEUTRAL);
      }
    }
  });

  it('damages the fallout band only partially, and nothing beyond it', () => {
    const { map, sim } = setup();
    armPlayer(sim, map);
    const target = map.index(60, 60);
    for (let dy = -25; dy <= 25; dy++) {
      for (let dx = -25; dx <= 25; dx++) sim.state.setOwner(map.index(60 + dx, 60 + dy), 2);
    }

    sim.enqueueNuke(1, target);
    flyToImpact(sim);

    let survivedInBand = 0;
    let lostInBand = 0;
    for (let dy = -NUKE_FALLOUT_RADIUS; dy <= NUKE_FALLOUT_RADIUS; dy++) {
      for (let dx = -NUKE_FALLOUT_RADIUS; dx <= NUKE_FALLOUT_RADIUS; dx++) {
        const distance = Math.hypot(dx, dy);
        if (distance <= NUKE_BLAST_RADIUS || distance > NUKE_FALLOUT_RADIUS) continue;
        if (sim.state.ownerOf(map.index(60 + dx, 60 + dy)) === NEUTRAL) lostInBand++;
        else survivedInBand++;
      }
    }

    // The band is genuinely ragged: some of it goes, some of it doesn't.
    expect(lostInBand).toBeGreaterThan(0);
    expect(survivedInBand).toBeGreaterThan(0);

    // And nothing outside the fallout radius is touched at all.
    for (let dy = -25; dy <= 25; dy++) {
      for (let dx = -25; dx <= 25; dx++) {
        if (Math.hypot(dx, dy) <= NUKE_FALLOUT_RADIUS) continue;
        expect(sim.state.ownerOf(map.index(60 + dx, 60 + dy))).toBe(2);
      }
    }
  });

  it('levels buildings whoever owns them, including the attacker’s own', () => {
    const { map, sim } = setup();
    armPlayer(sim, map);
    const target = map.index(60, 60);

    for (let dy = -8; dy <= 8; dy++) {
      for (let dx = -8; dx <= 8; dx++) sim.state.setOwner(map.index(60 + dx, 60 + dy), 1);
    }
    sim.economy.place(map, target, 'factory', 1); // the firer's own factory, at ground zero

    sim.enqueueNuke(1, target);
    const updates = flyToImpact(sim);

    expect(sim.economy.buildingAt(target)).toBeUndefined();
    expect(updates.some((u) => u.type === 'building-destroyed' && u.tile === target)).toBe(true);
  });

  it('inflicts casualties on whoever lost ground', () => {
    const { map, sim } = setup();
    armPlayer(sim, map);
    for (let dy = -8; dy <= 8; dy++) {
      for (let dx = -8; dx <= 8; dx++) sim.state.setOwner(map.index(60 + dx, 60 + dy), 2);
    }
    const defender = sim.state.players.get(2)!;
    defender.troops = 5000;
    const before = defender.troops;

    sim.enqueueNuke(1, map.index(60, 60));
    flyToImpact(sim);
    expect(defender.troops).toBeLessThan(before);
  });

  it('craters identically for the same game, so replays match', () => {
    const craterOf = () => {
      const { map, sim } = setup();
      armPlayer(sim, map);
      for (let dy = -20; dy <= 20; dy++) {
        for (let dx = -20; dx <= 20; dx++) sim.state.setOwner(map.index(60 + dx, 60 + dy), 2);
      }
      sim.enqueueNuke(1, map.index(60, 60));
      flyToImpact(sim);

      const stripped: number[] = [];
      for (let dy = -20; dy <= 20; dy++) {
        for (let dx = -20; dx <= 20; dx++) {
          if (sim.state.ownerOf(map.index(60 + dx, 60 + dy)) === NEUTRAL) stripped.push(dy * 100 + dx);
        }
      }
      return stripped;
    };

    expect(craterOf()).toEqual(craterOf());
  });
});
