import { NEUTRAL, type PlayerId } from '../Game';
import type { GameState } from '../GameState';
import { isLand, TERRAIN_COST_MULTIPLIER } from '../TileMap';

export interface TileCapture {
  tile: number;
  owner: PlayerId;
}

/** Live state of an in-flight attack, for the on-map troop overlay. */
export interface AttackProgress {
  attackId: number;
  playerId: PlayerId;
  /** Centre of the advancing front, in tile coordinates. */
  x: number;
  y: number;
  /** Troops still in the field, which falls as ground is taken. */
  force: number;
  /** What was committed when the order was given, for the progress bar. */
  initialForce: number;
}

export interface AttackEnded {
  attackId: number;
  playerId: PlayerId;
}

export interface ExpansionResult {
  captures: TileCapture[];
  progress: AttackProgress[];
  ended: AttackEnded[];
}

export interface CaptureCosts {
  /** Base troop cost to claim an unowned land tile, before terrain multiplier. */
  neutralCapture: number;
  /** Base troop cost to conquer a tile owned by another player -- steeper, since it's combat. */
  enemyAttackCost: number;
  /** Troops the defender loses per tile of theirs that falls. */
  enemyDefenderCasualty: number;
}

/** Below this the remaining force is too small to take anything and disbands. */
const MIN_USEFUL_FORCE = 1;

/**
 * Troops-per-tile at which a defender is considered "well garrisoned".
 * Density is measured against this rather than used raw -- otherwise a
 * one-tile nation sitting on its whole starting army has enormous density
 * and becomes effectively unkillable.
 */
const REFERENCE_DEFENSE_DENSITY = 25;

/** Most a dense garrison can multiply the cost of taking one of its tiles. */
const MAX_DEFENSE_MULTIPLIER = 3;

/**
 * Troops in the field per tile taken each tick. A bigger army doesn't just
 * conquer *more* -- it conquers *faster*, so committing 5,000 troops visibly
 * steamrolls where 200 creeps.
 */
const TROOPS_PER_TILE_PER_TICK = 14;

/** Ceiling on tiles per tick, so even an enormous army advances readably. */
const MAX_TILES_PER_TICK = 30;

/**
 * How many separate fronts one nation can run at once. Fighting on several
 * fronts is the point -- a beachhead abroad must not cancel the war at home
 * -- but each one is a real army, so they can't multiply without limit.
 */
const MAX_CONCURRENT_ATTACKS = 6;

function tilesPerTick(force: number): number {
  return Math.max(1, Math.min(MAX_TILES_PER_TICK, Math.floor(force / TROOPS_PER_TILE_PER_TICK)));
}

/**
 * An in-flight attack. Troops are deducted from the player's pool the moment
 * the order is given and live here until they're spent taking tiles or the
 * attack ends and survivors march home. This is what stops a player from
 * expanding endlessly: every push costs a real slice of the army, and you
 * have to wait for it to regrow.
 *
 * An attack is aimed at an *owner*, not a tile: ordering an attack on
 * wilderness pushes into every stretch of wilderness that front touches, and
 * ordering one on a nation presses the whole border with them.
 *
 * Each attack carries its own front, measured from where *it* started. A
 * shared, capital-relative front would mean a landing overseas -- distance
 * zero from its beachhead -- permanently outranking the war back home and
 * starving it of every tile of the budget.
 */
interface Attack {
  id: number;
  playerId: PlayerId;
  /** Whose land this attack takes: NEUTRAL for wilderness, else a nation. */
  targetOwner: PlayerId;
  /** Troops still available to this attack. */
  force: number;
  initialForce: number;
  /** This attack's advancing edge: tile -> cost-weighted distance from its start. */
  front: Map<number, number>;
}

/**
 * Cost-weighted flood expansion. Each player keeps a border set -- every land
 * tile touching their territory that isn't theirs -- which is what new
 * attacks are seeded from and what decides who they can reach at all.
 */
export class TerritoryExpansion {
  private border = new Map<PlayerId, Set<number>>();
  private attacks: Attack[] = [];
  private nextAttackId = 1;

  initPlayer(state: GameState, playerId: PlayerId): void {
    this.border.set(playerId, new Set());
    this.extendBorder(state, playerId, state.players.get(playerId)!.spawnTile);
  }

