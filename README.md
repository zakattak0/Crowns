# Crowns

A single-player, browser-based medieval strategy game. You take one county,
raise a village in it, and try to make a kingdom out of the result — turn by
turn, against rival crowns who play by exactly the same rules you do.

## Running it

```bash
npm install
npm run build-maps   # required once -- compiles the maps and carves them into counties
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server |
| `npm run build` | Typecheck + production build |
| `npm test` | Unit tests (Vitest) |
| `npm run lint` | Lint (oxlint) |
| `npm run build-maps` | Recompile the maps and their counties |

## Playing

1. **Choose your seat.** Click any county (mountains excepted — see
   [Terrain](#terrain)). It becomes yours, with a **village** already standing
   in it, and every rival's starting village appears at the same moment —
   nothing waits for a turn to end before it's shown.
2. **Govern.** Selecting a county opens its panel. In your own lands you can
   found a village on empty ground (a settler has to be standing on it first —
   see [Settlers & Workers](#settlers--workers)), raise a village to a **town**
   and a town to a **city**, build a **castle**, raise a **wonder** (see
   [Monuments](#monuments)), or summon the levy.
3. **Research.** A chip in the top banner names your crown's era and what it's
   researching. Pick a tech every turn you can — Research accumulates whether
   you've chosen a target or not, and goes to waste if you haven't. A warning
   appears above the End Turn button, and ending a turn with nothing chosen
   asks you to confirm it.
4. **Muster.** An army is people who have stopped farming: the levy comes out
   of your settlements' population, costs gold to call up, and costs more gold
   every turn it stays in the field. Choose how many men to raise and how to
   split them across unit types (see [Unit types](#unit-types)) — then wait,
   because they have to gather in from the villages.
5. **March.** **Click an army** on the map to pick it up — clicking anywhere in
   the county it stands in works too, so you never have to hunt for a marker —
   then **right-click** wherever you want it. It finds its own road and draws
   it immediately, dashed, with the destination ringed; hovering shows the
   road before you commit to it. Clicking a county with several of your hosts
   cycles through them (up to three may stand together before they fold down
   into fewer, larger hosts). Armies cross water only at the **straits** drawn
   on the map and never enter a **mountain** county at all, so a route with
   neither answers with *"no road leads there"* however close it looks.
6. **End the turn.** Nothing the world does happens until you do — orders you
   give take effect the instant you give them, but armies only march, sieges
   only grind on, and settlements only grow once you press **End Turn**.
7. **Make war.** You cannot march into another crown's land until you declare
   war on them, from the panel of any county they hold. A war you start is
   yours to end: nobody can call it off without your agreement.
8. **Win.** Hold the greater part of the map, or outlast every rival.

A **debug mode** (the backtick key, or a checkbox in the pause menu) lifts fog
of war and lets you inspect the whole map freely, for testing.

### Counties

Territory is owned by the **county**, never by the pixel. A map is carved
offline into a few hundred counties of broadly similar size — Europe (Small)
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
actually falls. A few counties also sit on real farmland (the Po Valley, the
Paris Basin, East Anglia, and others), marked with a wheat icon: **+30%**
population growth.

Highland slows a march to **1.5×** the ordinary time. Mountain is a wall, not
a slow road: no army or settler may ever enter one, found a settlement there,
or start a game there. Making a whole county impassable risks the same thing
sea gaps once did — a region walled off from the rest of the map for good —
so wherever a mountain range would otherwise cut the map in two, a **pass** is
carved automatically: a direct link between the two counties on either side,
bypassing the mountain itself, so the range narrows the map instead of
dividing it. The mountain county stays genuinely unenterable either way.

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

### Turns

Play is turn-based. Orders — founding, mustering, marching, research, building
— take effect the instant you give them, which is also the instant you're told
about it; nothing waits for a tick to confirm it happened. Pressing **End
Turn** is what advances the world itself: 36 ticks resolve at once, which is
roughly how long a march leg takes, so most orders play out over about a
turn. An unwalled county falls to occupation after about **two turns** held
down; breaking a castle's walls under siege takes roughly four.

Every rival crown decides its own orders partway through the same batch of
ticks your turn resolves, so ending a turn is "everyone acts, then you see the
result" rather than a separate AI phase.

### Resources

A crown banks three things: **Gold**, taxed from its settlements and spent on
everything from founding a village to raising a wonder; **Research**, spent on
the tech tree; and **Iron**, a mined strategic material only Cavalry and Siege
Engines need to be armed with at all. There is deliberately no shelf of
building materials — every building runs on gold alone, so Research and Iron
stay the answer to "what makes one army different to raise," not one more
thing to budget for every village.

### Settlements

| Tier | Holds | Pays | To raise |
| --- | --- | --- | --- |
| Village | 900 | lowest tax per head | founded — see below |
| Town | 2,600 | better | 220g |
| City | 7,000 | best | 640g |

Population grows on a logistic curve toward the tier's ceiling, so a settlement
fills up and then stalls until you raise it — faster still on ground the map
marks as fertile farmland. Bigger settlements are richer *per head* as well as
larger, and furnish a bigger levy.

Founding a village gets **dearer with every settlement you already administer**
— conquered ones included. The first costs 140g and the tenth well over a
thousand, so a wide realm cannot simply paper the map in villages, and raising
the settlements you have becomes a real alternative to founding more. Founding
also always needs a **Settler** physically standing on the ground, whether it's
unclaimed or already yours — gold alone was never enough.

### Settlers & Workers

Trained in a settlement, the same way a levy is raised: paid for and drawn
from the population up front, only actually appearing once training finishes.
A **Settler** walks to wherever you send it and is spent the moment it founds
a village there. A **Worker** is never spent — it raises a county's own
Production permanently (+50%) over several turns, then is free to walk off and
improve somewhere else.

### Unit types

A levy need not be plain Infantry. Four types, each strong somewhere and weak
somewhere else:

- **Infantry** — the baseline; free beyond the ordinary gold-and-population
  cost of a levy.
- **Cavalry** — marches fast and hits hard in the open field, but is nearly
  useless breaking a siege, and needs Iron to arm. Unlocked by researching
  Animal Husbandry.
- **Archers** — hold their own in a fight better than plain foot and are
  decent at forcing a wall — the other type that costs nothing beyond gold.
- **Siege Engines** — the only real answer to a castle's walls, but fragile in
  the open field, slow the whole host down to their pace, and the most
  Iron-hungry type to raise. Unlocked by researching Siege Craft.

A battle is decided by each side's effective strength — composition weighted
by what each type is actually worth — not raw head count, though the numbers
shown and the men actually lost are always real counts.

### Technology & eras

Each crown researches independently, racing through four eras — **Ancient**,
**Classical**, **Medieval**, **Renaissance** — on its own clock. There is one
research track at a time: the Research stockpile itself is the progress bar
for whatever tech is currently chosen, and an era turns over automatically
once every tech in it is researched. A tech's effect is a flat, composable
bonus — more gold, more research, a unit type unlocked, a combat edge, a
bigger castle garrison, cheaper upkeep — so a new tech is never a special case
bolted onto the rules elsewhere.

A crown deep into the Renaissance while a neighbor is still Classical is the
whole point: falling behind in the tech race is a real, visible risk.

### Monuments

Four wonders, one per era, each raised only once in the whole world. Starting
one costs real gold and research up front and takes many turns of
construction — far more than any ordinary building — and grants its builder a
strong, permanent, kingdom-wide bonus (more gold, more research, stronger
castle garrisons, or a stronger army in every battle) that lasts even if the
county holding it is later lost. Racing for one and losing is a real risk, not
a technicality: if another crown finishes the same wonder first, the gold and
research already spent are simply gone. Construction shows as a progress badge
on the map the same way a muster or a siege does; a finished wonder is named
in the county's own panel, but currently has no permanent map marker of its
own.

### Armies

Men are called up in a county and **gather there before they are an army** —
paid for and off the farms, but nothing stands in the field until the muster is
done, and a great host gathers more slowly than a warband. A crown that waits
until the enemy is at the border has waited too long.

Up to **three** of your hosts may stand together in a county before the
smallest fold into the others, so a campaign doesn't silt up into an unbounded
stack of overlapping markers. One that is merely *passing through* on its way
somewhere else does not merge — only an army that has arrived where you sent
it joins the men already there. **Dividing** a host in the panel is the
deliberate way back out: leave a garrison, press on with the rest.

Marching is a matter of adjacency at heart — an army walks from a county into
one that touches it — but you give the order by pointing at wherever you want
it. It finds the shortest road that avoids any land it may not enter, and
walks it a county at a time, slower through Highland and never through
Mountain at all. If that road closes behind a peace or a conquest while the
army is on it, it halts where it stands rather than trespassing.

### Castles

A castle costs 260g and stands a garrison, larger with Fortification researched
or the Grand Cathedral raised. It pays nothing — it costs gold every turn to
hold — but an enemy has to break it before the county falls, which takes
roughly four turns and costs the attacker considerably more men than simply
walking into open country. Walls are how you make a border expensive.

### War

Three things can happen where armies meet, and only one at a time:

- **A battle**, when two crowns at war have men in the same county. Every host
  a crown has there counts as one side, so reinforcements marching in raise its
  number. Casualties are what the *other* side can inflict, not a share of your
  own size: an even fight is attritional and costs the winner real men, while a
  remnant of a few survivors is swept aside at once and costs the host next to
  nothing.
- **A siege**, when the attacker holds the field but a castle still stands. A
  bigger besieging force starves the walls out faster.
- **An occupation**, when there is nothing left to stop them — the county
  changes hands after about two turns, so no conquest is instant.

A battle is drawn where it is being fought: an animated clash over the county,
a bar showing how the two sides stand, and the losses each blow costs floating
up off it. A siege and an occupation get the same treatment with how far along
they are, so a war can be followed on the map without opening a panel.

Taking a county always costs the victor men, and storming walls costs far more
than occupying open ground.

### Peace

Peace is **offered, never imposed**. A crown that sues for peace is asking; the
other side accepts or fights on, and when that other side is you, you are asked
rather than told. Neither crown may treat at all until a war has actually run
for a real number of turns, so a war cannot be talked away the turn after it's
declared. A rival that is winning will usually refuse your terms.

A treaty lapses after some turns unanswered, so the first peace deal is never
the last move of the game.

### Fog of war

You can see your own territory, a couple of counties beyond its border, and a
couple of counties around every army and settler you have in the field —
everywhere else is dark. It's a purely visual restriction: the simulation
itself always knows the whole map, and a county's own panel stays fully
informative regardless of whether you can currently see it on the map. Debug
mode (the backtick key, or the pause menu) turns fog off entirely for testing.

### Rival crowns

Every rival plays by exactly the same rules you do: they settle empty counties
(walking a settler there first, same as you would), raise their settlements as
they fill, train Workers to improve them, research their way through the eras,
wall their frontiers, muster levies mixing in every unit type they've earned
— Archers from the start, Cavalry and Siege Engines once researched and Iron
allows — race for a wonder once their treasury can bear one, declare war, and
campaign. There is no separate AI path, so anything they can do to you, you
can do to them.

Their doctrine runs in a fixed order, and the order is the design:

1. **Answer an invasion.** Counties of theirs that an enemy has entered — or is
   still marching on — come first. Enough hosts are sent to actually win, and a
   host already standing in a threatened county is never ordered out of it.
2. **Concentrate.** A host too small to take anything goes and joins a bigger
   one instead of dying alone. It only ever rallies toward a strictly larger
   host, so two bands can never set off to join each other.
3. **Take what they can hold.** Free land first, then a county they can plainly
   win, never one they would only feed men into.

Wars are entered on purpose — they need a real host and an edge over the
target — and left when they are lost. Castles are rationed against the
settlements paying for them, because a castle earns nothing and costs gold
every turn. A wonder is only started with a real surplus beyond all of that —
never the thing that leaves a kingdom unable to answer a war the moment one
starts.

## Architecture

```
src/sim/realm/   the medieval simulation -- counties, settlements, armies, war,
                 technology, monuments
