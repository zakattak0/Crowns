import { Texture } from 'pixi.js';
import type { BuildingType } from '../../sim/economy/BuildingType';

/**
 * Every building is drawn on a 16-wide grid. The bottom 16 rows are the
 * "icon box" -- the area that maps onto the building's footprint -- and the
 * 4 rows above it are bleed space, so effects like chimney smoke can drift a
 * little past the box without the structure itself ever leaving it.
 */
export const GRID_WIDTH = 16;
export const BOX_HEIGHT = 16;
export const BLEED_ROWS = 4;
export const GRID_HEIGHT = BOX_HEIGHT + BLEED_ROWS;

/** Fraction of the sprite's height taken up by the box, and where its centre sits. */
export const BOX_HEIGHT_FRACTION = BOX_HEIGHT / GRID_HEIGHT;
export const BOX_CENTRE_ANCHOR = (BLEED_ROWS + BOX_HEIGHT / 2) / GRID_HEIGHT;

/** Device pixels per grid cell. Small and integral keeps the art crisp rather than blurry. */
const CELL = 4;

export interface BuildingAnimation {
  frames: Texture[];
  /** Pixi AnimatedSprite speed: frames advanced per render tick. */
  speed: number;
}

type Painter = (px: PixelContext, frame: number) => void;

/** Grid-space drawing helpers. All coordinates are cells, not pixels. */
interface PixelContext {
  /** Fills a rectangle of cells. */
  rect(x: number, y: number, w: number, h: number, color: string, alpha?: number): void;
  /** Fills one cell. */
  dot(x: number, y: number, color: string, alpha?: number): void;
}

const cache = new Map<BuildingType, BuildingAnimation>();

export function buildingAnimation(type: BuildingType): BuildingAnimation {
  const cached = cache.get(type);
  if (cached) return cached;

  const spec = SPECS[type];
  const frames: Texture[] = [];
  for (let frame = 0; frame < spec.frameCount; frame++) {
    frames.push(renderFrame(spec.paint, frame));
  }
  const animation: BuildingAnimation = { frames, speed: spec.speed };
  cache.set(type, animation);
  return animation;
}

function renderFrame(paint: Painter, frame: number): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = GRID_WIDTH * CELL;
  canvas.height = GRID_HEIGHT * CELL;
  const ctx = canvas.getContext('2d')!;

  const px: PixelContext = {
    rect(x, y, w, h, color, alpha = 1) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x) * CELL, Math.round(y) * CELL, Math.round(w) * CELL, Math.round(h) * CELL);
      ctx.globalAlpha = 1;
    },
    dot(x, y, color, alpha = 1) {
      px.rect(x, y, 1, 1, color, alpha);
    },
  };

  paint(px, frame);
  return Texture.from(canvas);
}

/** Dark backing inside the box, so pixel art stays legible over bright nation colours. */
function backing(px: PixelContext): void {
  px.rect(0, BLEED_ROWS, GRID_WIDTH, BOX_HEIGHT, '#0a1420', 0.62);
  px.rect(0, BLEED_ROWS, GRID_WIDTH, 1, '#ffffff', 0.1);
}

/** Row index inside the box, counted from its top. */
const row = (n: number) => BLEED_ROWS + n;

interface SpriteSpec {
  frameCount: number;
  speed: number;
  paint: Painter;
}

/**
 * A wheat field with a barn: the crop tips sway a cell left and right, and
 * the barn door lamp glows. Everything stays inside the box -- a farm has
 * nothing to emit.
 */
const paintFarm: Painter = (px, frame) => {
  backing(px);

  // ploughed soil
  px.rect(1, row(11), 14, 4, '#5d4128');
  px.rect(1, row(11), 14, 1, '#6f4f31');

  // barn
  px.rect(2, row(4), 6, 7, '#a33b2c');
  px.rect(2, row(4), 6, 1, '#7d2b20');
  px.rect(1, row(3), 8, 1, '#6f2a20');
  px.rect(4, row(7), 2, 4, '#3a2118');
  px.dot(6, row(8), frame % 4 < 2 ? '#ffd166' : '#c99a3c'); // lamp by the door
  px.rect(3, row(5), 2, 2, '#e8d9c0', 0.85); // hayloft window

  // crop rows, tips swaying with the wind
  const sway = [0, 1, 0, -1][frame % 4];
  for (let i = 0; i < 6; i++) {
    const x = 9 + (i % 3) * 2;
    const base = row(11) - (i < 3 ? 4 : 1);
    px.rect(x, base, 1, 4, '#7fa03f');
    px.dot(x + (i % 2 === 0 ? sway : -sway), base - 1, '#e0b84e');
  }
};

/**
 * A works with two chimneys. Puffs rise, spread, and fade as they climb into
 * the bleed rows above the box -- the one effect deliberately allowed to
 * overlap its bounds.
 */
