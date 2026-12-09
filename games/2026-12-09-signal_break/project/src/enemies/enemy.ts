import * as THREE from "three";
import { REFLECT_LAYER } from "../environment/environment.ts";
import type { CharacterSkin } from "../game/animation/skin.ts";
import { Combat, type Damageable, type EnemyStrike, type HitInfo, newEntityId, toArr } from "../game/combat/combat.ts";
import type { EnemyKind } from "../game/combat/combat_events.ts";
import { GameNode } from "../game/node.ts";

/**
 * Shared enemy body: hp, hit reactions, knock-back, separation, arena bounds, targeting, and the
 * host / client split. On the host (or solo) `think()` runs the AI; on a co-op client the enemy
 * only follows the host's snapshots (`applySnapshot`). Enemies move on the ground plane without
 * Rapier (cheap crowds); the arena bounds come from the environment contract.
 */

export const ARENA = { minX: -16.5, maxX: 16.5, minZ: -18.5, maxZ: 16.5 };

export interface EnemySnapshot {
  id: number;
  kind: EnemyKind;
  x: number;
  z: number;
  yaw: number;
  hp: number;
  state: string;
}

export abstract class Enemy extends GameNode implements Damageable {
  readonly id: number;
  alive = true;
  readonly position: THREE.Vector3;
  abstract readonly radius: number;
  abstract readonly height: number;
  abstract maxHp: number;
  hp = 1;
  yaw = 0;
  state = "spawn";
  protected stateT = 0;
  protected combat!: Combat;
  protected readonly knock = new THREE.Vector3();
  protected readonly vel = new THREE.Vector3();
  /** Seconds before the next attack may start. */
  protected cooldown = 1;
  /** Target snapshot from the network (clients). */
  private netTarget: { x: number; z: number; yaw: number } | null = null;

  constructor(
    readonly kind: EnemyKind,
    readonly skin: CharacterSkin,
    id?: number,
  ) {
    super(kind);
    this.id = id ?? newEntityId();
    this.position = this.object.position;
    this.addToGroup("enemy");
    this.object.add(skin.object);
  }

  ready(): void {
    this.combat = Combat.of(this.game);
    this.hp = this.maxHp;
    this.combat.register(this);
    this.yaw = this.object.rotation.y;
    this.object.rotation.set(0, 0, 0);
    this.game.events.emit("enemy:spawn", { id: this.id, kind: this.kind, position: toArr(this.position) });
    void this.skin.loaded.then(() => this.skin.object.traverse((o) => o.layers.enable(REFLECT_LAYER)));
    this.onSpawn();
  }

  protected onSpawn(): void {
    this.skin.play("spawn", 1);
    this.enter("spawn");
  }

  protected enter(state: string): void {
    this.state = state;
    this.stateT = 0;
  }

  /** Living player positions (local hero + co-op proxies). */
  protected players(): THREE.Vector3[] {
    const out: THREE.Vector3[] = [];
    for (const n of [...this.game.group("player"), ...this.game.group("player_proxy")]) {
      const p = n as unknown as { position?: THREE.Vector3; state?: string };
      if (p.position && p.state !== "down") out.push(p.position);
    }
    return out;
  }

  protected nearestPlayer(): { pos: THREE.Vector3; dist: number } | null {
    let best: { pos: THREE.Vector3; dist: number } | null = null;
    for (const p of this.players()) {
      const d = Math.hypot(p.x - this.position.x, p.z - this.position.z);
      if (!best || d < best.dist) best = { pos: p, dist: d };
    }
    return best;
  }

  protected yawTo(p: THREE.Vector3): number {
    return Math.atan2(-(p.x - this.position.x), -(p.z - this.position.z));
  }

  protected turnTo(yaw: number, rate: number, dt: number): void {
    const d = THREE.MathUtils.euclideanModulo(yaw - this.yaw + Math.PI, Math.PI * 2) - Math.PI;
    this.yaw += THREE.MathUtils.clamp(d, -rate * dt, rate * dt);
  }

  /** Walk forward at `speed` m/s along the current yaw. */
  protected walk(speed: number): void {
    this.vel.set(-Math.sin(this.yaw) * speed, 0, -Math.cos(this.yaw) * speed);
  }

  /** Schedule a blow that lands in `delay` seconds (players dodge it then). */
  protected strike(
    attack: string,
    delay: number,
    shape: Pick<EnemyStrike, "shape" | "range" | "arc" | "width">,
    damage: number,
    origin = this.position.clone(),
    yaw = this.yaw,
  ): void {
    this.combat.scheduleEnemyStrike({
      ...shape,
      origin,
      yaw,
      damage,
      attack,
      enemyId: this.id,
      kind: this.kind,
      impactAt: this.combat.time + delay,
    });
  }

