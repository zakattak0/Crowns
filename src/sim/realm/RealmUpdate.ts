import { z } from 'zod';
import {
  DiplomacyChangedSchema,
  NationEliminatedSchema,
  ProposalRejectedSchema,
  ArmyDisbandedSchema,
  ArmyMovedSchema,
  ArmyRaisedSchema,
  BattleFoughtSchema,
  MusterChangedSchema,
  MusterEndedSchema,
  CastleChangedSchema,
  CountyOwnerChangedSchema,
  RealmGameOverSchema,
  RealmNoticeSchema,
  RealmStatsSchema,
  RealmTickSchema,
  SettlementChangedSchema,
  SiegeProgressSchema,
} from './RealmEvents';

/**
 * Everything the simulation reports to the renderer. Diplomacy carries over
 * from the old game unchanged -- wars, treaties and alliances are if anything
 * more at home in a medieval setting than they were before.
 */
export const RealmUpdateSchema = z.discriminatedUnion('type', [
  CountyOwnerChangedSchema,
  SettlementChangedSchema,
  CastleChangedSchema,
  ArmyRaisedSchema,
  ArmyMovedSchema,
  ArmyDisbandedSchema,
  MusterChangedSchema,
  MusterEndedSchema,
  BattleFoughtSchema,
  SiegeProgressSchema,
  RealmStatsSchema,
  DiplomacyChangedSchema,
  ProposalRejectedSchema,
  NationEliminatedSchema,
  RealmNoticeSchema,
  RealmGameOverSchema,
  RealmTickSchema,
]);

export type RealmUpdate = z.infer<typeof RealmUpdateSchema>;
