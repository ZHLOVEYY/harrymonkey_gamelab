import { spawnVfx } from "../../common/vfx/vfx.ts";
import { applyTransform, registerKind } from "../../game/level/kinds.ts";
import { Enemy } from "../enemy.ts";
import { createHuskSkin } from "./husk_skin.ts";

/**
 * Static Husk — the grunt. Walks in, winds up a 0.6 s swipe. The dasher variant keeps its
 * distance, glows for 0.5 s, then lunges in a straight line. At most `MAX_ATTACKERS` husks
 * attack at once (attack tokens), so a crowd stays fair and readable.
 */

const MAX_ATTACKERS = 3;
let attackers = 0;

export class Husk extends Enemy {
  readonly radius: number;
  readonly height: number;
  maxHp: number;
  private token = false;
  private lungeYaw = 0;

  constructor(
    readonly variant: "husk" | "husk_dasher" = "husk",
    id?: number,
  ) {
    super(variant, createHuskSkin(variant), id);
    this.radius = variant === "husk" ? 0.5 : 0.45;
    this.height = 1.8;
    this.maxHp = variant === "husk" ? 60 : 45;
  }

  private takeToken(): boolean {
    if (this.token) return true;
    if (attackers >= MAX_ATTACKERS) return false;
    attackers++;
    this.token = true;
    return true;
  }

  private dropToken(): void {
    if (!this.token) return;
    this.token = false;
    attackers = Math.max(0, attackers - 1);
  }

  protected think(dt: number): void {
    const target = this.nearestPlayer();
    switch (this.state) {
      case "spawn":
        if (this.stateT > 1) this.enter("chase");
        break;
      case "hurt":
        if (this.stateT > 0.35) this.enter("chase");
        break;
      case "chase": {
        if (!target) {
          this.skin.setState("idle");
          break;
        }
        this.turnTo(this.yawTo(target.pos), 6, dt);
        if (this.variant === "husk") {
          const fast = target.dist > 6;
          if (target.dist > 1.6) {
            this.walk(fast ? 3.6 : 2.4);
            this.skin.setState(fast ? "run" : "walk");
          } else this.skin.setState("idle");
          if (target.dist < 2.0 && this.cooldown <= 0 && this.takeToken()) this.windup();
        } else {
          // keep 5–8 m away, circle a little, then lunge
          const want = target.dist > 8 ? 1 : target.dist < 5 ? -1 : 0;
          if (want) this.walk(3.2 * want);
          else this.vel.set(Math.cos(this.yaw) * 1.5, 0, -Math.sin(this.yaw) * 1.5);
          this.skin.setState(want === 0 ? "walk" : "run");
          if (target.dist < 9 && this.cooldown <= 0 && this.takeToken()) this.windup();
        }
        break;
      }
      case "windup":
        if (this.variant === "husk_dasher") {
          if (this.stateT >= 0.5) {
            this.enter("lunge");
            this.skin.play("lunge", 0.4);
          }
        } else if (this.stateT >= 0.6) this.enter("recover");
        break;
      case "lunge":
        this.yaw = this.lungeYaw;
        this.walk(13);
        if (this.stateT >= 0.35) this.enter("recover");
        break;
      case "recover":
        this.skin.setState("idle");
        if (this.stateT >= (this.variant === "husk" ? 0.7 : 1.0)) {
          this.dropToken();
          this.cooldown = 1.2 + Math.random() * 1.3;
          this.enter("chase");
        }
        break;
    }
  }

  private windup(): void {
    this.enter("windup");
    if (this.variant === "husk") {
      this.skin.play("attack", 0.95);
      this.strike("swipe", 0.6, { shape: "arc", range: 2.1, arc: (110 * Math.PI) / 180 }, 8);
    } else {
      this.lungeYaw = this.yaw;
      this.skin.play("attack", 0.5);
      // the blow lands mid-lunge: 0.5 s glow + 0.15 s travel, along the lunge line
      this.strike("lunge", 0.65, { shape: "line", range: 5, width: 1.3 }, 14);
      spawnVfx("dash_trail", { position: this.position.clone(), yaw: this.yaw, color: "#7a3cff" });
    }
  }

  protected onHit(hit: import("../../game/combat/combat.ts").HitInfo): void {
    // a hit cancels the wind-up but not a lunge already flying
    if (this.state === "lunge") return;
    this.dropToken();
    super.onHit(hit);
  }

  protected onRemoteState(state: string): void {
    super.onRemoteState(state);
    if (state === "lunge") this.skin.play("lunge", 0.4);
    if (state === "chase") this.skin.setState("walk");
  }

  die(): void {
    this.dropToken();
    super.die();
  }

  dispose(): void {
    this.dropToken();
    super.dispose();
  }
}

registerKind("husk", (o) => {
  const h = new Husk((o.props?.variant as "husk" | "husk_dasher") ?? "husk");
  applyTransform(h.object, o);
  return h;
});