src/sim/         shared primitives: seeded RNG, tile grid, diplomacy
src/worker/      hosts the simulation in a Web Worker; Zod-validated messages
src/render/      PixiJS map, county fills, fog of war, animated markers
src/ui/          React HUD and the county panel
map-pipeline/    offline Natural Earth -> tiles -> counties (Node, not shipped)
```

The simulation is deterministic (seeded RNG, no `Date.now()`/`Math.random()`)
and runs off the main thread. `RealmState.setOwner` is the sole authority on
who holds a county, so a crown's county count can never disagree with the map.

Every marker on the map — village, town, city, castle, and armies in three
sizes by strength — is animated pixel art generated procedurally at runtime, so
there are no art assets to ship or keep in sync. A marker glides to its new
position between reported updates rather than snapping, now that a turn can
move it a long way in one batch of ticks.

Pathfinding is a plain breadth-first search over the county adjacency graph
(`CountyPath.ts`): every leg of a march costs the same base amount (before
terrain and composition multipliers), so fewest counties crossed *is* the
fastest road, and counties an army may not enter — oceans, other crowns'
land, mountains — are simply absent from the graph. The renderer runs the
same function to draw the road a pending order would take, so the preview can
never disagree with what the simulation will actually do.

## Maps

All four compiled maps are kept, but **only Europe (Small) has been carved into
counties and given full terrain features**, so it is the only one currently
playable. The others still build as tile maps and are waiting on a
`tilesPerCounty` in `map-pipeline/compile-map.ts`, and on the same mountain/
resource treatment Europe (Small) has.

## Not implemented

Naval movement (armies march overland only), alliances and trade between
crowns, and era-flavored art (every settlement and army uses the same sprites
regardless of era).

## Credits

- UI polish guidance uses [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). A copy lives in `.claude/skills/unslop`.
