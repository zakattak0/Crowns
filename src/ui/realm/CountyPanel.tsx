import { useState } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { Relation } from '../../sim/diplomacy/Diplomacy';
import { MIN_HOST } from '../../sim/realm/Armies';
import { CASTLE_BUILD_COST, nextTier, TIERS, UNCLAIMED, villageFoundCost } from '../../sim/realm/Realm';
import { LEVY_GOLD_PER_MAN } from '../../sim/realm/RealmEconomy';
import { MIN_LEVY } from '../../sim/realm/RealmSimulation';
import { useRealmStore, type ArmyView } from '../state/realmStore';

/** Matches the session's tick rate, so a countdown reads in real seconds. */
const TICKS_PER_SECOND = 12;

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
  const stats = useRealmStore((s) => s.stats);
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const relations = useRealmStore((s) => s.relations);
  const selectedArmy = useRealmStore((s) => s.selectedArmy);
  const selectArmy = useRealmStore((s) => s.selectArmy);
  const order = useRealmStore((s) => s.order);

  // How many men the next muster calls up. Kept as a share of what the realm
  // can spare so it stays sensible as the kingdom grows, rather than a number
  // that goes stale the moment a town fills up.
  const [levyShare, setLevyShare] = useState(0.5);

  if (selected === null) {
    return (
      <div className="county-panel county-panel--empty">
        <p>Select a county to govern it.</p>
      </div>
    );
  }

  const info = counties[selected];
  const view = countyState[selected] ?? { owner: UNCLAIMED };
  const mine = view.owner === PLAYER_ID;
  const holder = view.owner === UNCLAIMED ? undefined : kingdoms[view.owner];
  const relation = holder && !mine ? (relations[holder.id] ?? Relation.Neutral) : undefined;
  const here = Object.values(armies).filter((a) => a.countyId === selected);
  const gathering = Object.values(allMusters).filter((m) => m.countyId === selected);

  const upgrade = view.tier ? nextTier(view.tier) : undefined;
  // Each settlement a crown already administers makes the next one dearer.
  const foundCost = villageFoundCost(stats.settlementCount);

  // You can only call up men you have and can pay for, so the slider's top
  // end is whichever runs out first.
  const affordable = stats.gold / LEVY_GOLD_PER_MAN;
  const levyCeiling = Math.floor(Math.min(stats.levyAvailable, affordable));
  const levyMen = Math.max(MIN_LEVY, Math.round(levyCeiling * levyShare));
  const levyCost = Math.round(levyMen * LEVY_GOLD_PER_MAN);
  const canMuster = levyCeiling >= MIN_LEVY;

  return (
    <div className="county-panel">
      <header className="county-panel__header">
        <h2>{info?.name ?? 'County'}</h2>
        <span className="county-panel__holder">
          {mine ? 'Your demesne' : (holder?.name ?? 'Unclaimed')}
          {relation && relation !== Relation.Neutral ? ` · ${relation}` : ''}
        </span>
      </header>

      <dl className="county-facts">
        <div>
          <dt>Settlement</dt>
          <dd>{view.tier ? TIERS[view.tier].displayName : 'None'}</dd>
        </div>
        <div>
          <dt>People</dt>
          <dd>{Math.round(view.population ?? 0).toLocaleString()}</dd>
        </div>
        <div>
          <dt>Castle</dt>
          <dd>{view.garrison ? `${Math.round(view.garrison)} men` : '—'}</dd>
        </div>
      </dl>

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
            <button
              type="button"
              className="order-button"
              disabled={stats.gold < foundCost}
              title={`Dearer with every settlement you hold — you have ${stats.settlementCount}`}
              onClick={() => order({ order: 'found-village', playerId: PLAYER_ID, countyId: selected })}
            >
              Found a village <span>{foundCost}g</span>
            </button>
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

          <div className="muster">
            <label className="muster__row">
              <span>Levy</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={levyShare}
                disabled={!canMuster}
                onChange={(event) => setLevyShare(Number(event.target.value))}
              />
              <output>{canMuster ? `${levyMen} men` : '—'}</output>
            </label>
            <button
              type="button"
              className="order-button"
              disabled={!canMuster}
              onClick={() => order({ order: 'raise-army', playerId: PLAYER_ID, countyId: selected, men: levyMen })}
            >
              Summon the levy <span>{levyCost}g</span>
            </button>
            {!canMuster ? (
              <p className="county-panel__note">
                {stats.levyAvailable < MIN_LEVY
                  ? 'Your lands cannot spare the men yet — settlements need people first.'
                  : `Not enough gold to pay a levy — you need ${Math.ceil(MIN_LEVY * LEVY_GOLD_PER_MAN)}g.`}
              </p>
            ) : null}
          </div>
        </div>
      ) : holder ? (
        <div className="county-panel__orders">
          {relation === Relation.War ? (
            <button
              type="button"
              className="order-button order-button--quiet"
              onClick={() => order({ order: 'make-peace', playerId: PLAYER_ID, targetId: holder.id })}
            >
              Sue for peace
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
                {Math.round(m.men)} men · {Math.max(0, Math.ceil(m.ticksRemaining / TICKS_PER_SECOND))}s
              </span>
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
              onSplit={(men) => order({ order: 'split-army', playerId: PLAYER_ID, armyId: army.id, men })}
              onHalt={() => order({ order: 'halt-army', playerId: PLAYER_ID, armyId: army.id })}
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
  onSplit: (men: number) => void;
  onHalt: () => void;
}

/**
 * One host, and what can be done with it. Dividing a host is done here rather
 * than on the map because it is a number, not a place — the map handles where
 * it goes.
 */
function ArmyRow({ army, countyName, color, ownerName, selected, onSelect, onSplit, onHalt }: ArmyRowProps) {
  const own = army.ownerId === PLAYER_ID;
  const men = Math.round(army.men);
  const marching = army.route.length > 0;
  const [share, setShare] = useState(0.5);

  const divisible = !marching && men >= MIN_HOST * 2;
  // Never propose a split that would leave either half too small to be a host.
  const detached = Math.min(men - MIN_HOST, Math.max(MIN_HOST, Math.round(men * share)));

  return (
    <div className={`army-entry${selected ? ' army-entry--selected' : ''}`}>
      <button type="button" className="army-row" disabled={!own} onClick={onSelect}>
        <span className="army-row__swatch" style={{ background: `#${color.toString(16).padStart(6, '0')}` }} />
        <span className="army-row__men">{men} men</span>
        <span className="army-row__hint">
          {!own
            ? ownerName
            : marching
              ? `marching to ${countyName(army.route[army.route.length - 1])}`
              : selected
                ? 'right-click a county to march'
                : 'select'}
        </span>
      </button>

      {own && selected ? (
        <div className="army-orders">
          {divisible ? (
            <label className="army-orders__split">
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={share}
                onChange={(event) => setShare(Number(event.target.value))}
              />
              <button type="button" className="order-button order-button--quiet" onClick={() => onSplit(detached)}>
                Detach <span>{detached} men</span>
              </button>
            </label>
          ) : null}
          {marching ? (
            <button type="button" className="order-button order-button--quiet" onClick={onHalt}>
              Halt the march
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
