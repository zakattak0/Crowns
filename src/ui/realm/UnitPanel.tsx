import { useState } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { MIN_HOST } from '../../sim/realm/Armies';
import { UNIT_STATS, UnitType } from '../../sim/realm/UnitTypes';
import { useRealmStore } from '../state/realmStore';

/**
 * Everything you can do with one unit you've picked up — a different panel
 * from the county's own, because "what should this host do" and "what
 * should this place do" are different questions, and conflating them into
 * one panel meant a selected army's own orders only showed up buried inside
 * whatever county it happened to be standing in. Shown in place of the
 * county panel for as long as a unit is selected; picking the county itself
 * (or clicking empty water) hands the bottom-left panel back.
 */
export function UnitPanel() {
  const selectedArmy = useRealmStore((s) => s.selectedArmy);
  const selectedSettler = useRealmStore((s) => s.selectedSettler);
  const armies = useRealmStore((s) => s.armies);
  const settlers = useRealmStore((s) => s.settlers);
  const improvements = useRealmStore((s) => s.improvements);
  const counties = useRealmStore((s) => s.counties);
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const waitingArmies = useRealmStore((s) => s.waitingArmies);
  const waitingSettlers = useRealmStore((s) => s.waitingSettlers);
  const markArmyWaiting = useRealmStore((s) => s.markArmyWaiting);
  const markSettlerWaiting = useRealmStore((s) => s.markSettlerWaiting);
  const selectArmy = useRealmStore((s) => s.selectArmy);
  const selectSettler = useRealmStore((s) => s.selectSettler);
  const order = useRealmStore((s) => s.order);

  const [share, setShare] = useState(0.5);

  const countyName = (id: number) => counties[id]?.name ?? 'the field';

  if (selectedArmy !== null) {
    const army = armies[selectedArmy];
    if (!army) return null;
    const own = army.ownerId === PLAYER_ID;
    const marching = army.route.length > 0;
    const men = Math.round(army.men);
    const waiting = waitingArmies.has(army.id);
    const divisible = own && !marching && men >= MIN_HOST * 2;
    const detached = Math.min(men - MIN_HOST, Math.max(MIN_HOST, Math.round(men * share)));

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
      <div className="unit-panel">
        <header className="unit-panel__header">
          <h2>{men.toLocaleString()} men</h2>
          <button type="button" className="unit-panel__close" onClick={() => selectArmy(null)}>
            ✕
          </button>
        </header>
        <p className="unit-panel__subtitle">
          {own ? 'Your host' : (kingdoms[army.ownerId]?.name ?? 'A rival host')}
          {breakdown ? ` · ${breakdown}` : ' · Infantry'}
        </p>
        <dl className="county-facts">
          <div>
            <dt>Standing in</dt>
            <dd>{countyName(army.countyId)}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>{marching ? `Marching to ${countyName(army.route[army.route.length - 1])}` : 'Standing by'}</dd>
          </div>
        </dl>

        {own ? (
          <div className="unit-panel__orders">
            {!marching ? (
              <p className="county-panel__note">Right-click a county on the map to march there.</p>
            ) : null}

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
                <button
                  type="button"
                  className="order-button order-button--quiet"
                  onClick={() => order({ order: 'split-army', playerId: PLAYER_ID, armyId: army.id, men: detached })}
                >
                  Detach <span>{detached} men</span>
                </button>
              </label>
            ) : null}

            {marching ? (
              <button
                type="button"
                className="order-button order-button--quiet"
                onClick={() => order({ order: 'halt-army', playerId: PLAYER_ID, armyId: army.id })}
              >
                Halt the march
              </button>
            ) : (
              <button
                type="button"
                className={`order-button order-button--quiet${waiting ? ' order-button--active' : ''}`}
                onClick={() => markArmyWaiting(army.id)}
              >
                {waiting ? 'Waiting this turn ✓' : 'Wait'}
              </button>
            )}

            <button
              type="button"
              className="order-button order-button--war"
              onClick={() => {
                order({ order: 'disband-army', playerId: PLAYER_ID, armyId: army.id });
                selectArmy(null);
              }}
            >
              Disband
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (selectedSettler !== null) {
    const settler = settlers[selectedSettler];
    if (!settler) return null;
    const own = settler.ownerId === PLAYER_ID;
    const marching = settler.route.length > 0;
    const waiting = waitingSettlers.has(settler.id);
    const busy = settler.role === 'worker' && Boolean(improvements[settler.countyId]) && !marching;
    const label = settler.role === 'worker' ? 'Worker' : 'Settlers';

    return (
      <div className="unit-panel">
        <header className="unit-panel__header">
          <h2>{label}</h2>
          <button type="button" className="unit-panel__close" onClick={() => selectSettler(null)}>
            ✕
          </button>
        </header>
        <p className="unit-panel__subtitle">{own ? 'Yours' : (kingdoms[settler.ownerId]?.name ?? 'A rival crown')}</p>
        <dl className="county-facts">
          <div>
            <dt>Standing in</dt>
            <dd>{countyName(settler.countyId)}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              {marching
                ? `Walking to ${countyName(settler.route[settler.route.length - 1])}`
                : busy
                  ? 'Improving the land here'
                  : 'Standing by'}
            </dd>
          </div>
        </dl>

        {own ? (
          <div className="unit-panel__orders">
            {!marching && !busy ? (
              <p className="county-panel__note">Right-click a county on the map to send it there.</p>
            ) : null}

            {marching ? (
              <button
                type="button"
                className="order-button order-button--quiet"
                onClick={() => order({ order: 'halt-settler', playerId: PLAYER_ID, settlerId: settler.id })}
              >
                Halt the march
              </button>
            ) : busy ? null : (
              <button
                type="button"
                className={`order-button order-button--quiet${waiting ? ' order-button--active' : ''}`}
                onClick={() => markSettlerWaiting(settler.id)}
              >
                {waiting ? 'Waiting this turn ✓' : 'Wait'}
              </button>
            )}

            {!busy ? (
              <button
                type="button"
                className="order-button order-button--war"
                onClick={() => {
                  order({ order: 'disband-settler', playerId: PLAYER_ID, settlerId: settler.id });
                  selectSettler(null);
                }}
              >
                Disband
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return null;
}
