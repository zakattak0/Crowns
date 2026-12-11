import { CountyMap, type CountyInfo } from '../sim/realm/CountyMap';
import { RealmSimulation } from '../sim/realm/RealmSimulation';
import type { RealmUpdate } from '../sim/realm/RealmUpdate';
import { MainToRealmSchema } from './RealmProtocol';

let simulation: RealmSimulation | undefined;

/** Fetches a compiled map's counties inside the worker, off the main thread. */
async function loadCountyMap(mapId: string): Promise<CountyMap> {
  const base = `${import.meta.env.BASE_URL}maps/${mapId}`;
  const manifest = await fetch(`${base}/manifest.json`).then((r) => r.json());
  const buffer: ArrayBuffer = await fetch(`${base}/counties.bin`).then((r) => r.arrayBuffer());
  const ids = new Uint16Array(buffer);
  return new CountyMap(
    manifest.width,
    manifest.height,
    ids,
    manifest.counties as CountyInfo[],
    manifest.seaCrossings ?? [],
    manifest.mountainPasses ?? [],
  );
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
      // Every crown's starting village, ours and every rival's, has to be
      // shown immediately — nothing else will announce it before the first
      // turn ends.
      self.postMessage({ type: 'updates', updates: simulation.announceInitialState() });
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
        break;
      }
      // A successful order took effect immediately — gold spent, a muster or
      // settler now under way — and has to be shown immediately too, not
      // held back until whatever tick the player next chooses to advance to.
      const updates = simulation.flushPending();
      if (updates.length > 0) self.postMessage({ type: 'updates', updates });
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
      return sim.raiseArmy(order.playerId, order.countyId, order.composition ?? order.men);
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
    case 'train-settler':
      return sim.trainSettler(order.playerId, order.countyId);
    case 'train-worker':
      return sim.trainWorker(order.playerId, order.countyId);
    case 'move-settler':
      return sim.moveSettler(order.playerId, order.settlerId, order.countyId);
    case 'halt-settler':
      sim.haltSettler(order.playerId, order.settlerId);
      return undefined;
    case 'disband-settler':
      sim.disbandSettler(order.playerId, order.settlerId);
      return undefined;
    case 'build-improvement':
      return sim.buildImprovement(order.playerId, order.settlerId, order.countyId);
    case 'build-building':
      return sim.buildBuilding(order.playerId, order.countyId, order.buildingId);
    case 'rename-settlement':
      return sim.renameSettlement(order.playerId, order.countyId, order.name);
    case 'debug-grant':
      sim.debugGrant(order.playerId, { gold: order.gold, iron: order.iron });
      return undefined;
    case 'build-monument':
      return sim.buildMonument(order.playerId, order.countyId, order.monumentId);
    case 'begin-coronation':
      return sim.beginCoronation(order.playerId, order.countyId);
    case 'debug-coronation':
      sim.debugCoronation(order.playerId);
      return undefined;
    case 'declare-war':
      return sim.declareWar(order.playerId, order.targetId);
    case 'make-peace':
      return sim.suePeace(order.playerId, order.targetId);
    case 'accept-peace':
      return sim.acceptPeace(order.playerId, order.targetId);
    case 'reject-peace':
      return sim.rejectPeace(order.playerId, order.targetId);
  }
}
