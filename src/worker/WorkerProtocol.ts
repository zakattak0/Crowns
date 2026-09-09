import { z } from 'zod';

export const PlayerSetupSchema = z.object({
  id: z.number(),
  name: z.string(),
  color: z.number(),
  spawnTile: z.number(),
});

const AIPlayerSetupSchema = PlayerSetupSchema.extend({
  archetype: z.enum(['aggressor', 'economist', 'opportunist', 'balanced']).optional(),
  seed: z.number(),
  /** Minor power that fills a small region and stops, rather than contesting the map. */
  cityState: z.boolean().optional(),
});

const InitMessageSchema = z.object({
  type: z.literal('init'),
  mapId: z.string(),
  players: z.array(PlayerSetupSchema),
  aiPlayers: z.array(AIPlayerSetupSchema).default([]),
  difficulty: z.enum(['easy', 'normal', 'hard']).default('normal'),
});

const AdvanceMessageSchema = z.object({
  type: z.literal('advance'),
  ticks: z.number().int().positive(),
});

const ExpandCommandSchema = z.object({
  type: z.literal('expand'),
  playerId: z.number(),
  targetTile: z.number(),
});

const BuildCommandSchema = z.object({
  type: z.literal('build'),
  playerId: z.number(),
  tile: z.number(),
  buildingType: z.enum(['farm', 'factory', 'city', 'port', 'silo']),
  name: z.string().optional(),
});

const NavalInvasionCommandSchema = z.object({
  type: z.literal('naval-invasion'),
  playerId: z.number(),
  targetTile: z.number(),
});

const RenameCityCommandSchema = z.object({
  type: z.literal('rename-city'),
  playerId: z.number(),
  tile: z.number(),
  name: z.string(),
});

const DiplomacyCommandSchema = z.object({
  type: z.literal('diplomacy'),
  playerId: z.number(),
  targetId: z.number(),
  action: z.enum([
    'propose-alliance',
    'sue-for-peace',
    'break-alliance',
    'propose-trade-pact',
    'break-trade-pact',
  ]),
});

const NukeCommandSchema = z.object({
  type: z.literal('nuke'),
  playerId: z.number(),
  targetTile: z.number(),
});

const SetRatiosCommandSchema = z.object({
  type: z.literal('set-ratios'),
  playerId: z.number(),
  targetTroopRatio: z.number().optional(),
  attackRatio: z.number().optional(),
});

const CommandMessageSchema = z.object({
  type: z.literal('command'),
  command: z.discriminatedUnion('type', [
    ExpandCommandSchema,
    BuildCommandSchema,
    NukeCommandSchema,
    SetRatiosCommandSchema,
    NavalInvasionCommandSchema,
    RenameCityCommandSchema,
    DiplomacyCommandSchema,
  ]),
});

export const MainToWorkerMessageSchema = z.discriminatedUnion('type', [
  InitMessageSchema,
  AdvanceMessageSchema,
  CommandMessageSchema,
]);
export type MainToWorkerMessage = z.infer<typeof MainToWorkerMessageSchema>;

const ReadyMessageSchema = z.object({
  type: z.literal('ready'),
  mapWidth: z.number(),
  mapHeight: z.number(),
});

const UpdatesMessageSchema = z.object({
  type: z.literal('updates'),
  updates: z.array(z.unknown()),
});

export const WorkerToMainMessageSchema = z.discriminatedUnion('type', [ReadyMessageSchema, UpdatesMessageSchema]);
export type WorkerToMainMessage = z.infer<typeof WorkerToMainMessageSchema>;
