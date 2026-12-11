import { AnimatedSprite, Container, Graphics, Sprite, Text, type Texture } from 'pixi.js';
import {
  ArtStyle,
  armySpriteFor,
  BOX_CENTRE_ANCHOR,
  BOX_HEIGHT_FRACTION,
  realmSprite,
  RealmSprite,
} from '../art/realmSprites';
import { formationOffsets } from '../formation';

const ICON_SCREEN_SIZE = 30;
const MIN_WORLD = 5;
const MAX_WORLD = 40;
const LABEL_BASE_FONT = 32;

/** A settlement's name is set in the same Fell type the panels use for proper nouns. */
const NAME_FONT = '"IM Fell English", Georgia, serif';
/** What it's producing, under the name, in the plain UI face. */
const PRODUCTION_FONT = '"Alegreya Sans", sans-serif';

/** The order a settlement's work in progress is listed under its name. */
type ProductionKind = 'upgrade' | 'monument' | 'building' | 'training' | 'muster';
const PRODUCTION_ORDER: ProductionKind[] = ['upgrade', 'monument', 'building', 'training', 'muster'];

/** Something under way: what it is, and how far along. */
interface WorkProgress {
  text: string;
  ticksRemaining: number;
  totalTicks: number;
  color: number;
}

/** One line of a settlement's production: its name and how far along, over a bar that fills as it goes. */
interface ProductionRow {
  label: Text;
  bar: Graphics;
  entry: WorkProgress;
}

/** How far along a job is, 0 to 1. */
function fractionDone(ticksRemaining: number, totalTicks: number): number {
  return Math.min(1, Math.max(0, 1 - ticksRemaining / Math.max(1, totalTicks)));
}

/** "45%" — how far along a job is, as a whole percentage. */
function percentDone(ticksRemaining: number, totalTicks: number): string {
  return `${Math.floor(fractionDone(ticksRemaining, totalTicks) * 100)}%`;
}

/** A progress bar: dark track, filled in the job's colour to how far along it is. */
function drawProgressBar(g: Graphics, left: number, top: number, width: number, height: number, progress: WorkProgress): void {
  const done = fractionDone(progress.ticksRemaining, progress.totalTicks);
  g.roundRect(left, top, width, height, height / 2).fill({ color: 0x1a0d06, alpha: 0.8 });
  if (done > 0) g.roundRect(left, top, width * done, height, height / 2).fill({ color: progress.color, alpha: 0.95 });
}

interface Marker {
  group: Container;
  icon: AnimatedSprite;
  kind: RealmSprite;
  /** Which look's palette the icon is currently painted in — see `create`. */
  style: ArtStyle;
  /** The crown colour its banners and cloth are painted in, if any. */
  color?: number;
  label?: Text;
  /** A settlement's work in progress, one row per thing, set just under its name. */
  production?: ProductionRow[];
  ring?: Graphics;
  /** Drawn under a selected army so the host in hand is unmistakable. */
  halo?: Graphics;
  selected?: boolean;
  /** Where it actually is — settled immediately, so clicking it is never a beat behind what it's shown gliding toward. */
  x: number;
  y: number;
  /**
   * Where it was drawn before this move, so marching reads as a glide
   * across the map rather than a jump-cut at every report. Undefined once the glide finishes or for anything that never
   * moves at all.
   */
  animFromX?: number;
  animFromY?: number;
  animElapsedMS?: number;
  /**
   * Where it stands within its county's formation, in icon widths from the
   * seat (see `formationOffsets`) — the target, and where it's drawn now as
   * it slides there. Zero for anything alone or on the march.
   */
  slotX?: number;
  slotY?: number;
  drawSlotX?: number;
  drawSlotY?: number;
  /** The formation offset, in world units, last added to the drawn position. */
  lastSlotPxX?: number;
  lastSlotPxY?: number;
}

/** How long a marker takes to slide into a new place in its formation. */
const FORMATION_SLIDE_MS = 140;


/**
 * The shortest a marker takes to glide to a newly reported position. At the
 * faster speeds positions arrive several times a second and this bridges
 * one report to the next; at the slowest they arrive further apart, and the
 * glide stretches to fill the gap (see `setReportInterval`) so moving men
 * read as walking, not stepping.
 */
const MOVE_GLIDE_MS = 160;

/** Eases out, so a glide settles into place rather than stopping short. */
function easeOutQuad(t: number): number {
  return t * (2 - t);
}

/**
 * A fight in progress. The clash animates, the bar shows who is winning, and
 * the losses each blow costs float up off it — so a war can be followed on
 * the map without opening anything.
 */
