import { playerCommands } from '../state/commandBridge';
import { useGameStore } from '../state/gameStore';

function formatBalance(value: number): string {
  const perSecond = value * 12; // sim runs at 12 ticks/sec
  const sign = perSecond >= 0 ? '+' : '';
  return `${sign}${perSecond.toFixed(1)}/s`;
}

interface SupplyRowProps {
  icon: string;
  label: string;
  stock: number;
  balance: number;
  shortage: boolean;
  fix: string;
}

function SupplyRow({ icon, label, stock, balance, shortage, fix }: SupplyRowProps) {
  const state = shortage ? 'critical' : balance < 0 ? 'falling' : 'ok';
  return (
    <div className={`supply supply--${state}`}>
      <span className="supply__icon">{icon}</span>
      <span className="supply__label">{label}</span>
      <span className="supply__stock">{Math.floor(stock).toLocaleString()}</span>
      <span className="supply__rate">{formatBalance(balance)}</span>
      {state !== 'ok' && <span className="supply__warning">{shortage ? fix : 'running down'}</span>}
    </div>
  );
}

/**
 * The command panel: the two sliders that define the game's strategic
 * tension, plus the upkeep readouts that tell you whether your economy can
 * actually sustain what you've conquered.
 */
export function RatioControls() {
  const {
    troops,
    workers,
    targetTroopRatio,
    attackRatio,
    committedForce,
    food,
    supplies,
    foodBalance,
    supplyBalance,
    foodShortage,
    supplyShortage,
  } = useGameStore((s) => s.playerStats);

  const troopPercent = Math.round(targetTroopRatio * 100);
  const attackPercent = Math.round(attackRatio * 100);
  const committed = Math.floor(committedForce);

  return (
    <div className="command-panel">
      <h2 className="command-panel__title">Command</h2>

      <div className="command-panel__section">
        <div className="ratio__header">
          <span>Troops vs. Workers</span>
          <strong>
            {troopPercent}% / {100 - troopPercent}%
          </strong>
        </div>
        <input
          type="range"
          min={0}
          max={100}
          value={troopPercent}
          className="slider"
          aria-label="Troop to worker ratio"
          onChange={(e) => playerCommands()?.setRatios({ targetTroopRatio: Number(e.target.value) / 100 })}
        />
        <div className="ratio__readout">
          <span>⚔️ {Math.floor(troops).toLocaleString()} troops</span>
          <span>👷 {Math.floor(workers).toLocaleString()} workers</span>
        </div>
      </div>

      <div className="command-panel__section">
        <div className="ratio__header">
          <span>Attack ratio</span>
          <strong>{attackPercent}%</strong>
        </div>
        <input
          type="range"
          min={1}
          max={100}
          value={attackPercent}
          className="slider"
          aria-label="Attack ratio"
          onChange={(e) => playerCommands()?.setRatios({ attackRatio: Number(e.target.value) / 100 })}
        />
        <div className="ratio__readout">
          <span>Sends {Math.floor(troops * attackRatio).toLocaleString()} per attack</span>
          {committed > 0 && <span className="ratio__committed">⚡ {committed.toLocaleString()} in the field</span>}
        </div>
      </div>

      <div className="command-panel__section command-panel__section--upkeep">
        <div className="ratio__header">
          <span>Upkeep</span>
        </div>
        <SupplyRow
          icon="🌾"
          label="Food"
          stock={food}
          balance={foodBalance}
          shortage={foodShortage}
          fix="starving — build farms"
        />
        <SupplyRow
          icon="📦"
          label="Supplies"
          stock={supplies}
          balance={supplyBalance}
          shortage={supplyShortage}
          fix="deserting — build factories"
        />
      </div>

      <p className="command-panel__hint">Right-click a distant shore to launch a naval invasion.</p>
    </div>
  );
}
