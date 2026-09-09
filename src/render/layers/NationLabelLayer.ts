import { Container, Text } from 'pixi.js';

/** Text is authored at this size and scaled, so it stays crisp when stretched large. */
const BASE_FONT = 64;

/**
 * How much of the territory's spread the name spans. Territory extent is
 * measured in standard deviations from its centre, so ~2.6σ covers the bulk of
 * a nation without the name running off its coastline.
 */
const SPAN_SIGMAS = 2.4;

/** The name must leave room across the territory's short axis too. */
const MAX_HEIGHT_SIGMAS = 1.2;

/**
 * Steeply angled text is hard to read, so a name follows its territory's lean
 * only so far. Real political maps tilt labels; they don't stand them on end.
 */
const MAX_TILT = 0.6; // ~34 degrees

/**
 * How elongated a nation must be before its name tilts at all. A roughly
 * symmetric territory has no meaningful long axis -- its covariance is near
 * zero in every direction, so the computed angle is numerical noise and the
 * name would sit at a random slant. Below this it's written level.
 */
const TILT_ONSET = 1.2;
const TILT_FULL = 1.9;

/** On-screen bounds, so a tiny state stays readable and a huge one stays sane. */
const MIN_SCREEN_PX = 17;
const MAX_SCREEN_PX = 110;

/** How fast a name slides and turns toward its territory's new shape, per second. */
const FOLLOW_RATE = 2;

/** Running tile statistics for one nation — enough to place, size and orient its name. */
export interface TerritoryShape {
  count: number;
  sumX: number;
  sumY: number;
  sumXX: number;
  sumYY: number;
  sumXY: number;
}

interface NationLabel {
  text: Text;
  isHuman: boolean;
  /** Natural width of the glyphs at BASE_FONT, measured once. */
  naturalWidth: number;
  x: number;
  y: number;
  rotation: number;
  scale: number;
  placed: boolean;
  visible: boolean;
  targetX: number;
  targetY: number;
  targetRotation: number;
  targetScale: number;
}

/**
 * Nation names painted across the territory itself, the way a political map
 * labels a country: stretched along the land's long axis, turned to follow its
 * shape, and sized so the name spans the nation rather than sitting in it.
 *
 * The shape comes from the covariance of the owned tiles, which is exact,
 * costs O(1) per tile changing hands, and gives orientation and extent
 * together -- so the name re-forms as borders move without ever rescanning
 * the map.
 */
export class NationLabelLayer {
  readonly container = new Container();
  private readonly labels = new Map<number, NationLabel>();

  addNation(playerId: number, name: string, color: number, isHuman: boolean): void {
    const text = new Text({
      text: (isHuman ? `${name} (you)` : name).toUpperCase(),
      style: {
        fill: isHuman ? 0xffffff : color,
        fontSize: BASE_FONT,
        fontWeight: '700',
        letterSpacing: BASE_FONT * 0.14, // map labels breathe, but wide spacing shrinks the type
        stroke: { color: 0x0a1420, width: 8, join: 'round' },
      },
    });
    text.anchor.set(0.5);
    text.alpha = 0;
    text.visible = false;

    this.container.addChild(text);
    this.labels.set(playerId, {
      text,
      isHuman,
      naturalWidth: Math.max(1, text.width),
      x: 0,
      y: 0,
      rotation: 0,
      scale: 0.01,
      placed: false,
      visible: false,
      targetX: 0,
      targetY: 0,
      targetRotation: 0,
      targetScale: 0.01,
    });
  }

  /** Re-forms a nation's name around the land it currently holds. */
  place(playerId: number, shape: TerritoryShape): void {
    const label = this.labels.get(playerId);
    if (!label) return;

    if (shape.count <= 0) {
      label.visible = false;
      return;
    }

    const meanX = shape.sumX / shape.count;
    const meanY = shape.sumY / shape.count;

    // Covariance of the territory: its spread, and which way it leans.
    const varX = Math.max(0, shape.sumXX / shape.count - meanX * meanX);
    const varY = Math.max(0, shape.sumYY / shape.count - meanY * meanY);
    const covXY = shape.sumXY / shape.count - meanX * meanY;

    // Eigenvalues give the spread along the long and short axes.
    const mid = (varX + varY) / 2;
    const spread = Math.sqrt(((varX - varY) / 2) ** 2 + covXY * covXY);
    const major = Math.sqrt(Math.max(mid + spread, 0.25));
    const minor = Math.sqrt(Math.max(mid - spread, 0.25));

    // ...and the leading eigenvector gives the angle to write along.
    let angle = 0.5 * Math.atan2(2 * covXY, varX - varY);
    // Never write upside down: fold the angle into a readable quarter-turn...
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    // ...then keep the tilt gentle enough to actually read, and only lean at
    // all once the territory really has a long axis to lean along.
    const elongation = major / Math.max(minor, 0.001);
    const tilt = Math.max(0, Math.min(1, (elongation - TILT_ONSET) / (TILT_FULL - TILT_ONSET)));
    angle = Math.max(-MAX_TILT, Math.min(MAX_TILT, angle)) * tilt;

    label.targetX = meanX;
    label.targetY = meanY;
    label.targetRotation = angle;
    // Span the long axis, but never grow taller than the short one allows.
    const widthScale = (major * SPAN_SIGMAS * 2) / label.naturalWidth;
    const heightScale = (minor * MAX_HEIGHT_SIGMAS * 2) / BASE_FONT;
    label.targetScale = Math.min(widthScale, heightScale);
    label.visible = true;

    // First sighting shouldn't animate in from nothing.
    if (!label.placed) {
      label.placed = true;
      label.x = meanX;
      label.y = meanY;
      label.rotation = angle;
      label.scale = label.targetScale;
    }
  }

  /** A nation wiped off the map shouldn't keep a name on it. */
  hide(playerId: number): void {
    const label = this.labels.get(playerId);
    if (label) label.visible = false;
  }

  update(viewportScale: number, deltaMs: number): void {
    const ease = Math.min(1, (deltaMs / 1000) * FOLLOW_RATE);

    for (const label of this.labels.values()) {
      if (!label.placed || !label.visible) {
        label.text.visible = false;
        continue;
      }

      label.x += (label.targetX - label.x) * ease;
      label.y += (label.targetY - label.y) * ease;
      label.scale += (label.targetScale - label.scale) * ease;

      // Turn the short way round, so a name never spins to reach a new angle.
      let turn = label.targetRotation - label.rotation;
      if (turn > Math.PI / 2) turn -= Math.PI;
      if (turn < -Math.PI / 2) turn += Math.PI;
      label.rotation += turn * ease;

      // Clamp what the camera actually shows, so small states stay legible
      // and sprawling ones don't shout across the whole screen.
      const screenPx = label.scale * BASE_FONT * viewportScale;
      const clamped =
        screenPx < MIN_SCREEN_PX
          ? MIN_SCREEN_PX / (BASE_FONT * viewportScale)
          : screenPx > MAX_SCREEN_PX
            ? MAX_SCREEN_PX / (BASE_FONT * viewportScale)
            : label.scale;

      label.text.visible = true;
      label.text.position.set(label.x, label.y);
      label.text.rotation = label.rotation;
      label.text.scale.set(clamped);
      // Sits under the action rather than over it: readable, never in the way.
      label.text.alpha = label.isHuman ? 0.95 : 0.8;
    }
  }
}
