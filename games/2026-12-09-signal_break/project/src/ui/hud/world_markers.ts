import * as THREE from "three";
import { Combat } from "../../game/combat/combat.ts";
import type { Game } from "../../game/game.ts";
import { h } from "../screens.ts";

/** Seconds an enemy's overhead bar stays after its last hit. */
const BAR_HOLD = 3;
/** Soft-lock range, as the hero's (src/data/combat.json lockRange). */
const LOCK_RANGE = 7;

/** What the markers read from an enemy node (src/enemies/enemy.ts; read-only). */
interface EnemyView {
  id: number;
  kind: string;
  alive: boolean;
  position: THREE.Vector3;
  height: number;
  hp: number;
  maxHp: number;
}

/**
 * World-anchored HUD markers, projected every rendered frame: a small slanted hp bar over each
 * enemy hit in the last BAR_HOLD s (the boss has its own top bar), and a lock-on chevron over the
 * enemy JUNO would turn to (Combat.nearestEnemy, the same soft lock the hero uses).
 */
export class WorldMarkers {
  readonly el = h("div", { className: "hud-world" });
  private readonly chevron = h("div", { className: "hud-lock" }, h("i"), h("i"));
  private readonly bars = new Map<number, { el: HTMLElement; fill: HTMLElement }>();
  private readonly lastHit = new Map<number, number>();
  private readonly v = new THREE.Vector3();
  private raf = 0;
  lockedId: number | null = null;

  constructor(private game: Game) {
    this.el.append(this.chevron);
    game.events.on("combat:hit", (hit) => {
      if (hit.target === "enemy" && hit.kind !== "anchorman") this.lastHit.set(hit.targetId, performance.now());
    });
    game.events.on("enemy:died", ({ id }) => this.drop(id));
    game.events.on("level:unloaded", () => {
      for (const id of [...this.bars.keys()]) this.drop(id);
      this.lastHit.clear();
    });
  }

  get barCount(): number {
    return this.bars.size;
  }

  /** Run the per-frame projection while the HUD is shown. */
  setRunning(on: boolean): void {
    cancelAnimationFrame(this.raf);
    if (!on) {
      for (const id of [...this.bars.keys()]) this.drop(id);
      this.chevron.classList.remove("on");
      this.lockedId = null;
      return;
    }
    const tick = () => {
      this.update();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private drop(id: number): void {
    this.bars.get(id)?.el.remove();
    this.bars.delete(id);
    this.lastHit.delete(id);
  }

  /** Screen position in % of the view, or null when behind the camera. */
  private project(p: THREE.Vector3, dy: number): [number, number] | null {
    this.v.set(p.x, p.y + dy, p.z).project(this.game.camera);
    if (this.v.z > 1 || this.v.z < -1) return null;
    return [((this.v.x + 1) / 2) * 100, ((1 - this.v.y) / 2) * 100];
  }

  update(): void {
    const now = performance.now();
    const enemies = this.game.group("enemy") as unknown as EnemyView[];
    const seen = new Set<number>();
    for (const e of enemies) {
      const t = this.lastHit.get(e.id);
      if (!e.alive || e.kind === "anchorman" || t === undefined || now - t > BAR_HOLD * 1000) continue;
      const at = this.project(e.position, e.height + 0.45);
      if (!at) continue;
      seen.add(e.id);
      let bar = this.bars.get(e.id);
      if (!bar) {
        const fill = h("b");
        bar = { el: h("div", { className: "enemy-bar" }, fill), fill };
        this.el.append(bar.el);
        this.bars.set(e.id, bar);
      }
      bar.el.style.left = `${at[0]}%`;
      bar.el.style.top = `${at[1]}%`;
      bar.fill.style.width = `${Math.max(0, Math.min(1, e.hp / e.maxHp)) * 100}%`;
      bar.el.classList.toggle("fading", now - (t ?? 0) > (BAR_HOLD - 0.5) * 1000);
    }
    for (const id of [...this.bars.keys()]) if (!seen.has(id)) this.drop(id);

    const hero = this.game.first("player") as unknown as { position?: THREE.Vector3; yaw?: number } | undefined;
    const target =
      hero?.position && this.game.getSystem("combat")
        ? Combat.of(this.game).nearestEnemy(hero.position, LOCK_RANGE, hero.yaw)
        : null;
    const at = target ? this.project(target.position, target.height + (target.kind === "anchorman" ? 0.6 : 1)) : null;
    this.lockedId = at && target ? target.id : null;
    this.chevron.classList.toggle("on", !!at);
    this.chevron.classList.toggle("boss", target?.kind === "anchorman");
    if (at) {
      this.chevron.style.left = `${at[0]}%`;
      this.chevron.style.top = `${at[1]}%`;
    }
  }
}
