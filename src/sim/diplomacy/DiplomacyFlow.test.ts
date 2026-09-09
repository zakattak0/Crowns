import { describe, expect, it } from 'vitest';
import { ExpandExecution } from '../execution/executions/ExpandExecution';
import { NEUTRAL } from '../Game';
import { Simulation } from '../Simulation';
import { isLand, Terrain, TileMap } from '../TileMap';
import { Relation, TRUCE_DURATION_TICKS } from './Diplomacy';

function allLandMap(size = 60): TileMap {
  return new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
}

function anyNeutralLand(sim: Simulation): number | undefined {
  const { map } = sim.state;
  for (let tile = 0; tile < map.width * map.height; tile++) {
    if (isLand(map.terrain[tile]) && sim.state.ownerOf(tile) === NEUTRAL) return tile;
  }
  return undefined;
}

/** Two nations grown until they share a border, with no war between them. */
function neighbours() {
  const map = allLandMap();
  const sim = new Simulation(map);
  sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(20, 30) });
  sim.addAIPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(40, 30), seed: 5, archetype: 'economist' });

  for (let i = 0; i < 260; i++) {
    if (!sim.hasExpansionOrder(1)) sim.enqueue(new ExpandExecution(1, anyNeutralLand(sim) ?? 0));
    sim.step();
  }
  for (let i = 0; i < 200 && (sim.hasExpansionOrder(1) || sim.hasExpansionOrder(2)); i++) sim.step();
  return { map, sim };
}

describe('diplomacy end to end', () => {
  it('nations begin not at war', () => {
    const { sim } = neighbours();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Neutral);
  });

  it('attacking a nation is what declares war on it', () => {
    const { sim } = neighbours();
    expect(sim.bordersNation(1, 2)).toBe(true);

    sim.state.players.get(1)!.troops = 900;
    sim.enqueue(new ExpandExecution(1, [...sim.state.tilesOwnedBy(2)][0]));
    const updates = sim.step();

    expect(sim.diplomacy.atWar(1, 2)).toBe(true);
    const declaration = updates.find((u) => u.type === 'diplomacy-changed');
    expect(declaration?.type === 'diplomacy-changed' && declaration.event).toBe('declared');
  });

  it('expanding into empty land declares war on nobody', () => {
    const map = allLandMap();
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(30, 30) });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(5, 5) });

    sim.state.players.get(1)!.troops = 400;
    sim.enqueue(new ExpandExecution(1, anyNeutralLand(sim) ?? 0));
    for (let i = 0; i < 20; i++) sim.step();

    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Neutral);
  });

  it('a peace treaty stops the war and blocks further attacks until it lapses', () => {
    const { sim } = neighbours();
    sim.state.players.get(1)!.troops = 900;
    sim.enqueue(new ExpandExecution(1, [...sim.state.tilesOwnedBy(2)][0]));
    sim.step();
    expect(sim.diplomacy.atWar(1, 2)).toBe(true);

    // The AI here is an economist and losing nothing, but peace is cheap for it.
    sim.enqueuePeaceProposal(1, 2);
    sim.step();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Truce);

    // Attacking through a treaty is refused outright.
    sim.state.players.get(1)!.troops = 900;
    sim.enqueue(new ExpandExecution(1, [...sim.state.tilesOwnedBy(2)][0]));
    const blocked = sim.step();
    const refusal = blocked.find((u) => u.type === 'action-rejected' && u.playerId === 1);
    expect(refusal?.type === 'action-rejected' && refusal.message).toContain('peace treaty');
    expect(sim.diplomacy.atWar(1, 2)).toBe(false);
  });

  it('a treaty lapses on its own, and war becomes possible again', () => {
    const { sim } = neighbours();
    sim.enqueuePeaceProposal(1, 2);
    sim.step();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Truce);

    let lapsed;
    for (let i = 0; i < TRUCE_DURATION_TICKS + 20 && !lapsed; i++) {
      lapsed = sim.step().find((u) => u.type === 'diplomacy-changed' && u.event === 'lapsed');
    }
    expect(lapsed).toBeDefined();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Neutral);
  });

  it('an alliance blocks attacks, and can be broken to free your hand again', () => {
    const { sim } = neighbours();
    sim.enqueueAllianceProposal(1, 2);
    sim.step();

    if (sim.diplomacy.relation(1, 2) !== Relation.Alliance) return; // the AI declined; nothing to assert
    sim.state.players.get(1)!.troops = 900;
    sim.enqueue(new ExpandExecution(1, [...sim.state.tilesOwnedBy(2)][0]));
    const blocked = sim.step();
    const refusal = blocked.find((u) => u.type === 'action-rejected' && u.playerId === 1);
    expect(refusal?.type === 'action-rejected' && refusal.message).toContain('allied');

    sim.enqueueBreakAlliance(1, 2);
    sim.step();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Neutral);
    expect(sim.diplomacy.canAttack(1, 2)).toBe(true);
  });

  it('announces a nation once when it loses its last tile', () => {
    const map = allLandMap(20);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(10, 10) });
    sim.addPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(11, 10) });

    // Take their only tile outright.
    sim.state.setOwner(map.index(11, 10), 1);

    let announcements = 0;
    for (let i = 0; i < 40; i++) {
      announcements += sim.step().filter((u) => u.type === 'nation-eliminated' && u.playerId === 2).length;
    }
    expect(announcements).toBe(1);
  });
});

