import { Texture } from 'pixi.js';

/**
 * Every piece is drawn on a 16-wide grid: the bottom 16 rows are the icon
 * box, the 4 above are bleed for smoke, banners and dust that should be
 * allowed to drift past the top edge without the structure leaving it.
 */
export const GRID_WIDTH = 16;
export const BOX_HEIGHT = 16;
export const BLEED_ROWS = 4;
export const GRID_HEIGHT = BOX_HEIGHT + BLEED_ROWS;

export const BOX_HEIGHT_FRACTION = BOX_HEIGHT / GRID_HEIGHT;
export const BOX_CENTRE_ANCHOR = (BLEED_ROWS + BOX_HEIGHT / 2) / GRID_HEIGHT;

/** Device pixels per grid cell — small and integral keeps the art crisp. */
const CELL = 4;

export const RealmSprite = {
  Village: 'village',
  Town: 'town',
  City: 'city',
  Castle: 'castle',
  ArmySmall: 'army-small',
  ArmyMedium: 'army-medium',
  ArmyLarge: 'army-large',
  Battle: 'battle',
} as const;
export type RealmSprite = (typeof RealmSprite)[keyof typeof RealmSprite];

export interface SpriteAnimation {
  frames: Texture[];
  /** Pixi AnimatedSprite speed: frames advanced per render tick. */
  speed: number;
}

interface PixelContext {
  rect(x: number, y: number, w: number, h: number, color: string, alpha?: number): void;
  dot(x: number, y: number, color: string, alpha?: number): void;
}

type Painter = (px: PixelContext, frame: number) => void;

const cache = new Map<RealmSprite, SpriteAnimation>();

export function realmSprite(kind: RealmSprite): SpriteAnimation {
  const cached = cache.get(kind);
  if (cached) return cached;

  const spec = SPECS[kind];
  const frames: Texture[] = [];
  for (let frame = 0; frame < spec.frameCount; frame++) frames.push(renderFrame(spec.paint, frame));

  const animation: SpriteAnimation = { frames, speed: spec.speed };
  cache.set(kind, animation);
  return animation;
}