  /**
   * Commits a force against everything the target owner holds along the given
   * stretch of border. An order that reinforces a front already advancing
   * merges into it; one against ground no current attack touches -- a second
   * front -- becomes its own attack.
   */
  launchAttack(
    state: GameState,
    playerId: PlayerId,
    targetOwner: PlayerId,
    force: number,
    seedTiles?: number[],
  ): number | undefined {
    // Two armies marching into each other fight, they don't pass through.
    // Without this, an invasion and its counter-invasion both run and the
    // border thrashes tile-by-tile between them instead of one side winning.
    const remaining = this.resolveHeadOnClash(playerId, targetOwner, force);
    if (remaining < MIN_USEFUL_FORCE) return undefined; // spent entirely on breaking their push
    force = remaining;

    const seeds = seedTiles ?? this.seedsAgainst(state, playerId, targetOwner);

    for (const attack of this.attacks) {
      if (attack.playerId !== playerId || attack.targetOwner !== targetOwner) continue;
      if (!seeds.some((tile) => attack.front.has(tile))) continue;

      attack.force += force;
      attack.initialForce += force;
      for (const tile of seeds) if (!attack.front.has(tile)) attack.front.set(tile, 0);
      return attack.id;
    }

    const mine = this.attacks.filter((attack) => attack.playerId === playerId);
    if (mine.length >= MAX_CONCURRENT_ATTACKS) {
      // Already stretched across every front we can run: reinforce the oldest
      // rather than opening one more the nation can't supply.
      const oldest = mine[0];
      oldest.force += force;
      oldest.initialForce += force;
      return oldest.id;
    }

    const attack: Attack = {
      id: this.nextAttackId++,
      playerId,
      targetOwner,
      force,
      initialForce: force,
      front: new Map(seeds.map((tile) => [tile, 0])),
    };
    this.attacks.push(attack);
    return attack.id;
  }

  /**
   * Grinds a new attack against any invasion the target already has coming the
   * other way, one-for-one. The smaller force is destroyed outright; the
   * larger carries the difference forward. So a counter-invasion that
   * outweighs the invasion doesn't merely stop it -- it breaks it and pushes
   * on into their ground, which is what "reversing the front" should mean.
   *
   * Returns whatever force is left to actually attack with.
   */
  private resolveHeadOnClash(playerId: PlayerId, targetOwner: PlayerId, force: number): number {
    if (targetOwner === NEUTRAL) return force; // wilderness doesn't fight back

    let remaining = force;
    for (const enemy of this.attacks) {
      if (remaining <= 0) break;
      if (enemy.playerId !== targetOwner || enemy.targetOwner !== playerId) continue;

      const clash = Math.min(remaining, enemy.force);
      enemy.force -= clash;
      remaining -= clash;
      // A gutted attack ends on the next step, handing back what little is left.
    }
    return remaining;
  }

  hasActiveAttack(playerId: PlayerId): boolean {
    return this.attacks.some((attack) => attack.playerId === playerId);
  }

  /**
   * Whether a player's border touches any land held by `owner` -- you can
   * only attack what you can actually reach on foot, so this is what decides
   * whether an attack order is possible at all.
   */
  bordersOwner(state: GameState, playerId: PlayerId, owner: PlayerId): boolean {
    const border = this.border.get(playerId);
    if (!border) return false;
    for (const tile of border) {
      if (state.ownerOf(tile) === owner && this.isReachable(state, playerId, tile)) return true;
    }
    return false;
  }

  /**
   * Whether the player holds land directly beside this tile -- the only ground
   * an army can actually step onto.
   *
   * Border and front entries are recorded when they're first reached, but
   * losing ground doesn't retract them: push a nation back and the tiles it
   * once bordered are still sitting in its set, now deep inside the
   * conqueror's territory. Without this check a counter-attack seeds on that
   * stale line and the nation "expands" from a frontier it no longer holds,
   * teleporting territory across the map.
   */
  private isReachable(state: GameState, playerId: PlayerId, tile: number): boolean {
    for (const neighbor of state.map.neighbors4(tile)) {
      if (state.ownerOf(neighbor) === playerId) return true;
    }
    return false;
  }

