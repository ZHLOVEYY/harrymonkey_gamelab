import type { Hero } from "../../characters/hero/hero.ts";
import { chooseCourier } from "../../characters/roster.ts";
import { showResult, showTitle } from "../../ui/hud/hud.ts";
import { openCoopMenu } from "../../ui/room/room_screen.ts";
import { playMusic } from "../audio/audio.ts";
import { GAME } from "../config.ts";
import type { Game } from "../game.ts";
import { Combat } from "./combat.ts";
import { RunDirector } from "./run.ts";

/**
 * The game's outer loop: title → (co-op room) → run → result → retry / title. Presets skip the
 * title and call startRun() themselves.
 */

export function localHero(game: Game): Hero | undefined {
  return game.first("player") as Hero | undefined;
}

/** Hooks the co-op layer sets: wait for the room before a co-op run starts. */
export const flowHooks: { openCoop: ((game: Game) => Promise<void>) | null } = {
  openCoop: (game) => new Promise((ok) => openCoopMenu(game, ok)),
};

/**
 * Commands, probes and camera beats every mode needs (title flow and presets alike); main.ts
 * calls it once at boot.
 */
export function installFlow(game: Game): void {
  Combat.of(game);
  RunDirector.of(game);
  // pick a courier (saved); the level reloads so the hero takes the new skin
  game.commands.set("pick_character", async (id) => {
    const wasControllable = localHero(game)?.controllable ?? false;
    const orbit = localHero(game)?.camera.idleOrbit ?? 0;
    chooseCourier(String(id));
    await game.levels.reload();
    const h = localHero(game);
    if (h) {
      h.controllable = wasControllable;
      h.camera.idleOrbit = orbit;
    }
  });
  // guarded: the template capsule (test_yard) is in group "player" but has no courier
  game.probes.set("courier", () => localHero(game)?.courier?.id ?? null);
  // camera beats of a run: intro sweep, wider arm while the boss is up
  game.events.on("run:phase", ({ phase }) => {
    const cam = localHero(game)?.camera;
    if (!cam) return;
    if (phase === "intro") cam.sweep(3.2, 2.6, 7);
    cam.extraTarget = phase === "boss" ? 3 : 0;
  });
}

export async function startRun(game: Game): Promise<"retry" | "title"> {
  const hero = localHero(game);
  if (hero) hero.controllable = true;
  playMusic("combat");
  const run = RunDirector.of(game);
  run.players = 1 + (game.net?.session.links.size ?? 0);
  const end = await run.start();
  if (hero) hero.controllable = false;
  if (end.aborted) return "title";
  playMusic("result");
  return showResult(game, end);
}

let directUsed = false;

export async function gameFlow(game: Game): Promise<void> {
  for (;;) {
    const hero = localHero(game);
    if (hero) hero.controllable = false;
    playMusic("title");
    game.events.emit("run:phase", { phase: "title" });
    // invite links / ?net skip the title once and go straight to the room menu
    const linkFlags = game.flags.net || game.flags.autojoin || game.flags.autohost;
    // invite links work only while co-op is on for players (GAME.coop) or in dev / test builds
    const direct = (GAME.net || (linkFlags && (GAME.coop || __DEBUG__))) && !directUsed;
    directUsed = true;
    if (hero) hero.camera.idleOrbit = 0.18;
    const { mode } = direct ? { mode: "coop" as const } : await showTitle(game);
    // the title may have swapped the hero (courier picker reloads the level): read it again
    const picked = localHero(game);
    if (picked) picked.camera.idleOrbit = 0;
    if (mode === "coop" && flowHooks.openCoop) await flowHooks.openCoop(game);
    for (;;) {
      const next = await startRun(game);
      await game.levels.reload();
      if (next === "title") break;
    }
  }
}
