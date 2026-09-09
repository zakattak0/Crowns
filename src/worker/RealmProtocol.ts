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

/** Every order a crown can give. All of them go through the same pipe. */
const OrderSchema = z.discriminatedUnion('order', [
  z.object({ order: z.literal('found-village'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('upgrade-settlement'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('build-castle'), playerId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('raise-army'), playerId: z.number(), countyId: z.number(), men: z.number() }),
  z.object({ order: z.literal('move-army'), playerId: z.number(), armyId: z.number(), countyId: z.number() }),
  z.object({ order: z.literal('halt-army'), playerId: z.number(), armyId: z.number() }),
  z.object({ order: z.literal('split-army'), playerId: z.number(), armyId: z.number(), men: z.number() }),
  z.object({ order: z.literal('disband-army'), playerId: z.number(), armyId: z.number() }),
  z.object({ order: z.literal('declare-war'), playerId: z.number(), targetId: z.number() }),
  z.object({ order: z.literal('make-peace'), playerId: z.number(), targetId: z.number() }),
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
