import * as THREE from "three";
import type { EventMap } from "../../game/events.ts";
import type { Game } from "../../game/game.ts";
import { h } from "../screens.ts";

/** How long a number floats (s) and how many may be on screen at once. */
const LIFE = 0.8;
const MAX = 24;
/** Moves whose hits always show a number (game_design: crits and heavy hits only). */
const BIG_MOVES = new Set(["heavy", "light4", "skill", "ult"]);

/**
 * Damage numbers as DOM: skewed condensed digits at the hit's screen position, only for crits and
 * heavy hits on enemies (game_design.md). Projected once at spawn; CSS floats and fades them.
 */
export class DamageNumbers {
  readonly el = h("div", { className: "hud-dmg" });
  private readonly v = new THREE.Vector3();
  private live: HTMLElement[] = [];

  constructor(private game: Game) {}

  get count(): number {
    return this.live.length;
  }

  onHit(hit: EventMap["combat:hit"]): void {
    if (hit.target !== "enemy" || !(hit.crit || BIG_MOVES.has(hit.move))) return;
    this.v.set(hit.position[0], hit.position[1] + 1.2, hit.position[2]).project(this.game.camera);
    if (this.v.z > 1) return; // behind the camera
    const x = ((this.v.x + 1) / 2) * 100;
    const y = ((1 - this.v.y) / 2) * 100;
    const n = h(
      "span",
      { className: `dmg${hit.crit ? " crit" : ""}${hit.move === "ult" ? " ult" : ""}` },
      String(Math.round(hit.amount)),
    );
    n.style.left = `${x + (Math.random() - 0.5) * 3}%`;
    n.style.top = `${y}%`;
    n.style.animationDuration = `${LIFE}s`;
    this.el.append(n);
    this.live.push(n);
    while (this.live.length > MAX) this.live.shift()?.remove();
    n.addEventListener("animationend", () => {
      n.remove();
      this.live = this.live.filter((e) => e !== n);
    });
  }

  clear(): void {
    for (const n of this.live) n.remove();
    this.live = [];
  }
}
