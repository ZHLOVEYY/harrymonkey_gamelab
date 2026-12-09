import * as THREE from "three";
import { spawnVfx, type VfxName } from "../../common/vfx/vfx.ts";
import combatData from "../../data/combat.json";
import tuning from "../../data/tuning.json";
import { REFLECT_LAYER } from "../../environment/environment.ts";
import type { CharacterSkin } from "../../game/animation/skin.ts";
import { FollowCamera } from "../../game/camera/follow_camera.ts";
import { Combat, type EnemyStrike, type StrikeReceiver, toArr } from "../../game/combat/combat.ts";
import type { PlayerMove } from "../../game/combat/combat_events.ts";
import { applyTransform, registerKind } from "../../game/level/kinds.ts";
import { GameNode } from "../../game/node.ts";
import { CharacterBody } from "../../game/physics/physics.ts";
import { playerColor } from "../player/player.ts";
import { type Courier, chosenCourier } from "../roster.ts";

/**
 * JUNO, the playable courier — gameplay layer. Light combo (4), heavy, dash with perfect dodge,
 * skill "Feedback", ultimate "Drop the Beat". Move timings come from src/data/combat.json; the
 * skin stretches its clips to them. Placed with {"kind": "hero"}; joins group "player".
 *
 * During perfect-dodge slow motion the world runs at 0.25×; JUNO divides her dt by the loop's
 * timeScale so she keeps full speed (the "you are faster than the signal" moment).
 */

type MoveDef = (typeof combatData.moves)["light1"] & { cost?: number };
type State = "move" | "attack" | "dash" | "hurt" | "down";

const MOVES = combatData.moves as Record<string, MoveDef>;
const H = combatData.hero;
const LIGHTS: PlayerMove[] = ["light1", "light2", "light3", "light4"];
const FEET = 0.9; // capsule centre above the feet

export class Hero extends GameNode implements StrikeReceiver {
  body!: CharacterBody;
  camera!: FollowCamera;
  /** Which courier this player plays (roster.ts); all share this moveset. */
  readonly courier: Courier = chosenCourier();
  readonly skin: CharacterSkin = this.courier.createSkin();
  readonly radius = 0.4;
  /** Feet position, read by enemies and strikes. */
  readonly position = new THREE.Vector3();
  god = false;
  peer = 1;
  hp = H.hp;
  energy = 30;
  ult = 0;
  state: State = "move";
  /** Current move ("light2", "heavy" …) while attacking. */
  move: PlayerMove | null = null;
  /** False while a menu / cut-scene owns the controls. */
  controllable = true;
  /**
   * Autopilot (scripted play): returns a world-space move direction and an action
   * instead of reading the keyboard.
   */
  pilot: ((hero: Hero) => { move: THREE.Vector3 | null; act: PlayerMove | "light" | null }) | null = null;
  private pilotAct: PlayerMove | "light" | null = null;
  yaw = 0;

  private combat!: Combat;
  private stateT = 0;
  private struck = false;
  private queued: PlayerMove | null = null;
  private comboIndex = 0;
  private dashCd = 0;
  private dashDir = new THREE.Vector3();
  private dashStart = -10;
  private invuln = 0;
  private readonly prev = new THREE.Vector3();
  private readonly curr = new THREE.Vector3();
  private readonly wish = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();
  private readonly tmp = new THREE.Vector3();
  private onContext = (e: Event) => e.preventDefault();
  private unsubs: (() => void)[] = [];

  constructor() {
    super("hero");
    this.addToGroup("player");
    this.object.add(this.skin.object);
  }

