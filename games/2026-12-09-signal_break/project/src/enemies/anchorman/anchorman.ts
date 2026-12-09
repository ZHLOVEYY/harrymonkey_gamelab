import * as THREE from "three";
import { spawnVfx } from "../../common/vfx/vfx.ts";
import type { HitInfo } from "../../game/combat/combat.ts";
import { applyTransform, registerKind } from "../../game/level/kinds.ts";
import { Enemy } from "../enemy.ts";
import { createAnchormanSkin } from "./anchorman_skin.ts";

/**
 * THE ANCHORMAN — boss. Does not flinch; a stagger bar (heavy hits, skill, ult) breaks him for
 * 3 s (takes ×1.5). Attacks: slam (ring in front), sweep (wide arc), broadcast beam (line).
 * Phase 2 at 50 % hp: faster, beams fire in a fan of three. Summons husks at 66 % and 33 % hp
 * (the run director listens for `summon`).
 */

const STAGGER_MAX = 120;
type Attack = "slam" | "sweep" | "beam";

export class Anchorman extends Enemy {
  readonly radius = 1.4;
  readonly height = 4.5;
  maxHp = 2400;
  phase = 1;
  staggerBar = 0;
  /** Set by the run director: spawn adds at hp thresholds. */
  onSummon: (() => void) | null = null;
  private summoned = new Set<number>();
  private attack: Attack = "slam";
  private nextAttacks: Attack[] = [];

  constructor(id?: number, hpScale = 1) {
    super("anchorman", createAnchormanSkin(), id);
    this.maxHp = Math.round(2400 * hpScale);
  }

  protected onSpawn(): void {
    this.skin.play("roar", 2.2);
    this.enter("intro");
    this.emitHp();
  }

  private emitHp(): void {
    this.game.events.emit("boss:hp", { hp: this.hp, max: this.maxHp, name: "THE ANCHORMAN", phase: this.phase });
  }

  private pick(): Attack {
    if (!this.nextAttacks.length) {
      const pool: Attack[] = this.phase === 1 ? ["slam", "sweep", "beam", "sweep"] : ["beam", "slam", "sweep", "beam"];
      this.nextAttacks = pool.sort(() => Math.random() - 0.5);
    }
    return this.nextAttacks.pop() as Attack;
  }

  protected think(dt: number): void {
    const target = this.nearestPlayer();
    const fast = this.phase === 2 ? 1.35 : 1;
    switch (this.state) {
      case "intro":
        if (this.stateT > 2.4) this.enter("chase");
        break;
      case "stagger":
        this.skin.setState("idle");
        if (this.stateT > 3) {
          this.staggerBar = 0;
          this.enter("chase");
        }
        break;
      case "chase": {
        if (!target) break;
        this.turnTo(this.yawTo(target.pos), 2.2 * fast, dt);
        const want = this.cooldown <= 0 ? this.pick() : null;
        const reach = want === "beam" ? 13 : want === "sweep" ? 5.5 : 4.5;
        if (target.dist > reach - 0.5) {
          this.walk(1.9 * fast);
          this.skin.setState("walk");
        } else this.skin.setState("idle");
        if (want && target.dist <= reach) this.windup(want, target.pos);
        else if (want) this.nextAttacks.push(want);
        break;
      }
      case "windup": {
        const t = this.windupTime();
        if (this.stateT < t * 0.6 && target) this.turnTo(this.yawTo(target.pos), 1.5 * fast, dt);
        if (this.stateT >= t) this.enter("recover");
        break;
      }
      case "recover":
        this.skin.setState("idle");
        if (this.stateT >= (this.phase === 2 ? 0.8 : 1.2)) {
          this.cooldown = (this.phase === 2 ? 0.5 : 1.0) + Math.random() * 0.6;
          this.enter("chase");
        }
        break;
    }
  }

  // boss_beam is spawned at y 1.4: the effect adds 2.2 m, so it fires from his CRT head (~3.6 m)
  private windupTime(): number {
    const base = { slam: 1.0, sweep: 0.75, beam: 1.2 }[this.attack];
    return this.phase === 2 ? base * 0.8 : base;
  }

