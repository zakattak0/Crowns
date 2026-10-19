import { useEffect, useState } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { Relation } from '../../sim/diplomacy/Diplomacy';
import { HIGHLAND_MARCH_MULTIPLIER } from '../../sim/realm/Armies';
import { buildingsAvailableIn, findBuilding, productionBonusFrom } from '../../sim/realm/Buildings';
import { CountyResource, type CountyTerrain } from '../../sim/realm/CountyMap';
import { musterTicks } from '../../sim/realm/Musters';
import {
  CASTLE_BUILD_COST,
  FARM_INCOME_BONUS,
  MINE_IRON_BONUS,
  nextTier,
  SETTLEMENT_NAME_MAX_LENGTH,
  SETTLER_GOLD_COST,
  SETTLER_POPULATION_COST,
  TIERS,
  UNCLAIMED,
  WORKER_GOLD_COST,
  WORKER_POPULATION_COST,
} from '../../sim/realm/Realm';
import { LEVY_GOLD_PER_MAN } from '../../sim/realm/RealmEconomy';
import { MIN_LEVY, MIN_WAR_TICKS } from '../../sim/realm/RealmSimulation';
import { ColonistRole, settlerTrainTicks, workerTrainTicks } from '../../sim/realm/Settlers';
import { findMonument, MONUMENTS } from '../../sim/realm/Monuments';
import { ERA_ORDER, unitUnlocked, unlockRequirement } from '../../sim/realm/Technology';
import { TICKS_PER_TURN } from '../../sim/realm/Turns';
import { extraResourceCost, UNIT_STATS, UnitType } from '../../sim/realm/UnitTypes';
import { useRealmStore, type ArmyView, type SettlerView } from '../state/realmStore';

/** A countdown in ticks, read as the number of End Turns it will take. */
function turnsOf(ticks: number): number {
  return Math.max(0, Math.ceil(ticks / TICKS_PER_TURN));
}

function turnsLabel(ticks: number): string {
  const turns = turnsOf(ticks);
  return `${turns} turn${turns === 1 ? '' : 's'}`;
}

const TERRAIN_LABEL: Record<CountyTerrain, string> = {
  plains: 'Plains',
  highland: `Highland (marching in takes ${HIGHLAND_MARCH_MULTIPLIER}x as long)`,
  mountain: 'Mountain (impassable — no army or settler can enter)',
};

