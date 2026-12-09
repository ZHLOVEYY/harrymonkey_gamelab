import type { MusicTrack } from "./audio.ts";
import type { Mixer } from "./mixer.ts";
import { MUSIC } from "./sounds.ts";

// One music track at a time, crossfaded. A request before the first user gesture (or while the
// file is still loading) is remembered; the newest request wins when the track is ready.

const FADE_OUT = 1.2;
const FADE_IN = 0.8;

export class MusicPlayer {
  private current: { track: MusicTrack; source: AudioBufferSourceNode; gain: GainNode } | null = null;
  /** The track the game asked for last (null = silence), even if it is not sounding yet. */
  wanted: MusicTrack | null = null;
  private request = 0;

  constructor(private mixer: Mixer) {}

  get playing(): MusicTrack | null {
    return this.current?.track ?? null;
  }

  play(track: MusicTrack | null): void {
    if (track === this.wanted && (track === null || this.current?.track === track)) return;
    this.wanted = track;
    const id = ++this.request;
    if (track === null) {
      this.fadeOutCurrent();
      return;
    }
    const def = MUSIC[track];
    this.mixer.load(def.file).then((buffer) => {
      this.mixer.whenUnlocked(() => {
        if (id !== this.request || !buffer) return;
        this.fadeOutCurrent();
        const { source, gain } = this.mixer.play(buffer, this.mixer.musicIn, { gain: 0, loop: def.loop });
        const t = this.mixer.ctx.currentTime;
        // a sting starts at once; loops ease in under the outgoing track
        gain.gain.setValueAtTime(0, t);
        gain.gain.linearRampToValueAtTime(def.gain, t + (def.loop ? FADE_IN : 0.03));
        this.current = { track, source, gain };
        source.onended = () => {
          if (this.current?.source === source) this.current = null;
        };
      });
    });
  }

  private fadeOutCurrent(): void {
    const c = this.current;
    if (!c) return;
    this.current = null;
    const t = this.mixer.ctx.currentTime;
    c.gain.gain.cancelScheduledValues(t);
    c.gain.gain.setValueAtTime(c.gain.gain.value, t);
    c.gain.gain.linearRampToValueAtTime(0, t + FADE_OUT);
    c.source.stop(t + FADE_OUT + 0.05);
  }
}
