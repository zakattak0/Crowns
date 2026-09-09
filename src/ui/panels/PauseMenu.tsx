import { useGameStore } from '../state/gameStore';

/**
 * In-game menu. Opening it pauses the world, so stepping away or restarting
 * never costs you ground while you decide.
 */
export function PauseMenu() {
  const open = useGameStore((s) => s.menuOpen);
  const setMenuOpen = useGameStore((s) => s.setMenuOpen);
  const restartGame = useGameStore((s) => s.restartGame);
  const returnToMenu = useGameStore((s) => s.returnToMenu);
  const gameOver = useGameStore((s) => s.gameOver);

  // The game-over screen has its own choices; don't stack menus on top of it.
  if (!open || gameOver) return null;

  return (
    <div className="modal-backdrop">
      <div className="modal modal--compact">
        <h2 className="modal__title--small">Paused</h2>
        <div className="menu-actions">
          <button type="button" className="primary-button" onClick={() => setMenuOpen(false)}>
            Resume
          </button>
          <button type="button" className="secondary-button" onClick={restartGame}>
            Restart — same map and rivals
          </button>
          <button type="button" className="secondary-button secondary-button--danger" onClick={returnToMenu}>
            Quit to main menu
          </button>
        </div>
      </div>
    </div>
  );
}