/** Picks the banner size that matches how many men are marching. */
export function armySpriteFor(men: number): RealmSprite {
  if (men >= 900) return RealmSprite.ArmyLarge;
  if (men >= 300) return RealmSprite.ArmyMedium;
  return RealmSprite.ArmySmall;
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

/** Row index inside the icon box, counted from its top. */
const row = (n: number) => BLEED_ROWS + n;

/** Chimney smoke drifting up out of the box — the shared "this place is lived in" tell. */
function smoke(px: PixelContext, x: number, base: number, frame: number, phase = 0): void {
  for (let puff = 0; puff < 3; puff++) {
    const age = (frame + phase + puff * 3) % 9;
    const y = base - 1 - age;
    if (y < -1) continue;
    const size = 1 + Math.floor(age / 5);
    px.rect(x - size / 2 + (age > 4 ? 1 : 0), y, size, size, '#d9dee6', Math.max(0, 0.5 - age * 0.05));
  }
}

/** A thatched hut. The building block every settlement tier is made of. */
function hut(px: PixelContext, x: number, y: number, w: number, h: number): void {
  px.rect(x, y + 1, w, h - 1, '#8c6a45');
  px.rect(x, y, w, 1, '#5f4630');
  px.rect(x - 1, y, w + 2, 1, '#6b4f36');
  px.rect(x + Math.floor(w / 2), y + h - 2, 1, 2, '#3a2a1c');
}

/** A stone tower with battlements — the shared language of castles and cities. */
function tower(px: PixelContext, x: number, y: number, w: number, h: number, stone = '#8f929a'): void {
  px.rect(x, y, w, h, stone);
  px.rect(x, y, w, 1, '#a8abb4');
  for (let i = 0; i < w; i += 2) px.dot(x + i, y - 1, stone);
}

/** Village: a few huts around a track, hearth smoke, a fenced field. */
const paintVillage: Painter = (px, frame) => {
  px.rect(1, row(12), 14, 3, '#5f7a3f');
  px.rect(1, row(13), 14, 1, '#6d8a49');

  hut(px, 3, row(7), 4, 4);
  hut(px, 9, row(9), 4, 3);
  px.rect(2, row(11), 12, 1, '#8a7a5c');

  // A ploughed strip, striped so it reads as farmland rather than lawn.
  for (let i = 0; i < 5; i++) px.rect(2 + i * 2, row(14), 1, 2, '#7a5f3a');
  smoke(px, 5, row(7), frame);
};

/** Town: more and taller buildings, a chapel spire, two hearths. */
const paintTown: Painter = (px, frame) => {
  px.rect(0, row(13), 16, 3, '#5f7a3f');

  hut(px, 1, row(8), 4, 5);
  hut(px, 11, row(8), 4, 5);
  px.rect(6, row(5), 4, 8, '#9c9186');
  px.rect(6, row(5), 4, 1, '#b3a89b');
  px.rect(7, row(2), 2, 3, '#8a7f74'); // spire
  px.dot(7, row(1), frame % 8 < 4 ? '#ffe08a' : '#c9a94f'); // weather-vane glint

  for (let i = 0; i < 3; i++) px.rect(2 + i * 5, row(11), 2, 2, frame % 6 < 3 ? '#ffd98a' : '#8a7444');
  px.rect(0, row(12), 16, 1, '#8a7a5c');
  smoke(px, 2.5, row(8), frame);
  smoke(px, 12.5, row(8), frame, 4);
};

/** City: a walled skyline with a cathedral, lit windows and banners. */
const paintCity: Painter = (px, frame) => {
  px.rect(0, row(14), 16, 2, '#6b6459');

  px.rect(0, row(11), 16, 3, '#7d7a74');
  for (let i = 0; i < 8; i++) px.dot(i * 2, row(10), '#8d8a84'); // battlements

  tower(px, 1, row(6), 3, 5);
  tower(px, 12, row(5), 3, 6);
  px.rect(5, row(3), 6, 8, '#a49a8d');
  px.rect(5, row(3), 6, 1, '#b8ada0');
  px.rect(7, row(0), 2, 3, '#9b9184'); // cathedral spire

  // Windows come alight in a slow, shifting pattern.
  for (let wy = row(5); wy < row(11); wy += 2) {
    for (let wx = 6; wx < 10; wx += 2) {
      const lit = ((wx * 7 + wy * 13 + Math.floor(frame / 2) * 11) % 7) > 2;
      px.dot(wx, wy, lit ? '#ffd76b' : '#4a4238');
    }
  }
  px.dot(2, row(5), frame % 10 < 5 ? '#c0453a' : '#a83a30'); // banner
  smoke(px, 13.5, row(5), frame, 2);
};

/** Castle: curtain wall, keep, gatehouse, and a banner that stirs. */
const paintCastle: Painter = (px, frame) => {
  px.rect(0, row(13), 16, 3, '#6b6459');

  px.rect(1, row(8), 14, 5, '#8f929a');
  px.rect(1, row(8), 14, 1, '#a8abb4');
  for (let i = 0; i < 7; i++) px.dot(1 + i * 2, row(7), '#8f929a');

  tower(px, 1, row(5), 3, 8);
  tower(px, 12, row(5), 3, 8);
  px.rect(6, row(3), 4, 10, '#9aa0a8'); // keep
  px.rect(6, row(3), 4, 1, '#b1b7bf');

  px.rect(7, row(10), 2, 3, '#3d342a'); // gate
  px.rect(6, row(9), 4, 1, '#5a5148');

  // Banner on the keep, snapping in the wind.
  const flutter = frame % 8 < 4 ? 0 : 1;
  px.rect(8, row(0), 1, 3, '#7c7268');
  px.rect(9, row(0), 2 + flutter, 2, '#c0453a');
};

/** Shared body for a marching column; `size` scales the banner and the men. */
function paintArmy(px: PixelContext, frame: number, size: 'small' | 'medium' | 'large'): void {
  const men = size === 'small' ? 2 : size === 'medium' ? 4 : 6;
  const bob = frame % 4 < 2 ? 0 : 1;

  // Dust kicked up by the column, drifting behind it.
  for (let i = 0; i < 3; i++) {
    const age = (frame + i * 3) % 9;
    px.rect(1 + i, row(14) - Math.floor(age / 4), 2, 1, '#c8b998', Math.max(0, 0.4 - age * 0.04));
  }

  // The banner is what tells you the size at a glance.
  const poleX = 3;
  px.rect(poleX, row(2), 1, 9, '#7c7268');
  const bannerWidth = size === 'small' ? 2 : size === 'medium' ? 3 : 4;
  px.rect(poleX + 1, row(2) + (frame % 8 < 4 ? 0 : 1), bannerWidth, 3, '#c0453a');
  if (size === 'large') px.rect(poleX + 1, row(1), 1, 1, '#e8c04a'); // a crown's own host

  // Spearmen, in ranks.
  for (let i = 0; i < men; i++) {
    const x = 5 + (i % 3) * 3;
    const y = row(8) + Math.floor(i / 3) * 3 + ((i + frame) % 2 === 0 ? 0 : bob);
    px.rect(x, y + 1, 2, 3, '#4a5a72'); // body
    px.dot(x, y, '#d8c9a8'); // head
    px.rect(x + 2, y - 1, 1, 5, '#8a7a5c'); // spear
  }
}

/**
 * A battle: two ranks meeting, with the clash between them. Deliberately
 * busier and shakier than a marching column — a county with this standing in
 * it should read as "something is happening here" from across the map.
 */
const paintBattle: Painter = (px, frame) => {
  const shake = frame % 2 === 0 ? 0 : 1;

  // Churned ground and the dust the fighting throws up.
  px.rect(0, row(14), 16, 2, '#6b5f45');
  for (let i = 0; i < 4; i++) {
    const age = (frame + i * 2) % 8;
    px.rect(1 + i * 4, row(13) - Math.floor(age / 3), 3, 2, '#cfc0a0', Math.max(0, 0.36 - age * 0.035));
  }

  // Left rank, pressing right.
  for (let i = 0; i < 2; i++) {
    const x = 1 + i * 3;
    const y = row(9) + (i % 2 === (frame % 2) ? 0 : 1);
    px.rect(x, y + 1, 2, 4, '#4a5a72');
    px.dot(x, y, '#d8c9a8');
    px.rect(x + 2, y - 1, 3, 1, '#a89878'); // levelled spear
  }
  px.rect(0, row(4), 1, 5, '#7c7268');
  px.rect(1, row(4) + shake, 2, 3, '#4a72b8');

  // Right rank, pressing left.
  for (let i = 0; i < 2; i++) {
    const x = 13 - i * 3;
    const y = row(9) + (i % 2 === (frame % 2) ? 1 : 0);
    px.rect(x, y + 1, 2, 4, '#6b4a4a');
    px.dot(x + 1, y, '#d8c9a8');
    px.rect(x - 3, y - 1, 3, 1, '#a89878');
  }
  px.rect(15, row(4), 1, 5, '#7c7268');
  px.rect(13, row(4) + (1 - shake), 2, 3, '#c0453a');

  // The clash itself: a struck-sparks flash that never sits still.
  const flash = frame % 3;
  const cx = 7 + (frame % 2);
  const cy = row(9) + (frame % 3 === 0 ? 0 : 1);
  px.rect(cx, cy, 2, 2, flash === 0 ? '#fff4d0' : flash === 1 ? '#ffd76b' : '#ffb347');
  px.dot(cx - 1, cy - 1, '#ffe9a8', 0.9);
  px.dot(cx + 2, cy + 2, '#ffcf6b', 0.8);

  // Sparks thrown clear of the melee, into the bleed rows.
  for (let i = 0; i < 3; i++) {
    const age = (frame + i * 3) % 9;
    if (age > 5) continue;
    px.dot(6 + i * 2 + (age % 2), row(7) - age, '#ffe08a', Math.max(0, 0.8 - age * 0.14));
  }
};

const paintArmySmall: Painter = (px, frame) => paintArmy(px, frame, 'small');
const paintArmyMedium: Painter = (px, frame) => paintArmy(px, frame, 'medium');
const paintArmyLarge: Painter = (px, frame) => paintArmy(px, frame, 'large');

interface SpriteSpec {
  frameCount: number;
  speed: number;
  paint: Painter;
}

const SPECS: Record<RealmSprite, SpriteSpec> = {
  village: { frameCount: 9, speed: 0.08, paint: paintVillage },
  town: { frameCount: 9, speed: 0.08, paint: paintTown },
  city: { frameCount: 9, speed: 0.07, paint: paintCity },
  castle: { frameCount: 8, speed: 0.06, paint: paintCastle },
  'army-small': { frameCount: 9, speed: 0.14, paint: paintArmySmall },
  'army-medium': { frameCount: 9, speed: 0.14, paint: paintArmyMedium },
  'army-large': { frameCount: 9, speed: 0.14, paint: paintArmyLarge },
  // Faster than anything else on the map, because a fight should look frantic.
  battle: { frameCount: 6, speed: 0.32, paint: paintBattle },
};
