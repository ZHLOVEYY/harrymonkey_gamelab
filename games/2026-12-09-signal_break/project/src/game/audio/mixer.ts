import type * as THREE from "three";
import { assetUrl } from "../assets.ts";
import { type AudioSettings, loadAudioSettings, saveAudioSettings, type VolumeKind } from "./audio_settings.ts";

// Web Audio graph and buffer cache. One AudioContext, created suspended at boot and resumed on
// the first user gesture (browser autoplay rules).
//
//   sfx sources ──(panner)──► sfxBus ──────────────────────────────┐
//   voice sources ──────────► voiceBus ────────────────────────────┤
//   music sources ─► musicFilter (low-pass: slow-mo, pause) ─► duck ─► musicBus ─► master ─► out

export class Mixer {
  readonly ctx: AudioContext;
  readonly master: GainNode;
  readonly sfxBus: GainNode;
  readonly voiceBus: GainNode;
  readonly musicBus: GainNode;
  readonly musicIn: GainNode;
  private readonly musicFilter: BiquadFilterNode;
  private readonly duck: GainNode;
  readonly settings: AudioSettings = loadAudioSettings();
  private buffers = new Map<string, Promise<AudioBuffer | null>>();
  /** Files that failed to load or decode (probe + test). */
  readonly failed = new Set<string>();
  private unlockWaiters: (() => void)[] = [];

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    const g = () => this.ctx.createGain();
    this.master = g();
    this.sfxBus = g();
    this.voiceBus = g();
    this.musicBus = g();
    this.musicIn = g();
    this.duck = g();
    this.musicFilter = this.ctx.createBiquadFilter();
    this.musicFilter.type = "lowpass";
    this.musicFilter.frequency.value = 20000;
    this.musicFilter.Q.value = 0.8;
    this.musicIn.connect(this.musicFilter).connect(this.duck).connect(this.musicBus).connect(this.master);
    this.sfxBus.connect(this.master);
    this.voiceBus.connect(this.master);
    this.master.connect(this.ctx.destination);
    this.applyVolumes();
  }

  /** Sound waits for a gesture even where the browser would allow autoplay (one behaviour everywhere). */
  private gestured = false;

  get unlocked(): boolean {
    return this.gestured && this.ctx.state === "running";
  }

  /** Resume the context; call from inside a user-gesture handler. */
  unlock(): void {
    if (this.unlocked) return;
    this.gestured = true;
    this.ctx.resume().then(() => {
      for (const fn of this.unlockWaiters.splice(0)) fn();
    });
  }

  /** Runs fn now if unlocked, else once the context starts. */
  whenUnlocked(fn: () => void): void {
    if (this.unlocked) fn();
    else this.unlockWaiters.push(fn);
  }

  load(file: string): Promise<AudioBuffer | null> {
    let p = this.buffers.get(file);
    if (!p) {
      p = fetch(assetUrl(`audio/${file}`))
        .then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        })
        .then((data) => this.ctx.decodeAudioData(data))
        .catch((err) => {
          this.failed.add(file);
          console.warn(`[audio] ${file}: ${String(err)}`);
          return null;
        });
      this.buffers.set(file, p);
    }
    return p;
  }

  /** The decoded buffer if it is ready (sfx are preloaded; a miss just skips the sound). */
  ready = new Map<string, AudioBuffer>();

  preload(files: string[]): Promise<void> {
    return Promise.all(
      files.map((f) =>
        this.load(f).then((b) => {
          if (b) this.ready.set(f, b);
        }),
      ),
    ).then(() => undefined);
  }

  /** Play a buffer into a bus; position = world space (panned against the listener). */
  play(
    buffer: AudioBuffer,
    bus: AudioNode,
    opts: { gain?: number; rate?: number; position?: THREE.Vector3; loop?: boolean; offset?: number } = {},
  ): { source: AudioBufferSourceNode; gain: GainNode } {
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = opts.loop ?? false;
    source.playbackRate.value = opts.rate ?? 1;
    const gain = this.ctx.createGain();
    gain.gain.value = opts.gain ?? 1;
    source.connect(gain);
    if (opts.position) {
      const p = this.ctx.createPanner();
      p.panningModel = "equalpower";
      p.distanceModel = "inverse";
      p.refDistance = 5;
      p.rolloffFactor = 0.8;
      p.positionX.value = opts.position.x;
      p.positionY.value = opts.position.y;
      p.positionZ.value = opts.position.z;
      gain.connect(p).connect(bus);
    } else {
      gain.connect(bus);
    }
    source.start(0, opts.offset ?? 0);
    return { source, gain };
  }

  /** Listener follows the camera (called every rendered frame). */
  setListener(camera: THREE.Camera): void {
    const l = this.ctx.listener;
    const e = camera.matrixWorld.elements;
    const t = this.ctx.currentTime;
    // forward = -Z column, up = Y column of the camera's world matrix
    if (l.positionX) {
      l.positionX.setTargetAtTime(e[12], t, 0.02);
      l.positionY.setTargetAtTime(e[13], t, 0.02);
      l.positionZ.setTargetAtTime(e[14], t, 0.02);
      l.forwardX.value = -e[8];
      l.forwardY.value = -e[9];
      l.forwardZ.value = -e[10];
      l.upX.value = e[4];
      l.upY.value = e[5];
      l.upZ.value = e[6];
    } else {
      // Firefox before 2024 has only the deprecated setters
      l.setPosition(e[12], e[13], e[14]);
      l.setOrientation(-e[8], -e[9], -e[10], e[4], e[5], e[6]);
    }
  }

  /** Music low-pass cutoff in Hz (20000 = open). */
  setMusicFilter(hz: number, seconds = 0.25): void {
    this.musicFilter.frequency.setTargetAtTime(hz, this.ctx.currentTime, seconds / 3);
  }

  /** Music level under voice lines (1 = no ducking). */
  setDuck(level: number, seconds: number): void {
    this.duck.gain.setTargetAtTime(level, this.ctx.currentTime, seconds / 3);
  }

  setVolume(kind: VolumeKind, value: number): void {
    this.settings[kind] = Math.min(1, Math.max(0, value));
    this.applyVolumes();
    saveAudioSettings(this.settings);
  }

  setMuted(muted: boolean): void {
    this.settings.muted = muted;
    this.applyVolumes();
    saveAudioSettings(this.settings);
  }

  private applyVolumes(): void {
    const s = this.settings;
    const t = this.ctx.currentTime;
    // squared: perceived loudness follows a slider better than linear gain
    const curve = (x: number) => x * x;
    this.master.gain.setTargetAtTime(s.muted ? 0 : curve(s.master), t, 0.02);
    this.musicBus.gain.setTargetAtTime(curve(s.music), t, 0.02);
    this.sfxBus.gain.setTargetAtTime(curve(s.sfx), t, 0.02);
    this.voiceBus.gain.setTargetAtTime(curve(s.voice), t, 0.02);
  }
}
