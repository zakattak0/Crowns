import { useGameStore } from '../state/gameStore';

function colorToHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/** Public standings for every nation: who's biggest, and how you compare. */
export function StatsPanel() {
  const open = useGameStore((s) => s.statsPanelOpen);
  const setOpen = useGameStore((s) => s.setStatsPanelOpen);
  const nations = useGameStore((s) => s.nations);

  const nationList = Object.values(nations).sort((a, b) => b.stats.tileCount - a.stats.tileCount);
  if (nationList.length === 0) return null;

  if (!open) {
    return (
      <button type="button" className="panel-toggle" onClick={() => setOpen(true)}>
        📊 Standings
      </button>
    );
  }

  const totalOwned = nationList.reduce((sum, n) => sum + n.stats.tileCount, 0) || 1;

  return (
    <div className="stats-panel">
      <div className="stats-panel__header">
        <h2>Standings</h2>
        <button type="button" className="stats-panel__close" onClick={() => setOpen(false)} aria-label="Close">
          ×
        </button>
      </div>
      <div className="stats-panel__scroll">
        {nationList.map((nation, index) => (
          <div key={nation.id} className={`nation-row${nation.isHuman ? ' nation-row--you' : ''}`}>
            <span className="nation-row__rank">{index + 1}</span>
            <span className="nation-row__swatch" style={{ background: colorToHex(nation.color) }} />
            <span className="nation-row__name">
              {nation.name}
              {nation.isMinor ? <span className="nation-row__tag">city state</span> : null}
            </span>
            <span className="nation-row__tiles">{nation.stats.tileCount.toLocaleString()}</span>
            <span className="nation-row__share">{((nation.stats.tileCount / totalOwned) * 100).toFixed(1)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}
