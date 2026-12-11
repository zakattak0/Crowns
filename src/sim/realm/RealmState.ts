import type { PlayerId } from '../Game';
import type { CountyMap } from './CountyMap';
import { type CountyState, type Kingdom, type SettlementTier, TIER_ORDER, UNCLAIMED } from './Realm';

/**
 * Who holds what, and what stands on it. Ownership lives on the county, and
 * every change goes through `setOwner` so a kingdom's county count can never
 * disagree with the map.
 */
export class RealmState {
  readonly map: CountyMap;
  readonly kingdoms = new Map<PlayerId, Kingdom>();
  readonly counties = new Map<number, CountyState>();
  /** Which crown finished each wonder first — see `Monuments.ts`. At most one claimant, ever, per wonder. */
  readonly monumentsBuilt = new Map<string, PlayerId>();
  private readonly held = new Map<PlayerId, Set<number>>();

  constructor(map: CountyMap) {
    this.map = map;
    for (const county of map.counties) {
      this.counties.set(county.id, { id: county.id, owner: UNCLAIMED, siegeProgress: 0 });
    }
  }

  addKingdom(kingdom: Kingdom): void {
    this.kingdoms.set(kingdom.id, kingdom);
    this.held.set(kingdom.id, new Set());
  }

  county(id: number): CountyState | undefined {
    return this.counties.get(id);
  }

  ownerOf(countyId: number): PlayerId {
    return this.counties.get(countyId)?.owner ?? UNCLAIMED;
  }

  countiesOf(playerId: PlayerId): ReadonlySet<number> {
    return this.held.get(playerId) ?? new Set();
  }

  /** Sole authority on who holds a county, so counts and sets stay in step. */
  setOwner(countyId: number, owner: PlayerId): void {
    const county = this.counties.get(countyId);
    if (!county || county.owner === owner) return;

    if (county.owner !== UNCLAIMED) {
      this.held.get(county.owner)?.delete(countyId);
      const previous = this.kingdoms.get(county.owner);
      if (previous) previous.countyCount = Math.max(0, previous.countyCount - 1);
    }

    county.owner = owner;
    // Taking a county lifts the siege on it, whoever ends up holding it.
    county.siegeProgress = 0;

    if (owner !== UNCLAIMED) {
      this.held.get(owner)?.add(countyId);
      const next = this.kingdoms.get(owner);
      if (next) next.countyCount += 1;
    }
  }

  /** Every county a kingdom could march into: adjacent, and not already theirs. */
  bordersOf(playerId: PlayerId): number[] {
    const result = new Set<number>();
    for (const countyId of this.countiesOf(playerId)) {
      for (const neighbour of this.map.connections(countyId)) {
        if (this.ownerOf(neighbour) !== playerId) result.add(neighbour);
      }
    }
    return [...result];
  }

  /** Settlements a kingdom administers, founded or conquered. */
  /** How many of a crown's settlements stand at this tier or above — what makes its next one that big dearer. */
  settlementsAtLeast(playerId: PlayerId, tier: SettlementTier): number {
    const rank = TIER_ORDER.indexOf(tier);
    let count = 0;
    for (const countyId of this.countiesOf(playerId)) {
      const settlement = this.county(countyId)?.settlement;
      if (settlement && TIER_ORDER.indexOf(settlement.tier) >= rank) count++;
    }
    return count;
  }

  /**
   * A settlement on land bordering this county, if any — anyone's. A new
   * village needs open country around it: settlements can't stand cheek by
   * jowl, so where to plant one is a real choice and the map never fills
   * up with them.
   */
  neighbouringSettlement(countyId: number): number | undefined {
    for (const neighbour of this.map.info(countyId)?.neighbours ?? []) {
      if (this.county(neighbour)?.settlement) return neighbour;
    }
    return undefined;
  }

  settlementCount(playerId: PlayerId): number {
    let total = 0;
    for (const countyId of this.countiesOf(playerId)) {
      if (this.counties.get(countyId)?.settlement) total += 1;
    }
    return total;
  }

  /** Castles a kingdom is paying to keep standing. */
  castleCount(playerId: PlayerId): number {
    let total = 0;
    for (const countyId of this.countiesOf(playerId)) {
      const castle = this.counties.get(countyId)?.castle;
      if (castle && castle.garrison > 0) total += 1;
    }
    return total;
  }

  /** Total people a kingdom rules, which is its tax base and its levy pool. */
  populationOf(playerId: PlayerId): number {
    let total = 0;
    for (const countyId of this.countiesOf(playerId)) {
      total += this.counties.get(countyId)?.settlement?.population ?? 0;
    }
    return total;
  }
}