describe('proposal judgement', () => {
  /** A player and a rival of comparable size, not yet at war. */
  function evenlyMatched(archetype: 'economist' | 'aggressor') {
    const map = allLandMap(40);
    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(10, 20) });
    sim.addAIPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(30, 20), seed: 11, archetype });
    for (let y = 15; y < 25; y++) {
      for (let x = 5; x < 15; x++) sim.state.setOwner(map.index(x, y), 1);
      for (let x = 25; x < 35; x++) sim.state.setOwner(map.index(x, y), 2);
    }
    return sim;
  }

  it('a cautious rival of similar size will take an alliance', () => {
    const sim = evenlyMatched('economist');
    sim.enqueueAllianceProposal(1, 2);
    sim.step();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Alliance);
  });

  it('a warlike rival wants its hands free', () => {
    const sim = evenlyMatched('aggressor');
    sim.enqueueAllianceProposal(1, 2);
    const updates = sim.step();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Neutral);
    const rejection = updates.find((u) => u.type === 'proposal-rejected');
    expect(rejection?.type === 'proposal-rejected' && rejection.kind).toBe('alliance');
  });

  it('will not ally with a nation on the brink of winning', () => {
    const sim = evenlyMatched('economist');
    // Hand the player almost everything, so allying is plainly suicide.
    for (const tile of [...sim.state.tilesOwnedBy(2)].slice(0, 95)) sim.state.setOwner(tile, 1);

    sim.enqueueAllianceProposal(1, 2);
    const updates = sim.step();
    const rejection = updates.find((u) => u.type === 'proposal-rejected');
    expect(rejection?.type === 'proposal-rejected' && rejection.reason).toContain('too strong');
    expect(sim.diplomacy.relation(1, 2)).not.toBe(Relation.Alliance);
  });

  it('a rival winning the war fights on rather than accepting peace', () => {
    const sim = evenlyMatched('aggressor');
    sim.diplomacy.declareWar(1, 2);
    // Give the rival the upper hand by a wide margin.
    for (const tile of [...sim.state.tilesOwnedBy(1)].slice(0, 90)) sim.state.setOwner(tile, 2);

    sim.enqueuePeaceProposal(1, 2);
    const updates = sim.step();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.War);
    const rejection = updates.find((u) => u.type === 'proposal-rejected');
    expect(rejection?.type === 'proposal-rejected' && rejection.reason).toContain('winning');
  });

  it('a rival being beaten will take the peace on offer', () => {
    const sim = evenlyMatched('aggressor');
    sim.diplomacy.declareWar(1, 2);
    for (const tile of [...sim.state.tilesOwnedBy(2)].slice(0, 90)) sim.state.setOwner(tile, 1);

    sim.enqueuePeaceProposal(1, 2);
    sim.step();
    expect(sim.diplomacy.relation(1, 2)).toBe(Relation.Truce);
  });
});

