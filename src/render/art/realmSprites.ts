import { Texture } from 'pixi.js';
import { SettlementTier } from '../../sim/realm/Realm';

/**
 * The looks a settlement or castle is painted in. Not a game rule: just
 * which palette, chosen by how big the settlement is (see `artStyleForTier`).
 */
export const ArtStyle = {
  Ancient: 'ancient',
  Medieval: 'medieval',
  Renaissance: 'renaissance',
} as const;
export type ArtStyle = (typeof ArtStyle)[keyof typeof ArtStyle];

/**
 * A settlement's look follows its size: a village is mud brick and thatch,
 * a town the familiar timber and stone, a city brick and slate. Land with
 * no settlement (a castle on open ground) takes the town look.
 */
export function artStyleForTier(tier: SettlementTier | undefined): ArtStyle {
  if (tier === SettlementTier.Village) return ArtStyle.Ancient;
  if (tier === SettlementTier.City) return ArtStyle.Renaissance;
  return ArtStyle.Medieval;
}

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
  // The same columns with a horseman riding at their head — a host with
  // Cavalry in it, told apart from plain foot at a glance.
  ArmySmallMounted: 'army-small-mounted',
  ArmyMediumMounted: 'army-medium-mounted',
  ArmyLargeMounted: 'army-large-mounted',
  Battle: 'battle',
  Settler: 'settler',
  Worker: 'worker',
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

/**
 * The handful of colors that actually say "which look is this" — structure
 * and banner, not the fixed details (doors, dust, spear shafts) every look
 * shares. A new look is a new row in `STYLE_PALETTE`, never a new branch in
 * a painter.
 */
export interface Palette {
  style: ArtStyle;
  /** Hut/wood body, and its darker edge. */
  wall: string;
  wallTrim: string;
  /** Tower, keep, and city-wall stone, and its lighter highlight. */
  stone: string;
  stoneTrim: string;
  /** A castle's own stone — grey in every look, so walls read as walls, never as one more sandy building. */
  castleStone: string;
  castleStoneTrim: string;
  /** A crown's banner cloth, lit and in shadow. */
  banner: string;
  bannerDark: string;
  /** One small sparkle — a weathervane glint, a spire's crest. */
  accent: string;
  /** What a crown's people wear — soldiers' tunics, a worker's smock. Their crown's own colour, when it's known. */
  cloth: string;
}

export const STYLE_PALETTE: Record<ArtStyle, Palette> = {
  ancient: {
    style: ArtStyle.Ancient,
    wall: '#b5895a',
    wallTrim: '#8c6540',
    stone: '#c7a978',
    stoneTrim: '#ddc294',
    castleStone: '#8a8781',
    castleStoneTrim: '#a8a59e',
    banner: '#c79a2e',
    bannerDark: '#a67f22',
    accent: '#e3c88a',
    cloth: '#4a5a72',
  },

  // The original look — every other palette is measured against this one.
  medieval: {
    style: ArtStyle.Medieval,
    wall: '#8c6a45',
    wallTrim: '#5f4630',
    stone: '#8f929a',
    stoneTrim: '#a8abb4',
    castleStone: '#82858c',
    castleStoneTrim: '#a2a5ad',
    banner: '#c0453a',
    bannerDark: '#a83a30',
    accent: '#e8c04a',
    cloth: '#4a5a72',
  },
  renaissance: {
    style: ArtStyle.Renaissance,
    wall: '#9c4a3a',
    wallTrim: '#6e3327',
    stone: '#5a5f68',
    stoneTrim: '#80868f',
    castleStone: '#5a5f68',
    castleStoneTrim: '#80868f',
    banner: '#2e4a7a',
    bannerDark: '#24395e',
    accent: '#c9c9c9',
    cloth: '#4a5a72',
  },
};

type Painter = (px: PixelContext, frame: number, palette: Palette) => void;

const cache = new Map<string, SpriteAnimation>();

