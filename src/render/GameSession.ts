import { Graphics } from 'pixi.js';
import { findSpawnTile, pickSpreadSpawnTiles } from '../sim/findSpawnTile';
import type { GameUpdate } from '../sim/events/GameUpdate';
import { PseudoRandom } from '../sim/PseudoRandom';
import { isLand, TileMap } from '../sim/TileMap';
import { registerPlayerCommands } from '../ui/state/commandBridge';
import { useGameStore, type GameSetup } from '../ui/state/gameStore';
import type { AIPlayerSetup } from '../worker/WorkerClient';
import { WorkerClient } from '../worker/WorkerClient';
import { GameLoop } from './GameLoop';
import { buildingCost } from '../sim/economy/BuildingType';
import { Economy } from '../sim/economy/Economy';
import { NEUTRAL } from '../sim/Game';
import { AttackOverlayLayer } from './layers/AttackOverlayLayer';
import { BuildingLayer } from './layers/BuildingLayer';
import { FleetLayer } from './layers/FleetLayer';
import { MissileLayer } from './layers/MissileLayer';
import { NationLabelLayer, type TerritoryShape } from './layers/NationLabelLayer';
import { OwnershipLayer } from './layers/OwnershipLayer';
import { PlacementPreviewLayer } from './layers/PlacementPreviewLayer';
import { RailLayer } from './layers/RailLayer';
import { loadCompiledMap } from './MapLoader';
import { createPixiApp, destroyPixiApp, type PixiAppHandle } from './PixiApp';

export const HUMAN_PLAYER_ID = 1;
const HUMAN_PLAYER_COLOR = 0xffd23f;
const TICKS_PER_SECOND = 12;
const NUKE_EFFECT_LIFETIME_MS = 1400;

/** Readable, well-separated hues for AI nations; cycled if there are more nations than colors. */
const AI_COLORS = [
  0xef5350, 0xab47bc, 0x26c6da, 0x66bb6a, 0xff7043, 0x5c6bc0, 0xec407a, 0x8d6e63, 0x29b6f6, 0x9ccc65,
  0xffa726, 0x7e57c2, 0x26a69a, 0xd4e157, 0xf06292, 0x78909c, 0x42a5f5, 0xffca28, 0xbdbdbd, 0x4db6ac,
];

/**
 * Muted hues, so minor powers read as background texture next to the great
 * powers — but spread widely enough around the wheel that a screen full of
 * them stays tellable apart. With the slider at its maximum a short palette
 * put the same colour on several neighbours.
 */
const CITY_STATE_COLORS = [
  0x9aa5b1, 0xb0a58e, 0x8fa6a0, 0xa8929e, 0x93a08c, 0xa3a0b5, 0xb09a8a, 0x8a9bb0,
  0xa7b094, 0xb3919b, 0x93b0aa, 0xada3b8, 0xb8ac95, 0x8fa8b8, 0xb59d9d, 0x9db58f,
  0xa89bb5, 0xb5b08f, 0x8fb59f, 0xb59fb3,
];

/** Used when a map's own country list runs out, so no nation is ever "Nation 7". */
const FALLBACK_NATION_NAMES = [
  'Aragon', 'Bavaria', 'Bohemia', 'Burgundy', 'Castile', 'Champa', 'Dacia', 'Epirus',
  'Galicia', 'Gujarat', 'Kartli', 'Khiva', 'Lombardy', 'Mysore', 'Navarre', 'Oyo',
  'Pergamon', 'Rhodesia', 'Savoy', 'Silesia', 'Sind', 'Swabia', 'Thrace', 'Tyrol',
  'Valois', 'Wessex', 'Yamato', 'Zeeland',
];

/**
 * Historical free cities and trading republics — short enough to label on the
 * map, and enough of them to fill the city-state slider at its maximum.
 */
