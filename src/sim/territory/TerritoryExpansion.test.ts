import { describe, expect, it } from 'vitest';
import { createPlayerState, NEUTRAL } from '../Game';
import { GameState } from '../GameState';
import { Terrain, TileMap } from '../TileMap';
import { TerritoryExpansion, type CaptureCosts } from './TerritoryExpansion';

const COSTS: CaptureCosts = { neutralCapture: 1, enemyAttackCost: 2.5, enemyDefenderCasualty: 1.5 };

/**
 * A one-tile-tall strip. Every nation is a contiguous run of tiles, so "did
 * territory teleport?" reduces to "are the tiles still consecutive?".
 */
function strip(width = 20) {
  const map = new TileMap(width, 1, new Uint8Array(width).fill(Terrain.Plains));
  const state = new GameState(map);
  state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile: 0 }));
  state.addPlayer(createPlayerState({ id: 2, name: 'P2', color: 0x0000ff, spawnTile: width - 1 }));

  const expansion = new TerritoryExpansion();
  expansion.initPlayer(state, 1);
  expansion.initPlayer(state, 2);
  return { map, state, expansion };
}

const tilesOf = (state: GameState, playerId: number) => [...state.tilesOwnedBy(playerId)].sort((a, b) => a - b);

/** On a strip, contiguous territory is a run of consecutive indices. */
function isContiguous(tiles: number[]): boolean {
  return tiles.every((tile, i) => i === 0 || tile === tiles[i - 1] + 1);
}

describe('TerritoryExpansion', () => {
  it('counter-attacks from the border it still holds, not the one it was pushed off', () => {
    // Regression: border entries were recorded when first reached and never
    // retracted when ground was lost. After P2 pushed P1 back, the tiles P1
    // *used* to border sat several tiles deep inside P2's land -- and P1's
    // counter-attack seeded on them at distance zero, so its territory
    // reappeared behind enemy lines instead of advancing from the real front.
    const { state, expansion } = strip();

    // Both fill the strip until they meet in the middle.
    expansion.launchAttack(state, 1, NEUTRAL, 400);
    expansion.launchAttack(state, 2, NEUTRAL, 400);
    for (let i = 0; i < 60; i++) expansion.step(state, COSTS);

    const p1AtPeak = tilesOf(state, 1);
    expect(p1AtPeak.length).toBeGreaterThan(3);
    expect(isContiguous(p1AtPeak)).toBe(true);

    // P2 drives several tiles into P1.
    state.players.get(2)!.troops = 0;
    expansion.launchAttack(state, 2, 1, 60);
    for (let i = 0; i < 40; i++) expansion.step(state, COSTS);

    const p1Pushed = tilesOf(state, 1);
    expect(p1Pushed.length).toBeLessThan(p1AtPeak.length - 1); // really lost ground

    // P1's old border tiles are now several tiles deep inside P2's land.
    const gapToOldBorder = p1AtPeak.length - p1Pushed.length;
    expect(gapToOldBorder).toBeGreaterThan(2);

    // Counter-attack with a force small enough to take one tile per tick, so
    // the very first tile it takes reveals where it thinks its border is.
    state.players.get(1)!.troops = 0;
    expansion.launchAttack(state, 1, 2, 20);
    expansion.step(state, COSTS);

    const afterOneTick = tilesOf(state, 1);
    expect(afterOneTick.length).toBe(p1Pushed.length + 1); // exactly one tile taken
    expect(isContiguous(afterOneTick)).toBe(true); // and it joined onto the real front

    for (let i = 0; i < 40; i++) expansion.step(state, COSTS);

    const p1After = tilesOf(state, 1);
    expect(p1After.length).toBeGreaterThan(p1Pushed.length); // it did retake ground
    expect(isContiguous(p1After)).toBe(true); // and every tile of it still joins up
  });

  it('a landing overseas does not starve the war at home', () => {
    // Two islands. The nation is already pushing into wilderness at home when
    // it lands abroad; both fronts must keep advancing. With one shared,
    // capital-relative front the beachhead sits at distance zero and takes
    // every tile of the budget forever.
    const width = 60;
    const map = new TileMap(width, 1, new Uint8Array(width).fill(Terrain.Ocean));
    for (let x = 0; x < 20; x++) map.terrain[x] = Terrain.Plains; // home island
    for (let x = 30; x < width; x++) map.terrain[x] = Terrain.Plains; // overseas

    const state = new GameState(map);
    state.addPlayer(createPlayerState({ id: 1, name: 'P1', color: 0xff0000, spawnTile: 0 }));
    const expansion = new TerritoryExpansion();
    expansion.initPlayer(state, 1);

    expansion.launchAttack(state, 1, NEUTRAL, 60);
    for (let i = 0; i < 3; i++) expansion.step(state, COSTS);

    const homeBefore = tilesOf(state, 1).length;
    expect(homeBefore).toBeLessThan(20); // still room to advance at home
    expansion.establishBeachhead(state, 1, 30, 60);

    for (let i = 0; i < 25; i++) expansion.step(state, COSTS);

    const home = tilesOf(state, 1).filter((tile) => tile < 20).length;
    const overseas = tilesOf(state, 1).filter((tile) => tile >= 30).length;

    expect(overseas).toBeGreaterThan(1); // the beachhead expanded
    expect(home).toBeGreaterThan(homeBefore); // and the home front kept moving
  });
});

