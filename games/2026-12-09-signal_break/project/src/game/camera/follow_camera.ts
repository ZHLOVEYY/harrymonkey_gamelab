import * as THREE from "three";
import tuning from "../../data/tuning.json";
import type { Game } from "../game.ts";

/**
 * Third-person spring-arm camera (pattern: Kinema OrbitFollowCamera / Godot SpringArm3D):
 * orbits the target with the mouse (pointer lock on click), pulls in when a collider is between
 * the target and the camera, and smooths its position. Skips itself while another camera
 * controller owns the view. Values come from src/data/tuning.json (camera.*).
 */
export class FollowCamera {
  yaw = 0;
  pitch = -0.35;
  /** Current arm length (shrinks on collision, springs back). */
  private arm = tuning.camera.distance;
  private readonly look = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  // screen shake and FOV kick run on real time: they play inside hit-stop and slow motion
  private shakeT = 0;
  private shakeDur = 0;
  private shakeStrength = 0;
  private kickT = 0;
  private kickDur = 0;
  private kickDeg = 0;
  private lastReal = performance.now();
  /** Extra arm length (boss framing): `extraTarget` eases into `extraDistance`. */
  extraDistance = 0;
  extraTarget = 0;
  /** Radians per second of slow orbit when the player is not steering (title screen). */
  idleOrbit = 0;
  private sweepT = 0;
  private sweepDur = 0;
  private sweepYaw = 0;
  private sweepExtra = 0;

  constructor(
    private game: Game,
    /** Rigid body to ignore in the collision ray (the player's own). */
    private exclude?: import("@dimforge/rapier3d").RigidBody,
  ) {
    game.renderer.domElement.addEventListener("click", () => {
      if (game.cameraOwner) return;
      // rejected in headless browsers and iframes without permission: the game still runs
      Promise.resolve(game.renderer.domElement.requestPointerLock?.()).catch(() => {});
    });
    game.events.on("fx:shake", ({ strength, duration }) => this.shake(strength, duration));
  }

  /** Screen shake: strength in metres of camera offset, decaying over duration. */
  shake(strength: number, duration: number): void {
    if (strength * (this.shakeDur - this.shakeT) > this.shakeStrength * duration || this.shakeT >= this.shakeDur) {
      this.shakeStrength = strength;
      this.shakeDur = duration;
      this.shakeT = 0;
    }
  }

  /**
   * Cinematic sweep (run intro): starts `yawOffset` radians around and `extra` metres further
   * out, eases back behind the player over `seconds`. Mouse look is ignored meanwhile.
   */
  sweep(seconds: number, yawOffset: number, extra: number): void {
    this.sweepDur = seconds;
    this.sweepT = 0;
    this.sweepYaw = yawOffset;
    this.sweepExtra = extra;
  }

  /** FOV punch (dash): +deg easing back over seconds. */
  kick(deg: number, seconds: number): void {
    this.kickDeg = deg;
    this.kickDur = seconds;
    this.kickT = 0;
  }

  /** Horizontal forward direction of the camera (for camera-relative movement). */
  forward(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
  }

  update(dt: number, target: THREE.Vector3): void {
    const game = this.game;
    if (game.cameraOwner) return;
    const c = tuning.camera;
    const locked = document.pointerLockElement === game.renderer.domElement;
    let yawOff = 0;
    let extra = 0;
    if (this.sweepT < this.sweepDur) {
      this.sweepT += Math.max(dt, 1 / 120);
      const k = 1 - THREE.MathUtils.smootherstep(this.sweepT / this.sweepDur, 0, 1);
      yawOff = this.sweepYaw * k;
      extra = this.sweepExtra * k;
    } else if (this.idleOrbit) {
      this.yaw += this.idleOrbit * Math.max(dt, 1 / 120);
    } else if (locked) {
      this.yaw -= game.input.mouseDX * c.sensitivity;
      this.pitch = THREE.MathUtils.clamp(this.pitch - game.input.mouseDY * c.sensitivity, -1.3, 0.6);
    }
    this.extraDistance = THREE.MathUtils.damp(this.extraDistance, this.extraTarget, 2, Math.max(dt, 1 / 120));
    this.look.copy(target).y += c.height * 0.5 + this.extraDistance * 0.25;
    const yaw = this.yaw + yawOff;
    const pitch = this.pitch - extra * 0.03;
    this.dir.set(Math.sin(yaw) * Math.cos(pitch), -Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    let want = c.distance + this.extraDistance + extra;
    const hit = game.physics?.castRay(this.look, this.dir, c.distance, this.exclude);
    if (hit) want = Math.max(0.5, hit.distance - 0.2);
    // pull in at once (no clipping through walls), ease back out
    this.arm = want < this.arm ? want : THREE.MathUtils.damp(this.arm, want, 4, dt);
    const cam = game.camera;
    cam.position.copy(this.look).addScaledVector(this.dir, this.arm);
    cam.lookAt(this.look);
    const now = performance.now();
    const real = Math.min(0.1, (now - this.lastReal) / 1000);
    this.lastReal = now;
    if (this.shakeT < this.shakeDur) {
      this.shakeT += real;
      const k = this.shakeStrength * (1 - this.shakeT / this.shakeDur);
      cam.position.x += (Math.random() * 2 - 1) * k;
      cam.position.y += (Math.random() * 2 - 1) * k * 0.7;
      cam.position.z += (Math.random() * 2 - 1) * k;
    }
    let fov = c.fov;
    if (this.kickT < this.kickDur) {
      this.kickT += real;
      fov += this.kickDeg * Math.sin(Math.PI * Math.min(1, this.kickT / this.kickDur));
    }
    if (cam.fov !== fov) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
  }
}
