import { SPEED_OPTIONS, useGameStore } from '../state/gameStore';

export function SpeedControls() {
  const isPaused = useGameStore((s) => s.isPaused);
  const setPaused = useGameStore((s) => s.setPaused);
  const speedMultiplier = useGameStore((s) => s.speedMultiplier);
  const setSpeedMultiplier = useGameStore((s) => s.setSpeedMultiplier);

  return (
    <div className="speed-controls">
      <button
        type="button"
        className={`speed-controls__button${isPaused ? ' speed-controls__button--active' : ''}`}
        onClick={() => setPaused(!isPaused)}
      >
        {isPaused ? 'Resume' : 'Pause'}
      </button>
      {SPEED_OPTIONS.map((speed) => (
        <button
          key={speed}
          type="button"
          className={`speed-controls__button${!isPaused && speedMultiplier === speed ? ' speed-controls__button--active' : ''}`}
          onClick={() => setSpeedMultiplier(speed)}
        >
          {speed}x
        </button>
      ))}
    </div>
  );
}
