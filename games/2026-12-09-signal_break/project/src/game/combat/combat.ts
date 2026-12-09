import * as THREE from "three";
import type { Game, GameSystem } from "../game.ts";
import type { EnemyKind, Vec3Arr } from "./combat_events.ts";
import { Telegraphs } from "./telegraph.ts";

/**
 * Combat rules shared by every fighter: who can be hit, strike shapes, damage routing, enemy
 * strikes in flight (so dodges are judged when the blow lands), hit-stop, perfect-dodge slow
 * motion, combo and score. One instance per game (`Combat.of(game)`).
 *
 * Co-op authority (co-op design): damage to enemies is decided by the host — a client's
 * swing shows its feedback at once and sends the hit to the host; an enemy blow is broadcast by
 * the host and every client judges it against its *own* hero (dodges feel local).
 */

export type Team = "player" | "enemy";

export interface HitInfo {
  amount: number;
  crit: boolean;
  move: string;
  /** Where the blow came from (knock-back direction). */
  from: THREE.Vector3;
  knock: number;
  /** Boss stagger-bar damage. */
  stagger: number;
  peer: number;
}

export interface Damageable {
  readonly id: number;
  readonly kind: EnemyKind;
  alive: boolean;
  /** Feet position (xz is what strikes test). */
  readonly position: THREE.Vector3;
  readonly radius: number;
  /** Height of the hit point above the feet (sparks, numbers). */
  readonly height: number;
  receiveHit(hit: HitInfo): void;
}

export interface StrikeShape {
  shape: "arc" | "circle" | "line";
  origin: THREE.Vector3;
  yaw: number;
  /** arc / circle radius, line length (m). */
  range: number;
  /** arc: full angle (radians). */
  arc?: number;
  /** line: full width (m). */
  width?: number;
}

export interface EnemyStrike extends StrikeShape {
  enemyId: number;
  kind: EnemyKind;
  attack: string;
  damage: number;
  /** Combat clock time the blow lands. */
  impactAt: number;
}

/** A local hero that judges incoming enemy blows itself. */
export interface StrikeReceiver {
  readonly position: THREE.Vector3;
  readonly radius: number;
  receiveStrike(strike: EnemyStrike, combat: Combat): void;
}

const SLOWMO_SCALE = 0.25;
const COMBO_TIMEOUT = 2.2;

let nextId = 1;
/** Ids for enemies; the host's ids are used by everyone (clients never create enemies). */
export function newEntityId(): number {
  return nextId++;
}

const _v = new THREE.Vector3();

export function toArr(v: THREE.Vector3, dy = 0): Vec3Arr {
  return [+v.x.toFixed(2), +(v.y + dy).toFixed(2), +v.z.toFixed(2)];
}

/** Is a circle (pos, radius) on the xz plane inside the shape? */
export function inShape(s: StrikeShape, pos: THREE.Vector3, radius: number): boolean {
  const dx = pos.x - s.origin.x;
  const dz = pos.z - s.origin.z;
  const dist = Math.hypot(dx, dz);
  if (s.shape === "circle") return dist <= s.range + radius;
  const fx = -Math.sin(s.yaw);
  const fz = -Math.cos(s.yaw);
  if (s.shape === "line") {
    const along = dx * fx + dz * fz;
    const side = Math.abs(dx * fz - dz * fx);
    return along >= -radius && along <= s.range + radius && side <= (s.width ?? 1) / 2 + radius;
  }
  if (dist > s.range + radius) return false;
  if (dist < radius + 0.4) return true; // overlapping: always hit
  const cos = (dx * fx + dz * fz) / dist;
  const half = (s.arc ?? Math.PI) / 2;
  // widen the cone by the target's angular size
  return Math.acos(THREE.MathUtils.clamp(cos, -1, 1)) <= half + Math.atan2(radius, dist);
}

