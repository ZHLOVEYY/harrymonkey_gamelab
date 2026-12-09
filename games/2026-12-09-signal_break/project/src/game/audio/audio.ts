import type * as THREE from "three";
import type { VoiceCue } from "../combat/combat_events.ts";
import type { Game } from "../game.ts";
import type { VolumeKind } from "./audio_settings.ts";
import { type AudioOut, footsteps, mapEvents, uiSounds } from "./event_map.ts";
import { Mixer } from "./mixer.ts";
import { MusicPlayer } from "./music.ts";
import { AMBIENCE, eagerFiles, MUSIC_TRACKS, SFX, SFX_NAMES, VOICE_CUES } from "./sounds.ts";
import { VoicePlayer } from "./voice.ts";

// Audio API. ElevenLabs SFX / music / voice, mapped from
// the combat events in event_map.ts — that file is the list of what plays automatically, so
// gameplay calls playSfx() only for sounds no event covers. Web Audio: one context, unlocked on
// the first user gesture; volumes saved per player (audio_settings.ts).

export type SfxName =
  | "swing_light"
  | "swing_heavy"
  | "hit"
  | "hit_crit"
  | "dash"
  | "perfect_dodge"
  | "skill"
  | "ult"
  | "player_hurt"
  | "enemy_spawn"
  | "enemy_death"
  | "boss_slam"
  | "boss_beam"
  | "boss_roar"
  | "ui_click"
  | "ui_hover"
  | "ui_confirm"
  | "wave_start"
  | "footstep";

export type MusicTrack = "title" | "combat" | "boss" | "result";

let mixer: Mixer | null = null;
let music: MusicPlayer | null = null;
let voice: VoicePlayer | null = null;
const lastVariant = new Map<SfxName, string>();
const sounding = new Map<SfxName, AudioBufferSourceNode[]>();
const filters = new Map<string, number>();
/** Recent sfx names (probe, sound-board test). */
const sfxLog: SfxName[] = [];
const GESTURES = ["pointerdown", "keydown", "touchstart"] as const;

/** Called once at boot. Must not start sound before a user gesture (browser autoplay rules). */
export function installAudio(game: Game): void {
  if (mixer || typeof AudioContext === "undefined") return;
  const m = new Mixer();
  mixer = m;
  music = new MusicPlayer(m);
  voice = new VoicePlayer(m);
  const preload = m.preload(eagerFiles());

  const unlock = () => m.unlock();
  for (const type of GESTURES) addEventListener(type, unlock, { capture: true, passive: true });
  m.whenUnlocked(() => {
    for (const type of GESTURES) removeEventListener(type, unlock, true);
    preload.then(() => {
      const rain = m.ready.get(AMBIENCE.file);
      if (rain) m.play(rain, m.sfxBus, { gain: AMBIENCE.gain, loop: true });
    });
  });

  const out: AudioOut = {
    sfx: (name, opts) => playSfx(name, opts),
    music: (track) => playMusic(track),
    voice: (cue) => playVoice(cue),
    filter: (key, hz) => {
      if (hz === null) filters.delete(key);
      else filters.set(key, hz);
      m.setMusicFilter(Math.min(20000, ...filters.values()));
    },
  };
  mapEvents(game, out);
  uiSounds(out);
  const stepTick = footsteps(game, out);
  game.addSystem({
    id: "audio",
    update: (dt) => {
      m.setListener(game.camera);
      if (game.loop.simulate) stepTick(dt);
    },
  });

  game.commands.set("sfx", (name) => playSfx(String(name) as SfxName));
  game.commands.set("music", (track) => playMusic(track ? (String(track) as MusicTrack) : null));
  game.commands.set("voice", (cue) => playVoice(String(cue) as VoiceCue));
  game.commands.set("volume", (kind, value) => setVolume(String(kind) as VolumeKind, Number(value)));
  game.probes.set("audio", () => ({
    state: m.ctx.state,
    unlocked: m.unlocked,
    loaded: m.ready.size,
    expected: eagerFiles().length,
    failed: [...m.failed],
    music: music?.playing ?? null,
    musicWanted: music?.wanted ?? null,
    speaking: voice?.speaking ?? null,
    queued: voice?.queued ?? [],
    voiceLog: voice?.log.slice(-10) ?? [],
    sfxLog: sfxLog.slice(-10),
    volumes: { ...m.settings },
    filters: Object.fromEntries(filters),
  }));
}

export function playSfx(name: SfxName, opts?: { position?: THREE.Vector3; volume?: number; rate?: number }): void {
  const m = mixer;
  const def = SFX[name];
  if (!m || !def || !m.unlocked) return;
  // a different variant than last time
  const options = def.files.length > 1 ? def.files.filter((f) => f !== lastVariant.get(name)) : def.files;
  const file = options[Math.floor(Math.random() * options.length)];
  const buffer = m.ready.get(file);
  if (!buffer) return;
  lastVariant.set(name, file);
  const list = sounding.get(name) ?? [];
  sounding.set(name, list);
  while (list.length >= def.max) list.shift()?.stop();
  const jitter = def.pitch * (Math.random() * 2 - 1);
  const { source } = m.play(buffer, m.sfxBus, {
    gain: def.gain * (opts?.volume ?? 1) * (1 - Math.random() * 0.12),
    rate: (opts?.rate ?? 1) * (1 + jitter),
    position: opts?.position,
  });
  list.push(source);
  source.onended = () => {
    const i = list.indexOf(source);
    if (i >= 0) list.splice(i, 1);
  };
  sfxLog.push(name);
  if (sfxLog.length > 30) sfxLog.shift();
}

/** Crossfades to the track; null stops music. */
export function playMusic(track: MusicTrack | null): void {
  music?.play(track);
}

/** A voice line (queued / dropped by priority, see voice.ts). Usually via the "voice" event. */
export function playVoice(cue: VoiceCue): void {
  voice?.say(cue);
}

export function stopVoices(): void {
  voice?.stopAll();
}

/** For the settings screen: current volumes 0..1 and mute. */
export function getVolumes(): { master: number; music: number; sfx: number; voice: number; muted: boolean } {
  return mixer ? { ...mixer.settings } : { master: 0, music: 0, sfx: 0, voice: 0, muted: true };
}

/** Saved at once (localStorage "<game>:audio"). */
export function setVolume(kind: VolumeKind, value: number): void {
  mixer?.setVolume(kind, value);
}

export function setMuted(muted: boolean): void {
  mixer?.setMuted(muted);
}

/** True once the first user gesture started the audio context. */
export function audioUnlocked(): boolean {
  return mixer?.unlocked ?? false;
}

export { MUSIC_TRACKS, SFX_NAMES, VOICE_CUES };
