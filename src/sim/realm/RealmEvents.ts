import { z } from 'zod';

/** Wars, treaties and alliances between crowns. */
export const DiplomacyChangedSchema = z.object({
  type: z.literal('diplomacy-changed'),
  a: z.number(),
  b: z.number(),
  relation: z.enum(['neutral', 'war', 'truce', 'alliance']),
  event: z.enum(['declared', 'agreed', 'formed', 'lapsed', 'broken']),
  expiresAtTick: z.number(),
});

export const ProposalRejectedSchema = z.object({
  type: z.literal('proposal-rejected'),
  from: z.number(),
  to: z.number(),
  kind: z.enum(['alliance', 'peace', 'trade']),
  reason: z.string(),
});

export const NationEliminatedSchema = z.object({
  type: z.literal('nation-eliminated'),
  playerId: z.number(),
  byPlayerId: z.number().optional(),
});

/** A county changing hands, which is the only way the map is redrawn. */
export const CountyOwnerChangedSchema = z.object({
  type: z.literal('county-owner-changed'),
  countyId: z.number(),
  owner: z.number(),
});

export const SettlementChangedSchema = z.object({
  type: z.literal('settlement-changed'),
  countyId: z.number(),
  tier: z.enum(['village', 'town', 'city']),
  population: z.number(),
});

export const CastleChangedSchema = z.object({
  type: z.literal('castle-changed'),
  countyId: z.number(),
  garrison: z.number(),
  /** False when the castle has been slighted or lost its garrison entirely. */
  standing: z.boolean(),
});

export const ArmyRaisedSchema = z.object({
  type: z.literal('army-raised'),
  armyId: z.number(),
  ownerId: z.number(),
  countyId: z.number(),
  men: z.number(),
});

export const ArmyMovedSchema = z.object({
  type: z.literal('army-moved'),
  armyId: z.number(),
  ownerId: z.number(),
  countyId: z.number(),
  /** Where it is heading and how far along, so the marker can travel. */
  marchingTo: z.number().optional(),
  fraction: z.number(),
  men: z.number(),
  /** Counties still to cross, so the map can draw the road it is taking. */
  route: z.array(z.number()).default([]),
});

/** A levy gathering in a county — men paid for, but not yet in the field. */
export const MusterChangedSchema = z.object({
  type: z.literal('muster-changed'),
  musterId: z.number(),
  ownerId: z.number(),
  countyId: z.number(),
  men: z.number(),
  ticksRemaining: z.number(),
  totalTicks: z.number(),
});

export const MusterEndedSchema = z.object({
  type: z.literal('muster-ended'),
  musterId: z.number(),
  countyId: z.number(),
});

export const ArmyDisbandedSchema = z.object({
  type: z.literal('army-disbanded'),
  armyId: z.number(),
});

export const BattleFoughtSchema = z.object({
  type: z.literal('battle-fought'),
  countyId: z.number(),
  attacker: z.number(),
  defender: z.number(),
  attackerLosses: z.number(),
  defenderLosses: z.number(),
  /** Men each side had when the blow landed, so the map can show the balance. */
  attackerStrength: z.number().default(0),
  defenderStrength: z.number().default(0),
});

export const SiegeProgressSchema = z.object({
  type: z.literal('siege-progress'),
  countyId: z.number(),
  besieger: z.number(),
  progress: z.number(),
  /** Breaking walls, or simply holding open country down until it yields. */
  kind: z.enum(['siege', 'occupation']).default('occupation'),
  ticksRemaining: z.number().default(0),
});

export const RealmStatsSchema = z.object({
  type: z.literal('realm-stats'),
  playerId: z.number(),
  gold: z.number(),
  income: z.number(),
  taxes: z.number(),
  upkeep: z.number(),
  population: z.number(),
  countyCount: z.number(),
  settlementCount: z.number().default(0),
  levyAvailable: z.number(),
  menInField: z.number(),
});

export const RealmTickSchema = z.object({ type: z.literal('tick'), tick: z.number() });

export const RealmNoticeSchema = z.object({
  type: z.literal('notice'),
  playerId: z.number(),
  message: z.string(),
});

export const RealmGameOverSchema = z.object({
  type: z.literal('game-over'),
  winnerId: z.number(),
  reason: z.enum(['domination', 'elimination']),
});
