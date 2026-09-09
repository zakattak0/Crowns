import { z } from 'zod';

export const TileOwnerChangedSchema = z.object({
  type: z.literal('tile-owner-changed'),
  tile: z.number(),
  owner: z.number(),
});

/**
 * One entry per building type. The HUD prices the build menu off these, so it
 * must carry *every* type -- a missing count silently reverts to the base price
 * while the sim charges the escalated one.
 */
export const BuildingCountsSchema = z.object({
  farm: z.number(),
  factory: z.number(),
  city: z.number(),
  port: z.number(),
  silo: z.number(),
});

export const PlayerStatsSchema = z.object({
  type: z.literal('player-stats'),
  playerId: z.number(),
  troops: z.number(),
  workers: z.number(),
  population: z.number(),
  maxPopulation: z.number(),
  /** Troops currently committed to an in-flight attack or fleet. */
  committedForce: z.number(),
  tileCount: z.number(),
  gold: z.number(),
  food: z.number(),
  supplies: z.number(),
  /** Net food/supply balance per tick -- negative means you're running down reserves. */
  foodBalance: z.number(),
  supplyBalance: z.number(),
  foodShortage: z.boolean(),
  supplyShortage: z.boolean(),
  buildingCounts: BuildingCountsSchema,
  /** Rail links the nation holds — its industrial density. */
  railLinks: z.number(),
  targetTroopRatio: z.number(),
  attackRatio: z.number(),
});

export const BuildingPlacedSchema = z.object({
  type: z.literal('building-placed'),
  tile: z.number(),
  buildingType: z.string(),
  owner: z.number(),
  name: z.string().optional(),
});

export const BuildingDestroyedSchema = z.object({
  type: z.literal('building-destroyed'),
  tile: z.number(),
});

export const CityRenamedSchema = z.object({
  type: z.literal('city-renamed'),
  tile: z.number(),
  name: z.string(),
});

export const FleetLaunchedSchema = z.object({
  type: z.literal('fleet-launched'),
  playerId: z.number(),
  fleetId: z.number(),
  originTile: z.number(),
  targetTile: z.number(),
  troops: z.number(),
});

export const FleetMovedSchema = z.object({
  type: z.literal('fleet-moved'),
  fleetId: z.number(),
  x: z.number(),
  y: z.number(),
});

export const FleetLandedSchema = z.object({
  type: z.literal('fleet-landed'),
  fleetId: z.number(),
  playerId: z.number(),
  tile: z.number(),
});

/** Live troop count on an advancing front, so the map can show the attack in progress. */
export const AttackProgressSchema = z.object({
  type: z.literal('attack-progress'),
  attackId: z.number(),
  playerId: z.number(),
  x: z.number(),
  y: z.number(),
  force: z.number(),
  initialForce: z.number(),
});

export const AttackEndedSchema = z.object({
  type: z.literal('attack-ended'),
  attackId: z.number(),
  playerId: z.number(),
});

/** A merchantman putting to sea from a port, following a real lane. */
export const TradeShipLaunchedSchema = z.object({
  type: z.literal('trade-ship-launched'),
  shipId: z.number(),
  ownerId: z.number(),
  originPort: z.number(),
  destinationPort: z.number(),
});

export const TradeShipMovedSchema = z.object({
  type: z.literal('trade-ship-moved'),
  shipId: z.number(),
  x: z.number(),
  y: z.number(),
});

export const TradeShipArrivedSchema = z.object({
  type: z.literal('trade-ship-arrived'),
  shipId: z.number(),
  ownerId: z.number(),
  gold: z.number(),
});

/** Track laid between two buildings, drawn as a rail line on the map. */
export const RailLinkedSchema = z.object({
  type: z.literal('rail-linked'),
  linkId: z.number(),
  ownerId: z.number(),
  tiles: z.array(z.number()),
});

export const RailRemovedSchema = z.object({
  type: z.literal('rail-removed'),
  linkId: z.number(),
});

/** Diplomatic history, for the notification feed and the relations HUD. */
export const DiplomacyChangedSchema = z.object({
  type: z.literal('diplomacy-changed'),
  a: z.number(),
  b: z.number(),
  relation: z.enum(['neutral', 'war', 'truce', 'alliance']),
  /** What happened, so the feed can word it: 'declared', 'agreed', 'formed', 'lapsed'. */
  event: z.enum(['declared', 'agreed', 'formed', 'lapsed', 'broken']),
  /** Tick the agreement runs to, for counting down in the HUD. */
  expiresAtTick: z.number(),
});

/** A proposal the other side turned down, so the player learns something from it. */
export const ProposalRejectedSchema = z.object({
  type: z.literal('proposal-rejected'),
  from: z.number(),
  to: z.number(),
  kind: z.enum(['alliance', 'peace', 'trade']),
  reason: z.string(),
});

