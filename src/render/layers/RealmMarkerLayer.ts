import { AnimatedSprite, Container, Graphics, Text } from 'pixi.js';
import {
  armySpriteFor,
  BOX_CENTRE_ANCHOR,
  BOX_HEIGHT_FRACTION,
  realmSprite,
  RealmSprite,
} from '../art/realmSprites';
import { Era } from '../../sim/realm/Technology';

const ICON_SCREEN_SIZE = 30;
const MIN_WORLD = 5;
const MAX_WORLD = 40;
const LABEL_BASE_FONT = 32;

interface Marker {
  group: Container;
  icon: AnimatedSprite;
  kind: RealmSprite;
  /** Which era's palette the icon is currently painted in — see `create`. */
  era: Era;
  label?: Text;
  ring?: Graphics;
  /** Drawn under a selected army so the host in hand is unmistakable. */
  halo?: Graphics;
  selected?: boolean;
  /** Where it actually is — settled immediately, so clicking it is never a beat behind what it's shown gliding toward. */
  x: number;
  y: number;
  /**
   * Where it was drawn before this move, so a turn's worth of marching reads
   * as a glide across the map rather than a jump-cut the instant the turn
   * resolves. Undefined once the glide finishes or for anything that never
   * moves at all.
   */
  animFromX?: number;
  animFromY?: number;
  animElapsedMS?: number;
}

/** How long a marker takes to glide to a new position once one is reported. */
const MOVE_GLIDE_MS = 700;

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
  label: Text;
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
  progress: number;
  color: number;
  /** Where the bar sits relative to the marker, so two badges never overlap. */
  offset: number;
}

/**
 * Everything that stands on the map: settlements at their county seats,
 * castles beside them, and armies wherever they are. All animated, and all
 * counter-scaled so they stay readable however far you zoom out.
 */
export class RealmMarkerLayer {
  readonly container = new Container();
  private readonly settlements = new Map<number, Marker>();
  private readonly castles = new Map<number, Marker>();
  private readonly armies = new Map<number, Marker>();
  private readonly settlers = new Map<number, Marker>();
  private readonly sieges = new Map<number, ProgressBadge>();
  private readonly musters = new Map<number, ProgressBadge>();
  private readonly settlerTraining = new Map<number, ProgressBadge>();
  private readonly improvements = new Map<number, ProgressBadge>();
  private readonly monuments = new Map<number, ProgressBadge>();
  private readonly buildings = new Map<number, ProgressBadge>();
  private readonly battles = new Map<number, BattleMarker>();
  private readonly casualties: Casualty[] = [];
  private size = ICON_SCREEN_SIZE;
  private scale = 1;

