import { useEffect } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { STAT_ICON } from '../art';
import { formatDate, GAME_SPEEDS, TICKS_PER_MONTH, type GameSpeed } from '../gameTime';
import { ADMIN_FREE_COUNTIES, administrationEfficiency } from '../../sim/realm/RealmEconomy';
import { useRealmStore } from '../state/realmStore';
import { REIGN_TICKS } from '../../sim/realm/Victory';
import { useTutorialTarget } from './Tutorial';

/**
 * One figure in the top bar. Hovering (or, for touch/keyboard, focusing)
 * reveals a proper styled tooltip explaining what the number actually is —
 * the plain `title` attribute is kept alongside it purely as a screen-reader
 * and no-JS fallback, not as the thing a sighted player is meant to read.
 */
function Stat({
  icon,
  name,
  label,
  value,
  hint,
  detail,
  className,
}: {
  icon: string;
  name: string;
  label: string;
  value: string;
  hint?: string;
  detail: string;
  className?: string;
}) {
  return (
    <div className={className ? `stat ${className}` : 'stat'} title={label} tabIndex={0}>
      <img className="stat__icon" src={icon} alt={name} width={22} height={22} />
      <span className="stat__value">{value}</span>
      {hint ? <span className="stat__max">{hint}</span> : null}
      <div className="stat__tooltip" role="tooltip">
        <strong>{label}</strong>
        <span>{detail}</span>
      </div>
    </div>
  );
}

/** The crown's standing: treasury, subjects, lands and men under arms. */
export function RealmHud() {
  const stats = useRealmStore((s) => s.stats);
  const perMonth = (value: number) => `${value >= 0 ? '+' : ''}${(value * TICKS_PER_MONTH).toFixed(0)}/month`;
  // Past ADMIN_FREE_COUNTIES the realm's learning and levies thin out, and
  // land taken by force can rise against it — the simulation's own rule.
  const administration = Math.round(administrationEfficiency(stats.countyCount) * 100);
  const stretched = stats.countyCount > ADMIN_FREE_COUNTIES;
  // What the tutorial is pointing at, if it's running — outlined in gold.
  const point = {
    bar: useTutorialTarget('resource-bar') ? ' tutorial-target' : '',
    gold: useTutorialTarget('stat-gold') ? ' tutorial-target' : '',
    counties: useTutorialTarget('stat-counties') ? ' tutorial-target' : '',
    field: useTutorialTarget('stat-field') ? ' tutorial-target' : '',
  };

  return (
    <div className={`resource-bar${point.bar}`}>
      <Stat
        icon={STAT_ICON.gold}
        name="Gold"
        className={`stat--gold${point.gold}`}
        label="Treasury"
        value={Math.floor(stats.gold).toLocaleString()}
        hint={perMonth(stats.income)}
        detail="Gold on hand. Spent on settlements, buildings, castles, settlers, workers and the levy."
      />
      <Stat
        icon={STAT_ICON.iron}
        name="Iron"
        label="Iron"
        value={Math.floor(stats.iron).toLocaleString()}
        detail="A strategic ore, not a tax. Needed to raise Cavalry and Catapults — Infantry and Archers need none. Mines dig more of it."
      />
      <Stat
        icon={STAT_ICON.subjects}
        name="Subjects"
        label="Subjects"
        value={Math.round(stats.population).toLocaleString()}
        detail="Everyone living in your settlements. Training a settler or worker, or calling up a levy, draws on this."
      />
      <Stat
        icon={STAT_ICON.counties}
        name="Counties"
        className={point.counties || undefined}
        label="Counties held"
        value={stats.countyCount.toLocaleString()}
        hint={stretched ? `${administration}% levy` : undefined}
        detail={`Territory under your banner, settled or not. Hold enough of the map outright and the realm is yours. Past ${ADMIN_FREE_COUNTIES} counties a realm is spread thin: ${
          stretched
            ? `yours raises ${administration}% of the men its people could, and`
            : 'its levies fall off, and'
        } land taken by force may rise back to its old crown unless troops or a manned castle hold it down.`}
      />
      <Stat
        icon={STAT_ICON.field}
        name="In the field"
        className={point.field || undefined}
        label="Men in the field"
        value={Math.round(stats.menInField).toLocaleString()}
        detail="Everyone presently under arms, marching or standing. Each one costs upkeep in gold every month."
      />
      <Stat
        icon={STAT_ICON.levy}
        name="Levy"
        label="Levy available"
        value={Math.round(stats.levyAvailable).toLocaleString()}
        detail="Men your settlements could still call up right now, before a muster actually draws on them."
      />
    </div>
  );
}

/**
 * Terms someone has put to you. It sits in front of the map and waits,
 * because a peace you never agreed to is not a peace — it is the game
 * cancelling a war you chose to start.
 */
