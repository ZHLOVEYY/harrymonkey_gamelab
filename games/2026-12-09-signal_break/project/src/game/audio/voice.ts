import type { VoiceCue } from "../combat/combat_events.ts";
import type { Mixer } from "./mixer.ts";
import { VOICE } from "./sounds.ts";

// Voice lines never overlap. story lines queue (max 3) and always play; a bark is dropped when
// anyone is speaking or queued; a high bark ("Drop the beat!") cuts a bark but never a story
// line. Music ducks to DUCK while anyone speaks.

const DUCK = 0.35;
const GAP = 0.2; // s between queued lines
const MAX_QUEUE = 3;
/** The same cue again within this many seconds is ignored (event fired twice). */
const REPEAT_GUARD = 1.2;

export class VoicePlayer {
  private queue: VoiceCue[] = [];
  private current: { cue: VoiceCue; source: AudioBufferSourceNode } | null = null;
  private lastFile = new Map<VoiceCue, string>();
  private lastCueAt = new Map<VoiceCue, number>();
  private gapTimer = 0;
  /** Recent cues played (probe). */
  readonly log: VoiceCue[] = [];

  constructor(private mixer: Mixer) {}

  get speaking(): VoiceCue | null {
    return this.current?.cue ?? null;
  }

  get queued(): VoiceCue[] {
    return [...this.queue];
  }

  say(cue: VoiceCue): void {
    const def = VOICE[cue];
    if (!def || !this.mixer.unlocked) return;
    const now = this.mixer.ctx.currentTime;
    if (now - (this.lastCueAt.get(cue) ?? -99) < REPEAT_GUARD) return;
    this.lastCueAt.set(cue, now);
    const busy = this.current !== null || this.queue.length > 0;
    if (def.priority === "bark") {
      if (!busy) this.start(cue);
      return;
    }
    if (def.priority === "bark_high") {
      if (this.current && VOICE[this.current.cue].priority !== "story") this.stopCurrent();
      if (!this.current) this.start(cue);
      return;
    }
    // story
    if (!busy) this.start(cue);
    else if (this.current && VOICE[this.current.cue].priority !== "story") {
      this.stopCurrent();
      this.start(cue);
    } else {
      this.queue.push(cue);
      if (this.queue.length > MAX_QUEUE) this.queue.shift();
    }
  }

  stopAll(): void {
    this.queue.length = 0;
    this.stopCurrent();
  }

  private start(cue: VoiceCue): void {
    const def = VOICE[cue];
    // no immediate repeat of the same take
    const options = def.files.length > 1 ? def.files.filter((f) => f !== this.lastFile.get(cue)) : def.files;
    const file = options[Math.floor(Math.random() * options.length)];
    const buffer = this.mixer.ready.get(file);
    if (!buffer) {
      this.next();
      return;
    }
    this.lastFile.set(cue, file);
    const { source } = this.mixer.play(buffer, this.mixer.voiceBus, { gain: def.gain });
    this.current = { cue, source };
    this.log.push(cue);
    if (this.log.length > 20) this.log.shift();
    this.mixer.setDuck(DUCK, 0.15);
    source.onended = () => {
      if (this.current?.source !== source) return;
      this.current = null;
      this.next();
    };
  }

  private stopCurrent(): void {
    const c = this.current;
    this.current = null;
    if (c) {
      c.source.onended = null;
      c.source.stop();
    }
  }

  private next(): void {
    clearTimeout(this.gapTimer);
    const cue = this.queue.shift();
    if (!cue) {
      this.mixer.setDuck(1, 0.6);
      return;
    }
    this.gapTimer = window.setTimeout(() => {
      if (!this.current) this.start(cue);
    }, GAP * 1000);
  }
}
