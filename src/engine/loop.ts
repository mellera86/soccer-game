/**
 * Fixed-timestep game loop with a render interpolation hook.
 *
 * Why fixed timestep?
 *   Physics that advances by a variable dt (whatever time elapsed since the
 *   last frame) is non-deterministic and unstable: a lag spike can let the ball
 *   tunnel through a wall, and the same inputs can produce different results on
 *   different machines. Instead we advance the simulation in fixed slices
 *   (e.g. 1/60 s). The renderer can still run at the monitor's refresh rate.
 *
 * The accumulator pattern:
 *   Each animation frame we add the elapsed wall-clock time to an accumulator,
 *   then consume it one fixed `step` at a time. Leftover time (less than one
 *   step) is passed to render() as `alpha` in [0,1] so visuals can interpolate
 *   between the previous and current physics state — smooth motion without
 *   coupling rendering to the physics rate.
 *
 * Reference: Gaffer On Games, "Fix Your Timestep!".
 */
export interface LoopCallbacks {
  /** Advance the simulation by exactly `step` seconds. */
  update(step: number): void;
  /** Draw the world. `alpha` in [0,1] is how far we are into the next step. */
  render(alpha: number): void;
}

export class GameLoop {
  private readonly step: number; // seconds per fixed update
  private accumulator = 0;
  private lastTime = 0;
  private rafId = 0;
  private running = false;

  /** @param hz How many simulation updates per second (default 60). */
  constructor(private readonly cb: LoopCallbacks, hz = 60) {
    this.step = 1 / hz;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  private readonly frame = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);

    // Convert ms -> s. Clamp to avoid the "spiral of death": if the tab was
    // backgrounded for 10s we don't want to run 600 physics steps at once.
    let frameTime = (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (frameTime > MAX_FRAME_TIME) frameTime = MAX_FRAME_TIME;

    this.accumulator += frameTime;
    while (this.accumulator >= this.step) {
      this.cb.update(this.step);
      this.accumulator -= this.step;
    }

    // Fractional remainder for smooth interpolation between states.
    const alpha = this.accumulator / this.step;
    this.cb.render(alpha);
  };
}

const MAX_FRAME_TIME = 0.25; // seconds