const CITY_STATE_NAMES = [
  'Ragusa', 'Lübeck', 'Genoa', 'Novgorod', 'Danzig', 'Bruges', 'Riga', 'Bremen',
  'Venice', 'Florence', 'Siena', 'Pisa', 'Ulm', 'Basel', 'Geneva', 'Kraków',
  'Tallinn', 'Visby', 'Antwerp', 'Hamburg', 'Malacca', 'Hormuz', 'Kilwa', 'Aden',
  'Samarkand', 'Bukhara', 'Palmyra', 'Carthage', 'Rostock', 'Stralsund', 'Wismar',
  'Cologne', 'Dortmund', 'Deventer', 'Kampen', 'Gotland', 'Reval', 'Ceuta',
  'Melaka', 'Muscat', 'Sofala', 'Zanzibar',
];

export interface GameSessionHandle {
  destroy(): void;
}

type DiplomacyUpdate = Extract<GameUpdate, { type: 'diplomacy-changed' }>;
type NationsById = Record<number, { name: string }>;

/** Turns a relation change into a line of news. */
function describeDiplomacy(update: DiplomacyUpdate, nations: NationsById): string {
  const a = nations[update.a]?.name ?? 'A nation';
  const b = nations[update.b]?.name ?? 'a rival';

  switch (update.event) {
    case 'declared':
      return `${a} has declared war on ${b}.`;
    case 'agreed':
      return `${a} and ${b} have signed a peace treaty.`;
    case 'formed':
      return `${a} and ${b} are now allied.`;
    case 'broken':
      return `${a} has broken its alliance with ${b}.`;
    default:
      return update.relation === 'alliance'
        ? `The alliance between ${a} and ${b} has run its course.`
        : `The treaty between ${a} and ${b} has lapsed.`;
  }
}

function diplomacyTone(relation: DiplomacyUpdate['relation']): 'war' | 'peace' | 'alliance' | 'neutral' {
  if (relation === 'war') return 'war';
  if (relation === 'truce') return 'peace';
  if (relation === 'alliance') return 'alliance';
  return 'neutral';
}

/**
 * A detonation, in four parts: a white flash, a fireball filling the
 * guaranteed blast radius, a shockwave racing out to the edge of the fallout
 * band, and a scorch that lingers. The two rings are drawn distinctly on
 * purpose -- the inner one is what you could count on when you fired, the
 * outer one is what you gambled on.
 */
function showNukeEffect(
  pixiHandle: PixiAppHandle,
  tileX: number,
  tileY: number,
  blastRadius: number,
  falloutRadius: number,
): void {
  const scorch = new Graphics();
  const fallout = new Graphics();
  const shock = new Graphics();
  const flash = new Graphics();
  for (const layer of [scorch, fallout, shock, flash]) {
    layer.position.set(tileX, tileY);
    pixiHandle.viewport.addChild(layer);
  }

  let elapsed = 0;
  const animate = (ticker: { deltaMS: number }) => {
    elapsed += ticker.deltaMS;
    const t = Math.min(1, elapsed / NUKE_EFFECT_LIFETIME_MS);

    // Fireball: bright and fast, and it fills the radius that is guaranteed.
    const fireT = Math.min(1, t * 3);
    flash
      .clear()
      .circle(0, 0, blastRadius * (0.35 + fireT * 0.85))
      .fill({ color: 0xfff2c4, alpha: (1 - fireT) * 0.95 });

    // Shockwave: outruns the fireball and dies at the fallout edge.
    shock
      .clear()
      .circle(0, 0, blastRadius + (falloutRadius - blastRadius) * t * 1.15)
      .stroke({ width: blastRadius * 0.22 * (1 - t), color: 0xffd27a, alpha: (1 - t) * 0.85 });

    // A dashed-looking ring marking how far the gamble reached.
    fallout
      .clear()
      .circle(0, 0, falloutRadius)
      .stroke({ width: blastRadius * 0.07, color: 0xff8a5c, alpha: (1 - t) * 0.5 });

    // Scorch: fills in behind the blast, then fades.
    scorch
      .clear()
      .circle(0, 0, blastRadius * 1.05)
      .fill({ color: 0x2b1c14, alpha: Math.min(0.55, t * 1.6) * (1 - t) });

    if (t >= 1) {
      pixiHandle.app.ticker.remove(animate);
      flash.destroy();
      shock.destroy();
      fallout.destroy();
      scorch.destroy();
    }
  };
  pixiHandle.app.ticker.add(animate);
}

