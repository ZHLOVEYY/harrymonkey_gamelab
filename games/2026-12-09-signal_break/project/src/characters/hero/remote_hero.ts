import * as THREE from "three";
import { spawnVfx, type VfxName } from "../../common/vfx/vfx.ts";
import type { PlayerMove } from "../../game/combat/combat_events.ts";
import { GameNode } from "../../game/node.ts";
import { playerColor } from "../player/player.ts";
import { courier } from "../roster.ts";

/**
 * Another co-op player's JUNO, drawn from their pose stream (snapshot interpolation 100 ms
 * behind, as the template's RemotePlayer). Group "player_proxy": enemies target it, the run
 * counts it for "all players down". Its blows are judged by its own client, not here.
 */

const DELAY_MS = 100;
const SLASH: Partial<Record<PlayerMove, VfxName>> = {
  light1: "slash_light",
  light2: "slash_light",
  light3: "slash_light",
  light4: "slash_heavy",
  heavy: "slash_heavy",
  skill: "shockwave",
  ult: "ult_burst",
};

export class RemoteHero extends GameNode {
  readonly skin;
  readonly position = new THREE.Vector3();
  readonly radius = 0.4;
  state = "move";
  hp = 100;
  lastHeard = performance.now();
  private buf: { t: number; p: THREE.Vector3; yaw: number }[] = [];
  private yaw = 0;
  private lastSpeedPos = new THREE.Vector3();

  constructor(
    readonly peer: number,
    readonly courierId = "juno",
  ) {
    super(`remote_hero_${peer}`);
    this.skin = courier(courierId).createSkin();
    this.addToGroup("player_proxy");
    this.object.add(this.skin.object);
    this.skin.setTint(`#${playerColor(peer).getHexString(THREE.SRGBColorSpace)}`);
  }

  push(x: number, y: number, z: number, yaw: number, state: string, hp: number): void {
    this.lastHeard = performance.now();
    this.buf.push({ t: this.lastHeard, p: new THREE.Vector3(x, y, z), yaw });
    if (this.buf.length > 30) this.buf.shift();
    if (state !== this.state) {
      if (state === "down") {
        this.skin.setState("down");
        this.skin.play("down", 0.8);
      } else if (this.state === "down") this.skin.setState("idle");
    }
    if (hp < this.hp) this.skin.flash(1);
    this.state = state;
    this.hp = hp;
  }

  /** They started a move: play it and show its effect at once (cosmetic, local). */
  playMove(move: PlayerMove, yaw: number, dur: number, hitAt: number): void {
    this.yaw = yaw;
    this.skin.play(move, dur);
    const name = SLASH[move];
    if (name) {
      const c = `#${playerColor(this.peer).getHexString(THREE.SRGBColorSpace)}`;
      setTimeout(() => spawnVfx(name, { position: this.position.clone(), yaw, color: c }), hitAt * 1000);
    } else if (move === "dash")
      spawnVfx("dash_trail", { position: this.position.clone(), yaw, follow: this.skin.object });
  }

  update(dt: number): void {
    const t = performance.now() - DELAY_MS;
    let a = this.buf[0];
    let b = this.buf[0];
    for (let i = 0; i < this.buf.length - 1; i++) {
      if (this.buf[i].t <= t && this.buf[i + 1].t >= t) {
        a = this.buf[i];
        b = this.buf[i + 1];
        break;
      }
      if (this.buf[i + 1].t < t) a = b = this.buf[i + 1];
    }
    if (a && b) {
      const k = b.t > a.t ? THREE.MathUtils.clamp((t - a.t) / (b.t - a.t), 0, 1) : 1;
      this.position.lerpVectors(a.p, b.p, k);
      this.yaw = b.yaw;
    }
    this.object.position.copy(this.position);
    this.skin.object.rotation.y = this.yaw;
    const speed = dt > 0 ? this.lastSpeedPos.distanceTo(this.position) / dt : 0;
    this.lastSpeedPos.copy(this.position);
    if (this.state !== "down") this.skin.setState(speed > 0.5 ? "run" : "idle");
    this.skin.setSpeed(speed);
    this.skin.update(dt);
  }

  dispose(): void {
    this.skin.dispose();
  }
}
