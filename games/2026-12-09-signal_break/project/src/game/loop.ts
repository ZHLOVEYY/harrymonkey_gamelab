// Accumulator game loop (pattern: Kinema core/GameLoop): fixed 60 Hz physics steps, render
// every animation frame with an interpolation alpha. Godot equivalent: _physics_process at a
// fixed rate, _process every frame.

export const PHYSICS_DT = 1 / 60;
/** Longest frame we simulate; a longer stall (tab in background, debugger) is dropped. */
const MAX_FRAME = 0.25;
const MAX_STEPS = 5;

export interface LoopHooks {
  /** Once per frame before the fixed steps: poll input. */
  beginFrame(dt: number): void;
  /** Each fixed step, before the physics world steps. */
  physicsUpdate(dt: number): void;
  /** Steps the physics world (no-op when the level has no physics). */
  stepPhysics(dt: number): void;
  /** Each render frame; alpha in [0,1] between the last two physics states. */
  update(dt: number, alpha: number): void;
  render(): void;
}

export class GameLoop {
  /** False = P freeze: the frame renders, nothing simulates. */
  simulate = true;
  /** Multiplies simulated time (slow motion in debug, 0 = paused). */
  timeScale = 1;
  /** Seconds of hitstop left; while > 0 the world is frozen but still drawn. */
  hitstop = 0;
  /** Frame time of the last frames, for the bench (ms, ring of 240). */
  readonly frameMs: number[] = [];
  frames = 0;

  private accumulator = 0;
  private last = 0;
  private handle = 0;
  private running = false;

  constructor(private hooks: LoopHooks) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const tick = (now: number) => {
      if (!this.running) return;
      this.handle = requestAnimationFrame(tick);
      this.tick(now);
    };
    this.handle = requestAnimationFrame(tick);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.handle);
  }

  /** One frame; public so tests can drive the loop without requestAnimationFrame. */
  tick(now: number): void {
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (dt > MAX_FRAME) dt = MAX_FRAME;
    if (dt < 0) dt = 0;
    this.frameMs.push(dt * 1000);
    if (this.frameMs.length > 240) this.frameMs.shift();
    this.frames++;

    let simDt = this.simulate ? dt * this.timeScale : 0;
    if (this.hitstop > 0) {
      this.hitstop -= dt;
      simDt = 0;
      // frozen time must not come back as catch-up steps afterwards
      this.accumulator = 0;
    }

    this.hooks.beginFrame(dt);
    this.accumulator = Math.min(this.accumulator + simDt, PHYSICS_DT * MAX_STEPS);
    while (this.accumulator >= PHYSICS_DT) {
      this.hooks.physicsUpdate(PHYSICS_DT);
      this.hooks.stepPhysics(PHYSICS_DT);
      this.accumulator -= PHYSICS_DT;
    }
    const alpha = Math.min(1, this.accumulator / PHYSICS_DT);
    this.hooks.update(simDt, alpha);
    this.hooks.render();
  }
}
