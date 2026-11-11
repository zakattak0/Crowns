import type { Diplomacy } from '../diplomacy/Diplomacy';
import type { PlayerId } from '../Game';
import type { PseudoRandom } from '../PseudoRandom';
import type { Armies, Army } from './Armies';
import { siegeDefenseBonusFrom } from './Buildings';
import { UNCLAIMED, type CountyState, type SettlementTier } from './Realm';
import type { RealmState } from './RealmState';
import { monumentFieldStrengthBonus } from './Monuments';
import { TICKS_PER_TURN } from './Turns';
import { emptyComposition, fieldStrength, scaleComposition, siegeStrength, totalOf, type Composition } from './UnitTypes';

/** A fallback for a side with no kingdom on record — never actually mutated. */
const EMPTY_MONUMENTS: ReadonlySet<string> = new Set();

/**
 * Ticks an unwalled county must be held before it changes hands. Open
 * country falls in a month; a settlement takes longer to bring to heel,
 * and the bigger it is the longer — its people have to be subdued, not just
 * its fields ridden over.
 */
export const OCCUPATION_TICKS = TICKS_PER_TURN;
const SETTLEMENT_OCCUPATION_TICKS: Record<SettlementTier, number> = {
  village: 2 * TICKS_PER_TURN,
  town: 3 * TICKS_PER_TURN,
  city: 4 * TICKS_PER_TURN,
};

/**
 * Unclaimed country is claimed in a month — one march across it — and a
 * host merely passing through claims it on the way (see
 * `RealmSimulation.claimInPassing`). A rival's open country, by contrast,
 * has to be stood in for its month.
 */
export const CLAIM_TICKS = TICKS_PER_TURN;

/** How long a county without standing walls has to be held before it falls. */
export function occupationTicks(county: CountyState): number {
  if (county.settlement) return SETTLEMENT_OCCUPATION_TICKS[county.settlement.tier];
  return county.owner === UNCLAIMED ? CLAIM_TICKS : OCCUPATION_TICKS;
}

/** Ticks of siege needed to break a castle, before garrison strength is counted. */
export const SIEGE_TICKS = 3 * TICKS_PER_TURN;

/** The most of the siege clock Catapults can cut… */
export const CATAPULT_CLOCK_CUT = 0.5;
/** …reached with one Catapult crew (one man) for every this many men in the garrison. */
export const DEFENDERS_PER_CATAPULT = 1;

/**
 * How long the walls hold against this many Catapults, before the garrison
 * is counted: the full `SIEGE_TICKS` against none, down to half of it once
 * there's a crew for every `DEFENDERS_PER_CATAPULT` defenders.
 */
export function siegeClockTicks(catapults: number, garrison: number): number {
  const share = garrison > 0 ? Math.min(1, (catapults * DEFENDERS_PER_CATAPULT) / garrison) : 1;
  return Math.round(SIEGE_TICKS * (1 - CATAPULT_CLOCK_CUT * share));
}

/**
 * Men killed per enemy soldier per tick. Casualties come from what the other
 * side can actually inflict, not from how big you are: two men left standing
 * can kill about a tenth of a man a tick, so a great host sweeps them aside
 * at once and barely notices. Scaling losses by your *own* strength instead
 * had a thousand-man army bleeding twenty a tick to a pair of survivors.
 */
const KILL_RATE_WINNING = 0.035;
/**
 * The side losing the exchange lands fewer blows — but not far fewer. The gap
 * between these two numbers is what decides whether a close fight is a
 * bloodbath or a formality: at 0.05 against 0.02 a twenty-percent advantage
 * won while keeping 84% of its men, which made every even battle a foregone
 * conclusion. Narrowing it leaves a real edge decisive and an even fight
 * ruinous to both sides, which is what makes numbers worth gathering.
 */
const KILL_RATE_LOSING = 0.027;

/**
 * Frontage: how much of a host can actually fight, given what it faces —
 * never less than a minimum front, and at most half again the enemy's own
 * strength. Outnumbering still wins, by bringing fresh men to bear as others
 * fall, but with diminishing returns: a 3:1 host kills no faster than a
 * 1.5:1 one, and pays more for its victory than it used to. Narrow highland
 * valleys squeeze the front further — hills favour the smaller army.
 */
