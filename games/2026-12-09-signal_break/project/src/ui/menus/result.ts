import "./menus.css";
import type { Game } from "../../game/game.ts";
import type { RunResult } from "../hud/hud.ts";
import { h, Screens } from "../screens.ts";

/** m:ss of a run time in seconds. */
export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The broadcast clock: the run starts at 03:00, so a 2:47 run ends at 03:02. */
function airTime(seconds: number): string {
  const m = Math.floor(Math.max(0, seconds) / 60);
  return `03:${String(m).padStart(2, "0")}`;
}

/**
 * The result screen (#result-screen), styled as a share card: a fake TV-guide listing of the run
 * with a rank stamp. R = retry, Esc / T = title.
 */
export function showResultScreen(game: Game, r: RunResult): Promise<"retry" | "title"> {
  const screens = new Screens(game);
  const clear = r.result === "clear";
  return new Promise((resolve) => {
    const done = (choice: "retry" | "title") => {
      removeEventListener("keydown", onKey, true);
      screens.pop();
      resolve(choice);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyR" || e.code === "Enter") done("retry");
      else if (e.code === "Escape" || e.code === "KeyT") done("title");
      else return;
      // consumed here: the HUD's Esc-to-pause must not see it (it runs after this closes)
      e.preventDefault();
      e.stopPropagation();
    };
    const retry = h("button", { className: "sb-btn sb-btn-small", id: "result-retry" }, "RETRY", h("small", {}, "R"));
    retry.onclick = () => done("retry");
    const title = h("button", { className: "sb-btn sb-btn-small", id: "result-title" }, "TITLE", h("small", {}, "ESC"));
    title.onclick = () => done("title");

    const row = (time: string, show: string, note: string, hot = false) =>
      h(
        "div",
        { className: `guide-row${hot ? " hot" : ""}` },
        h("span", { className: "guide-time" }, time),
        h("span", { className: "guide-show" }, show),
        h("span", { className: "guide-note" }, note),
      );
    const listing = h(
      "div",
      { className: "guide" },
      h(
        "div",
        { className: "guide-head" },
        h("span", {}, "TONIGHT ON CH 03"),
        h("span", { className: "sb-label" }, "NEW EREBUS TV GUIDE"),
      ),
      row("03:00", "DEAD CHANNEL", clear ? "CANCELLED by JUNO" : "STILL ON AIR", true),
      row(airTime(r.time), "RUNTIME", formatTime(r.time)),
      row("03:--", "MAX COMBO", `${r.maxCombo} HITS`),
      row("03:--", "VIEWER SCORE", r.score.toLocaleString("en-US")),
      row("--:--", clear ? "THE ANCHORMAN SHOW" : "SIGNAL LOST", clear ? "FINAL EPISODE" : "PLEASE STAND BY"),
    );

    screens.push(
      h(
        "div",
        { id: "result-screen", className: `menu-result ${clear ? "clear" : "fail"}` },
        h(
          "div",
          { className: "result-card" },
          h("div", { className: "sb-scanlines" }),
          h(
            "div",
            { className: "result-left" },
            h("div", { className: "sb-label" }, "SIGNAL//BREAK · STATIC WARD"),
            h("span", { className: `sb-tag ${clear ? "on-air" : "lost"}` }, clear ? "BROADCAST ENDED" : "SIGNAL LOST"),
            h("div", { className: "result-word" }, clear ? "CLEAR" : "FAIL"),
            h(
              "div",
              { className: `result-rank rank-${r.rank.toLowerCase()}` },
              h("span", {}, r.rank),
              h("small", {}, "RANK"),
            ),
          ),
          listing,
          h("div", { className: "sb-testbars result-bars" }, ...Array.from({ length: 7 }, () => h("i"))),
        ),
        h("div", { className: "result-buttons" }, retry, title),
      ),
    );
    addEventListener("keydown", onKey, true);
    retry.focus({ preventScroll: true });
  });
}
