import { describe, expect, it } from 'vitest';
import { buildingCost } from './economy/BuildingType';
import { BuildExecution } from './execution/executions/BuildExecution';
import { ExpandExecution } from './execution/executions/ExpandExecution';
import { NEUTRAL, population } from './Game';
import { Simulation } from './Simulation';
import { isLand, Terrain, TileMap } from './TileMap';

/** A 10x10 all-land test map, cheap to reason about tile-by-tile. */
function allLandMap(size = 10): TileMap {
  const terrain = new Uint8Array(size * size).fill(Terrain.Plains);
  return new TileMap(size, size, terrain);
}

/**
 * A larger map with room for AI to expand into, ringed by ocean so coastal
 * buildings (Ports) are actually placeable.
 */
function bigLandMap(size = 60): TileMap {
  const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
  for (let i = 0; i < size; i++) {
    map.terrain[map.index(i, 0)] = Terrain.Ocean;
    map.terrain[map.index(i, size - 1)] = Terrain.Ocean;
    map.terrain[map.index(0, i)] = Terrain.Ocean;
    map.terrain[map.index(size - 1, i)] = Terrain.Ocean;
  }
  return map;
}

/** True once `playerId` holds land next to `tile` — i.e. can attack whoever owns it. */
function bordersPlayer(sim: Simulation, tile: number, playerId: number): boolean {
  for (const neighbor of sim.state.map.neighbors4(tile)) {
    if (sim.state.ownerOf(neighbor) === playerId) return true;
  }
  return false;
}

/** Any unclaimed land tile, for pushing a front outward with no particular destination. */
function anyNeutralLand(sim: Simulation): number | undefined {
  const { map } = sim.state;
  for (let tile = 0; tile < map.width * map.height; tile++) {
    if (isLand(map.terrain[tile]) && sim.state.ownerOf(tile) === NEUTRAL) return tile;
  }
  return undefined;
}

