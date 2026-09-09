import { Graphics } from 'pixi.js';
import { CountyMap, type CountyInfo } from '../sim/realm/CountyMap';
import type { RealmUpdate } from '../sim/realm/RealmUpdate';
import { PseudoRandom } from '../sim/PseudoRandom';
import { useRealmStore, type RealmSetup } from '../ui/state/realmStore';
import { RealmClient, type RivalSetup } from '../worker/RealmClient';
import { GameLoop } from './GameLoop';
import { findCountyPath } from '../sim/realm/CountyPath';
import { UNCLAIMED } from '../sim/realm/Realm';
import { Relation } from '../sim/diplomacy/Diplomacy';
import { CountyLayer } from './layers/CountyLayer';
import { MarchPathLayer, type MarchRoute } from './layers/MarchPathLayer';
import { RealmMarkerLayer } from './layers/RealmMarkerLayer';
import { loadCompiledMap } from './MapLoader';
import { createPixiApp, destroyPixiApp } from './PixiApp';

export const PLAYER_ID = 1;
const PLAYER_COLOR = 0xf2c14e;
const TICKS_PER_SECOND = 12;

/** How often a battle throws up its casualty numbers, in ticks. */
const CASUALTY_EVERY_TICKS = 6;

/** Heraldic colours for rival crowns — saturated enough to tell apart on a map. */
const RIVAL_COLORS = [
  0xc0453a, 0x4a72b8, 0x4f9d5d, 0x8f5bb5, 0xd07c2a, 0x3f9ea8, 0xb5486f, 0x7a6a4f,
  0x9c3f8c, 0x5f8c3a, 0xa8562c, 0x4d6fa8,
];

const HOUSE_NAMES = [
  'Aldoria', 'Ravenmark', 'Highwater', 'Caldwyn', 'Ostmark', 'Vandry', 'Ferrand', 'Lothair',
  'Brackenhold', 'Duncastle', 'Sarnia', 'Morwen',
];

export interface RealmSessionHandle {
  destroy(): void;
}

/**
 * Wires the map, the simulation worker and player input together. The session
 * opens in "choose your seat" mode: the counties are drawn and pannable, but
 * no game exists until a county is picked — which is also what makes "where
 * am I?" unambiguous.
 */
