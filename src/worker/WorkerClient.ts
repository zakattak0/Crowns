import type { Difficulty } from '../sim/ai/Difficulty';
import type { PersonalityArchetype } from '../sim/ai/Personality';
import type { BuildingType } from '../sim/economy/BuildingType';
import { GameUpdateSchema, type GameUpdate } from '../sim/events/GameUpdate';
import type { PlayerSetup } from '../sim/Game';
import { WorkerToMainMessageSchema, type MainToWorkerMessage } from './WorkerProtocol';

export interface AIPlayerSetup extends PlayerSetup {
  archetype?: PersonalityArchetype;
  seed: number;
  /** Minor power that settles a small region and stops, rather than contesting the map. */
  cityState?: boolean;
}

export type UpdateListener = (updates: GameUpdate[]) => void;

export type DiplomacyAction =
  | 'propose-alliance'
  | 'sue-for-peace'
  | 'break-alliance'
  | 'propose-trade-pact'
  | 'break-trade-pact';

/**
 * Main-thread handle to the simulation worker. Owns no game state itself —
 * it just validates messages at the boundary and fans updates out to
 * listeners (the Pixi render layer and the UI store both subscribe
 * independently).
 */
export class WorkerClient {
  private readonly worker: Worker;
  private readonly listeners = new Set<UpdateListener>();
  private readyResolvers: Array<(dims: { mapWidth: number; mapHeight: number }) => void> = [];

  constructor() {
    this.worker = new Worker(new URL('./simulation.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent) => this.handleMessage(event.data);
  }

  private handleMessage(data: unknown): void {
    const parsed = WorkerToMainMessageSchema.safeParse(data);
    if (!parsed.success) {
      console.error('[WorkerClient] rejected malformed message from worker', parsed.error);
      return;
    }
    const message = parsed.data;

    if (message.type === 'ready') {
      const dims = { mapWidth: message.mapWidth, mapHeight: message.mapHeight };
      for (const resolve of this.readyResolvers) resolve(dims);
      this.readyResolvers = [];
      return;
    }

    const updatesParsed = GameUpdateSchema.array().safeParse(message.updates);
    if (!updatesParsed.success) {
      console.error('[WorkerClient] rejected malformed updates payload', updatesParsed.error);
      return;
    }
    for (const listener of this.listeners) listener(updatesParsed.data);
  }

  private send(message: MainToWorkerMessage): void {
    this.worker.postMessage(message);
  }

  init(
    mapId: string,
    players: PlayerSetup[],
    aiPlayers: AIPlayerSetup[] = [],
    difficulty: Difficulty = 'normal',
  ): Promise<{ mapWidth: number; mapHeight: number }> {
    this.send({ type: 'init', mapId, players, aiPlayers, difficulty });
    return new Promise((resolve) => this.readyResolvers.push(resolve));
  }

  advance(ticks: number): void {
    if (ticks > 0) this.send({ type: 'advance', ticks });
  }

  expand(playerId: number, targetTile: number): void {
    this.send({ type: 'command', command: { type: 'expand', playerId, targetTile } });
  }

  build(playerId: number, tile: number, buildingType: BuildingType): void {
    this.send({ type: 'command', command: { type: 'build', playerId, tile, buildingType } });
  }

  nuke(playerId: number, targetTile: number): void {
    this.send({ type: 'command', command: { type: 'nuke', playerId, targetTile } });
  }

  setRatios(playerId: number, ratios: { targetTroopRatio?: number; attackRatio?: number }): void {
    this.send({ type: 'command', command: { type: 'set-ratios', playerId, ...ratios } });
  }

  navalInvasion(playerId: number, targetTile: number): void {
    this.send({ type: 'command', command: { type: 'naval-invasion', playerId, targetTile } });
  }

  /** Alliance proposals, peace offers, and breaking an alliance early. */
  diplomacy(playerId: number, targetId: number, action: DiplomacyAction): void {
    this.send({ type: 'command', command: { type: 'diplomacy', playerId, targetId, action } });
  }

  renameCity(playerId: number, tile: number, name: string): void {
    this.send({ type: 'command', command: { type: 'rename-city', playerId, tile, name } });
  }

  onUpdates(listener: UpdateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.worker.terminate();
  }
}
