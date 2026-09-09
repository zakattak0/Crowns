import { useGameStore } from '../state/gameStore';

/**
 * Running log of what the world is doing to itself: wars declared, treaties
 * signed, alliances made and broken, nations wiped out. Diplomacy that
 * happens silently between AI nations may as well not exist, so it reports
 * here whether or not the player was involved.
 */
export function NotificationFeed() {
  const feed = useGameStore((s) => s.feed);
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
