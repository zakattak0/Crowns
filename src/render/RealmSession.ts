import { Graphics } from 'pixi.js';
import { CountyMap, CountyTerrain, type CountyInfo } from '../sim/realm/CountyMap';
import type { RealmUpdate } from '../sim/realm/RealmUpdate';
import { PseudoRandom } from '../sim/PseudoRandom';
import { useRealmStore, type RealmSetup } from '../ui/state/realmStore';
import { RealmClient, type RivalSetup } from '../worker/RealmClient';
import type { RealmOrder } from '../worker/RealmProtocol';
import { findCountyPath } from '../sim/realm/CountyPath';
import { UNCLAIMED } from '../sim/realm/Realm';
import { findBuilding } from '../sim/realm/Buildings';
import { findMonument } from '../sim/realm/Monuments';
import { Era, ERA_DISPLAY_NAME, findTech } from '../sim/realm/Technology';
import { TICKS_PER_TURN } from '../sim/realm/Turns';
import { Relation } from '../sim/diplomacy/Diplomacy';
import { CountyLayer } from './layers/CountyLayer';
import { FogLayer } from './layers/FogLayer';
import { MinimapLayer } from './layers/MinimapLayer';
import { OceanSparkleLayer } from './layers/OceanSparkleLayer';
import { MarchPathLayer, type MarchRoute } from './layers/MarchPathLayer';
import { RealmMarkerLayer } from './layers/RealmMarkerLayer';
import { ResourceLayer } from './layers/ResourceLayer';
import { SeaRouteLayer } from './layers/SeaRouteLayer';
import { loadCompiledMap } from './MapLoader';
import { createPixiApp, destroyPixiApp } from './PixiApp';

export const PLAYER_ID = 1;
const PLAYER_COLOR = 0xf2c14e;
/** A hovered-but-not-yet-ordered road — deliberately a cool colour nowhere near any crown's own banner, so it never reads as a real march already under way. */
const PREVIEW_COLOR = 0x7fd4ff;

/** How often a battle throws up its casualty numbers, in ticks. */
const CASUALTY_EVERY_TICKS = 6;

