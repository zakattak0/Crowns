import { useEffect, useState } from 'react';
import { CORONATION_ENABLED, type VictoryReason } from './sim/realm/Victory';
import { RealmCanvas } from './render/RealmCanvas';
import { PLAYER_ID } from './render/RealmSession';
import { CountyPanel } from './ui/realm/CountyPanel';
import { HoverInfo } from './ui/realm/HoverInfo';
import { CoronationStatus, NotificationCenter, PeaceOffers, RealmHud, RealmNotice, TimeControls } from './ui/realm/RealmHud';
import { RealmMenu } from './ui/realm/RealmMenu';
import { UnitPanel } from './ui/realm/UnitPanel';
import { UnitTray } from './ui/realm/UnitTray';
import { TutorialCard } from './ui/realm/Tutorial';
import type { GameSpeed } from './ui/gameTime';
import { useRealmStore } from './ui/state/realmStore';
import { formatDate } from './ui/gameTime';
import type { Standing } from './sim/realm/RealmEvents';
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
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const coronations = useRealmStore((s) => s.coronations);
  const rivals = Object.values(kingdoms).filter((k) => k.id !== PLAYER_ID);
  const [crowning, setCrowning] = useState<number | undefined>(undefined);
  const chosen = crowning ?? rivals[0]?.id;

  if (!open || gameOver) return null;

  const grant = (amounts: { gold?: number; iron?: number }) =>
    order({ order: 'debug-grant', playerId: PLAYER_ID, ...amounts });

  return (
    <div className="modal-backdrop">
      <div className="modal modal--compact">
        <h2 className="modal__title--small">Paused</h2>
        <div className="menu-actions">
          <button type="button" className="primary-button" onClick={() => setMenuOpen(false)}>
            Resume
          </button>
          {import.meta.env.DEV ? (
            <label className="debug-toggle">
              <input type="checkbox" checked={debugMode} onChange={(event) => setDebugMode(event.target.checked)} />
              Debug mode: see the whole map with fog off (or press `)
            </label>
          ) : null}
          {debugMode && import.meta.env.DEV ? (
            <div className="debug-grants">
              <span className="debug-grants__label">Grant resources (click as often as you like)</span>
              <div className="debug-grants__row">
                <button type="button" className="secondary-button" onClick={() => grant({ gold: 10_000 })}>
                  +10,000 gold
                </button>
                <button type="button" className="secondary-button" onClick={() => grant({ iron: 500 })}>
                  +500 iron
                </button>
              </div>
              {CORONATION_ENABLED ? (
              <>
              <span className="debug-grants__label">Make a rival begin a coronation (or move theirs on 10%)</span>
              <div className="debug-grants__row">
                <select value={chosen} onChange={(event) => setCrowning(Number(event.target.value))}>
                  {rivals.map((rival) => (
                    <option key={rival.id} value={rival.id}>
                      {rival.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={chosen === undefined}
                  onClick={() => chosen !== undefined && order({ order: 'debug-coronation', playerId: chosen })}
                >
                  {chosen !== undefined && coronations[chosen] ? '+10%' : 'Start a coronation'}
                </button>
              </div>
              </>
              ) : null}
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

const VICTORY_TEXT: Record<VictoryReason, string> = {
  domination: 'holding the greater part of the land',
  elimination: 'outlasting every rival',
  coronation: 'being crowned sovereign of the land',
  reign: 'holding the most land when the reign ran out',
};

/** The order the table runs in: the winner, then the rest by land held, then the fallen, latest first. */
function rankStandings(standings: Standing[], winnerId: number): Standing[] {
  return [...standings].sort((a, b) => {
    if (a.playerId === winnerId) return -1;
    if (b.playerId === winnerId) return 1;
    const aFell = a.fellAt !== undefined;
    const bFell = b.fellAt !== undefined;
    if (aFell !== bFell) return aFell ? 1 : -1;
    if (aFell && bFell) return (b.fellAt ?? 0) - (a.fellAt ?? 0);
    return b.counties - a.counties;
  });
}

const whole = (n: number) => Math.round(n).toLocaleString();

/** The settlements that grew past a village, in words — "2 towns, 1 city" — or empty if none did. */
function grownSettlements(row: Pick<Standing, 'towns' | 'cities'>): string {
  const count = (n: number, one: string, many: string) => (n > 0 ? `${n} ${n === 1 ? one : many}` : '');
  return [count(row.towns, 'town', 'towns'), count(row.cities, 'city', 'cities')].filter(Boolean).join(', ');
}

/**
 * The end of the reign: who won, how, and with what — then every crown's
 * record side by side. The results can be tucked away to look over the
 * finished map, which is shown whole, fog lifted.
 */
function GameOver() {
  const gameOver = useRealmStore((s) => s.gameOver);
  const kingdoms = useRealmStore((s) => s.kingdoms);
  const counties = useRealmStore((s) => s.counties);
  const resultsHidden = useRealmStore((s) => s.resultsHidden);
  const setResultsHidden = useRealmStore((s) => s.setResultsHidden);
  const returnToMenu = useRealmStore((s) => s.returnToMenu);
  if (!gameOver) return null;

  const won = gameOver.winnerId === PLAYER_ID;
  const winnerName = kingdoms[gameOver.winnerId]?.name ?? 'A rival crown';

  if (resultsHidden) {
    return (
      <div className="results-bar">
        <span>The reign is over. {winnerName} prevailed.</span>
        <button type="button" className="secondary-button" onClick={() => setResultsHidden(false)}>
          Show results
        </button>
        <button type="button" className="secondary-button" onClick={returnToMenu}>
          Back to menu
        </button>
      </div>
    );
  }

  const ranked = rankStandings(gameOver.standings, gameOver.winnerId);
  const winner = ranked.find((row) => row.playerId === gameOver.winnerId);
  const openLand = Object.values(counties).filter((c) => c.terrain !== 'mountain').length;
  const settlements = (row: Standing) => row.villages + row.towns + row.cities;
  const swatch = (id: number) => `#${(kingdoms[id]?.color ?? 0x888888).toString(16).padStart(6, '0')}`;

  return (
    <div className="modal-backdrop">
      <div className="modal results">
        <h1 className={won ? 'modal__title modal__title--win' : 'modal__title'}>{won ? 'The realm is yours' : 'Your line ends'}</h1>
        <p className="modal__subtitle">
          {winnerName} prevailed by {VICTORY_TEXT[gameOver.reason]}, in {formatDate(gameOver.tick)}.
        </p>
        {winner ? (
          <p className="results__summary">
            {winnerName} held {whole(winner.counties)} counties
            {openLand > 0 ? ` (${Math.round((winner.counties / openLand) * 100)}% of the land)` : ''},{' '}
            {settlements(winner)} {settlements(winner) === 1 ? 'settlement' : 'settlements'}
            {grownSettlements(winner) ? ` (${grownSettlements(winner)})` : ''}, {whole(winner.population)} people and{' '}
            {whole(winner.menInField)} men under arms.{' '}
            {winner.conquered > 0 || winner.menKilled > 0
              ? `Over the reign it took ${whole(winner.conquered)} ${winner.conquered === 1 ? 'county' : 'counties'} from other crowns and killed ${whole(winner.menKilled)} of their men.`
              : 'It won without fighting another crown.'}
          </p>
        ) : null}

        <div className="results__scroll">
          <table className="results__table">
            <thead>
              <tr>
                <th />
                <th className="results__name">Crown</th>
                <th title="Counties held at the end, and the most ever held at once if that was more">Counties</th>
                <th title="Settlements of every size, and how many of them grew into towns and cities">Settlements</th>
                <th>People</th>
                <th title="Men under arms at the end">Men</th>
                <th>Wonders</th>
                <th title="Counties taken from other crowns, and lost to them">Taken / lost</th>
                <th title="Enemy men killed, and own men lost, in battle">Killed / lost</th>
                <th className="results__name">Fate</th>
              </tr>
            </thead>
            <tbody>
              {ranked.map((row, index) => (
                <tr
                  key={row.playerId}
                  className={`${row.playerId === PLAYER_ID ? 'results__row--you' : ''}${row.fellAt !== undefined ? ' results__row--fallen' : ''}`}
                >
                  <td className="results__rank">{index + 1}</td>
                  <td className="results__name">
                    <span className="results__swatch" style={{ background: swatch(row.playerId) }} />
                    {kingdoms[row.playerId]?.name ?? `Crown ${row.playerId}`}
                    {row.playerId === PLAYER_ID ? <span className="results__you"> (you)</span> : null}
                  </td>
                  <td>
                    {whole(row.counties)}
                    {row.peakCounties > row.counties ? (
                      <span className="results__aside"> (peak {whole(row.peakCounties)})</span>
                    ) : null}
                  </td>
                  <td>
                    {settlements(row)}
                    {grownSettlements(row) ? <span className="results__aside"> ({grownSettlements(row)})</span> : null}
                  </td>
                  <td>{whole(row.population)}</td>
                  <td>{whole(row.menInField)}</td>
                  <td>{row.wonders}</td>
                  <td>
                    {whole(row.conquered)} / {whole(row.lost)}
                  </td>
                  <td>
                    {whole(row.menKilled)} / {whole(row.menLost)}
                  </td>
                  <td className="results__name">
                    {row.playerId === gameOver.winnerId ? 'Victor' : row.fellAt !== undefined ? `Fell, ${formatDate(row.fellAt)}` : 'Endured'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="modal__actions">
          <button type="button" className="secondary-button" onClick={() => setResultsHidden(true)}>
            View the map
          </button>
          <button type="button" className="primary-button" onClick={returnToMenu}>
            Back to menu
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Whether a keystroke belongs to a field the player is typing into, and so
 * mustn't double as a hotkey. Only real text entry counts: a slider or a
 * checkbox keeps focus after it's touched, and treating those as typing
 * left every hotkey dead until the player happened to click elsewhere.
 */
/** Keys for 1×, 2× and 5× — the number row, the numpad, or the character itself. */
const SPEED_KEYS = [
  ['Digit1', 'Numpad1', '1'],
  ['Digit2', 'Numpad2', '2'],
  ['Digit3', 'Numpad3', '3'],
];

const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'number', 'password', 'url', 'tel']);
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  return target instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(target.type);
}

function App() {
  const phase = useRealmStore((s) => s.phase);
  const setup = useRealmStore((s) => s.setup);
  const restartCount = useRealmStore((s) => s.restartCount);
  const setMenuOpen = useRealmStore((s) => s.setMenuOpen);
  const debugMode = useRealmStore((s) => s.debugMode);
  const hasUnitSelected = useRealmStore((s) => s.selectedArmy !== null || s.selectedSettler !== null);

  // Keyboard: Space pauses and resumes, 1–3 pick the game speed (and resume), and the
  // backtick toggles debug mode (the same corner of the keyboard most
  // dev-console shortcuts live in) without digging into the menu.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target)) return;
      const store = useRealmStore.getState();
      // Debug mode is a developer's tool: not in a build shipped to players.
      if (event.key === '`' && import.meta.env.DEV) {
        store.setDebugMode(!store.debugMode);
        return;
      }
      if (store.phase !== 'reigning' || store.menuOpen || store.gameOver) return;
      // Matched by physical key as well as by character, so the hotkeys work
      // on layouts where the number row needs Shift (AZERTY, for one).
      if (event.code === 'Space' || event.key === ' ') {
        // Space would otherwise also "click" whichever button has focus.
        event.preventDefault();
        store.togglePause();
        return;
      }
      const speed = SPEED_KEYS.findIndex((keys) => keys.includes(event.code) || keys.includes(event.key));
      if (speed >= 0) store.setSpeed(speed as GameSpeed);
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
          </div>
          <div className="hud-bottom-right">
            <NotificationCenter />
            <TimeControls />
          </div>
          <PeaceOffers />
          <HoverInfo />
        </>
      )}

      <div className="hud-top-banner">
        {choosing ? <span className="hud-top-banner__spacer" /> : <RealmHud />}
        <div className="hud-top-banner__right">
          {choosing || !CORONATION_ENABLED ? null : <CoronationStatus />}
          <button type="button" className="panel-toggle" onClick={() => setMenuOpen(true)}>
            Menu
          </button>
        </div>
      </div>

      <RealmNotice />
      <PauseMenu />
      <TutorialCard />
      <GameOver />
    </div>
  );
}

export default App;