export function PeaceOffers() {
  const offers = useRealmStore((s) => s.peaceOffers);
  const kingdomName = useRealmStore((s) => s.kingdomName);
  const order = useRealmStore((s) => s.order);
  if (offers.length === 0) return null;

  return (
    <div className="peace-offers">
      {offers.map((fromId) => (
        <div key={fromId} className="peace-offer">
          <p className="peace-offer__text">
            <strong>{kingdomName(fromId)}</strong> sues for peace.
          </p>
          <div className="peace-offer__choice">
            <button
              type="button"
              className="order-button"
              onClick={() => order({ order: 'accept-peace', playerId: PLAYER_ID, targetId: fromId })}
            >
              Accept terms
            </button>
            <button
              type="button"
              className="order-button order-button--war"
              onClick={() => order({ order: 'reject-peace', playerId: PLAYER_ID, targetId: fromId })}
            >
              Fight on
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * The notification center: wars, battles, peace offers and the like, newest
 * first, just above the clock — and whatever stopped the clock, marked out,
 * so a paused game always says why it paused.
 */
export function NotificationCenter() {
  const feed = useRealmStore((s) => s.feed);
  const clearFeed = useRealmStore((s) => s.clearFeed);
  if (feed.length === 0) return null;
  return (
    <section className="notifications" aria-label="Notifications">
      <ol className="notifications__list" aria-live="polite">
        {feed.map((entry) => (
          <li key={entry.id} className={`notifications__item notifications__item--${entry.tone}`}>
            <span className="notifications__text">{entry.text}</span>
            <span className="notifications__date">{formatDate(entry.tick)}</span>
          </li>
        ))}
      </ol>
      <button type="button" className="notifications__clear" onClick={clearFeed}>
        Clear
      </button>
    </section>
  );
}

/**
 * The clock: today's date over one row of controls — pause on the far left,
 * then 1×, 2× and 5×. Exactly one is lit: the pause button while the world
 * is stopped, otherwise the speed it's running at. Orders can be given at
 * any moment, paused or not; picking a speed also gets the clock going.
 */
export function TimeControls() {
  const tick = useRealmStore((s) => s.tick);
  const paused = useRealmStore((s) => s.paused);
  const togglePause = useRealmStore((s) => s.togglePause);
  const speed = useRealmStore((s) => s.speed);
  const setSpeed = useRealmStore((s) => s.setSpeed);
  const gameOver = useRealmStore((s) => s.gameOver);
  const monthsLeft = Math.max(0, Math.ceil((REIGN_TICKS - tick) / TICKS_PER_MONTH));
  const pointedAt = useTutorialTarget('time-controls');
  const clockPointedAt = useTutorialTarget('reign-clock');

  return (
    <div className="time-controls">
      <span className="time-controls__date">{formatDate(tick)}</span>
      <span
        className={`time-controls__left${monthsLeft <= 12 ? ' time-controls__left--near' : ''}${clockPointedAt ? ' tutorial-target' : ''}`}
        title="When the reign runs out, the crown holding the most land wins."
      >
        {monthsLeft > 0 ? `${monthsLeft} month${monthsLeft === 1 ? '' : 's'} left in the reign` : 'The reign is over'}
      </span>
      <div className={`time-controls__row${pointedAt ? ' tutorial-target' : ''}`} role="group" aria-label="Game speed">
        <button
          type="button"
          className={`time-controls__button time-controls__pause${paused ? ' time-controls__button--active' : ''}`}
          onClick={togglePause}
          disabled={Boolean(gameOver)}
          aria-pressed={paused}
          aria-label={paused ? 'Resume' : 'Pause'}
          title={`${paused ? 'Resume' : 'Pause'} (Space)`}
        >
          <span className="time-controls__pause-icon" aria-hidden="true" />
        </button>
        {GAME_SPEEDS.map((option, index) => (
          <button
            key={option.label}
            type="button"
            className={`time-controls__button${!paused && speed === index ? ' time-controls__button--active' : ''}`}
            onClick={() => setSpeed(index as GameSpeed)}
            disabled={Boolean(gameOver)}
            aria-pressed={!paused && speed === index}
            title={`${option.label} speed (key ${index + 1})`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {paused ? <span className="time-controls__status">Paused</span> : null}
    </div>
  );
}

/** How long a notice stays up before it clears itself — long enough to read twice. */
const NOTICE_MS = 6000;

export function RealmNotice() {
  const notice = useRealmStore((s) => s.notice);
  const clear = useRealmStore((s) => s.clearNotice);
  // A notice is about the moment it was given: it clears itself rather than
  // lingering over the map, paused or not. Clicking it clears it sooner.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(clear, NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice, clear]);
  if (!notice) return null;
  return (
    <button key={notice} type="button" className="notice-toast" onClick={clear}>
      {notice}
    </button>
  );
}

/**
 * Where the race to be crowned stands: your own coronation, and the
 * furthest-along rival's — every crown is told, so the player is too. Shown
 * only once someone has begun one.
 */
export function CoronationStatus() {
  const coronations = useRealmStore((s) => s.coronations);
  const kingdomName = useRealmStore((s) => s.kingdomName);
  const share = (c: { progress: number; totalTicks: number }) => Math.min(100, Math.floor((c.progress / c.totalTicks) * 100));

  const mine = coronations[PLAYER_ID];
  const rival = Object.entries(coronations)
    .filter(([id]) => Number(id) !== PLAYER_ID)
    .sort(([, a], [, b]) => b.progress - a.progress)[0];
  if (!mine && !rival) return null;

  return (
    <div className="coronation-status" title="Hold the coronation city to the end and the land is yours. Lose it and half the work burns.">
      {mine ? <span>Your coronation · {share(mine)}%</span> : null}
      {rival ? (
        <span className="coronation-status__rival">
          {kingdomName(Number(rival[0]))} · {share(rival[1])}%
        </span>
      ) : null}
    </div>
  );
}
