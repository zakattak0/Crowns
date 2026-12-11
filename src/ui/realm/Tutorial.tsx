import { useEffect } from 'react';
import { PLAYER_ID } from '../../render/RealmSession';
import { useRealmStore, type RealmStore } from '../state/realmStore';

/** Things on screen a step can point at — see `useTutorialTarget`. */
export type TutorialTarget =
  | 'county-panel'
  | 'resource-bar'
  | 'stat-gold'
  | 'stat-counties'
  | 'stat-field'
  | 'muster'
  | 'time-controls'
  | 'reign-clock'
  | 'unit-tray'
  | 'train-settler'
  | 'found-village'
  | 'upgrade';

interface TutorialStep {
  title: string;
  body: string;
  /** What the step points at, each drawn with a gold outline. */
  targets?: TutorialTarget[];
  /**
   * Done once this holds — the step moves on by itself the moment the player
   * does what it asks. Steps without one are read and closed with Next.
   */
  done?: (s: RealmStore) => boolean;
  /**
   * Sets the screen up for the step as it opens — the panel it talks about
   * opened on the county it means — so a new player is never left hunting
   * for the thing the card is pointing at.
   */
  enter?: (s: RealmStore) => void;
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

/** Opens the panel of one of the player's settlements, unless one is open already. */
function openOwnSettlement(s: RealmStore): void {
  const open = s.selectedCounty !== null ? s.countyState[s.selectedCounty] : undefined;
  if (open?.owner === PLAYER_ID && open.tier) return;
  const home = Object.entries(s.countyState).find(([, c]) => c.owner === PLAYER_ID && c.tier)?.[0];
  if (home === undefined) return;
  s.selectArmy(null);
  s.selectSettler(null);
  s.selectCounty(Number(home));
  s.panToCounty(Number(home));
}

/**
 * A first reign, guided. Each step asks for one thing, points at exactly
 * where to do it, and moves on as soon as it's done, so the player learns by
 * playing rather than by reading. An army comes first — it claims land at
 * once, where a settler takes months to pay off — then a second village,
 * then the few things the first minutes can't show.
 */
export const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: 'Choose your seat',
    body: 'Click any green or olive county to found your realm there. Grey counties are mountains: nobody can enter them. Drag to pan, scroll to zoom.',
    done: (s) => s.phase === 'reigning',
  },
  {
    title: 'Your village',
    body: 'This panel is the county you have selected: here, your first village. It shows its people, what it produces and its terrain, and every order you can give there. Almost everything you do starts from a county’s panel.',
    targets: ['county-panel'],
    enter: openOwnSettlement,
  },
  {
    title: 'Your realm in numbers',
    body: 'The bar along the top is the whole realm, left to right: gold, with what it earns each month; iron, for Cavalry and Catapults; your people; the counties you hold; men under arms; and the levy, the men you could still call up. Hover any figure for more.',
    targets: ['resource-bar'],
  },
  {
    title: 'Raise an army',
    body: 'Your first order is an army: it claims land just by marching into it. In the village panel, find the Levy slider, leave it about halfway, and press Summon the levy.',
    targets: ['muster'],
    enter: openOwnSettlement,
    done: (s) => mine(s).musters.length > 0 || mine(s).armies.length > 0,
  },
  {
    title: 'Start the clock',
    body: 'Nothing happens while time is paused. Press Space, or 1× at the bottom right. At 1× a month passes every 15 seconds. Space pauses again whenever you need to think.',
    targets: ['time-controls'],
    done: (s) => !s.paused,
  },
  {
    title: 'Your men gather',
    body: 'The levy takes a little while to gather: watch the bar over your village. When it fills, your army stands on the map and joins the row at the bottom of the screen. Every man in the field costs gold each month, shown under Men in the field.',
    targets: ['stat-field'],
    done: (s) => mine(s).armies.length > 0,
  },
  {
    title: 'Select your army',
    body: 'Click your army’s badge in the row at the bottom of the screen, or click the soldiers on the map.',
    targets: ['unit-tray'],
    done: (s) => s.selectedArmy !== null && s.armies[s.selectedArmy]?.ownerId === PLAYER_ID,
  },
  {
    title: 'March into open land',
    body: 'With the army selected, right-click an unclaimed county next to yours. The road it will take is drawn dashed as you hover. Pause with Space while you choose, if you like.',
    done: (s) => mine(s).armies.some((a) => a.route.length > 0) || mine(s).counties >= 2,
  },
  {
    title: 'Claim the land',
    body: 'Every unclaimed county your army enters becomes yours: watch the count of counties in the top bar. Keep marching until you hold four. Land is what wins the game.',
    targets: ['stat-counties'],
    done: (s) => mine(s).counties >= 4,
  },
  {
    title: 'Train a settler',
    body: 'Land grows richer with villages on it. Back in your village’s panel, press Train a settler. It costs gold and some of the village’s people.',
    targets: ['train-settler'],
    enter: openOwnSettlement,
    done: (s) => mine(s).training.length > 0 || mine(s).settlers.length > 0,
  },
  {
    title: 'Send your settler',
    body: 'When the settler is ready it joins the row at the bottom. Select it there, then right-click open land a county or two from your village: a new village needs open land between it and any other settlement.',
    targets: ['unit-tray'],
    done: (s) => mine(s).settlers.some((x) => x.marchingTo !== undefined || x.route.length > 0) || mine(s).settlements >= 2,
  },
  {
    title: 'Found a village',
    body: 'When the settler arrives, its county’s panel shows Found a village. Press it. More villages mean more people, more gold and more men.',
    targets: ['found-village'],
    done: (s) => mine(s).settlements >= 2,
  },
  {
    title: 'Grow',
    body: 'A village that fills up can be raised to a Town, and a Town to a City, from its panel. Bigger settlements pay more tax and unlock Cavalry, Catapults and better buildings.',
    targets: ['upgrade'],
    enter: openOwnSettlement,
  },
  {
    title: 'Rivals and war',
    body: 'Rival crowns play by your rules. To fight one, select a county they hold and press Declare war in its panel. Battles go to the side with more men in the fight, and a county is taken by standing in it. Watch your army’s supply: land feeds only so many men.',
  },
  {
    title: 'How to win',
    body: 'Hold 30% of the land, outlast every rival, or hold the most counties when the reign runs out: the months left are counted under the date. The realm is yours to make.',
    targets: ['reign-clock', 'stat-counties'],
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
  return useRealmStore(
    (s) => s.tutorialStep !== null && (TUTORIAL_STEPS[s.tutorialStep]?.targets?.includes(target) ?? false),
  );
}

/** The step card, top right, while a tutorial reign is under way. */
export function TutorialCard() {
  const step = useRealmStore((s) => s.tutorialStep);
  const setStep = useRealmStore((s) => s.setTutorialStep);

  // Moves on by itself when the step's task is done — checked on every
  // change to the realm, so the card never waits a beat behind the map.
  useEffect(() => {
    if (step === null) return;
    TUTORIAL_STEPS[step]?.enter?.(useRealmStore.getState());
  }, [step]);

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
