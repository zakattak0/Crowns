import { Assets, Texture } from 'pixi.js';
import { MAP_ART } from '../ui/art';

export type MapArtTextures = Partial<Record<keyof typeof MAP_ART, Texture>>;

/**
 * Loads the pixel-art map markers, scaled nearest-neighbour so they stay
 * crisp at any zoom like the rest of the map. A file that fails to load is
 * simply left out — every layer that uses these falls back to what it drew
 * before the art existed.
 */
export async function loadMapArt(): Promise<MapArtTextures> {
  const entries = await Promise.all(
    (Object.entries(MAP_ART) as Array<[keyof typeof MAP_ART, string]>).map(async ([key, url]) => {
      try {
        const texture = await Assets.load<Texture>(url);
        texture.source.scaleMode = 'nearest';
        return [key, texture] as const;
      } catch {
        return [key, undefined] as const;
      }
    }),
  );
  const art = Object.fromEntries(entries.filter(([, texture]) => texture)) as MapArtTextures;
  art.lumber ??= drawnLumberYard();
  return art;
}

/**
 * A Lumber Yard marker drawn in code, in the same 32×32 pixel style as the
 * hand-made ones — a stack of cut logs and an axe in the block — used until
 * there's a `public/art/map/lumber.png` to load instead.
 */
function drawnLumberYard(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d')!;
  const px = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  const bark = '#6b4a2b';
  const barkDark = '#4a3220';
  const cut = '#d9b77a';
  const ring = '#a8834e';

  // Three logs below, two on top: bark sides, pale cut ends with a ring.
  const logs: Array<[number, number]> = [
    [4, 18], [13, 18], [22, 18],
    [8, 10], [17, 10],
  ];
  for (const [x, y] of logs) {
    px(x, y + 1, 7, 6, bark);
    px(x + 1, y, 5, 8, bark);
    px(x, y + 6, 7, 1, barkDark);
    px(x + 2, y + 2, 3, 4, cut);
    px(x + 3, y + 3, 1, 2, ring);
  }
  // Chopping block and axe, to the right.
  px(26, 27, 5, 3, barkDark);
  px(28, 14, 1, 13, '#8a7a5c');
  px(26, 13, 3, 3, '#9aa0a8');
  // Ground line.
  px(2, 28, 24, 2, '#5a4a32');

  const texture = Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return texture;
}
