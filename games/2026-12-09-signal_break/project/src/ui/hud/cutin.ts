import { ROSTER } from "../../characters/roster.ts";
import { assetUrl } from "../../game/assets.ts";
import { h } from "../screens.ts";

/** Seconds the ultimate cut-in strip stays on screen (contract: 0.9 s). */
export const CUTIN_SECONDS = 0.9;

/**
 * Ultimate cut-in: a full-width slanted strip (yellow over magenta, halftone, test-card bars)
 * with the character's action portrait sliding in, for CUTIN_SECONDS. Art per character at
 * public/assets/ui/cutin/<character>_cutin.webp (transparent); a missing file (RIFF until the riff work
 * delivers it) just shows the text strip.
 */
export class CutIn {
  readonly el: HTMLElement;
  private readonly art = h("img", { className: "cutin-art", alt: "", decoding: "async" });
  private readonly name = h("span", { className: "cutin-name" });
  private timer = 0;
  active = false;

  constructor() {
    this.art.onerror = () => (this.art.style.visibility = "hidden");
    this.el = h(
      "div",
      { className: "hud-cutin" },
      h("div", { className: "cutin-strip back" }),
      h(
        "div",
        { className: "cutin-strip front" },
        h("div", { className: "cutin-halftone" }),
        h("span", { className: "cutin-move" }, "DROP THE BEAT"),
        this.name,
        h("div", { className: "sb-testbars" }, ...Array.from({ length: 7 }, () => h("i"))),
      ),
      this.art,
    );
    this.el.style.setProperty("--cutin-time", `${CUTIN_SECONDS}s`);
  }

  play(character: string): void {
    const id = character.toLowerCase();
    const src = assetUrl(`ui/cutin/${id}_cutin.webp`);
    if (this.art.dataset.src !== src) {
      this.art.dataset.src = src;
      this.art.style.visibility = "";
      this.art.src = src;
    }
    this.name.textContent = ROSTER.find((c) => c.id === id)?.name ?? character.toUpperCase();
    this.el.classList.remove("play");
    void this.el.offsetWidth;
    this.el.classList.add("play");
    this.active = true;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      this.el.classList.remove("play");
      this.active = false;
    }, CUTIN_SECONDS * 1000);
  }
}
