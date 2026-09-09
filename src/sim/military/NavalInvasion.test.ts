import { describe, expect, it } from 'vitest';
import { ExpandExecution } from '../execution/executions/ExpandExecution';
import { Simulation } from '../Simulation';
import { Terrain, TileMap } from '../TileMap';

/**
 * Two landmasses separated by open ocean, so land expansion physically
 * cannot reach the far shore -- the only way across is by sea.
 */
function twoIslandMap(size = 60): TileMap {
  const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Ocean));
  const fill = (x0: number, x1: number) => {
    for (let y = 10; y < size - 10; y++) {
      for (let x = x0; x < x1; x++) map.terrain[map.index(x, y)] = Terrain.Plains;
    }
  };
  fill(5, 20); // home island
  fill(40, 55); // overseas island
  return map;
}

const HOME = 12;
const OVERSEAS = 47;

/** How much of the far island a player holds — a beachhead's whole point. */
function tilesHeldOnOverseasIsland(sim: Simulation, map: TileMap): number {
  let count = 0;
  for (const tile of sim.state.tilesOwnedBy(1)) {
    if (map.coordsOf(tile).x >= 40) count++;
  }
  return count;
}

describe('naval invasions', () => {
  it('land expansion alone can never reach another landmass', () => {
    const map = twoIslandMap();
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(HOME, 30) });

    const target = map.index(OVERSEAS, 30);
    for (let i = 0; i < 800; i++) {
      if (!sim.hasExpansionOrder(1)) sim.enqueue(new ExpandExecution(1, target));
      sim.step();
    }

    expect(sim.state.ownerOf(target)).not.toBe(1);
    // it should still have filled its own island
    expect(sim.state.players.get(1)!.tileCount).toBeGreaterThan(50);
  });

  it('a fleet crosses the water and establishes a beachhead', () => {
    const map = twoIslandMap();
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(HOME, 30) });

    // grow at home first so there's an army worth shipping
    for (let i = 0; i < 200; i++) {
      if (!sim.hasExpansionOrder(1)) sim.enqueue(new ExpandExecution(1, map.index(19, 30)));
      sim.step();
    }

    const target = map.index(OVERSEAS, 30);
    sim.enqueueNavalInvasion(1, target);

    let landed = false;
    for (let i = 0; i < 400 && !landed; i++) {
      landed = sim.step().some((u) => u.type === 'fleet-landed');
    }

    expect(landed).toBe(true);
    // the beachhead is real territory on the far island -- troops come ashore
    // on its coast, not on the inland tile that was clicked
    expect(tilesHeldOnOverseasIsland(sim, map)).toBeGreaterThan(0);
    expect(sim.state.ownerOf(target)).not.toBe(1);
  });

  it('sails around a landmass instead of straight over it', () => {
    // A wall of land splits the map, with a gap at the top. A straight line
    // from the home island to the target crosses that wall; the only real sea
    // route goes up and around it.
    const size = 60;
    const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Ocean));
    for (let y = 20; y < size; y++) map.terrain[map.index(30, y)] = Terrain.Plains;
    for (let y = 25; y < 35; y++) {
      map.terrain[map.index(5, y)] = Terrain.Plains; // home shore
      map.terrain[map.index(55, y)] = Terrain.Plains; // target shore
    }

    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(5, 30) });
    sim.state.players.get(1)!.troops = 800;

    sim.enqueueNavalInvasion(1, map.index(55, 30));
    const updates = sim.step();
    expect(updates.some((u) => u.type === 'fleet-launched')).toBe(true);

    // Every tile the fleet passes through must be water -- never the wall.
    const positions: Array<{ x: number; y: number }> = [];
    let landed = false;
    for (let i = 0; i < 600 && !landed; i++) {
      for (const update of sim.step()) {
        if (update.type === 'fleet-moved') positions.push({ x: update.x, y: update.y });
        if (update.type === 'fleet-landed') landed = true;
      }
    }

    expect(landed).toBe(true);
    expect(positions.length).toBeGreaterThan(5);
    for (const { x, y } of positions) {
      expect(map.terrain[map.index(Math.round(x), Math.round(y))]).toBe(Terrain.Ocean);
    }
    // and it genuinely detoured around the wall's northern gap
    expect(Math.min(...positions.map((p) => p.y))).toBeLessThan(20);
  });

  it('commits troops when the fleet sails, exactly like a land attack', () => {
    const map = twoIslandMap();
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(HOME, 30) });
    for (let i = 0; i < 120; i++) sim.step();

    const player = sim.state.players.get(1)!;
    player.troops = 400;
    player.attackRatio = 0.5;

    sim.enqueueNavalInvasion(1, map.index(OVERSEAS, 30));
    sim.step();

    expect(player.troops).toBeLessThan(250); // half the army is at sea
  });

  it('refuses an invasion the player has no coastline to launch from', () => {
    // a landlocked one-tile nation in the middle of a continent
    const size = 40;
    const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 20) });
    sim.state.players.get(1)!.troops = 500;

    sim.enqueueNavalInvasion(1, map.index(35, 35));
    const updates = sim.step();

    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);
    expect(updates.some((u) => u.type === 'fleet-launched')).toBe(false);
  });

  it('refuses to land troops in open water', () => {
    const map = twoIslandMap();
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(HOME, 30) });
    sim.state.players.get(1)!.troops = 500;

    sim.enqueueNavalInvasion(1, map.index(30, 30)); // mid-ocean
    const updates = sim.step();

    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);
  });
});
