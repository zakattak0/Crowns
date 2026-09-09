import { buildingCost, BuildingType } from '../economy/BuildingType';
import {
  FACTORY_SUPPLIES_PER_TICK,
  FARM_FOOD_PER_TICK,
  FOOD_PER_POPULATION,
  SUPPLIES_PER_TROOP,
  type Economy,
} from '../economy/Economy';
import { BuildExecution } from '../execution/executions/BuildExecution';
import { ExpandExecution } from '../execution/executions/ExpandExecution';
import type { Execution } from '../execution/Execution';
import { NEUTRAL, type PlayerId, type PlayerState } from '../Game';
import type { GameState } from '../GameState';
import { PseudoRandom } from '../PseudoRandom';
import { isLand } from '../TileMap';
import type { DifficultyModifiers } from './Difficulty';
import type { Personality } from './Personality';

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

export interface AIThinkContext {
  state: GameState;
  economy: Economy;
  /** Whether this nation is permitted to attack that one — treaties bind the AI too. */
  canAttack(playerId: PlayerId, target: PlayerId): boolean;
  /** Whether two nations already trade, so the AI doesn't re-propose endlessly. */
  hasTradePact(a: PlayerId, b: PlayerId): boolean;
  /** Offers a trade pact. The receiving nation judges it on its own terms. */
  proposeTradePact(from: PlayerId, to: PlayerId): void;
  hasExpansionOrder(playerId: PlayerId): boolean;
  enqueue(execution: Execution): void;
  tick: number;
}

/** Food first (nothing survives starvation), then supplies, then growth and trade. */
const BUILD_PROGRESSION: BuildingType[] = [
  BuildingType.Farm,
  BuildingType.Factory,
  BuildingType.City,
  BuildingType.Port,
];
/** Cap how many owned tiles we sample when hunting for a build site, so 20 AI on a world map stay cheap. */
const BUILD_SITE_SAMPLES = 60;
const FRONTIER_SAMPLES = 40;

/** Scales how eagerly a commercially-minded nation goes looking for trade partners. */
const TRADE_SEEKING_RATE = 0.35;

/**
 * What separates a great power from a city state. A city state settles a
 * small home region, puts up a building or two, and then stops -- it exists
 * as a soft obstacle between the real contenders, not as a rival for the map.
 */
export interface AILimits {
  /** Land it will settle at full speed before easing off. */
  comfortableTiles: number;
  /**
   * Odds of pushing outward once past `comfortableTiles`. A city state never
   * stops growing -- a nation frozen at a fixed size reads as scenery -- it
   * just creeps, so the great powers outpace it and it stays a soft obstacle
   * rather than a rival for the map.
   */
  expansionChanceWhenSated: number;
  /** Total buildings it will ever put up. */
  maxBuildings: number;
  /** Scales how much of its population it keeps under arms — a thin garrison is cheap to overrun. */
  garrisonScale: number;
}

export const MAJOR_POWER_LIMITS: AILimits = {
  comfortableTiles: Number.POSITIVE_INFINITY,
  expansionChanceWhenSated: 1,
  maxBuildings: Number.POSITIVE_INFINITY,
  garrisonScale: 1,
};

export const CITY_STATE_LIMITS: AILimits = {
  comfortableTiles: 55,
  expansionChanceWhenSated: 0.08,
  maxBuildings: 3,
  garrisonScale: 0.45,
};

/**
 * Personality-weighted utility AI. Each think cycle it decides whether to
 * invest in economy or push its borders, biased by its trait vector, then
 * issues the exact same Execution commands a human player would -- so
 * there's no separate "AI rules path" that can drift out of sync.
 */
export class AIController {
  readonly playerId: PlayerId;
  readonly personality: Personality;
  private readonly rng: PseudoRandom;
  private readonly difficulty: DifficultyModifiers;
  private readonly limits: AILimits;
  private readonly thinkOffset: number;