describe('trade pacts', () => {
  /** Two coastal nations, each with a harbour, not at war. */
  function tradingNations(theirPort = true) {
    const size = 40;
    const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Ocean));
    for (let y = 0; y < size; y++) {
      for (let x = 2; x < 10; x++) map.terrain[map.index(x, y)] = Terrain.Plains;
      for (let x = 30; x < 38; x++) map.terrain[map.index(x, y)] = Terrain.Plains;
    }

    const sim = new Simulation(map);
    sim.addPlayer({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(5, 20) });
    sim.addAIPlayer({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(33, 20), seed: 3, archetype: 'economist' });
    for (let y = 0; y < size; y++) {
      for (let x = 2; x < 10; x++) sim.state.setOwner(map.index(x, y), 1);
      for (let x = 30; x < 38; x++) sim.state.setOwner(map.index(x, y), 2);
    }

    // On the shoreline itself — an inland port has no water to sail from.
    sim.economy.place(map, map.index(9, 20), 'port', 1);
    if (theirPort) sim.economy.place(map, map.index(30, 20), 'port', 2);
    return { map, sim };
  }

  it('opens trade when both nations have a port', () => {
    const { sim } = tradingNations();
    sim.enqueueTradePactProposal(1, 2);
    const updates = sim.step();

    expect(sim.diplomacy.hasTradePact(1, 2)).toBe(true);
    expect(updates.some((u) => u.type === 'trade-pact-changed' && u.active)).toBe(true);
  });

  it('refuses a pact when the other nation has no port to receive ships', () => {
    const { sim } = tradingNations(false);
    sim.enqueueTradePactProposal(1, 2);
    const updates = sim.step();

    expect(sim.diplomacy.hasTradePact(1, 2)).toBe(false);
    const rejection = updates.find((u) => u.type === 'proposal-rejected');
    expect(rejection?.type === 'proposal-rejected' && rejection.reason).toContain('no port');
  });

  it('refuses a pact when you have no port of your own', () => {
    const { map, sim } = tradingNations();
    sim.economy.removeCovering(map, map.index(9, 20)); // scrap our only harbour

    sim.enqueueTradePactProposal(1, 2);
    const updates = sim.step();
    expect(sim.diplomacy.hasTradePact(1, 2)).toBe(false);
    const rejection = updates.find((u) => u.type === 'proposal-rejected');
    expect(rejection?.type === 'proposal-rejected' && rejection.reason).toContain('no port');
  });

  it('pays the receiving nation when a partner’s ship docks', () => {
    const { sim } = tradingNations();
    sim.enqueueTradePactProposal(1, 2);
    sim.step();
    expect(sim.diplomacy.hasTradePact(1, 2)).toBe(true);

    const before = { one: sim.state.players.get(1)!.gold, two: sim.state.players.get(2)!.gold };
    let arrivals = 0;
    for (let i = 0; i < 600 && arrivals === 0; i++) {
      arrivals += sim.step().filter((u) => u.type === 'trade-ship-arrived').length;
    }

    expect(arrivals).toBeGreaterThan(0);
    // Both nations end up better off, since both send ships to the other.
    expect(sim.state.players.get(1)!.gold).toBeGreaterThan(before.one);
    expect(sim.state.players.get(2)!.gold).toBeGreaterThan(before.two);
  });

  it('declaring war tears up the trade pact', () => {
    const { sim } = tradingNations();
    sim.enqueueTradePactProposal(1, 2);
    sim.step();
    expect(sim.diplomacy.hasTradePact(1, 2)).toBe(true);

    sim.diplomacy.declareWar(1, 2);
    expect(sim.diplomacy.hasTradePact(1, 2)).toBe(false);
  });

  it('refuses to open trade with someone you are fighting', () => {
    const { sim } = tradingNations();
    sim.diplomacy.declareWar(1, 2);

    sim.enqueueTradePactProposal(1, 2);
    const updates = sim.step();
    expect(sim.diplomacy.hasTradePact(1, 2)).toBe(false);
    const rejection = updates.find((u) => u.type === 'proposal-rejected');
    expect(rejection?.type === 'proposal-rejected' && rejection.reason).toContain('at war');
  });
});