  /**
   * Establishes a beachhead: seizes the landing tile outright (the fleet's
   * troops paid for the crossing) and opens a front around it, so an overseas
   * landing expands inland like any other -- without disturbing the fronts
   * the nation is already running at home.
   */
  establishBeachhead(state: GameState, playerId: PlayerId, landingTile: number, force: number): boolean {
    if (!this.border.has(playerId)) this.border.set(playerId, new Set());

    const previousOwner = state.ownerOf(landingTile);
    if (previousOwner !== playerId) {
      if (previousOwner !== NEUTRAL) {
        const defender = state.players.get(previousOwner);
        if (defender) defender.troops = Math.max(0, defender.troops - force * 0.25);
      }
      state.setOwner(landingTile, playerId);
    }
    this.extendBorder(state, playerId, landingTile);

    // The landing presses on against whoever holds the ground around it.
    const targetOwner = previousOwner === playerId ? NEUTRAL : previousOwner;
    const seeds: number[] = [];
    for (const neighbor of state.map.neighbors4(landingTile)) {
      if (!isLand(state.map.terrain[neighbor])) continue;
      if (state.ownerOf(neighbor) === targetOwner) seeds.push(neighbor);
    }

    this.launchAttack(state, playerId, targetOwner, force, seeds);
    return true;
  }

  /** Troops currently committed to in-flight attacks, for HUD display. */
  committedForce(playerId: PlayerId): number {
    let total = 0;
    for (const attack of this.attacks) {
      if (attack.playerId === playerId) total += attack.force;
    }
    return total;
  }

  step(state: GameState, costs: CaptureCosts): ExpansionResult {
    const captures: TileCapture[] = [];
    const progress: AttackProgress[] = [];
    const ended: AttackEnded[] = [];
    const surviving: Attack[] = [];

    for (const attack of this.attacks) {
      const player = state.players.get(attack.playerId);
      if (!player) {
        ended.push({ attackId: attack.id, playerId: attack.playerId });
        continue;
      }

      const budget = tilesPerTick(attack.force);
      let stalled = false;
      let taken = 0;

      // Advance ring by ring: gather the whole reachable front, take it, and
      // if the army still has moves left this tick, gather the next ring.
      // Working a ring at a time is what keeps the border advancing evenly
      // instead of letting one spearhead race ahead of the rest.
      let front = this.gatherFront(state, attack);
      while (taken < budget && front.length > 0) {
        const takenBefore = taken;

        for (const candidate of front) {
          if (taken >= budget) break;

          const defenderOwner = state.ownerOf(candidate.tile);
          if (defenderOwner !== attack.targetOwner) continue; // changed hands mid-tick

          const cost = this.captureCost(state, candidate.tile, defenderOwner, costs);
          if (attack.force < cost) {
            stalled = true;
            break;
          }

          if (defenderOwner !== NEUTRAL) {
            const defender = state.players.get(defenderOwner);
            // tileCount is maintained by GameState.setOwner; only casualties here
            if (defender) defender.troops = Math.max(0, defender.troops - costs.enemyDefenderCasualty);
            // the ground they just lost is now on *their* border
            this.border.get(defenderOwner)?.add(candidate.tile);
          }

          attack.force -= cost;
          attack.front.delete(candidate.tile);
          state.setOwner(candidate.tile, attack.playerId);
          this.extendBorder(state, attack.playerId, candidate.tile);
          this.growFront(state, attack, candidate.tile, candidate.distance);
          captures.push({ tile: candidate.tile, owner: attack.playerId });
          taken++;
        }

        if (stalled || taken === takenBefore) break;
        front = this.gatherFront(state, attack);
      }

      // An empty front means there's no more of this owner's land against this
      // attack. Checking now rather than next tick means a finished attack
      // hands its survivors back immediately.
      const spent = attack.force < MIN_USEFUL_FORCE;
      if (front.length === 0 || spent || stalled) {
        // Survivors march home and rejoin the standing army.
        player.troops += attack.force;
        ended.push({ attackId: attack.id, playerId: attack.playerId });
        continue;
      }

      const centre = frontCentre(state, front);
      progress.push({
        attackId: attack.id,
        playerId: attack.playerId,
        x: centre.x,
        y: centre.y,
        force: attack.force,
        initialForce: attack.initialForce,
      });
      surviving.push(attack);
    }

    this.attacks = surviving;
    return { captures, progress, ended };
  }

  /** Border tiles currently held by `owner`, pruning any we've since taken. */
  private seedsAgainst(state: GameState, playerId: PlayerId, owner: PlayerId): number[] {
    const border = this.border.get(playerId);
    if (!border) return [];

    const seeds: number[] = [];
    for (const tile of [...border]) {
      const tileOwner = state.ownerOf(tile);
      if (tileOwner === playerId || !this.isReachable(state, playerId, tile)) {
        border.delete(tile); // we took it, or we were pushed back off it
        continue;
      }
      if (tileOwner === owner) seeds.push(tile);
    }
    return seeds;
  }

