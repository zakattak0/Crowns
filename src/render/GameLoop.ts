export interface GameLoopOptions {
  ticksPerSecond: number;
  onAdvance: (ticks: number) => void;
}

/**
 * Drives the worker's tick rate from wall-clock time via rAF. Pause is just
 * `isPaused = true` (no ticks get requested); rendering keeps running every
 * frame regardless since it's driven by Pixi's own ticker, not this loop.
 * Phase 6 wires isPaused/speedMultiplier up to actual UI controls.
 */
export class GameLoop {
  isPaused = false;
  speedMultiplier = 1;

  private readonly ticksPerSecond: number;
  private readonly onAdvance: (ticks: number) => void;
  private accumulatorMs = 0;
  private lastFrameTime = 0;
  private rafHandle: number | null = null;

  constructor({ ticksPerSecond, onAdvance }: GameLoopOptions) {
    this.ticksPerSecond = ticksPerSecond;
    this.onAdvance = onAdvance;
  }

  start(): void {
    this.lastFrameTime = performance.now();
    const tickDurationMs = 1000 / this.ticksPerSecond;

    const frame = (now: number) => {
      const dt = now - this.lastFrameTime;
      this.lastFrameTime = now;

      if (!this.isPaused) {
        this.accumulatorMs += dt * this.speedMultiplier;
        let ticksDue = 0;
        while (this.accumulatorMs >= tickDurationMs) {
          this.accumulatorMs -= tickDurationMs;
          ticksDue++;
        }
        if (ticksDue > 0) this.onAdvance(ticksDue);
      }

      this.rafHandle = requestAnimationFrame(frame);
    };
    this.rafHandle = requestAnimationFrame(frame);
  }

  stop(): void {
    if (this.rafHandle !== null) cancelAnimationFrame(this.rafHandle);
    this.rafHandle = null;
  }
}
