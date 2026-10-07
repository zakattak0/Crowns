import { UNIT_STATS, UNIT_TYPES, UnitType } from './UnitTypes';

/**
 * The eras a crown passes through, each independently — a Civilization-style
 * tech race rather than a shared world clock. A crown can be deep into the
 * Renaissance while its neighbor is still Classical, and that gap is the
 * whole point: falling behind in the tech race is a real, visible risk, not
 * a cosmetic difference.
 */
export const Era = {
  Ancient: 'ancient',
  Classical: 'classical',
  Medieval: 'medieval',
  Renaissance: 'renaissance',
} as const;
export type Era = (typeof Era)[keyof typeof Era];

export const ERA_ORDER: Era[] = [Era.Ancient, Era.Classical, Era.Medieval, Era.Renaissance];

export function nextEra(era: Era): Era | undefined {
  return ERA_ORDER[ERA_ORDER.indexOf(era) + 1];
}

export const ERA_DISPLAY_NAME: Record<Era, string> = {
  ancient: 'Ancient',
  classical: 'Classical',
  medieval: 'Medieval',
  renaissance: 'Renaissance',
};

/**
 * What researching a tech actually does. Kept as a short, composable list of
 * plain effects rather than bespoke code per tech, so a new tech is just a
 * new entry in `TECHS`, never a new branch somewhere else in the simulation.
 */
export type TechEffect =
  | { kind: 'economy'; resource: 'gold' | 'research' | 'iron'; bonus: number }
  | { kind: 'unlockUnit'; unitType: UnitType }
  | { kind: 'unitStrength'; unitType: UnitType; bonus: number }
  | { kind: 'castleGarrison'; bonus: number }
  | { kind: 'armyUpkeep'; reduction: number };

export interface Tech {
  id: string;
  name: string;
  era: Era;
  /** Research points to complete — drawn straight from the kingdom's Research stockpile. */
  cost: number;
  /** What it actually does, in plain language — shown in the tech list. */
  description: string;
  effects: TechEffect[];
}

/**
 * Every unit type but Infantry and Archers starts locked — a crown has to
 * research its way to Cavalry and, later, Siege Engines, which is what makes
 * "eras... improve armies" a real mechanic rather than a slogan.
 */
export const TECHS: Record<Era, Tech[]> = {
  ancient: [
    {
      id: 'bronze_tools',
      name: 'Bronze Tools',
      era: 'ancient',
      cost: 40,
      description: 'Better tools for the fields and the forge. +15% Gold income, forever.',
      effects: [{ kind: 'economy', resource: 'gold', bonus: 0.15 }],
    },
    {
      id: 'early_writing',
      name: 'Early Writing',
      era: 'ancient',
      cost: 40,
      description: 'Record-keeping worth the clay it\'s pressed into. +20% Research income, forever.',
      effects: [{ kind: 'economy', resource: 'research', bonus: 0.2 }],
    },
    {
      id: 'animal_husbandry',
      name: 'Animal Husbandry',
      era: 'ancient',
      cost: 50,
      description: 'Horses bred and broken for war. Unlocks Cavalry.',
      effects: [{ kind: 'unlockUnit', unitType: UnitType.Cavalry }],
    },
  ],
  classical: [
    {
      id: 'currency',
      name: 'Currency',
      era: 'classical',
      cost: 90,
      description: 'Coin in place of barter. +20% Gold income, forever.',
      effects: [{ kind: 'economy', resource: 'gold', bonus: 0.2 }],
    },
    {
      id: 'philosophy',
      name: 'Philosophy',
      era: 'classical',
      cost: 90,
      description: 'Schools of thought worth founding. +25% Research income, forever.',
      effects: [{ kind: 'economy', resource: 'research', bonus: 0.25 }],
    },
    {
      id: 'iron_working',
      name: 'Iron Working',
      era: 'classical',
      cost: 100,
      description: 'Ore worked harder, and more of it kept. +25% Iron income, forever.',
      effects: [{ kind: 'economy', resource: 'iron', bonus: 0.25 }],
    },
    {
      id: 'siege_craft',
      name: 'Siege Craft',
      era: 'classical',
      cost: 110,
      description: 'Engines built to break walls. Unlocks Siege Engines.',
      effects: [{ kind: 'unlockUnit', unitType: UnitType.Siege }],
    },
  ],
  medieval: [
    {
      id: 'banking',
      name: 'Banking',
      era: 'medieval',
      cost: 160,
      description: 'Houses that lend as well as hold. +25% Gold income, forever.',
      effects: [{ kind: 'economy', resource: 'gold', bonus: 0.25 }],
    },
    {
      id: 'scholasticism',
      name: 'Scholasticism',
      era: 'medieval',
      cost: 160,
      description: 'Universities drawing scholars from afar. +30% Research income, forever.',
      effects: [{ kind: 'economy', resource: 'research', bonus: 0.3 }],
    },
    {
      id: 'chivalry',
      name: 'Chivalry',
      era: 'medieval',
      cost: 180,
      description: 'A knightly code, and the drilling to back it. +20% Cavalry strength in battle, forever.',
      effects: [{ kind: 'unitStrength', unitType: UnitType.Cavalry, bonus: 0.2 }],
    },
    {
      id: 'fortification',
      name: 'Fortification',
      era: 'medieval',
      cost: 170,
      description: 'Thicker walls, properly laid. +20% garrison in every castle built from here on.',
      effects: [{ kind: 'castleGarrison', bonus: 0.2 }],
    },
  ],
  renaissance: [
    {
      id: 'gunpowder',
      name: 'Gunpowder',
      era: 'renaissance',
      cost: 260,
      description: 'Powder and shot change how a battle is won. +30% Infantry and Siege Engine strength, forever.',
      effects: [
        { kind: 'unitStrength', unitType: UnitType.Infantry, bonus: 0.3 },
        { kind: 'unitStrength', unitType: UnitType.Siege, bonus: 0.3 },
      ],
    },
    {
      id: 'banking_houses',
      name: 'Banking Houses',
      era: 'renaissance',
      cost: 250,
      description: 'Credit at the scale of a whole realm. +30% Gold income, forever.',
      effects: [{ kind: 'economy', resource: 'gold', bonus: 0.3 }],
    },
    {
      id: 'printing_press',
      name: 'Printing Press',
      era: 'renaissance',
      cost: 250,
      description: 'Knowledge set in type and spread fast. +35% Research income, forever.',
      effects: [{ kind: 'economy', resource: 'research', bonus: 0.35 }],
    },
    {
      id: 'standing_armies',
      name: 'Standing Armies',
      era: 'renaissance',
      cost: 280,
      description: 'A professional soldiery, fed and paid in peacetime too. -20% upkeep for every man under arms.',
      effects: [{ kind: 'armyUpkeep', reduction: 0.2 }],
    },
  ],
};