  ready(): void {
    const physics = this.game.physics;
    if (!physics) throw new Error("hero needs a level with physics: true");
    this.combat = Combat.of(this.game);
    this.combat.receivers.add(this);
    this.object.updateWorldMatrix(true, false);
    const start = this.object.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, FEET, 0));
    this.yaw = this.object.rotation.y;
    this.body = new CharacterBody(physics, start);
    this.camera = new FollowCamera(this.game, this.body.body);
    this.camera.yaw = this.yaw;
    this.object.position.set(0, 0, 0);
    this.object.rotation.set(0, 0, 0);
    this.prev.copy(start);
    this.curr.copy(start);
    this.position.copy(start).y -= FEET;
    this.god = !!this.game.flags.god;
    this.skin.setState("idle");
    this.game.renderer.domElement.addEventListener("contextmenu", this.onContext);
    this.emitVitals();
    // the HUD mounts after the level loads: tell it again when a run starts
    this.unsubs.push(this.game.events.on("run:phase", () => this.emitVitals()));
    void this.skin.loaded.then(() => this.skin.object.traverse((o) => o.layers.enable(REFLECT_LAYER)));
    this.game.probes.set("player", () => ({
      position: toArr(this.position),
      state: this.state,
      move: this.move,
      hp: this.hp,
      energy: Math.round(this.energy),
      ult: Math.round(this.ult),
      peer: this.peer,
    }));
    this.game.commands.set("teleport", (x, y, z) => this.teleport(new THREE.Vector3(Number(x), Number(y), Number(z))));
    this.game.commands.set("heal", () => this.revive());
    this.game.commands.set("charge", () => {
      this.energy = H.energyMax;
      this.ult = H.ultMax;
      this.emitVitals();
    });
  }

  setPeer(peer: number): void {
    this.peer = peer;
    this.skin.setTint(`#${playerColor(peer).getHexString(THREE.SRGBColorSpace)}`);
    this.emitVitals();
  }

  facing(): number {
    return this.yaw;
  }

  teleport(feet: THREE.Vector3): void {
    const p = feet.clone();
    p.y += FEET;
    this.body.teleport(p);
    this.prev.copy(p);
    this.curr.copy(p);
    this.position.copy(feet);
  }

  /** Full hp, standing (retry, co-op revive, `heal` command). */
  revive(): void {
    this.hp = H.hp;
    this.state = "move";
    this.skin.setState("idle");
    this.emitVitals();
  }

  private emitVitals(): void {
    if (!this.game) return;
    this.game.events.emit("player:hp", { peer: this.peer, hp: this.hp, max: H.hp });
    this.game.events.emit("player:energy", {
      peer: this.peer,
      energy: this.energy,
      max: H.energyMax,
      ult: this.ult,
      ultMax: H.ultMax,
    });
  }

  // ---------- incoming blows ----------

  receiveStrike(s: EnemyStrike, combat: Combat): void {
    if (this.state === "down") return;
    const sinceDash = combat.time - this.dashStart;
    if (this.state === "dash" && sinceDash <= H.perfectWindow) {
      this.perfectDodge();
      return;
    }
    if (this.invuln > 0 || this.god) return;
    this.takeDamage(s.damage, s.origin);
  }

  private perfectDodge(): void {
    this.invuln = Math.max(this.invuln, 0.5);
    this.energy = Math.min(H.energyMax, this.energy + H.perfectEnergy);
    this.ult = Math.min(H.ultMax, this.ult + H.perfectUlt);
    this.combat.startSlowmo(H.slowmo);
    this.combat.hitstop(0.05);
    this.game.events.emit("player:dodge", { peer: this.peer, perfect: true, position: toArr(this.position) });
    this.game.events.emit("voice", { cue: "perfect_dodge" });
    // dodge_glitch, player_hurt and dash_trail are auto-fired by the VFX module from the events
    this.emitVitals();
  }

  takeDamage(amount: number, from: THREE.Vector3): void {
    this.hp = Math.max(0, this.hp - amount);
    this.invuln = H.invulnAfterHurt;
    this.skin.flash(1);
    this.combat.dropCombo();
    this.combat.shake(0.35, 0.18);
    this.game.events.emit("player:hurt", { peer: this.peer, amount, position: toArr(this.position, 1.2) });
    this.game.events.emit("combat:hit", {
      target: "player",
      targetId: this.peer,
      kind: "player",
      amount,
      crit: false,
      move: "enemy",
      position: toArr(this.position, 1.2),
    });
    if (this.hp <= 0) {
      this.state = "down";
      this.skin.setState("down");
      this.skin.play("down", 0.8);
      this.game.events.emit("player:down", { peer: this.peer });
      this.game.events.emit("voice", { cue: "player_down" });
    } else if (this.state !== "attack" || this.move === null || !this.move.startsWith("ult")) {
      // knock back a little, interrupt light attacks
      this.tmp.subVectors(this.position, from).setY(0).normalize().multiplyScalar(4);
      this.dashDir.copy(this.tmp);
      this.enter("hurt");
      this.skin.play("hurt", H.hurtTime);
    }
    this.emitVitals();
  }

  // ---------- state machine ----------

  private enter(state: State): void {
    this.state = state;
    this.stateT = 0;
  }

  private startMove(move: PlayerMove): void {
    const def = MOVES[move];
    if (move === "skill") {
      if (this.energy < (def.cost ?? 0)) return;
      this.energy -= def.cost ?? 0;
    }
    if (move === "ult") {
      if (this.ult < H.ultMax) return;
      this.ult = 0;
      this.invuln = def.dur;
      this.game.events.emit("ult:cutin", { peer: this.peer, character: this.courier.id });
      this.game.events.emit("voice", { cue: "ult" });
      this.combat.hitstop(0.12);
    }
    this.enter("attack");
    this.move = move;
    this.struck = false;
    this.queued = null;
    this.faceTarget();
    this.skin.play(move, def.dur);
    this.game.events.emit("player:move", { peer: this.peer, move, position: toArr(this.position), yaw: this.yaw });
    this.emitVitals();
  }

  /** Soft lock: turn toward the best enemy, else toward the stick / camera. */
  private faceTarget(): void {
    const t = this.combat.nearestEnemy(
      this.position,
      H.lockRange,
      this.wish.lengthSq() > 0.01 ? this.wishYaw() : this.camera.yaw,
    );
    if (t) this.yaw = Math.atan2(-(t.position.x - this.position.x), -(t.position.z - this.position.z));
    else if (this.wish.lengthSq() > 0.01) this.yaw = this.wishYaw();
    else this.yaw = this.camera.yaw;
  }

  private wishYaw(): number {
    return Math.atan2(-this.wish.x, -this.wish.z);
  }

  private strike(move: PlayerMove): void {
    const def = MOVES[move];
    const origin = this.position.clone();
    const hits = this.combat.playerStrike(
      {
        shape: def.arc >= 360 ? "circle" : "arc",
        origin,
        yaw: this.yaw,
        range: def.range,
        arc: (def.arc * Math.PI) / 180,
      },
      { amount: def.damage, crit: move === "ult", move, knock: def.knock, stagger: def.stagger, peer: this.peer },
    );
    const vfx: Partial<Record<PlayerMove, VfxName>> = {
      light1: "slash_light",
      light2: "slash_light",
      light3: "slash_light",
      light4: "slash_heavy",
      heavy: "slash_heavy",
      skill: "shockwave",
      ult: "ult_burst",
    };
    const name = vfx[move];
    if (name)
      spawnVfx(name, {
        position: origin.clone(), // feet: the VFX module adds its own height
        yaw: this.yaw,
        color: this.peer > 1 ? `#${playerColor(this.peer).getHexString()}` : undefined,
      });
    if (move === "skill" || move === "ult") this.combat.shake(def.shake, move === "ult" ? 0.6 : 0.3);
    if (hits > 0) {
      this.combat.hitstop(def.hitstop);
      this.combat.shake(def.shake, 0.12);
      this.energy = Math.min(H.energyMax, this.energy + H.energyPerHit * hits);
      this.ult = Math.min(H.ultMax, this.ult + H.ultPerHit * hits);
      this.emitVitals();
    }
  }

  private readInput(): void {
    const input = this.game.input;
    if (!this.controllable) return;
    const p = this.pilotAct;
    this.pilotAct = null;
    const pressed = (a: string) => (p ? p === a : input.justPressed(a));
    const want: PlayerMove | null = pressed("ult")
      ? "ult"
      : pressed("skill")
        ? "skill"
        : pressed("heavy")
          ? "heavy"
          : pressed("light")
            ? LIGHTS[this.comboIndex % 4]
            : null;
    const dash = pressed("dash");

    if (this.state === "move") {
      if (dash && this.dashCd <= 0) {
        this.startDash();
        return;
      }
      if (want) {
        if (want.startsWith("light")) this.comboIndex = 0;
        this.startMove(want.startsWith("light") ? "light1" : want);
        if (want.startsWith("light")) this.comboIndex = 1;
      }
      return;
    }
    if (this.state === "attack" && this.move) {
      // dash cancels any swing (not the ult): dodging must always answer a telegraph
      if (dash && this.dashCd <= 0 && this.move !== "ult") {
        this.startDash();
        return;
      }
      if (want) this.queued = want;
    }
  }

  private startDash(): void {
    this.enter("dash");
    this.move = "dash";
    this.dashCd = combatData.dash.cooldown;
    this.dashStart = this.combat.time;
    this.invuln = Math.max(this.invuln, combatData.dash.iframes);
    if (this.wish.lengthSq() > 0.01) this.dashDir.copy(this.wish).normalize();
    else this.dashDir.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); // backstep
    this.yaw = Math.atan2(-this.dashDir.x, -this.dashDir.z);
    this.skin.play("dash", combatData.dash.dur);
    this.game.events.emit("player:move", {
      peer: this.peer,
      move: "dash",
      position: toArr(this.position),
      yaw: this.yaw,
    });
    this.game.events.emit("player:dodge", { peer: this.peer, perfect: false, position: toArr(this.position) });
    this.camera.kick(10, 0.2);
  }

  physicsUpdate(worldDt: number): void {
    // full speed while the world is slowed (see class comment)
    const dt = worldDt / Math.max(0.05, this.game.loop.timeScale);
    const input = this.game.input;
    const t = tuning.player;
    const v = this.controllable ? input.vector("move_left", "move_right", "move_back", "move_forward") : { x: 0, y: 0 };
    this.camera.forward(this.fwd);
    this.right.set(-this.fwd.z, 0, this.fwd.x);
    this.wish.set(0, 0, 0).addScaledVector(this.fwd, v.y).addScaledVector(this.right, v.x);
    if (this.wish.lengthSq() > 1) this.wish.normalize();
    if (this.pilot && this.controllable) {
      const order = this.pilot(this);
      if (order.move) this.wish.copy(order.move).setY(0);
      else this.wish.set(0, 0, 0);
      if (this.wish.lengthSq() > 1) this.wish.normalize();
      this.pilotAct = order.act;
    }

    this.stateT += dt;
    this.dashCd -= dt;
    this.invuln -= dt;
    this.readInput();

    const vel = this.body.velocity;
    let speed = 0;
    switch (this.state) {
      case "move": {
        vel.x = this.wish.x * t.speed;
        vel.z = this.wish.z * t.speed;
        speed = this.wish.length() * t.speed;
        if (speed > 0.1) this.yaw = dampAngle(this.yaw, this.wishYaw(), 18, dt);
        this.skin.setState(speed > 0.1 ? "run" : "idle");
        break;
      }
      case "attack": {
        const move = this.move as PlayerMove;
        const def = MOVES[move];
        const lungeT = this.stateT < def.hit ? 1 - this.stateT / def.hit : 0;
        vel.x = -Math.sin(this.yaw) * def.lunge * lungeT;
        vel.z = -Math.cos(this.yaw) * def.lunge * lungeT;
        if (!this.struck && this.stateT >= def.hit) {
          this.struck = true;
          this.strike(move);
        }
        const chainable = this.stateT >= def.window;
        if (this.queued && chainable) {
          const q = this.queued;
          this.queued = null;
          if (q.startsWith("light")) {
            const nextLight = this.move?.startsWith("light") ? LIGHTS[this.comboIndex % 4] : "light1";
            this.comboIndex = (LIGHTS.indexOf(nextLight) + 1) % 4;
            this.startMove(nextLight);
          } else this.startMove(q);
          break;
        }
        if (this.stateT >= def.dur) {
          this.move = null;
          this.comboIndex = 0;
          this.enter("move");
        }
        break;
      }
      case "dash": {
        const d = combatData.dash;
        const k = 1 - this.stateT / d.dur;
        vel.x = this.dashDir.x * d.speed * (0.35 + 0.65 * k);
        vel.z = this.dashDir.z * d.speed * (0.35 + 0.65 * k);
        if (this.stateT >= d.dur) {
          this.move = null;
          this.enter("move");
        }
        break;
      }
      case "hurt": {
        const k = Math.max(0, 1 - this.stateT / H.hurtTime);
        vel.x = this.dashDir.x * k;
        vel.z = this.dashDir.z * k;
        if (this.stateT >= H.hurtTime) this.enter("move");
        break;
      }
      case "down":
        vel.x = 0;
        vel.z = 0;
        break;
    }
    vel.y -= t.gravity * dt;
    this.prev.copy(this.curr);
    this.body.move(dt);
    const n = this.body.body.nextTranslation();
    this.curr.set(n.x, n.y, n.z);
    this.position.set(n.x, n.y - FEET, n.z);
    this.skin.setSpeed(speed);
    if (this.curr.y < -20) this.teleport(this.game.levels.marker("p1") ?? new THREE.Vector3(0, 0, 10));
  }

  update(worldDt: number, alpha: number): void {
    const dt = worldDt / Math.max(0.05, this.game.loop.timeScale);
    this.object.position.lerpVectors(this.prev, this.curr, alpha);
    this.object.position.y -= FEET;
    this.skin.object.rotation.y = this.yaw;
    this.skin.update(dt);
    this.camera.update(dt, this.object.position);
  }

  dispose(): void {
    this.combat?.receivers.delete(this);
    for (const u of this.unsubs) u();
    this.body?.dispose();
    this.skin.dispose();
    this.game.renderer.domElement.removeEventListener("contextmenu", this.onContext);
    for (const k of ["player"]) this.game.probes.delete(k);
    for (const k of ["teleport", "heal", "charge"]) this.game.commands.delete(k);
  }
}

function dampAngle(a: number, b: number, lambda: number, dt: number): number {
  const d = THREE.MathUtils.euclideanModulo(b - a + Math.PI, Math.PI * 2) - Math.PI;
  return a + d * (1 - Math.exp(-lambda * dt));
}

registerKind("hero", (o) => {
  const h = new Hero();
  applyTransform(h.object, o);
  return h;
});
