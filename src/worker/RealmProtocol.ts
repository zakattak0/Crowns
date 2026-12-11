import { z } from 'zod';

const KingdomSetupSchema = z.object({
  id: z.number(),
  name: z.string(),
  color: z.number(),
  homeCounty: z.number(),
});

const AIKingdomSetupSchema = KingdomSetupSchema.extend({
  seed: z.number(),
  archetype: z.enum(['aggressor', 'economist', 'opportunist', 'balanced']).optional(),
});

const InitSchema = z.object({
  type: z.literal('init'),
  mapId: z.string(),
  player: KingdomSetupSchema,
  rivals: z.array(AIKingdomSetupSchema).default([]),
  seed: z.number().default(1337),
});

const AdvanceSchema = z.object({ type: z.literal('advance'), ticks: z.number().int().positive() });

/** A levy's breakdown by unit type — anything left unspecified is assumed Infantry. */
const CompositionInputSchema = z.object({
  infantry: z.number().optional(),
  cavalry: z.number().optional(),
  archers: z.number().optional(),
  siege: z.number().optional(),
});

/** Every order a crown can give. All of them go through the same pipe. */
const OrderSchema = z.discriminatedUnion('order', [
  z.object({ order: z.literal('found-village'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('upgrade-settlement'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('build-castle'), playerId: z.number(), countyId: z.number() }),
  z.object({
    order: z.literal('raise-army'),
    playerId: z.number(),
    countyId: z.number(),
    men: z.number(),
    composition: CompositionInputSchema.optional(),
  }),
  z.object({ order: z.literal('move-army'), playerId: z.number(), armyId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('halt-army'), playerId: z.number(), armyId: z.number() }),
  z.object({ order: z.literal('split-army'), playerId: z.number(), armyId: z.number(), men: z.number() }),
  z.object({ order: z.literal('disband-army'), playerId: z.number(), armyId: z.number() }),
  z.object({ order: z.literal('train-settler'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('train-worker'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('move-settler'), playerId: z.number(), settlerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('halt-settler'), playerId: z.number(), settlerId: z.number() }),
  z.object({ order: z.literal('disband-settler'), playerId: z.number(), settlerId: z.number() }),
  z.object({ order: z.literal('build-improvement'), playerId: z.number(), settlerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('build-building'), playerId: z.number(), countyId: z.number(), buildingId: z.string() }),
  z.object({ order: z.literal('rename-settlement'), playerId: z.number(), countyId: z.number(), name: z.string() }),
  z.object({
    order: z.literal('debug-grant'),
    playerId: z.number(),
    gold: z.number().positive().optional(),
    iron: z.number().positive().optional(),
  }),
  z.object({ order: z.literal('build-monument'), playerId: z.number(), countyId: z.number(), monumentId: z.string() }),
  z.object({ order: z.literal('begin-coronation'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('debug-coronation'), playerId: z.number() }),
  z.object({ order: z.literal('declare-war'), playerId: z.number(), targetId: z.number() }),
  z.object({ order: z.literal('make-peace'), playerId: z.number(), targetId: z.number() }),
  z.object({ order: z.literal('accept-peace'), playerId: z.number(), targetId: z.number() }),
  z.object({ order: z.literal('reject-peace'), playerId: z.number(), targetId: z.number() }),
]);

const CommandSchema = z.object({ type: z.literal('command'), command: OrderSchema });

export const MainToRealmSchema = z.discriminatedUnion('type', [InitSchema, AdvanceSchema, CommandSchema]);
export type MainToRealm = z.infer<typeof MainToRealmSchema>;
export type RealmOrder = z.infer<typeof OrderSchema>;

const ReadySchema = z.object({
  type: z.literal('ready'),
  mapWidth: z.number(),
  mapHeight: z.number(),
});
const UpdatesSchema = z.object({ type: z.literal('updates'), updates: z.array(z.unknown()) });

export const RealmToMainSchema = z.discriminatedUnion('type', [ReadySchema, UpdatesSchema]);
export type RealmToMain = z.infer<typeof RealmToMainSchema>;