  constructor(
    playerId: PlayerId,
    personality: Personality,
    seed: number,
    difficulty: DifficultyModifiers,
    limits: AILimits = MAJOR_POWER_LIMITS,
  ) {
    this.playerId = playerId;
    this.personality = personality;
    this.rng = new PseudoRandom(seed);
    this.difficulty = difficulty;
    this.limits = limits;
    this.thinkOffset = seed % difficulty.thinkIntervalTicks;
  }

  /** Staggers think cycles across nations so 20 AI never all decide on the same tick. */
  maybeThink(context: AIThinkContext): void {
    if (context.tick % this.difficulty.thinkIntervalTicks !== this.thinkOffset) return;
    if (this.rng.next() < this.difficulty.blunderChance) return; // fumbles the turn
    this.think(context);
  }

  private think(context: AIThinkContext): void {
    const player = context.state.players.get(this.playerId);
    if (!player) return;

    this.applyRatios(player);

    if (this.rng.next() < this.personality.economicFocus) {
      this.tryBuild(context, player);
    }
    if (!context.hasExpansionOrder(this.playerId) && this.wantsToExpand(player)) {
      this.tryExpand(context);
    }
    this.trySeekTrade(context);
  }

  /**
   * Looks for someone to trade with. AI nations doing this on their own is
   * what puts shipping on the map at all -- without it the sea lanes only
   * exist where the player personally negotiated them, and the world looks
   * dead.
   */
  private trySeekTrade(context: AIThinkContext): void {
    if (this.rng.next() > this.personality.economicFocus * TRADE_SEEKING_RATE) return;
    if (context.economy.countOwnedByType(this.playerId, BuildingType.Port) === 0) return;

    const candidates: PlayerId[] = [];
    for (const other of context.state.players.values()) {
      if (other.id === this.playerId) continue;
      if (other.tileCount === 0) continue;
      if (context.hasTradePact(this.playerId, other.id)) continue;
      // Fighting someone is not the moment to open a shipping lane to them.
      if (!context.canAttack(this.playerId, other.id) && context.hasTradePact(this.playerId, other.id)) continue;
      if (context.economy.countOwnedByType(other.id, BuildingType.Port) === 0) continue;
      candidates.push(other.id);
    }
    if (candidates.length === 0) return;

    context.proposeTradePact(this.playerId, candidates[this.rng.nextInt(0, candidates.length)]);
  }

  /**
   * Personality drives the same two sliders the player has: economic nations
   * staff more workers, aggressive ones keep a bigger army and throw more of
   * it into each attack.
   */
  private applyRatios(player: PlayerState): void {
    const garrison = clamp01(0.55 + this.personality.aggression * 0.35 - this.personality.economicFocus * 0.3);
    // A city state keeps only a token army, which is exactly what makes it a
    // speed bump rather than a war: thin garrisons are cheap to overrun.
    player.targetTroopRatio = clamp01(garrison * this.limits.garrisonScale);
    player.attackRatio = clamp01(0.15 + this.personality.aggression * 0.35 + this.personality.riskTolerance * 0.15);
  }

  /**
   * Full speed until its home region is settled, then only occasionally --
   * so a city state keeps nibbling outward without ever keeping pace.
   */
  private wantsToExpand(player: PlayerState): boolean {
    if (player.tileCount < this.limits.comfortableTiles) return true;
    return this.rng.next() < this.limits.expansionChanceWhenSated;
  }

  private tryBuild(context: AIThinkContext, player: PlayerState): void {
    if (this.totalBuildings(context) >= this.limits.maxBuildings) return;

    // Try the type it most wants first, then work down. Without the fallback a
    // landlocked nation fixates on a Port it can never site and stops building
    // anything at all.
    const preferred = this.pickNextBuildingType(context, player);
    for (const buildingType of [preferred, ...BUILD_PROGRESSION.filter((type) => type !== preferred)]) {
      const cost = buildingCost(buildingType, context.economy.countOwnedByType(this.playerId, buildingType));
      if (player.gold < cost) continue;

      const tile = this.pickBuildSite(context, buildingType);
      if (tile === undefined) continue;

      context.enqueue(new BuildExecution(this.playerId, tile, buildingType));
      return;
    }
  }

