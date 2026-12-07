import { Graphics } from 'pixi.js';
import { CountyMap, CountyTerrain, type CountyInfo } from '../sim/realm/CountyMap';
import type { RealmUpdate } from '../sim/realm/RealmUpdate';
import { isLand } from '../sim/TileMap';
import { useRealmStore, type FeedEntry, type RealmSetup } from '../ui/state/realmStore';
import { RealmClient, type RivalSetup } from '../worker/RealmClient';
import type { RealmOrder } from '../worker/RealmProtocol';
import { findCountyPath } from '../sim/realm/CountyPath';
import { seatRivals } from '../sim/realm/Seating';
import { TIERS, UNCLAIMED } from '../sim/realm/Realm';
import { findBuilding } from '../sim/realm/Buildings';
import { findMonument } from '../sim/realm/Monuments';
import { TICKS_PER_TURN } from '../sim/realm/Turns';
import { Relation } from '../sim/diplomacy/Diplomacy';
import { CountyLayer } from './layers/CountyLayer';
import { FogLayer } from './layers/FogLayer';
import { MinimapLayer } from './layers/MinimapLayer';
import { OceanSparkleLayer } from './layers/OceanSparkleLayer';
import { MarchPathLayer, type MarchRoute } from './layers/MarchPathLayer';
import { RealmMarkerLayer } from './layers/RealmMarkerLayer';
import { roadClashOffsets } from './formation';
import { ResourceLayer } from './layers/ResourceLayer';
import { SeaRouteLayer } from './layers/SeaRouteLayer';
import { loadCompiledMap } from './MapLoader';
import { ticksPerSecond } from '../ui/gameTime';
import { BANNER_COLORS, EXTRA_RIVAL_COLORS } from '../ui/realm/realmMaps';
import { visibleFrom } from './vision';
import { loadMapArt } from './mapArt';
import { ArtStyle, artStyleForTier } from './art/realmSprites';
import { createPixiApp, destroyPixiApp } from './PixiApp';

export const PLAYER_ID = 1;
/** A hovered-but-not-yet-ordered road — deliberately a cool colour nowhere near any crown's own banner, so it never reads as a real march already under way. */
/** The clock hands the worker at most this many ticks at once, and no more often than this. */
const MAX_BATCH_TICKS = 12;
const MIN_BATCH_INTERVAL_MS = 90;
/** The same county can't stop the clock twice for the same trouble within two months. */
const ALERT_COOLDOWN_TICKS = 2 * TICKS_PER_TURN;

const PREVIEW_COLOR = 0x7fd4ff;

/** How often a battle throws up its casualty numbers, in ticks. */
const CASUALTY_EVERY_TICKS = 6;

/** Counties out from your own land, or from a unit in the field, that stay lit up. */
const VISION_RADIUS = 2;

const HOUSE_NAMES = [
  'Aldoria', 'Ravenmark', 'Highwater', 'Caldwyn', 'Ostmark', 'Vandry', 'Ferrand', 'Lothair',
  'Brackenhold', 'Duncastle', 'Sarnia', 'Morwen', 'Thornbury', 'Glaswick', 'Elmhaven', 'Corvane',
  'Wexmoor', 'Halbrecht', 'Saltmere', 'Ivelle',
];

/** On the map of Japan the rival crowns are clans, named for the great houses of the warring-states age. */
const CLAN_NAMES = [
  'Oda', 'Takeda', 'Uesugi', 'Mori', 'Shimazu', 'Date', 'Hojo', 'Imagawa', 'Chosokabe', 'Otomo',
  'Asakura', 'Azai', 'Mogami', 'Satake', 'Ryuzoji', 'Amago', 'Ouchi', 'Hosokawa', 'Miyoshi', 'Tokugawa',
];