  /**
   * This attack's front, held by its target, sorted by distance from where
   * the attack began. Stale entries are pruned here rather than accumulating.
   */
  private gatherFront(state: GameState, attack: Attack): Array<{ tile: number; distance: number }> {
    const front: Array<{ tile: number; distance: number }> = [];
    for (const [tile, distance] of attack.front) {
      const owner = state.ownerOf(tile);
      // Drop ground we've taken, and ground the front has been pushed off --
      // an army can only advance onto tiles touching land we still hold.
      if (owner === attack.playerId || !this.isReachable(state, attack.playerId, tile)) {
        attack.front.delete(tile);
        continue;
      }
      if (owner !== attack.targetOwner) continue; // someone else's land -- not this attack's business
      front.push({ tile, distance });
    }
    front.sort((a, b) => a.distance - b.distance);
    return front;
  }

  /**
   * Terrain scales the cost, and a defender's troop density raises it further
   * -- a concentrated empire is genuinely harder to invade than a sprawling
   * one holding the same land with the same army.
   */
  private captureCost(state: GameState, tile: number, defenderOwner: PlayerId, costs: CaptureCosts): number {
    const terrainMultiplier = TERRAIN_COST_MULTIPLIER[state.map.terrain[tile]] ?? 1;
    if (defenderOwner === NEUTRAL) return costs.neutralCapture * terrainMultiplier;

    const defender = state.players.get(defenderOwner);
    const density = defender && defender.tileCount > 0 ? defender.troops / defender.tileCount : 0;
    const defenseMultiplier = Math.min(MAX_DEFENSE_MULTIPLIER, 1 + density / REFERENCE_DEFENSE_DENSITY);
    return costs.enemyAttackCost * terrainMultiplier * defenseMultiplier;
  }

  /** Records every land tile touching `tile` that the player doesn't own. */
  private extendBorder(state: GameState, playerId: PlayerId, tile: number): void {
    const border = this.border.get(playerId);
    if (!border) return;

    border.delete(tile);
    for (const neighbor of state.map.neighbors4(tile)) {
      if (!isLand(state.map.terrain[neighbor])) continue;
      if (state.ownerOf(neighbor) === playerId) continue;
      border.add(neighbor);
    }
  }

  /**
   * Front entries are keyed by cost-weighted distance, not raw hop count, so
   * territory takes on organic terrain-following shapes instead of expanding
   * as a perfect diamond.
   */
  private growFront(state: GameState, attack: Attack, tile: number, distance: number): void {
    for (const neighbor of state.map.neighbors4(tile)) {
      const terrain = state.map.terrain[neighbor];
      if (!isLand(terrain)) continue;
      if (state.ownerOf(neighbor) === attack.playerId) continue; // already ours

      const stepCost = (TERRAIN_COST_MULTIPLIER[terrain] ?? 1) * (1 + tileRoughness(neighbor));
      const next = distance + stepCost;
      const existing = attack.front.get(neighbor);
      if (existing !== undefined && existing <= next) continue; // already reachable more cheaply
      attack.front.set(neighbor, next);
    }
  }
}

/**
 * Most a tile's local terrain can slow a front beyond its terrain type. An
 * advance that spreads perfectly evenly over flat ground draws a perfect
 * diamond, which reads as a game artifact rather than a country; a fixed
 * per-tile roughness keeps the advance fair in every direction while giving
 * borders a ragged, natural edge.
 */
const BORDER_ROUGHNESS = 0.5;

/** Deterministic hash so roughness is stable per tile and the sim stays reproducible. */
function tileRoughness(tile: number): number {
  let h = Math.imul(tile ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((((h ^ (h >>> 16)) >>> 8) & 0xffff) / 0xffff) * BORDER_ROUGHNESS;
}

/** Mean position of the advancing front — where the troop overlay is anchored. */
function frontCentre(state: GameState, front: Array<{ tile: number; distance: number }>): { x: number; y: number } {
  let sumX = 0;
  let sumY = 0;
  for (const { tile } of front) {
    const { x, y } = state.map.coordsOf(tile);
    sumX += x;
    sumY += y;
  }
  return { x: sumX / front.length, y: sumY / front.length };
}
