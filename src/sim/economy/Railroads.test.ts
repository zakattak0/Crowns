import { describe, expect, it } from 'vitest';
import { Terrain, TileMap } from '../TileMap';
import { Economy } from './Economy';
import { RAIL_RADIUS, Railroads } from './Railroads';

function landMap(size = 80) {
  return new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
}

describe('Railroads', () => {
  it('wires a new factory to nearby cities, factories and ports', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();

    economy.place(map, map.index(40, 40), 'city', 1);
    economy.place(map, map.index(52, 40), 'factory', 1);
    economy.place(map, map.index(40, 52), 'factory', 1);

    const links = rails.connect(map, economy, map.index(40, 52));
    expect(links.length).toBe(2); // to the city and to the other factory
  });

  it('leaves farms off the network', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();

    economy.place(map, map.index(40, 40), 'farm', 1);
    economy.place(map, map.index(52, 40), 'factory', 1);

    expect(rails.connect(map, economy, map.index(52, 40))).toHaveLength(0);
  });

  it('will not connect another nation’s industry', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();

    economy.place(map, map.index(40, 40), 'city', 2); // a rival's city
    economy.place(map, map.index(52, 40), 'factory', 1);

    expect(rails.connect(map, economy, map.index(52, 40))).toHaveLength(0);
  });

  it('will not reach past its radius', () => {
    const map = landMap(200);
    const economy = new Economy();
    const rails = new Railroads();

    economy.place(map, map.index(20, 20), 'factory', 1);
    economy.place(map, map.index(20 + RAIL_RADIUS + 10, 20), 'city', 1);

    expect(rails.connect(map, economy, map.index(20, 20))).toHaveLength(0);
  });

  it('will not lay track across water', () => {
    const map = landMap();
    for (let y = 0; y < 80; y++) map.terrain[map.index(46, y)] = Terrain.Ocean;

    const economy = new Economy();
    const rails = new Railroads();
    economy.place(map, map.index(40, 40), 'city', 1);
    economy.place(map, map.index(52, 40), 'factory', 1); // other side of the channel

    expect(rails.connect(map, economy, map.index(52, 40))).toHaveLength(0);
  });

  it('runs its track over land the whole way', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();
    economy.place(map, map.index(30, 30), 'city', 1);
    economy.place(map, map.index(44, 38), 'factory', 1);

    const [link] = rails.connect(map, economy, map.index(44, 38));
    expect(link.tiles.length).toBeGreaterThan(2);
    for (const tile of link.tiles) expect(map.terrain[tile]).toBe(Terrain.Plains);
  });

  it('never double-links the same pair', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();
    economy.place(map, map.index(40, 40), 'city', 1);
    economy.place(map, map.index(52, 40), 'factory', 1);

    expect(rails.connect(map, economy, map.index(52, 40))).toHaveLength(1);
    expect(rails.connect(map, economy, map.index(52, 40))).toHaveLength(0);
    expect(rails.linkCount(1)).toBe(1);
  });

  it('tears up the track when a connected building is levelled', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();
    economy.place(map, map.index(40, 40), 'city', 1);
    economy.place(map, map.index(52, 40), 'factory', 1);
    rails.connect(map, economy, map.index(52, 40));

    expect(rails.buildingRemoved(map.index(40, 40))).toHaveLength(1);
    expect(rails.linkCount(1)).toBe(0);
  });
});

describe('rail geometry and build order', () => {
  it('lays track in straight runs with a single right-angle turn, never diagonally', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();
    economy.place(map, map.index(30, 30), 'city', 1);
    economy.place(map, map.index(44, 38), 'factory', 1);

    const [link] = rails.connect(map, economy, map.index(44, 38));
    const points = link.tiles.map((t) => map.coordsOf(t));

    // Every step is orthogonal: exactly one axis changes, by exactly one tile.
    for (let i = 1; i < points.length; i++) {
      const dx = Math.abs(points[i].x - points[i - 1].x);
      const dy = Math.abs(points[i].y - points[i - 1].y);
      expect(dx + dy).toBe(1);
    }
    // ...and there is exactly one corner in the whole route.
    let turns = 0;
    for (let i = 2; i < points.length; i++) {
      const wasHorizontal = points[i - 1].y === points[i - 2].y;
      const isHorizontal = points[i].y === points[i - 1].y;
      if (wasHorizontal !== isHorizontal) turns++;
    }
    expect(turns).toBe(1);
  });

  it('connects a city built after the factory, not just a factory built after the city', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();

    // Factory first, with nothing to serve yet.
    economy.place(map, map.index(40, 40), 'factory', 1);
    expect(rails.connect(map, economy, map.index(40, 40))).toHaveLength(0);

    // The city arrives later and must still be wired in.
    economy.place(map, map.index(52, 40), 'city', 1);
    const links = rails.connect(map, economy, map.index(52, 40));
    expect(links).toHaveLength(1);
    expect(rails.linkCount(1)).toBe(1);
  });

  it('records the factory as the origin however the pair was built', () => {
    const map = landMap();
    const factoryFirst = new Railroads();
    const economyA = new Economy();
    economyA.place(map, map.index(40, 40), 'factory', 1);
    economyA.place(map, map.index(52, 40), 'port', 1);
    const [a] = factoryFirst.connect(map, economyA, map.index(52, 40));

    const portFirst = new Railroads();
    const economyB = new Economy();
    economyB.place(map, map.index(52, 40), 'port', 1);
    economyB.place(map, map.index(40, 40), 'factory', 1);
    const [b] = portFirst.connect(map, economyB, map.index(40, 40));

    expect(a.fromTile).toBe(map.index(40, 40));
    expect(b.fromTile).toBe(map.index(40, 40));
  });

  it('a city built near another city gets no track — rail radiates from industry', () => {
    const map = landMap();
    const economy = new Economy();
    const rails = new Railroads();
    economy.place(map, map.index(40, 40), 'city', 1);
    economy.place(map, map.index(52, 40), 'city', 1);

    expect(rails.connect(map, economy, map.index(52, 40))).toHaveLength(0);
  });

  it('routes around water by taking the other corner', () => {
    const map = landMap();
    // A bay blocking the "across then down" corner but not "down then across".
    for (let x = 40; x <= 55; x++) map.terrain[map.index(x, 30)] = Terrain.Ocean;

    const economy = new Economy();
    const rails = new Railroads();
    economy.place(map, map.index(30, 30), 'factory', 1);
    economy.place(map, map.index(52, 42), 'city', 1);

    const links = rails.connect(map, economy, map.index(30, 30));
    expect(links).toHaveLength(1);
    for (const tile of links[0].tiles) expect(map.terrain[tile]).not.toBe(Terrain.Ocean);
  });
});