export class Combat implements GameSystem {
  readonly id = "combat";
  /** Seconds of simulated (slow-mo scaled) time since the level loaded. */
  time = 0;
  readonly targets = new Map<number, Damageable>();
  readonly receivers = new Set<StrikeReceiver>();
  private pending: EnemyStrike[] = [];
  private timers: { at: number; fn: () => void }[] = [];
  private readonly telegraphs: Telegraphs;
  /** Local combo / run stats. */
  combo = 0;
  maxCombo = 0;
  damageDealt = 0;
  private comboT = 0;
  private slowmoLeft = 0;
  private lastReal = performance.now();
  /** Called when the host must hear about a hit (set by the co-op layer). */
  sendHit: ((id: number, hit: HitInfo) => void) | null = null;
  /** Called on the host to broadcast an enemy strike to clients (set by the co-op layer). */
  sendStrike: ((s: EnemyStrike) => void) | null = null;

  static of(game: Game): Combat {
    let c = game.getSystem<Combat>("combat");
    if (!c) {
      c = new Combat(game);
      game.addSystem(c);
    }
    return c;
  }

  private constructor(private game: Game) {
    this.telegraphs = new Telegraphs(game.scene);
    game.probes.set("combat", () => ({
      time: +this.time.toFixed(2),
      enemies: [...this.targets.values()].filter((t) => t.alive).length,
      combo: this.combo,
      maxCombo: this.maxCombo,
      damage: Math.round(this.damageDealt),
      slowmo: this.slowmoLeft > 0,
      list: [...this.targets.values()]
        .filter((t) => t.alive)
        .map((t) => ({ id: t.id, kind: t.kind, position: toArr(t.position) })),
      threat: (() => {
        const r = [...this.receivers][0];
        const s = r ? this.nextThreat(r.position, r.radius) : Number.POSITIVE_INFINITY;
        return Number.isFinite(s) ? +s.toFixed(3) : null;
      })(),
    }));
  }

  /** True when this game decides enemies and damage (solo or co-op host). */
  get authority(): boolean {
    const s = this.game.net?.session;
    return !s || s.role !== "client";
  }

  teardownLevel(): void {
    this.targets.clear();
    this.receivers.clear();
    this.pending = [];
    this.telegraphs.clear();
    this.timers = [];
    this.time = 0;
    this.combo = 0;
    this.endSlowmo();
  }

  resetStats(): void {
    this.combo = 0;
    this.maxCombo = 0;
    this.damageDealt = 0;
  }

  register(t: Damageable): void {
    this.targets.set(t.id, t);
  }

  unregister(t: Damageable): void {
    this.targets.delete(t.id);
  }

