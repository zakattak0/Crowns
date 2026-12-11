import { z } from 'zod';

/** What an army is made of, on the wire — see `UnitTypes.ts` for what each type actually does. */
export const CompositionSchema = z.object({
  infantry: z.number().default(0),
  cavalry: z.number().default(0),
  archers: z.number().default(0),
  siege: z.number().default(0),
});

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

/** Terms put to a crown that has to answer them — the war continues until it does. */
export const PeaceOfferedSchema = z.object({
  type: z.literal('peace-offered'),
  from: z.number(),
  to: z.number(),
  expiresAtTick: z.number(),
});

/** An offer taken off the table: answered, withdrawn, or overtaken by events. */
export const PeaceOfferClosedSchema = z.object({
  type: z.literal('peace-offer-closed'),
  from: z.number(),
  to: z.number(),
});

export const NationEliminatedSchema = z.object({
  type: z.literal('nation-eliminated'),
  playerId: z.number(),
  byPlayerId: z.number().optional(),
});

/**
 * A crown's coronation: begun, advanced or stopped — sent as it changes and
 * once a month, for every crown, since every crown is told. A stopped one
 * carries `barredUntil`, the tick before which that crown may not begin
 * another.
 */
export const CoronationChangedSchema = z.object({
  type: z.literal('coronation-changed'),
  playerId: z.number(),
  countyId: z.number(),
  progress: z.number(),
  totalTicks: z.number(),
  active: z.boolean(),
  barredUntil: z.number().optional(),
});

/** A county changing hands, which is the only way the map is redrawn. */
export const CountyOwnerChangedSchema = z.object({
  type: z.literal('county-owner-changed'),
  countyId: z.number(),
  owner: z.number(),
});

/**
 * Whether a county is restless — taken from `formerOwner`, and liable to rise
 * back to it until tick `until` — or quiet again (both fields left out).
 */
export const CountyUnrestSchema = z.object({
  type: z.literal('county-unrest'),
  countyId: z.number(),
  formerOwner: z.number().optional(),
  until: z.number().optional(),
});

export const SettlementChangedSchema = z.object({
  type: z.literal('settlement-changed'),
  countyId: z.number(),
  tier: z.enum(['village', 'town', 'city']),
  population: z.number(),
  /** Buildings this settlement has finished raising for itself — see `Buildings.ts`. */
  buildings: z.array(z.string()).default([]),
  /** A name the crown chose for it, overriding the county's own map name. */
  name: z.string().optional(),
  /** The wonder finished here, if any — see `Monuments.ts`. */
  monumentBuilt: z.string().optional(),
});

/** A tract with no settlement — whether a Worker has raised its own rural output. */
export const RuralChangedSchema = z.object({
  type: z.literal('rural-changed'),
  countyId: z.number(),
  improved: z.boolean().default(false),
  kind: z.enum(['farm', 'mine', 'lumber']).optional(),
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
  composition: CompositionSchema.default({ infantry: 0, cavalry: 0, archers: 0, siege: 0 }),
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
  /**
   * For a fight on a road between two marching hosts, the two hosts — the
   * fight is drawn where they met, between them, not on `countyId`'s seat
   * (which is only the county it is reported against).
   */
  armies: z.tuple([z.number(), z.number()]).optional(),
});

export const SiegeProgressSchema = z.object({
  type: z.literal('siege-progress'),
  countyId: z.number(),
  besieger: z.number(),
  progress: z.number(),
  /** Breaking walls, or simply holding open country down until it yields. */
  kind: z.enum(['siege', 'occupation']).default('occupation'),
  ticksRemaining: z.number().default(0),
  /** The whole job's length in ticks, so the bar knows how far along it is. */
  totalTicks: z.number().default(1),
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
  /** Iron on hand — see `ResourceType` in Realm.ts. */
  iron: z.number().default(0),
  /** Wonders this crown has finished — see `Monuments.ts`. */
  builtMonuments: z.array(z.string()).default([]),
});

/**
 * A crown's treasury, reported the instant an order spends out of it — see
 * `announceTreasury` in RealmSimulation.ts. Without this, a second order
 * given right after the first would be judged on screen against money a tick
 * hasn't caught up to spending yet.
 */
export const TreasuryChangedSchema = z.object({
  type: z.literal('treasury-changed'),
  playerId: z.number(),
  gold: z.number(),
  iron: z.number(),
});

/** A settler or a worker, marching or standing. */
export const SettlerMovedSchema = z.object({
  type: z.literal('settler-moved'),
  settlerId: z.number(),
  ownerId: z.number(),
  role: z.enum(['settler', 'worker']).default('settler'),
  countyId: z.number(),
  marchingTo: z.number().optional(),
  fraction: z.number(),
  route: z.array(z.number()).default([]),
});

export const SettlerDisbandedSchema = z.object({
  type: z.literal('settler-disbanded'),
  settlerId: z.number(),
});

