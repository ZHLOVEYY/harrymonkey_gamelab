import * as THREE from "three";

/**
 * Animation state layer over AnimationMixer (three has no AnimationTree). A character declares
 * a profile as data (pattern: Kinema AnimationProfile): which clip each gameplay state plays,
 * a speed blend for locomotion, fallbacks for clips a model lacks, and one-shots that play over
 * the top. The gameplay layer only calls setState() / setSpeed() / oneShot().
 */

export interface ClipDef {
  clip: string;
  loop?: boolean;
  timeScale?: number;
}

export interface AnimationProfile {
  states: Record<string, ClipDef>;
  /** State that blends idle → walk → run by speed (m/s). */
  locomotion?: { state: string; idle: string; walk: string; run: string; walkSpeed: number; runSpeed: number };
  /** State → state to use when its clip is missing in the model. */
  fallbacks?: Record<string, string>;
  /** Crossfade seconds. */
  fade?: number;
}

export class Animator {
  readonly mixer: THREE.AnimationMixer;
  state = "";
  private actions = new Map<string, THREE.AnimationAction>();
  private current: THREE.AnimationAction | null = null;
  private loco: { idle: THREE.AnimationAction; walk: THREE.AnimationAction; run: THREE.AnimationAction } | null = null;

  constructor(
    root: THREE.Object3D,
    clips: THREE.AnimationClip[],
    private profile: AnimationProfile,
  ) {
    this.mixer = new THREE.AnimationMixer(root);
    for (const clip of clips) this.actions.set(clip.name, this.mixer.clipAction(clip));
    const l = profile.locomotion;
    if (l) {
      const [idle, walk, run] = [l.idle, l.walk, l.run].map((n) => this.actions.get(n));
      if (idle && walk && run) this.loco = { idle, walk, run };
    }
  }

  /** Clip names in the model (to fill a profile). */
  clipNames(): string[] {
    return [...this.actions.keys()];
  }

  private resolve(state: string): ClipDef | null {
    const seen = new Set<string>();
    let s: string | undefined = state;
    while (s && !seen.has(s)) {
      seen.add(s);
      const def: ClipDef | undefined = this.profile.states[s];
      if (def && this.actions.has(def.clip)) return def;
      s = this.profile.fallbacks?.[s];
    }
    return null;
  }

  setState(state: string): void {
    if (state === this.state) return;
    this.state = state;
    const fade = this.profile.fade ?? 0.2;
    if (this.loco && state === this.profile.locomotion?.state) {
      this.current?.fadeOut(fade);
      this.current = null;
      for (const a of Object.values(this.loco)) a.reset().setEffectiveWeight(0).fadeIn(fade).play();
      return;
    }
    if (this.loco) for (const a of Object.values(this.loco)) a.fadeOut(fade);
    const def = this.resolve(state);
    if (!def) return;
    const next = this.actions.get(def.clip)!;
    next.reset();
    next.setLoop(def.loop === false ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = def.loop === false;
    next.timeScale = def.timeScale ?? 1;
    next.fadeIn(fade).play();
    if (this.current && this.current !== next) this.current.fadeOut(fade);
    this.current = next;
  }

  /** Locomotion blend weights from ground speed. */
  setSpeed(speed: number): void {
    const l = this.profile.locomotion;
    if (!this.loco || !l || this.state !== l.state) return;
    const w = THREE.MathUtils.clamp(speed / l.walkSpeed, 0, 1);
    const r = THREE.MathUtils.clamp((speed - l.walkSpeed) / Math.max(0.01, l.runSpeed - l.walkSpeed), 0, 1);
    this.loco.idle.setEffectiveWeight(1 - w);
    this.loco.walk.setEffectiveWeight(w * (1 - r));
    this.loco.run.setEffectiveWeight(w * r);
  }

  /** Play a clip once over the current state (hit, attack); resolves when it ends. */
  oneShot(clip: string, fade = 0.1): Promise<void> {
    const a = this.actions.get(clip);
    if (!a) return Promise.resolve();
    a.reset().setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = false;
    a.fadeIn(fade).play();
    return new Promise((ok) => {
      const done = (e: { action: THREE.AnimationAction }) => {
        if (e.action !== a) return;
        this.mixer.removeEventListener("finished", done);
        a.fadeOut(fade);
        ok();
      };
      this.mixer.addEventListener("finished", done);
    });
  }

  update(dt: number): void {
    this.mixer.update(dt);
  }
}
