import { useEffect, useState } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { Relation } from '../../sim/diplomacy/Diplomacy';
import { HIGHLAND_MARCH_MULTIPLIER } from '../../sim/realm/Armies';
import { buildingsAvailableIn, findBuilding, populationCapOf, productionBonusFrom } from '../../sim/realm/Buildings';
import type { CountyTerrain } from '../../sim/realm/CountyMap';
import { musterTicks } from '../../sim/realm/Musters';
import {
  CASTLE_BUILD_COST,
  FARM_INCOME_BONUS,
  MINE_IRON_BONUS,
  nextTier,
  SETTLEMENT_NAME_MAX_LENGTH,
  SETTLER_GOLD_COST,
  SETTLER_POPULATION_COST,
  SettlementTier,
  TIERS,
  tierAtLeast,
  UNCLAIMED,
  WORKER_GOLD_COST,
  WORKER_POPULATION_COST,
  UPGRADE_FULLNESS,
  upgradeCost,
  IMPROVEMENT_NAME,
  improvementKindFor,
  LUMBER_PRODUCTION_BONUS,
} from '../../sim/realm/Realm';
import { MIN_LEVY, MIN_WAR_TICKS } from '../../sim/realm/RealmSimulation';
import { ColonistRole, settlerTrainTicks, workerTrainTicks } from '../../sim/realm/Settlers';
import { findMonument, MONUMENTS } from '../../sim/realm/Monuments';
import {
  extraResourceCost,
  LEVY_GOLD_PER_MAN,
  levyGoldCost,
  UNIT_STATS,
  unitAvailableAt,
  unitRequirement,
  UnitType,
} from '../../sim/realm/UnitTypes';
import { UNIT_ICON } from '../art';
import { formatDuration, TICKS_PER_MONTH } from '../gameTime';
import { supplyLimitFor } from '../../sim/realm/Supply';
import { REVOLT_QUELLED_BY, revoltChance } from '../../sim/realm/Unrest';
import { CORONATION_ENABLED, CORONATION_GOLD, CORONATION_TICKS } from '../../sim/realm/Victory';
import { ProgressBar } from './ProgressBar';
import { useTutorialTarget } from './Tutorial';
import { useRealmStore, type ArmyView, type SettlerView } from '../state/realmStore';

/** A countdown in ticks, read as the number of End Turns it will take. */
const durationLabel = formatDuration;

const TERRAIN_LABEL: Record<CountyTerrain, string> = {
  plains: 'Plains',
  highland: 'Highland',
  mountain: 'Mountain',
};

/** What the ground means for anyone marching in, shown under its name. */
const TERRAIN_NOTE: Record<CountyTerrain, string | undefined> = {
  plains: undefined,
  highland: `${HIGHLAND_MARCH_MULTIPLIER}× march time`,
  mountain: 'Impassable',
};

/** The two unit types that draw on Iron rather than being free like Infantry and Archers. */
const IRON_TYPES = [UnitType.Cavalry, UnitType.Siege] as const;
const IRON_TYPE_LABEL: Record<(typeof IRON_TYPES)[number], string> = {
  cavalry: 'Cavalry',
  siege: 'Catapults',
};

/**
 * Everything you can do with the county you have selected. One panel rather
 * than a build menu, because in a medieval game the decision is always
 * "what do I do with *this place*" rather than "what do I place somewhere".
 */
