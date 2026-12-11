import type { PlayerId } from '../Game';
import type { SettlementTier } from './Realm';
import type { RealmState } from './RealmState';

/**
 * Supply: how many men a county can feed. A host bigger than that starves —
 * it loses a share of the excess every month (`ATTRITION_PER_MONTH`) — so one
 * enormous stack marching through enemy country bleeds, and an army that
 * wants to stay whole splits up and works several fronts at once. Feeding men
 * is easiest at home, among your own towns and cities, and hardest in hill
 * country and on enemy ground, living off land that resists you.
 */

/** Men any county can feed on its own, before settlements and terrain. */
export const SUPPLY_BASE = 1000;

/** Extra men a settlement of your own can feed in its county. */
export const SUPPLY_FROM_SETTLEMENT: Record<SettlementTier, number> = {
  village: 600,
  town: 1500,
  city: 3000,
};

/** Highland feeds fewer — thin soil, few roads. */
export const SUPPLY_HIGHLAND_FACTOR = 0.7;

/** Ground that isn't yours feeds fewer still: foraging, not provisioning. */
export const SUPPLY_FOREIGN_FACTOR = 0.8;

/** Share of the men over a county's supply limit lost each month. */
export const ATTRITION_PER_MONTH = 0.03;

/**
 * The supply limit for a crown's men in a county, from what's there: its
 * terrain, its settlement, and whether the ground is the crown's own. Pure,
 * so the HUD can show exactly the number the simulation uses.
 */
export function supplyLimitFor(terrain: string | undefined, settlement: SettlementTier | undefined, own: boolean): number {
  const settlementBonus = own && settlement ? SUPPLY_FROM_SETTLEMENT[settlement] : 0;
  const terrainFactor = terrain === 'highland' ? SUPPLY_HIGHLAND_FACTOR : 1;
  const ownershipFactor = own ? 1 : SUPPLY_FOREIGN_FACTOR;
  return Math.round((SUPPLY_BASE + settlementBonus) * terrainFactor * ownershipFactor);
}

export function supplyLimit(state: RealmState, countyId: number, ownerId: PlayerId): number {
  const county = state.county(countyId);
  return supplyLimitFor(state.map.info(countyId)?.terrain, county?.settlement?.tier, county?.owner === ownerId);
}

/** Men lost to hunger over one month by a host this far over its limit. */
export function monthlyAttrition(men: number, limit: number): number {
  return Math.max(0, men - limit) * ATTRITION_PER_MONTH;
}
