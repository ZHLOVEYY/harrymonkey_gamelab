import * as THREE from "three";
import tuning from "../../data/tuning.json";
import { FollowCamera } from "../../game/camera/follow_camera.ts";
import { srgb } from "../../game/colors.ts";
import { applyTransform, registerKind } from "../../game/level/kinds.ts";
import { disposeObject, GameNode } from "../../game/node.ts";
import { CharacterBody } from "../../game/physics/physics.ts";

/** Player colours by co-op peer id (1 = host / single player). sRGB hex. */
const COLORS = ["#e8734a", "#4a90e8", "#5cc46a", "#e8c84a", "#b05ce8", "#4ad0d0", "#e85c9c", "#9a9a9a"];

export function playerColor(peer: number): THREE.Color {
  return srgb(COLORS[(peer - 1) % COLORS.length] ?? COLORS[0]);
}

/**
 * Placeholder player: a capsule on Rapier's character controller with a follow camera. A real
 * game replaces the capsule with a skin (player_skin.ts loading a .glb + Animator) and keeps
 * this gameplay layer. Place it in a level with {"kind": "player"}; it joins group "player"
 * (feedback reports and presets look it up there).
 */
export class Player extends GameNode {
  body!: CharacterBody;
  camera!: FollowCamera;
  /** ?god: no damage (games read it in their damage code). */
  god = false;
  private readonly visual: THREE.Mesh;
  private readonly prev = new THREE.Vector3();
  private readonly curr = new THREE.Vector3();
  private readonly move = new THREE.Vector3();
  private readonly fwd = new THREE.Vector3();
  private readonly right = new THREE.Vector3();

  constructor() {
    super("player");
    this.addToGroup("player");
    this.visual = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.35, 1.1, 6, 16),
      new THREE.MeshStandardMaterial({ color: playerColor(1), roughness: 0.6 }),
    );
    this.visual.castShadow = true;
    // nose: shows which way the capsule faces
    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.15, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x222222 }),
    );
    nose.position.set(0, 0.35, -0.35);
    this.visual.add(nose);
    this.object.add(this.visual);
  }

  ready(): void {
    const physics = this.game.physics;
    if (!physics) throw new Error("player needs a level with physics: true");
    this.object.updateWorldMatrix(true, false);
    const start = this.object.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 1, 0));
    this.body = new CharacterBody(physics, start);
    this.camera = new FollowCamera(this.game, this.body.body);
    this.camera.yaw = this.object.rotation.y;
    this.object.position.set(0, 0, 0);
    this.object.rotation.set(0, 0, 0);
    this.prev.copy(start);
    this.curr.copy(start);
    this.god = !!this.game.flags.god;
    this.game.probes.set("player", () => ({
      position: this.curr.toArray().map((n) => +n.toFixed(2)),
      velocity: this.body.velocity.toArray().map((n) => +n.toFixed(2)),
      grounded: this.body.grounded,
      god: this.god,
    }));
    this.game.commands.set("teleport", (x, y, z) => this.teleport(new THREE.Vector3(Number(x), Number(y), Number(z))));
  }

  /** Co-op: take the colour of this peer id (PlayerSync calls it once linked). */
  setPeer(peer: number): void {
    (this.visual.material as THREE.MeshStandardMaterial).color.copy(playerColor(peer));
  }

  /** Facing yaw of the capsule (sent to the other players). */
  facing(): number {
    return this.visual.rotation.y;
  }

  teleport(p: THREE.Vector3): void {
    this.body.teleport(p);
    this.prev.copy(p);
    this.curr.copy(p);
  }

  physicsUpdate(dt: number): void {
    const input = this.game.input;
    const t = tuning.player;
    const v = input.vector("move_left", "move_right", "move_back", "move_forward");
    this.camera.forward(this.fwd);
    this.right.set(-this.fwd.z, 0, this.fwd.x);
    this.move.set(0, 0, 0).addScaledVector(this.fwd, v.y).addScaledVector(this.right, v.x);
    const speed = t.speed * (input.pressed("sprint") ? t.sprint : 1);
    const vel = this.body.velocity;
    vel.x = this.move.x * speed;
    vel.z = this.move.z * speed;
    if (this.body.grounded && input.justPressed("jump")) vel.y = t.jump;
    vel.y -= t.gravity * dt;
    this.prev.copy(this.curr);
    this.body.move(dt);
    // the kinematic body moves at the next world step; read where it will be
    const n = this.body.body.nextTranslation();
    this.curr.set(n.x, n.y, n.z);
    if (this.move.lengthSq() > 0.01) this.visual.rotation.y = Math.atan2(-this.move.x, -this.move.z);
    if (this.curr.y < -30) this.teleport(this.game.levels.marker("default") ?? new THREE.Vector3(0, 2, 0));
  }

  update(dt: number, alpha: number): void {
    // physics runs at 60 Hz; draw between the last two states so it is smooth on 120 Hz screens
    this.object.position.lerpVectors(this.prev, this.curr, alpha);
    this.camera.update(dt, this.object.position);
  }

  dispose(): void {
    this.body?.dispose();
    this.game.probes.delete("player");
    this.game.commands.delete("teleport");
    disposeObject(this.visual);
  }
}

registerKind("player", (o) => {
  const p = new Player();
  applyTransform(p.object, o);
  return p;
});
