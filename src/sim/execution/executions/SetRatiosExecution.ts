import type { PlayerId } from '../../Game';
import type { Execution, SimulationContext } from '../Execution';

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Applies the player's troop/worker split and attack-commitment sliders. */
export class SetRatiosExecution implements Execution {
  readonly type = 'set-ratios';
  readonly playerId: PlayerId;
  readonly targetTroopRatio?: number;
  readonly attackRatio?: number;

  constructor(playerId: PlayerId, ratios: { targetTroopRatio?: number; attackRatio?: number }) {
    this.playerId = playerId;
    this.targetTroopRatio = ratios.targetTroopRatio;
    this.attackRatio = ratios.attackRatio;
  }

  apply({ state }: SimulationContext): void {
    const player = state.players.get(this.playerId);
    if (!player) return;

    if (this.targetTroopRatio !== undefined) player.targetTroopRatio = clamp01(this.targetTroopRatio);
    if (this.attackRatio !== undefined) player.attackRatio = clamp01(this.attackRatio);
  }
}
