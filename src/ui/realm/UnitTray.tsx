import { PLAYER_ID } from '../../render/RealmSession';
import { useRealmStore } from '../state/realmStore';

/**
 * Every one of the crown's own units, armies and colonists alike, in one
 * row along the bottom — picking one up used to mean hunting for it on the
 * map or digging through whatever county it happened to be standing in.
 * Clicking a chip here selects it (the same selection the map and the unit
 * panel already share) and glides the camera to wherever it actually is.
 */
export function UnitTray() {
  const armies = useRealmStore((s) => s.armies);
  const settlers = useRealmStore((s) => s.settlers);
  const selectedArmy = useRealmStore((s) => s.selectedArmy);
  const selectedSettler = useRealmStore((s) => s.selectedSettler);
  const waitingArmies = useRealmStore((s) => s.waitingArmies);
  const waitingSettlers = useRealmStore((s) => s.waitingSettlers);
  const selectArmy = useRealmStore((s) => s.selectArmy);
  const selectSettler = useRealmStore((s) => s.selectSettler);
  const selectCounty = useRealmStore((s) => s.selectCounty);
  const panToCounty = useRealmStore((s) => s.panToCounty);

  const ownArmies = Object.values(armies)
    .filter((army) => army.ownerId === PLAYER_ID)
    .sort((a, b) => b.men - a.men);
  const ownSettlers = Object.values(settlers)
    .filter((settler) => settler.ownerId === PLAYER_ID)
    .sort((a, b) => a.role.localeCompare(b.role));

  if (ownArmies.length === 0 && ownSettlers.length === 0) return null;

  const jumpTo = (countyId: number) => {
    selectCounty(countyId);
    panToCounty(countyId);
  };

  return (
    <div className="unit-tray">
      {ownArmies.map((army) => {
        const marching = army.route.length > 0;
        const waiting = waitingArmies.has(army.id);
        return (
          <button
            key={`army-${army.id}`}
            type="button"
            className={`unit-tray__chip${selectedArmy === army.id ? ' unit-tray__chip--selected' : ''}`}
            title={`${Math.round(army.men)} men${marching ? ' · marching' : waiting ? ' · waiting' : ''}`}
            onClick={() => {
              selectArmy(army.id);
              jumpTo(army.countyId);
            }}
          >
            <span className="unit-tray__icon">⚔️</span>
            <span className="unit-tray__label">{Math.round(army.men)}</span>
            {marching ? <span className="unit-tray__badge">➜</span> : waiting ? <span className="unit-tray__badge">✓</span> : null}
          </button>
        );
      })}
      {ownSettlers.map((settler) => {
        const marching = settler.route.length > 0;
        const waiting = waitingSettlers.has(settler.id);
        const isWorker = settler.role === 'worker';
        return (
          <button
            key={`settler-${settler.id}`}
            type="button"
            className={`unit-tray__chip${selectedSettler === settler.id ? ' unit-tray__chip--selected' : ''}`}
            title={`${isWorker ? 'Worker' : 'Settlers'}${marching ? ' · marching' : waiting ? ' · waiting' : ''}`}
            onClick={() => {
              selectSettler(settler.id);
              jumpTo(settler.countyId);
            }}
          >
            <span className="unit-tray__icon">{isWorker ? '🛠️' : '🧑‍🌾'}</span>
            <span className="unit-tray__label">{isWorker ? 'Worker' : 'Settlers'}</span>
            {marching ? <span className="unit-tray__badge">➜</span> : waiting ? <span className="unit-tray__badge">✓</span> : null}
          </button>
        );
      })}
    </div>
  );
}
