import { useEffect, useRef } from 'react';
import type { RealmSetup } from '../ui/state/realmStore';
import { startRealmSession, type RealmSessionHandle } from './RealmSession';

/**
 * Owns the session lifecycle (Pixi canvas + worker + input). Deliberately
 * outside React's render tree — Pixi manages its own scene graph.
 */
export function RealmCanvas({ setup }: { setup: RealmSetup }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let handle: RealmSessionHandle | undefined;

    startRealmSession(container, setup).then((created) => {
      if (cancelled) {
        created.destroy();
        return;
      }
      handle = created;
    });

    return () => {
      cancelled = true;
      handle?.destroy();
    };
  }, [setup]);

  return <div ref={containerRef} className="game-canvas" />;
}
