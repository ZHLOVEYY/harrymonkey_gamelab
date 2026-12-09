import { load, save } from "../save.ts";

// Player volume settings (0..1 each), saved locally under "<game>:audio". The settings screen
// (UI branch) reads and writes them through getVolumes() / setVolume() in audio.ts.

export interface AudioSettings {
  master: number;
  music: number;
  sfx: number;
  voice: number;
  muted: boolean;
}

export type VolumeKind = "master" | "music" | "sfx" | "voice";

export const AUDIO_DEFAULTS: AudioSettings = { master: 0.8, music: 0.7, sfx: 0.9, voice: 1, muted: false };

function clamp01(x: unknown, fallback: number): number {
  return typeof x === "number" && Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : fallback;
}

export function loadAudioSettings(): AudioSettings {
  const saved = load<Partial<AudioSettings>>("audio") ?? {};
  return {
    master: clamp01(saved.master, AUDIO_DEFAULTS.master),
    music: clamp01(saved.music, AUDIO_DEFAULTS.music),
    sfx: clamp01(saved.sfx, AUDIO_DEFAULTS.sfx),
    voice: clamp01(saved.voice, AUDIO_DEFAULTS.voice),
    muted: saved.muted === true,
  };
}

export function saveAudioSettings(s: AudioSettings): void {
  save("audio", s);
}

export { clamp01 };