/** A colour as a CSS hex string, scaled toward black by `shade` (1 = unchanged). */
function cssColor(color: number, shade = 1): string {
  const r = Math.round(((color >> 16) & 0xff) * shade);
  const g = Math.round(((color >> 8) & 0xff) * shade);
  const b = Math.round((color & 0xff) * shade);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/**
 * The sprite for a kind of thing, in a look's palette — and, given the
 * crown's own colour, flying that crown's banners and dressed in its cloth,
 * so whose host or wagon it is reads at a glance.
 */
export function realmSprite(kind: RealmSprite, style: ArtStyle = ArtStyle.Medieval, ownerColor?: number): SpriteAnimation {
  const key = `${kind}:${style}:${ownerColor ?? 'none'}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const spec = SPECS[kind];
  const base = STYLE_PALETTE[style];
  const palette: Palette =
    ownerColor === undefined
      ? base
      : { ...base, banner: cssColor(ownerColor), bannerDark: cssColor(ownerColor, 0.78), cloth: cssColor(ownerColor, 0.72) };
  const frames: Texture[] = [];
  for (let frame = 0; frame < spec.frameCount; frame++) frames.push(renderFrame(spec.paint, frame, palette));

  const animation: SpriteAnimation = { frames, speed: spec.speed };
  cache.set(key, animation);
  return animation;
}

/** Picks the banner size that matches how many men are marching. */
/** The army sprite for a host's size, mounted when any of its men are Cavalry. */
export function armySpriteFor(men: number, mounted = false): RealmSprite {
  if (men >= 900) return mounted ? RealmSprite.ArmyLargeMounted : RealmSprite.ArmyLarge;
  if (men >= 300) return mounted ? RealmSprite.ArmyMediumMounted : RealmSprite.ArmyMedium;
  return mounted ? RealmSprite.ArmySmallMounted : RealmSprite.ArmySmall;
}

function renderFrame(paint: Painter, frame: number, palette: Palette): Texture {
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

  paint(px, frame, palette);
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
function hut(px: PixelContext, x: number, y: number, w: number, h: number, palette: Palette): void {
  px.rect(x, y + 1, w, h - 1, palette.wall);
  px.rect(x, y, w, 1, palette.wallTrim);
  px.rect(x - 1, y, w + 2, 1, palette.wallTrim);
  px.rect(x + Math.floor(w / 2), y + h - 2, 1, 2, '#2a2016');
}

/** A stone tower with battlements — the shared language of castles and cities. */
function tower(px: PixelContext, x: number, y: number, w: number, h: number, palette: Palette): void {
  px.rect(x, y, w, h, palette.stone);
  px.rect(x, y, w, 1, palette.stoneTrim);
  for (let i = 0; i < w; i += 2) px.dot(x + i, y - 1, palette.stone);
}

/** Village: a few huts around a track, hearth smoke, a fenced field. */
const paintVillage: Painter = (px, frame, palette) => {
  px.rect(1, row(12), 14, 3, '#5f7a3f');
  px.rect(1, row(13), 14, 1, '#6d8a49');

  hut(px, 3, row(7), 4, 4, palette);
  hut(px, 9, row(9), 4, 3, palette);
  px.rect(2, row(11), 12, 1, '#8a7a5c');

  // A ploughed strip, striped so it reads as farmland rather than lawn.
  for (let i = 0; i < 5; i++) px.rect(2 + i * 2, row(14), 1, 2, '#7a5f3a');
  smoke(px, 5, row(7), frame);
};

/** Town: more and taller buildings, a chapel spire, two hearths. */
const paintTown: Painter = (px, frame, palette) => {
  px.rect(0, row(13), 16, 3, '#5f7a3f');

  hut(px, 1, row(8), 4, 5, palette);
  hut(px, 11, row(8), 4, 5, palette);
  px.rect(6, row(5), 4, 8, palette.stone);
  px.rect(6, row(5), 4, 1, palette.stoneTrim);
  px.rect(7, row(2), 2, 3, palette.stone); // spire
  px.dot(7, row(1), frame % 8 < 4 ? palette.accent : palette.stoneTrim); // weather-vane glint

  for (let i = 0; i < 3; i++) px.rect(2 + i * 5, row(11), 2, 2, frame % 6 < 3 ? '#ffd98a' : '#8a7444');
  px.rect(0, row(12), 16, 1, '#8a7a5c');
  smoke(px, 2.5, row(8), frame);
  smoke(px, 12.5, row(8), frame, 4);
};

/** City: a walled skyline with a cathedral, lit windows and banners. */
const paintCity: Painter = (px, frame, palette) => {
  px.rect(0, row(14), 16, 2, palette.stone);

  px.rect(0, row(11), 16, 3, palette.stone);
  for (let i = 0; i < 8; i++) px.dot(i * 2, row(10), palette.stoneTrim); // battlements

  tower(px, 1, row(6), 3, 5, palette);
  tower(px, 12, row(5), 3, 6, palette);
  px.rect(5, row(3), 6, 8, palette.stone);
  px.rect(5, row(3), 6, 1, palette.stoneTrim);
  px.rect(7, row(0), 2, 3, palette.stone); // cathedral spire
  px.dot(8, row(-1), frame % 10 < 5 ? palette.accent : palette.stoneTrim); // spire crest

  // Windows come alight in a slow, shifting pattern.
  for (let wy = row(5); wy < row(11); wy += 2) {
    for (let wx = 6; wx < 10; wx += 2) {
      const lit = ((wx * 7 + wy * 13 + Math.floor(frame / 2) * 11) % 7) > 2;
      px.dot(wx, wy, lit ? '#ffd76b' : '#4a4238');
    }
  }
  px.dot(2, row(5), frame % 10 < 5 ? palette.banner : palette.bannerDark); // banner
  smoke(px, 13.5, row(5), frame, 2);
};

/** Castle: curtain wall, keep, gatehouse, and a banner that stirs — in grey castle stone whatever the look. */
const paintCastle: Painter = (px, frame, look) => {
  const palette = { ...look, stone: look.castleStone, stoneTrim: look.castleStoneTrim };
  px.rect(0, row(13), 16, 3, palette.stone);

  px.rect(1, row(8), 14, 5, palette.stone);
  px.rect(1, row(8), 14, 1, palette.stoneTrim);
  for (let i = 0; i < 7; i++) px.dot(1 + i * 2, row(7), palette.stone);

  tower(px, 1, row(5), 3, 8, palette);
  tower(px, 12, row(5), 3, 8, palette);
  px.rect(6, row(3), 4, 10, palette.stone); // keep
  px.rect(6, row(3), 4, 1, palette.stoneTrim);

  px.rect(7, row(10), 2, 3, '#3d342a'); // gate
  px.rect(6, row(9), 4, 1, '#5a5148');

  // Renaissance alone answers a wall with a wall of its own — a cannon run
  // out through the gatehouse, the one piece of this that isn't just a color.
  if (palette.style === ArtStyle.Renaissance) {
    px.rect(9, row(11), 3, 1, palette.stone);
    px.dot(12, row(11), '#2a2c30');
  }

  // Banner on the keep, snapping in the wind.
  const flutter = frame % 8 < 4 ? 0 : 1;
  px.rect(8, row(0), 1, 3, '#7c7268');
  px.rect(9, row(0), 2 + flutter, 2, palette.banner);
};

/** Shared body for a marching column; `size` scales the banner and the men. */
function paintArmy(
  px: PixelContext,
  frame: number,
  size: 'small' | 'medium' | 'large',
  palette: Palette,
  mounted = false,
): void {
  // A mounted host gives the front of the column to its horseman, and keeps
  // its foot in a single file behind — the banner still tells the size.
  const men = mounted ? (size === 'large' ? 2 : 1) : size === 'small' ? 2 : size === 'medium' ? 4 : 6;
  const perRank = mounted ? 1 : 3;
  const bob = frame % 4 < 2 ? 0 : 1;

  // Dust kicked up by the column, drifting behind it.
  for (let i = 0; i < 3; i++) {
    const age = (frame + i * 3) % 9;
    px.rect(1 + i, row(14) - Math.floor(age / 4), 2, 1, '#c8b998', Math.max(0, 0.4 - age * 0.04));
  }

  // The banner is what tells you the size — and the look — at a glance.
  const poleX = 3;
  px.rect(poleX, row(2), 1, 9, '#7c7268');
  const bannerWidth = size === 'small' ? 2 : size === 'medium' ? 3 : 4;
  px.rect(poleX + 1, row(2) + (frame % 8 < 4 ? 0 : 1), bannerWidth, 3, palette.banner);
  if (size === 'large') px.rect(poleX + 1, row(1), 1, 1, palette.accent); // a crown's own host

  // Spearmen, in ranks.
  for (let i = 0; i < men; i++) {
    const x = 5 + (i % perRank) * 3;
    const y = row(8) + Math.floor(i / perRank) * 3 + ((i + frame) % 2 === 0 ? 0 : bob);
    px.rect(x, y + 1, 2, 3, palette.cloth); // body
    px.dot(x, y, '#d8c9a8'); // head
    px.rect(x + 2, y - 1, 1, 5, '#8a7a5c'); // spear
  }

  if (mounted) paintHorseman(px, frame, palette);
}

const HORSE = '#7a5232';
const HORSE_DARK = '#4e3420';

/**
 * A rider at a gallop, lance upright and pennant flying in the crown's
 * colour — what marks a host as carrying Cavalry. Faces the same way the
 * column marches, at its head.
 */
function paintHorseman(px: PixelContext, frame: number, palette: Palette): void {
  const stride = frame % 4 < 2;
  const lift = stride ? 0 : -1; // the whole horse rises and falls with the gallop

  // Horse: tail, body, neck, head, ear, mane.
  px.rect(8, row(10) + lift, 1, 2, HORSE_DARK);
  px.rect(9, row(10) + lift, 5, 2, HORSE);
  px.rect(13, row(8) + lift, 2, 2, HORSE);
  px.rect(14, row(7) + lift, 2, 1, HORSE);
  px.dot(15, row(8) + lift, HORSE_DARK); // muzzle
  px.dot(14, row(6) + lift, HORSE_DARK);
  px.dot(13, row(7) + lift, HORSE_DARK);
  // Legs — gathered, then stretched out at full stride.
  for (const x of stride ? [9, 10, 12, 13] : [8, 10, 12, 14]) px.rect(x, row(12) + lift, 1, 2, HORSE_DARK);

  // Rider: helmet, face, body.
  px.dot(11, row(6) + lift, '#a8abb4');
  px.dot(11, row(7) + lift, '#d8c9a8');
  px.rect(11, row(8) + lift, 2, 2, palette.cloth);

  // Lance held upright behind the rider, the crown's pennant at its tip.
  px.rect(10, row(3) + lift, 1, 7, '#8a7a5c');
  px.rect(11, row(3) + lift + (frame % 8 < 4 ? 0 : 1), 2, 1, palette.banner);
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

/** A settler: a covered wagon of colonists, with someone walking ahead of it. */
const paintSettler: Painter = (px, frame, palette) => {
  for (let i = 0; i < 3; i++) {
    const age = (frame + i * 2) % 8;
    px.rect(1 + i, row(14) - Math.floor(age / 4), 2, 1, '#c8b998', Math.max(0, 0.4 - age * 0.05));
  }

  // Wheels, alternating their shade each frame to read as turning.
  const spin = frame % 2 === 0;
  px.rect(4, row(13), 2, 2, spin ? '#4a3a28' : '#5a4632');
  px.rect(10, row(13), 2, 2, spin ? '#5a4632' : '#4a3a28');

  // Cart bed and its canvas cover — the covered-wagon silhouette.
  px.rect(3, row(11), 10, 2, '#6b5138');
  px.rect(4, row(7), 8, 5, '#d9cdb0');
  px.rect(4, row(7), 8, 1, '#efe6d0');
  px.rect(3, row(8), 1, 3, '#d9cdb0');
  px.rect(12, row(8), 1, 3, '#d9cdb0');

  // A colonist walking alongside, leading the way.
  const bob = frame % 4 < 2 ? 0 : 1;
  px.rect(13, row(9) + bob, 2, 3, palette.cloth);
  px.dot(13, row(8) + bob, '#d8c9a8');
  // A pennant on the wagon's tilt, in its crown's colour.
  px.rect(7, row(5), 1, 2, '#7c7268');
  px.rect(8, row(5), 2, 1, palette.banner);
};

/** A worker: a labourer swinging a pick, with a spoil-heap growing beside them. */
const paintWorker: Painter = (px, frame, palette) => {
  px.rect(2, row(13), 12, 2, '#6b5f45');

  // A little heap of turned earth — the work already done.
  px.rect(2, row(12), 3, 1, '#7a6640');
  px.rect(2, row(11), 2, 1, '#8a7448');

  const swing = frame % 4;
  const armY = swing < 2 ? row(7) : row(9);
  px.rect(8, row(9), 2, 4, palette.cloth); // body
  px.dot(9, row(8), '#d8c9a8'); // head
  px.rect(10, armY, 3, 1, '#8a7a5c'); // pick handle
  px.dot(swing < 2 ? 12 : 11, armY - 1, '#9aa0a8'); // pick head

  // Dust kicked up on the downswing.
  if (swing === 2) {
    px.dot(11, row(12), '#c8b998', 0.6);
    px.dot(12, row(12), '#c8b998', 0.4);
  }
};

const paintArmySmall: Painter = (px, frame, palette) => paintArmy(px, frame, 'small', palette);
const paintArmyMedium: Painter = (px, frame, palette) => paintArmy(px, frame, 'medium', palette);
const paintArmyLarge: Painter = (px, frame, palette) => paintArmy(px, frame, 'large', palette);
const paintArmySmallMounted: Painter = (px, frame, palette) => paintArmy(px, frame, 'small', palette, true);
const paintArmyMediumMounted: Painter = (px, frame, palette) => paintArmy(px, frame, 'medium', palette, true);
const paintArmyLargeMounted: Painter = (px, frame, palette) => paintArmy(px, frame, 'large', palette, true);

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
  // A gallop reads faster than a march.
  'army-small-mounted': { frameCount: 8, speed: 0.2, paint: paintArmySmallMounted },
  'army-medium-mounted': { frameCount: 8, speed: 0.2, paint: paintArmyMediumMounted },
  'army-large-mounted': { frameCount: 8, speed: 0.2, paint: paintArmyLargeMounted },
  // Faster than anything else on the map, because a fight should look frantic.
  battle: { frameCount: 6, speed: 0.32, paint: paintBattle },
  settler: { frameCount: 8, speed: 0.1, paint: paintSettler },
  worker: { frameCount: 4, speed: 0.12, paint: paintWorker },
};