/** How many separate landmasses a player's territory falls into. */
function connectedComponents(sim: Simulation, playerId: number): number {
  const owned = new Set(sim.state.tilesOwnedBy(playerId));
  const seen = new Set<number>();
  let components = 0;

  for (const start of owned) {
    if (seen.has(start)) continue;
    components++;
    const queue = [start];
    seen.add(start);
    for (let head = 0; head < queue.length; head++) {
      for (const neighbor of sim.state.map.neighbors4(queue[head])) {
        if (!owned.has(neighbor) || seen.has(neighbor)) continue;
        seen.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return components;
}

describe('Simulation', () => {
  it('spawns a player owning exactly their spawn tile', () => {
    const map = allLandMap();
    const sim = new Simulation(map);
    const spawnTile = map.index(5, 5);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile });

    expect(sim.state.ownerOf(spawnTile)).toBe(1);
    expect(sim.state.players.get(1)?.tileCount).toBe(1);
  });

  it('expands toward an ordered target tile over multiple ticks, consuming troops', () => {
    const map = allLandMap();
    const sim = new Simulation(map);
    const spawnTile = map.index(0, 0);
    const targetTile = map.index(4, 0); // 4 tiles away along a straight line
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile });

    sim.enqueue(new ExpandExecution(1, targetTile));

    let reachedTarget = false;
    for (let i = 0; i < 200 && !reachedTarget; i++) {
      sim.step();
      reachedTarget = sim.state.ownerOf(targetTile) === 1;
    }

    expect(reachedTarget).toBe(true);
    const player = sim.state.players.get(1)!;
    expect(player.tileCount).toBeGreaterThan(1);
    // troops were actually spent capturing land, not just handed out for free
    expect(player.troops).toBeLessThan(population(player));
  });

  it('commits troops up front when attacking, so expansion is not free', () => {
    const map = allLandMap(40);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 20) });

    const player = sim.state.players.get(1)!;
    player.troops = 100;
    player.attackRatio = 0.5;

    sim.enqueue(new ExpandExecution(1, map.index(30, 20)));
    sim.step();

    // half the army left the standing pool the moment the order was given
    expect(player.troops).toBeLessThan(60);
  });

  it('refuses an attack when the committed force would be too small to take anything', () => {
    const map = allLandMap(20);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(10, 10) });

    const player = sim.state.players.get(1)!;
    player.troops = 1;
    player.attackRatio = 0.1; // 0.1 troops committed -- not a real attack

    sim.enqueue(new ExpandExecution(1, map.index(15, 10)));
    const updates = sim.step();

    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);
  });

  it('returns surviving troops to the pool once an attack finishes', () => {
    // 2-tile strip: the attack takes its one target then has nowhere to go,
    // so whatever force is left must come home rather than evaporate.
    const map = new TileMap(2, 1, new Uint8Array(2).fill(Terrain.Plains));
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) });

    const player = sim.state.players.get(1)!;
    player.troops = 100;
    player.attackRatio = 1; // commit everything
    player.targetTroopRatio = 1; // keep growth out of the workers column

    sim.enqueue(new ExpandExecution(1, map.index(1, 0)));
    sim.step();

    expect(sim.state.ownerOf(map.index(1, 0))).toBe(1);
    // one cheap plains tile cost ~1 troop; the other ~99 marched back
    expect(player.troops).toBeGreaterThan(90);
  });

  it('pushes into wilderness on every side at once, not as a single spear', () => {
    const map = allLandMap(41);
    const sim = new Simulation(map);
    const centre = map.index(20, 20);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: centre });

    const player = sim.state.players.get(1)!;
    player.troops = 400;
    player.attackRatio = 1;

    sim.enqueue(new ExpandExecution(1, map.index(20, 15))); // clicked due north
    for (let i = 0; i < 30; i++) sim.step();

    // Ground taken in each direction from the capital. A front that advanced
    // evenly reaches out on all four sides; a spear only goes one way.
    const reach = (dx: number, dy: number) => {
      let steps = 0;
      while (steps < 20 && sim.state.ownerOf(map.index(20 + dx * (steps + 1), 20 + dy * (steps + 1))) === 1) steps++;
      return steps;
    };

    const north = reach(0, -1);
    const south = reach(0, 1);
    const east = reach(1, 0);
    const west = reach(-1, 0);

    expect(Math.min(north, south, east, west)).toBeGreaterThan(0);
    // no direction ran away with more than double the shallowest one
    expect(Math.max(north, south, east, west)).toBeLessThanOrEqual(Math.min(north, south, east, west) * 2 + 1);
  });

  it('takes ground faster with a bigger army', () => {
    const tilesTakenInOneTick = (troops: number) => {
      const map = allLandMap(41);
      const sim = new Simulation(map);
      sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 20) });
      const player = sim.state.players.get(1)!;
      player.troops = troops;
      player.attackRatio = 1;

      sim.enqueue(new ExpandExecution(1, map.index(25, 20)));
      const before = player.tileCount;
      sim.step();
      return sim.state.players.get(1)!.tileCount - before;
    };

    expect(tilesTakenInOneTick(1000)).toBeGreaterThan(tilesTakenInOneTick(60));
  });

  it('reports a falling troop count for the front while an attack runs', () => {
    const map = allLandMap(41);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 20) });
    const player = sim.state.players.get(1)!;
    player.troops = 600;
    player.attackRatio = 1;

    sim.enqueue(new ExpandExecution(1, map.index(25, 20)));

    const forces: number[] = [];
    for (let i = 0; i < 12; i++) {
      for (const update of sim.step()) {
        if (update.type === 'attack-progress' && update.playerId === 1) forces.push(update.force);
      }
    }

    expect(forces.length).toBeGreaterThan(2);
    expect(forces.at(-1)!).toBeLessThan(forces[0]);
    // the overlay needs a baseline to draw a remaining-strength bar against
    expect(forces[0]).toBeLessThanOrEqual(600);
  });

  it('counter-attacks from the border it actually holds, not the one it lost', () => {
    // Regression: border and front entries were recorded when first reached
    // but never retracted when ground was lost. After P2 pushed P1 back, P1's
    // stale border tiles sat deep inside P2's land -- so P1's counter-attack
    // seeded there and its territory "expanded" from the old frontier,
    // appearing as a disconnected blob well behind enemy lines.
    const map = allLandMap(60);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 30) });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(40, 30) });

    const p1 = sim.state.players.get(1)!;
    const p2 = sim.state.players.get(2)!;

    // Both fill out until they meet.
    for (let i = 0; i < 260; i++) {
      if (!sim.hasExpansionOrder(1)) sim.enqueue(new ExpandExecution(1, anyNeutralLand(sim) ?? 0));
      if (!sim.hasExpansionOrder(2)) sim.enqueue(new ExpandExecution(2, anyNeutralLand(sim) ?? 0));
      sim.step();
    }

    // P2 drives deep into P1, stopping well short of wiping it out so there's
    // still a nation left to counter-attack.
    const peak = p1.tileCount;
    expect(peak).toBeGreaterThan(50);
    for (let i = 0; i < 400 && p1.tileCount > peak * 0.5; i++) {
      if (!sim.hasExpansionOrder(2) && sim.bordersNation(2, 1)) {
        p2.troops = 2000;
        p2.attackRatio = 1;
        sim.enqueue(new ExpandExecution(2, [...sim.state.tilesOwnedBy(1)][0]));
      }
      sim.step();
    }
    expect(p1.tileCount).toBeLessThan(peak); // P2 really did take ground

    // Now P1 pushes back.
    for (let i = 0; i < 400; i++) {
      if (!sim.hasExpansionOrder(1) && sim.bordersNation(1, 2)) {
        p1.troops = 4000;
        p1.attackRatio = 1;
        sim.enqueue(new ExpandExecution(1, [...sim.state.tilesOwnedBy(2)][0]));
      }
      sim.step();
    }

    // Everything P1 holds must still be one connected empire. A seed on a
    // stale frontier shows up as a second island of territory.
    expect(connectedComponents(sim, 1)).toBe(1);
  });

  it('refuses an attack on a nation you do not border', () => {
    const map = allLandMap(20);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(2, 2) });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(17, 17) });
    sim.state.players.get(1)!.troops = 500;

    sim.enqueue(new ExpandExecution(1, map.index(17, 17)));
    const updates = sim.step();

    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);
    // and nothing was committed to a march that can't happen
    expect(sim.hasExpansionOrder(1)).toBe(false);
  });

  it('a defender with a denser army is harder to conquer than a thinly spread one', () => {
    const costToBreak = (defenderTroops: number) => {
      const map = allLandMap(20);
      const sim = new Simulation(map);
      sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(5, 5) });
      sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(6, 5) });

      const attacker = sim.state.players.get(1)!;
      attacker.troops = 400;
      attacker.attackRatio = 1;
      sim.state.players.get(2)!.troops = defenderTroops;

      const before = attacker.troops;
      sim.enqueue(new ExpandExecution(1, map.index(6, 5)));
      sim.step();
      return before - attacker.troops;
    };

    expect(costToBreak(500)).toBeGreaterThan(costToBreak(10));
  });

  it('a well-resourced attacker can conquer an enemy tile, inflicting casualties on the defender', () => {
    const map = allLandMap();
    const sim = new Simulation(map);
    const p1Spawn = map.index(0, 0);
    const p2Spawn = map.index(3, 0); // close enough to reach quickly
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: p1Spawn });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: p2Spawn });

    // Attacks are committed forces aimed at whoever holds the clicked tile,
    // and armies march overland -- so close the neutral gap first, then press
    // the shared border, the way a player would.
    let conquered = false;
    for (let i = 0; i < 500 && !conquered; i++) {
      if (!sim.hasExpansionOrder(1)) {
        const target = bordersPlayer(sim, p2Spawn, 1) ? p2Spawn : anyNeutralLand(sim);
        if (target !== undefined) sim.enqueue(new ExpandExecution(1, target));
      }
      sim.step();
      conquered = sim.state.ownerOf(p2Spawn) === 1;
    }

    expect(conquered).toBe(true);
    // the defender's only tile fell -- they should be down to zero territory
    expect(sim.state.players.get(2)!.tileCount).toBe(0);
  });

  it('conquering an enemy tile costs more troops than claiming an equivalent neutral tile', () => {
    // A 2-tile strip map so there's exactly one capturable tile and nothing
    // else reachable afterward -- otherwise a big troop budget just keeps
    // consuming any further neutral frontier in the same tick, masking the
    // per-tile cost difference between the two scenarios.
    const stripMap = () => new TileMap(2, 1, new Uint8Array(2).fill(Terrain.Plains));

    // Measures troops actually consumed: unspent force marches home, so the
    // before/after difference is exactly what the capture cost.
    const troopsSpentTaking = (withDefender: boolean) => {
      const map = stripMap();
      const sim = new Simulation(map);
      sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) });
      if (withDefender) sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(1, 0) });

      const attacker = sim.state.players.get(1)!;
      attacker.troops = 300;
      attacker.attackRatio = 1;
      attacker.targetTroopRatio = 1; // keep growth out of the workers column

      const before = attacker.troops;
      sim.enqueue(new ExpandExecution(1, map.index(1, 0)));
      sim.step();
      expect(sim.state.ownerOf(map.index(1, 0))).toBe(1); // both scenarios must actually succeed
      return before - attacker.troops;
    };

    expect(troopsSpentTaking(true)).toBeGreaterThan(troopsSpentTaking(false));
  });

  it('leaves non-land tiles neutral forever', () => {
    const size = 6;
    const terrain = new Uint8Array(size * size).fill(Terrain.Plains);
    const map = new TileMap(size, size, terrain);
    const oceanTile = map.index(3, 0);
    map.terrain[oceanTile] = Terrain.Ocean;

    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) });
    sim.enqueue(new ExpandExecution(1, map.index(5, 0)));
    for (let i = 0; i < 300; i++) sim.step();

    expect(sim.state.ownerOf(oceanTile)).toBe(NEUTRAL);
  });

  it('rejects a build order the player cannot afford, and no gold is spent', () => {
    const map = allLandMap();
    const sim = new Simulation(map);
    const spawnTile = map.index(0, 0);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile });

    const startingGold = sim.state.players.get(1)!.gold;
    sim.enqueue(new BuildExecution(1, spawnTile, 'silo')); // most expensive building
    // starting gold is well below the silo's cost, so this must be rejected
    const updates = sim.step();

    // gold should be unchanged aside from the tiny base territory trickle -- never reduced by the silo's cost
    expect(sim.state.players.get(1)!.gold).toBeGreaterThanOrEqual(startingGold);
    expect(sim.state.players.get(1)!.gold).toBeLessThan(startingGold + 1);
    expect(sim.economy.buildingAt(spawnTile)).toBeUndefined();
    // and the player is told why, rather than the click vanishing silently
    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);
  });

  it('rejects a building whose footprint would collide with an existing one', () => {
    const map = allLandMap(40);
    const sim = new Simulation(map);
    const spawnTile = map.index(20, 20);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile });
    sim.state.players.get(1)!.gold = 5000;

    // claim a wide area so ownership isn't the limiting factor
    for (let dy = -12; dy <= 12; dy++) {
      for (let dx = -12; dx <= 12; dx++) {
        sim.state.setOwner(map.index(20 + dx, 20 + dy), 1);
      }
    }

    sim.enqueue(new BuildExecution(1, map.index(20, 20), 'farm'));
    sim.step();
    expect(sim.economy.buildingAt(map.index(20, 20))).toBeDefined();

    // adjacent tile -- footprints would overlap, so it's refused
    sim.enqueue(new BuildExecution(1, map.index(21, 20), 'farm'));
    const updates = sim.step();
    expect(sim.economy.buildingAt(map.index(21, 20))).toBeUndefined();
    expect(updates.some((u) => u.type === 'action-rejected')).toBe(true);

    // far enough that both footprints plus the gap fit -> allowed
    sim.enqueue(new BuildExecution(1, map.index(26, 20), 'farm'));
    sim.step();
    expect(sim.economy.buildingAt(map.index(26, 20))).toBeDefined();
  });

  it('reports building counts the HUD can price the next build from', () => {
    // Regression: the HUD only knew City/Silo counts, so Farm/Factory/Port
    // buttons advertised the base price forever while BuildExecution charged
    // the escalated one -- placing several in a row was rejected for gold the
    // player appeared to have.
    const map = bigLandMap();
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 20) });
    const player = sim.state.players.get(1)!;
    player.gold = 5000;
    for (let dy = -15; dy <= 15; dy++) {
      for (let dx = -15; dx <= 15; dx++) sim.state.setOwner(map.index(20 + dx, 20 + dy), 1);
    }

    const reportedFarmCount = () => {
      const stats = sim.step().find((u) => u.type === 'player-stats' && u.playerId === 1);
      return stats?.type === 'player-stats' ? stats.buildingCounts.farm : -1;
    };

    // Farms in rapid succession, spaced so placement itself always succeeds.
    for (let i = 0; i < 4; i++) {
      const quoted = buildingCost('farm', reportedFarmCount());

      // Zero the workers so this tick earns nothing and the gold delta is the
      // build charge alone.
      player.workers = 0;
      const goldBefore = player.gold;

      sim.enqueue(new BuildExecution(1, map.index(8 + i * 8, 20), 'farm'));
      sim.step();

      expect(sim.economy.buildingAt(map.index(8 + i * 8, 20))).toBeDefined();
      // What the menu would have shown is exactly what the sim took.
      expect(goldBefore - player.gold).toBeCloseTo(quoted, 5);
    }

    expect(reportedFarmCount()).toBe(4);
  });

  it('refuses a Port built inland but allows one on the coast', () => {
    const map = allLandMap(40);
    for (let y = 0; y < 40; y++) map.terrain[map.index(0, y)] = Terrain.Ocean;

    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 20) });
    sim.state.players.get(1)!.gold = 5000;
    for (let y = 1; y < 39; y++) {
      for (let x = 1; x < 39; x++) sim.state.setOwner(map.index(x, y), 1);
    }

    sim.enqueue(new BuildExecution(1, map.index(20, 20), 'port'));
    const inland = sim.step();
    expect(sim.economy.buildingAt(map.index(20, 20))).toBeUndefined();
    expect(inland.some((u) => u.type === 'action-rejected')).toBe(true);

    sim.enqueue(new BuildExecution(1, map.index(4, 20), 'port'));
    sim.step();
    expect(sim.economy.buildingAt(map.index(4, 20))).toBeDefined();
  });

  it('costs more troops to push into mountains than across plains', () => {
    // 2-tile strip so exactly one capture is possible, with a troop budget
    // deliberately sized to afford plains but not a mountain in one tick.
    const capturesInOneTick = (terrain: number, troops: number) => {
      const map = new TileMap(2, 1, new Uint8Array(2).fill(Terrain.Plains));
      map.terrain[map.index(1, 0)] = terrain;
      const sim = new Simulation(map);
      sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) });
      const player = sim.state.players.get(1)!;
      player.troops = troops;
      player.attackRatio = 1; // commit the whole (deliberately small) army
      sim.enqueue(new ExpandExecution(1, map.index(1, 0)));
      sim.step();
      return sim.state.ownerOf(map.index(1, 0)) === 1;
    };

    // 3 troops covers a plains tile (cost 1) but not a mountain (cost 3.5)
    const smallArmy = 3;
    expect(capturesInOneTick(Terrain.Plains, smallArmy)).toBe(true);
    expect(capturesInOneTick(Terrain.Mountain, smallArmy)).toBe(false);
    // a big enough army does get through the mountain -- it's costly, not impassable
    expect(capturesInOneTick(Terrain.Mountain, 60)).toBe(true);
  });

  it('a full farm->factory->port chain produces gold and measurably speeds up troop reinforcement', () => {
    const map = allLandMap(40);
    // ocean along the left edge so the Port has a coast to sit on
    for (let y = 0; y < 40; y++) map.terrain[map.index(0, y)] = Terrain.Ocean;

    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 20) });

    // claim a wide area so placement rules -- not ownership -- are what the
    // build sites have to satisfy
    for (let y = 1; y < 39; y++) {
      for (let x = 1; x < 39; x++) sim.state.setOwner(map.index(x, y), 1);
    }

    // spread the three buildings well past their footprints; the port hugs the coast
    const sites = [map.index(20, 20), map.index(30, 20), map.index(4, 20)];

    sim.state.players.get(1)!.gold = 5000; // enough to afford all three in one tick
    sim.enqueue(new BuildExecution(1, sites[0], 'farm'));
    sim.enqueue(new BuildExecution(1, sites[1], 'factory'));
    sim.enqueue(new BuildExecution(1, sites[2], 'port'));
    sim.step();
    expect(sim.economy.buildingAt(sites[0])).toBeDefined();
    expect(sim.economy.buildingAt(sites[1])).toBeDefined();
    expect(sim.economy.buildingAt(sites[2])).toBeDefined();

    // Identical territory and population, just no factory -- isolates the
    // factory's contribution rather than re-measuring territory size. Both
    // sims are pinned to the same starting population *before* either steps,
    // so neither gets a growth head start.
    const baselineMap = allLandMap(40);
    for (let y = 0; y < 40; y++) baselineMap.terrain[baselineMap.index(0, y)] = Terrain.Ocean;
    const baselineSim = new Simulation(baselineMap);
    baselineSim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: baselineMap.index(20, 20) });
    // claim exactly the same area as the factory sim, so territory cancels out
    for (let y = 1; y < 39; y++) {
      for (let x = 1; x < 39; x++) baselineSim.state.setOwner(baselineMap.index(x, y), 1);
    }

    const withFactory = sim.state.players.get(1)!;
    const withoutFactory = baselineSim.state.players.get(1)!;
    expect(withFactory.tileCount).toBe(withoutFactory.tileCount);

    // Pin both to an identical population split before either steps, so
    // neither gets a growth head start and the factory bonus is the only
    // difference left.
    for (const player of [withFactory, withoutFactory]) {
      player.troops = 0;
      player.workers = 500;
    }

    sim.step();
    baselineSim.step();

    expect(withFactory.troops).toBeGreaterThan(withoutFactory.troops);

    const goldBefore = withFactory.gold;
    for (let i = 0; i < 20; i++) sim.step();
    expect(withFactory.gold).toBeGreaterThan(goldBefore);
  });

  it('an AI player grows territory and builds its economy on its own, with no player input', () => {
    const map = bigLandMap();
    const sim = new Simulation(map);
    sim.addAIPlayer({ id: 1, name: 'AI', color: 0xff0000, spawnTile: map.index(30, 30), archetype: 'balanced', seed: 12345 });

    for (let i = 0; i < 400; i++) sim.step();

    const player = sim.state.players.get(1)!;
    expect(player.tileCount).toBeGreaterThan(1);
    expect(sim.economy.countOwnedByType(1, 'farm')).toBeGreaterThan(0);
  });

  it('an economist AI builds a bigger economy than an aggressor given the same time', () => {
    // economicFocus is the cleanly-observable personality lever here:
    // aggression biases *which* neighbor an AI pushes toward, which needs
    // rivals present to show up. That behavior is covered in
    // AIController.test.ts instead.
    const map = bigLandMap();
    const aggressorSim = new Simulation(map);
    aggressorSim.addAIPlayer({
      id: 1,
      name: 'Aggro',
      color: 0xff0000,
      spawnTile: map.index(30, 30),
      archetype: 'aggressor',
      seed: 1,
    });

    const economistMap = bigLandMap();
    const economistSim = new Simulation(economistMap);
    economistSim.addAIPlayer({
      id: 1,
      name: 'Econ',
      color: 0x0000ff,
      spawnTile: economistMap.index(30, 30),
      archetype: 'economist',
      seed: 1,
    });

    // Long enough for territory (now rate-capped) to open up room for the
    // spacing rule, so building counts can actually diverge.
    for (let i = 0; i < 3000; i++) {
      aggressorSim.step();
      economistSim.step();
    }

    const countBuildings = (sim: Simulation) =>
      ['farm', 'factory', 'port'].reduce((sum, type) => sum + sim.economy.countOwnedByType(1, type as never), 0);

    expect(countBuildings(economistSim)).toBeGreaterThan(countBuildings(aggressorSim));
    // Gold on hand is deliberately NOT asserted: the economist converts its
    // income into buildings (and cost escalation makes each one dearer), so
    // it ends up holding *less* cash than the aggressor who hoards. Built
    // infrastructure is the honest signal of economic focus.
    // Both should still expand, since expansion doesn't require economicFocus.
    expect(aggressorSim.state.players.get(1)!.tileCount).toBeGreaterThan(1);
    expect(economistSim.state.players.get(1)!.tileCount).toBeGreaterThan(1);
  });

  it('declares a territory victory once a player controls enough of the map', () => {
    const map = allLandMap(6); // 36 land tiles total
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(5, 5) });

    const targets = [map.index(5, 0), map.index(0, 5), map.index(5, 5), map.index(2, 2)];
    let targetIndex = 0;
    sim.enqueue(new ExpandExecution(1, targets[targetIndex]));

    let gameOverUpdate;
    for (let i = 0; i < 3000 && !gameOverUpdate; i++) {
      if (!sim.hasExpansionOrder(1)) {
        targetIndex = (targetIndex + 1) % targets.length;
        sim.enqueue(new ExpandExecution(1, targets[targetIndex]));
      }
      const updates = sim.step();
      gameOverUpdate = updates.find((u) => u.type === 'game-over');
    }

    expect(gameOverUpdate?.type).toBe('game-over');
    if (gameOverUpdate?.type === 'game-over') {
      expect(gameOverUpdate.winnerId).toBe(1);
      expect(gameOverUpdate.reason).toBe('territory');
    }
  });

  it('declares an elimination victory when only one player still holds any territory', () => {
    const map = bigLandMap(60); // 3600 land tiles -- plenty stays unclaimed, so this can't also trip the territory condition
    const sim = new Simulation(map);
    const p2Spawn = map.index(32, 30);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(30, 30) });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: p2Spawn }); // never expands, stays at 1 tile

    let gameOverUpdate;
    for (let i = 0; i < 1500 && !gameOverUpdate; i++) {
      // re-commit a fresh force whenever the previous attack has spent itself,
      // expanding through the wilderness until P2 is actually reachable
      if (!sim.hasExpansionOrder(1)) {
        const target = bordersPlayer(sim, p2Spawn, 1) ? p2Spawn : anyNeutralLand(sim);
        if (target !== undefined) sim.enqueue(new ExpandExecution(1, target));
      }
      const updates = sim.step();
      gameOverUpdate = updates.find((u) => u.type === 'game-over');
    }

    expect(gameOverUpdate?.type).toBe('game-over');
    if (gameOverUpdate?.type === 'game-over') {
      expect(gameOverUpdate.winnerId).toBe(1);
      expect(gameOverUpdate.reason).toBe('elimination');
    }
  });

  it('never declares victory in a single-player sandbox', () => {
    const map = allLandMap(4); // tiny map, one player could easily claim all of it
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) });
    sim.enqueue(new ExpandExecution(1, map.index(3, 3)));

    let gameOverUpdate;
    for (let i = 0; i < 200; i++) {
      const updates = sim.step();
      gameOverUpdate ??= updates.find((u) => u.type === 'game-over');
    }

    expect(gameOverUpdate).toBeUndefined();
  });
});