  /**
   * Shortages come first -- a starving nation builds farms, not ports. With
   * everyone fed it fills out the progression, then tops up whichever tier
   * has fallen thinnest.
   */
  private pickNextBuildingType(context: AIThinkContext, player: PlayerState): BuildingType {
    const farms = context.economy.countOwnedByType(this.playerId, BuildingType.Farm);
    const factories = context.economy.countOwnedByType(this.playerId, BuildingType.Factory);

    const foodBalance = farms * FARM_FOOD_PER_TICK - (player.troops + player.workers) * FOOD_PER_POPULATION;
    if (foodBalance <= 0) return BuildingType.Farm;

    const supplyBalance = factories * FACTORY_SUPPLIES_PER_TICK - player.troops * SUPPLIES_PER_TROOP;
    if (supplyBalance <= 0) return BuildingType.Factory;

    for (const type of BUILD_PROGRESSION) {
      if (context.economy.countOwnedByType(this.playerId, type) === 0) return type;
    }

    let scarcest = BUILD_PROGRESSION[0];
    let scarcestCount = Infinity;
    for (const type of BUILD_PROGRESSION) {
      const count = context.economy.countOwnedByType(this.playerId, type);
      if (count < scarcestCount) {
        scarcestCount = count;
        scarcest = type;
      }
    }
    return scarcest;
  }

  private totalBuildings(context: AIThinkContext): number {
    const counts = context.economy.countsByType(this.playerId);
    return counts.farm + counts.factory + counts.city + counts.port + counts.silo;
  }

  /** Samples owned tiles for one that satisfies the same placement rules the player must respect. */
  private pickBuildSite(context: AIThinkContext, type: BuildingType): number | undefined {
    const owned = [...context.state.tilesOwnedBy(this.playerId)];
    if (owned.length === 0) return undefined;

    const start = this.rng.nextInt(0, owned.length);
    const samples = Math.min(owned.length, BUILD_SITE_SAMPLES);
    for (let i = 0; i < samples; i++) {
      const tile = owned[(start + i * 7) % owned.length];
      const refusal = context.economy.canPlace(context.state.map, tile, type, this.playerId, (t) =>
        context.state.ownerOf(t),
      );
      if (refusal === undefined) return tile;
    }
    return undefined;
  }

  /**
   * Targets a tile just beyond the player's own border rather than a random
   * far-off point -- which is what makes AI nations actually collide with
   * each other instead of each quietly filling their own corner. Aggressive
   * and opportunistic personalities prefer pushing into an occupied
   * neighbor; cautious ones prefer free land.
   */
  private tryExpand(context: AIThinkContext): void {
    const { state } = context;
    const { map } = state;
    const owned = [...state.tilesOwnedBy(this.playerId)];
    if (owned.length === 0) return;

    const wantsFight = this.rng.next() < this.personality.aggression * 0.6 + this.personality.opportunism * 0.4;

    let fallbackTarget: number | undefined;
    let preferredTarget: number | undefined;

    const start = this.rng.nextInt(0, owned.length);
    const samples = Math.min(owned.length, FRONTIER_SAMPLES);
    for (let i = 0; i < samples && preferredTarget === undefined; i++) {
      const tile = owned[(start + i * 13) % owned.length];
      for (const neighbor of map.neighbors4(tile)) {
        if (!isLand(map.terrain[neighbor])) continue;
        const owner = state.ownerOf(neighbor);
        if (owner === this.playerId) continue;

        // An AI bound by a treaty or an alliance must respect it, or the
        // player's diplomacy would be worth nothing.
        const isEnemy = owner !== NEUTRAL;
        if (isEnemy && !context.canAttack(this.playerId, owner)) continue;

        if (isEnemy === wantsFight) {
          preferredTarget = neighbor;
          break;
        }
        fallbackTarget ??= neighbor;
      }
    }

    const target = preferredTarget ?? fallbackTarget;
    if (target !== undefined) {
      context.enqueue(new ExpandExecution(this.playerId, target));
    }
  }
}
