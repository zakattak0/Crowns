import { describe, expect, it } from 'vitest';
import { createPlayerState } from '../Game';
import { GameState } from '../GameState';
import { Terrain, TileMap } from '../TileMap';
import { Diplomacy } from '../diplomacy/Diplomacy';
import { Economy } from './Economy';
import { TradeRoutes } from './TradeRoutes';

/**
 * An ocean with two shores. Ports sit on each, so a trade route between them
 * has to be an actual voyage rather than an abstraction.
 */
function twoShores(size = 40) {
  const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Ocean));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < 6; x++) map.terrain[map.index(x, y)] = Terrain.Plains;
    for (let x = size - 6; x < size; x++) map.terrain[map.index(x, y)] = Terrain.Plains;
  }

  const state = new GameState(map);
  state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(3, 20) }));
  state.addPlayer(createPlayerState({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(size - 4, 20) }));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < 6; x++) state.setOwner(map.index(x, y), 1);
    for (let x = size - 6; x < size; x++) state.setOwner(map.index(x, y), 2);
  }
  return { map, state };
}

/** Runs the routes far enough for a ship to be dispatched and complete a voyage. */
function sail(routes: TradeRoutes, state: GameState, economy: Economy, ticks: number, diplomacy = new Diplomacy()) {
  const deliveries = [];
  for (let tick = 1; tick <= ticks; tick++) {
    deliveries.push(...routes.step(state, economy, diplomacy, tick));
  }
  return deliveries;
}

describe('TradeRoutes', () => {
  it('sends a ship between allied-by-trade ports along a route made only of water', () => {
    const { map, state } = twoShores();
    const economy = new Economy();
    economy.place(map, map.index(5, 20), 'port', 1);
    economy.place(map, map.index(34, 20), 'port', 2);

    const diplomacy = new Diplomacy();
    diplomacy.formTradePact(1, 2);

    // Step until a ship is actually at sea rather than assuming a tick count,
    // so this doesn't break every time dispatch timing is tuned.
    const routes = new TradeRoutes();
    let tick = 0;
    while (routes.active().length === 0 && tick < 300) {
      tick++;
      routes.step(state, economy, diplomacy, tick);
    }

    const ships = routes.active();
    expect(ships.length).toBeGreaterThan(0);
    for (const tile of ships[0].path) {
      expect(map.terrain[tile]).toBe(Terrain.Ocean);
    }
  });

  it('pays out only once the ship actually arrives, and pays the harbour it docks at', () => {
    const { map, state } = twoShores();
    const economy = new Economy();
    economy.place(map, map.index(5, 20), 'port', 1);
    economy.place(map, map.index(34, 20), 'port', 2);
    const diplomacy = new Diplomacy();
    diplomacy.formTradePact(1, 2);

    // A ship must be in the water before anything is paid out.
    const routes = new TradeRoutes();
    let tick = 0;
    let paidBeforeSailing = 0;
    while (routes.active().length === 0 && tick < 300) {
      tick++;
      paidBeforeSailing += routes.step(state, economy, diplomacy, tick).length;
    }
    expect(paidBeforeSailing).toBe(0);

    const deliveries = sail(routes, state, economy, 300, diplomacy);
    expect(deliveries.length).toBeGreaterThan(0);

    const foreign = deliveries.find((d) => d.international);
    expect(foreign).toBeDefined();
    // The receiving nation is the one that gets paid.
    expect(foreign!.destinationGold).toBeGreaterThan(0);
    expect(foreign!.originGold).toBe(0);
  });

  it('sends nothing to a foreign port without a trade pact', () => {
    const { map, state } = twoShores();
    const economy = new Economy();
    economy.place(map, map.index(5, 20), 'port', 1);
    economy.place(map, map.index(34, 20), 'port', 2);

    const routes = new TradeRoutes();
    const deliveries = sail(routes, state, economy, 300); // no pact
    expect(routes.active()).toHaveLength(0);
    expect(deliveries).toHaveLength(0);
  });

  it('stops shipping when the pact is torn up mid-voyage', () => {
    const { map, state } = twoShores();
    const economy = new Economy();
    economy.place(map, map.index(5, 20), 'port', 1);
    economy.place(map, map.index(34, 20), 'port', 2);
    const diplomacy = new Diplomacy();
    diplomacy.formTradePact(1, 2);

    const routes = new TradeRoutes();
    sail(routes, state, economy, 45, diplomacy);
    expect(routes.active().length).toBeGreaterThan(0); // at sea

    diplomacy.breakTradePact(1, 2);
    const deliveries = sail(routes, state, economy, 300, diplomacy);
    expect(deliveries).toHaveLength(0); // arrives to a closed harbour
  });

  it('still runs domestic shipping between a nation’s own ports', () => {
    const { map, state } = twoShores();
    const economy = new Economy();
    economy.place(map, map.index(5, 12), 'port', 1);
    economy.place(map, map.index(5, 28), 'port', 1);

    const routes = new TradeRoutes();
    const deliveries = sail(routes, state, economy, 400);
    expect(deliveries.length).toBeGreaterThan(0);
    expect(deliveries[0].international).toBe(false);
    expect(deliveries[0].originGold).toBeGreaterThan(0);
  });

  it('pays more for a foreign run than a domestic one', () => {
    const foreign = () => {
      const { map, state } = twoShores();
      const economy = new Economy();
      economy.place(map, map.index(5, 20), 'port', 1);
      economy.place(map, map.index(34, 20), 'port', 2);
      const diplomacy = new Diplomacy();
      diplomacy.formTradePact(1, 2);
      const routes = new TradeRoutes();
      const all = sail(routes, state, economy, 400, diplomacy);
      const run = all.find((d) => d.international)!;
      return run.destinationGold;
    };
    const domestic = () => {
      const { map, state } = twoShores();
      const economy = new Economy();
      economy.place(map, map.index(5, 12), 'port', 1);
      economy.place(map, map.index(5, 28), 'port', 1);
      const routes = new TradeRoutes();
      return sail(routes, state, economy, 400)[0].originGold;
    };
    expect(foreign()).toBeGreaterThan(domestic());
  });

  it('a lone port with no partner earns nothing', () => {
    const { map, state } = twoShores();
    const economy = new Economy();
    economy.place(map, map.index(5, 20), 'port', 1);

    const routes = new TradeRoutes();
    const deliveries = sail(routes, state, economy, 300);

    expect(routes.active()).toHaveLength(0);
    expect(deliveries).toHaveLength(0);
  });

  it('will not trade with a port on a sea it cannot reach', () => {
    const size = 40;
    const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
    // Two separate ponds, each with a shore, with no water between them.
    map.terrain[map.index(5, 5)] = Terrain.Ocean;
    map.terrain[map.index(34, 34)] = Terrain.Ocean;

    const state = new GameState(map);
    state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(6, 5) }));
    const economy = new Economy();
    economy.place(map, map.index(6, 5), 'port', 1);
    economy.place(map, map.index(33, 34), 'port', 1);

    const routes = new TradeRoutes();
    const deliveries = sail(routes, state, economy, 300);

    expect(routes.active()).toHaveLength(0);
    expect(deliveries).toHaveLength(0);
  });
});