export const FRONTAGE_MIN = 300;
export const FRONTAGE_OVERMATCH = 2;
export const FRONTAGE_HIGHLAND_FACTOR = 0.8;

export function frontage(enemyStrength: number, terrain?: string): number {
  const front = Math.max(FRONTAGE_MIN, enemyStrength * FRONTAGE_OVERMATCH);
  return terrain === 'highland' ? front * FRONTAGE_HIGHLAND_FACTOR : front;
}

/** Garrison lost per tick under siege, scaled by how badly it is outnumbered. */
const SIEGE_ATTRITION = 0.9;

/** Ceiling on how much Catapults can multiply that attrition — even a dedicated siege train can't drop a castle instantly. */
const SIEGE_PRESSURE_CAP = 4;

/**
 * Share of the occupying force lost when a county actually falls. Holding
 * ground down costs men even when nobody meets you in the field -- so a
 * conquest spends the army that made it, and a long campaign wears itself
 * out rather than rolling on forever.
 */
const OCCUPATION_CASUALTY_RATE = 0.09;
/**
 * Claiming empty land costs far less — there's nobody to put down, only
 * stragglers and sickness on the road — or a host that claims each county it
 * walks across would bleed out before it got anywhere.
 */
export const CLAIM_CASUALTY_RATE = 0.02;
/** Storming walls is bloodier than walking into an open county. */
const STORM_CASUALTY_RATE = 0.22;

export interface BattleOutcome {
  countyId: number;
  attacker: PlayerId;
  defender: PlayerId;
  attackerLosses: number;
  defenderLosses: number;
  /** What each side had before the blow landed — the balance the map draws. */
  attackerStrength: number;
  defenderStrength: number;
}

export interface CountyTaken {
  countyId: number;
  from: PlayerId;
  to: PlayerId;
  /** True when walls had to be broken rather than the county simply occupied. */
  stormed: boolean;
}

/**
 * A county in the act of changing hands. `siege` means walls still stand and
 * are being broken; `occupation` means there is nothing left to stop them and
 * it is only a matter of time.
 */
export interface SiegeReport {
  countyId: number;
  progress: number;
  besieger: PlayerId;
  kind: 'siege' | 'occupation';
  /** Ticks left before the county falls, at the current rate. */
  ticksRemaining: number;
  /** The whole job's length in ticks — what's been spent, plus what's left. */
  totalTicks: number;
}

export interface WarfareResult {
  battles: BattleOutcome[];
  taken: CountyTaken[];
  /** Counties being taken right now, for the map to label. */
  sieges: SiegeReport[];
}

/**
 * Resolves what happens where armies and territory meet. Three things can be
 * going on in a county, and only one of them at a time:
 *
 *  - **A battle**, when two kingdoms at war both have men there. Field armies
 *    settle it before anything else can happen.
 *  - **A siege**, when the attacker holds the field but a castle still stands.
 *    Walls buy the defender time, which is the whole point of building one.
 *  - **An occupation**, when there is nothing left to stop them. The county
 *    changes hands after a spell, so taking land is never instant.
 */