export interface RealmSessionHandle {
  /**
   * Takes ownership of the order channel. Deliberately separate from starting
   * up: two sessions can be in flight at once (React re-runs effects, and a
   * restart replaces one mid-load), and only the one that is actually kept may
   * bind — otherwise orders are posted to a worker that has been terminated
   * and the game silently stops responding.
   */
  activate(): void;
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
    compiled.manifest.seaCrossings ?? [],
    compiled.manifest.mountainPasses ?? [],
  );

  // Just above the base terrain bitmap, so the open sea catches a little light.
  const oceanSparkles = new OceanSparkleLayer(compiled.terrain, countyMap.width);
  pixi.viewport.addChild(oceanSparkles.container);

  const countyLayer = new CountyLayer(countyMap.width, countyMap.height, compiled.countyIds);
  pixi.viewport.addChild(countyLayer.sprite);
  // Straits and resources sit under everything else: they're a feature of the
  // map, not of anything happening on it.
  const seaRoutes = new SeaRouteLayer(countyMap);
  pixi.viewport.addChild(seaRoutes.container);
  // Pixi rasterises text once, so the label faces have to be loaded first or
  // every name is drawn (and stays) in the fallback font.
  await Promise.all([
    document.fonts.load('32px "IM Fell English"'),
    document.fonts.load('700 32px "Alegreya Sans"'),
  ]).catch(() => undefined);
  const mapArt = await loadMapArt();
  const resources = new ResourceLayer(countyMap, mapArt);
  pixi.viewport.addChild(resources.container);

  const paths = new MarchPathLayer();
  pixi.viewport.addChild(paths.container);
  const markers = new RealmMarkerLayer();
  markers.battleIcon = mapArt.battle;
  pixi.viewport.addChild(markers.container);

  // On top of the markers, so fog actually hides what it covers rather than
  // sitting under an army icon that pokes through it.
  const fog = new FogLayer(countyMap.width, countyMap.height, compiled.countyIds);
  pixi.viewport.addChild(fog.sprite);

  // Outline for the county under the cursor, and a brighter one for the
  // selection — drawn over the fog, so you can still see what you're
  // pointing at even somewhere you have no eyes on.
  const hoverOutline = new Graphics();
  const selectOutline = new Graphics();
  pixi.viewport.addChild(hoverOutline);
  pixi.viewport.addChild(selectOutline);

  // A corner overview of the whole map — territory and fog, resampled down
  // rather than drawn with the pixi scene graph, since it's a small,
  // infrequently-updated bitmap rather than anything that needs sprites.
  const minimap = new MinimapLayer(countyMap, compiled.terrain);
  minimap.canvas.title = 'Click to jump the camera there';
  container.appendChild(minimap.canvas);
  minimap.canvas.addEventListener('pointerdown', (event) => {
    const rect = minimap.canvas.getBoundingClientRect();
    const target = minimap.worldAt(event.clientX - rect.left, event.clientY - rect.top);
    pixi.viewport.animate({ position: target, time: 350 });
  });

  // The box showing where the camera is looking right now — updated on
  // every pan and zoom, not just when the game's own state changes.
  const updateMinimapViewport = () => {
    const bounds = pixi.viewport.getVisibleBounds();
    minimap.setViewport({ x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height });
  };
  // 'moved' covers every camera change pixi-viewport makes — drag, wheel
  // and pinch zoom, decelerate, the animated pans this session does itself
  // — so this one listener is enough to keep the box honest.
  pixi.viewport.on('moved', updateMinimapViewport);
  updateMinimapViewport();

  const client = new RealmClient();
  // The player's chosen banner; rivals are dealt every other one, in order.
  const PLAYER_COLOR = setup.color;
  const RIVAL_COLORS = [
    ...BANNER_COLORS.map((banner) => banner.color).filter((color) => color !== PLAYER_COLOR),
    ...EXTRA_RIVAL_COLORS,
  ];
  const colors = new Map<number, number>([[PLAYER_ID, PLAYER_COLOR]]);
  /** A crown's banner colour, or none for unclaimed ground. */
  const ownerColor = (ownerId: number | undefined): number | undefined =>
    ownerId === undefined || ownerId === UNCLAIMED ? undefined : colors.get(ownerId);
  // A settlement (and the castle beside it) is painted in its size's look —
  // see `artStyleForTier`.
  const styleOf = (countyId: number) => artStyleForTier(store().countyState[countyId]?.tier);
  let started = false;

  const store = () => useRealmStore.getState();
  // Takes the opening "time is paused" note down once the clock starts.
  let pausedNoteWatch = () => {};
  store().setCounties(countyMap.counties);

  pixi.app.ticker.add((ticker) => markers.update(pixi.viewport.scale.x, ticker.deltaMS));
  pixi.app.ticker.add((ticker) => countyLayer.render(ticker.deltaMS));
  pixi.app.ticker.add((ticker) => oceanSparkles.update(ticker.deltaMS));

  // The clock. The world runs in real time: each frame banks however many
  // ticks the current speed says have passed, and hands them to the worker
  // in small batches. Only one batch is ever in flight — a machine that
  // can't keep up simply plays slower, rather than piling up a backlog it
  // then races through.
  const lastAlert = new Map<string, number>();
  let tickBank = 0;
  let batchInFlight = false;
  let sinceLastBatchMS = 0;
  pixi.app.ticker.add((ticker) => {
    const s = store();
    if (!started || s.paused || s.menuOpen || s.gameOver) {
      tickBank = 0;
      return;
    }
    // Reports arrive a tick apart at the slow speeds, a batch apart at the fast.
    markers.setReportInterval(Math.max(MIN_BATCH_INTERVAL_MS, 1000 / ticksPerSecond(s.speed)));
    tickBank = Math.min(tickBank + (ticker.deltaMS / 1000) * ticksPerSecond(s.speed), MAX_BATCH_TICKS * 2);
    sinceLastBatchMS += ticker.deltaMS;
    if (batchInFlight || sinceLastBatchMS < MIN_BATCH_INTERVAL_MS) return;
    const ticks = Math.min(MAX_BATCH_TICKS, Math.floor(tickBank));
    if (ticks < 1) return;
    tickBank -= ticks;
    sinceLastBatchMS = 0;
    batchInFlight = true;
    client.advance(ticks);
  });

  /**
   * Posts to the notification center. `about` names the trouble (a battle in
   * one county, say): a fight that skips a tick between reports must not read
   * as a fresh one and post again, so the same trouble posts at most once
   * every couple of months. Returns whether it posted.
   */
  function notify(text: string, tone: FeedEntry['tone'], about?: string): boolean {
    if (about !== undefined) {
      const last = lastAlert.get(about);
      if (last !== undefined && tickOfBatch - last < ALERT_COOLDOWN_TICKS) return false;
      lastAlert.set(about, tickOfBatch);
    }
    store().pushFeed(text, tone);
    return true;
  }

  /**
   * Stops the clock for something the player has to answer — a war on them,
   * a peace offer, their land under siege — and says why in the notification
   * center. Never resumes on its own: the player decides when time moves.
   */
  function pauseFor(reason: string, about?: string): void {
    if (!notify(reason, 'alert', about)) return;
    store().setPaused(true);
  }

  const seatOf = (countyId: number) => {
    const seat = countyMap.info(countyId)?.seatTile ?? 0;
    return { x: (seat % countyMap.width) + 0.5, y: Math.floor(seat / countyMap.width) + 0.5 };
  };

  const unsubscribe = client.onUpdates((updates: RealmUpdate[]) => {
    const s = store();

    for (const update of updates) {
      switch (update.type) {
        case 'county-owner-changed': {
          // The capture flash is a deliberate "look here" cue — fine for
          // the player's own gains and losses, but for a rival's it just
          // points a finger at wherever their settlement happens to be,
          // fog or no fog. A rival founding or losing a county to another
          // rival draws no flash at all.
          const previousOwner = s.countyState[update.countyId]?.owner;
          const involvesPlayer = update.owner === PLAYER_ID || previousOwner === PLAYER_ID;
          s.setCountyOwner(update.countyId, update.owner);
          countyLayer.setOwner(update.countyId, update.owner, colors.get(update.owner) ?? 0xffffff, involvesPlayer);
          // A settlement that changes hands flies its new owner's banners at once.
          const taken = s.countyState[update.countyId];
          if (taken?.tier) {
            const seat = seatOf(update.countyId);
            const name = taken.settlementName ?? countyMap.info(update.countyId)?.name ?? '';
            markers.setSettlement(update.countyId, seat.x, seat.y, taken.tier, name, artStyleForTier(taken.tier), ownerColor(update.owner));
          }
          // A county that has just changed hands isn't being taken any more.
          // Its last report this batch said 100%, and if the capture landed
          // on a turn's final tick nothing later in the batch would say
          // otherwise — so the bar would sit at "100%" all through the next
          // round of orders. Any new siege later in the batch re-adds it.
          besieged.delete(update.countyId);
          markers.clearSiege(update.countyId);
          s.setSiege(update.countyId, undefined);
          break;
        }
        case 'settlement-changed': {
          const { x, y } = seatOf(update.countyId);
          s.setSettlement(update.countyId, update.tier, update.population, update.buildings, update.name, update.monumentBuilt);
          const owner = s.countyState[update.countyId]?.owner;
          const displayName = update.name ?? countyMap.info(update.countyId)?.name ?? '';
          markers.setSettlement(update.countyId, x, y, update.tier, displayName, artStyleForTier(update.tier), ownerColor(owner));
          // Its castle, if it has one, takes the settlement's new look too.
          const garrison = s.countyState[update.countyId]?.garrison;
          if (garrison !== undefined) markers.setCastle(update.countyId, x, y, true, artStyleForTier(update.tier), ownerColor(owner));
          // A village takes the ground over outright: a Worker's old Farm or
          // Mine, and the land's own wheat, are both built over.
          resources.clearImprovement(update.countyId);
          resources.clearResource(update.countyId);
          break;
        }
        case 'rural-changed': {
          s.setRural(update.countyId, update.improved, update.kind);
          if (update.improved && update.kind) {
            const { x, y } = seatOf(update.countyId);
            resources.setImprovement(update.countyId, x, y, update.kind);
          } else {
            resources.clearImprovement(update.countyId);
          }
          break;
        }
        case 'coronation-changed':
          if (update.active) {
            s.setCoronation(update.playerId, { countyId: update.countyId, progress: update.progress, totalTicks: update.totalTicks });
          } else {
            s.endCoronation(update.playerId, update.barredUntil);
          }
          break;
        case 'county-unrest':
          s.setRestless(
            update.countyId,
            update.formerOwner !== undefined && update.until !== undefined
              ? { formerOwner: update.formerOwner, until: update.until }
              : undefined,
          );
          break;
        case 'castle-changed': {
          const { x, y } = seatOf(update.countyId);
          s.setCastle(update.countyId, update.standing ? update.garrison : undefined);
          const owner = s.countyState[update.countyId]?.owner;
          markers.setCastle(update.countyId, x, y, update.standing, styleOf(update.countyId), ownerColor(owner));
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
          // Any Cavalry in the host puts a horseman at the head of its column.
          const mounted = (update.composition?.cavalry ?? 0) >= 1;
          markers.setArmy(update.armyId, x, y, update.men, colors.get(update.ownerId) ?? 0xffffff, ArtStyle.Medieval, mounted);
          markers.tintArmy(update.armyId, colors.get(update.ownerId) ?? 0xffffff);
          s.setArmy({
            id: update.armyId,
            ownerId: update.ownerId,
            countyId: update.countyId,
            men: update.men,
            composition: update.composition,
            marchingTo: update.marchingTo,
            route: update.route,
          });
          armyPositions.set(update.armyId, { x, y });
          break;
        }
        case 'settler-moved': {
          const from = seatOf(update.countyId);
          let x = from.x;
          let y = from.y;
          if (update.marchingTo !== undefined) {
            const to = seatOf(update.marchingTo);
            x += (to.x - x) * update.fraction;
            y += (to.y - y) * update.fraction;
          }
          markers.setSettler(update.settlerId, x, y, colors.get(update.ownerId) ?? 0xffffff, update.role);
          markers.tintSettler(update.settlerId, colors.get(update.ownerId) ?? 0xffffff);
          s.setSettler({
            id: update.settlerId,
            ownerId: update.ownerId,
            role: update.role,
            countyId: update.countyId,
            marchingTo: update.marchingTo,
            route: update.route,
          });
          settlerPositions.set(update.settlerId, { x, y });
          break;
        }
        case 'settler-disbanded': {
          markers.removeSettler(update.settlerId);
          s.removeSettler(update.settlerId);
          break;
        }
        case 'settler-training-changed': {
          s.setSettlerTraining({
            id: update.trainingId,
            ownerId: update.ownerId,
            role: update.role,
            countyId: update.countyId,
            ticksRemaining: update.ticksRemaining,
            totalTicks: update.totalTicks,
          });
          markers.setSettlerTraining(update.countyId, update.role, update.ticksRemaining, update.totalTicks);
          break;
        }
        case 'settler-training-ended': {
          s.removeSettlerTraining(update.trainingId);
          markers.clearSettlerTraining(update.countyId);
          break;
        }
        case 'improvement-changed': {
          s.setImprovement({
            countyId: update.countyId,
            ownerId: update.ownerId,
            kind: update.kind,
            ticksRemaining: update.ticksRemaining,
            totalTicks: update.totalTicks,
          });
          const seat = seatOf(update.countyId);
          markers.setImprovement(
            update.countyId,
            seat.x,
            seat.y,
            update.ticksRemaining,
            update.totalTicks,
            colors.get(update.ownerId) ?? 0xffffff,
          );
          break;
        }
        case 'improvement-ended': {
          s.removeImprovement(update.countyId);
          markers.clearImprovement(update.countyId);
          break;
        }
        case 'building-changed': {
          s.setBuilding({
            countyId: update.countyId,
            ownerId: update.ownerId,
            buildingId: update.buildingId,
            ticksRemaining: update.ticksRemaining,
            totalTicks: update.totalTicks,
          });
          markers.setBuilding(
            update.countyId,
            findBuilding(update.buildingId)?.name ?? 'A building',
            update.ticksRemaining,
            update.totalTicks,
          );
          break;
        }
        case 'building-ended': {
          s.removeBuilding(update.countyId);
          markers.clearBuilding(update.countyId);
          break;
        }
        case 'upgrade-changed': {
          s.setUpgrade({
            countyId: update.countyId,
            ownerId: update.ownerId,
            target: update.target,
            ticksRemaining: update.ticksRemaining,
            totalTicks: update.totalTicks,
          });
          markers.setUpgrade(update.countyId, TIERS[update.target].displayName, update.ticksRemaining, update.totalTicks);
          break;
        }
        case 'upgrade-ended': {
          s.removeUpgrade(update.countyId);
          markers.clearUpgrade(update.countyId);
          break;
        }
        case 'building-finished': {
          if (update.ownerId === PLAYER_ID) {
            s.pushFeed(`${findBuilding(update.buildingId)?.name ?? 'A building'} stands finished.`, 'neutral');
          }
          break;
        }
        case 'monument-changed': {
          s.setMonument({
            countyId: update.countyId,
            ownerId: update.ownerId,
            monumentId: update.monumentId,
            ticksRemaining: update.ticksRemaining,
            totalTicks: update.totalTicks,
          });
          markers.setMonument(
            update.countyId,
            findMonument(update.monumentId)?.name ?? 'A wonder',
            update.ticksRemaining,
            update.totalTicks,
          );
          break;
        }
        case 'monument-ended': {
          s.removeMonument(update.countyId);
          markers.clearMonument(update.countyId);
          break;
        }
        case 'monument-finished': {
          if (update.ownerId === PLAYER_ID) {
            s.pushFeed(`${findMonument(update.monumentId)?.name ?? 'A wonder'} stands finished.`, 'neutral');
          }
          break;
        }
        case 'world-monuments': {
          s.setWorldMonuments(update.claimed);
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
          // Every crown's levy is shown gathering, not just your own. A rival
          // host that simply appears on the map looks conjured out of nothing;
          // watching it muster for several seconds first is the whole warning.
          markers.setMuster(update.countyId, Math.round(update.men), update.ticksRemaining, update.totalTicks);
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
            iron: update.iron,
            builtMonuments: update.builtMonuments,
          });
          break;
        }
        case 'treasury-changed': {
          if (update.playerId === PLAYER_ID) s.setTreasury(update.gold, update.iron);
          break;
        }
        case 'siege-progress': {
          if (
            s.countyState[update.countyId]?.owner === PLAYER_ID &&
            !markers.siegedCounties().includes(update.countyId)
          ) {
            const where = countyMap.info(update.countyId)?.name ?? 'Your county';
            if (update.kind === 'siege') {
              // Walls under siege are worth stopping for; open land being
              // occupied is news the clock keeps running through.
              pauseFor(`${where} is under siege. Time is paused.`, `siege:${update.countyId}`);
            } else {
              notify(`${where} is being occupied.`, 'war', `siege:${update.countyId}`);
            }
          }
          s.setSiege(update.countyId, {
            progress: update.progress,
            besieger: update.besieger,
            kind: update.kind,
            ticksRemaining: update.ticksRemaining,
            totalTicks: update.totalTicks,
          });
          const seat = seatOf(update.countyId);
          markers.setSiege(update.countyId, seat.x, seat.y, update.kind, update.ticksRemaining, update.totalTicks);
          besieged.add(update.countyId);
          break;
        }
        case 'battle-fought': {
          // A fight in a county is drawn on its seat; one on a road between
          // two marching hosts, midway between them, where they met.
          const roadA = update.armies ? armyPositions.get(update.armies[0]) : undefined;
          const roadB = update.armies ? armyPositions.get(update.armies[1]) : undefined;
          const seat =
            roadA && roadB ? { x: (roadA.x + roadB.x) / 2, y: (roadA.y + roadB.y) / 2 } : seatOf(update.countyId);
          // Two hosts meeting on a road stand at nearly the same point:
          // draw each a little back along its own road, either side of the
          // fight, so neither hides the other.
          if (update.armies) {
            const back = (armyId: number) => {
              const army = store().armies[armyId];
              if (army?.marchingTo === undefined) return undefined;
              const from = seatOf(army.countyId);
              const to = seatOf(army.marchingTo);
              const length = Math.hypot(from.x - to.x, from.y - to.y);
              return length > 0 ? { x: (from.x - to.x) / length, y: (from.y - to.y) / length } : undefined;
            };
            const [offsetA, offsetB] = roadClashOffsets(back(update.armies[0]), back(update.armies[1]));
            clashSlots.set(update.armies[0], offsetA);
            clashSlots.set(update.armies[1], offsetB);
            clashing.add(update.armies[0]);
            clashing.add(update.armies[1]);
          }
          // A battle of yours is news, not an emergency: it's posted, and the
          // clock keeps running.
          const newBattle = !markers.battlingCounties().includes(update.countyId);
          if (newBattle && (update.attacker === PLAYER_ID || update.defender === PLAYER_ID)) {
            notify(`Battle joined in ${countyMap.info(update.countyId)?.name ?? 'the field'}.`, 'war', `battle:${update.countyId}`);
          }
          // Your own side always reads first, so "120 ⚔ 100" means your 120
          // against their 100 rather than whichever crown the simulation
          // happened to name the attacker.
          const ours = update.defender === PLAYER_ID;
          const near = ours ? update.defender : update.attacker;
          const far = ours ? update.attacker : update.defender;
          const nearMen = ours ? update.defenderStrength : update.attackerStrength;
          const farMen = ours ? update.attackerStrength : update.defenderStrength;
          const nearLosses = ours ? update.defenderLosses : update.attackerLosses;
          const farLosses = ours ? update.attackerLosses : update.defenderLosses;

          markers.setBattle(
            update.countyId,
            seat.x,
            seat.y,
            colors.get(near) ?? 0xffffff,
            colors.get(far) ?? 0xffffff,
            nearMen,
            farMen,
          );
          // Losses are thrown up off the fight, but only now and then — one
          // number per side per tick would be an unreadable blizzard.
          if (fighting.has(update.countyId) === false || tickOfBatch % CASUALTY_EVERY_TICKS === 0) {
            markers.addCasualty(seat.x - 1.2, seat.y, nearLosses, colors.get(near) ?? 0xffffff);
            markers.addCasualty(seat.x + 1.2, seat.y, farLosses, colors.get(far) ?? 0xffffff);
          }
          s.setBattle(update.countyId, {
            attacker: near,
            defender: far,
            attackerStrength: nearMen,
            defenderStrength: farMen,
          });
          fighting.add(update.countyId);
          break;
        }
        case 'diplomacy-changed': {
          const a = s.kingdomName(update.a);
          const b = s.kingdomName(update.b);
          if (update.a === PLAYER_ID || update.b === PLAYER_ID) {
            s.setRelation(update.a === PLAYER_ID ? update.b : update.a, update.relation, tickOfBatch);
            if (update.event === 'declared' && update.a !== PLAYER_ID) {
              pauseFor(`${a} has declared war on you. Time is paused.`);
              break;
            }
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
        case 'peace-offered': {
          if (update.to === PLAYER_ID) {
            s.addPeaceOffer(update.from);
            pauseFor(`${s.kingdomName(update.from)} sues for peace. Time is paused.`);
          }
          break;
        }
        case 'peace-offer-closed': {
          if (update.to === PLAYER_ID) s.removePeaceOffer(update.from);
          break;
        }
        case 'proposal-rejected': {
          if (update.from === PLAYER_ID) s.showNotice(update.reason);
          break;
        }
        case 'nation-eliminated': {
          s.pushFeed(`${s.kingdomName(update.playerId)} is no more.`, 'loss');
          break;
        }
        case 'notice': {
          if (update.playerId === PLAYER_ID) {
            s.showNotice(update.message);
            if (update.important) s.pushFeed(update.message, 'alert');
          }
          break;
        }
        case 'game-over': {
          s.setGameOver({ winnerId: update.winnerId, reason: update.reason, standings: update.standings, tick: update.tick });
          break;
        }
        case 'tick': {
          tickOfBatch = update.tick;
          s.setTick(update.tick);
          break;
        }
      }
    }

    // A road fight that a stretch of real time didn't report is over (see
    // the same reasoning for battles below): its hosts stand where they are.
    if (updates.some((update) => update.type === 'tick')) {
      for (const armyId of clashSlots.keys()) if (!clashing.has(armyId)) clashSlots.delete(armyId);
    }
    clashing.clear();
    arrangeFormations();

    // A batch carries a 'tick' update only when the clock advanced the world,
    // never from an order's own immediate feedback — so this is exactly the
    // signal that a stretch of time just played out.
    const ranTicks = updates.some((update) => update.type === 'tick');

    // A siege or a battle that stopped simply stops being reported, so
    // anything a batch of real time didn't mention is over. Only a batch that
    // actually ran ticks can say that: an order's feedback batch never
    // carries siege or battle reports at all, and treating its silence as
    // "over" wiped every bar on the map the moment a player gave an order.
    if (ranTicks) {
      for (const countyId of markers.siegedCounties()) {
        if (besieged.has(countyId)) continue;
        markers.clearSiege(countyId);
        store().setSiege(countyId, undefined);
      }
      for (const countyId of markers.battlingCounties()) {
        if (fighting.has(countyId)) continue;
        markers.clearBattle(countyId);
        store().setBattle(countyId, undefined);
      }
    }
    besieged.clear();
    fighting.clear();

    drawRoutes();
    refreshFog();

    if (ranTicks) batchInFlight = false;
  });

  /**
   * Spreads out the hosts and colonists standing in the same county, so
   * every one can be seen and clicked instead of one sprite hiding the rest
   * (see `formationOffsets`). Anything on the march keeps to its road.
   */
  function arrangeFormations(): void {
    const s = store();
    const byCounty = new Map<number, Array<{ kind: 'army' | 'settler'; id: number }>>();
    const add = (countyId: number, member: { kind: 'army' | 'settler'; id: number }) => {
      const group = byCounty.get(countyId) ?? [];
      group.push(member);
      byCounty.set(countyId, group);
    };
    const standing = <T extends { id: number; marchingTo?: number }>(list: T[]) =>
      list.filter((unit) => unit.marchingTo === undefined).sort((a, b) => a.id - b.id);
    for (const army of standing(Object.values(s.armies))) add(army.countyId, { kind: 'army', id: army.id });
    for (const settler of standing(Object.values(s.settlers))) add(settler.countyId, { kind: 'settler', id: settler.id });
    markers.setFormations(
      [...byCounty.values()].filter((group) => group.length > 1),
      clashSlots,
    );
  }

  const armyPositions = new Map<number, { x: number; y: number }>();
  const settlerPositions = new Map<number, { x: number; y: number }>();
  const besieged = new Set<number>();
  const fighting = new Set<number>();
  // Hosts fighting on a road, and where each is drawn from the point they
  // met; `clashing` is the ones a batch has reported, to tell when one ends.
  const clashSlots = new Map<number, { x: number; y: number }>();
  const clashing = new Set<number>();
  let tickOfBatch = 0;

  /** Whether the player's men may set foot in a county, mirroring the sim's rule. */
  function canEnter(countyId: number): boolean {
    const s = store();
    const owner = s.countyState[countyId]?.owner ?? UNCLAIMED;
    if (owner === PLAYER_ID || owner === UNCLAIMED) return true;
    return s.relations[owner] === Relation.War;
  }

  /** Draws the road every one of the player's armies and settlers is currently taking. */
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
    for (const settler of Object.values(s.settlers)) {
      if (settler.ownerId !== PLAYER_ID || settler.route.length === 0) continue;
      routes.push({
        from: settlerPositions.get(settler.id) ?? seatOf(settler.countyId),
        hops: settler.route.map(seatOf),
        color: PLAYER_COLOR,
        emphasis: s.selectedSettler === settler.id,
      });
    }
    paths.setRoutes(routes);
  }

  /**
   * What the player can actually see right now: their own land, a couple of
   * counties beyond it, and a couple around every army and settler they have
   * out in the field — recomputed fresh from the current owned counties and
   * unit positions rather than tracked incrementally, since it only has to
   * run once per batch of updates, not once per tick.
   */
  function visibleCounties(): Set<number> {
    const s = store();
    const sources = new Set<number>();
    for (const [idText, view] of Object.entries(s.countyState)) {
      if (view.owner === PLAYER_ID) sources.add(Number(idText));
    }
    for (const army of Object.values(s.armies)) if (army.ownerId === PLAYER_ID) sources.add(army.countyId);
    for (const settler of Object.values(s.settlers)) if (settler.ownerId === PLAYER_ID) sources.add(settler.countyId);

    return visibleFrom(countyMap, sources, VISION_RADIUS);
  }

  // Every county ever brought into view, and whoever `countyState` said held
  // it the *last* time it actually was — not read live. This is what lets
  // the fog and the minimap show "what you remember" for ground you've
  // explored but don't currently have eyes on, rather than either the live
  // truth (which you have no way of actually knowing) or nothing at all.
  const everSeenCounties = new Set<number>();
  const rememberedOwners = new Map<number, number>();

  function refreshFog(): void {
    // Debug mode, or the end of the reign, already lifted the fog and showed
    // every label outright — see the watcher below. Nothing to recompute.
    if (store().debugMode || store().gameOver) return;
    const visible = visibleCounties();
    const countyState = store().countyState;
    for (const id of visible) {
      everSeenCounties.add(id);
      rememberedOwners.set(id, countyState[id]?.owner ?? UNCLAIMED);
    }
    fog.update(visible, everSeenCounties, rememberedOwners, colors);
    markers.setLabelVisibility(visible);
    minimap.render(rememberedOwners, colors, visible, everSeenCounties);
  }

  /**
   * The road an order would take if it were given now. Shown while a county
   * is hovered with an army or a settler in hand, so a long march can be
   * judged before it is committed to.
   */
  function drawPreview(countyId: number | undefined): void {
    const s = store();
    const army = s.selectedArmy === null ? undefined : s.armies[s.selectedArmy];
    const settler = s.selectedSettler === null ? undefined : s.settlers[s.selectedSettler];
    const mover = army ?? settler;
    const positions = army ? armyPositions : settlerPositions;
    if (!mover || countyId === undefined || mover.route.length > 0) {
      paths.setPreview(undefined, true);
      return;
    }

    const origin = mover.marchingTo ?? mover.countyId;
    if (origin === countyId) {
      paths.setPreview(undefined, true);
      return;
    }

    const reachable = canEnter(countyId);
    const route = reachable ? findCountyPath(countyMap, origin, countyId, canEnter) : undefined;
    paths.setPreview(
      {
        from: positions.get(mover.id) ?? seatOf(mover.countyId),
        hops: (route ?? [countyId]).map(seatOf),
        // Never the crown's own colour here — this road hasn't been
        // ordered yet, and using the same colour as an actual march (drawn
        // by `drawRoutes`) would make the two impossible to tell apart.
        color: PREVIEW_COLOR,
        emphasis: true,
      },
      reachable && route !== undefined,
    );
  }

  /** Glides the camera to a county's seat — what the unit tray uses to jump to a pick. */
  function panToCounty(countyId: number): void {
    const seat = seatOf(countyId);
    pixi.viewport.animate({ position: seat, time: 350 });
  }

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

  /**
   * The player's own hosts a click should pick up, nearest first: those under
   * the cursor, or failing that any standing in the county clicked. The
   * fallback is what makes picking up an army reliable — you point at the
   * county your men are in and you get them, rather than having to hit a
   * marker that may be a few pixels wide.
   */
  function ownArmiesAtPointer(event: PointerEvent, county: number | undefined, directOnly = false): number[] {
    const s = store();
    const mine = Object.values(s.armies).filter((army) => army.ownerId === PLAYER_ID);
    if (mine.length === 0) return [];

    const world = worldAtPointer(event);
    const under = markers.armiesAt(world.x, world.y, new Set(mine.map((army) => army.id)));
    if (under.length > 0 || directOnly) return under;

    return mine
      .filter((army) => army.countyId === county && army.marchingTo === undefined)
      .map((army) => army.id);
  }

  /** Same idea as `ownArmiesAtPointer`, for the player's own settlers. */
  function ownSettlersAtPointer(event: PointerEvent, county: number | undefined, directOnly = false): number[] {
    const s = store();
    const mine = Object.values(s.settlers).filter((settler) => settler.ownerId === PLAYER_ID);
    if (mine.length === 0) return [];

    const world = worldAtPointer(event);
    const under = markers.settlersAt(world.x, world.y, new Set(mine.map((settler) => settler.id)));
    if (under.length > 0 || directOnly) return under;

    return mine
      .filter((settler) => settler.countyId === county && settler.marchingTo === undefined)
      .map((settler) => settler.id);
  }

  function setSelectedArmy(armyId: number | null): void {
    store().selectArmy(armyId);
    markers.selectArmy(armyId);
    drawRoutes();
  }

  function setSelectedSettler(settlerId: number | null): void {
    store().selectSettler(settlerId);
    markers.selectSettler(settlerId);
    drawRoutes();
  }

  const onMove = (event: PointerEvent) => {
    const county = countyAtPointer(event);
    if (county !== store().hoveredCounty) {
      store().setHoveredCounty(county);
      drawOutline(hoverOutline, county, 0xffffff, 0.22);
    }
    store().setHoverScreenPos(event.clientX, event.clientY);
    drawPreview(county);
  };

  const onDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    const county = countyAtPointer(event);
    if (county === undefined) {
      // Land with no county is another country beyond the board — say so
      // when someone's trying to send a unit there, rather than ignoring it.
      const world = worldAtPointer(event);
      const tile = Math.floor(world.y) * countyMap.width + Math.floor(world.x);
      const foreignLand = isLand(compiled.terrain[tile] ?? 0);
      if (foreignLand && (!started || store().selectedArmy !== null || store().selectedSettler !== null)) {
        store().showNotice('That land lies beyond the realm. No army or settler can go there.');
        return;
      }
      // Open water, or off the map entirely — there is nothing here to
      // govern, so nothing stays selected either.
      if (started) {
        setSelectedArmy(null);
        setSelectedSettler(null);
        store().selectCounty(null);
        drawOutline(selectOutline, undefined, 0xffe08a, 0.4);
      }
      return;
    }

    if (!started) {
      if (countyMap.terrainOf(county) === CountyTerrain.Mountain) {
        store().showNotice('Too rugged to found a seat here — choose somewhere else.');
        return;
      }
      void begin(county);
      return;
    }

    // Clicking the host itself is how you pick it up. Repeated clicks on a
    // stack of them cycle through, so a county holding several is workable
    // without going near the panel.
    // A sprite actually under the cursor wins — a host or a colonist alike,
    // now that a county's units stand side by side. Only a click that hits
    // none of them falls back to whatever stands in the county, hosts first.
    const directArmies = ownArmiesAtPointer(event, county, true);
    const directSettlers = directArmies.length > 0 ? [] : ownSettlersAtPointer(event, county, true);
    const under = directSettlers.length > 0 ? [] : directArmies.length > 0 ? directArmies : ownArmiesAtPointer(event, county);
    if (under.length > 0) {
      const current = store().selectedArmy;
      const at = current === null ? -1 : under.indexOf(current);
      setSelectedArmy(under[(at + 1) % under.length]);
      store().selectCounty(county);
      drawOutline(selectOutline, county, 0xffe08a, 0.4);
      return;
    }

    // No army under the cursor — a settler is worth picking up the same way.
    const underSettlers = directSettlers.length > 0 ? directSettlers : ownSettlersAtPointer(event, county);
    if (underSettlers.length > 0) {
      const current = store().selectedSettler;
      const at = current === null ? -1 : underSettlers.indexOf(current);
      setSelectedSettler(underSettlers[(at + 1) % underSettlers.length]);
      store().selectCounty(county);
      drawOutline(selectOutline, county, 0xffe08a, 0.4);
      return;
    }

    setSelectedArmy(null);
    setSelectedSettler(null);
    store().selectCounty(county);
    drawOutline(selectOutline, county, 0xffe08a, 0.4);
  };

  /** Right-click is the march order, so selecting and moving never fight over one button. */
  const onContextMenu = (event: MouseEvent) => {
    event.preventDefault();
    if (!started) return;

    const s = store();
    const county = countyAtPointer(event as PointerEvent);
    if (county === undefined) return;

    if (s.selectedSettler !== null) {
      const settler = s.settlers[s.selectedSettler];
      if (settler) client.order({ order: 'move-settler', playerId: PLAYER_ID, settlerId: settler.id, countyId: county });
      paths.setPreview(undefined, true);
      return;
    }

    if (s.selectedArmy === null) return;
    const army = s.armies[s.selectedArmy];
    if (!army) return;

    client.order({ order: 'move-army', playerId: PLAYER_ID, armyId: army.id, countyId: county });
    paths.setPreview(undefined, true);
  };

  async function begin(homeCounty: number): Promise<void> {
    started = true;
    hoverOutline.clear();

    const rivals: RivalSetup[] = [];

    // Fair seats, far apart: see seatRivals.
    const rivalNames = setup.mapId.startsWith('japan') ? CLAN_NAMES : HOUSE_NAMES;
    seatRivals(countyMap, homeCounty, setup.rivalCount).forEach((seat, i) => {
      const id = i + 2;
      const color = RIVAL_COLORS[i % RIVAL_COLORS.length];
      colors.set(id, color);
      rivals.push({
        id,
        name: rivalNames[i % rivalNames.length],
        color,
        homeCounty: seat,
        seed: id * 7919 + homeCounty,
      });
    });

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
    // The reign starts paused, so the player can look around and give first
    // orders before the world starts moving.
    store().setPaused(true);
    store().pushFeed('Time is paused. Press Space, or pick a speed, when you are ready.', 'alert');
    // Stale the moment the clock starts: take it back down then, rather
    // than leave "time is paused" on screen through a running reign.
    const pausedNote = store().feed[0]?.id;
    pausedNoteWatch();
    pausedNoteWatch = useRealmStore.subscribe((state) => {
      if (state.paused) return;
      pausedNoteWatch();
      pausedNoteWatch = () => {};
      if (pausedNote !== undefined) state.dropFeed(pausedNote);
    });
  }

  // React panels issue orders through here rather than holding the client.
  const sendOrder = (order: RealmOrder) => client.order(order);

  pixi.app.canvas.addEventListener('pointerdown', onDown);
  pixi.app.canvas.addEventListener('pointermove', onMove);
  pixi.app.canvas.addEventListener('contextmenu', onContextMenu);

  // The panel can select an army or a settler too, and the map has to agree.
  const selectionWatch = useRealmStore.subscribe((state) => {
    markers.selectArmy(state.selectedArmy);
    markers.selectSettler(state.selectedSettler);
  });

  /** Every county's *current* owner, read straight from the store — debug mode's own view, never the remembered one. */
  function liveOwnersMap(): Map<number, number> {
    const owners = new Map<number, number>();
    for (const [idText, view] of Object.entries(store().countyState)) owners.set(Number(idText), view.owner);
    return owners;
  }

  /**
   * Debug mode on: show everything, live, fog or no fog. Debug mode off:
   * hand back to `refreshFog()` rather than hand-rolling the same repaint
   * here — `fog`'s own `visible`/`everSeen`/`owners` fields were frozen
   * the moment debug mode was switched on (`refreshFog` bails out early
   * while it's active, so nothing updates them), so re-enabling the fog
   * without going through `refreshFog` first would repaint it from
   * whatever was true *before* debug mode started, not from the game as
   * it actually stands now.
   */
  function syncDebugMode(enabled: boolean): void {
    fog.setEnabled(!enabled);
    if (enabled) {
      markers.setLabelVisibility(null);
      minimap.render(liveOwnersMap(), colors, null, null);
    } else {
      refreshFog();
    }
  }

  // Fog lifts in debug mode, and for good once the reign is over, so the
  // whole map can be looked over at the end.
  const fogLifted = (state: { debugMode: boolean; gameOver: unknown }) => state.debugMode || state.gameOver !== null;
  // Tucking the results away to look over the finished map draws the camera
  // back far enough to take in the whole of it.
  let resultsHidden = store().resultsHidden;
  const resultsWatch = useRealmStore.subscribe((state) => {
    if (state.resultsHidden === resultsHidden) return;
    resultsHidden = state.resultsHidden;
    if (!resultsHidden) return;
    // Nothing selected, so no panel covers the map being looked over.
    setSelectedArmy(null);
    setSelectedSettler(null);
    store().selectCounty(null);
    drawOutline(selectOutline, undefined, 0xffe08a, 0.4);
    const { width, height } = pixi.manifest;
    const scale = Math.min(pixi.app.screen.width / width, pixi.app.screen.height / height) * 0.9;
    pixi.viewport.animate({ position: { x: width / 2, y: height / 2 }, scale, time: 700 });
  });
  let debugMode = fogLifted(store());
  syncDebugMode(debugMode);
  const debugWatch = useRealmStore.subscribe((state) => {
    if (fogLifted(state) === debugMode) return;
    debugMode = fogLifted(state);
    syncDebugMode(debugMode);
  });

  return {
    activate() {
      store().bindOrders(sendOrder);
      store().bindPanToCounty(panToCounty);
    },
    destroy() {
      pixi.app.canvas.removeEventListener('pointerdown', onDown);
      pixi.app.canvas.removeEventListener('pointermove', onMove);
      pixi.app.canvas.removeEventListener('contextmenu', onContextMenu);
      unsubscribe();
      selectionWatch();
      debugWatch();
      resultsWatch();
      pausedNoteWatch();
      client.destroy();
      pixi.viewport.off('moved', updateMinimapViewport);
      destroyPixiApp(pixi);
      minimap.canvas.remove();
      // Never leave the panels pointed at a worker that no longer exists.
      if (useRealmStore.getState().order === sendOrder) useRealmStore.getState().bindOrders(() => {});
      if (useRealmStore.getState().panToCounty === panToCounty) useRealmStore.getState().bindPanToCounty(() => {});
    },
  };
}
