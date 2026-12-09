import type { BillboardScreen } from "./billboard.ts";

/**
 * The street's story beats over one run, as plain numbers the set applies to
 * its parts each frame. No three.js here, so it can be unit-tested and stepped from commands.
 *
 *   idle      title / before a run: the test card, natural neon
 *   boot      run:phase intro: screen black, CRT opens (dot → line → full), static burst, LIVE
 *   live      waves and the boss: Dead Channel grips the street (sick neon, dipped lights)
 *   dying     THE ANCHORMAN died: a last burst, the picture collapses to a line, then black
 *   restored  the warm ripple runs out from the dead billboard; rain thins, the fog lifts
 *   lost      run:end fail: SIGNAL LOST — PLEASE STAND BY, the grip stays
 *
 * reset() (run:phase title) puts everything back; a level reload builds a fresh set anyway.
 */

export type StoryMode = "idle" | "boot" | "live" | "dying" | "restored" | "lost";
export type StoryBeat = "boot" | "live" | "restore" | "fail" | "reset";

/** Boot timeline (s): black hold, dot → line, line → full picture (static burst at the end). */
const BOOT = { black: 0.35, line: 0.6, full: 0.85 };
/** Death timeline (s): last burst hold, collapse to a line, line to a dot (then black). */
const DEATH = { hold: 0.6, line: 1.0, dot: 1.25 };
/** Grip fades in / out at this rate per second. */
const GRIP_RATE = 0.6;
/** Rain / fog change over this many seconds after the screen goes black. */
const LIFT_TIME = 3;

const ramp = (t: number, a: number, b: number) => Math.min(1, Math.max(0, (t - a) / (b - a)));

export class Story {
  mode: StoryMode = "idle";
  /** Seconds in the current mode. */
  t = 0;
  /** Billboard CRT power 0..1. */
  power = 1;
  screen: BillboardScreen = "idle";
  /** Dead Channel's grip on the street 0..1. */
  grip = 0;
  /** Seconds since the screen went black on "signal restored"; < 0 before. */
  restore = -1;
  /** 0..1: rain thinned / fog lifted. */
  lift = 0;
  private burst = 0;

  beat(b: StoryBeat): void {
    if (b === "boot") this.boot();
    else if (b === "live") this.live();
    else if (b === "restore") this.restoreSignal();
    else if (b === "fail") this.fail();
    else this.reset();
  }

  boot(): void {
    this.reset();
    this.mode = "boot";
    this.power = 0;
    this.screen = "live";
  }

  /** A wave / the boss without an intro (presets that skip ahead): straight to the live look. */
  live(): void {
    if (this.mode !== "idle") return;
    this.mode = "live";
    this.t = 0;
    this.power = 1;
    this.screen = "live";
    this.burst = Math.max(this.burst, 1);
  }

  restoreSignal(): void {
    if (this.mode === "dying" || this.mode === "restored") return;
    if (this.mode === "idle") this.grip = 1; // triggered by hand: show the whole beat
    this.mode = "dying";
    this.t = 0;
    this.power = 1;
    this.screen = "live";
    this.burst = 1.5;
  }

  fail(): void {
    if (this.mode === "dying" || this.mode === "restored") return;
    this.mode = "lost";
    this.t = 0;
    this.screen = "lost";
    this.burst = 1.2;
  }

  reset(): void {
    this.mode = "idle";
    this.t = 0;
    this.power = 1;
    this.screen = "idle";
    this.grip = 0;
    this.restore = -1;
    this.lift = 0;
    this.burst = 0;
  }

  /** Advance; returns a glitch burst for the billboard this frame (0 = none). */
  update(dt: number): number {
    this.t += dt;
    const t = this.t;
    let burst = this.burst;
    this.burst = 0;
    let gripTarget = 0;
    switch (this.mode) {
      case "boot":
        this.power = 0.3 * ramp(t, BOOT.black, BOOT.line) + 0.7 * ramp(t, BOOT.line, BOOT.full);
        if (t >= BOOT.full) {
          this.mode = "live";
          this.t = 0;
          burst = Math.max(burst, 1.5); // the static burst the test card snaps in under
        }
        gripTarget = t > BOOT.line ? 1 : 0;
        break;
      case "live":
        gripTarget = 1;
        break;
      case "lost":
        this.power = Math.min(1, this.power + dt * 2);
        gripTarget = 1;
        break;
      case "dying":
      case "restored": {
        gripTarget = this.grip; // per-sign ripple takes the grip off; keep the uniform as is
        this.power = 1 - 0.7 * ramp(t, DEATH.hold, DEATH.line) - 0.3 * ramp(t, DEATH.line, DEATH.dot);
        if (t >= DEATH.dot) {
          if (this.mode === "dying") this.mode = "restored";
          this.restore = t - DEATH.dot;
          this.lift = Math.min(1, this.restore / LIFT_TIME);
          this.lift = this.lift * this.lift * (3 - 2 * this.lift);
        }
        break;
      }
    }
    const step = GRIP_RATE * dt;
    this.grip += Math.max(-step, Math.min(step, gripTarget - this.grip));
    return burst;
  }

  /** 0..1 how much of the grip still holds a point `dist` m from the billboard (ripple aware). */
  gripAt(dist: number, speed: number): number {
    if (this.restore < 0) return this.grip;
    return this.restore - dist / speed < 0 ? this.grip : 0;
  }

  /** Whether the ripple has passed a point `dist` m from the billboard. */
  restoredAt(dist: number, speed: number, flicker = 0): boolean {
    return this.restore >= 0 && this.restore - dist / speed >= flicker;
  }
}