export function resolveWarfare(
  state: RealmState,
  armies: Armies,
  diplomacy: Diplomacy,
  random: PseudoRandom,
): WarfareResult {
  const battles: BattleOutcome[] = [];
  const taken: CountyTaken[] = [];
  const sieges: WarfareResult['sieges'] = [];

  const contested = new Set(armies.all().map((army) => army.countyId));

  for (const countyId of contested) {
    const county = state.county(countyId);
    if (!county) continue;

    const present = armies.in(countyId);
    if (present.length === 0) continue;

    // --- Field battle: hostile armies in the same county fight first.
    // `sides` is the real head count — what the map shows a battle as — kept
    // completely separate from `compositions`, which is what the fight (and
    // a siege's progress) actually turns on.
    const sides = new Map<PlayerId, number>();
    const compositions = new Map<PlayerId, Composition>();
    for (const army of present) {
      sides.set(army.ownerId, (sides.get(army.ownerId) ?? 0) + army.men);
      const composition = compositions.get(army.ownerId) ?? emptyComposition();
      for (const type of Object.keys(composition) as (keyof Composition)[]) composition[type] += army.composition[type];
      compositions.set(army.ownerId, composition);
    }

    const owners = [...sides.keys()];
    let fought = false;
    for (let i = 0; i < owners.length && !fought; i++) {
      for (let j = i + 1; j < owners.length; j++) {
        if (!diplomacy.atWar(owners[i], owners[j])) continue;
        battles.push(fightBattle(state, armies, countyId, owners[i], owners[j], sides, compositions, random));
        fought = true;
        break;
      }
    }
    if (fought) continue; // a battle takes the whole tick

    // --- Only one side has men here. Is it someone else's county?
    const occupier = owners[0];
    if (county.owner === occupier) {
      county.siegeProgress = 0;
      continue;
    }
    if (county.owner !== UNCLAIMED && !diplomacy.atWar(occupier, county.owner)) {
      continue; // marching through a neutral's land takes nothing
    }

    const strength = sides.get(occupier) ?? 0;

    // --- Siege: a castle has to fall before the county does.
    if (county.castle && county.castle.garrison > 0) {
      county.siegeProgress += 1;
      const clock = siegeClockTicks(compositions.get(occupier)?.siege ?? 0, county.castle.garrison);
      // Catapults shorten the clock itself (see `siegeClockTicks`); a bigger
      // besieging force also wears the garrison down faster — and Catapults
      // count for far more there than the men hauling them ever would.
      const occupierSiegeStrength = siegeStrength(compositions.get(occupier) ?? emptyComposition());
      const pressure = Math.min(SIEGE_PRESSURE_CAP, occupierSiegeStrength / Math.max(1, county.castle.garrison));
      // Walls raised in the settlement itself wear the garrison down slower
      // — a defensive bonus distinct from (and stacking with) whatever made
      // the garrison bigger to begin with.
      const wallsReduction = siegeDefenseBonusFrom(county.buildings);
      const attrition = (SIEGE_ATTRITION * pressure) / (1 + wallsReduction);
      county.castle.garrison = Math.max(0, county.castle.garrison - attrition);
      // The walls fall at whichever comes first: the siege clock running
      // out, or the garrison worn to nothing at the current pressure.
      const untilStarved = attrition > 0 ? Math.ceil(county.castle.garrison / attrition) : Infinity;
      sieges.push({
        countyId,
        progress: Math.min(1, county.siegeProgress / clock),
        besieger: occupier,
        kind: 'siege',
        ticksRemaining: Math.max(0, Math.min(clock - county.siegeProgress, untilStarved)),
        totalTicks: county.siegeProgress + Math.max(0, Math.min(clock - county.siegeProgress, untilStarved)),
      });

      const starvedOut = county.siegeProgress >= clock || county.castle.garrison <= 0;
      if (!starvedOut) continue;

      county.castle.garrison = 0;
      const from = county.owner;
      state.setOwner(countyId, occupier);
      // The walls change hands with the county, but they're left slighted.
      county.castle = { garrison: 0, upkeep: county.castle.upkeep };
      applyLosses(armies.in(countyId).filter((army) => army.ownerId === occupier), strength * STORM_CASUALTY_RATE);
      taken.push({ countyId, from, to: occupier, stormed: true });
      continue;
    }

    // --- Occupation: no walls, no defenders, just time.
    county.siegeProgress += 1;
    const needed = occupationTicks(county);
    sieges.push({
      countyId,
      progress: Math.min(1, county.siegeProgress / needed),
      besieger: occupier,
      kind: 'occupation',
      ticksRemaining: Math.max(0, needed - county.siegeProgress),
      totalTicks: needed,
    });
    if (county.siegeProgress < needed) continue;

    const from = county.owner;
    state.setOwner(countyId, occupier);
    applyLosses(
      armies.in(countyId).filter((army) => army.ownerId === occupier),
      strength * (from === UNCLAIMED ? CLAIM_CASUALTY_RATE : OCCUPATION_CASUALTY_RATE),
    );
    taken.push({ countyId, from, to: occupier, stormed: false });
  }

  return { battles, taken, sieges };
}

/**
 * One tick of a field battle. The smaller force loses ground faster, but the
 * winner pays too -- a war of attrition should cost the victor something, or
 * the biggest army simply rolls the map for free. What it must never do is
 * cost the victor a fortune to finish off a remnant.
 *
 * What decides the fight is each side's *effective* strength — composition
 * weighted by what each unit type is actually worth in the open field, so a
 * hundred Cavalry are a real edge over a hundred Infantry — but the numbers
 * the map shows (`attackerStrength`/`defenderStrength`) and the men actually
 * lost are always real head counts. A player reading "120 vs 100" should see
 * their own real hundred and twenty men, whatever they're made of.
 */
