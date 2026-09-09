import { BuildExecution } from '../sim/execution/executions/BuildExecution';
import { ExpandExecution } from '../sim/execution/executions/ExpandExecution';
import type { GameUpdate } from '../sim/events/GameUpdate';
import { RenameCityExecution } from '../sim/execution/executions/RenameCityExecution';
import { SetRatiosExecution } from '../sim/execution/executions/SetRatiosExecution';
import { NavalInvasionExecution } from '../sim/military/NavalInvasionExecution';
import { NukeExecution } from '../sim/military/NukeExecution';
import { Simulation } from '../sim/Simulation';
import { loadMapForSim } from './loadMapForSim';
import { MainToWorkerMessageSchema } from './WorkerProtocol';

let simulation: Simulation | undefined;

self.onmessage = async (event: MessageEvent) => {
  const parsed = MainToWorkerMessageSchema.safeParse(event.data);
  if (!parsed.success) {
    console.error('[simulation.worker] rejected malformed message', parsed.error);
    return;
  }
  const message = parsed.data;

  switch (message.type) {
    case 'init': {
      const map = await loadMapForSim(message.mapId);
      simulation = new Simulation(map, message.difficulty);
      for (const player of message.players) simulation.addPlayer(player);
      for (const aiPlayer of message.aiPlayers) simulation.addAIPlayer(aiPlayer);
      self.postMessage({ type: 'ready', mapWidth: map.width, mapHeight: map.height });
      break;
    }
    case 'advance': {
      if (!simulation) return;
      const updates: GameUpdate[] = [];
      for (let i = 0; i < message.ticks; i++) updates.push(...simulation.step());
      self.postMessage({ type: 'updates', updates });
      break;
    }
    case 'command': {
      if (!simulation) return;
      if (message.command.type === 'expand') {
        simulation.enqueue(new ExpandExecution(message.command.playerId, message.command.targetTile));
      } else if (message.command.type === 'build') {
        simulation.enqueue(
          new BuildExecution(message.command.playerId, message.command.tile, message.command.buildingType),
        );
      } else if (message.command.type === 'nuke') {
        simulation.enqueue(new NukeExecution(message.command.playerId, message.command.targetTile));
      } else if (message.command.type === 'set-ratios') {
        simulation.enqueue(
          new SetRatiosExecution(message.command.playerId, {
            targetTroopRatio: message.command.targetTroopRatio,
            attackRatio: message.command.attackRatio,
          }),
        );
      } else if (message.command.type === 'naval-invasion') {
        simulation.enqueue(new NavalInvasionExecution(message.command.playerId, message.command.targetTile));
      } else if (message.command.type === 'diplomacy') {
        const { playerId, targetId, action } = message.command;
        if (action === 'propose-alliance') simulation.enqueueAllianceProposal(playerId, targetId);
        else if (action === 'sue-for-peace') simulation.enqueuePeaceProposal(playerId, targetId);
        else if (action === 'propose-trade-pact') simulation.enqueueTradePactProposal(playerId, targetId);
        else if (action === 'break-trade-pact') simulation.enqueueBreakTradePact(playerId, targetId);
        else simulation.enqueueBreakAlliance(playerId, targetId);
      } else if (message.command.type === 'rename-city') {
        simulation.enqueue(
          new RenameCityExecution(message.command.playerId, message.command.tile, message.command.name),
        );
      }
      break;
    }
  }
};
