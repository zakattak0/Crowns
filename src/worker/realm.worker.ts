import { CountyMap, type CountyInfo } from '../sim/realm/CountyMap';
import { RealmSimulation } from '../sim/realm/RealmSimulation';
import type { RealmUpdate } from '../sim/realm/RealmUpdate';
import { MainToRealmSchema } from './RealmProtocol';

let simulation: RealmSimulation | undefined;

/** Fetches a compiled map's counties inside the worker, off the main thread. */
async function loadCountyMap(mapId: string): Promise<CountyMap> {
  const base = `/maps/${mapId}`;
  const manifest = await fetch(`${base}/manifest.json`).then((r) => r.json());
  const buffer: ArrayBuffer = await fetch(`${base}/counties.bin`).then((r) => r.arrayBuffer());
  const ids = new Uint16Array(buffer);
  return new CountyMap(manifest.width, manifest.height, ids, manifest.counties as CountyInfo[]);
}

self.onmessage = async (event: MessageEvent) => {
  const parsed = MainToRealmSchema.safeParse(event.data);
  if (!parsed.success) {
    console.error('[realm.worker] rejected malformed message', parsed.error);
    return;
  }
  const message = parsed.data;

  switch (message.type) {
    case 'init': {
      const map = await loadCountyMap(message.mapId);
      simulation = new RealmSimulation(map, message.seed);
      simulation.foundKingdom(message.player);
      for (const rival of message.rivals) simulation.foundAIKingdom(rival);
      self.postMessage({ type: 'ready', mapWidth: map.width, mapHeight: map.height });
      break;
    }
    case 'advance': {
      if (!simulation) return;
      const updates: RealmUpdate[] = [];
      for (let i = 0; i < message.ticks; i++) updates.push(...simulation.step());
      self.postMessage({ type: 'updates', updates });
      break;
    }
    case 'command': {
      if (!simulation) return;
      const order = message.command;
      // Orders answer with a reason when refused, so the crown is told why.
      const refusal = applyOrder(simulation, order);
      if (refusal) {
        self.postMessage({
          type: 'updates',
          updates: [{ type: 'notice', playerId: order.playerId, message: refusal }],
        });
      }
      break;
    }
  }
};

function applyOrder(sim: RealmSimulation, order: import('./RealmProtocol').RealmOrder): string | undefined {
  switch (order.order) {
    case 'found-village':
      return sim.foundVillage(order.playerId, order.countyId);
    case 'upgrade-settlement':
      return sim.upgradeSettlement(order.playerId, order.countyId);
    case 'build-castle':
      return sim.buildCastle(order.playerId, order.countyId);
    case 'raise-army':
      return sim.raiseArmy(order.playerId, order.countyId, order.men);
    case 'move-army':
      return sim.moveArmy(order.playerId, order.armyId, order.countyId);
    case 'halt-army':
      sim.haltArmy(order.playerId, order.armyId);
      return undefined;
    case 'split-army':
      return sim.splitArmy(order.playerId, order.armyId, order.men);
    case 'disband-army':
      sim.disbandArmy(order.playerId, order.armyId);
      return undefined;
    case 'declare-war':
      return sim.declareWar(order.playerId, order.targetId);
    case 'make-peace':
      return sim.makePeace(order.playerId, order.targetId);
  }
}
