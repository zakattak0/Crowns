import { RealmUpdateSchema, type RealmUpdate } from '../sim/realm/RealmUpdate';
import type { MainToRealm, RealmOrder } from './RealmProtocol';
import { RealmToMainSchema } from './RealmProtocol';

export type RealmUpdateListener = (updates: RealmUpdate[]) => void;

export interface KingdomSetup {
  id: number;
  name: string;
  color: number;
  homeCounty: number;
}

export interface RivalSetup extends KingdomSetup {
  seed: number;
}

/**
 * Main-thread handle to the realm simulation. Owns no game state itself — it
 * validates at the boundary and fans updates out to whoever is listening.
 */
export class RealmClient {
  private readonly worker: Worker;
  private readonly listeners = new Set<RealmUpdateListener>();

  constructor() {
    this.worker = new Worker(new URL('./realm.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event) => {
      const parsed = RealmToMainSchema.safeParse(event.data);
      if (!parsed.success || parsed.data.type !== 'updates') return;

      const updates: RealmUpdate[] = [];
      for (const raw of parsed.data.updates) {
        const update = RealmUpdateSchema.safeParse(raw);
        if (update.success) updates.push(update.data);
      }
      for (const listener of this.listeners) listener(updates);
    };
  }

  init(mapId: string, player: KingdomSetup, rivals: RivalSetup[], seed: number): void {
    this.send({ type: 'init', mapId, player, rivals, seed });
  }

  advance(ticks: number): void {
    this.send({ type: 'advance', ticks });
  }

  order(command: RealmOrder): void {
    this.send({ type: 'command', command });
  }

  onUpdates(listener: RealmUpdateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.listeners.clear();
    this.worker.terminate();
  }

  private send(message: MainToRealm): void {
    this.worker.postMessage(message);
  }
}