export async function startRealmSession(container: HTMLElement, setup: RealmSetup): Promise<RealmSessionHandle> {
  const compiled = await loadCompiledMap(setup.mapId);
  if (!compiled.countyIds || !compiled.manifest.counties) {
    throw new Error(`Map "${setup.mapId}" has no counties — run npm run build-maps`);
  }

  const pixi = await createPixiApp(container, compiled);
  const countyMap = new CountyMap(
    compiled.manifest.width,
    compiled.manifest.height,
    compiled.countyIds,
    compiled.manifest.counties as CountyInfo[],
  );

  const countyLayer = new CountyLayer(countyMap.width, countyMap.height, compiled.countyIds);
  pixi.viewport.addChild(countyLayer.sprite);
  const paths = new MarchPathLayer();
  pixi.viewport.addChild(paths.container);
  const markers = new RealmMarkerLayer();
  pixi.viewport.addChild(markers.container);

  // Outline for the county under the cursor, and a brighter one for the selection.
  const hoverOutline = new Graphics();
  const selectOutline = new Graphics();
  pixi.viewport.addChild(hoverOutline);
  pixi.viewport.addChild(selectOutline);

  const client = new RealmClient();
  const colors = new Map<number, number>([[PLAYER_ID, PLAYER_COLOR]]);
  let loop: GameLoop | undefined;
  let started = false;

  const store = () => useRealmStore.getState();
  store().setCounties(countyMap.counties);

  pixi.app.ticker.add((ticker) => markers.update(pixi.viewport.scale.x, ticker.deltaMS));
  pixi.app.ticker.add((ticker) => countyLayer.render(ticker.deltaMS));

  const seatOf = (countyId: number) => {
    const seat = countyMap.info(countyId)?.seatTile ?? 0;
    return { x: (seat % countyMap.width) + 0.5, y: Math.floor(seat / countyMap.width) + 0.5 };
  };

  const unsubscribe = client.onUpdates((updates: RealmUpdate[]) => {
    const s = store();

    for (const update of updates) {
      switch (update.type) {
        case 'county-owner-changed': {
          s.setCountyOwner(update.countyId, update.owner);
          countyLayer.setOwner(update.countyId, update.owner, colors.get(update.owner) ?? 0xffffff);
          break;
        }
        case 'settlement-changed': {
          const { x, y } = seatOf(update.countyId);
          s.setSettlement(update.countyId, update.tier, update.population);
          markers.setSettlement(update.countyId, x, y, update.tier, countyMap.info(update.countyId)?.name ?? '');
          break;
        }
        case 'castle-changed': {
          const { x, y } = seatOf(update.countyId);
          s.setCastle(update.countyId, update.standing ? update.garrison : undefined);
          markers.setCastle(update.countyId, x, y, update.standing);
          break;
        }
        case 'army-moved': {
          const from = seatOf(update.countyId);
          let x = from.x;
          let y = from.y;
          // Draw a marching army partway between the two seats it travels between.
          if (update.marchingTo !== undefined) {
            const to = seatOf(update.marchingTo);
            x += (to.x - x) * update.fraction;
            y += (to.y - y) * update.fraction;
          }
          markers.setArmy(update.armyId, x, y, update.men, colors.get(update.ownerId) ?? 0xffffff);
          markers.tintArmy(update.armyId, colors.get(update.ownerId) ?? 0xffffff);
          s.setArmy({
            id: update.armyId,
            ownerId: update.ownerId,
            countyId: update.countyId,
            men: update.men,
            marchingTo: update.marchingTo,
            route: update.route,
          });
          armyPositions.set(update.armyId, { x, y });
          break;
        }
        case 'muster-changed': {
          s.setMuster({
            id: update.musterId,
            ownerId: update.ownerId,
            countyId: update.countyId,
            men: update.men,
            ticksRemaining: update.ticksRemaining,
            totalTicks: update.totalTicks,
          });
          if (update.ownerId === PLAYER_ID) {
            const seat = seatOf(update.countyId);
            markers.setMuster(
              update.countyId,
              seat.x,
              seat.y,
              1 - update.ticksRemaining / Math.max(1, update.totalTicks),
              Math.round(update.men),
            );
          }
          break;
        }
        case 'muster-ended': {
          s.removeMuster(update.musterId);
          markers.clearMuster(update.countyId);
          break;
        }
        case 'army-disbanded': {
          markers.removeArmy(update.armyId);
          s.removeArmy(update.armyId);
          break;
        }
        case 'realm-stats': {
          s.setStats(update.playerId, {
            gold: update.gold,
            income: update.income,
            taxes: update.taxes,
            upkeep: update.upkeep,
            population: update.population,
            countyCount: update.countyCount,
            settlementCount: update.settlementCount,
            levyAvailable: update.levyAvailable,
            menInField: update.menInField,
          });
          break;
        }
        case 'siege-progress': {
          s.setSiege(update.countyId, {
            progress: update.progress,
            besieger: update.besieger,
            kind: update.kind,
          });
          const seat = seatOf(update.countyId);
          markers.setSiege(update.countyId, seat.x, seat.y, update.progress, update.kind);
          besieged.add(update.countyId);
          break;
        }
        case 'battle-fought': {
          const seat = seatOf(update.countyId);
          markers.setBattle(
            update.countyId,
            seat.x,
            seat.y,
            colors.get(update.attacker) ?? 0xffffff,
            colors.get(update.defender) ?? 0xffffff,
            update.attackerStrength,
            update.defenderStrength,
          );
          // Losses are thrown up off the fight, but only now and then — one
          // number per side per tick would be an unreadable blizzard.
          if (fighting.has(update.countyId) === false || tickOfBatch % CASUALTY_EVERY_TICKS === 0) {
            markers.addCasualty(seat.x - 1.2, seat.y, update.attackerLosses, colors.get(update.attacker) ?? 0xffffff);
            markers.addCasualty(seat.x + 1.2, seat.y, update.defenderLosses, colors.get(update.defender) ?? 0xffffff);
          }
          // A feed line when the fighting starts, not every blow of it.
          if (!fighting.has(update.countyId) && (update.attacker === PLAYER_ID || update.defender === PLAYER_ID)) {
            s.pushFeed(`Battle joined in ${countyMap.info(update.countyId)?.name ?? 'the field'}.`, 'war');
          }
          s.setBattle(update.countyId, {
            attacker: update.attacker,
            defender: update.defender,
            attackerStrength: update.attackerStrength,
            defenderStrength: update.defenderStrength,
          });
          fighting.add(update.countyId);
          break;
        }
        case 'diplomacy-changed': {
          const a = s.kingdomName(update.a);
          const b = s.kingdomName(update.b);
          if (update.a === PLAYER_ID || update.b === PLAYER_ID) {
            s.setRelation(update.a === PLAYER_ID ? update.b : update.a, update.relation);
          }
          s.pushFeed(
            update.event === 'declared'
              ? `${a} has declared war on ${b}.`
              : update.event === 'agreed'
                ? `${a} and ${b} have come to terms.`
                : `The peace between ${a} and ${b} has lapsed.`,
            update.event === 'declared' ? 'war' : 'peace',
          );
          break;
        }
        case 'nation-eliminated': {
          s.pushFeed(`${s.kingdomName(update.playerId)} is no more.`, 'loss');
          break;
        }
        case 'notice': {
          if (update.playerId === PLAYER_ID) s.showNotice(update.message);
          break;
        }
        case 'game-over': {
          s.setGameOver({ winnerId: update.winnerId, reason: update.reason });
          break;
        }
        case 'tick': {
          tickOfBatch = update.tick;
          s.setTick(update.tick);
          break;
        }
      }
    }

    // A siege or a battle that stopped simply stops being reported, so
    // anything the simulation didn't mention this batch is over.
    for (const countyId of markers.siegedCounties()) {
      if (besieged.has(countyId)) continue;
      markers.clearSiege(countyId);
      store().setSiege(countyId, undefined);
    }
    besieged.clear();

    for (const countyId of markers.battlingCounties()) {
      if (fighting.has(countyId)) continue;
      markers.clearBattle(countyId);
      store().setBattle(countyId, undefined);
    }
    fighting.clear();

    drawRoutes();
  });

  const armyPositions = new Map<number, { x: number; y: number }>();
  const besieged = new Set<number>();
  const fighting = new Set<number>();
  let tickOfBatch = 0;

  /** Whether the player's men may set foot in a county, mirroring the sim's rule. */
  function canEnter(countyId: number): boolean {
    const s = store();
    const owner = s.countyState[countyId]?.owner ?? UNCLAIMED;
    if (owner === PLAYER_ID || owner === UNCLAIMED) return true;
    return s.relations[owner] === Relation.War;
  }

  /** Draws the road every one of the player's armies is currently taking. */
  function drawRoutes(): void {
    const s = store();
    const routes: MarchRoute[] = [];

    for (const army of Object.values(s.armies)) {
      if (army.ownerId !== PLAYER_ID || army.route.length === 0) continue;
      routes.push({
        from: armyPositions.get(army.id) ?? seatOf(army.countyId),
        hops: army.route.map(seatOf),
        color: PLAYER_COLOR,
        emphasis: s.selectedArmy === army.id,
      });
    }
    paths.setRoutes(routes);
  }

  /**
   * The road an order would take if it were given now. Shown while a county
   * is hovered with an army in hand, so a long march can be judged before it
   * is committed to.
   */
  function drawPreview(countyId: number | undefined): void {
    const s = store();
    const army = s.selectedArmy === null ? undefined : s.armies[s.selectedArmy];
    if (!army || countyId === undefined || army.route.length > 0) {
      paths.setPreview(undefined, true);
      return;
    }

    const origin = army.marchingTo ?? army.countyId;
    if (origin === countyId) {
      paths.setPreview(undefined, true);
      return;
    }

    const reachable = canEnter(countyId);
    const route = reachable ? findCountyPath(countyMap, origin, countyId, canEnter) : undefined;
    paths.setPreview(
      {
        from: armyPositions.get(army.id) ?? seatOf(army.countyId),
        hops: (route ?? [countyId]).map(seatOf),
        color: PLAYER_COLOR,
        emphasis: true,
      },
      reachable && route !== undefined,
    );
  }

  const speedWatch = useRealmStore.subscribe((state) => {
    if (!loop) return;
    loop.isPaused = state.isPaused;
    loop.speedMultiplier = state.speedMultiplier;
  });

  function drawOutline(graphic: Graphics, countyId: number | undefined, color: number, width: number): void {
    graphic.clear();
    if (countyId === undefined) return;

    // Trace the county's edge tiles. Cheap enough at this scale, and gives a
    // crisp outline that follows the real border rather than a bounding box.
    const ids = compiled.countyIds!;
    for (let tile = 0; tile < ids.length; tile++) {
      if (ids[tile] !== countyId) continue;
      const x = tile % countyMap.width;
      const y = (tile - x) / countyMap.width;
      const edge =
        (x > 0 && ids[tile - 1] !== countyId) ||
        (x < countyMap.width - 1 && ids[tile + 1] !== countyId) ||
        (y > 0 && ids[tile - countyMap.width] !== countyId) ||
        (y < countyMap.height - 1 && ids[tile + countyMap.width] !== countyId);
      if (edge) graphic.rect(x, y, 1, 1);
    }
    graphic.fill({ color, alpha: width });
  }

  function worldAtPointer(event: PointerEvent): { x: number; y: number } {
    const rect = pixi.app.canvas.getBoundingClientRect();
    return pixi.viewport.toWorld(event.clientX - rect.left, event.clientY - rect.top);
  }

  function countyAtPointer(event: PointerEvent): number | undefined {
    const world = worldAtPointer(event);
    return countyMap.countyAtPoint(Math.floor(world.x), Math.floor(world.y));
  }

  /** The player's own armies under the cursor, nearest first. */
  function ownArmiesAtPointer(event: PointerEvent): number[] {
    const s = store();
    const mine = new Set(
      Object.values(s.armies)
        .filter((army) => army.ownerId === PLAYER_ID)
        .map((army) => army.id),
    );
    if (mine.size === 0) return [];
    const world = worldAtPointer(event);
    return markers.armiesAt(world.x, world.y, mine);
  }

  function setSelectedArmy(armyId: number | null): void {
    store().selectArmy(armyId);
    markers.selectArmy(armyId);
    drawRoutes();
  }

  const onMove = (event: PointerEvent) => {
    const county = countyAtPointer(event);
    if (county !== store().hoveredCounty) {
      store().setHoveredCounty(county);
      drawOutline(hoverOutline, county, 0xffffff, 0.22);
    }
    drawPreview(county);
  };

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const county = countyAtPointer(event);
    if (county === undefined) return;

    if (!started) {
      void begin(county);
      return;
    }

    // Clicking the host itself is how you pick it up. Repeated clicks on a
    // stack of them cycle through, so a county holding several is workable
    // without going near the panel.
    const under = ownArmiesAtPointer(event);
    if (under.length > 0) {
      const current = store().selectedArmy;
      const at = current === null ? -1 : under.indexOf(current);
      setSelectedArmy(under[(at + 1) % under.length]);
      store().selectCounty(county);
      drawOutline(selectOutline, county, 0xffe08a, 0.4);
      return;
    }

    setSelectedArmy(null);
    store().selectCounty(county);
    drawOutline(selectOutline, county, 0xffe08a, 0.4);
  };

  /** Right-click is the march order, so selecting and moving never fight over one button. */
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    if (!started) return;

    const s = store();
    if (s.selectedArmy === null) return;
    const county = countyAtPointer(event as PointerEvent);
    if (county === undefined) return;

    const army = s.armies[s.selectedArmy];
    if (!army) return;

    client.order({ order: 'move-army', playerId: PLAYER_ID, armyId: army.id, countyId: county });
    paths.setPreview(undefined, true);
  };

  async function begin(homeCounty: number): Promise<void> {
    started = true;
    hoverOutline.clear();

    const rng = new PseudoRandom(homeCounty * 31 + setup.rivalCount);
    const taken = new Set([homeCounty]);
    const rivals: RivalSetup[] = [];

    // Seat rivals far apart, so nobody starts breathing down another's neck.
    const candidates = countyMap.counties.filter((c) => c.neighbours.length > 0);
    for (let i = 0; i < setup.rivalCount && candidates.length > 0; i++) {
      let best = candidates[0];
      let bestDistance = -1;
      for (let attempt = 0; attempt < 120; attempt++) {
        const candidate = candidates[rng.nextInt(0, candidates.length)];
        if (taken.has(candidate.id)) continue;
        let nearest = Infinity;
        for (const other of taken) {
          const seat = countyMap.info(other)!.seatTile;
          const dx = (candidate.seatTile % countyMap.width) - (seat % countyMap.width);
          const dy = Math.floor(candidate.seatTile / countyMap.width) - Math.floor(seat / countyMap.width);
          nearest = Math.min(nearest, dx * dx + dy * dy);
        }
        if (nearest > bestDistance) {
          bestDistance = nearest;
          best = candidate;
        }
      }
      taken.add(best.id);
      const id = i + 2;
      const color = RIVAL_COLORS[i % RIVAL_COLORS.length];
      colors.set(id, color);
      rivals.push({
        id,
        name: HOUSE_NAMES[i % HOUSE_NAMES.length],
        color,
        homeCounty: best.id,
        seed: id * 7919 + homeCounty,
      });
    }

    store().beginReign(
      [
        { id: PLAYER_ID, name: setup.kingdomName, color: PLAYER_COLOR, isPlayer: true },
        ...rivals.map((r) => ({ id: r.id, name: r.name, color: r.color, isPlayer: false })),
      ],
      homeCounty,
    );

    client.init(
      setup.mapId,
      { id: PLAYER_ID, name: setup.kingdomName, color: PLAYER_COLOR, homeCounty },
      rivals,
      homeCounty * 17 + 91,
    );

    const seat = seatOf(homeCounty);
    pixi.viewport.animate({ position: { x: seat.x, y: seat.y }, scale: 3.2, time: 650 });

    loop = new GameLoop({ ticksPerSecond: TICKS_PER_SECOND, onAdvance: (ticks) => client.advance(ticks) });
    loop.isPaused = store().isPaused;
    loop.speedMultiplier = store().speedMultiplier;
    loop.start();
  }

  // React panels issue orders through here rather than holding the client.
  store().bindOrders((order) => client.order(order));

  pixi.app.canvas.addEventListener('pointerdown', onDown);
  pixi.app.canvas.addEventListener('pointermove', onMove);
  pixi.app.canvas.addEventListener('contextmenu', onContextMenu);

  // The panel can select an army too, and the map has to agree with it.
  const selectionWatch = useRealmStore.subscribe((state) => {
    markers.selectArmy(state.selectedArmy);
  });

  return {
    destroy() {
      pixi.app.canvas.removeEventListener('pointerdown', onDown);
      pixi.app.canvas.removeEventListener('pointermove', onMove);
      pixi.app.canvas.removeEventListener('contextmenu', onContextMenu);
      unsubscribe();
      speedWatch();
      selectionWatch();
      loop?.stop();
      client.destroy();
      destroyPixiApp(pixi);
    },
  };
}
