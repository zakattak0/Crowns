/**
 * What the start screen offers: each map in three sizes — the same geography
 * carved into bigger or smaller counties (see `map-pipeline/compile-map.ts`)
 * — and how many rival crowns each size has room for.
 */
export type MapSize = 'small' | 'normal' | 'large';

export interface MapSizeOption {
  size: MapSize;
  label: string;
  mapId: string;
  counties: number;
}

export interface MapFamily {
  id: string;
  name: string;
  blurb: string;
  sizes: MapSizeOption[];
}

export const MAP_FAMILIES: MapFamily[] = [
  {
    id: 'europe',
    name: 'Europe',
    blurb: 'The crowded heart of Europe, from Iberia to Poland. Tight borders and narrow seas.',
    sizes: [
      { size: 'small', label: 'Small', mapId: 'europe-s', counties: 167 },
      { size: 'normal', label: 'Normal', mapId: 'europe-m', counties: 276 },
      { size: 'large', label: 'Large', mapId: 'europe-l', counties: 460 },
    ],
  },
  {
    id: 'usa',
    name: 'United States',
    blurb: 'The lower 48, coast to coast. Canada and Mexico frame the board but cannot be entered.',
    sizes: [
      { size: 'small', label: 'Small', mapId: 'usa-s', counties: 166 },
      { size: 'normal', label: 'Normal', mapId: 'usa-m', counties: 274 },
      { size: 'large', label: 'Large', mapId: 'usa-l', counties: 457 },
    ],
  },
  {
    id: 'japan',
    name: 'Japan',
    blurb: 'The home islands, Kyushu to Hokkaido. Narrow straits, mountain spines and crowded rice plains.',
    sizes: [
      { size: 'small', label: 'Small', mapId: 'japan-s', counties: 161 },
      { size: 'normal', label: 'Normal', mapId: 'japan-m', counties: 266 },
      { size: 'large', label: 'Large', mapId: 'japan-l', counties: 443 },
    ],
  },
];

/** How many rival crowns each size makes room for, and how many it starts with. */
export const RIVALS_BY_SIZE: Record<MapSize, { min: number; max: number; default: number }> = {
  small: { min: 1, max: 10, default: 3 },
  normal: { min: 4, max: 14, default: 5 },
  // Large maps have ~1.7× Normal's counties, so this keeps land per crown
  // about the same at the top end.
  large: { min: 6, max: 20, default: 10 },
};

/** The most rival crowns any map size allows — what the colour and name lists must stretch to. */
export const MAX_RIVALS = Math.max(...Object.values(RIVALS_BY_SIZE).map((range) => range.max));

/**
 * Banner colours a crown may fly — heraldic and saturated, so any two tell
 * apart on the map. The player picks one; rivals are dealt the rest.
 */
export const BANNER_COLORS: Array<{ name: string; color: number }> = [
  { name: 'Gold', color: 0xf2c14e },
  { name: 'Crimson', color: 0xc0453a },
  { name: 'Royal blue', color: 0x4a72b8 },
  { name: 'Green', color: 0x4f9d5d },
  { name: 'Purple', color: 0x8f5bb5 },
  { name: 'Orange', color: 0xd07c2a },
  { name: 'Teal', color: 0x3f9ea8 },
  { name: 'Rose', color: 0xb5486f },
  { name: 'Umber', color: 0x7a6a4f },
  { name: 'Plum', color: 0x9c3f8c },
  { name: 'Olive', color: 0x5f8c3a },
  { name: 'Rust', color: 0xa8562c },
];

/**
 * Further colours rivals are dealt once the player's choices run out — only
 * the biggest games get this far. Each kept clear of the banner colours
 * above and of each other, darker or lighter rather than another near-match.
 */
export const EXTRA_RIVAL_COLORS: number[] = [
  0x2f4a7a, // navy
  0x2e6b3f, // forest
  0x7a2e35, // maroon
  0x7fb3d5, // sky
  0x9cc04a, // lime
  0xe0a070, // peach
  0xb39ddb, // lavender
  0x6b7b8c, // slate
  0xd9cfb4, // ivory
];