  receiveHit(hit: HitInfo): void {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - hit.amount);
    this.skin.flash(1);
    this.onHit(hit);
    if (this.hp <= 0) this.die();
  }

  /** Default reaction: flinch and get knocked back. */
  protected onHit(hit: HitInfo): void {
    this.knock.subVectors(this.position, hit.from).setY(0).normalize().multiplyScalar(hit.knock);
    if (this.state !== "spawn") {
      this.enter("hurt");
      this.skin.play("hurt", 0.35);
    }
  }

  die(): void {
    if (!this.alive) return;
    this.alive = false;
    this.hp = 0;
    this.enter("dead");
    this.skin.play("die", 0.9);
    this.combat.unregister(this);
    this.game.events.emit("enemy:died", { id: this.id, kind: this.kind, position: toArr(this.position) });
    // enemy_spawn / enemy_death effects are auto-fired by the VFX module from the events
    this.combat.later(1.1, () => this.queueFree());
  }

  /** AI, host / solo only. */
  protected abstract think(dt: number): void;

  physicsUpdate(dt: number): void {
    this.stateT += dt;
    this.cooldown -= dt;
    this.vel.set(0, 0, 0);
    if (!this.alive) return;
    if (this.combat.authority) {
      this.think(dt);
      this.position.addScaledVector(this.vel, dt).addScaledVector(this.knock, dt);
      this.knock.multiplyScalar(Math.exp(-8 * dt));
      this.separate();
    } else if (this.netTarget) {
      // co-op client: ease toward the host's position
      const k = 1 - Math.exp(-12 * dt);
      this.position.x += (this.netTarget.x - this.position.x) * k;
      this.position.z += (this.netTarget.z - this.position.z) * k;
      this.turnTo(this.netTarget.yaw, 10, dt);
    }
    this.position.x = THREE.MathUtils.clamp(this.position.x, ARENA.minX, ARENA.maxX);
    this.position.z = THREE.MathUtils.clamp(this.position.z, ARENA.minZ, ARENA.maxZ);
  }

  private separate(): void {
    for (const n of this.game.group("enemy")) {
      const o = n as Enemy;
      if (o === this || !o.alive) continue;
      const dx = this.position.x - o.position.x;
      const dz = this.position.z - o.position.z;
      const d = Math.hypot(dx, dz);
      const min = this.radius + o.radius;
      if (d > 0.001 && d < min) {
        const push = ((min - d) / d) * 0.5;
        this.position.x += dx * push;
        this.position.z += dz * push;
      }
    }
    for (const p of this.players()) {
      const dx = this.position.x - p.x;
      const dz = this.position.z - p.z;
      const d = Math.hypot(dx, dz);
      const min = this.radius + 0.4;
      if (d > 0.001 && d < min) {
        this.position.x += (dx / d) * (min - d);
        this.position.z += (dz / d) * (min - d);
      }
    }
  }

  update(dt: number): void {
    this.skin.object.rotation.y = this.yaw;
    this.skin.update(dt);
  }

  snapshot(): EnemySnapshot {
    return {
      id: this.id,
      kind: this.kind,
      x: +this.position.x.toFixed(2),
      z: +this.position.z.toFixed(2),
      yaw: +this.yaw.toFixed(2),
      hp: Math.round(this.hp),
      state: this.state,
    };
  }

  /** Co-op client: the host's view of this enemy. */
  applySnapshot(s: EnemySnapshot): void {
    this.netTarget = { x: s.x, z: s.z, yaw: s.yaw };
    if (s.hp < this.hp) this.skin.flash(0.6);
    this.hp = s.hp;
    if (s.state !== this.state) {
      this.enter(s.state);
      this.onRemoteState(s.state);
    }
  }

  /** Co-op client: the host started this attack; play it (the blow itself is judged by Combat). */
  remoteAttack(attack: string, delay: number, _strike: EnemyStrike): void {
    this.skin.play(attack === "swipe" ? "attack" : attack, delay + 0.35);
  }

  /** Co-op client: play the clip for a state the host entered. */
  protected onRemoteState(state: string): void {
    if (state === "hurt") this.skin.play("hurt", 0.35);
  }

  dispose(): void {
    this.combat?.unregister(this);
    this.skin.dispose();
  }
}
