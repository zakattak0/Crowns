import { AIController, CITY_STATE_LIMITS, MAJOR_POWER_LIMITS } from './ai/AIController';
import { DIFFICULTY_MODIFIERS, type Difficulty } from './ai/Difficulty';
import {
  PERSONALITY_ARCHETYPES,
  randomPersonality,
  type Personality,
  type PersonalityArchetype,
} from './ai/Personality';
import {
  applyShortages,
  Economy,
  FACTORY_SUPPLIES_PER_TICK,
  FARM_FOOD_PER_TICK,
  FOOD_PER_POPULATION,
  SUPPLIES_PER_TROOP,
} from './economy/Economy';
import { Diplomacy } from './diplomacy/Diplomacy';
import {
  BreakAllianceExecution,
  BreakTradePactExecution,
  ProposeAllianceExecution,
  ProposeTradePactExecution,
  SueForPeaceExecution,
} from './diplomacy/DiplomacyExecutions';
import { GOLD_PER_RAIL_LINK_PER_TICK, Railroads } from './economy/Railroads';
import { TradeRoutes, tradeShipPosition } from './economy/TradeRoutes';
import { fleetPosition, NavalInvasions } from './military/NavalInvasion';
import {
  casualtiesFor,
  detonate,
  missilePosition,
  missileProgress,
  NUKE_BLAST_RADIUS,
  NUKE_FALLOUT_RADIUS,
  Nukes,
} from './military/Nuke';
import { NavalInvasionExecution } from './military/NavalInvasionExecution';
import { NukeExecution } from './military/NukeExecution';
import type { GameUpdate } from './events/GameUpdate';
import type { Execution } from './execution/Execution';
import { ExecutionManager } from './execution/ExecutionManager';
import { createPlayerState, NEUTRAL, population, type PlayerId, type PlayerSetup } from './Game';
import { GameState } from './GameState';
import { growPlayer, maxPopulation } from './Population';
import { PseudoRandom } from './PseudoRandom';
import { TerritoryExpansion } from './territory/TerritoryExpansion';
import { isLand, type TileMap } from './TileMap';

const CAPTURE_COSTS = {
  neutralCapture: 1,
  enemyAttackCost: 2.5,
  enemyDefenderCasualty: 1.5,
};

/** Controlling this share of the map's total land tiles wins outright. */
const TERRITORY_VICTORY_SHARE = 0.8;

export interface AIPlayerSpec extends PlayerSetup {
  archetype?: PersonalityArchetype;
  seed: number;
  /** Minor power: settles a small region, builds barely anything, easy to annex. */
  cityState?: boolean;
}

/**
 * Owns one tick's worth of work: run AI decisions, flush queued commands,
 * run territory expansion and the economy, grow players, and report what
 * changed. Framework-agnostic — the worker just calls step() in a loop;
 * nothing here knows about postMessage, Pixi, or React.
 */
export class Simulation {
  readonly state: GameState;
  readonly economy = new Economy();
  private readonly executionManager = new ExecutionManager();
  private readonly territoryExpansion = new TerritoryExpansion();
  private readonly navalInvasions = new NavalInvasions();
  private readonly nukes = new Nukes();
  /**
   * Seeded generator for outcomes the simulation itself decides -- currently
   * the ragged edge of a nuclear blast. Kept here so a replayed game produces
   * identical craters.
   */
  private readonly random: PseudoRandom;
  private readonly tradeRoutes = new TradeRoutes();
  private readonly railroads = new Railroads();
  readonly diplomacy = new Diplomacy();
  /** Personalities by player, so proposals can be judged by the nation receiving them. */
  private readonly personalities = new Map<PlayerId, Personality>();
  /** Nations that have already been reported dead, so it's announced once. */
  private readonly eliminated = new Set<PlayerId>();
  private readonly aiControllers: AIController[] = [];
  private readonly aiPlayerIds = new Set<PlayerId>();
  private readonly difficulty: Difficulty;
  private readonly totalLandTiles: number;
  private tick = 0;
  private gameOverAnnounced = false;

