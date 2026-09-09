import type { PlayerId } from '../Game';
import type { GameState } from '../GameState';
import type { Diplomacy } from '../diplomacy/Diplomacy';
import { findWaterPath } from '../naval/WaterPath';
import { BuildingType, HARBOUR_REACH } from './BuildingType';
import type { Economy } from './Economy';

/** Tiles of sea a merchantman covers per tick — slower than a war fleet. */
const TRADE_SHIP_SPEED = 1.1;

/** Ticks between a port considering a new sailing. */
const DISPATCH_INTERVAL = 22;

/** Most routes to plan in one tick, so a busy map never stalls on pathfinding. */
const PLANNING_BUDGET = 5;

/** Gold a domestic delivery pays its home port, plus a share of the distance covered. */
const DELIVERY_BASE_GOLD = 18;
const GOLD_PER_TILE_SAILED = 0.35;

/**
 * What a foreign port pays when a partner's ship docks there. International
 * trade is worth more than shuffling cargo between your own harbours, which
 * is the whole reason to sign a pact -- and because both sides send ships,
 * both sides collect.
 */
const FOREIGN_ARRIVAL_GOLD = 55;
const FOREIGN_GOLD_PER_TILE_SAILED = 0.5;

export interface TradeShip {
  id: number;
  /** Port that sent it, and who collects the bulk of the payment. */
  ownerId: PlayerId;
  originPort: number;
  destinationPort: number;
  destinationOwnerId: PlayerId;
  path: number[];
  progress: number;
  /** Gold paid out when it docks. */
  value: number;
}

export interface TradeDelivery {
  ship: TradeShip;
  /** Gold to the sending port's owner. */
  originGold: number;
  /** Gold to the receiving port's owner, if someone else owns it. */
  destinationGold: number;
  /** True when this was a run between two nations under a trade pact. */
  international: boolean;
}

/**
 * Merchant shipping between ports. Ports don't trade with an abstraction --
 * they send a ship, and the ship has to actually get there, following the
 * same A* sea lanes an invasion fleet does. That makes a port's worth depend
 * on where it sits: one on a busy, well-connected coast earns; one on a
 * landlocked sea with no partners earns nothing.
 */
export class TradeRoutes {
  private readonly ships: TradeShip[] = [];
  private nextId = 1;
  /** Ports with a ship already at sea, so each sends one at a time. */
  private readonly busyPorts = new Set<number>();
  /** Cached sea lanes between port pairs; null records "no route exists". */
  private readonly routeCache = new Map<string, number[] | null>();

  active(): readonly TradeShip[] {
    return this.ships;
  }

  /** Forgets any cached lane touching a port that no longer exists. */
  portRemoved(tile: number): void {
    this.busyPorts.delete(tile);
    for (const key of [...this.routeCache.keys()]) {
      if (key.startsWith(`${tile}:`) || key.endsWith(`:${tile}`)) this.routeCache.delete(key);
    }
  }

  /** Advances shipping and dispatches new sailings; returns arrivals to be paid. */
  step(state: GameState, economy: Economy, diplomacy: Diplomacy, tick: number): TradeDelivery[] {
    const deliveries: TradeDelivery[] = [];

    for (let i = this.ships.length - 1; i >= 0; i--) {
      const ship = this.ships[i];
      ship.progress += TRADE_SHIP_SPEED;
      if (ship.progress < ship.path.length - 1) continue;

      this.ships.splice(i, 1);
      this.busyPorts.delete(ship.originPort);

      // A port sacked mid-voyage pays nothing — the cargo had nowhere to land.
      if (!economy.buildingAt(ship.destinationPort) || !economy.buildingAt(ship.originPort)) continue;

      const destinationOwner = economy.buildingAt(ship.destinationPort)!.owner;
      const international = destinationOwner !== ship.ownerId;

      // A pact torn up mid-voyage means the ship arrives to a closed harbour.
      if (international && !diplomacy.hasTradePact(ship.ownerId, destinationOwner)) continue;

      deliveries.push({
        ship,
        // Foreign arrivals pay the *receiving* nation — that's the deal.
        originGold: international ? 0 : ship.value,
        destinationGold: international ? ship.value : 0,
        international,
      });
    }

    if (tick % DISPATCH_INTERVAL === 0) this.dispatch(state, economy, diplomacy);
    return deliveries;
  }

  private dispatch(state: GameState, economy: Economy, diplomacy: Diplomacy): void {
    const ports = [...economy.buildings.values()].filter((b) => b.type === BuildingType.Port);
    if (ports.length < 2) return;

    let planned = 0;
    for (const port of ports) {
      if (planned >= PLANNING_BUDGET) break;
      if (this.busyPorts.has(port.origin)) continue;
      // A port whose owner has lost the ground under it doesn't trade.
      if (state.ownerOf(port.origin) !== port.owner) continue;

      const partner = this.findPartner(state, diplomacy, ports, port.origin, port.owner);
      if (!partner) continue;

      planned++;
      const foreign = partner.owner !== port.owner;
      const value = foreign
        ? FOREIGN_ARRIVAL_GOLD + partner.path.length * FOREIGN_GOLD_PER_TILE_SAILED
        : DELIVERY_BASE_GOLD + partner.path.length * GOLD_PER_TILE_SAILED;
      this.busyPorts.add(port.origin);
      this.ships.push({
        id: this.nextId++,
        ownerId: port.owner,
        originPort: port.origin,
        destinationPort: partner.tile,
        destinationOwnerId: partner.owner,
        path: partner.path,
        progress: 0,
        value,
      });
    }
  }

  /**
   * The nearest reachable port a ship is actually allowed to visit: one of
   * this nation's own, or one belonging to a nation it holds a trade pact
   * with. Everything else is a closed harbour.
   */
  private findPartner(
    state: GameState,
    diplomacy: Diplomacy,
    ports: Array<{ origin: number; owner: PlayerId }>,
    from: number,
    owner: PlayerId,
  ): { tile: number; owner: PlayerId; path: number[] } | undefined {
    const { map } = state;
    const home = map.coordsOf(from);

    const candidates = ports
      .filter((port) => port.origin !== from)
      .filter((port) => port.owner === owner || diplomacy.hasTradePact(owner, port.owner))
      .map((port) => {
        const { x, y } = map.coordsOf(port.origin);
        return { port, distance: (x - home.x) ** 2 + (y - home.y) ** 2 };
      })
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 4);

    for (const { port } of candidates) {
      const key = `${from}:${port.origin}`;
      let path = this.routeCache.get(key);
      if (path === undefined) {
        // Ships leave from the quay, which is a few tiles out from the port's centre.
        path = findWaterPath(map, from, port.origin, HARBOUR_REACH) ?? null;
        this.routeCache.set(key, path);
      }
      if (path) return { tile: port.origin, owner: port.owner, path };
    }
    return undefined;
  }
}

/** Interpolated world position of a trade ship, for drawing it mid-voyage. */
export function tradeShipPosition(ship: TradeShip, map: { coordsOf(i: number): { x: number; y: number } }) {
  const { path } = ship;
  const clamped = Math.max(0, Math.min(ship.progress, path.length - 1));
  const index = Math.floor(clamped);
  const from = map.coordsOf(path[index]);
  if (index >= path.length - 1) return from;

  const to = map.coordsOf(path[index + 1]);
  const t = clamped - index;
  return { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
}
