import type { UnitType } from '../sim/realm/UnitTypes';

/**
 * Where the game's drawn art lives under /public/art — see art-source/ for
 * the original files these were cut from. Plain URLs, served as-is, under
 * whatever base path the game is deployed at.
 */
const art = (path: string) => `${import.meta.env.BASE_URL}art/${path}`;

export const STAT_ICON = {
  gold: art('ui/icons/gold.svg'),
  iron: art('ui/icons/iron.svg'),
  subjects: art('ui/icons/subjects.svg'),
  counties: art('ui/icons/counties.svg'),
  field: art('ui/icons/field.svg'),
  levy: art('ui/icons/levy.svg'),
} as const;

export const UNIT_ICON: Record<UnitType | 'settlers' | 'worker', string> = {
  infantry: art('ui/units/infantry.svg'),
  archers: art('ui/units/archers.svg'),
  cavalry: art('ui/units/cavalry.svg'),
  siege: art('ui/units/siege.svg'),
  settlers: art('ui/units/settlers.svg'),
  worker: art('ui/units/worker.svg'),
};

/** Pixel-art markers drawn on the map itself, at nearest-neighbour scale. */
export const MAP_ART = {
  wheat: art('map/wheat.png'),
  farm: art('map/farm.png'),
  mine: art('map/mine.png'),
  // Not drawn yet — until it is, `mapArt.ts` paints a log pile in code.
  lumber: art('map/lumber.png'),
  battle: art('map/battle.png'),
} as const;
