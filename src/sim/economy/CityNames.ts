/**
 * Real city names, so a rival's territory reads like a map of somewhere
 * rather than "Poland I, Poland II, Poland III". Deliberately spread across
 * the world -- the maps are, too.
 */
const CITY_NAMES = [
  'Aleppo', 'Almaty', 'Antwerp', 'Asunción', 'Auckland', 'Bergen', 'Bilbao', 'Bologna',
  'Bratislava', 'Brisbane', 'Bursa', 'Cádiz', 'Cartagena', 'Chengdu', 'Cluj', 'Coimbra',
  'Cork', 'Cusco', 'Dakar', 'Dalian', 'Darwin', 'Donetsk', 'Dresden', 'Dunedin',
  'Durban', 'Esfahan', 'Faro', 'Fes', 'Galway', 'Gdańsk', 'Ghent', 'Gothenburg',
  'Graz', 'Grenoble', 'Haifa', 'Halifax', 'Hobart', 'Innsbruck', 'Iquitos', 'Izmir',
  'Kandy', 'Kaunas', 'Kazan', 'Kobe', 'Kosice', 'Kumasi', 'Leipzig', 'León',
  'Liège', 'Lviv', 'Maastricht', 'Málaga', 'Mandalay', 'Maribor', 'Medan', 'Mendoza',
  'Merida', 'Mombasa', 'Montpellier', 'Mostar', 'Nagoya', 'Nantes', 'Naples', 'Nis',
  'Odesa', 'Oporto', 'Oran', 'Osijek', 'Ostrava', 'Padua', 'Palermo', 'Perugia',
  'Pescara', 'Plovdiv', 'Poznań', 'Pusan', 'Rennes', 'Rijeka', 'Rosario', 'Rostov',
  'Salta', 'Salzburg', 'Sapporo', 'Sarajevo', 'Sevilla', 'Sfax', 'Shiraz', 'Sibiu',
  'Split', 'Stavanger', 'Surabaya', 'Szeged', 'Tampere', 'Tangier', 'Tartu', 'Thessaloniki',
  'Timisoara', 'Toulouse', 'Trieste', 'Tromsø', 'Turku', 'Utrecht', 'Valencia', 'Valparaíso',
  'Varna', 'Verona', 'Vigo', 'Vilnius', 'Wrocław', 'Xi’an', 'Yogyakarta', 'Zagreb',
];

/**
 * Picks a city name that the owner isn't already using. Deterministic in the
 * tile and player, so a replayed game names its cities identically -- the
 * simulation can't reach for Math.random.
 */
export function pickCityName(playerId: number, tile: number, taken: ReadonlySet<string>): string {
  let hash = Math.imul(tile ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(playerId + 1, 0x27d4eb2d);
  hash = (hash ^ (hash >>> 15)) >>> 0;
  const start = hash % CITY_NAMES.length;

  for (let i = 0; i < CITY_NAMES.length; i++) {
    const name = CITY_NAMES[(start + i) % CITY_NAMES.length];
    if (!taken.has(name)) return name;
  }
  // Every name in use: fall back to a numbered variant rather than a duplicate.
  return `${CITY_NAMES[start]} ${Math.floor(taken.size / CITY_NAMES.length) + 1}`;
}