/** A settler being trained — paid for, but not walking anywhere yet. */
export const SettlerTrainingChangedSchema = z.object({
  type: z.literal('settler-training-changed'),
  trainingId: z.number(),
  ownerId: z.number(),
  role: z.enum(['settler', 'worker']).default('settler'),
  countyId: z.number(),
  ticksRemaining: z.number(),
  totalTicks: z.number(),
});

export const SettlerTrainingEndedSchema = z.object({
  type: z.literal('settler-training-ended'),
  trainingId: z.number(),
  countyId: z.number(),
});

/** A Worker's improvement under way in a county it stands in. */
export const ImprovementChangedSchema = z.object({
  type: z.literal('improvement-changed'),
  countyId: z.number(),
  ownerId: z.number(),
  kind: z.enum(['farm', 'mine', 'lumber']),
  ticksRemaining: z.number(),
  totalTicks: z.number(),
});

export const ImprovementEndedSchema = z.object({
  type: z.literal('improvement-ended'),
  countyId: z.number(),
});

/** A settlement's own building under construction — see `Buildings.ts`. */
export const BuildingChangedSchema = z.object({
  type: z.literal('building-changed'),
  countyId: z.number(),
  ownerId: z.number(),
  buildingId: z.string(),
  ticksRemaining: z.number(),
  totalTicks: z.number(),
});

/** A settlement being raised to its next tier, and how long is left. */
export const UpgradeChangedSchema = z.object({
  type: z.literal('upgrade-changed'),
  countyId: z.number(),
  ownerId: z.number(),
  target: z.enum(['village', 'town', 'city']),
  ticksRemaining: z.number(),
  totalTicks: z.number(),
});

/** An upgrade stopped — finished (the settlement's own update shows its new tier) or abandoned with the county. */
export const UpgradeEndedSchema = z.object({
  type: z.literal('upgrade-ended'),
  countyId: z.number(),
});

/** Construction stopped — lost the county, or finished (see `building-finished` for which). */
export const BuildingEndedSchema = z.object({
  type: z.literal('building-ended'),
  countyId: z.number(),
});

/** A building actually completed — worth telling the feed about the same way a wonder is. */
export const BuildingFinishedSchema = z.object({
  type: z.literal('building-finished'),
  countyId: z.number(),
  ownerId: z.number(),
  buildingId: z.string(),
});

/** A wonder under construction in a county — see `Monuments.ts`. */
export const MonumentChangedSchema = z.object({
  type: z.literal('monument-changed'),
  countyId: z.number(),
  ownerId: z.number(),
  monumentId: z.string(),
  ticksRemaining: z.number(),
  totalTicks: z.number(),
});

/** Construction stopped — lost the county, or finished (see `monument-finished` for which). */
export const MonumentEndedSchema = z.object({
  type: z.literal('monument-ended'),
  countyId: z.number(),
});

/** A wonder actually completed and claimed — the one outcome worth telling the whole feed about. */
export const MonumentFinishedSchema = z.object({
  type: z.literal('monument-finished'),
  countyId: z.number(),
  ownerId: z.number(),
  monumentId: z.string(),
});

/**
 * Every wonder claimed so far, world-wide. Sent whenever the roster changes,
 * so a crown weighing whether to start a wonder can see it's already gone
 * rather than finding out only after sinking gold into it.
 */
export const WorldMonumentsSchema = z.object({
  type: z.literal('world-monuments'),
  claimed: z.array(z.object({ monumentId: z.string(), ownerId: z.number() })),
});

export const RealmTickSchema = z.object({ type: z.literal('tick'), tick: z.number() });

export const RealmNoticeSchema = z.object({
  type: z.literal('notice'),
  playerId: z.number(),
  message: z.string(),
  /** News that changes how the game may end — kept in the notification feed, not just flashed. */
  important: z.boolean().optional(),
});

/** How one crown stood when the reign ended — a row of the end screen's table. */
export type Standing = z.infer<typeof StandingSchema>;

export const StandingSchema = z.object({
  playerId: z.number(),
  counties: z.number(),
  /** The most counties it ever held at once. */
  peakCounties: z.number(),
  villages: z.number(),
  towns: z.number(),
  cities: z.number(),
  population: z.number(),
  menInField: z.number(),
  gold: z.number(),
  wonders: z.number(),
  /** Counties it took from other crowns, and counties other crowns took from it. */
  conquered: z.number(),
  lost: z.number(),
  /** Men it lost in battle, and men of other crowns it killed. */
  menLost: z.number(),
  menKilled: z.number(),
  /** The tick it fell, if it did. */
  fellAt: z.number().optional(),
});

export const RealmGameOverSchema = z.object({
  type: z.literal('game-over'),
  winnerId: z.number(),
  reason: z.enum(['domination', 'elimination', 'coronation', 'reign']),
  /** Every crown's final standing, the fallen included. */
  standings: z.array(StandingSchema).default([]),
  /** The tick the reign ended on. */
  tick: z.number().default(0),
});
