import { useEffect } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { useRealmStore, type RealmStore } from '../state/realmStore';

/** Things on screen a step can point at — see `useTutorialTarget`. */
export type TutorialTarget = 'train-settler' | 'found-village' | 'summon-levy' | 'time-controls';

interface TutorialStep {
  title: string;
  body: string;
  /** What the step points at, drawn with a gold outline. */
  target?: TutorialTarget;
  /**
   * Done once this holds — the step moves on by itself the moment the player
   * does what it asks. Steps without one are read and closed with Next.
   */
  done?: (s: RealmStore) => boolean;
}

const mine = (s: RealmStore) => ({
  settlers: Object.values(s.settlers).filter((x) => x.ownerId === PLAYER_ID && x.role === 'settler'),
  training: Object.values(s.settlerTraining).filter((x) => x.ownerId === PLAYER_ID && x.role === 'settler'),
  musters: Object.values(s.musters).filter((x) => x.ownerId === PLAYER_ID),
  armies: Object.values(s.armies).filter((x) => x.ownerId === PLAYER_ID),
  // Counted off the map rather than the top bar, which only refreshes as
  // the clock runs — a village founded while paused counts at once.
  counties: Object.values(s.countyState).filter((c) => c.owner === PLAYER_ID).length,
  settlements: Object.values(s.countyState).filter((c) => c.owner === PLAYER_ID && c.tier).length,
});

/**
 * A first reign, guided. Each step asks for one thing on the map and moves
 * on as soon as it's done, so the player learns by playing rather than by
 * reading; the last few explain what the first minutes can't show.
 */
export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: 'Choose your seat',
    body: 'Click any green or olive county to found your realm there. Grey counties are mountains: nobody can enter them. Drag to pan, scroll to zoom.',
    done: (s) => s.phase === 'reigning',
  },
  {
    title: 'Your realm',
    body: 'You hold one county with a village in it. The bar at the top is your realm: gold, iron, people, counties, men under arms, and the men you could call up. Hover any figure to see what it means. Time is paused until you start it.',
  },
  {
    title: 'Train a settler',
    body: 'Your village’s panel is open on the left. New villages are founded by settlers, trained in a settlement you already hold. Press Train a settler.',
    target: 'train-settler',
    done: (s) => mine(s).training.length > 0 || mine(s).settlers.length > 0,
  },
  {
    title: 'Start the clock',
    body: 'Press Space, or 1× at the bottom right. At 1× a month passes every 15 seconds; 2× and 5× are for quiet stretches. Space pauses again whenever you need to think.',
    target: 'time-controls',
    done: (s) => !s.paused,
  },
  {
    title: 'Send your settler',
    body: 'When the settler is ready, its wagon appears by your village. Click it, then right-click open land a county or two away: a village needs open land between it and any other settlement.',
    done: (s) => mine(s).settlers.some((x) => x.marchingTo !== undefined || x.route.length > 0) || mine(s).settlements >= 2,
  },
  {
    title: 'Found a village',
    body: 'When the settler arrives, click the county it stands in and press Found a village. More villages mean more people, more gold and more men.',
    target: 'found-village',
    done: (s) => mine(s).settlements >= 2,
  },
  {
    title: 'Raise an army',
    body: 'Select one of your villages and press Summon the levy. It calls men up from your people and costs gold; they take a while to gather, and every month in the field costs upkeep.',
    target: 'summon-levy',
    done: (s) => mine(s).musters.length > 0 || mine(s).armies.length > 0,
  },
  {
    title: 'Claim the land',
    body: 'When your army has gathered, click it, then right-click an unclaimed county. Marching into open land claims it. Land is what wins the game.',
    done: (s) => mine(s).counties >= 4,
  },
  {
    title: 'Grow',
    body: 'A village that fills up can be raised to a Town, and a Town to a City. Bigger settlements pay more tax and unlock Cavalry, Catapults and better buildings. Each county’s panel shows its people and what it can build.',
  },
  {
    title: 'Rivals and war',
    body: 'Rival crowns play by your rules. To fight one, select a county they hold and press Declare war. Battles go to the side with more men in the fight; a county is taken by standing in it. Watch your army’s supply: land feeds only so many men.',
  },
  {
    title: 'How to win',
    body: 'Hold 30% of the land, outlast every rival, or hold the most land when the reign’s 150 months run out: the months left are under the date. The realm is yours to make.',
  },
];

const SEEN_KEY = 'crowns.tutorialSeen';

/** Whether this browser has played (or skipped) the tutorial — for how loudly the start screen offers it. */
export function tutorialSeen(): boolean {
  try {
    return window.localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markTutorialSeen(): void {
  try {
    window.localStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage blocked: the start screen just keeps offering it.
  }
}

/** Whether the tutorial is pointing at `target` right now — for a gold outline on it. */
export function useTutorialTarget(target: TutorialTarget): boolean {
  return useRealmStore((s) => s.tutorialStep !== null && TUTORIAL_STEPS[s.tutorialStep]?.target === target);
}

/** The step card, top right, while a tutorial reign is under way. */
export function TutorialCard() {
  const step = useRealmStore((s) => s.tutorialStep);
  const setStep = useRealmStore((s) => s.setTutorialStep);

  // Moves on by itself when the step's task is done — checked on every
  // change to the realm, so the card never waits a beat behind the map.
  useEffect(() => {
    if (step === null) return;
    const check = (state: RealmStore) => {
      // Moving on is itself a change to the store, so only the step that's
      // actually showing may move on — once.
      if (state.tutorialStep !== step) return;
      const current = TUTORIAL_STEPS[step];
      if (current?.done?.(state)) setStep(step + 1 < TUTORIAL_STEPS.length ? step + 1 : null);
    };
    check(useRealmStore.getState());
    return useRealmStore.subscribe(check);
  }, [step, setStep]);

  if (step === null) return null;
  const current = TUTORIAL_STEPS[step];
  if (!current) return null;
  const last = step === TUTORIAL_STEPS.length - 1;

  const finish = () => {
    markTutorialSeen();
    setStep(null);
  };

  return (
    <aside className="tutorial-card" aria-live="polite">
      <span className="tutorial-card__count">
        Tutorial · {step + 1} of {TUTORIAL_STEPS.length}
      </span>
      <h2 className="tutorial-card__title">{current.title}</h2>
      <p className="tutorial-card__body">{current.body}</p>
      <div className="tutorial-card__actions">
        <button type="button" className="tutorial-card__skip" onClick={finish}>
          {last ? 'Close' : 'Skip tutorial'}
        </button>
        {current.done ? null : (
          <button type="button" className="secondary-button" onClick={() => (last ? finish() : setStep(step + 1))}>
            {last ? 'Finish' : 'Next'}
          </button>
        )}
      </div>
    </aside>
  );
}