  constructor(map: TileMap, difficulty: Difficulty = 'normal') {
    this.state = new GameState(map);
    this.difficulty = difficulty;
    this.random = new PseudoRandom(map.width * 31 + map.height * 17 + 91);
    let landCount = 0;
    for (const terrain of map.terrain) {
      if (isLand(terrain)) landCount++;
    }
    this.totalLandTiles = landCount;
  }

  addPlayer(setup: PlayerSetup): void {
    const player = createPlayerState(setup);
    this.state.addPlayer(player);
    this.territoryExpansion.initPlayer(this.state, player.id);
  }

  /** Personality is randomized per seed unless an explicit archetype is requested. */
  addAIPlayer(setup: AIPlayerSpec): void {
    this.addPlayer(setup);
    const personality = setup.archetype
      ? PERSONALITY_ARCHETYPES[setup.archetype]
      : randomPersonality(new PseudoRandom(setup.seed)).personality;
    this.personalities.set(setup.id, personality);
    this.aiControllers.push(
      new AIController(
        setup.id,
        personality,
        setup.seed,
        DIFFICULTY_MODIFIERS[this.difficulty],
        setup.cityState ? CITY_STATE_LIMITS : MAJOR_POWER_LIMITS,
      ),
    );
    this.aiPlayerIds.add(setup.id);
  }

  enqueue(execution: Execution): void {
    this.executionManager.enqueue(execution);
  }

  /** Convenience for issuing a seaborne landing without importing the execution. */
  enqueueNavalInvasion(playerId: PlayerId, targetTile: number): void {
    this.enqueue(new NavalInvasionExecution(playerId, targetTile));
  }

  /** Convenience for ordering a strike without importing the execution. */
  enqueueNuke(playerId: PlayerId, targetTile: number): void {
    this.enqueue(new NukeExecution(playerId, targetTile));
  }

  /** Proposals are judged by the nation receiving them, using its own personality. */
  private readonly proposalJudge = { personalityOf: (id: PlayerId) => this.personalities.get(id) };

  enqueueAllianceProposal(playerId: PlayerId, targetId: PlayerId): void {
    this.enqueue(new ProposeAllianceExecution(playerId, targetId, this.proposalJudge));
  }

  enqueuePeaceProposal(playerId: PlayerId, targetId: PlayerId): void {
    this.enqueue(new SueForPeaceExecution(playerId, targetId, this.proposalJudge));
  }

  enqueueBreakAlliance(playerId: PlayerId, targetId: PlayerId): void {
    this.enqueue(new BreakAllianceExecution(playerId, targetId));
  }

  enqueueTradePactProposal(playerId: PlayerId, targetId: PlayerId): void {
    this.enqueue(new ProposeTradePactExecution(playerId, targetId, this.proposalJudge));
  }

  enqueueBreakTradePact(playerId: PlayerId, targetId: PlayerId): void {
    this.enqueue(new BreakTradePactExecution(playerId, targetId));
  }

  hasExpansionOrder(playerId: PlayerId): boolean {
    return this.territoryExpansion.hasActiveAttack(playerId);
  }

  /** Whether a nation can reach another's land on foot — i.e. can attack them at all. */
  bordersNation(playerId: PlayerId, other: PlayerId): boolean {
    return this.territoryExpansion.bordersOwner(this.state, playerId, other);
  }

  /** Troops currently at sea, so the HUD counts them as committed rather than lost. */
  private fleetTroops(playerId: PlayerId): number {
    let total = 0;
    for (const fleet of this.navalInvasions.active()) {
      if (fleet.playerId === playerId) total += fleet.troops;
    }
    return total;
  }

  get currentTick(): number {
    return this.tick;
  }