export function CountyPanel() {
  const selected = useRealmStore((s) => s.selectedCounty);
  const counties = useRealmStore((s) => s.counties);
  const countyState = useRealmStore((s) => s.countyState);
  const armies = useRealmStore((s) => s.armies);
  const allMusters = useRealmStore((s) => s.musters);
  const allSettlers = useRealmStore((s) => s.settlers);
  const allSettlerTraining = useRealmStore((s) => s.settlerTraining);
  const allImprovements = useRealmStore((s) => s.improvements);
  const allMonuments = useRealmStore((s) => s.monuments);
  const allBuildings = useRealmStore((s) => s.buildings);
  const allUpgrades = useRealmStore((s) => s.upgrades);
  const worldMonuments = useRealmStore((s) => s.worldMonuments);
  const coronations = useRealmStore((s) => s.coronations);
  const coronationBarredUntil = useRealmStore((s) => s.coronationBarredUntil);
  const kingdomName = useRealmStore((s) => s.kingdomName);
  const stats = useRealmStore((s) => s.stats);
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const relations = useRealmStore((s) => s.relations);
  const relationSince = useRealmStore((s) => s.relationSince);
  const tick = useRealmStore((s) => s.tick);
  const selectedArmy = useRealmStore((s) => s.selectedArmy);
  const selectArmy = useRealmStore((s) => s.selectArmy);
  const selectedSettler = useRealmStore((s) => s.selectedSettler);
  const selectSettler = useRealmStore((s) => s.selectSettler);
  const order = useRealmStore((s) => s.order);
  // The same fertile-land resource everywhere, but Japan's plains grow rice.
  const cropName = useRealmStore((s) => (s.setup.mapId.startsWith('japan') ? 'Rice' : 'Wheat'));

  // How many men the next muster calls up. Kept as a share of what the realm
  // can spare so it stays sensible as the kingdom grows, rather than a number
  // that goes stale the moment a town fills up.
  const [levyShare, setLevyShare] = useState(0.5);
  // How many of the levy go to each Iron-hungry type; the rest is Infantry.
  const [ironAlloc, setIronAlloc] = useState<Record<(typeof IRON_TYPES)[number], number>>({ cavalry: 0, siege: 0 });
  // Whether the settlement's name is being edited right now, and the draft
  // text while it is — local to the panel, since nothing else needs it
  // until the player actually confirms a new name.
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  // Switching counties mid-edit would otherwise leave a stale draft armed
  // against whatever's newly selected, rather than the one it was typed for.
  useEffect(() => setRenaming(false), [selected]);
  // Likewise the Cavalry and Catapult split: what a town was told to raise
  // must not ride along, unseen, into a village's levy.
  useEffect(() => setIronAlloc({ cavalry: 0, siege: 0 }), [selected]);
  // What the tutorial is pointing at, if it's running — outlined in gold.
  const point = {
    settler: useTutorialTarget('train-settler') ? ' tutorial-target' : '',
    found: useTutorialTarget('found-village') ? ' tutorial-target' : '',
    muster: useTutorialTarget('muster') ? ' tutorial-target' : '',
    upgrade: useTutorialTarget('upgrade') ? ' tutorial-target' : '',
    panel: useTutorialTarget('county-panel') ? ' tutorial-target' : '',
  };
  // A button the tutorial points at may sit below the fold of a long panel:
  // bring it into view whenever the step or the county changes.
  const pointing = point.settler + point.found + point.muster + point.upgrade;
  useEffect(() => {
    if (!pointing) return;
    // Scrolls just the panel column, to put the target mid-way up it with
    // its outline clear of the edges — scrollIntoView would also nudge the
    // whole page, shifting the top bar out of line.
    const target = document.querySelector<HTMLElement>('.county-panel .tutorial-target');
    const column = target?.closest<HTMLElement>('.hud-bottom-left');
    if (!target || !column) return;
    const offset = target.getBoundingClientRect().top - column.getBoundingClientRect().top;
    column.scrollTop += offset - (column.clientHeight - target.offsetHeight) / 2;
  }, [pointing, selected]);

  if (selected === null) {
    // Nothing picked — clicking empty water is how this closes, so there is
    // nothing to show back, not even a placeholder.
    return null;
  }

  const info = counties[selected];
  const view = countyState[selected] ?? { owner: UNCLAIMED };
  const mine = view.owner === PLAYER_ID;
  const holder = view.owner === UNCLAIMED ? undefined : kingdoms[view.owner];
  const relation = holder && !mine ? (relations[holder.id] ?? Relation.Neutral) : undefined;
  const here = Object.values(armies).filter((a) => a.countyId === selected);
  // An enemy at war with you standing in your county — the simulation's
  // siege rule: nothing new is started here until it's driven off.
  const besieged = here.some((a) => a.ownerId !== PLAYER_ID && a.route.length === 0 && relations[a.ownerId] === Relation.War);
  const settlersHere = Object.values(allSettlers).filter(
    (s) => s.countyId === selected && s.role === ColonistRole.Settler,
  );
  const workersHere = Object.values(allSettlers).filter(
    (s) => s.countyId === selected && s.role === ColonistRole.Worker,
  );
  const gathering = Object.values(allMusters).filter((m) => m.countyId === selected);
  const settling = Object.values(allSettlerTraining).filter(
    (t) => t.countyId === selected && t.role === ColonistRole.Settler,
  );
  const training = Object.values(allSettlerTraining).filter(
    (t) => t.countyId === selected && t.role === ColonistRole.Worker,
  );
  // How many of the player's men the land here feeds — the simulation's own rule (Supply.ts).
  const supplyHere = supplyLimitFor(info?.terrain, view.tier, mine);
  // Land taken by force, and liable to rise back to the crown it was taken
  // from while its holder is overstretched — the simulation's rule (Unrest.ts).
  const restless =
    view.restless && view.restless.until > tick && view.owner !== UNCLAIMED ? view.restless : undefined;
  const holderCounties = restless
    ? Object.values(countyState).filter((c) => c.owner === view.owner).length
    : 0;
  const riseChance = restless ? revoltChance(holderCounties) : 0;
  const quelled =
    here.some((a) => a.ownerId === view.owner && a.men >= REVOLT_QUELLED_BY) || (view.garrison ?? 0) > 0;
  const restlessLine = !restless
    ? undefined
    : riseChance <= 0
      ? 'Restless, but its holder isn’t spread thin enough for it to rise'
      : quelled
        ? 'Restless, but held down by the troops here'
        : `${Math.round(riseChance * 1000) / 10}% a month it rises back to ${
            restless.formerOwner === PLAYER_ID ? 'you' : (kingdoms[restless.formerOwner]?.name ?? 'its old crown')
          }`;
  const improving = allImprovements[selected];
  // Only one coronation in the world at a time — the simulation's rule (Victory.ts).
  const rivalCrowning = Object.keys(coronations).map(Number).find((id) => id !== PLAYER_ID);
  const barredFor = Math.max(0, coronationBarredUntil - tick);
  // A coronation being prepared here, by whichever crown.
  const crowningHere = Object.entries(coronations)
    .map(([id, c]) => [Number(id), c] as const)
    .find(([, c]) => c.countyId === selected);
  const buildingMonument = allMonuments[selected];
  // Walls need one of your Workers standing here with nothing else in hand
  // (one already raising a Farm or Mine here is busy) — the simulation's rule.
  const idleWorkersHere =
    workersHere.filter((w) => w.ownerId === PLAYER_ID && w.route.length === 0).length -
    (improving?.ownerId === PLAYER_ID ? 1 : 0);
  const raisingBuilding = allBuildings[selected];
  const builtHere = new Set(view.buildings ?? []);
  // Wonders this settlement could start now; ones it must grow into first;
  // and ones somebody has already raised — the last two as one quiet line each.
  const raisedWonders = MONUMENTS.filter((m) => worldMonuments[m.id] !== undefined);
  const openWonders = MONUMENTS.filter((m) => worldMonuments[m.id] === undefined && tierAtLeast(view.tier, m.tier));
  const lockedWonders = MONUMENTS.filter((m) => worldMonuments[m.id] === undefined && !tierAtLeast(view.tier, m.tier));
  // What this settlement is big enough for — the simulation's own tier rules.
  const availableBuildings = buildingsAvailableIn(view.tier).filter((building) => !builtHere.has(building.id));

  // Neither crown may treat until a war has actually been fought for a while.
  const warTicks = holder ? tick - (relationSince[holder.id] ?? tick) : 0;

  const upgrade = view.tier ? nextTier(view.tier) : undefined;
  // Each settlement already at that tier makes the next dearer — the
  // simulation's own price (`upgradeCost`), not the tier's base cost.
  const upgradePrice = upgrade
    ? upgradeCost(
        upgrade,
        Object.values(countyState).filter((c) => c.owner === PLAYER_ID && tierAtLeast(c.tier, upgrade)).length,
      )
    : 0;
  const upgrading = allUpgrades[selected];
  // A settlement has to outgrow its tier before it can be raised — the
  // simulation's rule, shown on the button rather than discovered by refusal.
  const peopleToUpgrade = view.tier ? Math.ceil(TIERS[view.tier].populationCap * UPGRADE_FULLNESS) : 0;
  const tooSmallToUpgrade = (view.population ?? 0) < peopleToUpgrade;
  // A Granary adds room on top of the tier's own.
  const peopleCap = view.tier ? Math.round(populationCapOf(TIERS[view.tier].populationCap, new Set(view.buildings ?? []))) : 0;

  // How fast this county's own Production works through whatever is being
  // raised here — read fresh, the same way the simulation does, so the
  // turn estimate on the levy and worker-training buttons is the real one.
  // Lumber Yards of yours bordering this settlement add to it too.
  const lumberNearby = view.tier
    ? (info?.neighbours ?? []).filter((n) => {
        const land = countyState[n];
        return land?.owner === view.owner && !land.tier && land.improved && land.improvementKind === 'lumber';
      }).length
    : 0;
  const productionPerTick = view.tier
    ? TIERS[view.tier].productionPerCounty * (1 + productionBonusFrom(builtHere) + lumberNearby * LUMBER_PRODUCTION_BONUS)
    : TIERS.village.productionPerCounty;

  // Settling itself is free — only the settler that founds it costs
  // anything, and that cost scales with how many settlers a crown already
  // has out, not with where it's founding. See `settlerTrainTicks`.
  const settlersOut =
    Object.values(allSettlers).filter((s) => s.ownerId === PLAYER_ID && s.role === 'settler').length +
    Object.values(allSettlerTraining).filter((t) => t.ownerId === PLAYER_ID && t.role === 'settler').length;
  const settlerTicks = settlerTrainTicks(stats.settlementCount, settlersOut);

  // Automatic, not a choice: the ground decides — the same rule the
  // simulation applies.
  const improvementKind = improvementKindFor(info?.terrain, info?.resource);
  const improvementEffect =
    improvementKind === 'farm'
      ? `+${Math.round(FARM_INCOME_BONUS * 100)}% income`
      : improvementKind === 'mine'
        ? `+${Math.round(MINE_IRON_BONUS * 100)}% iron`
        : `+${Math.round(LUMBER_PRODUCTION_BONUS * 100)}% Production next door`;

  const unlockedIronTypes = IRON_TYPES.filter((type) => unitAvailableAt(type, view.tier, builtHere));
  const lockedIronTypes = IRON_TYPES.filter((type) => !unitAvailableAt(type, view.tier, builtHere));

  // You can only call up men you have and can pay for, so the slider's top
  // end is whichever runs out first.
  const affordable = stats.gold / LEVY_GOLD_PER_MAN;
  const levyCeiling = Math.floor(Math.min(stats.levyAvailable, affordable));
  const levyMen = Math.max(MIN_LEVY, Math.round(levyCeiling * levyShare));

  // Whatever wasn't put toward Cavalry or Catapults is plain Infantry — and
  // only the types this settlement can actually raise count at all.
  const alloc = {
    cavalry: unlockedIronTypes.includes(UnitType.Cavalry) ? ironAlloc.cavalry : 0,
    siege: unlockedIronTypes.includes(UnitType.Siege) ? ironAlloc.siege : 0,
  };
  const ironSpecified = Math.min(levyMen, alloc.cavalry + alloc.siege);
  const ironScale = alloc.cavalry + alloc.siege > 0 ? ironSpecified / (alloc.cavalry + alloc.siege) : 0;
  const composition = {
    infantry: levyMen - ironSpecified,
    cavalry: Math.round(alloc.cavalry * ironScale),
    archers: 0,
    siege: Math.round(alloc.siege * ironScale),
  };
  const ironCost = Math.ceil(extraResourceCost(composition).iron ?? 0);
  const levyCost = Math.round(levyGoldCost(composition));
  const canMuster = levyCeiling >= MIN_LEVY && stats.iron >= ironCost && stats.gold >= levyCost;
  const settlerAffordable = stats.gold >= SETTLER_GOLD_COST && (view.population ?? 0) >= SETTLER_POPULATION_COST;
  const workerAffordable = stats.gold >= WORKER_GOLD_COST && (view.population ?? 0) >= WORKER_POPULATION_COST;

  return (
    <div className={`county-panel${point.panel}`}>
      <header className="county-panel__header">
        {renaming ? (
          <form
            className="county-panel__rename"
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = nameDraft.trim();
              if (trimmed.length > 0) {
                order({ order: 'rename-settlement', playerId: PLAYER_ID, countyId: selected, name: trimmed });
              }
              setRenaming(false);
            }}
          >
            <input
              type="text"
              className="county-panel__rename-input"
              value={nameDraft}
              maxLength={SETTLEMENT_NAME_MAX_LENGTH}
              autoFocus
              onChange={(event) => setNameDraft(event.target.value)}
              onBlur={() => setRenaming(false)}
            />
          </form>
        ) : (
          <h2>
            {view.settlementName ?? info?.name ?? 'County'}
            {mine && view.tier ? (
              <button
                type="button"
                className="county-panel__rename-button"
                title="Rename this settlement"
                onMouseDown={(event) => {
                  // Beats the input's onBlur, which would otherwise fire
                  // first and close the editor before the click registers.
                  event.preventDefault();
                  setNameDraft(view.settlementName ?? info?.name ?? '');
                  setRenaming(true);
                }}
              >
                Rename
              </button>
            ) : null}
          </h2>
        )}
        <span className="county-panel__holder">
          {mine ? 'Your demesne' : (holder?.name ?? 'Unclaimed')}
          {relation && relation !== Relation.Neutral ? ` · ${relation}` : ''}
        </span>
      </header>

      <dl className="county-facts">
        <div>
          <dt>Settlement</dt>
          <dd>
            {view.tier ? TIERS[view.tier].displayName : 'None'}
            {!view.tier && view.improved && view.improvementKind ? ` (${IMPROVEMENT_NAME[view.improvementKind]})` : ''}
          </dd>
        </div>
        {view.tier && (view.buildings?.length ?? 0) > 0 ? (
          <div>
            <dt>Buildings</dt>
            <dd>{view.buildings!.map((id) => findBuilding(id)?.name ?? id).join(', ')}</dd>
          </div>
        ) : null}
        <div>
          <dt>People</dt>
          <dd>
            {Math.round(view.population ?? 0).toLocaleString()}
            {view.tier ? <span className="county-facts__note">of {peopleCap.toLocaleString()}</span> : null}
          </dd>
        </div>
        <div>
          <dt>Production</dt>
          <dd>{view.tier ? productionPerTick.toFixed(1) : '—'}</dd>
        </div>
        <div>
          <dt>Castle</dt>
          <dd>{view.garrison ? `${Math.round(view.garrison)} men` : '—'}</dd>
        </div>
        <div title="How many of your men this county can feed. Any more than that go hungry and are lost, a few each month.">
          <dt>Supply</dt>
          <dd>
            {supplyHere.toLocaleString()}
            <span className="county-facts__note">{mine ? 'your men' : 'if you march in'}</span>
          </dd>
        </div>
        {restless ? (
          <div
            className="county-facts__wide"
            title={`Taken by force from ${kingdoms[restless.formerOwner]?.name ?? 'another crown'}. While its holder holds more than 20 counties, it may rise and go back — unless ${REVOLT_QUELLED_BY}+ of the holder's men stand here or the castle is manned.`}
          >
            <dt>Loyalty</dt>
            <dd className={mine && riseChance > 0 && !quelled ? 'county-facts__warn' : undefined}>
              {restlessLine}
              <span className="county-facts__note">restless for {durationLabel(restless.until - tick)}</span>
            </dd>
          </div>
        ) : null}
        <div>
          <dt>Terrain</dt>
          <dd className={info?.terrain && info.terrain !== 'plains' ? `terrain--${info.terrain}` : undefined}>
            {TERRAIN_LABEL[info?.terrain ?? 'plains']}
            {TERRAIN_NOTE[info?.terrain ?? 'plains'] ? (
              <span className="county-facts__note">{TERRAIN_NOTE[info?.terrain ?? 'plains']}</span>
            ) : null}
          </dd>
        </div>
        {info?.resource && !view.tier ? (
          <div>
            <dt>Resource</dt>
            <dd className="terrain--wheat">{cropName}</dd>
          </div>
        ) : null}
      </dl>

      {improving ? (
        <ProgressBar
          label={`Raising a ${IMPROVEMENT_NAME[improving.kind]}`}
          ticksRemaining={improving.ticksRemaining}
          totalTicks={improving.totalTicks}
          title="A worker is raising this tract's own output"
        />
      ) : null}

      {raisingBuilding ? (
        <ProgressBar
          label={`Raising ${findBuilding(raisingBuilding.buildingId)?.name ?? 'a building'}`}
          ticksRemaining={raisingBuilding.ticksRemaining}
          totalTicks={raisingBuilding.totalTicks}
          title="The settlement is raising a building"
        />
      ) : null}

      {crowningHere ? (
        <ProgressBar
          label={crowningHere[0] === PLAYER_ID ? 'Your coronation' : `${kingdomName(crowningHere[0])}'s coronation`}
          ticksRemaining={crowningHere[1].totalTicks - crowningHere[1].progress}
          totalTicks={crowningHere[1].totalTicks}
          tone="gold"
          title="Held to the end, it wins the land. Taken, half of it burns."
        />
      ) : null}

      {view.battle ? (
        <div className="battle-bar" title="A battle is being fought here">
          <span
            className="battle-bar__side"
            style={{
              width: `${
                (view.battle.attackerStrength /
                  Math.max(1, view.battle.attackerStrength + view.battle.defenderStrength)) *
                100
              }%`,
              background: `#${(kingdoms[view.battle.attacker]?.color ?? 0xffffff).toString(16).padStart(6, '0')}`,
            }}
          />
          <span className="battle-bar__label">
            {Math.round(view.battle.attackerStrength)} against {Math.round(view.battle.defenderStrength)}
          </span>
        </div>
      ) : null}

      {view.siege && view.siege.progress > 0 && view.siege.progress < 1 ? (
        <ProgressBar
          label={view.siege.kind === 'siege' ? 'Under siege' : 'Being occupied'}
          ticksRemaining={view.siege.ticksRemaining}
          totalTicks={view.siege.totalTicks}
          tone="red"
          title="This county is being taken"
        />
      ) : null}

      {mine && besieged ? (
        <p className="county-panel__note county-panel__note--siege">
          An enemy host stands here. Nothing can be mustered, trained, built or raised until it is driven off, and work
          already under way waits.
        </p>
      ) : null}

      {mine ? (
        <div className="county-panel__orders">
          {!view.tier ? (
            settlersHere.length > 0 ? (
              <button
                type="button"
                className={`order-button${point.found}`}
                onClick={() => order({ order: 'found-village', playerId: PLAYER_ID, countyId: selected })}
              >
                Found a village <span>free</span>
              </button>
            ) : (
              <p className="county-panel__note">
                No settlement here yet. Walk a settler here to found one — free, but the settler itself takes longer
                to train with every settlement and settler you already have — or a worker to raise a Farm or Mine on
                the land as it stands.
              </p>
            )
          ) : upgrading ? (
            <ProgressBar
              label={`Growing into a ${TIERS[upgrading.target].displayName.toLowerCase()}`}
              ticksRemaining={upgrading.ticksRemaining}
              totalTicks={upgrading.totalTicks}
            />
          ) : upgrade ? (
            <button
              type="button"
              className={`order-button${point.upgrade}`}
              disabled={stats.gold < upgradePrice || tooSmallToUpgrade}
              title={tooSmallToUpgrade ? `It has to outgrow itself first: ${peopleToUpgrade.toLocaleString()} people needed.` : undefined}
              onClick={() => order({ order: 'upgrade-settlement', playerId: PLAYER_ID, countyId: selected })}
            >
              Raise to {TIERS[upgrade].displayName}{' '}
              <span>
                {tooSmallToUpgrade
                  ? `needs ${peopleToUpgrade.toLocaleString()} people`
                  : `${upgradePrice}g · ${durationLabel(TIERS[upgrade].upgradeTicks)}`}
              </span>
            </button>
          ) : (
            <p className="county-panel__note">A city is as large as a settlement grows.</p>
          )}

          {!view.garrison ? (
            <button
              type="button"
              className="order-button"
              disabled={stats.gold < CASTLE_BUILD_COST || idleWorkersHere < 1}
              title={idleWorkersHere < 1 ? 'A worker must stand here to raise the walls. It is used up building them.' : undefined}
              onClick={() => order({ order: 'build-castle', playerId: PLAYER_ID, countyId: selected })}
            >
              Build a castle{' '}
              <span>{idleWorkersHere < 1 ? `needs a worker · ${CASTLE_BUILD_COST}g` : `${CASTLE_BUILD_COST}g + worker`}</span>
            </button>
          ) : null}

          {view.tier && !raisingBuilding && availableBuildings.length > 0 ? (
            <div className="monument-list">
              <span className="county-panel__group">Buildings</span>
              {availableBuildings.map((building) => {
                const affordable = stats.gold >= building.goldCost;
                return (
                  <button
                    key={building.id}
                    type="button"
                    className="order-button order-button--quiet"
                    disabled={!affordable}
                    title={building.description}
                    onClick={() =>
                      order({ order: 'build-building', playerId: PLAYER_ID, countyId: selected, buildingId: building.id })
                    }
                  >
                    {building.name} <span>{building.goldCost}g · {durationLabel(building.buildTicks)}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {CORONATION_ENABLED && view.tier === SettlementTier.City && !coronations[PLAYER_ID] ? (
            <>
              <button
                type="button"
                className="order-button"
                disabled={stats.gold < CORONATION_GOLD || rivalCrowning !== undefined || barredFor > 0}
                title={`Hold this city for ${CORONATION_TICKS / TICKS_PER_MONTH} months and the land is yours. Every crown is told as it nears; lose the city and the coronation is stopped, its gold lost.`}
                onClick={() => order({ order: 'begin-coronation', playerId: PLAYER_ID, countyId: selected })}
              >
                Begin your coronation <span>{CORONATION_GOLD}g · {durationLabel(CORONATION_TICKS)}</span>
              </button>
              {rivalCrowning !== undefined ? (
                <p className="county-panel__note">
                  Only one crown may be crowned at a time, and {kingdomName(rivalCrowning)}&apos;s coronation is under way.
                  Stop it, or wait for it to fail.
                </p>
              ) : barredFor > 0 ? (
                <p className="county-panel__note">
                  Your last coronation was stopped. You may begin another in {durationLabel(barredFor)}.
                </p>
              ) : null}
            </>
          ) : null}

          {buildingMonument ? (
            <ProgressBar
              label={`Raising ${findMonument(buildingMonument.monumentId)?.name ?? 'a wonder'}`}
              ticksRemaining={buildingMonument.ticksRemaining}
              totalTicks={buildingMonument.totalTicks}
              tone="purple"
            />
          ) : view.monumentBuilt ? (
            <p className="county-panel__note monument-note">
              {findMonument(view.monumentBuilt)?.name ?? 'A wonder'} stands here.
            </p>
          ) : view.tier ? (
            <div className="monument-list">
              <span className="county-panel__group">Wonders</span>
              {openWonders.map((monument) => (
                <button
                  key={monument.id}
                  type="button"
                  className="order-button order-button--quiet"
                  disabled={stats.gold < monument.goldCost}
                  title={monument.description}
                  onClick={() =>
                    order({ order: 'build-monument', playerId: PLAYER_ID, countyId: selected, monumentId: monument.id })
                  }
                >
                  {monument.name} <span>{`${monument.goldCost}g · ${durationLabel(monument.buildTicks)}`}</span>
                </button>
              ))}
              {lockedWonders.length > 0 ? (
                <p className="county-panel__note">
                  Later: {lockedWonders.map((m) => `${m.name} (${TIERS[m.tier].displayName})`).join(', ')}
                </p>
              ) : null}
              {raisedWonders.length > 0 ? (
                <p className="county-panel__note">
                  Raised: {raisedWonders
                    .map((m) => `${m.name}, by ${worldMonuments[m.id] === PLAYER_ID ? 'you' : kingdomName(worldMonuments[m.id])}`)
                    .join('; ')}
                </p>
              ) : null}
            </div>
          ) : null}

          {view.tier ? (
            <button
              type="button"
              className={`order-button order-button--quiet${point.settler}`}
              disabled={!settlerAffordable}
              title={
                settlerAffordable
                  ? undefined
                  : `Needs ${SETTLER_GOLD_COST}g and ${SETTLER_POPULATION_COST} people to spare`
              }
              onClick={() => order({ order: 'train-settler', playerId: PLAYER_ID, countyId: selected })}
            >
              Train a settler <span>{SETTLER_GOLD_COST}g · {durationLabel(settlerTicks)}</span>
            </button>
          ) : null}

          {view.tier ? (
            <button
              type="button"
              className="order-button order-button--quiet"
              disabled={!workerAffordable}
              title={workerAffordable ? undefined : `Needs ${WORKER_GOLD_COST}g and ${WORKER_POPULATION_COST} people to spare`}
              onClick={() => order({ order: 'train-worker', playerId: PLAYER_ID, countyId: selected })}
            >
              Train a worker{' '}
              <span>
                {WORKER_GOLD_COST}g · {durationLabel(workerTrainTicks(productionPerTick))}
              </span>
            </button>
          ) : null}

          {view.tier ? (
            <div className={`muster${point.muster}`}>
              <label className="muster__row">
                <span>Levy</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={levyShare}
                  disabled={levyCeiling < MIN_LEVY}
                  onChange={(event) => setLevyShare(Number(event.target.value))}
                />
                <output>{levyCeiling >= MIN_LEVY ? `${levyMen} men` : '—'}</output>
              </label>

              {levyCeiling >= MIN_LEVY ? (
                <div className="muster__composition">
                  {unlockedIronTypes.map((type) => (
                    <label key={type} className="muster__row muster__row--type">
                      <img className="muster__icon" src={UNIT_ICON[type]} alt="" width={22} height={22} />
                      <span>{IRON_TYPE_LABEL[type]}</span>
                      <input
                        type="range"
                        min={0}
                        max={levyMen}
                        step={1}
                        value={ironAlloc[type]}
                        onChange={(event) =>
                          setIronAlloc((prev) => ({ ...prev, [type]: Number(event.target.value) }))
                        }
                      />
                      <output>{type === 'cavalry' ? composition.cavalry : composition.siege} men</output>
                    </label>
                  ))}
                  {lockedIronTypes.map((type) => (
                    <p key={type} className="county-panel__note county-panel__note--quiet">
                      {IRON_TYPE_LABEL[type]} can only be mustered in {unitRequirement(type)}.
                    </p>
                  ))}
                  <p className="county-panel__note county-panel__note--quiet">
                    {composition.infantry} infantry
                    {ironCost > 0 ? ` · needs ${ironCost} iron (you have ${Math.floor(stats.iron)})` : ''}
                    {' · '}Cavalry {UNIT_STATS.cavalry.goldPerMan}g and Catapults {UNIT_STATS.siege.goldPerMan}g a man
                  </p>
                </div>
              ) : null}

              <button
                type="button"
                className="order-button"
                disabled={!canMuster}
                onClick={() =>
                  order({
                    order: 'raise-army',
                    playerId: PLAYER_ID,
                    countyId: selected,
                    men: levyMen,
                    composition,
                  })
                }
              >
                Summon the levy <span>{levyCost}g · {durationLabel(musterTicks(levyMen, productionPerTick))}</span>
              </button>
              {!canMuster ? (
                <p className="county-panel__note">
                  {stats.levyAvailable < MIN_LEVY
                    ? 'Your lands cannot spare the men yet — settlements need people first.'
                    : levyCeiling < MIN_LEVY
                      ? `Not enough gold to pay a levy — you need ${Math.ceil(MIN_LEVY * LEVY_GOLD_PER_MAN)}g.`
                      : stats.gold < levyCost
                        ? `Not enough gold for that many Cavalry or Catapults — this levy costs ${levyCost}g.`
                        : 'Not enough iron for that many Cavalry or Catapults.'}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : holder ? (
        <div className="county-panel__orders">
          {relation === Relation.War ? (
            <button
              type="button"
              className="order-button order-button--quiet"
              disabled={warTicks < MIN_WAR_TICKS}
              title={
                warTicks < MIN_WAR_TICKS
                  ? 'The war has barely begun — nobody will treat yet'
                  : 'They may refuse your terms'
              }
              onClick={() => order({ order: 'make-peace', playerId: PLAYER_ID, targetId: holder.id })}
            >
              {warTicks < MIN_WAR_TICKS ? `Sue for peace in ${durationLabel(MIN_WAR_TICKS - warTicks)}` : 'Sue for peace'}
            </button>
          ) : (
            <button
              type="button"
              className="order-button order-button--war"
              onClick={() => order({ order: 'declare-war', playerId: PLAYER_ID, targetId: holder.id })}
            >
              Declare war on {holder.name}
            </button>
          )}
        </div>
      ) : (
        <div className="county-panel__orders">
          {info?.terrain === 'mountain' ? (
            <p className="county-panel__note">
              Impassable mountains. No army or settler can cross into this county.
            </p>
          ) : settlersHere.some((s) => s.ownerId === PLAYER_ID) ? (
            <button
              type="button"
              className={`order-button${point.found}`}
              onClick={() => order({ order: 'found-village', playerId: PLAYER_ID, countyId: selected })}
            >
              Found a village here
            </button>
          ) : (
            <p className="county-panel__note">
              Unclaimed land. Walk a settler here to found a village, a worker here to raise a Farm or Mine and claim
              it that way instead, or an army to occupy it outright.
            </p>
          )}
        </div>
      )}

      {settling.length > 0 ? (
        <div className="muster-list">
          <h3>Settling</h3>
          {settling.map((t) => (
            <ProgressBar
              key={t.id}
              label="Settlers"
              ticksRemaining={t.ticksRemaining}
              totalTicks={t.totalTicks}
              tone="green"
              title="Colonists are being made ready"
            />
          ))}
        </div>
      ) : null}

      {gathering.length > 0 ? (
        <div className="muster-list">
          <h3>Gathering</h3>
          {gathering.map((m) => (
            <ProgressBar
              key={m.id}
              label={`${Math.round(m.men)} men`}
              ticksRemaining={m.ticksRemaining}
              totalTicks={m.totalTicks}
              tone="blue"
              title="Men are walking in from the villages"
            />
          ))}
        </div>
      ) : null}

      {training.length > 0 ? (
        <div className="muster-list">
          <h3>Training</h3>
          {training.map((t) => (
            <ProgressBar
              key={t.id}
              label="Worker"
              ticksRemaining={t.ticksRemaining}
              totalTicks={t.totalTicks}
              tone="green"
              title="A worker is being made ready"
            />
          ))}
        </div>
      ) : null}

      {settlersHere.length > 0 ? (
        <div className="army-list">
          <h3>Settlers here</h3>
          {settlersHere.map((settler) => (
            <SettlerRow
              key={settler.id}
              settler={settler}
              countyName={(id) => counties[id]?.name ?? 'the field'}
              color={kingdoms[settler.ownerId]?.color ?? 0}
              ownerName={kingdoms[settler.ownerId]?.name ?? 'a rival crown'}
              selected={selectedSettler === settler.id}
              onSelect={() => selectSettler(selectedSettler === settler.id ? null : settler.id)}
            />
          ))}
        </div>
      ) : null}

      {workersHere.length > 0 ? (
        <div className="army-list">
          <h3>Workers here</h3>
          {workersHere.map((worker) => (
            <div key={worker.id}>
              <SettlerRow
                settler={worker}
                countyName={(id) => counties[id]?.name ?? 'the field'}
                color={kingdoms[worker.ownerId]?.color ?? 0}
                ownerName={kingdoms[worker.ownerId]?.name ?? 'a rival crown'}
                selected={selectedSettler === worker.id}
                onSelect={() => selectSettler(selectedSettler === worker.id ? null : worker.id)}
              />
              {worker.ownerId === PLAYER_ID &&
              (mine || view.owner === UNCLAIMED) &&
              worker.route.length === 0 &&
              !view.tier &&
              !view.improved &&
              !improving ? (
                <button
                  type="button"
                  className="order-button order-button--quiet"
                  onClick={() => order({ order: 'build-improvement', playerId: PLAYER_ID, settlerId: worker.id, countyId: selected })}
                >
                  Raise a {IMPROVEMENT_NAME[improvementKind]} <span>{improvementEffect}</span>
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      {here.length > 0 ? (
        <div className="army-list">
          <h3>Forces here</h3>
          {here.map((army) => (
            <ArmyRow
              key={army.id}
              army={army}
              countyName={(id) => counties[id]?.name ?? 'the field'}
              color={kingdoms[army.ownerId]?.color ?? 0}
              ownerName={kingdoms[army.ownerId]?.name ?? 'a rival crown'}
              selected={selectedArmy === army.id}
              onSelect={() => selectArmy(selectedArmy === army.id ? null : army.id)}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

interface ArmyRowProps {
  army: ArmyView;
  countyName: (id: number) => string;
  color: number;
  ownerName: string;
  selected: boolean;
  onSelect: () => void;
}

/**
 * One host standing in this county, shown as a row to pick it up from —
 * what can actually be done with it, once selected, lives in `UnitPanel`
 * instead, which is what the rest of the bottom-left area switches to.
 */
function ArmyRow({ army, countyName, color, ownerName, selected, onSelect }: ArmyRowProps) {
  const own = army.ownerId === PLAYER_ID;
  const men = Math.round(army.men);
  const marching = army.route.length > 0;

  const breakdown = army.composition
    ? ([
        [UnitType.Cavalry, army.composition.cavalry],
        [UnitType.Archers, army.composition.archers],
        [UnitType.Siege, army.composition.siege],
      ] as const)
        .filter(([, count]) => count >= 1)
        .map(([type, count]) => `${Math.round(count)} ${UNIT_STATS[type].displayName}`)
        .join(', ')
    : '';

  return (
    <div className={`army-entry${selected ? ' army-entry--selected' : ''}`}>
      <button type="button" className="army-row" disabled={!own} onClick={onSelect}>
        <span className="army-row__swatch" style={{ background: `#${color.toString(16).padStart(6, '0')}` }} />
        <span className="army-row__men">{men} men{breakdown ? ` (${breakdown})` : ''}</span>
        <span className="army-row__hint">
          {!own ? ownerName : marching ? `marching to ${countyName(army.route[army.route.length - 1])}` : 'select'}
        </span>
      </button>
    </div>
  );
}

interface SettlerRowProps {
  settler: SettlerView;
  countyName: (id: number) => string;
  color: number;
  ownerName: string;
  selected: boolean;
  onSelect: () => void;
}

/** A settler or a worker standing or marching — nothing to divide, nothing to fight with, just somewhere to send it. */
function SettlerRow({ settler, countyName, color, ownerName, selected, onSelect }: SettlerRowProps) {
  const own = settler.ownerId === PLAYER_ID;
  const marching = settler.route.length > 0;
  const label = settler.role === 'worker' ? 'Worker' : 'Settlers';

  return (
    <div className={`army-entry${selected ? ' army-entry--selected' : ''}`}>
      <button type="button" className="army-row" disabled={!own} onClick={onSelect}>
        <span className="army-row__swatch" style={{ background: `#${color.toString(16).padStart(6, '0')}` }} />
        <span className="army-row__men">{label}</span>
        <span className="army-row__hint">
          {!own
            ? ownerName
            : marching
              ? `walking to ${countyName(settler.route[settler.route.length - 1])}`
              : selected
                ? 'right-click a county to send them'
                : 'select'}
        </span>
      </button>
    </div>
  );
}
