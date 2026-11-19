import { Application, Graphics, Sprite } from 'pixi.js';
import { Viewport } from 'pixi-viewport';
import type { CompiledMap, MapManifest } from './MapLoader';
import { buildTerrainTexture } from './TerrainTextureBuilder';

export interface PixiAppHandle {
  app: Application;
  viewport: Viewport;
  manifest: MapManifest;
}

/**
 * The paper around the map, as a share of its longer side. The map is drawn
 * like a chart on a sheet with margins: the camera may pan out into them, so
 * a county on the very edge of the map — under the HUD at the bottom or the
 * panels at the side — can always be brought into clear view.
 */
const PAPER_MARGIN = 0.15;

/** The paper itself: the HUD's warm black, so the margin reads as the sheet and not as more sea. */
const PAPER_COLOR = 0x1f1c19;
/** The ruled line framing the map on the sheet, in the crown's gold. */
const FRAME_COLOR = 0xd2a62f;

/**
 * Bootstraps the Pixi renderer for an already-loaded compiled map and wires
 * up the camera (pan/zoom/drag, clamped to the sheet the map is drawn on). The minimap
 * lives outside this — see `MinimapLayer`, which needs territory and fog
 * data this module has no access to.
 */
export async function createPixiApp(container: HTMLElement, map: CompiledMap): Promise<PixiAppHandle> {
  const app = new Application();
  await app.init({
    resizeTo: container,
    // Round the sheet: the UI's own deepest ground, so the map reads as a
    // chart laid on a desk.
    background: '#14120f',
    antialias: false,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
  });
  container.appendChild(app.canvas);

  // Without this the browser scrolls/zooms the whole page when the player
  // wheels or drags over the map, which yanks the UI around mid-game.
  app.canvas.style.touchAction = 'none';
  const blockPageScroll = (event: Event) => event.preventDefault();
  app.canvas.addEventListener('wheel', blockPageScroll, { passive: false });
  app.canvas.addEventListener('contextmenu', blockPageScroll);

  const worldWidth = map.manifest.width;
  const worldHeight = map.manifest.height;

  const viewport = new Viewport({
    screenWidth: container.clientWidth,
    screenHeight: container.clientHeight,
    worldWidth,
    worldHeight,
    events: app.renderer.events,
  });
  app.stage.addChild(viewport);

  const margin = Math.round(Math.max(worldWidth, worldHeight) * PAPER_MARGIN);
  const paper = new Graphics()
    .rect(-margin, -margin, worldWidth + margin * 2, worldHeight + margin * 2)
    .fill(PAPER_COLOR)
    .rect(-1.5, -1.5, worldWidth + 3, worldHeight + 3)
    .stroke({ color: FRAME_COLOR, width: 0.8, alpha: 0.7 });
  viewport.addChild(paper);

  const terrainTexture = buildTerrainTexture(map.terrain, worldWidth, worldHeight, map.countyIds);
  viewport.addChild(new Sprite(terrainTexture));

  // The whole sheet fits the screen at the furthest zoom; the opening view
  // fits the map itself, its margins just showing round it.
  const sheetScale = computeFitScale(container, worldWidth + margin * 2, worldHeight + margin * 2);
  const fitScale = computeFitScale(container, worldWidth, worldHeight);
  viewport
    .drag()
    .pinch()
    .wheel()
    .decelerate()
    .clampZoom({ minScale: sheetScale, maxScale: 24 })
    .clamp({ left: -margin, right: worldWidth + margin, top: -margin, bottom: worldHeight + margin, underflow: 'center' });

  viewport.setZoom(Math.max(sheetScale, fitScale * 0.9), true);
  viewport.moveCenter(worldWidth / 2, worldHeight / 2);

  return { app, viewport, manifest: map.manifest };
}

export function destroyPixiApp({ app }: PixiAppHandle): void {
  app.destroy(true, { children: true, texture: true });
}

function computeFitScale(container: HTMLElement, worldWidth: number, worldHeight: number): number {
  const scaleX = container.clientWidth / worldWidth;
  const scaleY = container.clientHeight / worldHeight;
  return Math.min(scaleX, scaleY) * 0.95;
}
