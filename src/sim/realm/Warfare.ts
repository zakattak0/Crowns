import type { Diplomacy } from '../diplomacy/Diplomacy';
import type { PlayerId } from '../Game';
import type { PseudoRandom } from '../PseudoRandom';
import type { Armies } from './Armies';
import { UNCLAIMED } from './Realm';
import type { RealmState } from './RealmState';

/** Ticks an unwalled county must be held before it changes hands. */
export const OCCUPATION_TICKS = 40;

/** Ticks of siege needed to break a castle, before garrison strength is counted. */
export const SIEGE_TICKS = 150;

/** Share of the losing side destroyed each tick of a field battle. */
const BATTLE_LOSS_RATE = 0.055;
/** The winning side bleeds too — victories cost men, so wars are attritional. */
const BATTLE_WINNER_LOSS_RATE = 0.022;

/** Garrison lost per tick under siege, scaled by how badly it is outnumbered. */
const SIEGE_ATTRITION = 0.9;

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
    const sides = new Map<PlayerId, number>();
    for (const army of present) sides.set(army.ownerId, (sides.get(army.ownerId) ?? 0) + army.men);

    const owners = [...sides.keys()];
    let fought = false;
    for (let i = 0; i < owners.length && !fought; i++) {
      for (let j = i + 1; j < owners.length; j++) {
        if (!diplomacy.atWar(owners[i], owners[j])) continue;
        battles.push(fightBattle(armies, countyId, owners[i], owners[j], sides, random));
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
      // A bigger besieging force starves the walls out faster.
      const pressure = Math.min(3, strength / Math.max(1, county.castle.garrison));
      county.castle.garrison = Math.max(0, county.castle.garrison - SIEGE_ATTRITION * pressure);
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
 * the biggest army simply rolls the map for free.
 */
function fightBattle(
  armies: Armies,
  countyId: number,
  a: PlayerId,
  b: PlayerId,
  sides: Map<PlayerId, number>,
  random: PseudoRandom,
): BattleOutcome {
  const strengthA = sides.get(a) ?? 0;
  const strengthB = sides.get(b) ?? 0;

  // A little luck, so an even fight isn't perfectly predictable.
  const luck = 0.85 + random.next() * 0.3;
  const aWinning = strengthA * luck >= strengthB;

  const lossesA = aWinning ? strengthA * BATTLE_WINNER_LOSS_RATE : strengthA * BATTLE_LOSS_RATE;
  const lossesB = aWinning ? strengthB * BATTLE_LOSS_RATE : strengthB * BATTLE_WINNER_LOSS_RATE;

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

/** Spreads casualties across every army a side has in the county. */
function applyLosses(armies: Armies, countyId: number, ownerId: PlayerId, losses: number): void {
  const theirs = armies.in(countyId).filter((army) => army.ownerId === ownerId);
  const total = theirs.reduce((sum, army) => sum + army.men, 0);
  if (total <= 0) return;

  for (const army of theirs) {
    army.men = Math.max(0, army.men - losses * (army.men / total));
  }
}
