import { describe, expect, it } from 'vitest';
import { Economy } from '../economy/Economy';
import { BuildExecution } from '../execution/executions/BuildExecution';
import { ExpandExecution } from '../execution/executions/ExpandExecution';
import type { Execution } from '../execution/Execution';
import { createPlayerState } from '../Game';
import { GameState } from '../GameState';
import { Terrain, TileMap } from '../TileMap';
import {
  AIController,
  CITY_STATE_LIMITS,
  MAJOR_POWER_LIMITS,
  type AILimits,
  type AIThinkContext,
} from './AIController';
import { DIFFICULTY_MODIFIERS } from './Difficulty';
import { PERSONALITY_ARCHETYPES, randomPersonality } from './Personality';
import { PseudoRandom } from '../PseudoRandom';

/** Difficulty with no blundering and a 1-tick cycle, so tests observe every decision. */
const DETERMINISTIC = { ...DIFFICULTY_MODIFIERS.normal, thinkIntervalTicks: 1, blunderChance: 0 };

function makeContext(state: GameState, economy: Economy, tick: number, enqueued: Execution[]): AIThinkContext {
  return {
    state,
    economy,
    canAttack: () => true,
    hasTradePact: () => false,
    proposeTradePact: () => {},
    hasExpansionOrder: () => false,
    enqueue: (execution) => enqueued.push(execution),
    tick,
  };
}

function setupState(size = 40, ownedRadius = 0) {
  const map = new TileMap(size, size, new Uint8Array(size * size).fill(Terrain.Plains));
  const state = new GameState(map);
  const spawnTile = map.index(20, 20);
  const player = createPlayerState({ id: 1, name: 'AI', color: 0xff0000, spawnTile });
  state.addPlayer(player);

  // Buildings occupy a multi-tile footprint, so tests that expect the AI to
  // build need it to actually own enough contiguous ground.
  for (let dy = -ownedRadius; dy <= ownedRadius; dy++) {
    for (let dx = -ownedRadius; dx <= ownedRadius; dx++) {
      state.setOwner(map.index(20 + dx, 20 + dy), 1);
    }
  }
  return { map, state, player };
}

