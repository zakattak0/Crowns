import { useEffect, useRef } from 'react';
import type { GameSetup } from '../ui/state/gameStore';
import { startGameSession, type GameSessionHandle } from './GameSession';

interface GameCanvasProps {
  setup: GameSetup;
}

/**
 * Owns the game session lifecycle (Pixi canvas + worker + input).
 * Deliberately outside React's render tree -- Pixi manages its own scene
 * graph -- so this component just mounts a host div and hands it off.
 */
export function GameCanvas({ setup }: GameCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let handle: GameSessionHandle | undefined;

    startGameSession(container, setup).then((created) => {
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
