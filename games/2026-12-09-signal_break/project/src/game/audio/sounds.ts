import type { VoiceCue } from "../combat/combat_events.ts";
import type { MusicTrack, SfxName } from "./audio.ts";

// The sound tables: which files each name plays and how loud. Files live in
// public/assets/audio/{sfx,music,voice}/ and are built by source/audio/build.mjs (loudness is
// normalised there, so the mix is set here).

export interface SfxDef {
  /** Variants; one is picked at random, never the same twice in a row. */
  files: string[];
  gain: number;
  /** ± playback-rate jitter (0.05 = ±5 %), so repeats do not sound machine-gunned. */
  pitch: number;
  /** Most copies sounding at once; the oldest is cut. */
  max: number;
}

const v = (name: string, n: number) => Array.from({ length: n }, (_, i) => `sfx/${name}_${i + 1}.mp3`);

export const SFX: Record<SfxName, SfxDef> = {
  swing_light: { files: v("swing_light", 3), gain: 0.55, pitch: 0.06, max: 3 },
  swing_heavy: { files: v("swing_heavy", 2), gain: 0.7, pitch: 0.05, max: 2 },
  hit: { files: v("hit", 3), gain: 0.75, pitch: 0.08, max: 4 },
  hit_crit: { files: v("hit_crit", 2), gain: 0.9, pitch: 0.04, max: 2 },
  dash: { files: v("dash", 2), gain: 0.5, pitch: 0.06, max: 2 },
  perfect_dodge: { files: v("perfect_dodge", 1), gain: 0.9, pitch: 0, max: 1 },
  skill: { files: v("skill", 1), gain: 0.85, pitch: 0.03, max: 2 },
  ult: { files: v("ult", 1), gain: 1, pitch: 0, max: 1 },
  player_hurt: { files: v("player_hurt", 1), gain: 0.7, pitch: 0.08, max: 2 },
  enemy_spawn: { files: v("enemy_spawn", 1), gain: 0.45, pitch: 0.1, max: 3 },
  enemy_death: { files: v("enemy_death", 1), gain: 0.6, pitch: 0.1, max: 4 },
  boss_slam: { files: v("boss_slam", 1), gain: 1, pitch: 0.03, max: 2 },
  boss_beam: { files: v("boss_beam", 1), gain: 0.85, pitch: 0.02, max: 1 },
  boss_roar: { files: v("boss_roar", 1), gain: 0.9, pitch: 0.03, max: 1 },
  ui_click: { files: v("ui_click", 1), gain: 0.45, pitch: 0.03, max: 2 },
  ui_hover: { files: v("ui_hover", 1), gain: 0.25, pitch: 0.05, max: 2 },
  ui_confirm: { files: v("ui_confirm", 1), gain: 0.55, pitch: 0, max: 1 },
  wave_start: { files: v("wave_start", 1), gain: 0.8, pitch: 0, max: 1 },
  footstep: { files: v("footstep", 3), gain: 0.3, pitch: 0.08, max: 2 },
};

export const SFX_NAMES = Object.keys(SFX) as SfxName[];

/** Rain bed under every level (sfx bus). */
export const AMBIENCE = { file: "sfx/ambience_rain.mp3", gain: 0.18 };

export interface MusicDef {
  file: string;
  gain: number;
  loop: boolean;
}

export const MUSIC: Record<MusicTrack, MusicDef> = {
  title: { file: "music/title.mp3", gain: 0.8, loop: true },
  combat: { file: "music/combat.mp3", gain: 0.7, loop: true },
  boss: { file: "music/boss.mp3", gain: 0.75, loop: true },
  result: { file: "music/result.mp3", gain: 0.8, loop: false },
};

export const MUSIC_TRACKS = Object.keys(MUSIC) as MusicTrack[];

/** story: queued, always plays. bark: dropped when anyone is speaking or queued. */
export type VoicePriority = "story" | "bark" | "bark_high";

export interface VoiceDef {
  files: string[];
  speaker: "vex" | "juno" | "anchorman";
  priority: VoicePriority;
  gain: number;
}

const vo = (cue: VoiceCue, n: number) => Array.from({ length: n }, (_, i) => `voice/${cue}_${i + 1}.mp3`);

export const VOICE: Record<VoiceCue, VoiceDef> = {
  intro: { files: vo("intro", 1), speaker: "vex", priority: "story", gain: 1 },
  wave1: { files: vo("wave1", 1), speaker: "vex", priority: "story", gain: 1 },
  wave2: { files: vo("wave2", 1), speaker: "vex", priority: "story", gain: 1 },
  wave3: { files: vo("wave3", 1), speaker: "vex", priority: "story", gain: 1 },
  boss_intro: { files: vo("boss_intro", 1), speaker: "anchorman", priority: "story", gain: 1 },
  boss_phase2: { files: vo("boss_phase2", 1), speaker: "anchorman", priority: "story", gain: 1 },
  perfect_dodge: { files: vo("perfect_dodge", 3), speaker: "juno", priority: "bark", gain: 0.9 },
  ult: { files: vo("ult", 2), speaker: "juno", priority: "bark_high", gain: 1 },
  player_down: { files: vo("player_down", 2), speaker: "juno", priority: "story", gain: 0.95 },
  clear: { files: vo("clear", 1), speaker: "vex", priority: "story", gain: 1 },
  fail: { files: vo("fail", 1), speaker: "vex", priority: "story", gain: 1 },
};

export const VOICE_CUES = Object.keys(VOICE) as VoiceCue[];

/** Every file the game loads up front (music is fetched when first played). */
export function eagerFiles(): string[] {
  return [
    ...Object.values(SFX).flatMap((d) => d.files),
    ...Object.values(VOICE).flatMap((d) => d.files),
    AMBIENCE.file,
  ];
}