  private windup(attack: Attack, at: THREE.Vector3): void {
    this.attack = attack;
    this.yaw = this.yawTo(at);
    this.enter("windup");
    const t = this.windupTime();
    this.skin.play(attack, t + 0.4);
    const fwd = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    if (attack === "slam") {
      const centre = this.position.clone().addScaledVector(fwd, 2.5);
      this.strike("slam", t, { shape: "circle", range: 4.2 }, 25, centre);
      this.combat.later(t, () => {
        if (!this.alive) return;
        spawnVfx("boss_slam", { position: centre });
        this.combat.shake(0.6, 0.4);
      });
    } else if (attack === "sweep") {
      this.strike("sweep", t, { shape: "arc", range: 6, arc: (170 * Math.PI) / 180 }, 18);
      this.combat.later(t, () => {
        if (this.alive)
          spawnVfx("slash_heavy", {
            position: this.position.clone(),
            yaw: this.yaw,
            scale: 2,
            color: "#ff2e88",
          });
      });
    } else {
      const yaws = this.phase === 2 ? [this.yaw - 0.45, this.yaw, this.yaw + 0.45] : [this.yaw];
      for (const y of yaws) {
        this.strike("beam", t, { shape: "line", range: 15, width: 2 }, 30, this.position.clone(), y);
        this.combat.later(t, () => {
          if (this.alive) spawnVfx("boss_beam", { position: this.position.clone().setY(1.4), yaw: y, scale: 15 / 14 });
        });
      }
      if (this.phase === 2) this.combat.shake(0.25, t);
    }
  }

  protected onHit(hit: HitInfo): void {
    this.knock.set(0, 0, 0);
    const mult = this.state === "stagger" ? 1.5 : 1;
    if (mult > 1) this.hp = Math.max(0, this.hp - hit.amount * (mult - 1));
    if (this.state !== "stagger" && this.state !== "intro") {
      this.staggerBar += hit.stagger;
      if (this.staggerBar >= STAGGER_MAX) {
        this.enter("stagger");
        this.skin.play("stagger", 0.8);
        this.combat.hitstop(0.14);
        this.combat.shake(0.5, 0.3);
      }
    }
    const frac = this.hp / this.maxHp;
    if (this.phase === 1 && frac <= 0.5) {
      this.phase = 2;
      this.game.events.emit("voice", { cue: "boss_phase2" });
      this.skin.play("roar", 1.6);
    }
    for (const th of [0.66, 0.33])
      if (frac <= th && !this.summoned.has(th)) {
        this.summoned.add(th);
        this.onSummon?.();
      }
    this.emitHp();
  }

  remoteAttack(attack: string, delay: number, strike: import("../../game/combat/combat.ts").EnemyStrike): void {
    // one strike per beam: play the clip once, effects per strike
    if (this.state !== "windup" || this.stateT > 0.05) this.skin.play(attack, delay + 0.4);
    this.enter("windup");
    this.combat.later(delay, () => {
      if (!this.alive) return;
      if (attack === "slam") {
        spawnVfx("boss_slam", { position: strike.origin.clone() });
        this.combat.shake(0.6, 0.4);
      } else if (attack === "sweep")
        spawnVfx("slash_heavy", {
          position: this.position.clone(),
          yaw: strike.yaw,
          scale: 2,
          color: "#ff2e88",
        });
      else spawnVfx("boss_beam", { position: this.position.clone().setY(1.4), yaw: strike.yaw, scale: 15 / 14 });
    });
  }

  protected onRemoteState(state: string): void {
    if (state === "stagger") this.skin.play("stagger", 0.8);
    if (state === "chase") this.skin.setState("walk");
  }

  applySnapshot(s: import("../enemy.ts").EnemySnapshot): void {
    super.applySnapshot(s);
    this.emitHp();
  }

  die(): void {
    super.die();
    this.emitHp();
    this.combat.hitstop(0.2);
    this.combat.shake(0.8, 0.8);
    spawnVfx("ult_burst", { position: this.position.clone(), scale: 1.2, color: "#ff2e88" });
  }
}

registerKind("anchorman", (o) => {
  const a = new Anchorman();
  applyTransform(a.object, o);
  return a;
});