  setSettlement(countyId: number, x: number, y: number, kind: RealmSprite, name: string, era: Era): void {
    const existing = this.settlements.get(countyId);
    // A village becoming a town is a different sprite, and an era advancing
    // is a different palette — either one means a fresh icon.
    if (existing && (existing.kind !== kind || existing.era !== era)) {
      existing.group.destroy({ children: true });
      this.settlements.delete(countyId);
    }

    let marker = this.settlements.get(countyId);
    if (!marker) {
      marker = this.create(x, y, kind, era, name);
      this.settlements.set(countyId, marker);
    }
    if (marker.label) marker.label.text = name;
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
      if (marker.label) marker.label.visible = visibleCounties === null || visibleCounties.has(countyId);
    }
    for (const store of [this.sieges, this.musters, this.settlerTraining, this.improvements, this.monuments, this.buildings]) {
      for (const [countyId, badge] of store) {
        badge.group.visible = visibleCounties === null || visibleCounties.has(countyId);
      }
    }
  }

  setCastle(countyId: number, x: number, y: number, standing: boolean, era: Era): void {
    const existing = this.castles.get(countyId);
    if (!standing) {
      if (existing) {
        existing.group.destroy({ children: true });
        this.castles.delete(countyId);
      }
      return;
    }
    if (existing && existing.era !== era) {
      existing.group.destroy({ children: true });
      this.castles.delete(countyId);
    }
    if (this.castles.has(countyId)) return;
    // Offset so a castle and its town don't sit on top of each other.
    this.castles.set(countyId, this.create(x + 3.2, y - 1.4, 'castle', era));
  }

  setArmy(armyId: number, x: number, y: number, men: number, ownerColor: number, era: Era): void {
    const kind = armySpriteFor(men);
    const existing = this.armies.get(armyId);
    if (existing && (existing.kind !== kind || existing.era !== era)) {
      existing.group.destroy({ children: true });
      this.armies.delete(armyId);
    }

    let marker = this.armies.get(armyId);
    const isNew = !marker;
    if (!marker) {
      marker = this.create(x, y, kind, era, undefined, ownerColor);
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
    if (existing && existing.kind !== kind) {
      existing.group.destroy({ children: true });
      this.settlers.delete(settlerId);
    }

    let marker = this.settlers.get(settlerId);
    const isNew = !marker;
    if (!marker) {
      marker = this.create(x, y, kind, undefined, undefined, ownerColor);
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

  private create(x: number, y: number, kind: RealmSprite, era: Era = Era.Medieval, name?: string, ownerColor?: number): Marker {
    const group = new Container();
    group.position.set(x, y);

    const animation = realmSprite(kind, era);
    const icon = new AnimatedSprite(animation.frames);
    icon.animationSpeed = animation.speed;
    // Stagger start frames so identical markers don't animate in lockstep.
    icon.currentFrame = Math.floor(Math.abs(x + y)) % animation.frames.length;
    icon.anchor.set(0.5, BOX_CENTRE_ANCHOR);
    icon.play();

    const marker: Marker = { group, icon, kind, era, x, y };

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

    marker.animFromX = marker.group.position.x;
    marker.animFromY = marker.group.position.y;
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
      const dx = worldX - marker.x;
      const dy = worldY - marker.y;
      if (Math.abs(dx) > halfWidth || dy < -top || dy > bottom) continue;
      hits.push({ id, distance: dx * dx + dy * dy });
    }
    hits.sort((a, b) => a.distance - b.distance);
    return hits.map((hit) => hit.id);
  }

  /** Shows how far along a siege or occupation is, over the county it is taking. */
  setSiege(countyId: number, x: number, y: number, progress: number, kind: 'siege' | 'occupation'): void {
    const badge = this.badge(this.sieges, countyId, x, y, 0xd8813a, -0.95);
    badge.progress = progress;
    badge.label.text = kind === 'siege' ? `Siege · ${Math.round(progress * 100)}%` : `Occupying · ${Math.round(progress * 100)}%`;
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
      label.anchor.set(0.5, 1);

      group.addChild(icon);
      group.addChild(bar);
      group.addChild(label);
      this.container.addChild(group);

      marker = { group, icon, bar, label, x, y, share: 0.5, attackerColor, defenderColor };
      this.battles.set(countyId, marker);
    }

    const total = attackerStrength + defenderStrength;
    marker.share = total > 0 ? attackerStrength / total : 0.5;
    marker.attackerColor = attackerColor;
    marker.defenderColor = defenderColor;
    marker.label.text = `${Math.round(attackerStrength)} ⚔ ${Math.round(defenderStrength)}`;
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

  /** Shows a levy gathering, so the wait for men is visible on the map. */
  setMuster(countyId: number, x: number, y: number, progress: number, men: number, color = 0x6fa8dc): void {
    const badge = this.badge(this.musters, countyId, x, y, color, 0.95);
    badge.color = color;
    badge.progress = progress;
    badge.label.text = `Mustering ${men}`;
  }

  clearMuster(countyId: number): void {
    this.removeBadge(this.musters, countyId);
  }

  /** Shows a settler being trained, the same way a muster does. */
  setSettlerTraining(countyId: number, x: number, y: number, progress: number, color = 0x8fb06a): void {
    const badge = this.badge(this.settlerTraining, countyId, x, y, color, 1.55);
    badge.color = color;
    badge.progress = progress;
    badge.label.text = `Settlers · ${Math.round(progress * 100)}%`;
  }

  clearSettlerTraining(countyId: number): void {
    this.removeBadge(this.settlerTraining, countyId);
  }

  /** Counties currently training a settler, so the session can prune finished ones. */
  settlerTrainingCounties(): number[] {
    return [...this.settlerTraining.keys()];
  }

  /** Shows a worker's improvement under way, the same way a muster does. */
  setImprovement(countyId: number, x: number, y: number, progress: number, color = 0xd8a13a): void {
    const badge = this.badge(this.improvements, countyId, x, y, color, -1.9);
    badge.color = color;
    badge.progress = progress;
    badge.label.text = `Improving · ${Math.round(progress * 100)}%`;
  }

  clearImprovement(countyId: number): void {
    this.removeBadge(this.improvements, countyId);
  }

  improvementCounties(): number[] {
    return [...this.improvements.keys()];
  }

  /** Shows a wonder rising — the same progress-bar language as everything else under construction. */
  setMonument(countyId: number, x: number, y: number, progress: number, color = 0xcf9bd8): void {
    const badge = this.badge(this.monuments, countyId, x, y, color, -2.5);
    badge.color = color;
    badge.progress = progress;
    badge.label.text = `Wonder · ${Math.round(progress * 100)}%`;
  }

  clearMonument(countyId: number): void {
    this.removeBadge(this.monuments, countyId);
  }

  monumentCounties(): number[] {
    return [...this.monuments.keys()];
  }

  /** Shows a settlement raising one of its own buildings — see `Buildings.ts`. */
  setBuilding(countyId: number, x: number, y: number, progress: number, color = 0x7bb37a): void {
    const badge = this.badge(this.buildings, countyId, x, y, color, -3.1);
    badge.color = color;
    badge.progress = progress;
    badge.label.text = `Building · ${Math.round(progress * 100)}%`;
  }

  clearBuilding(countyId: number): void {
    this.removeBadge(this.buildings, countyId);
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

    const badge: ProgressBadge = { group, bar, label, x, y, progress: 0, color, offset };
    store.set(countyId, badge);
    return badge;
  }

  private removeBadge(store: Map<number, ProgressBadge>, countyId: number): void {
    const badge = store.get(countyId);
    if (!badge) return;
    badge.group.destroy({ children: true });
    store.delete(countyId);
  }

  /** Keeps every marker a stable on-screen size and drives their animations. */
  update(viewportScale: number, deltaMS = 16): void {
    this.scale = viewportScale;
    this.size = Math.min(MAX_WORLD, Math.max(MIN_WORLD, ICON_SCREEN_SIZE / viewportScale));

    for (const store of [this.settlements, this.castles, this.armies, this.settlers]) {
      for (const marker of store.values()) {
        if (marker.animFromX !== undefined && marker.animFromY !== undefined) {
          marker.animElapsedMS = (marker.animElapsedMS ?? 0) + deltaMS;
          const t = Math.min(1, marker.animElapsedMS / MOVE_GLIDE_MS);
          const eased = easeOutQuad(t);
          marker.group.position.set(
            marker.animFromX + (marker.x - marker.animFromX) * eased,
            marker.animFromY + (marker.y - marker.animFromY) * eased,
          );
          if (t >= 1) {
            marker.animFromX = undefined;
            marker.animFromY = undefined;
          }
        }

        marker.icon.width = this.size;
        marker.icon.height = this.size / BOX_HEIGHT_FRACTION;
        if (marker.label) {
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
      marker.label.scale.set((this.size * 0.34) / LABEL_BASE_FONT);
      marker.label.position.set(0, top - height * 0.4);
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

    for (const store of [this.sieges, this.musters, this.settlerTraining, this.improvements, this.monuments, this.buildings]) {
      for (const badge of store.values()) {
        const width = this.size * 1.1;
        const height = this.size * 0.14;
        const top = this.size * badge.offset;
        badge.bar
          .clear()
          .roundRect(-width / 2, top, width, height, height / 2)
          .fill({ color: 0x1a0d06, alpha: 0.75 })
          .roundRect(-width / 2, top, width * Math.min(1, Math.max(0, badge.progress)), height, height / 2)
          .fill({ color: badge.color, alpha: 0.95 });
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
