import { RealmCanvas } from './render/RealmCanvas';
import { CountyPanel } from './ui/realm/CountyPanel';
import { RealmFeed, RealmHud, RealmNotice, RealmSpeed } from './ui/realm/RealmHud';
import { RealmMenu } from './ui/realm/RealmMenu';
import { useRealmStore } from './ui/state/realmStore';
import './App.css';

function PauseMenu() {
  const open = useRealmStore((s) => s.menuOpen);
  const setMenuOpen = useRealmStore((s) => s.setMenuOpen);
  const restart = useRealmStore((s) => s.restart);
  const returnToMenu = useRealmStore((s) => s.returnToMenu);
  const gameOver = useRealmStore((s) => s.gameOver);

  if (!open || gameOver) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal modal--compact">
        <h2 className="modal__title--small">Paused</h2>
        <div className="menu-actions">
          <button type="button" className="primary-button" onClick={() => setMenuOpen(false)}>
            Resume
          </button>
          <button type="button" className="secondary-button" onClick={restart}>
            Begin a new reign
          </button>
          <button type="button" className="secondary-button secondary-button--danger" onClick={returnToMenu}>
            Quit to menu
          </button>
        </div>
      </div>
    </div>
  );
}

function GameOver() {
  const gameOver = useRealmStore((s) => s.gameOver);
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const returnToMenu = useRealmStore((s) => s.returnToMenu);
  if (!gameOver) return null;

  const won = gameOver.winnerId === 1;
  return (
    <div className="modal-backdrop">
      <div className="modal">
        <h1 className={won ? 'modal__title modal__title--win' : 'modal__title'}>{won ? 'The realm is yours' : 'Your line ends'}</h1>
        <p className="modal__subtitle">
          {kingdoms[gameOver.winnerId]?.name ?? 'A rival crown'} prevailed by{' '}
          {gameOver.reason === 'domination' ? 'holding the greater part of the land' : 'outlasting every rival'}.
        </p>
        <button type="button" className="primary-button" onClick={returnToMenu}>
          Back to menu
        </button>
      </div>
    </div>
  );
}

function App() {
  const phase = useRealmStore((s) => s.phase);
  const setup = useRealmStore((s) => s.setup);
  const restartCount = useRealmStore((s) => s.restartCount);
  const setMenuOpen = useRealmStore((s) => s.setMenuOpen);

  if (phase === 'menu') return <RealmMenu />;

  const choosing = phase === 'choosing-seat';

  return (
    <div className="app-shell">
      <RealmCanvas key={`${setup.mapId}-${setup.rivalCount}-${restartCount}`} setup={setup} />

      {choosing ? (
        <div className="spawn-prompt">
          <h2>Choose your seat</h2>
          <p>Click a county to take it as your own. Drag to pan, scroll to zoom.</p>
        </div>
      ) : (
        <>
          <div className="hud-top-left">
            <RealmHud />
          </div>
          <div className="hud-bottom-left">
            <CountyPanel />
          </div>
          <div className="hud-bottom-right">
            <RealmFeed />
          </div>
        </>
      )}

      <div className="hud-top-right">
        <div className="hud-row">
          <button type="button" className="panel-toggle" onClick={() => setMenuOpen(true)}>
            ☰ Menu
          </button>
          {choosing ? null : <RealmSpeed />}
        </div>
      </div>

      <RealmNotice />
      <PauseMenu />
      <GameOver />
    </div>
  );
}

export default App;
