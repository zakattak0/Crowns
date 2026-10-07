import type { Diplomacy } from '../diplomacy/Diplomacy';
import type { PlayerId } from '../Game';
import type { PseudoRandom } from '../PseudoRandom';
import type { Armies } from './Armies';
import { siegeDefenseBonusFrom } from './Buildings';
import { UNCLAIMED } from './Realm';
import type { RealmState } from './RealmState';
import { monumentFieldStrengthBonus } from './Monuments';
import { techAdjustedFieldStrength } from './Technology';
import { TICKS_PER_TURN } from './Turns';
import { emptyComposition, scaleComposition, siegeStrength, totalOf, type Composition } from './UnitTypes';

/** A fallback for a side with no kingdom on record — never actually mutated. */
const EMPTY_TECHS: ReadonlySet<string> = new Set();
const EMPTY_MONUMENTS: ReadonlySet<string> = new Set();

/**
 * Ticks an unwalled county must be held before it changes hands — exactly two
 * turns, not "a bit over one." Sitting on it for one whole turn should read
 * as *halfway there*, and the county should fall right on a turn boundary
 * rather than partway through whichever turn happens to cross 40 ticks.
 */
export const OCCUPATION_TICKS = 2 * TICKS_PER_TURN;

/** Ticks of siege needed to break a castle, before garrison strength is counted. */
export const SIEGE_TICKS = 150;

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

/** Garrison lost per tick under siege, scaled by how badly it is outnumbered. */
const SIEGE_ATTRITION = 0.9;

/** Ceiling on how much Siege Engines can multiply that attrition — even a dedicated siege train can't drop a castle instantly. */
const SIEGE_PRESSURE_CAP = 4;

/**
 * Share of the occupying force lost when a county actually falls. Holding
 * ground down costs men even when nobody meets you in the field -- so a
 * conquest spends the army that made it, and a long campaign wears itself
 * out rather than rolling on forever.
 */
const OCCUPATION_CASUALTY_RATE = 0.09;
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
      // A bigger besieging force starves the walls out faster — and Siege
      // Engines count for far more here than the men hauling them ever would.
      const occupierSiegeStrength = siegeStrength(compositions.get(occupier) ?? emptyComposition());
      const pressure = Math.min(SIEGE_PRESSURE_CAP, occupierSiegeStrength / Math.max(1, county.castle.garrison));
      // Walls raised in the settlement itself wear the garrison down slower
      // — a defensive bonus distinct from (and stacking with) whatever made
      // the garrison bigger to begin with.
      const wallsReduction = siegeDefenseBonusFrom(county.buildings);
      county.castle.garrison = Math.max(0, county.castle.garrison - (SIEGE_ATTRITION * pressure) / (1 + wallsReduction));
      sieges.push({
        countyId,
        progress: Math.min(1, county.siegeProgress / SIEGE_TICKS),
        besieger: occupier,
        kind: 'siege',
        ticksRemaining: Math.max(0, SIEGE_TICKS - county.siegeProgress),
      });

      const starvedOut = county.siegeProgress >= SIEGE_TICKS || county.castle.garrison <= 0;
      if (!starvedOut) continue;

      county.castle.garrison = 0;
      const from = county.owner;
      state.setOwner(countyId, occupier);
      // The walls change hands with the county, but they're left slighted.
      county.castle = { garrison: 0, upkeep: county.castle.upkeep };
      applyLosses(armies, countyId, occupier, strength * STORM_CASUALTY_RATE);
      taken.push({ countyId, from, to: occupier, stormed: true });
      continue;
    }

    // --- Occupation: no walls, no defenders, just time.
    county.siegeProgress += 1;
    sieges.push({
      countyId,
      progress: Math.min(1, county.siegeProgress / OCCUPATION_TICKS),
      besieger: occupier,
      kind: 'occupation',
      ticksRemaining: Math.max(0, OCCUPATION_TICKS - county.siegeProgress),
    });
    if (county.siegeProgress < OCCUPATION_TICKS) continue;

    const from = county.owner;
    state.setOwner(countyId, occupier);
    applyLosses(armies, countyId, occupier, strength * OCCUPATION_CASUALTY_RATE);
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
  const strengthA = sides.get(a) ?? 0;
  const strengthB = sides.get(b) ?? 0;
  const techsA = state.kingdoms.get(a)?.researchedTechs ?? EMPTY_TECHS;
  const techsB = state.kingdoms.get(b)?.researchedTechs ?? EMPTY_TECHS;
  const monumentsA = state.kingdoms.get(a)?.builtMonuments ?? EMPTY_MONUMENTS;
  const monumentsB = state.kingdoms.get(b)?.builtMonuments ?? EMPTY_MONUMENTS;
  const effectiveA =
    techAdjustedFieldStrength(compositions.get(a) ?? emptyComposition(), techsA) * (1 + monumentFieldStrengthBonus(monumentsA));
  const effectiveB =
    techAdjustedFieldStrength(compositions.get(b) ?? emptyComposition(), techsB) * (1 + monumentFieldStrengthBonus(monumentsB));

  // A little luck, so an even fight isn't perfectly predictable.
  const luck = 0.85 + random.next() * 0.3;
  const aWinning = effectiveA * luck >= effectiveB;

  // Each side's losses are the damage the *other* side deals, so being
  // outnumbered (in effective strength, not just raw men) is what kills you.
  const lossesA = Math.min(strengthA, effectiveB * (aWinning ? KILL_RATE_LOSING : KILL_RATE_WINNING));
  const lossesB = Math.min(strengthB, effectiveA * (aWinning ? KILL_RATE_WINNING : KILL_RATE_LOSING));

  applyLosses(armies, countyId, a, lossesA);
  applyLosses(armies, countyId, b, lossesB);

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
 * Spreads casualties across every army a side has in the county, uniformly
 * across whatever each army is made of — losses don't fall on one unit type
 * before another, they shrink the whole host together.
 */
function applyLosses(armies: Armies, countyId: number, ownerId: PlayerId, losses: number): void {
  const theirs = armies.in(countyId).filter((army) => army.ownerId === ownerId);
  const total = theirs.reduce((sum, army) => sum + army.men, 0);
  if (total <= 0) return;

  for (const army of theirs) {
    const share = losses * (army.men / total);
    const survivalRatio = army.men > 0 ? Math.max(0, army.men - share) / army.men : 0;
    army.composition = scaleComposition(army.composition, survivalRatio);
    army.men = totalOf(army.composition);
  }
}
