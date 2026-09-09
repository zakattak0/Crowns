import type { DiplomacyAction } from '../../worker/WorkerClient';

/**
 * Lets React controls issue player commands without threading the
 * WorkerClient through the component tree. The active GameSession registers
 * its handlers here on start and clears them on teardown, so a stale UI
 * click after a match ends is a no-op rather than a crash.
 */
export interface PlayerCommands {
  setRatios(ratios: { targetTroopRatio?: number; attackRatio?: number }): void;
  renameCity(tile: number, name: string): void;
  navalInvasion(tile: number): void;
  diplomacy(targetId: number, action: DiplomacyAction): void;
}

let commands: PlayerCommands | null = null;

export function registerPlayerCommands(next: PlayerCommands | null): void {
  commands = next;
}

export function playerCommands(): PlayerCommands | null {
  return commands;
}
