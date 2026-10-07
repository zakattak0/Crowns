import { describe, expect, it } from 'vitest';
import { ExpandExecution } from '../execution/executions/ExpandExecution';
import { NEUTRAL } from '../Game';
import { Simulation } from '../Simulation';
import { isLand, Terrain, TileMap } from '../TileMap';
import { HARBOUR_REACH } from './BuildingType';
import { Economy } from './Economy';
import { findWaterPath, waterNeighbors } from '../naval/WaterPath';

/** A continent split by a wide sea, so ports and shipping lanes make sense. */
function seaMap(size = 120) {
  const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
  for (let y = 40; y < 80; y++) {
    for (let x = 0; x < size; x++) map.terrain[map.index(x, y)] = Terrain.Ocean;
  }
  return map;
}

describe('a port can actually put to sea', () => {
  it('reaches water even though its own centre sits inland', () => {
    // Regression: a port is legally placeable with its *footprint edge* near
    // water, which leaves its centre several tiles inland. Routing looked only
    // at tiles adjacent to that centre, found no sea, and silently refused to
    // sail anything — so no trade ship ever existed.
    const size = 40;
    const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
    for (let y = 0; y < size; y++) map.terrain[map.index(0, y)] = Terrain.Ocean;

    const economy = new Economy();
    const inlandPort = map.index(5, 20);
    expect(economy.canPlace(map, inlandPort, 'port', 1, () => 1)).toBeUndefined(); // legal to build

    // Nothing next to its centre is water...
    expect(waterNeighbors(map, inlandPort)).toHaveLength(0);
    // ...but its harbour still reaches the sea, and ships can route from it.
    expect(waterNeighbors(map, inlandPort, HARBOUR_REACH).length).toBeGreaterThan(0);
    expect(findWaterPath(map, inlandPort, map.index(5, 30), HARBOUR_REACH)).toBeDefined();
  });
});

describe('shipping in a running game', () => {
  it('fills the sea with trade ships without the player arranging anything', () => {
    const map = seaMap();
    const sim = new Simulation(map, 'normal');
    sim.addPlayer({ id: 1, name: 'You', color: 1, spawnTile: map.index(20, 20) });
    for (let i = 0; i < 6; i++) {
      sim.addAIPlayer({
        id: i + 2,
        name: `AI${i}`,
        color: i,
        spawnTile: map.index(15 + i * 15, i % 2 ? 100 : 10),
        seed: i * 977,
      });
    }

    const anyNeutral = () => {
      for (let t = 0; t < map.width * map.height; t++) {
        if (isLand(map.terrain[t]) && sim.state.ownerOf(t) === NEUTRAL) return t;
      }
      return undefined;
    };

    let launched = 0;
    let arrived = 0;
    let pacts = 0;
    for (let i = 0; i < 6000; i++) {
      if (!sim.hasExpansionOrder(1)) {
        const tile = anyNeutral();
        if (tile !== undefined) sim.enqueue(new ExpandExecution(1, tile));
      }
      for (const update of sim.step()) {
        if (update.type === 'trade-ship-launched') launched++;
        if (update.type === 'trade-ship-arrived') arrived++;
        if (update.type === 'trade-pact-changed' && update.active) pacts++;
      }
    }

    // AI nations seek out their own trade partners, so the map has shipping on
    // it whether or not the player ever opens a single pact.
    expect(pacts).toBeGreaterThan(0);
    expect(launched).toBeGreaterThan(50);
    expect(arrived).toBeGreaterThan(50);
  }, 20_000); // heavy multi-nation sim — generous headroom against a loaded machine, not a hang
});