  /** Nearest living enemy to `pos` within `range`, preferring ones in front of `yaw`. */
  nearestEnemy(pos: THREE.Vector3, range: number, yaw?: number): Damageable | null {
    let best: Damageable | null = null;
    let bestScore = Infinity;
    for (const t of this.targets.values()) {
      if (!t.alive) continue;
      const d = Math.hypot(t.position.x - pos.x, t.position.z - pos.z);
      if (d > range) continue;
      let score = d;
      if (yaw !== undefined) {
        const a = Math.atan2(-(t.position.x - pos.x), -(t.position.z - pos.z));
        const diff = Math.abs(THREE.MathUtils.euclideanModulo(a - yaw + Math.PI, Math.PI * 2) - Math.PI);
        score += diff * 2.5;
      }
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
    return best;
  }

  /** A player's swing: every enemy in the shape takes the hit. Returns how many were hit. */
  playerStrike(shape: StrikeShape, hit: Omit<HitInfo, "from">): number {
    let n = 0;
    for (const t of this.targets.values()) {
      if (!t.alive || !inShape(shape, t.position, t.radius)) continue;
      const crit = hit.crit || Math.random() < 0.12;
      const full: HitInfo = {
        ...hit,
        crit,
        amount: Math.round(hit.amount * (crit ? 1.5 : 1)),
        from: shape.origin.clone(),
      };
      this.damageEnemy(t, full);
      n++;
    }
    return n;
  }

  /** Apply (host) or forward (client) damage; feedback events fire locally either way. */
  damageEnemy(t: Damageable, hit: HitInfo): void {
    this.damageDealt += hit.amount;
    this.bumpCombo();
    this.game.events.emit("combat:hit", {
      target: "enemy",
      targetId: t.id,
      kind: t.kind,
      amount: hit.amount,
      crit: hit.crit,
      move: hit.move,
      position: toArr(t.position, t.height),
    });
    if (this.authority) t.receiveHit(hit);
    else this.sendHit?.(t.id, hit);
  }

  /** Host side of a client's hit. */
  applyRemoteHit(id: number, hit: HitInfo): void {
    const t = this.targets.get(id);
    if (t?.alive) t.receiveHit(hit);
  }

  /** An enemy's blow, judged when it lands. The host also broadcasts it. */
  scheduleEnemyStrike(s: EnemyStrike, fromNet = false): void {
    this.pending.push(s);
    this.telegraphs.add(s, this.time);
    if (!fromNet && this.authority) this.sendStrike?.(s);
    this.game.events.emit("enemy:attack", {
      id: s.enemyId,
      kind: s.kind,
      attack: s.attack,
      position: toArr(s.origin),
      yaw: s.yaw,
    });
  }

  /** Seconds until the next enemy blow that would hit `pos` (Infinity if none). */
  nextThreat(pos: THREE.Vector3, radius: number): number {
    let best = Infinity;
    for (const s of this.pending) if (inShape(s, pos, radius)) best = Math.min(best, s.impactAt - this.time);
    return best;
  }

  private bumpCombo(): void {
    this.combo++;
    this.comboT = COMBO_TIMEOUT;
    this.maxCombo = Math.max(this.maxCombo, this.combo);
    this.game.events.emit("combo", { count: this.combo });
  }

  dropCombo(): void {
    if (!this.combo) return;
    this.combo = 0;
    this.game.events.emit("combo", { count: 0 });
  }

  hitstop(seconds: number): void {
    this.game.loop.hitstop = Math.max(this.game.loop.hitstop, seconds);
  }

  shake(strength: number, duration: number): void {
    this.game.events.emit("fx:shake", { strength, duration });
  }

  get slowmo(): boolean {
    return this.slowmoLeft > 0;
  }

  /** World slow motion (perfect dodge); the local hero compensates and keeps full speed. */
  startSlowmo(seconds: number): void {
    if (this.slowmoLeft <= 0) this.game.events.emit("fx:slowmo", { on: true, scale: SLOWMO_SCALE });
    this.slowmoLeft = Math.max(this.slowmoLeft, seconds);
    this.game.loop.timeScale = SLOWMO_SCALE;
  }

  private endSlowmo(): void {
    if (this.slowmoLeft <= 0 && this.game.loop.timeScale === 1) return;
    this.slowmoLeft = 0;
    this.game.loop.timeScale = 1;
    this.game.events.emit("fx:slowmo", { on: false, scale: 1 });
  }

  /** Run fn after `seconds` of world time (stretches with slow motion, freezes in hit-stop). */
  later(seconds: number, fn: () => void): void {
    this.timers.push({ at: this.time + seconds, fn });
  }

  physicsUpdate(dt: number): void {
    this.time += dt;
    if (this.timers.length) {
      const due = this.timers.filter((t) => t.at <= this.time);
      if (due.length) {
        this.timers = this.timers.filter((t) => t.at > this.time);
        for (const t of due) t.fn();
      }
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const s = this.pending[i];
      if (s.impactAt > this.time) continue;
      this.pending.splice(i, 1);
      for (const r of this.receivers) if (inShape(s, r.position, r.radius)) r.receiveStrike(s, this);
    }
  }

  update(): void {
    this.telegraphs.update(this.time);
    // real time: slow motion and combo timers must not slow themselves down
    const now = performance.now();
    const real = Math.min(0.1, (now - this.lastReal) / 1000);
    this.lastReal = now;
    if (this.slowmoLeft > 0) {
      this.slowmoLeft -= real;
      // ramp back to full speed over the last 0.15 s
      this.game.loop.timeScale =
        this.slowmoLeft < 0.15
          ? THREE.MathUtils.lerp(1, SLOWMO_SCALE, Math.max(0, this.slowmoLeft) / 0.15)
          : SLOWMO_SCALE;
      if (this.slowmoLeft <= 0) this.endSlowmo();
    }
    if (this.combo > 0 && this.game.loop.hitstop <= 0) {
      this.comboT -= real;
      if (this.comboT <= 0) this.dropCombo();
    }
  }

  /** Position helper for payloads. */
  static arr(v: THREE.Vector3, dy = 0): Vec3Arr {
    return toArr(_v.copy(v), dy);
  }
}
