import "./menus.css";
import * as audio from "../../game/audio/audio.ts";
import type { Game } from "../../game/game.ts";
import { h, Screens } from "../screens.ts";

export type VolumeChannel = "master" | "music" | "sfx" | "voice";
const CHANNELS: VolumeChannel[] = ["master", "music", "sfx", "voice"];
/** Where the sliders persist (also read by the audio branch once it exports setVolume). */
export const VOLUME_KEY = "signal_break_volume";

const CONTROLS: [string, string][] = [
  ["WASD", "Move (camera-relative)"],
  ["MOUSE", "Camera"],
  ["LMB", "Light combo — 4th hit launches"],
  ["RMB", "Heavy slash"],
  ["SHIFT / SPACE", "Dash — just before a hit = PERFECT"],
  ["Q", "Feedback shockwave (50 signal)"],
  ["E", "Drop the Beat — ultimate at full PRIME TIME"],
  ["ESC", "Pause"],
];

export function loadVolumes(): Record<VolumeChannel, number> {
  // the audio mixer owns the real levels; it reports zeros + muted before it exists
  const live = audio.getVolumes();
  if (!live.muted || live.master > 0)
    return { master: live.master, music: live.music, sfx: live.sfx, voice: live.voice };
  const out = { master: 1, music: 0.8, sfx: 1, voice: 1 };
  try {
    Object.assign(out, JSON.parse(localStorage.getItem(VOLUME_KEY) ?? "{}"));
  } catch {
    // corrupt value: defaults
  }
  return out;
}

/** Apply one channel: the audio module's setVolume when it has one, always localStorage. */
function applyVolume(channel: VolumeChannel, value: number, all: Record<VolumeChannel, number>): void {
  all[channel] = value;
  localStorage.setItem(VOLUME_KEY, JSON.stringify(all));
  audio.setVolume(channel, value);
}

let open = false;

export function isPaused(): boolean {
  return open;
}

/**
 * Pause menu (#pause-screen): RESUME / CONTROLS / VOLUME / QUIT TO TITLE. Freezes the simulation
 * (`game.loop.simulate = false`) and frees the pointer while open. Quit calls main's `quit_run`
 * command (no result screen). Resolves with how it was left.
 */
export function showPause(game: Game): Promise<"resume" | "quit"> {
  if (open) return Promise.resolve("resume");
  open = true;
  const screens = new Screens(game);
  const wasSimulating = game.loop.simulate;
  game.loop.simulate = false;
  game.events.emit("game:paused", { paused: true });
  const volumes = loadVolumes();

  return new Promise((resolve) => {
    const close = (how: "resume" | "quit") => {
      removeEventListener("keydown", onKey, true);
      screens.pop();
      open = false;
      game.loop.simulate = how === "quit" ? true : wasSimulating;
      game.events.emit("game:paused", { paused: false });
      if (how === "resume") Promise.resolve(game.renderer.domElement.requestPointerLock?.()).catch(() => {});
      else game.commands.get("quit_run")?.();
      resolve(how);
    };
    const openedAt = performance.now();
    const onKey = (e: KeyboardEvent) => {
      // the Esc that released the pointer lock (and opened this menu) must not close it again
      if (e.code !== "Escape" || performance.now() - openedAt < 300) return;
      e.preventDefault();
      e.stopPropagation();
      if (onMain) close("resume");
      else show(main);
    };

    const btn = (id: string, label: string, sub: string, fn: () => void) => {
      const b = h("button", { className: "sb-btn", id }, label, h("small", {}, sub));
      b.onclick = fn;
      return b;
    };
    const main = h(
      "div",
      { className: "pause-buttons" },
      btn("pause-resume", "RESUME", "ESC", () => close("resume")),
      btn("pause-controls", "CONTROLS", "KEYS", () => show(controls)),
      btn("pause-volume", "VOLUME", "MASTER · MUSIC · SFX · VOICE", () => show(volume)),
      btn("pause-quit", "QUIT TO TITLE", "ENDS THE RUN", () => close("quit")),
    );
    const back = () => {
      const b = h("button", { className: "sb-btn sb-btn-small pause-back" }, "BACK", h("small", {}, "ESC"));
      b.onclick = () => show(main);
      return b;
    };
    const controls = h(
      "div",
      { className: "pause-page", hidden: true },
      h("h3", {}, "CONTROLS"),
      h(
        "div",
        { className: "pause-keys" },
        ...CONTROLS.flatMap(([k, what]) => [h("span", { className: "chip" }, k), h("span", {}, what)]),
      ),
      back(),
    );
    const volume = h("div", { className: "pause-page", hidden: true }, h("h3", {}, "VOLUME"));
    for (const ch of CHANNELS) {
      const value = h("span", { className: "vol-value" }, `${Math.round(volumes[ch] * 100)}`);
      const slider = h("input", {
        type: "range",
        min: "0",
        max: "100",
        step: "5",
        value: String(Math.round(volumes[ch] * 100)),
        id: `vol-${ch}`,
      });
      slider.oninput = () => {
        value.textContent = slider.value;
        applyVolume(ch, Number(slider.value) / 100, volumes);
      };
      volume.append(h("label", { className: "vol-row" }, h("span", { className: "sb-label" }, ch), slider, value));
    }
    volume.append(back());
    // Esc on a sub-page goes back to the buttons; on the buttons it resumes
    let onMain = true;
    const show = (el: HTMLElement) => {
      for (const p of [main, controls, volume]) p.hidden = p !== el;
      onMain = el === main;
      (el.querySelector("button, input") as HTMLElement | null)?.focus({ preventScroll: true });
    };

    screens.push(
      h(
        "div",
        { id: "pause-screen", className: "menu-pause" },
        h(
          "div",
          { className: "pause-panel sb-panel" },
          h(
            "div",
            { className: "pause-head" },
            h("span", { className: "sb-tag lost" }, "PLEASE STAND BY"),
            h("span", { className: "sb-label" }, "CH 03 · PAUSED"),
          ),
          h("div", { className: "pause-title" }, "PAUSED"),
          h("div", { className: "sb-testbars" }, ...Array.from({ length: 7 }, () => h("i"))),
          main,
          controls,
          volume,
        ),
      ),
    );
    addEventListener("keydown", onKey, true);
    show(main);
  });
}