interface BattleMarker {
  group: Container;
  icon: AnimatedSprite;
  bar: Graphics;
  /** The attacker's strength — or, without the swords art, the whole "a ⚔ b" score. */
  label: Text;
  /** The defender's strength, and the crossed swords between the two, when the art loaded. */
  labelRight?: Text;
  swords?: Sprite;
  x: number;
  y: number;
  /** The attacker's share of the men present, 0..1. */
  share: number;
  attackerColor: number;
  defenderColor: number;
}

/** A casualty count drifting up off a battle and fading out. */
interface Casualty {
  text: Text;
  x: number;
  y: number;
  age: number;
}

/** How long a floating casualty count lives, in milliseconds. */
const CASUALTY_LIFETIME = 1400;
/** Cap on floaters at once, so a long war can't bury the map in numbers. */
const MAX_CASUALTIES = 40;

/** Smallest click target for an army marker, in screen pixels. */
const MIN_SCREEN_HIT = 30;

/**
 * Something taking time in a county, drawn as a labelled bar over the place
 * it is happening — a siege grinding down walls, or a levy gathering.
 */
interface ProgressBadge {
  group: Container;
  bar: Graphics;
  label: Text;
  x: number;
  y: number;
  turns: WorkProgress;
  /** Where the bar sits relative to the marker, so two badges never overlap. */
  offset: number;
}

/**
 * Everything that stands on the map: settlements at their county seats,
 * castles beside them, and armies wherever they are. All animated, and all
 * counter-scaled so they stay readable however far you zoom out.
 */
/**
 * Draw order, back to front: what stands on the land, then what moves over
 * it. A host is always drawn in front of the village or castle it's standing
 * at, however recently either appeared.
 */
const LAYER = { settlement: 0, castle: 1, badge: 2, battle: 3, colonist: 4, army: 5 } as const;

export class RealmMarkerLayer {
  readonly container = new Container({ sortableChildren: true });
  private readonly settlements = new Map<number, Marker>();
  private readonly castles = new Map<number, Marker>();
  private readonly armies = new Map<number, Marker>();
  private readonly settlers = new Map<number, Marker>();
  private readonly sieges = new Map<number, ProgressBadge>();
  private readonly improvements = new Map<number, ProgressBadge>();
  /** Per county, each kind of work a settlement has under way — shown under the settlement's name. */
  private readonly production = new Map<number, Map<ProductionKind, WorkProgress>>();
  private readonly battles = new Map<number, BattleMarker>();
  /** Crossed swords drawn between a battle's two strengths; the score falls back to a ⚔ glyph without it. */
  battleIcon?: Texture;
  private readonly casualties: Casualty[] = [];
  private size = ICON_SCREEN_SIZE;
  private glideMS = MOVE_GLIDE_MS;
  private scale = 1;

  setSettlement(countyId: number, x: number, y: number, kind: RealmSprite, name: string, style: ArtStyle, ownerColor?: number): void {
    const existing = this.settlements.get(countyId);
    // A village becoming a town is a different sprite in a different
    // palette, and a new owner flies different banners — either means a
    // fresh icon.
    if (existing && (existing.kind !== kind || existing.style !== style || existing.color !== ownerColor)) {
      existing.group.destroy({ children: true });
      this.settlements.delete(countyId);
    }

    let marker = this.settlements.get(countyId);
    if (!marker) {
      marker = this.create(x, y, kind, style, name, undefined, ownerColor);
      marker.group.zIndex = LAYER.settlement;
      if (marker.label) {
        marker.label.style.fontFamily = NAME_FONT;
        marker.label.style.fontWeight = '400';
        marker.label.style.fill = 0xf3ead2;
        marker.label.anchor.set(0.5, 1);
      }
      marker.production = [];
      this.settlements.set(countyId, marker);
      this.refreshProduction(countyId);
    }
    if (marker.label) marker.label.text = name;
  }

  /** Records (or, with `entry` undefined, clears) one kind of work in progress at a settlement. */
  private setProduction(countyId: number, kind: ProductionKind, entry: WorkProgress | undefined): void {
    let entries = this.production.get(countyId);
    if (entry === undefined) {
      entries?.delete(kind);
      if (entries?.size === 0) this.production.delete(countyId);
    } else {
      if (!entries) {
        entries = new Map();
        this.production.set(countyId, entries);
      }
      entries.set(kind, entry);
    }
    this.refreshProduction(countyId);
  }