/** Counties out from your own land, or from a unit in the field, that stay lit up. */
const VISION_RADIUS = 2;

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
  const resources = new ResourceLayer(countyMap);
  pixi.viewport.addChild(resources.container);

  const paths = new MarchPathLayer();
  pixi.viewport.addChild(paths.container);
  const markers = new RealmMarkerLayer();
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
  const minimap = new MinimapLayer(countyMap);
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
  const colors = new Map<number, number>([[PLAYER_ID, PLAYER_COLOR]]);
  // Every crown's own place in the tech race, for era-flavored art — see
  // `realmSprites.ts`. Defaults to Ancient, same as a freshly founded kingdom.
  const eras = new Map<number, Era>();
  const eraOf = (ownerId: number | undefined): Era => (ownerId === undefined ? Era.Ancient : (eras.get(ownerId) ?? Era.Ancient));
  let started = false;

  const store = () => useRealmStore.getState();
  store().setCounties(countyMap.counties);

  pixi.app.ticker.add((ticker) => markers.update(pixi.viewport.scale.x, ticker.deltaMS));
  pixi.app.ticker.add((ticker) => countyLayer.render(ticker.deltaMS));
  pixi.app.ticker.add((ticker) => resources.update(ticker.deltaMS));
  pixi.app.ticker.add((ticker) => oceanSparkles.update(ticker.deltaMS));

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
          markers.setSettlement(update.countyId, x, y, update.tier, displayName, eraOf(owner));
          // A village founded over a Worker's old Farm or Mine takes the
          // seat over outright — nothing left here for that glyph to mark.
          resources.clearImprovement(update.countyId);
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
        case 'castle-changed': {
          const { x, y } = seatOf(update.countyId);
          s.setCastle(update.countyId, update.standing ? update.garrison : undefined);
          const owner = s.countyState[update.countyId]?.owner;
          markers.setCastle(update.countyId, x, y, update.standing, eraOf(owner));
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
          markers.setArmy(update.armyId, x, y, update.men, colors.get(update.ownerId) ?? 0xffffff, eraOf(update.ownerId));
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
          const seat = seatOf(update.countyId);
          markers.setSettlerTraining(
            update.countyId,
            seat.x,
            seat.y,
            1 - update.ticksRemaining / Math.max(1, update.totalTicks),
            colors.get(update.ownerId) ?? 0xffffff,
          );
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
            1 - update.ticksRemaining / Math.max(1, update.totalTicks),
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
          const seat = seatOf(update.countyId);
          markers.setBuilding(
            update.countyId,
            seat.x,
            seat.y,
            1 - update.ticksRemaining / Math.max(1, update.totalTicks),
            colors.get(update.ownerId) ?? 0xffffff,
          );
          break;
        }
        case 'building-ended': {
          s.removeBuilding(update.countyId);
          markers.clearBuilding(update.countyId);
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
          const seat = seatOf(update.countyId);
          markers.setMonument(
            update.countyId,
            seat.x,
            seat.y,
            1 - update.ticksRemaining / Math.max(1, update.totalTicks),
            colors.get(update.ownerId) ?? 0xffffff,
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
          const musterSeat = seatOf(update.countyId);
          markers.setMuster(
            update.countyId,
            musterSeat.x,
            musterSeat.y,
            1 - update.ticksRemaining / Math.max(1, update.totalTicks),
            Math.round(update.men),
            colors.get(update.ownerId) ?? 0xffffff,
          );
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
            research: update.research,
            iron: update.iron,
            era: update.era,
            currentResearch: update.currentResearch,
            researchedTechs: update.researchedTechs,
            builtMonuments: update.builtMonuments,
          });
          break;
        }
        case 'research-changed': {
          if (update.playerId === PLAYER_ID) s.setCurrentResearch(update.playerId, update.currentResearch);
          break;
        }
        case 'treasury-changed': {
          if (update.playerId === PLAYER_ID) s.setTreasury(update.gold, update.research, update.iron);
          break;
        }
        case 'tech-researched': {
          if (update.playerId === PLAYER_ID) {
            s.pushFeed(`${findTech(update.techId)?.name ?? 'A technology'} has been researched.`, 'neutral');
          }
          break;
        }
        case 'era-changed': {
          // Every crown's art changes with its era, not just the player's —
          // see `eraOf`. The feed message, like the rest of the HUD, stays
          // about your own realm.
          eras.set(update.playerId, update.era);
          if (update.playerId === PLAYER_ID) {
            s.pushFeed(`Your realm enters the ${ERA_DISPLAY_NAME[update.era]} era.`, 'neutral');
          }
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
          // A feed line when the fighting starts, not every blow of it.
          if (!fighting.has(update.countyId) && (update.attacker === PLAYER_ID || update.defender === PLAYER_ID)) {
            s.pushFeed(`Battle joined in ${countyMap.info(update.countyId)?.name ?? 'the field'}.`, 'war');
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
            s.pushFeed(`${s.kingdomName(update.from)} sues for peace.`, 'peace');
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

    // A batch carries a 'tick' update only when it came from an End Turn
    // (advance), never from an order's own immediate feedback — so this is
    // exactly the signal that the turn just resolved.
    const ranTicks = updates.some((update) => update.type === 'tick');

    // A siege or a battle that stopped simply stops being reported, so
    // anything a *resolved turn* didn't mention is over. Only a batch that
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

    if (ranTicks) store().setResolving(false);
  });

  const armyPositions = new Map<number, { x: number; y: number }>();
  const settlerPositions = new Map<number, { x: number; y: number }>();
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

    const visible = new Set(sources);
    let frontier = [...sources];
    for (let hop = 0; hop < VISION_RADIUS; hop++) {
      const next: number[] = [];
      for (const id of frontier) {
        for (const neighbour of countyMap.connections(id)) {
          if (visible.has(neighbour)) continue;
          visible.add(neighbour);
          next.push(neighbour);
        }
      }
      frontier = next;
    }
    return visible;
  }

  // Every county ever brought into view, and whoever `countyState` said held
  // it the *last* time it actually was — not read live. This is what lets
  // the fog and the minimap show "what you remember" for ground you've
  // explored but don't currently have eyes on, rather than either the live
  // truth (which you have no way of actually knowing) or nothing at all.
  const everSeenCounties = new Set<number>();
  const rememberedOwners = new Map<number, number>();

  function refreshFog(): void {
    // Debug mode already lifted the fog and showed every label outright —
    // see the debug-mode watcher below. Nothing here to recompute.
    if (store().debugMode) return;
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

  /**
   * Advances the world by one turn. Orders the player queued up beforehand
   * were already applied instantly (that hasn't changed); this is what makes
   * them — and everything the AI decided on its own — actually play out.
   */
  function endTurn(): void {
    if (!started || store().resolving || store().gameOver) return;
    store().setResolving(true);
    client.advance(TICKS_PER_TURN);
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
  function ownArmiesAtPointer(event: PointerEvent, county: number | undefined): number[] {
    const s = store();
    const mine = Object.values(s.armies).filter((army) => army.ownerId === PLAYER_ID);
    if (mine.length === 0) return [];

    const world = worldAtPointer(event);
    const under = markers.armiesAt(world.x, world.y, new Set(mine.map((army) => army.id)));
    if (under.length > 0) return under;

    return mine
      .filter((army) => army.countyId === county && army.marchingTo === undefined)
      .map((army) => army.id);
  }

  /** Same idea as `ownArmiesAtPointer`, for the player's own settlers. */
  function ownSettlersAtPointer(event: PointerEvent, county: number | undefined): number[] {
    const s = store();
    const mine = Object.values(s.settlers).filter((settler) => settler.ownerId === PLAYER_ID);
    if (mine.length === 0) return [];

    const world = worldAtPointer(event);
    const under = markers.settlersAt(world.x, world.y, new Set(mine.map((settler) => settler.id)));
    if (under.length > 0) return under;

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
    const under = ownArmiesAtPointer(event, county);
    if (under.length > 0) {
      const current = store().selectedArmy;
      const at = current === null ? -1 : under.indexOf(current);
      setSelectedArmy(under[(at + 1) % under.length]);
      store().selectCounty(county);
      drawOutline(selectOutline, county, 0xffe08a, 0.4);
      return;
    }

    // No army under the cursor — a settler is worth picking up the same way.
    const underSettlers = ownSettlersAtPointer(event, county);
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

    const rng = new PseudoRandom(homeCounty * 31 + setup.rivalCount);
    const taken = new Set([homeCounty]);
    const rivals: RivalSetup[] = [];

    // Seat rivals far apart, so nobody starts breathing down another's neck.
    // An island is a fine seat now that straits connect it to the world.
    const candidates = countyMap.counties.filter((c) => countyMap.connections(c.id).length > 0);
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

  let debugMode = store().debugMode;
  syncDebugMode(debugMode);
  const debugWatch = useRealmStore.subscribe((state) => {
    if (state.debugMode === debugMode) return;
    debugMode = state.debugMode;
    syncDebugMode(debugMode);
  });

  return {
    activate() {
      store().bindOrders(sendOrder);
      store().bindEndTurn(endTurn);
      store().bindPanToCounty(panToCounty);
    },
    destroy() {
      pixi.app.canvas.removeEventListener('pointerdown', onDown);
      pixi.app.canvas.removeEventListener('pointermove', onMove);
      pixi.app.canvas.removeEventListener('contextmenu', onContextMenu);
      unsubscribe();
      selectionWatch();
      debugWatch();
      client.destroy();
      pixi.viewport.off('moved', updateMinimapViewport);
      destroyPixiApp(pixi);
      minimap.canvas.remove();
      // Never leave the panels pointed at a worker that no longer exists.
      if (useRealmStore.getState().order === sendOrder) useRealmStore.getState().bindOrders(() => {});
      if (useRealmStore.getState().endTurn === endTurn) useRealmStore.getState().bindEndTurn(() => {});
      if (useRealmStore.getState().panToCounty === panToCounty) useRealmStore.getState().bindPanToCounty(() => {});
    },
  };
}