/**
 * Wires the render layers, the worker (sim + AI + tick loop), and player
 * input together. The session starts in spawn-picking mode: the map is
 * rendered and pannable, but no simulation exists until the player clicks
 * their capital -- which is also what makes "where am I?" unambiguous.
 */
export async function startGameSession(container: HTMLElement, setup: GameSetup): Promise<GameSessionHandle> {
  const compiledMap = await loadCompiledMap(setup.mapId);
  const pixiHandle = await createPixiApp(container, compiledMap);
  const tileMap = new TileMap(compiledMap.manifest.width, compiledMap.manifest.height, compiledMap.terrain);

  const ownershipLayer = new OwnershipLayer(tileMap.width, tileMap.height);
  pixiHandle.viewport.addChild(ownershipLayer.sprite);
  // Rail sits under the buildings it connects.
  const railLayer = new RailLayer();
  pixiHandle.viewport.addChild(railLayer.container);
  // Names are painted onto the map, so everything else draws over them.
  const nationLabels = new NationLabelLayer();
  pixiHandle.viewport.addChild(nationLabels.container);
  const buildingLayer = new BuildingLayer();
  pixiHandle.viewport.addChild(buildingLayer.container);
  const fleetLayer = new FleetLayer();
  pixiHandle.viewport.addChild(fleetLayer.container);
  // Running shape of each nation's land -- centre, spread and lean -- updated
  // as tiles change hands. Every term is a sum of integers, so it stays exact
  // under the constant add/subtract of a moving border, and costs O(1) per
  // tile rather than rescanning the map to lay out a name.
  const territory = new Map<number, TerritoryShape>();
  const territoryOf = (playerId: number) => {
    let entry = territory.get(playerId);
    if (!entry) {
      entry = { count: 0, sumX: 0, sumY: 0, sumXX: 0, sumYY: 0, sumXY: 0 };
      territory.set(playerId, entry);
    }
    return entry;
  };
  // Warheads fly over everything on the ground.
  const missileLayer = new MissileLayer();
  pixiHandle.viewport.addChild(missileLayer.container);
  const attackOverlay = new AttackOverlayLayer();
  pixiHandle.viewport.addChild(attackOverlay.container);
  const placementPreview = new PlacementPreviewLayer();
  pixiHandle.viewport.addChild(placementPreview.container);

  // A main-thread mirror of the simulation's economy and ownership grid, fed
  // by the same events the renderer already receives. The placement preview
  // validates against the real Economy.canPlace, so what the ghost promises
  // and what the worker accepts can't drift apart.
  const previewEconomy = new Economy();
  const ownership = new Int16Array(tileMap.width * tileMap.height).fill(NEUTRAL);

  // Ghost cursor showing where your capital would land while choosing a spawn.
  const spawnGhost = new Graphics().circle(0, 0, 3).fill({ color: HUMAN_PLAYER_COLOR, alpha: 0.75 });
  spawnGhost.visible = false;
  pixiHandle.viewport.addChild(spawnGhost);

  const playerColors = new Map<number, number>([[HUMAN_PLAYER_ID, HUMAN_PLAYER_COLOR]]);
  const workerClient = new WorkerClient();
  let gameLoop: GameLoop | undefined;
  let started = false;

  pixiHandle.app.ticker.add((ticker) => {
    const scale = pixiHandle.viewport.scale.x;
    buildingLayer.updateForZoom(scale);
    buildingLayer.tick(ticker.deltaMS);
    fleetLayer.updateForZoom(scale);
    fleetLayer.tick(ticker.deltaMS);
    for (const [playerId, shape] of territory) nationLabels.place(playerId, shape);
    nationLabels.update(scale, ticker.deltaMS);
    ownershipLayer.render(ticker.deltaMS);
    attackOverlay.tick(scale, ticker.deltaMS);
    missileLayer.tick(scale, ticker.deltaMS);
  });

  const unsubscribeUpdates = workerClient.onUpdates((updates: GameUpdate[]) => {
    const store = useGameStore.getState();

    for (const update of updates) {
      switch (update.type) {
        case 'tile-owner-changed': {
          const previous = ownership[update.tile];
          const { x: tx, y: ty } = tileMap.coordsOf(update.tile);
          if (previous !== NEUTRAL) {
            const lost = territoryOf(previous);
            lost.count--;
            lost.sumX -= tx;
            lost.sumY -= ty;
            lost.sumXX -= tx * tx;
            lost.sumYY -= ty * ty;
            lost.sumXY -= tx * ty;
          }
          if (update.owner !== NEUTRAL) {
            const gained = territoryOf(update.owner);
            gained.count++;
            gained.sumX += tx;
            gained.sumY += ty;
            gained.sumXX += tx * tx;
            gained.sumYY += ty * ty;
            gained.sumXY += tx * ty;
          }
          ownership[update.tile] = update.owner;
          const color = playerColors.get(update.owner);
          if (color === undefined) ownershipLayer.clear(update.tile);
          else ownershipLayer.setOwner(update.tile, update.owner, color);
          break;
        }
        case 'player-stats': {
          const stats = {
            troops: update.troops,
            workers: update.workers,
            population: update.population,
            maxPopulation: update.maxPopulation,
            committedForce: update.committedForce,
            tileCount: update.tileCount,
            gold: update.gold,
            food: update.food,
            supplies: update.supplies,
            foodBalance: update.foodBalance,
            supplyBalance: update.supplyBalance,
            foodShortage: update.foodShortage,
            supplyShortage: update.supplyShortage,
            buildingCounts: update.buildingCounts,
            railLinks: update.railLinks,
            targetTroopRatio: update.targetTroopRatio,
            attackRatio: update.attackRatio,
          };
          store.updateNationStats(update.playerId, stats);
          if (update.playerId === HUMAN_PLAYER_ID) {
            store.setPlayerStats(stats);
            // Mass placement ends the moment the next one is unaffordable,
            // rather than leaving the tool in hand to be refused on every click.
            const holding = store.actionMode;
            if (holding !== null && holding !== 'nuke') {
              const next = buildingCost(holding, stats.buildingCounts[holding]);
              if (stats.gold < next) {
                store.setActionMode(null);
                placementPreview.hide();
              }
            }
          }
          break;
        }
        case 'building-placed': {
          const { x, y } = tileMap.coordsOf(update.tile);
          const color = playerColors.get(update.owner) ?? 0xffffff;
          buildingLayer.addBuilding(x, y, update.tile, update.buildingType as never, color, update.name);
          previewEconomy.place(tileMap, update.tile, update.buildingType as never, update.owner, update.name);
          // Owning a new city opens the rename prompt, so naming is part of founding it.
          if (update.buildingType === 'city' && update.owner === HUMAN_PLAYER_ID) {
            store.promptCityName(update.tile, update.name ?? '');
          }
          break;
        }
        case 'building-destroyed': {
          buildingLayer.removeBuilding(update.tile);
          previewEconomy.removeCovering(tileMap, update.tile);
          break;
        }
        case 'city-renamed': {
          buildingLayer.renameBuilding(update.tile, update.name);
          break;
        }
        case 'fleet-launched': {
          const { x, y } = tileMap.coordsOf(update.originTile);
          fleetLayer.launch(update.fleetId, x, y, playerColors.get(update.playerId) ?? 0xffffff);
          break;
        }
        case 'fleet-moved': {
          fleetLayer.move(update.fleetId, update.x, update.y);
          break;
        }
        case 'fleet-landed': {
          fleetLayer.land(update.fleetId);
          if (update.playerId === HUMAN_PLAYER_ID) store.showNotice('Your troops have landed.');
          break;
        }
        case 'trade-ship-launched': {
          const { x, y } = tileMap.coordsOf(update.originPort);
          fleetLayer.launchTrader(update.shipId, x, y, playerColors.get(update.ownerId) ?? 0xffffff);
          break;
        }
        case 'trade-ship-moved': {
          fleetLayer.moveTrader(update.shipId, update.x, update.y);
          break;
        }
        case 'trade-ship-arrived': {
          fleetLayer.arriveTrader(update.shipId);
          break;
        }
        case 'rail-linked': {
          railLayer.add(
            update.linkId,
            update.tiles.map((tile) => tileMap.coordsOf(tile)),
            playerColors.get(update.ownerId) ?? 0xffffff,
          );
          break;
        }
        case 'rail-removed': {
          railLayer.remove(update.linkId);
          break;
        }
        case 'attack-progress': {
          attackOverlay.update(
            update.attackId,
            playerColors.get(update.playerId) ?? 0xffffff,
            update.x,
            update.y,
            update.force,
            update.initialForce,
          );
          break;
        }
        case 'attack-ended': {
          attackOverlay.remove(update.attackId);
          break;
        }
        case 'diplomacy-changed': {
          const involvesPlayer = update.a === HUMAN_PLAYER_ID || update.b === HUMAN_PLAYER_ID;
          if (involvesPlayer) {
            const other = update.a === HUMAN_PLAYER_ID ? update.b : update.a;
            store.setRelation(other, update.relation, update.expiresAtTick);
          }
          store.pushFeed(describeDiplomacy(update, store.nations), diplomacyTone(update.relation));
          break;
        }
        case 'trade-pact-changed': {
          if (update.a === HUMAN_PLAYER_ID || update.b === HUMAN_PLAYER_ID) {
            store.setTradePact(update.a === HUMAN_PLAYER_ID ? update.b : update.a, update.active);
          }
          const first = store.nations[update.a]?.name ?? 'A nation';
          const second = store.nations[update.b]?.name ?? 'a rival';
          store.pushFeed(
            update.active
              ? `${first} and ${second} have opened trade.`
              : `Trade between ${first} and ${second} has ended.`,
            update.active ? 'peace' : 'neutral',
          );
          break;
        }
        case 'proposal-rejected': {
          if (update.from === HUMAN_PLAYER_ID) {
            const who = store.nations[update.to]?.name ?? 'They';
            store.showNotice(`${who}: ${update.reason}`);
          }
          break;
        }
        case 'nation-eliminated': {
          const name = store.nations[update.playerId]?.name ?? 'A nation';
          store.pushFeed(
            update.playerId === HUMAN_PLAYER_ID ? `${name} has been wiped off the map.` : `${name} is no more.`,
            'loss',
          );
          nationLabels.hide(update.playerId);
          break;
        }
        case 'nuke-launched': {
          const from = tileMap.coordsOf(update.originTile);
          const to = tileMap.coordsOf(update.targetTile);
          missileLayer.launch(update.missileId, from, to, playerColors.get(update.playerId) ?? 0xffffff);
          if (update.playerId === HUMAN_PLAYER_ID) store.showNotice('Missile away.');
          break;
        }
        case 'nuke-moved': {
          missileLayer.move(update.missileId, update.x, update.y, update.progress);
          break;
        }
        case 'nuke-detonated': {
          const { x, y } = tileMap.coordsOf(update.tile);
          missileLayer.detonate(update.missileId);
          showNukeEffect(pixiHandle, x, y, update.blastRadius, update.falloutRadius);
          break;
        }
        case 'action-rejected': {
          if (update.playerId === HUMAN_PLAYER_ID) store.showNotice(update.message);
          break;
        }
        case 'tick': {
          store.setCurrentTick(update.tick);
          break;
        }
        case 'game-over': {
          store.setGameOver({ winnerId: update.winnerId, reason: update.reason });
          break;
        }
      }
    }
  });

  const unsubscribeSpeed = useGameStore.subscribe((state) => {
    if (!gameLoop) return;
    gameLoop.isPaused = state.isPaused;
    gameLoop.speedMultiplier = state.speedMultiplier;
  });

  async function startMatch(humanSpawnTile: number): Promise<void> {
    started = true;
    spawnGhost.visible = false;

    const rng = new PseudoRandom(humanSpawnTile * 31 + setup.aiCount);
    const aiSpawnTiles = pickSpreadSpawnTiles(tileMap, setup.aiCount, [humanSpawnTile], () => rng.next());
    const names = [...compiledMap.manifest.countryNames];
    const fallbackNames = [...FALLBACK_NATION_NAMES];

    const aiPlayers: AIPlayerSetup[] = aiSpawnTiles.map((spawnTile, i) => {
      const id = i + 2;
      const color = AI_COLORS[i % AI_COLORS.length];
      // Small maps carry only a handful of country names; fall back to real
      // places rather than "Nation 6".
      const name =
        names.length > 0
          ? names.splice(rng.nextInt(0, names.length), 1)[0]
          : (fallbackNames.splice(rng.nextInt(0, fallbackNames.length), 1)[0] ?? `Nation ${id}`);
      playerColors.set(id, color);
      return { id, name, color, spawnTile, seed: id * 7919 + humanSpawnTile };
    });

    // City states fill the gaps between the great powers: small, lightly
    // garrisoned, and worth annexing early rather than serious rivals.
    const cityStateTiles = pickSpreadSpawnTiles(
      tileMap,
      setup.cityStateCount,
      [humanSpawnTile, ...aiSpawnTiles],
      () => rng.next(),
    );
    const cityStateNames = [...CITY_STATE_NAMES];
    const cityStates: AIPlayerSetup[] = cityStateTiles.map((spawnTile, i) => {
      const id = aiPlayers.length + i + 2;
      const color = CITY_STATE_COLORS[i % CITY_STATE_COLORS.length];
      const name = cityStateNames.splice(rng.nextInt(0, cityStateNames.length), 1)[0] ?? `Free City ${id}`;
      playerColors.set(id, color);
      return { id, name, color, spawnTile, seed: id * 6151 + humanSpawnTile, cityState: true };
    });

    const allAi = [...aiPlayers, ...cityStates];

    useGameStore.getState().initNations([
      { id: HUMAN_PLAYER_ID, name: 'Your Empire', color: HUMAN_PLAYER_COLOR, isHuman: true },
      ...allAi.map((p) => ({ id: p.id, name: p.name, color: p.color, isHuman: false, isMinor: p.cityState === true })),
    ]);

    ownershipLayer.setOwner(humanSpawnTile, HUMAN_PLAYER_ID, HUMAN_PLAYER_COLOR, false);
    const humanCoords = tileMap.coordsOf(humanSpawnTile);
    nationLabels.addNation(HUMAN_PLAYER_ID, 'Your Empire', HUMAN_PLAYER_COLOR, true);
    for (const ai of allAi) {
      ownershipLayer.setOwner(ai.spawnTile, ai.id, ai.color, false);
      nationLabels.addNation(ai.id, ai.name, ai.color, false);
    }
    ownershipLayer.flush();

    await workerClient.init(
      setup.mapId,
      [{ id: HUMAN_PLAYER_ID, name: 'Your Empire', color: HUMAN_PLAYER_COLOR, spawnTile: humanSpawnTile }],
      allAi,
      setup.difficulty,
    );

    pixiHandle.viewport.animate({ position: { x: humanCoords.x, y: humanCoords.y }, scale: 2.2, time: 600 });

    registerPlayerCommands({
      setRatios: (ratios) => workerClient.setRatios(HUMAN_PLAYER_ID, ratios),
      renameCity: (tile, name) => workerClient.renameCity(HUMAN_PLAYER_ID, tile, name),
      navalInvasion: (tile) => workerClient.navalInvasion(HUMAN_PLAYER_ID, tile),
      diplomacy: (targetId, action) => workerClient.diplomacy(HUMAN_PLAYER_ID, targetId, action),
    });

    gameLoop = new GameLoop({ ticksPerSecond: TICKS_PER_SECOND, onAdvance: (ticks) => workerClient.advance(ticks) });
    gameLoop.isPaused = useGameStore.getState().isPaused;
    gameLoop.speedMultiplier = useGameStore.getState().speedMultiplier;
    gameLoop.start();

    useGameStore.getState().beginPlaying();
  }

  function tileAtPointer(event: PointerEvent): { tile: number; x: number; y: number } | undefined {
    const rect = pixiHandle.app.canvas.getBoundingClientRect();
    const world = pixiHandle.viewport.toWorld(event.clientX - rect.left, event.clientY - rect.top);
    const x = Math.floor(world.x);
    const y = Math.floor(world.y);
    if (!tileMap.isInBounds(x, y)) return undefined;
    return { tile: tileMap.index(x, y), x, y };
  }

  const onPointerMove = (event: PointerEvent) => {
    if (!started) {
      const hit = tileAtPointer(event);
      const valid = hit !== undefined && isLand(tileMap.terrain[hit.tile]);
      spawnGhost.visible = valid;
      if (valid) spawnGhost.position.set(hit.x + 0.5, hit.y + 0.5);
      return;
    }

    const { actionMode } = useGameStore.getState();
    if (actionMode === null || actionMode === 'nuke') {
      placementPreview.hide();
      return;
    }

    const hit = tileAtPointer(event);
    if (!hit) {
      placementPreview.hide();
      return;
    }
    const refusal = previewEconomy.canPlace(
      tileMap,
      hit.tile,
      actionMode,
      HUMAN_PLAYER_ID,
      (tile) => ownership[tile],
    );
    placementPreview.show(hit.x, hit.y, actionMode, refusal === undefined);
  };

  const onPointerDown = (event: PointerEvent) => {
    const hit = tileAtPointer(event);
    if (!hit) return;

    if (!started) {
      if (event.button !== 0) return;
      if (!isLand(tileMap.terrain[hit.tile])) {
        useGameStore.getState().showNotice('Pick a spot on land to found your empire.');
        return;
      }
      void startMatch(findSpawnTile(tileMap, hit.x, hit.y));
      return;
    }

    const { actionMode, setActionMode } = useGameStore.getState();

    if (event.button === 2) {
      // With something selected, right-click puts the tool down. Otherwise it
      // opens the menu: invasions and diplomacy both want this button, so
      // neither gets it outright.
      if (actionMode !== null) {
        setActionMode(null);
        placementPreview.hide();
        return;
      }
      const owner = ownership[hit.tile];
      useGameStore.getState().openContextMenu({
        screenX: event.clientX,
        screenY: event.clientY,
        tile: hit.tile,
        targetId: owner === NEUTRAL ? null : owner,
      });
      return;
    }

    // Any left-click dismisses an open menu rather than acting behind it.
    if (useGameStore.getState().contextMenu) {
      useGameStore.getState().closeContextMenu();
      return;
    }
    if (event.button !== 0) return;

    if (actionMode === 'nuke') {
      workerClient.nuke(HUMAN_PLAYER_ID, hit.tile);
      setActionMode(null);
      return;
    }
    if (actionMode) {
      // Stays selected so a belt of farms is one drag of clicks, not one
      // click and a trip back to the menu. Escape or right-click puts it down.
      workerClient.build(HUMAN_PLAYER_ID, hit.tile, actionMode);
      return;
    }
    workerClient.expand(HUMAN_PLAYER_ID, hit.tile);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    const store = useGameStore.getState();

    // Escape puts down whatever is in hand first; with hands empty it opens
    // the menu, so one key never does two things at once.
    if (store.actionMode !== null) {
      store.setActionMode(null);
      placementPreview.hide();
      return;
    }
    store.setMenuOpen(!store.menuOpen);
  };

  pixiHandle.app.canvas.addEventListener('pointerdown', onPointerDown);
  pixiHandle.app.canvas.addEventListener('pointermove', onPointerMove);
  window.addEventListener('keydown', onKeyDown);

  // Putting the tool down from the menu should clear the ghost too.
  const unsubscribeActionMode = useGameStore.subscribe((state) => {
    if (state.actionMode === null || state.actionMode === 'nuke') placementPreview.hide();
  });

  return {
    destroy(): void {
      registerPlayerCommands(null);
      pixiHandle.app.canvas.removeEventListener('pointerdown', onPointerDown);
      pixiHandle.app.canvas.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('keydown', onKeyDown);
      unsubscribeActionMode();
      gameLoop?.stop();
      unsubscribeUpdates();
      unsubscribeSpeed();
      workerClient.destroy();
      destroyPixiApp(pixiHandle);
    },
  };
}
