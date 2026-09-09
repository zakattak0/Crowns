import { BUILDING_DEFINITIONS, BuildingType, buildingCost } from '../../sim/economy/BuildingType';
import { NUKE_GOLD_COST } from '../../sim/military/NukeExecution';
import { useGameStore } from '../state/gameStore';

const BUILD_OPTIONS = [
  BuildingType.Farm,
  BuildingType.Factory,
  BuildingType.City,
  BuildingType.Port,
  BuildingType.Silo,
];

export function BuildMenu() {
  const actionMode = useGameStore((s) => s.actionMode);
  const setActionMode = useGameStore((s) => s.setActionMode);
  const { gold, buildingCounts } = useGameStore((s) => s.playerStats);

  const nukeSelected = actionMode === 'nuke';
  const nukeAffordable = gold >= NUKE_GOLD_COST;
  const nukeUnlocked = buildingCounts.silo > 0;

  return (
    <div className="build-menu">
      {BUILD_OPTIONS.map((type) => {
        const def = BUILDING_DEFINITIONS[type];
        // Must use the same count the sim escalates from, or the button
        // advertises a price the build order will refuse to honour.
        const owned = buildingCounts[type];
        const cost = buildingCost(type, owned);
        const selected = actionMode === type;
        const affordable = gold >= cost;
        return (
          <button
            key={type}
            type="button"
            className={`build-button${selected ? ' build-button--selected' : ''}`}
            disabled={!affordable}
            title={`${def.displayName} — ${def.description}${owned > 0 ? ` (you own ${owned}; each one raises the price)` : ''}`}
            onClick={() => setActionMode(selected ? null : type)}
          >
            <span className="build-button__icon">{def.icon}</span>
            <span className="build-button__label">
              {def.displayName}
              {owned > 0 ? <span className="build-button__owned">×{owned}</span> : null}
            </span>
            <span className="build-button__cost">{affordable ? `${cost}g` : `${cost}g — need more`}</span>
          </button>
        );
      })}

      {actionMode !== null && actionMode !== 'nuke' ? (
        <p className="build-menu__hint">
          Click to place as many as you like — <kbd>Esc</kbd> or right-click to stop
        </p>
      ) : null}

      <button
        type="button"
        className={`build-button build-button--nuke${nukeSelected ? ' build-button--selected' : ''}`}
        disabled={!nukeUnlocked || !nukeAffordable}
        title={nukeUnlocked ? 'Launch a nuclear strike on enemy territory' : 'Build a Silo first'}
        onClick={() => setActionMode(nukeSelected ? null : 'nuke')}
      >
        <span className="build-button__icon">☢️</span>
        <span className="build-button__label">Nuke</span>
        <span className="build-button__cost">{nukeUnlocked ? `${NUKE_GOLD_COST}g` : 'needs Silo'}</span>
      </button>
    </div>
  );
}