  /** Matches a settlement's production rows to what it has under way — reusing rows, since this runs every tick. */
  private refreshProduction(countyId: number): void {
    const marker = this.settlements.get(countyId);
    if (!marker?.production) return;
    const entries = this.production.get(countyId);
    const wanted = entries ? PRODUCTION_ORDER.flatMap((kind) => entries.get(kind) ?? []) : [];
    const rows = marker.production;
    while (rows.length > wanted.length) {
      const row = rows.pop()!;
      row.label.destroy();
      row.bar.destroy();
    }
    while (rows.length < wanted.length) {
      const label = new Text({
        text: '',
        style: {
          fill: 0xe6c364,
          fontFamily: PRODUCTION_FONT,
          fontSize: LABEL_BASE_FONT,
          fontWeight: '700',
          stroke: { color: 0x120d08, width: 7 },
        },
      });
      label.anchor.set(0.5, 1);
      const bar = new Graphics();
      marker.group.addChild(bar);
      marker.group.addChild(label);
      rows.push({ label, bar, entry: wanted[rows.length] });
    }
    rows.forEach((row, i) => {
      row.entry = wanted[i];
      row.label.text = row.entry.text;
      row.label.visible = marker.label?.visible ?? true;
      row.bar.visible = row.label.visible;
    });
  }

  /**
   * Hides a settlement's name, and every progress badge (a muster, a
   * siege, a settler training, a Worker's improvement, a wonder, a
   * building — anything with county-keyed text), wherever its county isn't
   * currently visible. The fog overlay alone isn't enough for this: it's a
   * flat, near-opaque sprite painted over the *map tiles*, but text is
   * often wide enough to overhang its own tile — readable in full the
   * moment any part of it spills onto a neighbouring tile the fog never
   * touches at all, like open water, which carries no fog of its own since
   * there's no territory there to hide. Hiding the text outright, rather
   * than counting on something painted on top of it, is the only way that
   * spill can't leak anything. `null` means everything shows, fog or no
   * fog — debug mode's doing.
   */
  setLabelVisibility(visibleCounties: ReadonlySet<number> | null): void {
    for (const [countyId, marker] of this.settlements) {
      const visible = visibleCounties === null || visibleCounties.has(countyId);
      if (marker.label) marker.label.visible = visible;
      for (const row of marker.production ?? []) {
        row.label.visible = visible;
        row.bar.visible = visible;
      }
    }
    for (const store of [this.sieges, this.improvements]) {
      for (const [countyId, badge] of store) {
        badge.group.visible = visibleCounties === null || visibleCounties.has(countyId);
      }
    }
  }

  setCastle(countyId: number, x: number, y: number, standing: boolean, style: ArtStyle, ownerColor?: number): void {
    const existing = this.castles.get(countyId);
    if (!standing) {
      if (existing) {
        existing.group.destroy({ children: true });
        this.castles.delete(countyId);
      }
      return;
    }
    if (existing && (existing.style !== style || existing.color !== ownerColor)) {
      existing.group.destroy({ children: true });
      this.castles.delete(countyId);
    }
    if (this.castles.has(countyId)) return;
    // Offset so a castle and its town don't sit on top of each other.
    const castle = this.create(x + 3.2, y - 1.4, 'castle', style, undefined, undefined, ownerColor);
    castle.group.zIndex = LAYER.castle;
    this.castles.set(countyId, castle);
  }

  setArmy(armyId: number, x: number, y: number, men: number, ownerColor: number, style: ArtStyle, mounted = false): void {
    const kind = armySpriteFor(men, mounted);
    const existing = this.armies.get(armyId);
    if (existing && (existing.kind !== kind || existing.style !== style || existing.color !== ownerColor)) {
      existing.group.destroy({ children: true });
      this.armies.delete(armyId);
    }

    let marker = this.armies.get(armyId);
    const isNew = !marker;
    if (!marker) {
      marker = this.create(x, y, kind, style, undefined, ownerColor, ownerColor);
      marker.group.zIndex = LAYER.army;
      this.armies.set(armyId, marker);
    }
    this.moveMarker(marker, x, y, isNew);
    if (marker.label) marker.label.text = String(Math.round(men));
  }

  removeArmy(armyId: number): void {
    const marker = this.armies.get(armyId);
    if (!marker) return;
    marker.group.destroy({ children: true });
    this.armies.delete(armyId);
  }

  setSettler(settlerId: number, x: number, y: number, ownerColor: number, role: 'settler' | 'worker' = 'settler'): void {
    const kind = role === 'worker' ? RealmSprite.Worker : RealmSprite.Settler;
    const existing = this.settlers.get(settlerId);
    // A captured wagon changes colours, so a new owner means a fresh icon.
    if (existing && (existing.kind !== kind || existing.color !== ownerColor)) {
      existing.group.destroy({ children: true });
      this.settlers.delete(settlerId);
    }

    let marker = this.settlers.get(settlerId);
    const isNew = !marker;
    if (!marker) {
      marker = this.create(x, y, kind, undefined, undefined, ownerColor, ownerColor);
      marker.group.zIndex = LAYER.colonist;
      this.settlers.set(settlerId, marker);
    }
    this.moveMarker(marker, x, y, isNew);
  }