export function techsOf(era: Era): Tech[] {
  return TECHS[era];
}

export function findTech(techId: string): Tech | undefined {
  for (const era of ERA_ORDER) {
    const tech = TECHS[era].find((t) => t.id === techId);
    if (tech) return tech;
  }
  return undefined;
}

/** Whether every tech in an era has been researched — the trigger to advance to the next one. */
export function eraComplete(era: Era, researchedTechs: ReadonlySet<string>): boolean {
  return TECHS[era].every((tech) => researchedTechs.has(tech.id));
}

function effectsOf(researchedTechs: ReadonlySet<string>): TechEffect[] {
  const effects: TechEffect[] = [];
  for (const era of ERA_ORDER) {
    for (const tech of TECHS[era]) {
      if (researchedTechs.has(tech.id)) effects.push(...tech.effects);
    }
  }
  return effects;
}

/** Combined bonus (additive, then applied as one multiplier) to a resource's income from every tech researched so far. */
export function economyMultiplier(researchedTechs: ReadonlySet<string>, resource: 'gold' | 'research' | 'iron'): number {
  let bonus = 0;
  for (const effect of effectsOf(researchedTechs)) {
    if (effect.kind === 'economy' && effect.resource === resource) bonus += effect.bonus;
  }
  return 1 + bonus;
}

/** Whether a crown may raise a unit type at all — Infantry and Archers always can; the others have to be earned. */
export function unitUnlocked(researchedTechs: ReadonlySet<string>, unitType: UnitType): boolean {
  if (unitType === UnitType.Infantry || unitType === UnitType.Archers) return true;
  return effectsOf(researchedTechs).some((effect) => effect.kind === 'unlockUnit' && effect.unitType === unitType);
}

/** The tech (if any) that still needs researching before a unit type is available — for a clear refusal message. */
export function unlockRequirement(unitType: UnitType): Tech | undefined {
  for (const era of ERA_ORDER) {
    const tech = TECHS[era].find((t) => t.effects.some((effect) => effect.kind === 'unlockUnit' && effect.unitType === unitType));
    if (tech) return tech;
  }
  return undefined;
}

/** Combined combat-strength bonus researched so far for one unit type. */
export function unitStrengthBonus(researchedTechs: ReadonlySet<string>, unitType: UnitType): number {
  let bonus = 0;
  for (const effect of effectsOf(researchedTechs)) {
    if (effect.kind === 'unitStrength' && effect.unitType === unitType) bonus += effect.bonus;
  }
  return bonus;
}

/** A composition's field strength, adjusted for whatever the owning crown has researched. */
export function techAdjustedFieldStrength(
  composition: Record<UnitType, number>,
  researchedTechs: ReadonlySet<string>,
): number {
  let total = 0;
  for (const type of UNIT_TYPES) {
    const base = UNIT_STRENGTH[type];
    total += composition[type] * base * (1 + unitStrengthBonus(researchedTechs, type));
  }
  return total;
}

/** Bonus to a freshly built castle's garrison from Fortification-like techs. */
export function castleGarrisonMultiplier(researchedTechs: ReadonlySet<string>): number {
  let bonus = 0;
  for (const effect of effectsOf(researchedTechs)) {
    if (effect.kind === 'castleGarrison') bonus += effect.bonus;
  }
  return 1 + bonus;
}

/** How much a Standing-Armies-like tech cuts upkeep per man in the field. */
export function armyUpkeepMultiplier(researchedTechs: ReadonlySet<string>): number {
  let reduction = 0;
  for (const effect of effectsOf(researchedTechs)) {
    if (effect.kind === 'armyUpkeep') reduction += effect.reduction;
  }
  return Math.max(0, 1 - reduction);
}

/** Base field strength per unit type, mirrored from UnitTypes.ts so the hot path of a battle is one lookup, not two. */
const UNIT_STRENGTH: Record<UnitType, number> = Object.fromEntries(
  UNIT_TYPES.map((type) => [type, UNIT_STATS[type].strength]),
) as Record<UnitType, number>;
