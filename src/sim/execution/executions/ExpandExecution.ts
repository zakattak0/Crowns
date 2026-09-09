import { NEUTRAL, type PlayerId } from '../../Game';
import { isLand } from '../../TileMap';
import type { Execution, SimulationContext } from '../Execution';

/** An attack smaller than this can't take anything, so it's refused outright. */
const MIN_ATTACK_FORCE = 2;

/**
 * Orders an attack toward a target land tile -- neutral or enemy-owned.
 * Commits `attackRatio` of the player's standing army immediately; those
 * troops leave the pool and are spent taking ground, with survivors
 * returning when the attack ends. This commitment is what makes expansion a
 * real decision rather than a free click.
 */
export class ExpandExecution implements Execution {
  readonly type = 'expand';
  readonly playerId: PlayerId;
  readonly targetTile: number;

  constructor(playerId: PlayerId, targetTile: number) {
    this.playerId = playerId;
    this.targetTile = targetTile;
  }

  apply({ state, territoryExpansion, diplomacy, updates }: SimulationContext): void {
    const player = state.players.get(this.playerId);
    if (!player) return;

    const { map } = state;
    if (this.targetTile < 0 || this.targetTile >= map.width * map.height) return;
    if (!isLand(map.terrain[this.targetTile])) return;
    if (state.ownerOf(this.targetTile) === this.playerId) return;

    // An attack is aimed at whoever holds the clicked tile, and armies march
    // overland -- so it only makes sense against someone you actually border.
    const targetOwner = state.ownerOf(this.targetTile);

    // Treaties and alliances are binding: they stop the order outright.
    if (targetOwner !== NEUTRAL) {
      const blocked = diplomacy.attackBlockedReason(this.playerId, targetOwner);
      if (blocked) {
        updates.push({ type: 'action-rejected', playerId: this.playerId, message: blocked });
        return;
      }
    }

    if (!territoryExpansion.bordersOwner(state, this.playerId, targetOwner)) {
      updates.push({
        type: 'action-rejected',
        playerId: this.playerId,
        message:
          targetOwner === NEUTRAL
            ? 'No open land borders you — you can only expand into wilderness you touch.'
            : "You don't border them — take the ground in between first, or land troops by sea.",
      });
      return;
    }

    const force = player.troops * player.attackRatio;
    if (force < MIN_ATTACK_FORCE) {
      updates.push({
        type: 'action-rejected',
        playerId: this.playerId,
        message: 'Not enough troops to attack — wait for your army to regrow.',
      });
      return;
    }

    // Marching on a nation you aren't already fighting *is* the declaration of
    // war -- there is no separate button for it, and none should be needed.
    if (targetOwner !== NEUTRAL && diplomacy.declareWar(this.playerId, targetOwner)) {
      updates.push({
        type: 'diplomacy-changed',
        a: this.playerId,
        b: targetOwner,
        relation: 'war',
        event: 'declared',
        expiresAtTick: 0,
      });
    }

    player.troops -= force;
    // Clicking wilderness pushes into all the wilderness you border; clicking
    // a nation presses your whole shared border with them.
    // If this ran into an invasion coming the other way it grinds against it
    // instead of opening a second front, and may be spent entirely doing so.
    // That's a normal outcome of committing troops, not an error, so it passes
    // without a notice -- the shrinking enemy front is the feedback.
    territoryExpansion.launchAttack(state, this.playerId, targetOwner, force);
  }
}