  removeSettler(settlerId: number): void {
    const marker = this.settlers.get(settlerId);
    if (!marker) return;
    marker.group.destroy({ children: true });
    this.settlers.delete(settlerId);
  }

  selectSettler(settlerId: number | null): void {
    for (const [id, marker] of this.settlers) marker.selected = id === settlerId;
  }

  /** Same idea as `armiesAt`, for the settlers standing at a point. */
  settlersAt(worldX: number, worldY: number, only?: Set<number>): number[] {
    return this.markersAt(this.settlers, worldX, worldY, only);
  }

  clearCounty(countyId: number): void {
    for (const store of [this.settlements, this.castles]) {
      const marker = store.get(countyId);
      if (marker) {
        marker.group.destroy({ children: true });
        store.delete(countyId);
      }
    }
  }

  /**
   * `ownerColor` gives the marker its coloured ring underfoot (armies and
   * colonists); `paintColor` dresses the sprite itself in a crown's colour.
   */
  private create(
    x: number,
    y: number,
    kind: RealmSprite,
    style: ArtStyle = ArtStyle.Medieval,
    name?: string,
    ownerColor?: number,
    paintColor?: number,
  ): Marker {
    const group = new Container();
    group.position.set(x, y);

    const animation = realmSprite(kind, style, paintColor);
    const icon = new AnimatedSprite(animation.frames);
    icon.animationSpeed = animation.speed;
    // Stagger start frames so identical markers don't animate in lockstep.
    icon.currentFrame = Math.floor(Math.abs(x + y)) % animation.frames.length;
    icon.anchor.set(0.5, BOX_CENTRE_ANCHOR);
    icon.play();

    const marker: Marker = { group, icon, kind, style, x, y, color: paintColor };

    if (ownerColor !== undefined) {
      // Armies carry their crown's colour underfoot, since the banner alone
      // can't be tinted without recolouring the whole sprite.
      const halo = new Graphics();
      const ring = new Graphics();
      group.addChild(halo);
      group.addChild(ring);
      marker.halo = halo;
      marker.ring = ring;
    }
    group.addChild(icon);

    if (name !== undefined || ownerColor !== undefined) {
      const label = new Text({
        text: name ?? '',
        style: {
          fill: 0xffffff,
          fontSize: LABEL_BASE_FONT,
          fontWeight: '700',
          stroke: { color: 0x120d08, width: 7 },
        },
      });
      label.anchor.set(0.5, 0);
      group.addChild(label);
      marker.label = label;
    }

    this.container.addChild(group);
    return marker;
  }

  /**
   * Updates where a marker belongs. A brand-new marker just appears there;
   * one that already existed glides from wherever it was actually drawn —
   * not from its last reported position, so a second move ordered mid-glide
   * picks up smoothly rather than snapping back to resume an old animation.
   */
  private moveMarker(marker: Marker, x: number, y: number, isNew: boolean): void {
    if (isNew) {
      marker.x = x;
      marker.y = y;
      marker.animFromX = undefined;
      marker.animFromY = undefined;
      marker.group.position.set(x, y);
      return;
    }

    if (marker.x === x && marker.y === y) {
      // Already headed here (or already standing here) — most of a turn's
      // worth of ticks repeat the same position once a march finishes early,
      // and snapping `group.position` on every one of those would cut off
      // whatever glide is already under way before a single frame of it gets
      // painted. Leaving it alone lets the glide (if any) play out in full.
      return;
    }

    // The glide runs between plain positions; any formation offset is added on top.
    marker.animFromX = marker.group.position.x - (marker.lastSlotPxX ?? 0);
    marker.animFromY = marker.group.position.y - (marker.lastSlotPxY ?? 0);
    marker.animElapsedMS = 0;
    marker.x = x;
    marker.y = y;
  }

  /**
   * Marks one army as the host in hand. Selection is drawn on the map rather
   * than only in the panel, because clicking the army itself is now how you
   * pick it up.
   */
  selectArmy(armyId: number | null): void {
    for (const [id, marker] of this.armies) marker.selected = id === armyId;
  }

  /**
   * The armies under a point in world space, for click-to-select. Overlapping
   * hosts are returned nearest-first so a caller can cycle through a stack.
   * `only` narrows the search to armies the clicker can actually command.
   */
  armiesAt(worldX: number, worldY: number, only?: Set<number>): number[] {
    return this.markersAt(this.armies, worldX, worldY, only);
  }

