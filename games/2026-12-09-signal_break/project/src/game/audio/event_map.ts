import * as THREE from "three";
import type { Vec3Arr } from "../combat/combat_events.ts";
import type { Game } from "../game.ts";
import type { SfxName } from "./audio.ts";

// Which game events play which sound. This is the whole automatic mapping — gameplay and UI must
// not play these again themselves.

export interface AudioOut {
  sfx(name: SfxName, opts?: { position?: THREE.Vector3; volume?: number; rate?: number }): void;
  music(track: "title" | "combat" | "boss" | "result" | null): void;
  voice(cue: import("../combat/combat_events.ts").VoiceCue): void;
  /** Named music low-pass requests; the lowest cutoff wins. */
  filter(key: string, hz: number | null): void;
}

const at = (p: Vec3Arr) => new THREE.Vector3(p[0], p[1], p[2]);

export function mapEvents(game: Game, out: AudioOut): () => void {
  const ev = game.events;
  const offs = [
    ev.on("player:move", ({ move, position }) => {
      const pos = at(position);
      if (move === "light4") out.sfx("swing_heavy", { position: pos, rate: 1.12 });
      else if (move.startsWith("light")) out.sfx("swing_light", { position: pos });
      else if (move === "heavy") out.sfx("swing_heavy", { position: pos });
      else if (move === "skill") out.sfx("skill", { position: pos });
      else if (move === "dash") out.sfx("dash", { position: pos });
      // "ult": the sting plays on ult:cutin
    }),
    ev.on("player:dodge", ({ perfect, position }) => {
      if (perfect) out.sfx("perfect_dodge", { position: at(position) });
    }),
    ev.on("combat:hit", ({ target, crit, kind, position }) => {
      // damage on players sounds through player:hurt
      if (target !== "enemy") return;
      const rate = kind === "anchorman" ? 0.85 : undefined;
      out.sfx(crit ? "hit_crit" : "hit", { position: at(position), rate });
    }),
    ev.on("player:hurt", ({ position }) => out.sfx("player_hurt", { position: at(position) })),
    ev.on("enemy:spawn", ({ kind, position }) => {
      if (kind === "anchorman") out.sfx("boss_roar", { position: at(position) });
      else out.sfx("enemy_spawn", { position: at(position) });
    }),
    ev.on("enemy:died", ({ kind, position }) => {
      const pos = at(position);
      if (kind === "anchorman") {
        out.sfx("boss_slam", { position: pos, rate: 0.8 });
        out.sfx("enemy_death", { position: pos, rate: 0.6, volume: 1.5 });
      } else out.sfx("enemy_death", { position: pos });
    }),
    ev.on("enemy:attack", ({ kind, attack, position }) => {
      const pos = at(position);
      const a = attack.toLowerCase();
      if (kind === "anchorman") {
        if (a.includes("slam")) out.sfx("boss_slam", { position: pos });
        else if (a.includes("beam")) out.sfx("boss_beam", { position: pos });
        else if (a.includes("roar") || a.includes("summon")) out.sfx("boss_roar", { position: pos });
        else out.sfx("swing_heavy", { position: pos, rate: 0.6, volume: 1.3 }); // sweep
      } else if (kind === "husk_dasher") out.sfx("dash", { position: pos, rate: 0.75 });
      else out.sfx("swing_light", { position: pos, rate: 0.7, volume: 0.6 });
    }),
    ev.on("run:phase", ({ phase }) => {
      if (phase === "title") out.music("title");
      else if (phase === "intro" || phase === "wave") out.music("combat");
      else if (phase === "boss") out.music("boss");
      if (phase === "wave") out.sfx("wave_start");
      // "result": run:end decides (clear sting / silence)
    }),
    ev.on("run:end", ({ result }) => {
      if (result === "clear") out.music("result");
      else out.music(null);
    }),
    ev.on("fx:slowmo", ({ on }) => out.filter("slowmo", on ? 650 : null)),
    ev.on("game:paused", ({ paused }) => out.filter("pause", paused ? 400 : null)),
    ev.on("ult:cutin", () => out.sfx("ult")),
    ev.on("voice", ({ cue }) => out.voice(cue)),
  ];
  return () => {
    for (const off of offs) off();
  };
}

/**
 * Footsteps from the local player's movement (no event carries steps): a step every STRIDE
 * metres while it moves on the ground. Reads only the "player" group node's position.
 */
export function footsteps(game: Game, out: AudioOut): (dt: number) => void {
  const STRIDE = 1.6;
  const last = new THREE.Vector3();
  let has = false;
  let travelled = 0;
  return (dt) => {
    const node = game.first("player");
    if (!node || dt <= 0) {
      has = false;
      return;
    }
    const p = node.object.position;
    if (!has) {
      last.copy(p);
      has = true;
      return;
    }
    const dx = p.x - last.x;
    const dz = p.z - last.z;
    const dy = Math.abs(p.y - last.y);
    last.copy(p);
    const step = Math.hypot(dx, dz);
    // airborne / teleported / dashing: no steps
    if (dy / dt > 1.5 || step / dt > 12 || step / dt < 1) {
      travelled = Math.min(travelled, STRIDE * 0.5);
      return;
    }
    travelled += step;
    if (travelled >= STRIDE) {
      travelled = 0;
      out.sfx("footstep", { position: p.clone() });
    }
  };
}

/**
 * UI sounds for every <button> and [data-sfx] element: hover → ui_hover, click → ui_click, or
 * the element's data-sfx name (e.g. data-sfx="ui_confirm"; data-sfx="none" for silence). The UI
 * branch adds attributes instead of calling playSfx.
 */
export function uiSounds(out: AudioOut): () => void {
  const SEL = "button, [data-sfx]";
  let hovered: Element | null = null;
  const sfxOf = (el: Element, fallback: SfxName): SfxName | null => {
    const s = el.getAttribute("data-sfx");
    if (s === "none") return null;
    return (s as SfxName | null) || fallback;
  };
  const over = (e: PointerEvent) => {
    const el = (e.target as Element | null)?.closest?.(SEL) ?? null;
    if (el === hovered) return;
    hovered = el;
    if (el && !(el as HTMLButtonElement).disabled && sfxOf(el, "ui_hover")) out.sfx("ui_hover");
  };
  const click = (e: MouseEvent) => {
    const el = (e.target as Element | null)?.closest?.(SEL);
    if (!el || (el as HTMLButtonElement).disabled) return;
    const name = sfxOf(el, "ui_click");
    if (name) out.sfx(name);
  };
  document.addEventListener("pointerover", over);
  document.addEventListener("click", click, true);
  return () => {
    document.removeEventListener("pointerover", over);
    document.removeEventListener("click", click, true);
  };
}
