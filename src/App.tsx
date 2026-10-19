import { useEffect } from 'react';
import { RealmCanvas } from './render/RealmCanvas';
import { PLAYER_ID } from './render/RealmSession';
import { CountyPanel } from './ui/realm/CountyPanel';
import { HoverInfo } from './ui/realm/HoverInfo';
import { PeaceOffers, RealmFeed, RealmHud, RealmNotice, TurnControls, UnitOrdersWarning } from './ui/realm/RealmHud';
import { RealmMenu } from './ui/realm/RealmMenu';
import { ResearchWarning, TechPanel } from './ui/realm/TechPanel';
import { UnitPanel } from './ui/realm/UnitPanel';
import { UnitTray } from './ui/realm/UnitTray';
import { useRealmStore } from './ui/state/realmStore';
import './App.css';

function PauseMenu() {
  const open = useRealmStore((s) => s.menuOpen);
  const setMenuOpen = useRealmStore((s) => s.setMenuOpen);
  const restart = useRealmStore((s) => s.restart);
  const returnToMenu = useRealmStore((s) => s.returnToMenu);
  const gameOver = useRealmStore((s) => s.gameOver);
  const debugMode = useRealmStore((s) => s.debugMode);
  const setDebugMode = useRealmStore((s) => s.setDebugMode);
  const order = useRealmStore((s) => s.order);

  if (!open || gameOver) return null;

  const grant = (amounts: { gold?: number; research?: number; iron?: number }) =>
    order({ order: 'debug-grant', playerId: PLAYER_ID, ...amounts });

  return (
    <div className="modal-backdrop">
      <div className="modal modal--compact">
        <h2 className="modal__title--small">Paused</h2>
        <div className="menu-actions">
          <button type="button" className="primary-button" onClick={() => setMenuOpen(false)}>
            Resume
          </button>
          <label className="debug-toggle">
            <input type="checkbox" checked={debugMode} onChange={(event) => setDebugMode(event.target.checked)} />
            Debug mode — see the whole map, fog off (also: ` key)
          </label>
          {debugMode ? (
            <div className="debug-grants">
              <span className="debug-grants__label">Grant resources — click as many times as you like</span>
              <div className="debug-grants__row">
                <button type="button" className="secondary-button" onClick={() => grant({ gold: 10_000 })}>
                  🪙 +10,000 Gold
                </button>
                <button type="button" className="secondary-button" onClick={() => grant({ research: 1_000 })}>
                  📜 +1,000 Research
                </button>
                <button type="button" className="secondary-button" onClick={() => grant({ iron: 500 })}>
                  ⛏️ +500 Iron
                </button>
              </div>
            </div>
          ) : null}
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
  const debugMode = useRealmStore((s) => s.debugMode);
  const hasUnitSelected = useRealmStore((s) => s.selectedArmy !== null || s.selectedSettler !== null);

  // A quick toggle for testing, so debug mode doesn't require digging into
  // the pause menu every time: the backtick key, same corner of the keyboard
  // most dev-console shortcuts live in.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '`' || event.repeat) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
      const store = useRealmStore.getState();
      store.setDebugMode(!store.debugMode);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (phase === 'menu') return <RealmMenu />;

  const choosing = phase === 'choosing-seat';

  return (
    <div className="app-shell">
      <RealmCanvas key={`${setup.mapId}-${setup.rivalCount}-${restartCount}`} setup={setup} />

      {debugMode ? <div className="debug-banner">Debug mode — fog off</div> : null}

      {choosing ? (
        <div className="spawn-prompt">
          <h2>Choose your seat</h2>
          <p>Click a county to take it as your own. Drag to pan, scroll to zoom.</p>
        </div>
      ) : (
        <>
          <div className="hud-bottom-left">
            <CountyPanel />
            {hasUnitSelected ? <UnitPanel /> : null}
          </div>
          <div className="hud-bottom-center">
            <UnitTray />
            <RealmFeed />
          </div>
          <div className="hud-bottom-right">
            <ResearchWarning />
            <UnitOrdersWarning />
            <TurnControls />
          </div>
          <PeaceOffers />
          <HoverInfo />
        </>
      )}

      <div className="hud-top-banner">
        {choosing ? <span className="hud-top-banner__spacer" /> : <RealmHud />}
        <div className="hud-top-banner__right">
          {choosing ? null : <TechPanel />}
          <button type="button" className="panel-toggle" onClick={() => setMenuOpen(true)}>
            ☰ Menu
          </button>
        </div>
      </div>

      <RealmNotice />
      <PauseMenu />
      <GameOver />
    </div>
  );
}

export default App;