  step(): GameUpdate[] {
    this.tick++;
    const updates: GameUpdate[] = [];

    for (const controller of this.aiControllers) {
      controller.maybeThink({
        state: this.state,
        economy: this.economy,
        canAttack: (playerId, target) => this.diplomacy.canAttack(playerId, target),
        hasTradePact: (a, b) => this.diplomacy.hasTradePact(a, b),
        proposeTradePact: (from, to) => this.enqueueTradePactProposal(from, to),
        hasExpansionOrder: (playerId) => this.hasExpansionOrder(playerId),
        enqueue: (execution) => this.enqueue(execution),
        tick: this.tick,
      });
    }

    this.executionManager.flush({
      state: this.state,
      territoryExpansion: this.territoryExpansion,
      navalInvasions: this.navalInvasions,
      nukes: this.nukes,
      economy: this.economy,
      railroads: this.railroads,
      diplomacy: this.diplomacy,
      tick: this.tick,
      updates,
    });

    // A levelled building takes its sea lanes and its track with it.
    const razed = updates.filter((update) => update.type === 'building-destroyed');
    for (const update of razed) {
      this.tradeRoutes.portRemoved(update.tile);
      for (const link of this.railroads.buildingRemoved(update.tile)) {
        updates.push({ type: 'rail-removed', linkId: link.id });
      }
    }

    for (const { fleet, landingTile } of this.navalInvasions.step(this.state)) {
      this.territoryExpansion.establishBeachhead(this.state, fleet.playerId, landingTile, fleet.troops);
      updates.push({ type: 'fleet-landed', fleetId: fleet.id, playerId: fleet.playerId, tile: landingTile });
      updates.push({ type: 'tile-owner-changed', tile: landingTile, owner: fleet.playerId });
    }
    for (const fleet of this.navalInvasions.active()) {
      const { x, y } = fleetPosition(fleet, this.state.map);
      updates.push({ type: 'fleet-moved', fleetId: fleet.id, x, y });
    }

    for (const missile of this.nukes.step()) {
      const blast = detonate(this.state, this.economy, this.random, missile.targetTile, missile.playerId);

      const tilesLostByOwner = new Map<PlayerId, number>();
      for (const { tile, previousOwner } of blast.strippedTiles) {
        tilesLostByOwner.set(previousOwner, (tilesLostByOwner.get(previousOwner) ?? 0) + 1);
        updates.push({ type: 'tile-owner-changed', tile, owner: NEUTRAL });
      }
      for (const origin of blast.destroyedBuildings) {
        updates.push({ type: 'building-destroyed', tile: origin });
      }
      // tileCount is maintained by GameState.setOwner; only casualties here
      for (const [owner, tilesLost] of tilesLostByOwner) {
        const defender = this.state.players.get(owner);
        if (defender) defender.troops = Math.max(0, defender.troops - casualtiesFor(tilesLost));
      }

      updates.push({
        type: 'nuke-detonated',
        playerId: missile.playerId,
        missileId: missile.id,
        tile: missile.targetTile,
        blastRadius: NUKE_BLAST_RADIUS,
        falloutRadius: NUKE_FALLOUT_RADIUS,
      });
    }
    for (const missile of this.nukes.active()) {
      const { x, y } = missilePosition(missile, this.state.map);
      updates.push({ type: 'nuke-moved', missileId: missile.id, x, y, progress: missileProgress(missile) });
    }

    for (const delivery of this.tradeRoutes.step(this.state, this.economy, this.diplomacy, this.tick)) {
      const owner = this.state.players.get(delivery.ship.ownerId);
      if (owner && delivery.originGold > 0) owner.gold += delivery.originGold;
      // A foreign arrival pays the harbour it docked at, not the flag it flies.
      const host = this.state.players.get(delivery.ship.destinationOwnerId);
      if (host && delivery.destinationGold > 0) host.gold += delivery.destinationGold;
      updates.push({
        type: 'trade-ship-arrived',
        shipId: delivery.ship.id,
        ownerId: delivery.ship.ownerId,
        gold: delivery.originGold + delivery.destinationGold,
      });
    }
    for (const ship of this.tradeRoutes.active()) {
      if (ship.progress === 0) {
        updates.push({
          type: 'trade-ship-launched',
          shipId: ship.id,
          ownerId: ship.ownerId,
          originPort: ship.originPort,
          destinationPort: ship.destinationPort,
        });
      }
      const { x, y } = tradeShipPosition(ship, this.state.map);
      updates.push({ type: 'trade-ship-moved', shipId: ship.id, x, y });
    }

    const expansion = this.territoryExpansion.step(this.state, CAPTURE_COSTS);
    for (const { tile, owner } of expansion.captures) {
      updates.push({ type: 'tile-owner-changed', tile, owner });
    }
    for (const front of expansion.progress) {
      updates.push({ type: 'attack-progress', ...front });
    }
    for (const { attackId, playerId } of expansion.ended) {
      updates.push({ type: 'attack-ended', attackId, playerId });
    }

    const aiGoldMultiplier = DIFFICULTY_MODIFIERS[this.difficulty].goldMultiplier;

    for (const player of this.state.players.values()) {
      const before = player.gold;
      const outcome = this.economy.step(
        player.id,
        { gold: player.gold, food: player.food, supplies: player.supplies },
        player.workers,
        player.troops,
      );
      const earned = outcome.resources.gold - before;
      player.gold = before + earned * (this.aiPlayerIds.has(player.id) ? aiGoldMultiplier : 1);
      player.food = outcome.resources.food;
      player.supplies = outcome.resources.supplies;
      applyShortages(player, outcome);

      const buildingCounts = this.economy.countsByType(player.id);
      const railLinks = this.railroads.linkCount(player.id);
      // Rail concentrates people and trade: a connected industrial belt both
      // houses more of them and pays better than the same buildings scattered.
      player.gold += railLinks * GOLD_PER_RAIL_LINK_PER_TICK;
      growPlayer(player, buildingCounts.factory, buildingCounts.city, railLinks);

      updates.push({
        type: 'player-stats',
        playerId: player.id,
        troops: player.troops,
        workers: player.workers,
        population: population(player),
        maxPopulation: maxPopulation(player.tileCount, buildingCounts.city, railLinks),
        committedForce: this.territoryExpansion.committedForce(player.id) + this.fleetTroops(player.id),
        tileCount: player.tileCount,
        gold: player.gold,
        food: player.food,
        supplies: player.supplies,
        foodBalance: buildingCounts.farm * FARM_FOOD_PER_TICK - population(player) * FOOD_PER_POPULATION,
        supplyBalance: buildingCounts.factory * FACTORY_SUPPLIES_PER_TICK - player.troops * SUPPLIES_PER_TROOP,
        foodShortage: outcome.foodShortage,
        supplyShortage: outcome.supplyShortage,
        buildingCounts,
        railLinks,
        targetTroopRatio: player.targetTroopRatio,
        attackRatio: player.attackRatio,
      });
    }

    // Treaties and alliances run out on their own, which is what keeps the
    // diplomatic map moving instead of freezing after the first few deals.
    for (const lapsed of this.diplomacy.step(this.tick)) {
      updates.push({
        type: 'diplomacy-changed',
        a: lapsed.a,
        b: lapsed.b,
        relation: 'neutral',
        event: 'lapsed',
        expiresAtTick: 0,
      });
    }

    for (const player of this.state.players.values()) {
      if (player.tileCount > 0 || this.eliminated.has(player.id)) continue;
      this.eliminated.add(player.id);
      this.diplomacy.forget(player.id);
      updates.push({ type: 'nation-eliminated', playerId: player.id });
    }

    if (!this.gameOverAnnounced) {
      const outcome = this.checkVictoryCondition();
      if (outcome) {
        this.gameOverAnnounced = true;
        updates.push({ type: 'game-over', winnerId: outcome.winnerId, reason: outcome.reason });
      }
    }

    updates.push({ type: 'tick', tick: this.tick });
    return updates;
  }

  private checkVictoryCondition(): { winnerId: PlayerId; reason: 'territory' | 'elimination' } | undefined {
    if (this.state.players.size < 2) return undefined;

    for (const player of this.state.players.values()) {
      if (player.tileCount / this.totalLandTiles >= TERRITORY_VICTORY_SHARE) {
        return { winnerId: player.id, reason: 'territory' };
      }
    }

    const stillStanding = [...this.state.players.values()].filter((p) => p.tileCount > 0);
    if (stillStanding.length === 1) {
      return { winnerId: stillStanding[0].id, reason: 'elimination' };
    }

    return undefined;
  }
}
