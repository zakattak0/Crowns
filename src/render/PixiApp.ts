import { Application, Sprite } from 'pixi.js';
import { Viewport } from 'pixi-viewport';
import type { CompiledMap, MapManifest } from './MapLoader';
import { buildTerrainTexture } from './TerrainTextureBuilder';

export interface PixiAppHandle {
  app: Application;
  viewport: Viewport;
  manifest: MapManifest;
}

const MINIMAP_TARGET_WIDTH = 170;

/**
 * Bootstraps the Pixi renderer for an already-loaded compiled map and wires
 * up the camera (pan/zoom/drag, clamped to the map bounds) plus a minimap
 * built from the map's downsampled mip level.
 */
export async function createPixiApp(container: HTMLElement, map: CompiledMap): Promise<PixiAppHandle> {
  const app = new Application();
  await app.init({
    resizeTo: container,
    background: '#070d15',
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

  const terrainTexture = buildTerrainTexture(map.terrain, worldWidth, worldHeight);
  viewport.addChild(new Sprite(terrainTexture));

  const fitScale = computeFitScale(container, worldWidth, worldHeight);
  viewport
    .drag()
    .pinch()
    .wheel()
    .decelerate()
    .clampZoom({ minScale: fitScale * 0.9, maxScale: 24 })
    .clamp({ direction: 'all' });

  viewport.setZoom(fitScale, true);
  viewport.moveCenter(worldWidth / 2, worldHeight / 2);

  const minimap = buildMinimap(map);
  minimap.position.set(14, container.clientHeight - minimap.height - 14);
  app.stage.addChild(minimap);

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

function buildMinimap({ mip, manifest }: CompiledMap): Sprite {
  const { width, height } = manifest.mip;
  const sprite = new Sprite(buildTerrainTexture(mip, width, height));
  sprite.scale.set(MINIMAP_TARGET_WIDTH / width);
  sprite.alpha = 0.92;
  sprite.eventMode = 'none';
  return sprite;
}
