import { useRealmStore } from '../state/realmStore';

const TICKS_PER_SECOND = 12;

function Stat({ icon, label, value, hint }: { icon: string; label: string; value: string; hint?: string }) {
  return (
    <div className="stat" title={label}>
      <span className="stat__icon">{icon}</span>
      <span className="stat__value">{value}</span>
      {hint ? <span className="stat__max">{hint}</span> : null}
    </div>
  );
}

/** The crown's standing: treasury, subjects, lands and men under arms. */
export function RealmHud() {
  const stats = useRealmStore((s) => s.stats);
  const perSecond = (value: number) => `${value >= 0 ? '+' : ''}${(value * TICKS_PER_SECOND).toFixed(1)}/s`;

  return (
    <div className="resource-bar">
      <Stat icon="👑" label="Treasury" value={Math.floor(stats.gold).toLocaleString()} hint={perSecond(stats.income)} />
      <Stat icon="🧑‍🌾" label="Subjects" value={Math.round(stats.population).toLocaleString()} />
      <Stat icon="🏳️" label="Counties held" value={stats.countyCount.toLocaleString()} />
      <Stat icon="⚔️" label="Men in the field" value={Math.round(stats.menInField).toLocaleString()} />
      <Stat icon="🛡️" label="Levy your lands can still raise" value={Math.round(stats.levyAvailable).toLocaleString()} />
    </div>
  );
}

export function RealmFeed() {
  const feed = useRealmStore((s) => s.feed);
  if (feed.length === 0) return null;
  return (
    <div className="feed" aria-live="polite">
      {feed.slice(0, 7).map((entry) => (
        <div key={entry.id} className={`feed__line feed__line--${entry.tone}`}>
          {entry.text}
        </div>
      ))}
    </div>
  );
}

export function RealmSpeed() {
  const isPaused = useRealmStore((s) => s.isPaused);
  const setPaused = useRealmStore((s) => s.setPaused);
  const speed = useRealmStore((s) => s.speedMultiplier);
  const setSpeed = useRealmStore((s) => s.setSpeedMultiplier);

  return (
    <div className="speed-controls">
      <button
        type="button"
        className={`speed-controls__button${isPaused ? ' speed-controls__button--active' : ''}`}
        onClick={() => setPaused(!isPaused)}
      >
        {isPaused ? 'Resume' : 'Pause'}
      </button>
      {[1, 2, 4].map((option) => (
        <button
          key={option}
          type="button"
          className={`speed-controls__button${!isPaused && speed === option ? ' speed-controls__button--active' : ''}`}
          onClick={() => setSpeed(option)}
        >
          {option}x
        </button>
      ))}
    </div>
  );
}

export function RealmNotice() {
  const notice = useRealmStore((s) => s.notice);
  const clear = useRealmStore((s) => s.clearNotice);
  if (!notice) return null;
  return (
    <button type="button" className="notice-toast" onClick={clear}>
      {notice}
    </button>
  );
}
