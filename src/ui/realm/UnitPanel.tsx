import { useState } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { MIN_HOST } from '../../sim/realm/Armies';
import { monthlyAttrition, supplyLimitFor } from '../../sim/realm/Supply';
import { UNIT_STATS, UnitType } from '../../sim/realm/UnitTypes';
import { useRealmStore } from '../state/realmStore';

/**
 * What to actually do with one selected unit — Wait, Disband, a split for an
 * army, a march already under way. Sits right below the county panel rather
 * than replacing it: the county it's standing in (found a village here,
 * raise a building, muster a levy) is still worth seeing and using at the
 * same time a unit happens to be selected there, so this only ever carries
 * what the county panel doesn't already say — never a second copy of a
 * settlement's own facts.
 */
export function UnitPanel() {
  const selectedArmy = useRealmStore((s) => s.selectedArmy);
  const selectedSettler = useRealmStore((s) => s.selectedSettler);
  const armies = useRealmStore((s) => s.armies);
  const settlers = useRealmStore((s) => s.settlers);
  const improvements = useRealmStore((s) => s.improvements);
  const counties = useRealmStore((s) => s.counties);
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const countyState = useRealmStore((s) => s.countyState);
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
    const divisible = own && !marching && men >= MIN_HOST * 2;

    // Supply where the host stands: every one of your hosts in the county eats
    // from the same land (Supply.ts) — anything over the limit goes hungry.
    const land = countyState[army.countyId];
    const limit = supplyLimitFor(counties[army.countyId]?.terrain, land?.tier, land?.owner === PLAYER_ID);
    const fedHere = Object.values(armies)
      .filter((other) => other.ownerId === PLAYER_ID && other.countyId === army.countyId)
      .reduce((sum, other) => sum + other.men, 0);
    const hungerPerMonth = Math.round(monthlyAttrition(fedHere, limit));
    const supplyLine = (
      <p className={`unit-panel__supply${hungerPerMonth > 0 ? ' unit-panel__supply--hungry' : ''}`}>
        {hungerPerMonth > 0
          ? `${Math.round(fedHere).toLocaleString()} men here, but the land feeds ${limit.toLocaleString()}: about ${hungerPerMonth} lost to hunger each month. Split the host or move to friendlier ground.`
          : `Supplied: the land here feeds up to ${limit.toLocaleString()} of your men.`}
      </p>
    );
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
          <h3>
            {men.toLocaleString()} men{breakdown ? ` · ${breakdown}` : ''}
          </h3>
          <button type="button" className="unit-panel__close" onClick={() => selectArmy(null)}>
            ✕
          </button>
        </header>
        <p className="unit-panel__status">
          {!own
            ? (kingdoms[army.ownerId]?.name ?? 'A rival host')
            : marching
              ? `Marching to ${countyName(army.route[army.route.length - 1])}`
              : `Standing in ${countyName(army.countyId)} — right-click a county to march`}
        </p>
        {own ? supplyLine : null}

        {own ? (
          <div className="unit-panel__orders">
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
            ) : null}

            <ConfirmDisband
              key={army.id}
              what={`${men.toLocaleString()} men`}
              onConfirm={() => {
                order({ order: 'disband-army', playerId: PLAYER_ID, armyId: army.id });
                selectArmy(null);
              }}
            />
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
    const busy = settler.role === 'worker' && Boolean(improvements[settler.countyId]) && !marching;
    const label = settler.role === 'worker' ? 'Worker' : 'Settlers';

    return (
      <div className="unit-panel">
        <header className="unit-panel__header">
          <h3>{label}</h3>
          <button type="button" className="unit-panel__close" onClick={() => selectSettler(null)}>
            ✕
          </button>
        </header>
        <p className="unit-panel__status">
          {!own
            ? (kingdoms[settler.ownerId]?.name ?? 'A rival crown')
            : marching
              ? `Walking to ${countyName(settler.route[settler.route.length - 1])}`
              : busy
                ? `Improving ${countyName(settler.countyId)}`
                : `Standing in ${countyName(settler.countyId)} — right-click a county to send it`}
        </p>

        {own ? (
          <div className="unit-panel__orders">
            {marching ? (
              <button
                type="button"
                className="order-button order-button--quiet"
                onClick={() => order({ order: 'halt-settler', playerId: PLAYER_ID, settlerId: settler.id })}
              >
                Halt the march
              </button>
            ) : null}

            {!busy ? (
              <ConfirmDisband
                key={settler.id}
                what={settler.role === 'worker' ? 'this worker' : 'these settlers'}
                onConfirm={() => {
                  order({ order: 'disband-settler', playerId: PLAYER_ID, settlerId: settler.id });
                  selectSettler(null);
                }}
              />
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return null;
}

/**
 * Disbanding is the one order that can't be taken back, so it asks twice:
 * the first click only asks, and only the second — on a button that says
 * exactly what goes — carries it out. Keyed by unit, so picking another
 * unit never inherits a half-made decision.
 */
function ConfirmDisband({ what, onConfirm }: { what: string; onConfirm: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="order-button order-button--war" onClick={() => setAsking(true)}>
        Disband
      </button>
    );
  }
  return (
    <div className="confirm-disband" role="alertdialog" aria-label="Confirm disbanding">
      <p className="confirm-disband__question">Disband {what}? This can't be undone.</p>
      <div className="confirm-disband__choices">
        <button type="button" className="order-button order-button--war" onClick={onConfirm}>
          Disband {what}
        </button>
        <button type="button" className="order-button" onClick={() => setAsking(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
