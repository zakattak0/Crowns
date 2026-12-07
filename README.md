# Crowns

A single-player, browser-based medieval strategy game. You take one county,
raise a village in it, and try to make a kingdom out of the result — in
pausable real time, against rival crowns who play by exactly the same rules
you do.

## Running it

```bash
npm install
npm run build-maps   # required once -- compiles the maps and carves them into counties
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Typecheck + production build into `dist/` (static files; host anywhere — set `base` in `vite.config.ts` if served from a subpath) |
| `npm test` | Unit tests (Vitest) |
| `npm run lint` | Lint (oxlint) |
| `npm run build-maps` | Recompile the maps and their counties |
| `npm run balance-probe` | Play AI-only games and print the averages (see [Balance probe](#balance-probe)) |

## Playing

1. **Choose a map and your realm.** Europe, the United States or Japan, in three
   sizes, then your realm's name, banner colour and how many rival crowns.
2. **Choose your seat.** Click any county (mountains excepted — see
   [Terrain](#terrain)). It becomes yours, with a **village** of 500 people
   and 250 gold. Rivals are seated at the same moment, each with about the
   same open land within reach. The game starts paused.
3. **Govern.** Selecting a county opens its panel. In your own lands you can
   raise a village to a **town** and a town to a **city**, raise buildings and
   **wonders**, build a **castle**, train settlers and workers, or summon the
   levy.
4. **Muster.** An army is people who have stopped farming: the levy comes out
   of your settlements' population, costs gold to call up, and costs gold
   every month it stays in the field. Choose how many men, and how many of
   them are Cavalry or Catapults where the settlement can raise those (see
   [Unit types](#unit-types)) — then wait, because they have to gather.
5. **March.** **Click an army** to pick it up, then **right-click** where you
   want it. It finds its own road and draws it, dashed, with the destination
   ringed; hovering shows the road before you commit. Armies cross water only
   at the **straits** drawn on the map and never enter a **mountain** county.
   Marching into unclaimed open land claims it.
6. **Make war.** You cannot march into another crown's land until you declare
   war on them, from the panel of any county they hold.
7. **Win.** Hold 30% of the map's open land, outlast every rival, or hold
   the most land when the reign's 150 months run out (see
   [Winning](#winning)).

New players can take the **tutorial** from the start screen: a guided first
reign on small Europe that asks for one thing at a time — raise an army,
march it into open land to claim it, then train a settler and found a second
village — outlines exactly where on screen to do each, and moves on as soon
as it's done. It's offered prominently until it has been played or skipped once.

A **debug mode** (the backtick key, or a checkbox in the pause menu) lifts fog
of war and adds gold and iron grants to the pause menu, for testing. It exists
only in the dev server (`npm run dev`); production builds leave it out.

### Time

Play is real time with pause. **Space** pauses and resumes; **1**, **2** and
**3** set the speed: 1×, 2× and 5×. At 1× a game month takes 15 seconds, so a
march leg or a battle can be watched and answered; 5× (a month in 3 seconds)
is for the quiet stretches. A 150-month match runs about 35–40 minutes at 1×.
Orders take effect the instant you give them, paused or not.
A month is 36 simulation ticks — about how long one march leg takes. Rival
crowns decide their orders once a month, at the month's end.

### Counties

Territory is owned by the **county**, never by the pixel. A map is carved
offline into a few hundred counties of broadly similar size — Europe at Normal size
has 276 — by growing a Voronoi partition over land with multi-source BFS and
then relaxing it so the sizes even out. Growing them by BFS is what keeps
every county a single connected blob rather than a scatter of tiles.

Each county knows its seat (where its settlement stands), its size, whether it
touches the sea, which counties border it, and its terrain. Adjacency is the
core of the movement rule: an army marches from a county to one that touches
it, one across a strait, or one across a mountain pass.

### Terrain

Every county is **Plains**, **Highland**, or **Mountain**, decided by the
actual mix of tiles underneath it, with real mountain ranges — the Alps, the
Pyrenees, the Carpathians, and others — biasing where the rugged ground
falls. A few counties also sit on real farmland (the Po Valley, the Paris
Basin, East Anglia, and others), marked with a wheat icon: a Worker can raise
a **Farm** there.

Highland slows a march to **1.5×** the ordinary time and feeds fewer men (see
[Supply](#supply)). Mountain is a wall, not a slow road: no army or settler
may ever enter one, found a settlement there, or start a game there. Wherever
a mountain range would otherwise cut the map in two, a **pass** is carved
automatically: a direct link between the two counties on either side, so the
range narrows the map instead of dividing it.

### Straits

Some counties are close enough across water to be worth rowing between, and
those crossings are drawn on the map as **dotted lines running shore to shore**.
They are found offline, not hand-placed: any two coastal counties whose shores
lie within about eleven tiles of each other, with open water the whole way
between and no road already joining them, become a crossing. Shortest first,
and no county gets more than three, so a shredded coastline doesn't sprout a
dozen ferries.

On Europe that finds the crossings you would expect -- Messina at 22km, the
Oresund at 21km, Gibraltar at 28km, Corsica to Sardinia at 28km, Dover to
Calais at 44km, the North Channel between Ireland and Scotland at 79km.

Anything still cut off afterwards gets one lifeline to the mainland however far
it has to stretch, because an island nothing can reach is a dead seat: whoever
starts there could never leave and nobody could ever come for them. Europe goes
from **eleven separate landmasses by road to one connected world**.

Ferrying a host over takes close to twice as long as marching the same step, so
a strait is a real obstacle rather than another road -- and a shore facing a
hostile crossing counts as a frontier, worth walling.

### Resources

A crown banks two things: **Gold**, taxed from its settlements and spent on
almost everything; and **Iron**, a mined strategic material only Cavalry and
Catapults need. Its **people** are the third resource: they pay the taxes
and they are the levy. There is no research and no tech tree — what a
settlement can do depends on its size.

Keeping men under arms costs gold every month, and each man costs more the
bigger your armies already are, so gold buys a great realm somewhat more men,
not vastly more.

### Settlements

| Tier | Holds | To raise | Opens |
| --- | --- | --- | --- |
| Village | 900 | founded by a Settler | Granary, Infantry, Archers, the Great Ziggurat |
| Town | 2,600 | 220g, 3 months | Marketplace, Workshop, Cavalry, the Colossus |
| City | 7,000 | 640g, 5 months | Walls, Catapults, the Grand Cathedral, the Royal Armory |

Population grows toward the tier's ceiling and then stalls until you raise the
settlement, which it must be nearly full to do. Each Town or City you already
hold makes the next one **50% dearer**; the button shows the real price.

Buildings are raised by the settlement itself, for gold alone:

| Building | Needs | Effect |
| --- | --- | --- |
| Granary | Village | Faster growth, room for 25% more people |
| Marketplace | Town | +30% tax here |
| Workshop | Town | +50% Production here; lets a Town muster Catapults |
| Walls | City | A siege wears the garrison down 40% slower |

### Settlers & Workers

Trained in a settlement: paid for and drawn from the population up front,
appearing once training finishes. A **Settler** (120g, 60 people) walks to
open land — unclaimed or your own, with open land between it and any other
settlement — and is spent founding a village there. A **Worker** (90g, 40
people) improves open land: a **Farm** on wheat (more income), a **Mine** in
highland (more iron), a **Lumber Yard** elsewhere (more Production for a
settlement next door). A Worker is also what raises a **castle**, and is spent
doing it. An enemy army that catches your settlers or workers takes them.

### Unit types

| Unit | Mustered in | Cost per man | Good at |
| --- | --- | --- | --- |
| Infantry | any settlement | 0.16g | the baseline |
| Archers | any settlement | 0.16g | holding a fight; decent against walls |
| Cavalry | a Town or bigger | 0.6g + 0.3 iron | fast, strong in the field, poor at sieges |
| Catapults | a City, or a Town with a Workshop | 2.5g + 1.5 iron | breaking castles; weak and slow otherwise |

It is the settlement doing the mustering that counts, so where you call your
men up is part of the choice. A battle is decided by each side's effective
strength — composition weighted by what each type is worth — though the
numbers shown and the men lost are always real counts.

### Wonders

Four wonders, each raised only once in the whole world, for gold alone:

| Wonder | Needs | Cost | Bonus, forever |
| --- | --- | --- | --- |
| The Great Ziggurat | Village | 500g | +25% gold |
| The Colossus | Town | 1,000g | +30% iron |
| The Grand Cathedral | City | 1,800g | +40% castle garrisons |
| The Royal Armory | City | 2,400g | +15% strength in every battle |

The gold is spent up front. If another crown finishes the same wonder first,
the work comes to nothing.

### Armies

Men are called up in a settlement and **gather there before they are an
army**; a great host gathers more slowly than a warband. Up to **three** of
your hosts may stand together in a county before the smallest fold into the
others. **Dividing** a host in its panel leaves a garrison behind.

An army that marches into **unclaimed open land claims it** on arrival, at a
small cost in men, so the map fills in behind your marches. A rival's land
has to be occupied (see [War](#war)).

### Supply

Each county feeds only so many of your men: 1,000 anywhere, plus 600, 1,500
or 3,000 where your own village, town or city stands. Highland feeds 30%
fewer and foreign land 20% fewer. All your hosts in a county share the limit,
and men over it are lost to hunger at 3% of the excess a month. One vast
stack starves on campaign; several hosts on several roads do not. The county
and army panels show the limit.

### Castles

A castle costs 260g and a Worker, and stands a garrison of 220 (more with the
Grand Cathedral). It costs gold every month to hold, but an enemy has to
break it before the county falls.

### War

- **A battle**, when crowns at war have men in the same county. Casualties
  are what the *other* side can inflict — and only so many men can come to
  grips at once (at most twice the enemy's strength), so a vast host grinds a
  small one down rather than wiping it out in a morning. Marching away from a
  fight costs men.
- **On the road:** hostile armies marching toward each other meet on the
  road and fight there; the winner carries on its march.
- **A siege**, when a castle still stands: 3 months, less if the garrison is
  worn down first. Catapults cut the clock by up to half — fully, with one
  crew per defender.
- **An occupation**, when nothing stands in the way: 1 month for open land,
  2, 3 or 4 for a village, town or city.

Taking a crown's last settlement hands you all the land it still holds.

### Holding what you take

Past 20 counties a realm is spread thin. Its settlements answer a call-up
with fewer men (half as many at 80 counties), and land taken from another
crown stays **restless** for 3 years: unguarded, it may rise and go back to
the crown it was taken from, more readily the bigger the holder. Ninety men
standing in it, or a manned castle, keep it quiet.

### Peace

Peace is **offered, never imposed**. Neither crown may treat until a war has
run 12 months, and a crown that is refused must wait 6 months to ask again.
A treaty holds for 50 months.

### Winning

- **Domination:** hold 30% of the map's open (non-mountain) counties.
- **Last crown standing.**
- **The end of the reign:** a reign lasts 150 months (about 37 minutes at
  1×). When it runs out, the crown holding the most land wins. The months
  left are shown under the date, and every crown is warned at two years,
  one year and three months, with who leads.

A third win, the **Coronation** (hold a City for 40 months while every other
crown is told and turns on you; only one in the world at a time), is built
but switched off: `CORONATION_ENABLED` in `src/sim/realm/Victory.ts`.

### Fog of war

You can see your own territory, a couple of counties beyond its border, and
a couple around every army and settler in the field. Mountains can be seen
but not seen past. It is purely visual: the simulation always knows the whole
map.

### Rival crowns

Every rival plays by exactly the same rules you do; there is no separate AI
path. Each has its own temperament (how aggressive, how cautious, how fond of
walls). They settle, push for a first Town and City because those open
Cavalry and Catapults, raise buildings and wonders from a real surplus, size
their hosts by what they can afford to keep, hold a fight they are in and
fall back from one they are plainly losing, split a great host before a
campaign so it stays within supply, declare war with an edge and sue for
peace when beaten.

## Architecture

```
src/sim/realm/   the simulation -- counties, settlements, armies, war, supply,
                 unrest, victory, the rival AI
