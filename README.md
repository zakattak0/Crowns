# Crowns

A single-player, browser-based medieval strategy game. You take one county,
raise a village in it, and try to make a kingdom out of the result.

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

1. **Choose your seat.** Click any county. It becomes yours, with a **village**
   already standing in it — that village is your whole realm to begin with.
2. **Govern.** Selecting a county opens its panel. In your own lands you can
   found a village on empty ground, raise a village to a **town** and a town to
   a **city**, build a **castle**, or summon the levy.
3. **Muster.** An army is people who have stopped farming: the levy comes out
   of your settlements' population, costs gold to call up, and costs more gold
   every tick it stays in the field. Choose how many men to raise with the
   slider — then wait, because they have to walk in from the villages.
4. **March.** **Click an army** on the map to pick it up, then **right-click**
   wherever you want it. Anywhere on the map will do: it finds its own road and
   draws it, and hovering shows the road before you commit to it.
5. **Make war.** You cannot march into another crown's land until you declare
   war on them, from the panel of any county they hold.
6. **Win.** Hold the greater part of the map, or outlast every rival.

### Counties

Territory is owned by the **county**, never by the pixel. A map is carved
offline into a few hundred counties of broadly similar size — Europe has 276 —
by growing a Voronoi partition over land with multi-source BFS and then
relaxing it so the sizes even out. Growing them by BFS is what keeps every
county a single connected blob rather than a scatter of tiles.

Each county knows its seat (where its settlement stands), its size, whether it
touches the sea, and which counties border it. Adjacency is the whole movement
rule: an army marches from a county to one that touches it, and nowhere else.

### Settlements

| Tier | Holds | Pays | To raise |
| --- | --- | --- | --- |
| Village | 900 | lowest tax per head | founded — see below |
| Town | 2,600 | better | 220g |
| City | 7,000 | best | 640g |

Population grows on a logistic curve toward the tier's ceiling, so a settlement
fills up and then stalls until you raise it. Bigger settlements are richer *per
head* as well as larger, and furnish a bigger levy.

Founding a village gets **dearer with every settlement you already administer**
— conquered ones included. The first costs 140g and the tenth well over a
thousand, so a wide realm cannot simply paper the map in villages, and raising
the settlements you have becomes a real alternative to founding more.

### Armies

Men are called up in a county and **gather there before they are an army** —
paid for and off the farms, but nothing stands in the field until the muster is
done, and a great host gathers more slowly than a warband. A crown that waits
until the enemy is at the border has waited too long.

Two of your hosts that end up in the same county **combine**, so a campaign
doesn't silt up into a stack of overlapping markers. One that is merely
*passing through* on its way somewhere else does not — only an army that has
arrived where you sent it joins the men already there. **Dividing** a host in
the panel is the deliberate way back out: leave a garrison, press on with the
rest.

Marching is a matter of adjacency at heart — an army walks from a county into
one that touches it — but you give the order by pointing at wherever you want
it. It finds the shortest road that avoids any land it may not enter, and walks
it a county at a time. If that road closes behind a peace or a conquest while
the army is on it, it halts where it stands rather than trespassing.

### Castles

A castle costs 260g and stands a garrison. It pays nothing — it costs gold
every tick to hold — but an enemy has to break it before the county falls,
which takes far longer than simply walking into open country and costs the
attacker considerably more men. Walls are how you make a border expensive.

### War

Three things can happen where armies meet, and only one at a time:

- **A battle**, when two crowns at war have men in the same county. The smaller
  force bleeds faster, but the winner loses men too, so wars grind.
- **A siege**, when the attacker holds the field but a castle still stands. A
  bigger besieging force starves the walls out faster.
- **An occupation**, when there is nothing left to stop them — the county
  changes hands after a spell, so no conquest is instant.

Taking a county always costs the victor men, and storming walls costs far more
than occupying open ground. Both a siege and an occupation are drawn on the map
over the county being taken, with how far along they are, so a war can be read
without opening a panel.

### Rival crowns

Every rival plays by exactly the same rules you do: they settle empty counties,
raise their settlements as they fill, wall their frontiers, muster levies from
their own population, declare war and campaign. There is no separate AI path,
so anything they can do to you, you can do to them.

## Architecture

```
src/sim/realm/   the medieval simulation -- counties, settlements, armies, war
src/sim/         shared primitives: seeded RNG, tile grid, diplomacy
src/worker/      hosts the simulation in a Web Worker; Zod-validated messages
src/render/      PixiJS map, county fills, animated markers
src/ui/          React HUD and the county panel
map-pipeline/    offline Natural Earth -> tiles -> counties (Node, not shipped)
```

The simulation is deterministic (seeded RNG, no `Date.now()`/`Math.random()`)
and runs off the main thread. `RealmState.setOwner` is the sole authority on
who holds a county, so a crown's county count can never disagree with the map.

Every marker on the map — village, town, city, castle, and armies in three
sizes by strength — is animated pixel art generated procedurally at runtime, so
there are no art assets to ship or keep in sync.

Pathfinding is a plain breadth-first search over the county adjacency graph
(`CountyPath.ts`): every leg of a march costs the same, so fewest counties
crossed *is* the fastest road, and counties an army may not enter are simply
absent from the graph. The renderer runs the same function to draw the road a
pending order would take, so the preview can never disagree with what the
simulation will actually do.

## Maps

All four compiled maps are kept, but **only Europe (Small) has been carved into
counties**, so it is the only one currently playable. The others still build as
tile maps and are waiting on a `tilesPerCounty` in `map-pipeline/compile-map.ts`.

## Not implemented

Naval movement (armies march overland only), alliances and trade between
crowns, and any building beyond the settlement tiers and the castle.
