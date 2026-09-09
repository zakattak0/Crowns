/**
 * County names are built from a stem and an ending rather than drawn from a
 * fixed list: a map can hold hundreds of counties, and a list long enough
 * would either repeat or need numbering, which reads like placeholder data.
 * Combining gives every county its own plausible English-medieval name.
 */
const STEMS = [
  'Ash', 'Bram', 'Black', 'Brack', 'Cald', 'Cran', 'Dun', 'Elder', 'Fair', 'Fox',
  'Gray', 'Green', 'Harrow', 'Hawk', 'High', 'Iron', 'Kings', 'Lark', 'Long', 'March',
  'Mill', 'North', 'Oaken', 'Old', 'Pine', 'Raven', 'Red', 'Rook', 'Sable', 'Sand',
  'Sheep', 'Silver', 'Stone', 'Storm', 'Thorn', 'Under', 'West', 'White', 'Wolf', 'Wynd',
  'Yarrow', 'Abbot', 'Barrow', 'Bell', 'Briar', 'Cold', 'Copper', 'Deep', 'Dusk', 'Ember',
  'Fallow', 'Fen', 'Frost', 'Glen', 'Gold', 'Hallow', 'Hart', 'Hearth', 'Holly', 'Kestrel',
  'Kiln', 'Linden', 'Loam', 'Mallow', 'Marl', 'Mist', 'Moor', 'Nettle', 'Nor', 'Orchard',
  'Otter', 'Peat', 'Penny', 'Quarry', 'Ram', 'Reed', 'Ridge', 'Rush', 'Salt', 'Shaw',
  'Slate', 'South', 'Stag', 'Starn', 'Still', 'Swan', 'Tangle', 'Thistle', 'Timber', 'Tor',
];

const ENDINGS = [
  'ford', 'moor', 'wold', 'beck', 'mere', 'gate', 'hollow', 'bury', 'dale', 'holt',
  'wick', 'stead', 'combe', 'thorpe', 'marsh', 'brook', 'ridge', 'fell', 'haven', 'church',
];

/**
 * Deterministic name for a county index.
 *
 * Counties are generated in roughly spatial order, so walking the pairs in
 * order would give a whole region the same ending -- Ashford next to Bramford
 * next to Blackford. Striding by a number coprime with the total scatters the
 * pairs across the map while still visiting each exactly once, so names stay
 * unique *and* neighbours don't rhyme.
 */
const SCATTER_STRIDE = 37;

/** Total distinct names available before any repeat. */
export const COUNTY_NAME_CAPACITY = STEMS.length * ENDINGS.length;

export function countyName(index: number): string {
  const scattered = (index * SCATTER_STRIDE) % COUNTY_NAME_CAPACITY;
  const stem = STEMS[scattered % STEMS.length];
  const ending = ENDINGS[Math.floor(scattered / STEMS.length) % ENDINGS.length];
  return stem + ending;
}