  /**
   * The markers of one kind under a point in world space, for click-to-select.
   * Overlapping markers are returned nearest-first so a caller can cycle
   * through a stack. `only` narrows the search to what the clicker can
   * actually command.
   */
  private markersAt(store: Map<number, Marker>, worldX: number, worldY: number, only?: Set<number>): number[] {
    const height = this.size / BOX_HEIGHT_FRACTION;
    // Never smaller than a comfortable thumb's worth of screen. Zoomed out, a
    // marker is only a few pixels across, and hunting for it with the cursor
    // is exactly the fiddliness that makes picking up an army feel broken.
    const slack = MIN_SCREEN_HIT / Math.max(0.0001, this.scale);
    const halfWidth = Math.max(this.size * 0.7, slack);
    const top = Math.max(height * BOX_CENTRE_ANCHOR, slack);
    const bottom = Math.max(height * (1 - BOX_CENTRE_ANCHOR), slack);

    const hits: Array<{ id: number; distance: number }> = [];
    for (const [id, marker] of store) {
      if (only && !only.has(id)) continue;
      const dx = worldX - (marker.x + (marker.slotX ?? 0) * this.size);
      const dy = worldY - (marker.y + (marker.slotY ?? 0) * this.size);
      if (Math.abs(dx) > halfWidth || dy < -top || dy > bottom) continue;
      hits.push({ id, distance: dx * dx + dy * dy });
    }
    hits.sort((a, b) => a.distance - b.distance);
    return hits.map((hit) => hit.id);
  }

  /** Shows how far along a siege or occupation is, under the county it is taking — the name sits above. */
  setSiege(countyId: number, x: number, y: number, kind: 'siege' | 'occupation', ticksRemaining: number, totalTicks: number): void {
    const badge = this.badge(this.sieges, countyId, x, y, 0xd8813a, 0.95);
    badge.turns = { text: '', ticksRemaining, totalTicks, color: 0xd8813a };
    badge.label.text = `${kind === 'siege' ? 'Siege' : 'Occupying'} · ${percentDone(ticksRemaining, totalTicks)}`;
  }

  clearSiege(countyId: number): void {
    this.removeBadge(this.sieges, countyId);
  }

  /** Counties currently showing a siege, so the session can prune finished ones. */
  siegedCounties(): number[] {
    return [...this.sieges.keys()];
  }

  /**
   * Shows a battle raging in a county. Called every tick a blow lands, which
   * is also what keeps the bar moving as one side is worn down.
   */
  setBattle(
    countyId: number,
    x: number,
    y: number,
    attackerColor: number,
    defenderColor: number,
    attackerStrength: number,
    defenderStrength: number,
  ): void {
    let marker = this.battles.get(countyId);
    if (!marker) {
      const group = new Container();
      group.zIndex = LAYER.battle;
      group.position.set(x, y);

      const animation = realmSprite(RealmSprite.Battle);
      const icon = new AnimatedSprite(animation.frames);
      icon.animationSpeed = animation.speed;
      icon.anchor.set(0.5, BOX_CENTRE_ANCHOR);
      icon.play();

      const bar = new Graphics();
      const label = new Text({
        text: '',
        style: { fill: 0xffe6c2, fontSize: LABEL_BASE_FONT, fontWeight: '700', stroke: { color: 0x1a0d06, width: 8 } },
      });
      label.anchor.set(this.battleIcon ? 1 : 0.5, 1);

      group.addChild(icon);
      group.addChild(bar);
      group.addChild(label);

      let labelRight: Text | undefined;
      let swords: Sprite | undefined;
      if (this.battleIcon) {
        labelRight = new Text({ text: '', style: label.style });
        labelRight.anchor.set(0, 1);
        swords = new Sprite(this.battleIcon);
        swords.anchor.set(0.5, 0.85);
        group.addChild(labelRight);
        group.addChild(swords);
      }
      this.container.addChild(group);

      marker = { group, icon, bar, label, labelRight, swords, x, y, share: 0.5, attackerColor, defenderColor };
      this.battles.set(countyId, marker);
    }

    // A fight on a road follows the two hosts as they hold their ground there.
    marker.x = x;
    marker.y = y;
    marker.group.position.set(x, y);

    const total = attackerStrength + defenderStrength;
    marker.share = total > 0 ? attackerStrength / total : 0.5;
    marker.attackerColor = attackerColor;
    marker.defenderColor = defenderColor;
    if (marker.labelRight) {
      marker.label.text = String(Math.round(attackerStrength));
      marker.labelRight.text = String(Math.round(defenderStrength));
    } else {
      marker.label.text = `${Math.round(attackerStrength)} ⚔ ${Math.round(defenderStrength)}`;
    }
  }