function fightBattle(
  state: RealmState,
  armies: Armies,
  countyId: number,
  a: PlayerId,
  b: PlayerId,
  sides: Map<PlayerId, number>,
  compositions: Map<PlayerId, Composition>,
  random: PseudoRandom,
): BattleOutcome {
  const blows = exchangeBlows(state, countyId, a, b, sides.get(a) ?? 0, sides.get(b) ?? 0, compositions, random);
  applyLosses(armies.in(countyId).filter((army) => army.ownerId === a), blows.attackerLosses);
  applyLosses(armies.in(countyId).filter((army) => army.ownerId === b), blows.defenderLosses);
  return blows;
}

/**
 * Two hosts that met on the road between counties fight there, where they
 * met — neither is moved into a county to do it. `countyId` is the county
 * the clash is reported at (its terrain sets the frontage). Losses fall on
 * the two hosts alone.
 */
export function fightRoadBattle(state: RealmState, countyId: number, a: Army, b: Army, random: PseudoRandom): BattleOutcome {
  const compositions = new Map<PlayerId, Composition>([
    [a.ownerId, a.composition],
    [b.ownerId, b.composition],
  ]);
  const blows = exchangeBlows(state, countyId, a.ownerId, b.ownerId, a.men, b.men, compositions, random);
  applyLosses([a], blows.attackerLosses);
  applyLosses([b], blows.defenderLosses);
  return blows;
}

/** One tick of fighting between two sides: what each loses, decided but not yet applied. */
function exchangeBlows(
  state: RealmState,
  countyId: number,
  a: PlayerId,
  b: PlayerId,
  strengthA: number,
  strengthB: number,
  compositions: Map<PlayerId, Composition>,
  random: PseudoRandom,
): BattleOutcome {
  const monumentsA = state.kingdoms.get(a)?.builtMonuments ?? EMPTY_MONUMENTS;
  const monumentsB = state.kingdoms.get(b)?.builtMonuments ?? EMPTY_MONUMENTS;
  const effectiveA = fieldStrength(compositions.get(a) ?? emptyComposition()) * (1 + monumentFieldStrengthBonus(monumentsA));
  const effectiveB = fieldStrength(compositions.get(b) ?? emptyComposition()) * (1 + monumentFieldStrengthBonus(monumentsB));

  // A little luck, so an even fight isn't perfectly predictable.
  const luck = 0.85 + random.next() * 0.3;
  const aWinning = effectiveA * luck >= effectiveB;

  // Each side's losses are the damage the *other* side deals, so being
  // outnumbered (in effective strength, not just raw men) is what kills you
  // — up to a point: only so many men can come to grips at once (see
  // `frontage`), so a vast host facing a small one wins by outlasting it,
  // not by killing it ten times over in a single morning.
  const terrain = state.map.info(countyId)?.terrain;
  const engagedA = Math.min(effectiveA, frontage(effectiveB, terrain));
  const engagedB = Math.min(effectiveB, frontage(effectiveA, terrain));
  const lossesA = Math.min(strengthA, engagedB * (aWinning ? KILL_RATE_LOSING : KILL_RATE_WINNING));
  const lossesB = Math.min(strengthB, engagedA * (aWinning ? KILL_RATE_WINNING : KILL_RATE_LOSING));

  return {
    countyId,
    attacker: a,
    defender: b,
    attackerLosses: lossesA,
    defenderLosses: lossesB,
    attackerStrength: strengthA,
    defenderStrength: strengthB,
  };
}

/**
 * Spreads casualties across a side's hosts, uniformly across whatever each
 * is made of — losses don't fall on one unit type before another, they
 * shrink the whole host together.
 */
function applyLosses(theirs: Army[], losses: number): void {
  const total = theirs.reduce((sum, army) => sum + army.men, 0);
  if (total <= 0) return;

  for (const army of theirs) {
    const share = losses * (army.men / total);
    const survivalRatio = army.men > 0 ? Math.max(0, army.men - share) / army.men : 0;
    army.composition = scaleComposition(army.composition, survivalRatio);
    army.men = totalOf(army.composition);
  }
}