const paintFactory: Painter = (px, frame) => {
  backing(px);

  // main hall with a sawtooth roof
  px.rect(1, row(7), 14, 8, '#6d7480');
  px.rect(1, row(7), 14, 1, '#858d99');
  for (let i = 0; i < 4; i++) {
    px.rect(2 + i * 3, row(6), 2, 1, '#545b66');
  }

  // lit windows along the front
  for (let i = 0; i < 4; i++) {
    const lit = (frame + i) % 5 !== 0;
    px.rect(2 + i * 3, row(10), 2, 2, lit ? '#ffcf5c' : '#3f4653');
  }
  px.rect(1, row(14), 14, 1, '#4a515c');

  // chimneys
  px.rect(3, row(2), 2, 5, '#8a4b3c');
  px.rect(10, row(3), 2, 4, '#8a4b3c');
  px.rect(3, row(2), 2, 1, '#a05a48');
  px.rect(10, row(3), 2, 1, '#a05a48');

  // smoke: each puff climbs on its own phase so the plume never looks looped
  const puffs = [
    { x: 3.5, base: row(2), phase: 0 },
    { x: 10.5, base: row(3), phase: 3 },
  ];
  for (const puff of puffs) {
    for (let p = 0; p < 3; p++) {
      const age = (frame + puff.phase + p * 3) % 9;
      const y = puff.base - 1 - age;
      if (y < -1) continue;
      const size = 1 + Math.floor(age / 4);
      const alpha = Math.max(0, 0.55 - age * 0.055);
      const drift = age > 4 ? 1 : 0;
      px.rect(puff.x - size / 2 + drift, y, size, size, '#dfe5ec', alpha);
    }
  }
};

/** A skyline of three towers whose windows flicker on and off through the night. */
const paintCity: Painter = (px, frame) => {
  backing(px);

  const towers = [
    { x: 1, top: row(5), w: 4 },
    { x: 6, top: row(2), w: 4 },
    { x: 11, top: row(6), w: 4 },
  ];

  for (let t = 0; t < towers.length; t++) {
    const { x, top, w } = towers[t];
    const height = row(15) - top;
    px.rect(x, top, w, height, t === 1 ? '#7d8aa0' : '#6b7688');
    px.rect(x, top, w, 1, '#98a4b8');

    // windows, lit by a cheap deterministic hash so the pattern shifts but never strobes
    for (let wy = top + 2; wy < row(14); wy += 3) {
      for (let wx = x + 1; wx < x + w - 1; wx += 2) {
        const lit = ((wx * 7 + wy * 13 + t * 5 + Math.floor(frame / 2) * 11) % 7) > 2;
        px.rect(wx, wy, 1, 1, lit ? '#ffd66b' : '#39435a');
      }
    }
  }

  // aircraft warning light on the tallest tower
  px.rect(7, row(1), 2, 1, '#5a6478');
  px.dot(7, row(0), frame % 8 < 3 ? '#ff5a4a' : '#7a3630');
  px.rect(0, row(15), GRID_WIDTH, 1, '#4b5262');
};

/** A quay with a moored boat that rocks on shifting water. */
const paintPort: Painter = (px, frame) => {
  backing(px);

  // harbour water, with a shimmer that slides across it
  px.rect(0, row(9), GRID_WIDTH, 7, '#2a6fa8');
  for (let i = 0; i < 5; i++) {
    const x = (i * 4 + frame) % GRID_WIDTH;
    px.rect(x, row(11) + (i % 3), 2, 1, '#4b95cf', 0.85);
  }

  // stone quay and warehouse
  px.rect(0, row(6), 7, 3, '#8a7355');
  px.rect(0, row(6), 7, 1, '#a08a68');
  px.rect(1, row(2), 5, 4, '#7d5f43');
  px.rect(1, row(2), 5, 1, '#96755a');
  px.rect(2, row(4), 1, 2, '#2e2419');

  // crane arm over the water
  px.rect(6, row(1), 1, 5, '#c8ccd2');
  px.rect(6, row(1), 5, 1, '#c8ccd2');
  px.rect(10, row(2), 1, 1 + (frame % 4 < 2 ? 1 : 0), '#8f959e');

  // boat, bobbing one cell with the swell
  const bob = frame % 6 < 3 ? 0 : 1;
  px.rect(9, row(11) + bob, 6, 2, '#b8452f');
  px.rect(9, row(11) + bob, 6, 1, '#d8624a');
  px.rect(11, row(8) + bob, 1, 3, '#e6e9ee');
  px.rect(12, row(8) + bob, 3, 2, '#f2f4f7');
};

/** A missile bunker: hatch lights pulse, and a warning beacon sweeps. */
const paintSilo: Painter = (px, frame) => {
  backing(px);

  // bunker apron
  px.rect(0, row(12), GRID_WIDTH, 3, '#4c545f');
  px.rect(0, row(12), GRID_WIDTH, 1, '#5e6772');

  // silo tube
  px.rect(5, row(3), 6, 9, '#6a7481');
  px.rect(5, row(3), 6, 1, '#828c99');
  px.rect(5, row(3), 1, 9, '#7c8794');

  // nose cone poking out of the open hatch
  px.rect(7, row(1), 2, 2, '#dde2e8');
  px.rect(7, row(3), 2, 2, '#cc3b30');

  // hatch doors, cracked open
  const open = frame % 8 < 4 ? 1 : 0;
  px.rect(3 - open, row(11), 2, 2, '#39414b');
  px.rect(11 + open, row(11), 2, 2, '#39414b');

  // warning beacons on the apron
  const beacon = frame % 6 < 3;
  px.dot(1, row(11), beacon ? '#ff4a3d' : '#6b2a25');
  px.dot(14, row(11), beacon ? '#6b2a25' : '#ff4a3d');

  // hazard stripes
  for (let i = 0; i < 8; i++) {
    px.dot(i * 2 + (frame % 2), row(14), i % 2 === 0 ? '#e8c447' : '#3a3f47');
  }
};

const SPECS: Record<BuildingType, SpriteSpec> = {
  farm: { frameCount: 4, speed: 0.06, paint: paintFarm },
  factory: { frameCount: 9, speed: 0.12, paint: paintFactory },
  city: { frameCount: 8, speed: 0.05, paint: paintCity },
  port: { frameCount: 8, speed: 0.09, paint: paintPort },
  silo: { frameCount: 8, speed: 0.08, paint: paintSilo },
};
