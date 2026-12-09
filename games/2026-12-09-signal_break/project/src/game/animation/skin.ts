import * as THREE from "three";

/**
 * The visual layer every character exposes to its gameplay layer (webgame object contract:
 * <name>_skin.ts owns the .glb, AnimationMixer and materials; <name>.ts owns logic). Gameplay
 * only calls these methods, so a re-exported model touches the skin file alone.
 *
 * Clip names are the contract. `play(clip, seconds)` scales
 * the clip so it lasts `seconds`: combat timings live in gameplay data, not in the animation.
 */
export interface CharacterSkin {
  /** Root to add under the gameplay node; feet at y = 0, facing -Z. */
  readonly object: THREE.Object3D;
  /** Resolves when the model is loaded (a placeholder shows until then). */
  readonly loaded: Promise<void>;
  /** Looping state: "idle", "run", "walk", "sprint", "down", "victory" … */
  setState(state: string): void;
  /** Ground speed in m/s for locomotion blends. */
  setSpeed(speed: number): void;
  /** One-shot clip (attack, hurt, dash). seconds: stretch the clip to this length. */
  play(clip: string, seconds?: number): void;
  /** Co-op colour accent (sRGB hex). */
  setTint(hex: string): void;
  /** Brief white/colour flash when hit (0..1 intensity). */
  flash(intensity: number): void;
  /** World position of the weapon tip (or the hand) for trails; returns false if unknown. */
  weaponTip(out: THREE.Vector3): boolean;
  update(dt: number): void;
  dispose(): void;
}

/** Stand-in used until a branch delivers the real skin: a coloured capsule with a nose. */
export class CapsuleSkin implements CharacterSkin {
  readonly object = new THREE.Group();
  readonly loaded = Promise.resolve();
  private body: THREE.Mesh;
  private mat: THREE.MeshStandardMaterial;
  private flashT = 0;
  private lunge = 0;

  constructor(color: string, height = 1.7, radius = 0.35) {
    this.mat = new THREE.MeshStandardMaterial({ color, roughness: 0.5, emissive: new THREE.Color(0) });
    this.body = new THREE.Mesh(new THREE.CapsuleGeometry(radius, height - radius * 2, 6, 16), this.mat);
    this.body.position.y = height / 2;
    this.body.castShadow = true;
    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.15, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x111111 }),
    );
    nose.position.set(0, height * 0.2, -radius);
    this.body.add(nose);
    this.object.add(this.body);
  }

  setState(_state: string): void {}
  setSpeed(_speed: number): void {}
  play(clip: string): void {
    if (clip !== "hurt") this.lunge = 1;
  }
  setTint(hex: string): void {
    this.mat.color.setStyle(hex);
  }
  flash(intensity: number): void {
    this.flashT = intensity;
  }
  weaponTip(out: THREE.Vector3): boolean {
    this.body.getWorldPosition(out);
    return true;
  }
  update(dt: number): void {
    this.flashT = Math.max(0, this.flashT - dt * 6);
    this.mat.emissive.setScalar(this.flashT);
    this.lunge = Math.max(0, this.lunge - dt * 5);
    this.body.position.z = -0.25 * Math.sin(this.lunge * Math.PI);
  }
  dispose(): void {
    this.body.geometry.dispose();
    this.mat.dispose();
  }
}
