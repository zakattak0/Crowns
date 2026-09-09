import type { Execution, SimulationContext } from '../execution/Execution';
import { NEUTRAL, type PlayerId } from '../Game';
import { isCoastal } from '../naval/WaterPath';
import { isLand } from '../TileMap';
import { planInvasion } from './NavalInvasion';

/** A landing party smaller than this can't establish a beachhead. */
const MIN_INVASION_FORCE = 5;

/** How far from the click to look for a shore, so small islands are easy to target. */
const TARGET_SNAP_RADIUS = 8;

/**
 * Launches a transport fleet at an overseas target. Troops are committed the
 * moment the order is given, exactly like a land attack, and sail from the
 * player's own coastal tile nearest the target.
 */
export class NavalInvasionExecution implements Execution {
  readonly type = 'naval-invasion';
  readonly playerId: PlayerId;
  readonly targetTile: number;

  constructor(playerId: PlayerId, targetTile: number) {
    this.playerId = playerId;
    this.targetTile = targetTile;
  }

  apply({ state, navalInvasions, diplomacy, updates }: SimulationContext): void {
    const player = state.players.get(this.playerId);
    if (!player) return;

    const reject = (message: string) => {
      updates.push({ type: 'action-rejected', playerId: this.playerId, message });
    };

    const { map } = state;
    if (this.targetTile < 0 || this.targetTile >= map.width * map.height) return;

    // Snap to nearby shore so aiming at a small island doesn't demand
    // pixel-perfect clicking.
    const landingTarget = isLand(map.terrain[this.targetTile])
      ? this.targetTile
      : nearestLand(state, this.targetTile, TARGET_SNAP_RADIUS);

    if (landingTarget === undefined) {
      reject('Nothing to invade there — aim closer to a coastline.');
      return;
    }
    if (state.ownerOf(landingTarget) === this.playerId) {
      reject('You already hold that shore.');
      return;
    }

    // Treaties and alliances are binding at sea too.
    const shoreOwner = state.ownerOf(landingTarget);
    if (shoreOwner !== NEUTRAL) {
      const blocked = diplomacy.attackBlockedReason(this.playerId, shoreOwner);
      if (blocked) {
        reject(blocked);
        return;
      }
    }

    // Fleets follow a real sea lane, so a target with no navigable route from
    // any of our coastline simply can't be invaded.
    const plan = planInvasion(state, this.playerId, landingTarget);
    if (plan === undefined) {
      reject(
        hasCoastline(state, this.playerId)
          ? 'No sea route there from your coast.'
          : 'No coastal territory to sail from — take some shoreline first.',
      );
      return;
    }

    const force = player.troops * player.attackRatio;
    if (force < MIN_INVASION_FORCE) {
      reject('Not enough troops to mount a landing.');
      return;
    }

    // Landing on someone's coast declares war, exactly as marching in does.
    const landingOwner = state.ownerOf(plan.landingTile);
    if (landingOwner !== NEUTRAL && diplomacy.declareWar(this.playerId, landingOwner)) {
      updates.push({
        type: 'diplomacy-changed',
        a: this.playerId,
        b: landingOwner,
        relation: 'war',
        event: 'declared',
        expiresAtTick: 0,
      });
    }

    player.troops -= force;
    const fleet = navalInvasions.launch(this.playerId, plan, plan.landingTile, force);
    updates.push({
      type: 'fleet-launched',
      playerId: this.playerId,
      fleetId: fleet.id,
      originTile: plan.embarkTile,
      targetTile: plan.landingTile,
      troops: force,
    });
  }
}

/** Whether the player holds any shoreline at all — used to explain a refusal precisely. */
function hasCoastline(state: SimulationContext['state'], playerId: number): boolean {
  for (const tile of state.tilesOwnedBy(playerId)) {
    if (isCoastal(state.map, tile)) return true;
  }
  return false;
}

/** Nearest land tile within a radius, searched outward in rings. */
function nearestLand(state: SimulationContext['state'], tile: number, radius: number): number | undefined {
  const { map } = state;
  const { x: ox, y: oy } = map.coordsOf(tile);

  for (let r = 1; r <= radius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; // ring perimeter only
        const x = ox + dx;
        const y = oy + dy;
        if (!map.isInBounds(x, y)) continue;
        const candidate = map.index(x, y);
        if (isLand(map.terrain[candidate])) return candidate;
      }
    }
  }
  return undefined;
}