describe('rail networks', () => {
  it('lays track when a factory joins nearby industry, and pays for the density', () => {
    const map = bigLandMap(80);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(40, 40) });
    const player = sim.state.players.get(1)!;
    player.gold = 20_000;
    for (let dy = -25; dy <= 25; dy++) {
      for (let dx = -25; dx <= 25; dx++) sim.state.setOwner(map.index(40 + dx, 40 + dy), 1);
    }

    sim.enqueue(new BuildExecution(1, map.index(30, 40), 'city'));
    sim.step();
    const capBefore = latestStats(sim.step()).maxPopulation;

    sim.enqueue(new BuildExecution(1, map.index(45, 40), 'factory'));
    const built = sim.step();

    const rail = built.filter((u) => u.type === 'rail-linked');
    expect(rail).toHaveLength(1);
    expect(rail[0].type === 'rail-linked' && rail[0].tiles.length).toBeGreaterThan(2);

    // A connected belt houses more people than the same buildings apart would.
    const stats = latestStats(sim.step());
    expect(stats.railLinks).toBe(1);
    expect(stats.maxPopulation).toBeGreaterThan(capBefore);
  });

  it('names cities after real places rather than numbering them', () => {
    const map = bigLandMap(80);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'Poland', color: 0xff0000, spawnTile: map.index(40, 40) });
    sim.state.players.get(1)!.gold = 20_000;
    for (let dy = -25; dy <= 25; dy++) {
      for (let dx = -25; dx <= 25; dx++) sim.state.setOwner(map.index(40 + dx, 40 + dy), 1);
    }

    sim.enqueue(new BuildExecution(1, map.index(30, 30), 'city'));
    sim.enqueue(new BuildExecution(1, map.index(48, 48), 'city'));
    const updates = [...sim.step(), ...sim.step()];

    const names = updates.flatMap((u) => (u.type === 'building-placed' && u.name ? [u.name] : []));
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2); // no nation ends up with two of the same
    for (const name of names) expect(name).not.toContain('Poland');
  });
});

