import { useEffect, useState } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { eraComplete } from '../../sim/realm/Technology';
import { TICKS_PER_TURN } from '../../sim/realm/Turns';
import { useRealmStore, type RealmStore } from '../state/realmStore';

/**
 * Every player-owned unit presently idle, with no decision on record for
 * this turn yet — see `waitingArmies`/`waitingSettlers`. "Idle" excludes
 * anything already mid-commitment, not just a march: a worker raising a
 * Farm or Mine has somewhere to be, and so does an army holding ground that
 * isn't its owner's — standing there *is* the order, whether that's press
 * a siege, hold an occupation, or simply garrison land just taken. Only an
 * army sitting in its own (or nobody's contested) territory with nothing
 * underway is actually waiting on a decision.
 */
function unitsNeedingOrders(state: RealmStore): number {
  let count = 0;
  for (const army of Object.values(state.armies)) {
    if (army.ownerId !== PLAYER_ID || army.route.length > 0) continue;
    if (state.countyState[army.countyId]?.owner !== army.ownerId) continue;
    if (!state.waitingArmies.has(army.id)) count++;
  }
  for (const settler of Object.values(state.settlers)) {
    if (settler.ownerId !== PLAYER_ID || settler.route.length > 0) continue;
    if (settler.role === 'worker' && state.improvements[settler.countyId]) continue;
    if (!state.waitingSettlers.has(settler.id)) count++;
  }
  return count;
}

/**
 * One figure in the top bar. Hovering (or, for touch/keyboard, focusing)
 * reveals a proper styled tooltip explaining what the number actually is —
 * the plain `title` attribute is kept alongside it purely as a screen-reader
 * and no-JS fallback, not as the thing a sighted player is meant to read.
 */
function Stat({ icon, label, value, hint, detail }: { icon: string; label: string; value: string; hint?: string; detail: string }) {
  return (
    <div className="stat" title={label} tabIndex={0}>
      <span className="stat__icon">{icon}</span>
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
  const perTurn = (value: number) => `${value >= 0 ? '+' : ''}${(value * TICKS_PER_TURN).toFixed(0)}/turn`;

  return (
    <div className="resource-bar">
      <Stat
        icon="🪙"
        label="Treasury"
        value={Math.floor(stats.gold).toLocaleString()}
        hint={perTurn(stats.income)}
        detail="Gold on hand. Spent on settlements, buildings, castles, settlers, workers and the levy."
      />
      <Stat
        icon="⛏️"
        label="Iron"
        value={Math.floor(stats.iron).toLocaleString()}
        detail="A strategic ore, not a tax. Needed to raise Cavalry and Siege Engines — Infantry and Archers need none."
      />
      <Stat
        icon="📜"
        label="Research"
        value={Math.floor(stats.research).toLocaleString()}
        detail="Spent on the tech tree, one technology at a time — pick a target from the chip in the corner or it goes to waste."
      />
      <Stat
        icon="👤"
        label="Subjects"
        value={Math.round(stats.population).toLocaleString()}
        detail="Everyone living in your settlements. Training a settler or worker, or calling up a levy, draws on this."
      />
      <Stat
        icon="🏳️"
        label="Counties held"
        value={stats.countyCount.toLocaleString()}
        detail="Territory under your banner, settled or not. Hold enough of the map outright and the realm is yours."
      />
      <Stat
        icon="⚔️"
        label="Men in the field"
        value={Math.round(stats.menInField).toLocaleString()}
        detail="Everyone presently under arms, marching or standing. Each one costs upkeep in gold every turn."
      />
      <Stat
        icon="🛡️"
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

/**
 * The turn clock: what turn it is, and the one button that moves the world —
 * everything else (orders, musters, marches) was already decided the instant
 * it was clicked, and only plays out once this is pressed.
 */
export function TurnControls() {
  const turn = useRealmStore((s) => s.turn);
  const resolving = useRealmStore((s) => s.resolving);
  const gameOver = useRealmStore((s) => s.gameOver);
  const endTurn = useRealmStore((s) => s.endTurn);
  const stats = useRealmStore((s) => s.stats);
  const pendingUnits = useRealmStore(unitsNeedingOrders);
  const [confirmSkip, setConfirmSkip] = useState(false);

  const needsResearch = !stats.currentResearch && !eraComplete(stats.era, new Set(stats.researchedTechs));
  const needsOrders = pendingUnits > 0;
  const blocked = needsResearch || needsOrders;
  // Once nothing's left outstanding, any armed confirmation from a moment
  // ago is stale — don't let a leftover "are you sure" fire on a later,
  // unrelated click.
  useEffect(() => {
    if (!blocked) setConfirmSkip(false);
  }, [blocked]);

  const handleClick = () => {
    if (blocked && !confirmSkip) {
      setConfirmSkip(true);
      return;
    }
    setConfirmSkip(false);
    endTurn();
  };

  const confirmLabel = needsOrders
    ? `${pendingUnits} unit${pendingUnits === 1 ? '' : 's'} unordered — End Turn anyway?`
    : 'No research chosen — End Turn anyway?';

  return (
    <div className="turn-controls">
      <span key={turn} className="turn-controls__label turn-controls__label--pop">
        Turn {turn}
      </span>
      <button
        type="button"
        className={`turn-controls__button${confirmSkip ? ' turn-controls__button--confirm' : ''}`}
        disabled={resolving || Boolean(gameOver)}
        onClick={handleClick}
      >
        {resolving ? 'Resolving…' : confirmSkip ? confirmLabel : 'End Turn ▶'}
      </button>
    </div>
  );
}

/**
 * The unit equivalent of `ResearchWarning` — sits right above End Turn so
 * leaving a host or a settler standing idle without a real decision behind
 * it is something a player chooses to do, not something that just happens
 * because nobody noticed it was still there.
 */
export function UnitOrdersWarning() {
  const pending = useRealmStore(unitsNeedingOrders);
  if (pending === 0) return null;

  return (
    <div className="research-warning" role="alert">
      🪖 {pending} unit{pending === 1 ? '' : 's'} still waiting on orders — move, disband, or choose Wait for each.
    </div>
  );
}

export function RealmNotice() {
  const notice = useRealmStore((s) => s.notice);
  const clear = useRealmStore((s) => s.clearNotice);
  if (!notice) return null;
  return (
    <button key={notice} type="button" className="notice-toast" onClick={clear}>
      {notice}
    </button>
  );
}