/** A trade pact opening or closing between two nations. */
export const TradePactChangedSchema = z.object({
  type: z.literal('trade-pact-changed'),
  a: z.number(),
  b: z.number(),
  active: z.boolean(),
});

export const NationEliminatedSchema = z.object({
  type: z.literal('nation-eliminated'),
  playerId: z.number(),
  /** Who took their last tile, when it was a conquest rather than collapse. */
  byPlayerId: z.number().optional(),
});

/** A warhead leaving its silo, so the arc can be drawn from launch to impact. */
export const NukeLaunchedSchema = z.object({
  type: z.literal('nuke-launched'),
  playerId: z.number(),
  missileId: z.number(),
  originTile: z.number(),
  targetTile: z.number(),
  flightTicks: z.number(),
});

export const NukeMovedSchema = z.object({
  type: z.literal('nuke-moved'),
  missileId: z.number(),
  x: z.number(),
  y: z.number(),
  /** 0..1 along the flight, which is what gives the arc its height. */
  progress: z.number(),
});

export const NukeDetonatedSchema = z.object({
  type: z.literal('nuke-detonated'),
  playerId: z.number(),
  missileId: z.number(),
  tile: z.number(),
  /** Everything inside this is gone; out to `falloutRadius` it's a gamble. */
  blastRadius: z.number(),
  falloutRadius: z.number(),
});

/** Explains why a player's action did nothing, so the UI can surface it instead of silently ignoring the click. */
export const ActionRejectedSchema = z.object({
  type: z.literal('action-rejected'),
  playerId: z.number(),
  message: z.string(),
});

export const TickSchema = z.object({
  type: z.literal('tick'),
  tick: z.number(),
});

export const GameOverSchema = z.object({
  type: z.literal('game-over'),
  winnerId: z.number(),
  reason: z.enum(['territory', 'elimination']),
});

export const GameUpdateSchema = z.discriminatedUnion('type', [
  TileOwnerChangedSchema,
  PlayerStatsSchema,
  BuildingPlacedSchema,
  BuildingDestroyedSchema,
  CityRenamedSchema,
  FleetLaunchedSchema,
  FleetMovedSchema,
  FleetLandedSchema,
  AttackProgressSchema,
  AttackEndedSchema,
  TradeShipLaunchedSchema,
  TradeShipMovedSchema,
  TradeShipArrivedSchema,
  RailLinkedSchema,
  RailRemovedSchema,
  DiplomacyChangedSchema,
  ProposalRejectedSchema,
  TradePactChangedSchema,
  NationEliminatedSchema,
  NukeLaunchedSchema,
  NukeMovedSchema,
  NukeDetonatedSchema,
  ActionRejectedSchema,
  GameOverSchema,
  TickSchema,
]);

export type TileOwnerChanged = z.infer<typeof TileOwnerChangedSchema>;
export type PlayerStatsUpdate = z.infer<typeof PlayerStatsSchema>;
export type BuildingPlacedUpdate = z.infer<typeof BuildingPlacedSchema>;
export type BuildingDestroyedUpdate = z.infer<typeof BuildingDestroyedSchema>;
export type CityRenamedUpdate = z.infer<typeof CityRenamedSchema>;
export type FleetLaunchedUpdate = z.infer<typeof FleetLaunchedSchema>;
export type FleetMovedUpdate = z.infer<typeof FleetMovedSchema>;
export type FleetLandedUpdate = z.infer<typeof FleetLandedSchema>;
export type AttackProgressUpdate = z.infer<typeof AttackProgressSchema>;
export type AttackEndedUpdate = z.infer<typeof AttackEndedSchema>;
export type TradeShipLaunchedUpdate = z.infer<typeof TradeShipLaunchedSchema>;
export type TradeShipMovedUpdate = z.infer<typeof TradeShipMovedSchema>;
export type TradeShipArrivedUpdate = z.infer<typeof TradeShipArrivedSchema>;
export type RailLinkedUpdate = z.infer<typeof RailLinkedSchema>;
export type RailRemovedUpdate = z.infer<typeof RailRemovedSchema>;
export type DiplomacyChangedUpdate = z.infer<typeof DiplomacyChangedSchema>;
export type ProposalRejectedUpdate = z.infer<typeof ProposalRejectedSchema>;
export type TradePactChangedUpdate = z.infer<typeof TradePactChangedSchema>;
export type NationEliminatedUpdate = z.infer<typeof NationEliminatedSchema>;
export type NukeLaunchedUpdate = z.infer<typeof NukeLaunchedSchema>;
export type NukeMovedUpdate = z.infer<typeof NukeMovedSchema>;
export type NukeDetonatedUpdate = z.infer<typeof NukeDetonatedSchema>;
export type ActionRejectedUpdate = z.infer<typeof ActionRejectedSchema>;
export type GameOverUpdate = z.infer<typeof GameOverSchema>;
export type TickUpdate = z.infer<typeof TickSchema>;
export type GameUpdate = z.infer<typeof GameUpdateSchema>;
