import { Container, Sprite, Text, type Texture } from 'pixi.js';
import type { CountyMap } from '../../sim/realm/CountyMap';
import { CountyResource } from '../../sim/realm/CountyMap';
import type { ImprovementKind } from '../../sim/realm/Realm';
import type { MapArtTextures } from '../mapArt';

const RESOURCE_ICON: Record<CountyResource, string> = {
  wheat: '🌾',
};

/** What a Worker's improvement looks like once it's finished — see `buildImprovement` in RealmSimulation.ts. */
const IMPROVEMENT_ICON: Record<ImprovementKind, string> = {
  farm: '🚜',
  mine: '⛏️',
  lumber: '🪵',
};

const BASE_FONT = 24;
// A fixed size in world units — it scales with the map like the terrain and
// county borders do, the same size relative to the territory at any zoom,
// rather than ballooning to a constant screen size the way a unit marker
// does.
const WORLD_SIZE = 3.4;

/** The drawn marker when its art loaded, or the emoji it stands in for — standing still, the way land does. */
function makeGlyph(container: Container, icon: string, x: number, y: number, art?: Texture): Sprite | Text {
  const node = art ? new Sprite(art) : new Text({ text: icon, style: { fontSize: BASE_FONT } });
  node.anchor.set(0.5, 0.5);
  node.scale.set(art ? WORLD_SIZE / art.width : WORLD_SIZE / BASE_FONT);
  node.position.set(x, y);
  container.addChild(node);
  return node;
}

/**
 * Ground features: the natural resource a county's map data marks it with,
 * and a Worker's own Farm or Mine once raised there (added and removed as
 * the game plays out — see `rural-changed` in RealmSession.ts). A village
 * founded on the land builds over both, so they're cleared then too.
 */
export class ResourceLayer {
  readonly container = new Container();
  private readonly resources = new Map<number, Sprite | Text>();
  private readonly improvements = new Map<number, Sprite | Text>();
  private readonly art: MapArtTextures;

  constructor(map: CountyMap, art: MapArtTextures = {}) {
    this.container.eventMode = 'none';
    this.art = art;

    for (const county of map.counties) {
      if (!county.resource) continue;
      const icon = RESOURCE_ICON[county.resource];
      if (!icon) continue;

      const seat = county.seatTile;
      const x = (seat % map.width) + 0.5;
      const y = Math.floor(seat / map.width) + 0.5;
      this.resources.set(county.id, makeGlyph(this.container, icon, x, y, art[county.resource]));
    }
  }

  /** The land's own resource is gone — built over by a settlement. */
  clearResource(countyId: number): void {
    this.resources.get(countyId)?.destroy();
    this.resources.delete(countyId);
  }

  /** A Worker's Farm or Mine, finished at this county's seat. Replacing one with the other swaps the glyph outright. */
  setImprovement(countyId: number, x: number, y: number, kind: ImprovementKind): void {
    this.clearImprovement(countyId);
    // Offset from the seat itself, which a settlement marker (or the
    // county's own name label) may later also want to stand on.
    this.improvements.set(countyId, makeGlyph(this.container, IMPROVEMENT_ICON[kind], x + 1.1, y - 0.9, this.art[kind]));
  }

  clearImprovement(countyId: number): void {
    this.improvements.get(countyId)?.destroy();
    this.improvements.delete(countyId);
  }
}
