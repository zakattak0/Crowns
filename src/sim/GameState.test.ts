import { describe, expect, it } from 'vitest';
import { createPlayerState, NEUTRAL } from './Game';
import { GameState } from './GameState';
import { Terrain, TileMap } from './TileMap';

function setup(size = 5) {
  const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
  const state = new GameState(map);
  return { map, state };
}

describe('GameState.tilesOwnedBy', () => {
  it('starts with just the spawn tile after addPlayer', () => {
    const { map, state } = setup();
    const spawnTile = map.index(2, 2);
    state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile }));

    expect([...state.tilesOwnedBy(1)]).toEqual([spawnTile]);
  });

  it('grows as setOwner assigns more tiles to the same player', () => {
    const { map, state } = setup();
    const spawnTile = map.index(0, 0);
    state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile }));

    state.setOwner(map.index(1, 0), 1);
    state.setOwner(map.index(0, 1), 1);

    expect(state.tilesOwnedBy(1).size).toBe(3);
    expect(state.tilesOwnedBy(1).has(map.index(1, 0))).toBe(true);
  });

  it('removes a tile from its previous owner when reassigned', () => {
    const { map, state } = setup();
    state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) }));
    state.addPlayer(createPlayerState({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(4, 4) }));

    const contested = map.index(2, 2);
    state.setOwner(contested, 1);
    expect(state.tilesOwnedBy(1).has(contested)).toBe(true);

    state.setOwner(contested, 2);
    expect(state.tilesOwnedBy(1).has(contested)).toBe(false);
    expect(state.tilesOwnedBy(2).has(contested)).toBe(true);
  });

  it('returns an empty set for a player with no tiles', () => {
    const { state } = setup();
    expect(state.tilesOwnedBy(999).size).toBe(0);
  });

  it('keeps tileCount exactly in sync with the owned-tile set through captures and losses', () => {
    const { map, state } = setup(8);
    state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) }));
    state.addPlayer(createPlayerState({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: map.index(7, 7) }));

    const expectConsistent = () => {
      for (const id of [1, 2]) {
        expect(state.players.get(id)!.tileCount).toBe(state.tilesOwnedBy(id).size);
      }
    };
    expectConsistent();

    // P1 claims neutral ground
    for (let x = 1; x <= 4; x++) state.setOwner(map.index(x, 0), 1);
    expectConsistent();
    expect(state.players.get(1)!.tileCount).toBe(5);

    // P2 conquers some of it -- both sides' counts must move together
    state.setOwner(map.index(4, 0), 2);
    state.setOwner(map.index(3, 0), 2);
    expectConsistent();
    expect(state.players.get(1)!.tileCount).toBe(3);
    expect(state.players.get(2)!.tileCount).toBe(3);

    // a nuke returns tiles to neutral
    state.setOwner(map.index(3, 0), NEUTRAL);
    expectConsistent();
    expect(state.players.get(2)!.tileCount).toBe(2);

    // re-assigning a tile to its current owner must not double-count
    state.setOwner(map.index(0, 0), 1);
    expectConsistent();
  });

  it('removes a tile from ownedTiles when set back to NEUTRAL', () => {
    const { map, state } = setup();
    state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile: map.index(0, 0) }));
    const tile = map.index(1, 1);
    state.setOwner(tile, 1);
    expect(state.tilesOwnedBy(1).has(tile)).toBe(true);

    state.setOwner(tile, NEUTRAL);
    expect(state.tilesOwnedBy(1).has(tile)).toBe(false);
  });
});