describe('head-on invasions', () => {
  /**
   * Two nations grown outward until they meet in the middle of a strip. They
   * have to expand into contact rather than being handed territory, so each
   * one's border is recorded the way the simulation records it.
   */
  function facingNations(width = 40) {
    const { map, state, expansion } = strip(width);
    expansion.launchAttack(state, 1, NEUTRAL, 400);
    expansion.launchAttack(state, 2, NEUTRAL, 400);
    for (let i = 0; i < 60; i++) expansion.step(state, COSTS);

    // Both fronts have run out of wilderness and disbanded by now.
    expect(expansion.hasActiveAttack(1)).toBe(false);
    expect(expansion.hasActiveAttack(2)).toBe(false);
    return { map, state, expansion };
  }

  it('a smaller counter-attack is spent blunting the invasion instead of running alongside it', () => {
    const { state, expansion } = facingNations();
    expansion.launchAttack(state, 2, 1, 100); // P2 invades

    const counter = expansion.launchAttack(state, 1, 2, 40); // P1 counters, outnumbered
    expect(counter).toBeUndefined(); // no second front opens

    // P2's invasion survives, but 40 troops lighter.
    expect(expansion.committedForce(2)).toBeCloseTo(60, 5);
    expect(expansion.committedForce(1)).toBe(0);
  });

  it('a bigger counter-attack destroys the invasion and pushes on with the difference', () => {
    const { state, expansion } = facingNations();
    expansion.launchAttack(state, 2, 1, 100);

    const counter = expansion.launchAttack(state, 1, 2, 260);
    expect(counter).toBeDefined(); // the front reverses

    expect(expansion.committedForce(2)).toBe(0); // their invasion is broken
    expect(expansion.committedForce(1)).toBeCloseTo(160, 5); // ours carries the remainder
  });

  it('only one side ends up holding ground after a head-on clash', () => {
    const { state, expansion } = facingNations();
    state.players.get(1)!.troops = 0;
    state.players.get(2)!.troops = 0;

    const p1Before = tilesOf(state, 1).length;
    expansion.launchAttack(state, 2, 1, 90);
    expansion.launchAttack(state, 1, 2, 300);
    for (let i = 0; i < 40; i++) expansion.step(state, COSTS);

    // P1 won the clash, so the border moved P1's way -- it never oscillated.
    expect(tilesOf(state, 1).length).toBeGreaterThan(p1Before);
    expect(isContiguous(tilesOf(state, 1))).toBe(true);
    expect(isContiguous(tilesOf(state, 2))).toBe(true);
  });

  it('leaves wilderness pushes alone — only nations fight back', () => {
    const { state, expansion } = facingNations();
    expansion.launchAttack(state, 2, 1, 100);

    // P1 pushing into open ground is a separate war and must not be absorbed.
    expect(expansion.launchAttack(state, 1, NEUTRAL, 50)).toBeDefined();
    expect(expansion.committedForce(2)).toBeCloseTo(100, 5);
  });
});