  /** Throws a casualty count up off a battle, where it drifts and fades. */
  addCasualty(x: number, y: number, men: number, color: number): void {
    if (men < 1 || this.casualties.length >= MAX_CASUALTIES) return;

    const text = new Text({
      text: `-${Math.round(men)}`,
      style: { fill: color, fontSize: LABEL_BASE_FONT, fontWeight: '700', stroke: { color: 0x1a0d06, width: 7 } },
    });
    text.anchor.set(0.5, 1);
    this.container.addChild(text);
    this.casualties.push({ text, x, y, age: 0 });
  }

  clearBattle(countyId: number): void {
    const marker = this.battles.get(countyId);
    if (!marker) return;
    marker.group.destroy({ children: true });
    this.battles.delete(countyId);
  }

  /** Counties currently showing a battle, so the session can prune finished ones. */
  battlingCounties(): number[] {
    return [...this.battles.keys()];
  }

  /** A levy gathering at a settlement, listed under its name — every crown's, so a rival's host never appears from nowhere. */
  setMuster(countyId: number, men: number, ticksRemaining: number, totalTicks: number): void {
    this.setProduction(countyId, 'muster', {
      text: `Levy of ${men} · ${percentDone(ticksRemaining, totalTicks)}`,
      ticksRemaining,
      totalTicks,
      color: 0x4a77ad,
    });
  }

  clearMuster(countyId: number): void {
    this.setProduction(countyId, 'muster', undefined);
  }

  /** Settlers or a Worker being trained at a settlement. */
  setSettlerTraining(countyId: number, role: 'settler' | 'worker', ticksRemaining: number, totalTicks: number): void {
    this.setProduction(countyId, 'training', {
      text: `${role === 'worker' ? 'Worker' : 'Settlers'} · ${percentDone(ticksRemaining, totalTicks)}`,
      ticksRemaining,
      totalTicks,
      color: 0x5a8c52,
    });
  }

  clearSettlerTraining(countyId: number): void {
    this.setProduction(countyId, 'training', undefined);
  }

  /** Shows a worker's improvement under way on open land — no settlement there to list it under, so it keeps its own bar. */
  setImprovement(countyId: number, x: number, y: number, ticksRemaining: number, totalTicks: number, color = 0xd8a13a): void {
    const badge = this.badge(this.improvements, countyId, x, y, color, -0.95);
    badge.turns = { text: '', ticksRemaining, totalTicks, color };
    badge.label.text = `Improving · ${percentDone(ticksRemaining, totalTicks)}`;
  }

  clearImprovement(countyId: number): void {
    this.removeBadge(this.improvements, countyId);
  }

  improvementCounties(): number[] {
    return [...this.improvements.keys()];
  }

  /** A wonder rising at a settlement. */
  setMonument(countyId: number, name: string, ticksRemaining: number, totalTicks: number): void {
    this.setProduction(countyId, 'monument', {
      text: `${name} · ${percentDone(ticksRemaining, totalTicks)}`,
      ticksRemaining,
      totalTicks,
      color: 0xb48ac0,
    });
  }

  clearMonument(countyId: number): void {
    this.setProduction(countyId, 'monument', undefined);
  }

  /** A settlement growing into its next tier — "Town · 40%". */
  setUpgrade(countyId: number, tierName: string, ticksRemaining: number, totalTicks: number): void {
    this.setProduction(countyId, 'upgrade', {
      text: `${tierName} · ${percentDone(ticksRemaining, totalTicks)}`,
      ticksRemaining,
      totalTicks,
      color: 0xebe5d8,
    });
  }

  clearUpgrade(countyId: number): void {
    this.setProduction(countyId, 'upgrade', undefined);
  }

  /** A settlement raising one of its own buildings — see `Buildings.ts`. */
  setBuilding(countyId: number, name: string, ticksRemaining: number, totalTicks: number): void {
    this.setProduction(countyId, 'building', {
      text: `${name} · ${percentDone(ticksRemaining, totalTicks)}`,
      ticksRemaining,
      totalTicks,
      color: 0xd2a62f,
    });
  }

  clearBuilding(countyId: number): void {
    this.setProduction(countyId, 'building', undefined);
  }

  private badge(
    store: Map<number, ProgressBadge>,
    countyId: number,
    x: number,
    y: number,
    color: number,
    offset: number,
  ): ProgressBadge {
    const existing = store.get(countyId);
    if (existing) return existing;

    const group = new Container();
    group.zIndex = LAYER.badge;
    group.position.set(x, y);
    const bar = new Graphics();
    const label = new Text({
      text: '',
      style: { fill: 0xffe6c2, fontSize: LABEL_BASE_FONT, fontWeight: '700', stroke: { color: 0x1a0d06, width: 8 } },
    });
    label.anchor.set(0.5, offset < 0 ? 1 : 0);
    group.addChild(bar);
    group.addChild(label);
    this.container.addChild(group);

    const badge: ProgressBadge = { group, bar, label, x, y, turns: { text: '', ticksRemaining: 0, totalTicks: 0, color }, offset };
    store.set(countyId, badge);
    return badge;
  }

