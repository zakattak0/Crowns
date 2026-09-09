import { NEUTRAL, type PlayerId } from '../Game';
import type { Execution, SimulationContext } from '../execution/Execution';
import { nearestSilo, NUKE_GOLD_COST } from './Nuke';

export { NUKE_GOLD_COST };

/**
 * Orders a strike. Requires an owned Silo, which is not consumed -- the gold
 * cost is the rate limiter -- and the warhead flies from whichever of your
 * silos sits closest to the target. Nothing is destroyed here: the missile
 * is put in the air and the damage lands when it arrives, so a launch is
 * something the map can see coming.
 */
export class NukeExecution implements Execution {
  readonly type = 'nuke';
  readonly playerId: PlayerId;
  readonly targetTile: number;

  constructor(playerId: PlayerId, targetTile: number) {
    this.playerId = playerId;
    this.targetTile = targetTile;
  }

  apply({ state, economy, diplomacy, nukes, updates }: SimulationContext): void {
    const player = state.players.get(this.playerId);
    if (!player) return;

    const reject = (message: string) => {
      updates.push({ type: 'action-rejected', playerId: this.playerId, message });
    };

    const { map } = state;
    if (this.targetTile < 0 || this.targetTile >= map.width * map.height) return;

    const silo = nearestSilo(economy, map, this.playerId, this.targetTile);
    if (silo === undefined) {
      reject('You need a Silo before you can launch.');
      return;
    }
    if (player.gold < NUKE_GOLD_COST) {
      reject(`Not enough gold — a strike costs ${NUKE_GOLD_COST}.`);
      return;
    }

    // Nuking someone is an act of war like any other, and a treaty forbids it.
    const targetOwner = state.ownerOf(this.targetTile);
    if (targetOwner !== NEUTRAL && targetOwner !== this.playerId) {
      const blocked = diplomacy.attackBlockedReason(this.playerId, targetOwner);
      if (blocked) {
        reject(blocked);
        return;
      }
      if (diplomacy.declareWar(this.playerId, targetOwner)) {
        updates.push({
          type: 'diplomacy-changed',
          a: this.playerId,
          b: targetOwner,
          relation: 'war',
          event: 'declared',
          expiresAtTick: 0,
        });
      }
    }

    player.gold -= NUKE_GOLD_COST;

    const missile = nukes.launch(this.playerId, silo, this.targetTile, map);
    updates.push({
      type: 'nuke-launched',
      playerId: this.playerId,
      missileId: missile.id,
      originTile: silo,
      targetTile: this.targetTile,
      flightTicks: missile.flightTicks,
    });
  }
}
