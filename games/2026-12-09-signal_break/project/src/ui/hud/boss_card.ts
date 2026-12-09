import { h } from "../screens.ts";

/** Seconds the boss title card holds the screen, and the WAVE CLEAR stamp. */
export const BOSS_CARD_SECONDS = 2.2;
export const STAMP_SECONDS = 1.3;

const testBars = () => h("div", { className: "sb-testbars" }, ...Array.from({ length: 7 }, () => h("i")));

/**
 * The two trailer beats between fights: a full-screen ZZZ-style title card for the boss
 * ("THE ANCHORMAN — HOST OF DEAD CHANNEL": slanted strips, test-card bars) and a rubber-stamp
 * "WAVE CLEAR" when a wave ends. Pure DOM + CSS animations; never takes the mouse.
 */
export class BossCard {
  readonly el: HTMLElement;
  private readonly name = h("span", { className: "bc-name" });
  private readonly title = h("span", { className: "bc-title" });
  private timer = 0;
  active = false;

  constructor() {
    this.el = h(
      "div",
      { className: "hud-bosscard" },
      h("div", { className: "bc-strip a" }),
      h("div", { className: "bc-strip b" }, testBars()),
      h(
        "div",
        { className: "bc-strip c" },
        h("span", { className: "sb-tag on-air" }, "LIVE · CH 03"),
        this.name,
        this.title,
      ),
      h("div", { className: "bc-flash" }),
    );
    this.el.style.setProperty("--bc-time", `${BOSS_CARD_SECONDS}s`);
  }

  play(name: string, title: string): void {
    this.name.textContent = name;
    this.title.textContent = title;
    this.el.classList.remove("play");
    void this.el.offsetWidth;
    this.el.classList.add("play");
    this.active = true;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.el.classList.remove("play");
      this.active = false;
    }, BOSS_CARD_SECONDS * 1000);
  }
}

export class ClearStamp {
  readonly el = h(
    "div",
    { className: "hud-stamp" },
    h("div", { className: "st-box" }, h("span", { className: "st-word" }), h("small", { className: "st-sub" })),
  );
  private timer = 0;
  active = false;

  play(word: string, sub: string): void {
    this.el.querySelector(".st-word")!.textContent = word;
    this.el.querySelector(".st-sub")!.textContent = sub;
    this.el.classList.remove("play");
    void this.el.offsetWidth;
    this.el.classList.add("play");
    this.active = true;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.el.classList.remove("play");
      this.active = false;
    }, STAMP_SECONDS * 1000);
  }
}