  private removeBadge(store: Map<number, ProgressBadge>, countyId: number): void {
    const badge = store.get(countyId);
    if (!badge) return;
    badge.group.destroy({ children: true });
    store.delete(countyId);
  }

  /**
   * Tells the layer how far apart position reports arrive at the current
   * game speed, so a glide lasts exactly from one to the next.
   */
  setReportInterval(ms: number): void {
    this.glideMS = Math.max(MOVE_GLIDE_MS, Math.min(ms, 1000));
  }

  /**
   * Lays out the hosts and colonists standing together in a county: each
   * group (armies first, then colonists, in a stable order) takes the places
   * `formationOffsets` gives it. Anything not in a group — alone, or on the
   * march — stands on its own position.
   */
  setFormations(
    groups: Array<Array<{ kind: 'army' | 'settler'; id: number }>>,
    /** Hosts fighting on a road, each drawn this far (in icon widths) from where it stands — see `roadClashOffsets`. */
    clashes: ReadonlyMap<number, { x: number; y: number }> = new Map(),
  ): void {
    const placed = new Set<Marker>();
    for (const [armyId, offset] of clashes) {
      const marker = this.armies.get(armyId);
      if (!marker) continue;
      marker.slotX = offset.x;
      marker.slotY = offset.y;
      placed.add(marker);
    }
    for (const group of groups) {
      const offsets = formationOffsets(group.length);
      group.forEach((member, i) => {
        const marker = (member.kind === 'army' ? this.armies : this.settlers).get(member.id);
        if (!marker) return;
        marker.slotX = offsets[i].x;
        marker.slotY = offsets[i].y;
        placed.add(marker);
      });
    }
    for (const store of [this.armies, this.settlers]) {
      for (const marker of store.values()) {
        if (placed.has(marker)) continue;
        marker.slotX = 0;
        marker.slotY = 0;
      }
    }
  }

