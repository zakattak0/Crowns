import { PLAYER_ID } from '../../render/RealmSession';
import { UNIT_TYPES, type UnitType } from '../../sim/realm/UnitTypes';
import { UNIT_ICON } from '../art';
import { useRealmStore, type ArmyView } from '../state/realmStore';
import { useTutorialTarget } from './Tutorial';

/** The troop type a host is mostly made of — what its chip shows. Plain Infantry when the mix isn't known. */
function mainType(army: ArmyView): UnitType {
  const composition = army.composition;
  if (!composition) return 'infantry';
  return UNIT_TYPES.reduce((best, type) => ((composition[type] ?? 0) > (composition[best] ?? 0) ? type : best), 'infantry' as UnitType);
}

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
  const selectArmy = useRealmStore((s) => s.selectArmy);
  const selectSettler = useRealmStore((s) => s.selectSettler);
  const selectCounty = useRealmStore((s) => s.selectCounty);
  const panToCounty = useRealmStore((s) => s.panToCounty);
  const pointedAt = useTutorialTarget('unit-tray');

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
    <div className={`unit-tray${pointedAt ? ' tutorial-target' : ''}`}>
      {ownArmies.map((army) => {
        const marching = army.route.length > 0;
        return (
          <button
            key={`army-${army.id}`}
            type="button"
            className={`unit-tray__chip${selectedArmy === army.id ? ' unit-tray__chip--selected' : ''}`}
            title={`${Math.round(army.men)} men${marching ? ' · marching' : ''}`}
            onClick={() => {
              selectArmy(army.id);
              jumpTo(army.countyId);
            }}
          >
            <img className="unit-tray__icon" src={UNIT_ICON[mainType(army)]} alt="Host" width={26} height={26} />
            <span className="unit-tray__label">{Math.round(army.men)}</span>
            <StatusDot marching={marching} />
          </button>
        );
      })}
      {ownSettlers.map((settler) => {
        const marching = settler.route.length > 0;
        const isWorker = settler.role === 'worker';
        return (
          <button
            key={`settler-${settler.id}`}
            type="button"
            className={`unit-tray__chip${selectedSettler === settler.id ? ' unit-tray__chip--selected' : ''}`}
            title={`${isWorker ? 'Worker' : 'Settlers'}${marching ? ' · marching' : ''}`}
            onClick={() => {
              selectSettler(settler.id);
              jumpTo(settler.countyId);
            }}
          >
            <img className="unit-tray__icon" src={UNIT_ICON[isWorker ? 'worker' : 'settlers']} alt="" width={26} height={26} />
            <span className="unit-tray__label unit-tray__label--word">{isWorker ? 'Worker' : 'Settlers'}</span>
            <StatusDot marching={marching} />
          </button>
        );
      })}
    </div>
  );
}

/** A gold dot for a unit on the road; nothing for one standing still. */
function StatusDot({ marching }: { marching: boolean }) {
  return marching ? <span className="unit-tray__badge unit-tray__badge--marching" /> : null;
}
