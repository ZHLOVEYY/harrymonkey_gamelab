import "./menus.css";
import { chooseCourier, chosenCourier, ROSTER } from "../../characters/roster.ts";
import { assetUrl } from "../../game/assets.ts";
import { GAME } from "../../game/config.ts";
import type { Game } from "../../game/game.ts";
import { wornCourier } from "../hud/courier_probe.ts";
import { h, Screens } from "../screens.ts";

const CONTROLS: [string, string][] = [
  ["WASD", "MOVE"],
  ["LMB", "COMBO"],
  ["RMB", "HEAVY"],
  ["SHIFT", "DASH"],
  ["Q", "FEEDBACK"],
  ["E", "DROP THE BEAT"],
];

/** The courier the hero wears now (main's `courier` probe), else the saved pick. */
function currentCourier(game: Game): string {
  return wornCourier(game) ?? chosenCourier().id;
}

/**
 * Courier picker strip: one slanted card per ROSTER entry (cut-in art as the portrait, text
 * only while a courier's art is missing), ←/→ or click. A pick goes through main's
 * `pick_character` command (saves + reloads the level so the hero re-skins; the title stays).
 */
function courierPicker(game: Game): { el: HTMLElement; step(dir: number): void } {
  const cards = new Map<string, HTMLElement>();
  let busy = false;
  const mark = (id: string) => {
    for (const [cid, card] of cards) card.classList.toggle("on", cid === id);
  };
  const pick = async (id: string) => {
    mark(id);
    if (busy || id === currentCourier(game)) return;
    busy = true;
    try {
      const cmd = game.commands.get("pick_character");
      if (cmd) await cmd(id);
      else chooseCourier(id); // no game flow (a preset): saved for the next load
    } finally {
      busy = false;
      // the probe (or the saved pick without a game flow) says what the hero wears now
      mark(currentCourier(game));
    }
  };
  const strip = h(
    "div",
    { className: "title-couriers", id: "title-couriers" },
    h("span", { className: "sb-label" }, "COURIER  ← →"),
  );
  for (const c of ROSTER) {
    const art = h("img", { className: "cc-art", alt: "", src: assetUrl(`ui/cutin/${c.id}_cutin.webp`) });
    art.onerror = () => art.remove();
    const card = h(
      "button",
      { className: "courier-card", id: `courier-${c.id}`, type: "button" },
      art,
      h("span", { className: "cc-name" }, c.name),
    );
    card.onclick = () => void pick(c.id);
    cards.set(c.id, card);
    strip.append(card);
  }
  mark(currentCourier(game));
  return {
    el: strip,
    step(dir: number) {
      const ids = ROSTER.map((c) => c.id);
      const at = [...cards].find(([, el]) => el.classList.contains("on"))?.[0] ?? ids[0];
      const next = ids[(ids.indexOf(at) + dir + ids.length) % ids.length];
      void pick(next);
    },
  };
}

/**
 * Filing footer for the mainland-China domain: every page served under harrymonkeyexe.cn must show
 * its ICP and public-security filing numbers (same links as the site's home page). Other domains
 * (the .com site, forks, localhost) show nothing.
 */
function icpFooter(): HTMLElement[] {
  if (!/(^|\.)harrymonkeyexe\.cn$/.test(location.hostname)) return [];
  const link = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noopener" }, text);
  return [
    h(
      "div",
      { className: "title-icp", id: "title-icp" },
      link("https://beian.miit.gov.cn", "粤ICP备2026121803号"),
      link("http://www.beian.mps.gov.cn/", "粤公网安备44030002016275号"),
    ),
  ];
}

/** The title screen (#title-screen): key art, logo, START / CO-OP, courier picker, controls. Enter = START. */
export function showTitleScreen(game: Game): Promise<{ mode: "solo" | "coop" }> {
  const screens = new Screens(game);
  return new Promise((resolve) => {
    const done = (mode: "solo" | "coop") => {
      removeEventListener("keydown", onKey, true);
      screens.pop();
      resolve({ mode });
    };
    const picker = courierPicker(game);
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "ArrowLeft" || e.code === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        picker.step(e.code === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (e.code === "Enter" || e.code === "NumpadEnter") {
        e.preventDefault();
        e.stopPropagation();
        done("solo");
      }
    };
    const start = h("button", { className: "sb-btn", id: "title-start" }, "START", h("small", {}, "SOLO · ENTER"));
    start.onclick = () => done("solo");
    const coop = h("button", { className: "sb-btn", id: "title-coop" }, "CO-OP", h("small", {}, "HOST OR JOIN · 1–4"));
    // co-op is off for players until GAME.coop (config.ts); dev / test builds show it with ?coop
    coop.hidden = !(GAME.coop || (__DEBUG__ && game.flags.coop));
    coop.onclick = () => done("coop");
    const controls = h("div", { className: "title-controls" });
    for (const [key, what] of CONTROLS)
      controls.append(h("div", {}, h("span", { className: "chip" }, key), h("span", { className: "sb-label" }, what)));

    screens.push(
      h(
        "div",
        { id: "title-screen", className: "menu-title" },
        h("div", { className: "title-art", style: `background-image:url("${assetUrl("ui/title/key_art.webp")}")` }),
        h("div", { className: "title-shade" }),
        h("div", { className: "sb-scanlines" }),
        h(
          "div",
          { className: "title-bug" },
          h("span", { className: "sb-tag on-air" }, "ON AIR"),
          h("span", { className: "sb-label" }, "CH 03 · NEW EREBUS · 03:00"),
        ),
        h(
          "div",
          { className: "title-main" },
          h(
            "h1",
            { className: "title-logo" },
            h("span", {}, "SIGNAL"),
            h("span", { className: "slash" }, "//"),
            h("span", {}, "BREAK"),
          ),
          h("div", { className: "sb-testbars" }, ...Array.from({ length: 7 }, () => h("i"))),
          h("p", { className: "title-tag" }, "DEAD CHANNEL IS LIVE. RIDE IN. BREAK THE SIGNAL."),
          h("div", { className: "title-buttons" }, start, coop),
          picker.el,
          controls,
        ),
        h("div", { className: "title-foot sb-label" }, "PRESS ENTER TO START · A HALFNOTE COURIERS BROADCAST"),
        ...icpFooter(),
      ),
    );
    addEventListener("keydown", onKey, true);
    start.focus({ preventScroll: true });
  });
}