describe('AIController', () => {
  it('only thinks on its own staggered tick, so many nations spread their work out', () => {
    const { state } = setupState();
    const economy = new Economy();
    const interval = 5;
    const ai = new AIController(1, PERSONALITY_ARCHETYPES.balanced, 42, {
      ...DIFFICULTY_MODIFIERS.normal,
      thinkIntervalTicks: interval,
      blunderChance: 0,
    });

    const thinkingTicks: number[] = [];
    for (let tick = 0; tick < interval * 3; tick++) {
      const enqueued: Execution[] = [];
      ai.maybeThink(makeContext(state, economy, tick, enqueued));
      if (enqueued.length > 0) thinkingTicks.push(tick);
    }

    // exactly one think per interval-length window, always the same offset
    expect(thinkingTicks).toHaveLength(3);
    const offsets = new Set(thinkingTicks.map((t) => t % interval));
    expect(offsets.size).toBe(1);
  });

  it('a pure economist (economicFocus=1) attempts to build when it has gold and a valid site', () => {
    const { state, player } = setupState(40, 4);
    player.gold = 5000;
    const economy = new Economy();
    const ai = new AIController(1, { ...PERSONALITY_ARCHETYPES.economist, economicFocus: 1 }, 7, DETERMINISTIC);

    const enqueued: Execution[] = [];
    for (let tick = 1; tick <= 5; tick++) {
      ai.maybeThink(makeContext(state, economy, tick, enqueued));
    }

    expect(enqueued.some((e) => e instanceof BuildExecution)).toBe(true);
  });

  it('never attempts to build with economicFocus=0, no matter how rich it is', () => {
    const { state, player } = setupState(40, 4);
    player.gold = 5000;
    const economy = new Economy();
    const ai = new AIController(1, { ...PERSONALITY_ARCHETYPES.aggressor, economicFocus: 0 }, 7, DETERMINISTIC);

    const enqueued: Execution[] = [];
    for (let tick = 1; tick <= 10; tick++) {
      ai.maybeThink(makeContext(state, economy, tick, enqueued));
    }

    expect(enqueued.some((e) => e instanceof BuildExecution)).toBe(false);
  });

  it('respects building footprints and spacing when picking a site', () => {
    // own only a small cluster, with a building already at its center
    const { map, state, player } = setupState(40, 2);
    player.gold = 5000;
    const economy = new Economy();
    economy.place(map, map.index(20, 20), 'farm', 1);

    const ai = new AIController(1, { ...PERSONALITY_ARCHETYPES.economist, economicFocus: 1 }, 7, DETERMINISTIC);
    const enqueued: Execution[] = [];
    for (let tick = 1; tick <= 10; tick++) {
      ai.maybeThink(makeContext(state, economy, tick, enqueued));
    }

    // the whole owned cluster sits inside the existing farm's clearance, so
    // the AI must not propose any build at all
    expect(enqueued.some((e) => e instanceof BuildExecution)).toBe(false);
  });

  it('sets its troop/attack sliders from its personality', () => {
    const economy = new Economy();

    const ratiosFor = (personality: (typeof PERSONALITY_ARCHETYPES)[keyof typeof PERSONALITY_ARCHETYPES]) => {
      const { state, player } = setupState();
      const ai = new AIController(1, personality, 3, DETERMINISTIC);
      ai.maybeThink(makeContext(state, economy, 1, []));
      return { troopRatio: player.targetTroopRatio, attackRatio: player.attackRatio };
    };

    const aggressor = ratiosFor(PERSONALITY_ARCHETYPES.aggressor);
    const economist = ratiosFor(PERSONALITY_ARCHETYPES.economist);

    // an aggressor keeps more of its people under arms and commits harder
    expect(aggressor.troopRatio).toBeGreaterThan(economist.troopRatio);
    expect(aggressor.attackRatio).toBeGreaterThan(economist.attackRatio);
  });

  it('targets a tile just beyond its own border, not a random far-off point', () => {
    const { map, state } = setupState();
    const economy = new Economy();
    const ai = new AIController(1, PERSONALITY_ARCHETYPES.balanced, 99, DETERMINISTIC);

    const enqueued: Execution[] = [];
    ai.maybeThink(makeContext(state, economy, 1, enqueued));

    const expand = enqueued.find((e): e is ExpandExecution => e instanceof ExpandExecution);
    expect(expand).toBeDefined();

    // the target must be directly adjacent to the single owned spawn tile
    const { x, y } = map.coordsOf(expand!.targetTile);
    expect(Math.abs(x - 20) + Math.abs(y - 20)).toBe(1);
  });

  it('a city state keeps creeping outward once settled, but far slower than a great power', () => {
    const expansionsWhenSated = (limits: AILimits) => {
      const { state, player } = setupState(40, 3);
      const economy = new Economy();
      const ai = new AIController(1, PERSONALITY_ARCHETYPES.aggressor, 7, DETERMINISTIC, limits);
      player.tileCount = 400; // well past any city state's comfortable size

      let expansions = 0;
      for (let tick = 1; tick <= 200; tick++) {
        const enqueued: Execution[] = [];
        ai.maybeThink(makeContext(state, economy, tick, enqueued));
        if (enqueued.some((e) => e instanceof ExpandExecution)) expansions++;
      }
      return expansions;
    };

    const cityState = expansionsWhenSated(CITY_STATE_LIMITS);
    const majorPower = expansionsWhenSated(MAJOR_POWER_LIMITS);

    expect(cityState).toBeGreaterThan(0); // still a live nation, not scenery
    expect(cityState).toBeLessThan(majorPower * 0.3); // but nowhere near the pace

    // Below its comfortable size it pushes at full speed.
    const { state, player } = setupState(40, 3);
    player.tileCount = 5;
    const ai = new AIController(1, PERSONALITY_ARCHETYPES.aggressor, 7, DETERMINISTIC, CITY_STATE_LIMITS);
    const early: Execution[] = [];
    ai.maybeThink(makeContext(state, new Economy(), 1, early));
    expect(early.some((e) => e instanceof ExpandExecution)).toBe(true);
  });

  it('a city state builds only a couple of buildings, where a great power keeps going', () => {
    const buildsAttempted = (limits: AILimits) => {
      const { map, state, player } = setupState(80, 19);
      const economy = new Economy();
      player.gold = 100_000;
      const ai = new AIController(1, PERSONALITY_ARCHETYPES.economist, 11, DETERMINISTIC, limits);

      let built = 0;
      for (let tick = 1; tick <= 400; tick++) {
        const enqueued: Execution[] = [];
        ai.maybeThink(makeContext(state, economy, tick, enqueued));
        for (const execution of enqueued) {
          if (!(execution instanceof BuildExecution)) continue;
          if (economy.canPlace(map, execution.tile, execution.buildingType, 1, (t) => state.ownerOf(t))) continue;
          economy.place(map, execution.tile, execution.buildingType, 1);
          built++;
        }
      }
      return built;
    };

    expect(buildsAttempted(CITY_STATE_LIMITS)).toBeLessThanOrEqual(CITY_STATE_LIMITS.maxBuildings);
    expect(buildsAttempted(MAJOR_POWER_LIMITS)).toBeGreaterThan(CITY_STATE_LIMITS.maxBuildings);
  });

  it('a city state keeps a thinner garrison than a great power with the same personality', () => {
    const garrisonOf = (limits: AILimits) => {
      const { state, player } = setupState();
      const ai = new AIController(1, PERSONALITY_ARCHETYPES.aggressor, 3, DETERMINISTIC, limits);
      ai.maybeThink(makeContext(state, new Economy(), 1, []));
      return player.targetTroopRatio;
    };

    // A thin garrison is exactly what makes a city state cheap to annex:
    // capture cost scales with the defender's troops per tile.
    expect(garrisonOf(CITY_STATE_LIMITS)).toBeLessThan(garrisonOf(MAJOR_POWER_LIMITS));
  });

  it('a blunder-prone difficulty measurably wastes turns compared to a flawless one', () => {
    const countDecisions = (blunderChance: number) => {
      const { state } = setupState();
      const economy = new Economy();
      const ai = new AIController(1, PERSONALITY_ARCHETYPES.balanced, 5, {
        ...DIFFICULTY_MODIFIERS.normal,
        thinkIntervalTicks: 1,
        blunderChance,
      });
      let decisions = 0;
      for (let tick = 1; tick <= 200; tick++) {
        const enqueued: Execution[] = [];
        ai.maybeThink(makeContext(state, economy, tick, enqueued));
        if (enqueued.length > 0) decisions++;
      }
      return decisions;
    };

    expect(countDecisions(0.8)).toBeLessThan(countDecisions(0));
  });
});

describe('randomPersonality', () => {
  it('is deterministic for a seed and produces varied traits across nations', () => {
    const a = randomPersonality(new PseudoRandom(1));
    const b = randomPersonality(new PseudoRandom(1));
    expect(a).toEqual(b);

    const aggressions = new Set<number>();
    const rng = new PseudoRandom(99);
    for (let i = 0; i < 20; i++) {
      aggressions.add(randomPersonality(rng).personality.aggression);
    }
    // 20 AI nations should not be 20 copies of a handful of templates
    expect(aggressions.size).toBeGreaterThan(10);
  });

  it('keeps every trait within 0..1', () => {
    const rng = new PseudoRandom(7);
    for (let i = 0; i < 50; i++) {
      const { personality } = randomPersonality(rng);
      for (const value of Object.values(personality)) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });
});