/** The most recent player-stats update for player 1. */
function latestStats(updates: ReturnType<Simulation['step']>) {
  const stats = updates.filter((u) => u.type === 'player-stats' && u.playerId === 1);
  const last = stats.at(-1);
  if (last?.type !== 'player-stats') throw new Error('no player-stats in batch');
  return last;
}

describe('head-on invasions', () => {
  it('spends an outmatched counter-attack on blunting the invasion, without opening a second front', () => {
    const map = allLandMap(60);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 30) });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(40, 30) });

    // Grow both into contact.
    for (let i = 0; i < 240; i++) {
      if (!sim.hasExpansionOrder(1)) sim.enqueue(new ExpandExecution(1, anyNeutralLand(sim) ?? 0));
      if (!sim.hasExpansionOrder(2)) sim.enqueue(new ExpandExecution(2, anyNeutralLand(sim) ?? 0));
      sim.step();
    }
    expect(sim.bordersNation(1, 2)).toBe(true);

    // Let every wilderness push finish, so the only fronts left are the ones
    // this test creates.
    for (let i = 0; i < 200 && (sim.hasExpansionOrder(1) || sim.hasExpansionOrder(2)); i++) sim.step();
    expect(sim.hasExpansionOrder(1)).toBe(false);

    // P2 launches a heavy invasion; P1 answers with far less.
    const p2 = sim.state.players.get(2)!;
    p2.troops = 3000;
    p2.attackRatio = 1;
    sim.enqueue(new ExpandExecution(2, [...sim.state.tilesOwnedBy(1)][0]));
    sim.step();

    const p1 = sim.state.players.get(1)!;
    p1.troops = 200;
    p1.attackRatio = 1;
    sim.enqueue(new ExpandExecution(1, [...sim.state.tilesOwnedBy(2)][0]));
    const updates = sim.step();

    // Only one front is running: theirs, now lighter for having been met. And
    // it happens quietly -- being outmatched is an outcome, not an error.
    expect(updates.some((u) => u.type === 'action-rejected' && u.playerId === 1)).toBe(false);
    expect(sim.hasExpansionOrder(1)).toBe(false);
    expect(sim.hasExpansionOrder(2)).toBe(true);
  });
});
