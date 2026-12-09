import "./kinds.ts";
import { installVfx } from "./common/vfx/vfx.ts";
import { installAudio } from "./game/audio/audio.ts";
import "./game/combat/combat_events.ts";
import { gameFlow, installFlow } from "./game/combat/flow.ts";
import { GAME } from "./game/config.ts";
import { Game } from "./game/game.ts";
import { installCoop } from "./game/net/coop_sync.ts";
import { installPost } from "./game/render/post.ts";
import { startStats } from "./game/stats/stats.ts";
import { blockTouchOnly } from "./ui/desktop_only.ts";
import { installUi } from "./ui/hud/hud.ts";

// Boot: one Game, load the level from ?level= (or the default), start the loop. Development
// tools, when present, load only in dev builds and may pick another level.

type DebugModule = {
  installDebug(game: Game): Promise<{ level?: string; afterLoad: () => Promise<void> }>;
};

async function boot(): Promise<void> {
  // counted as a visit, but no game starts on a phone (GAME.desktopOnly)
  if (GAME.desktopOnly && blockTouchOnly()) {
    if (GAME.stats && !__DEBUG__) startStats(GAME.slug);
    return;
  }
  const container = document.getElementById("app")!;
  const game = new Game(container);
  document.title = GAME.name;
  let level = typeof game.flags.level === "string" ? game.flags.level : GAME.defaultLevel;
  let afterLoad: (() => void | Promise<void>) | null = null;
  // glob, not import(): the open-source copy ships without src/debug/ and must still run in dev
  const debugModule = __DEBUG__ ? Object.values(import.meta.glob<DebugModule>("./debug/debug.ts"))[0] : undefined;
  if (debugModule) {
    const debug = await debugModule();
    const plan = await debug.installDebug(game);
    level = plan.level ?? level;
    afterLoad = plan.afterLoad;
  }
  await game.levels.load(level);
  installFlow(game);
  installCoop(game);
  installPost(game);
  installVfx(game);
  installAudio(game);
  installUi(game);
  await afterLoad?.();
  document.getElementById("loading")?.remove();
  game.loop.start();
  // presets drive the run themselves (skip the title)
  if (!game.flags.preset) void gameFlow(game);
  if (GAME.stats && !__DEBUG__) startStats(GAME.slug);
}

boot().catch((err) => {
  console.error(err);
  const el = document.getElementById("loading");
  if (el) el.textContent = `failed to start: ${err instanceof Error ? err.message : String(err)}`;
});
