import { HUMAN_PLAYER_ID } from '../../render/GameSession';
import { useGameStore } from '../state/gameStore';

const REASON_TEXT = {
  territory: 'controlling 80% of the world’s land',
  elimination: 'eliminating every rival nation',
} as const;

export function GameOverModal() {
  const gameOver = useGameStore((s) => s.gameOver);
  const nations = useGameStore((s) => s.nations);
  const returnToMenu = useGameStore((s) => s.returnToMenu);

  if (!gameOver) return null;

  const winner = nations[gameOver.winnerId];
  const won = gameOver.winnerId === HUMAN_PLAYER_ID;
  const top = Object.values(nations)
    .sort((a, b) => b.stats.tileCount - a.stats.tileCount)
    .slice(0, 6);

  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h1 className={won ? 'modal__title modal__title--win' : 'modal__title'}>{won ? 'Victory' : 'Defeat'}</h1>
        <p className="modal__subtitle">
          {winner?.name ?? 'A nation'} won by {REASON_TEXT[gameOver.reason]}.
        </p>
        <div className="modal__table">
          {top.map((nation, index) => (
            <div key={nation.id} className={`nation-row${nation.isHuman ? ' nation-row--you' : ''}`}>
              <span className="nation-row__rank">{index + 1}</span>
              <span
                className="nation-row__swatch"
                style={{ background: `#${nation.color.toString(16).padStart(6, '0')}` }}
              />
              <span className="nation-row__name">{nation.name}</span>
              <span className="nation-row__tiles">{nation.stats.tileCount.toLocaleString()}</span>
            </div>
          ))}
        </div>
        <button type="button" className="primary-button" onClick={returnToMenu}>
          Back to Menu
        </button>
      </div>
    </div>
  );
}