  /** Keeps every marker a stable on-screen size and drives their animations. */
  update(viewportScale: number, deltaMS = 16): void {
    this.scale = viewportScale;
    this.size = Math.min(MAX_WORLD, Math.max(MIN_WORLD, ICON_SCREEN_SIZE / viewportScale));

    for (const store of [this.settlements, this.castles, this.armies, this.settlers]) {
      for (const marker of store.values()) {
        const gliding = marker.animFromX !== undefined && marker.animFromY !== undefined;
        if (marker.animFromX !== undefined && marker.animFromY !== undefined) {
          marker.animElapsedMS = (marker.animElapsedMS ?? 0) + deltaMS;
          const t = Math.min(1, marker.animElapsedMS / this.glideMS);
          // A glide that spans the whole gap between reports runs at an even
          // pace, so one leads straight into the next; a short one eases out.
          const eased = this.glideMS > MOVE_GLIDE_MS ? t : easeOutQuad(t);
          marker.group.position.set(
            marker.animFromX + (marker.x - marker.animFromX) * eased,
            marker.animFromY + (marker.y - marker.animFromY) * eased,
          );
          if (t >= 1) {
            marker.animFromX = undefined;
            marker.animFromY = undefined;
          }
        }

        // Its place in a formation, slid into rather than jumped to.
        if (marker.slotX !== undefined || marker.drawSlotX !== undefined) {
          const ease = Math.min(1, deltaMS / FORMATION_SLIDE_MS);
          marker.drawSlotX = (marker.drawSlotX ?? 0) + ((marker.slotX ?? 0) - (marker.drawSlotX ?? 0)) * ease;
          marker.drawSlotY = (marker.drawSlotY ?? 0) + ((marker.slotY ?? 0) - (marker.drawSlotY ?? 0)) * ease;
          // A glide has just drawn its own place (without the formation's);
          // otherwise the marker stands where it is.
          const baseX = gliding ? marker.group.position.x : marker.x;
          const baseY = gliding ? marker.group.position.y : marker.y;
          marker.lastSlotPxX = marker.drawSlotX * this.size;
          marker.lastSlotPxY = marker.drawSlotY * this.size;
          marker.group.position.set(baseX + marker.lastSlotPxX, baseY + marker.lastSlotPxY);
        }

        marker.icon.width = this.size;
        marker.icon.height = this.size / BOX_HEIGHT_FRACTION;
        if (marker.production && marker.label) {
          // A settlement, read top to bottom: its name, then each thing it
          // has under way with a progress bar beneath, then the village itself.
          let y = -this.size * 0.58;
          const barWidth = this.size * 1.3;
          const barHeight = this.size * 0.16;
          for (let i = marker.production.length - 1; i >= 0; i--) {
            const row = marker.production[i];
            row.bar.clear();
            drawProgressBar(row.bar, -barWidth / 2, y - barHeight, barWidth, barHeight, row.entry);
            y -= barHeight + this.size * 0.04;
            row.label.scale.set((this.size * 0.3) / LABEL_BASE_FONT);
            row.label.position.set(0, y);
            y -= row.label.height + this.size * 0.04;
          }
          marker.label.scale.set((this.size * 0.48) / LABEL_BASE_FONT);
          marker.label.position.set(0, y);
        } else if (marker.label) {
          marker.label.scale.set((this.size * 0.42) / LABEL_BASE_FONT);
          marker.label.position.set(0, this.size * 0.42);
        }
        if (marker.ring) {
          marker.ring
            .clear()
            .ellipse(0, this.size * 0.34, this.size * 0.34, this.size * 0.14)
            .fill({ color: 0x000000, alpha: 0.35 });
        }
        if (marker.halo) {
          marker.halo.clear();
          if (marker.selected) {
            marker.halo
              .ellipse(0, this.size * 0.34, this.size * 0.52, this.size * 0.24)
              .stroke({ color: 0xffe08a, width: this.size * 0.07, alpha: 0.95 });
          }
        }
      }
    }

    for (const marker of this.battles.values()) {
      // The clash jitters, so a fight is restless even when nothing else moves.
      const jitter = (Math.random() - 0.5) * this.size * 0.06;
      marker.icon.width = this.size * 1.15;
      marker.icon.height = (this.size * 1.15) / BOX_HEIGHT_FRACTION;
      marker.icon.position.set(jitter, jitter * 0.5);

      const width = this.size * 1.2;
      const height = this.size * 0.15;
      // Clear of the banners and the sparks the clash throws into the bleed
      // rows, so the score stays readable over a busy fight.
      const top = -this.size * 1.32;
      marker.bar
        .clear()
        .roundRect(-width / 2, top, width, height, height / 2)
        .fill({ color: marker.defenderColor, alpha: 0.95 })
        .roundRect(-width / 2, top, width * marker.share, height, height / 2)
        .fill({ color: marker.attackerColor, alpha: 0.95 });
      const labelScale = (this.size * 0.34) / LABEL_BASE_FONT;
      const labelY = top - height * 0.4;
      marker.label.scale.set(labelScale);
      if (marker.swords && marker.labelRight) {
        const swordsSize = this.size * 0.42;
        marker.swords.width = swordsSize;
        marker.swords.height = swordsSize;
        marker.swords.position.set(0, labelY);
        marker.label.position.set(-swordsSize * 0.6, labelY);
        marker.labelRight.scale.set(labelScale);
        marker.labelRight.position.set(swordsSize * 0.6, labelY);
      } else {
        marker.label.position.set(0, labelY);
      }
    }

    for (let i = this.casualties.length - 1; i >= 0; i--) {
      const casualty = this.casualties[i];
      casualty.age += deltaMS;
      if (casualty.age >= CASUALTY_LIFETIME) {
        casualty.text.destroy();
        this.casualties.splice(i, 1);
        continue;
      }
      const life = casualty.age / CASUALTY_LIFETIME;
      casualty.text.scale.set((this.size * 0.3) / LABEL_BASE_FONT);
      casualty.text.position.set(casualty.x, casualty.y - this.size * (0.4 + life * 0.9));
      casualty.text.alpha = 1 - life * life;
    }

    for (const store of [this.sieges, this.improvements]) {
      for (const badge of store.values()) {
        const width = this.size * 1.3;
        const height = this.size * 0.16;
        const top = this.size * badge.offset;
        badge.bar.clear();
        drawProgressBar(badge.bar, -width / 2, top, width, height, badge.turns);
        badge.label.scale.set((this.size * 0.34) / LABEL_BASE_FONT);
        badge.label.position.set(0, badge.offset < 0 ? top - height * 0.4 : top + height * 1.4);
      }
    }
  }

  /** Recolours an army's shadow ring to its owner. */
  tintArmy(armyId: number, color: number): void {
    const marker = this.armies.get(armyId);
    if (!marker?.ring) return;
    marker.ring.tint = color;
  }

  /** Recolours a settler's shadow ring to its owner. */
  tintSettler(settlerId: number, color: number): void {
    const marker = this.settlers.get(settlerId);
    if (!marker?.ring) return;
    marker.ring.tint = color;
  }
}
