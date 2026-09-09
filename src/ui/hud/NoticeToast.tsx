import { useEffect } from 'react';
import { useGameStore } from '../state/gameStore';

const DISMISS_AFTER_MS = 3200;

/** Surfaces why an action was refused, instead of the click silently doing nothing. */
export function NoticeToast() {
  const notice = useGameStore((s) => s.notice);
  const clearNotice = useGameStore((s) => s.clearNotice);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(clearNotice, DISMISS_AFTER_MS);
    return () => clearTimeout(timer);
  }, [notice, clearNotice]);

  if (!notice) return null;
  return <div className="notice-toast">{notice}</div>;
}