/** The two unit types that draw on Iron rather than being free like Infantry and Archers. */
const IRON_TYPES = [UnitType.Cavalry, UnitType.Siege] as const;
const IRON_TYPE_LABEL: Record<(typeof IRON_TYPES)[number], string> = {
  cavalry: 'Cavalry',
  siege: 'Siege Engines',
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
  const worldMonuments = useRealmStore((s) => s.worldMonuments);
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
  const improving = allImprovements[selected];
  const buildingMonument = allMonuments[selected];
  const raisingBuilding = allBuildings[selected];
  const eraIndex = ERA_ORDER.indexOf(stats.era);
  const availableMonuments = MONUMENTS.filter((monument) => ERA_ORDER.indexOf(monument.era) <= eraIndex);
  const builtHere = new Set(view.buildings ?? []);
  const availableBuildings = buildingsAvailableIn(stats.era).filter((building) => !builtHere.has(building.id));

  // Neither crown may treat until a war has actually been fought for a while.
  const warTicks = holder ? tick - (relationSince[holder.id] ?? tick) : 0;

  const upgrade = view.tier ? nextTier(view.tier) : undefined;

  // How fast this county's own Production works through whatever is being
  // raised here — read fresh, the same way the simulation does, so the
  // turn estimate on the levy and worker-training buttons is the real one.
  const productionPerTick = view.tier
    ? TIERS[view.tier].productionPerCounty * (1 + productionBonusFrom(builtHere))
    : TIERS.village.productionPerCounty;

  // Settling itself is free — only the settler that founds it costs
  // anything, and that cost scales with how many settlers a crown already
  // has out, not with where it's founding. See `settlerTrainTicks`.
  const settlersOut =
    Object.values(allSettlers).filter((s) => s.ownerId === PLAYER_ID && s.role === 'settler').length +
    Object.values(allSettlerTraining).filter((t) => t.ownerId === PLAYER_ID && t.role === 'settler').length;
  const settlerTicks = settlerTrainTicks(stats.settlementCount, settlersOut);

  // Automatic, not a choice: a Farm on ground the map marks as fertile, a
  // Mine on anything else — the same rule the simulation applies.
  const improvementKind = info?.resource === CountyResource.Wheat ? 'farm' : 'mine';
  const improvementBonus = improvementKind === 'farm' ? FARM_INCOME_BONUS : MINE_IRON_BONUS;

  const researchedTechs = new Set(stats.researchedTechs);
  const unlockedIronTypes = IRON_TYPES.filter((type) => unitUnlocked(researchedTechs, type));
  const lockedIronTypes = IRON_TYPES.filter((type) => !unitUnlocked(researchedTechs, type));

  // You can only call up men you have and can pay for, so the slider's top
  // end is whichever runs out first.
  const affordable = stats.gold / LEVY_GOLD_PER_MAN;
  const levyCeiling = Math.floor(Math.min(stats.levyAvailable, affordable));
  const levyMen = Math.max(MIN_LEVY, Math.round(levyCeiling * levyShare));
  const levyCost = Math.round(levyMen * LEVY_GOLD_PER_MAN);

  // Whatever wasn't put toward Cavalry or Siege Engines is plain Infantry.
  const ironSpecified = Math.min(levyMen, ironAlloc.cavalry + ironAlloc.siege);
  const ironScale = ironAlloc.cavalry + ironAlloc.siege > 0 ? ironSpecified / (ironAlloc.cavalry + ironAlloc.siege) : 0;
  const composition = {
    infantry: levyMen - ironSpecified,
    cavalry: Math.round(ironAlloc.cavalry * ironScale),
    archers: 0,
    siege: Math.round(ironAlloc.siege * ironScale),
  };
  const ironCost = Math.ceil(extraResourceCost(composition).iron ?? 0);
  const canMuster = levyCeiling >= MIN_LEVY && stats.iron >= ironCost;
  const settlerAffordable = stats.gold >= SETTLER_GOLD_COST && (view.population ?? 0) >= SETTLER_POPULATION_COST;
  const workerAffordable = stats.gold >= WORKER_GOLD_COST && (view.population ?? 0) >= WORKER_POPULATION_COST;

  return (
    <div className="county-panel">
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
                ✎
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
            {!view.tier && view.improved ? ` (${view.improvementKind === 'farm' ? 'farmed' : 'mined'})` : ''}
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
          <dd>{Math.round(view.population ?? 0).toLocaleString()}</dd>
        </div>
        <div>
          <dt>Production</dt>
          <dd>{view.tier ? productionPerTick.toFixed(1) : '—'}</dd>
        </div>
        <div>
          <dt>Castle</dt>
          <dd>{view.garrison ? `${Math.round(view.garrison)} men` : '—'}</dd>
        </div>
        <div>
          <dt>Terrain</dt>
          <dd className={info?.terrain && info.terrain !== 'plains' ? `terrain--${info.terrain}` : undefined}>
            {TERRAIN_LABEL[info?.terrain ?? 'plains']}
          </dd>
        </div>
        {info?.resource ? (
          <div>
            <dt>Resource</dt>
            <dd className="terrain--wheat">🌾 Wheat</dd>
          </div>
        ) : null}
      </dl>

      {improving ? (
        <div className="siege-bar" title="A worker is raising this tract's own output">
          <span
            className="siege-bar__fill"
            style={{ width: `${(1 - improving.ticksRemaining / Math.max(1, improving.totalTicks)) * 100}%` }}
          />
          <span className="siege-bar__label">
            {improving.kind === 'farm' ? 'Farming' : 'Mining'} ·{' '}
            {Math.round((1 - improving.ticksRemaining / Math.max(1, improving.totalTicks)) * 100)}%
          </span>
        </div>
      ) : null}

      {raisingBuilding ? (
        <div className="siege-bar" title="The settlement is raising a building">
          <span
            className="siege-bar__fill"
            style={{ width: `${(1 - raisingBuilding.ticksRemaining / Math.max(1, raisingBuilding.totalTicks)) * 100}%` }}
          />
          <span className="siege-bar__label">
            Raising {findBuilding(raisingBuilding.buildingId)?.name ?? 'a building'} ·{' '}
            {Math.round((1 - raisingBuilding.ticksRemaining / Math.max(1, raisingBuilding.totalTicks)) * 100)}%
          </span>
        </div>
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
            {Math.round(view.battle.attackerStrength)} ⚔ {Math.round(view.battle.defenderStrength)}
          </span>
        </div>
      ) : null}

      {view.siege && view.siege.progress > 0 && view.siege.progress < 1 ? (
        <div className="siege-bar" title="This county is being taken">
          <span className="siege-bar__fill" style={{ width: `${view.siege.progress * 100}%` }} />
          <span className="siege-bar__label">
            {view.siege.kind === 'siege' ? 'Under siege' : 'Being occupied'} ·{' '}
            {Math.round(view.siege.progress * 100)}%
          </span>
        </div>
      ) : null}

      {mine ? (
        <div className="county-panel__orders">
          {!view.tier ? (
            settlersHere.length > 0 ? (
              <button
                type="button"
                className="order-button"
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
          ) : upgrade ? (
            <button
              type="button"
              className="order-button"
              disabled={stats.gold < TIERS[upgrade].upgradeCost}
              onClick={() => order({ order: 'upgrade-settlement', playerId: PLAYER_ID, countyId: selected })}
            >
              Raise to {TIERS[upgrade].displayName} <span>{TIERS[upgrade].upgradeCost}g</span>
            </button>
          ) : (
            <p className="county-panel__note">A city is as large as a settlement grows.</p>
          )}

          {!view.garrison ? (
            <button
              type="button"
              className="order-button"
              disabled={stats.gold < CASTLE_BUILD_COST}
              onClick={() => order({ order: 'build-castle', playerId: PLAYER_ID, countyId: selected })}
            >
              Build a castle <span>{CASTLE_BUILD_COST}g</span>
            </button>
          ) : null}

          {view.tier && !raisingBuilding && availableBuildings.length > 0 ? (
            <div className="monument-list">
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
                    {building.name} <span>{building.goldCost}g · {turnsLabel(building.buildTicks)}</span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {buildingMonument ? (
            <p className="county-panel__note monument-note">
              🏛️ Raising {findMonument(buildingMonument.monumentId)?.name ?? 'a wonder'} ·{' '}
              {Math.round((1 - buildingMonument.ticksRemaining / Math.max(1, buildingMonument.totalTicks)) * 100)}%
            </p>
          ) : view.monumentBuilt ? (
            <p className="county-panel__note monument-note">
              🏛️ {findMonument(view.monumentBuilt)?.name ?? 'A wonder'} stands here.
            </p>
          ) : view.tier ? (
            <div className="monument-list">
              {availableMonuments.map((monument) => {
                const claimedBy = worldMonuments[monument.id];
                const taken = claimedBy !== undefined;
                const affordable = stats.gold >= monument.goldCost && stats.research >= monument.researchCost;
                return (
                  <button
                    key={monument.id}
                    type="button"
                    className="order-button order-button--quiet"
                    disabled={taken || !affordable}
                    title={
                      taken
                        ? claimedBy === PLAYER_ID
                          ? `You have already raised ${monument.name}.`
                          : `${kingdomName(claimedBy)} has already raised ${monument.name}.`
                        : monument.description
                    }
                    onClick={() =>
                      order({ order: 'build-monument', playerId: PLAYER_ID, countyId: selected, monumentId: monument.id })
                    }
                  >
                    {monument.name}{' '}
                    <span>
                      {taken
                        ? 'Already raised'
                        : `${monument.goldCost}g · ${monument.researchCost} research · ${turnsLabel(monument.buildTicks)}`}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {view.tier ? (
            <button
              type="button"
              className="order-button order-button--quiet"
              disabled={!settlerAffordable}
              title={
                settlerAffordable
                  ? undefined
                  : `Needs ${SETTLER_GOLD_COST}g and ${SETTLER_POPULATION_COST} people to spare`
              }
              onClick={() => order({ order: 'train-settler', playerId: PLAYER_ID, countyId: selected })}
            >
              Train a settler <span>{SETTLER_GOLD_COST}g · {turnsLabel(settlerTicks)}</span>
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
                {WORKER_GOLD_COST}g · {turnsLabel(workerTrainTicks(productionPerTick))}
              </span>
            </button>
          ) : null}

          {view.tier ? (
            <div className="muster">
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
                      {IRON_TYPE_LABEL[type]} needs {unlockRequirement(type)?.name ?? 'a technology'} researched first.
                    </p>
                  ))}
                  <p className="county-panel__note county-panel__note--quiet">
                    {composition.infantry} infantry
                    {ironCost > 0 ? ` · needs ${ironCost} iron (you have ${Math.floor(stats.iron)})` : ''}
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
                Summon the levy <span>{levyCost}g · {turnsLabel(musterTicks(levyMen, productionPerTick))}</span>
              </button>
              {!canMuster ? (
                <p className="county-panel__note">
                  {stats.levyAvailable < MIN_LEVY
                    ? 'Your lands cannot spare the men yet — settlements need people first.'
                    : levyCeiling < MIN_LEVY
                      ? `Not enough gold to pay a levy — you need ${Math.ceil(MIN_LEVY * LEVY_GOLD_PER_MAN)}g.`
                      : 'Not enough iron for that many Cavalry or Siege Engines.'}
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
              {warTicks < MIN_WAR_TICKS ? `Sue for peace in ${turnsLabel(MIN_WAR_TICKS - warTicks)}` : 'Sue for peace'}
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
              className="order-button"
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
            <div key={t.id} className="muster-progress" title="Colonists are being made ready">
              <span
                className="muster-progress__fill"
                style={{ width: `${(1 - t.ticksRemaining / Math.max(1, t.totalTicks)) * 100}%` }}
              />
              <span className="muster-progress__label">Settlers · {turnsLabel(t.ticksRemaining)}</span>
            </div>
          ))}
        </div>
      ) : null}

      {gathering.length > 0 ? (
        <div className="muster-list">
          <h3>Gathering</h3>
          {gathering.map((m) => (
            <div key={m.id} className="muster-progress" title="Men are walking in from the villages">
              <span
                className="muster-progress__fill"
                style={{ width: `${(1 - m.ticksRemaining / Math.max(1, m.totalTicks)) * 100}%` }}
              />
              <span className="muster-progress__label">
                {Math.round(m.men)} men · {turnsLabel(m.ticksRemaining)}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {training.length > 0 ? (
        <div className="muster-list">
          <h3>Training</h3>
          {training.map((t) => (
            <div key={t.id} className="muster-progress" title="A worker is being made ready">
              <span
                className="muster-progress__fill"
                style={{ width: `${(1 - t.ticksRemaining / Math.max(1, t.totalTicks)) * 100}%` }}
              />
              <span className="muster-progress__label">Worker · {turnsLabel(t.ticksRemaining)}</span>
            </div>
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
                  Raise a {improvementKind === 'farm' ? 'Farm' : 'Mine'}{' '}
                  <span>
                    +{Math.round(improvementBonus * 100)}% {improvementKind === 'farm' ? 'income' : 'iron'}
                  </span>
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