src/sim/         shared primitives: seeded RNG, tile grid, diplomacy
src/worker/      hosts the simulation in a Web Worker; Zod-validated messages
src/render/      PixiJS map, county fills, fog of war, animated markers
src/ui/          React HUD, the county and army panels, the menus
src/dev/         probes: AI-only games for balance, never shipped
map-pipeline/    offline Natural Earth -> tiles -> counties (Node, not shipped)
```

The simulation is deterministic (seeded RNG, no `Date.now()`/`Math.random()`)
and runs off the main thread. `RealmState.setOwner` is the sole authority on
who holds a county. Roads are found by Dijkstra over the county graph
(`CountyPath.ts`), each leg costing its real time, and the renderer runs the
same function to draw a pending order, so the preview cannot disagree with
the simulation.

### Balance probe

`npm run balance-probe` plays whole AI-only games and prints the averages:
match length and how each was won, wars, risings, settlement tiers, unit
types raised, gold banked over time.

```bash
npm run balance-probe -- --seeds 99,7,1234,42,2026,555,11,23,314,808,1999,4242 --save before.json
npm run balance-probe -- --seeds 99,7,1234,42,2026,555,11,23,314,808,1999,4242 --compare before.json
```

## Maps

Europe, the United States and Japan, each in three sizes (`europe-s/-m/-l`,
`usa-s/-m/-l`, `japan-s/-m/-l`): 167, 276 and 460 counties on Europe, 162,
266 and 445 on Japan, whose coast is traced from Natural Earth's finer
1:10m outline. On Japan the counties carry Japanese place names and
the rival crowns are clans. The `europe`, `world`
and `australia` tile maps are left over from an earlier version of the game
and are not playable.

## Not implemented

Sound, saving and loading, naval movement (armies cross water
only at straits), and alliances or trade between crowns.

## Credits

- Counties are named after the real place nearest their seat — not a
  plausible invention — using [GeoNames](https://www.geonames.org/)' place
  data, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Coastlines and country borders are traced from
  [Natural Earth](https://www.naturalearthdata.com/) (public domain).
- UI polish guidance uses [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). A copy lives in `.claude/skills/unslop`.
