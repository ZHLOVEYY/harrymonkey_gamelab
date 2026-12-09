import * as THREE from "three";
import { disposeObject, GameNode } from "../../game/node.ts";
import { playerColor } from "../player/player.ts";

/**
 * Another player's capsule in co-op (no physics, no input): drawn from the snapshots its owner
 * sends. Snapshot interpolation: the capsule is shown ~100 ms in the past, between the two
 * snapshots around that moment, so 20 Hz updates look smooth and a lost packet does not jump.
 */

interface Snap {
  t: number;
  p: THREE.Vector3;
  yaw: number;
}

const DELAY_MS = 100;

export class RemotePlayer extends GameNode {
  /** performance.now() of the last snapshot (PlayerSync removes silent players). */
  lastHeard = performance.now();
  private snaps: Snap[] = [];
  private readonly visual: THREE.Mesh;

  constructor(readonly peer: number) {
    super(`remote_player_${peer}`);
    this.addToGroup("remote_player");
    this.visual = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.35, 1.1, 6, 16),
      new THREE.MeshStandardMaterial({ color: playerColor(peer), roughness: 0.6 }),
    );
    this.visual.castShadow = true;
    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.15, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x222222 }),
    );
    nose.position.set(0, 0.35, -0.35);
    this.visual.add(nose);
    this.visual.add(label(`P${peer}`));
    this.object.add(this.visual);
    this.object.visible = false; // until the first snapshot
  }

  push(x: number, y: number, z: number, yaw: number): void {
    this.lastHeard = performance.now();
    this.snaps.push({ t: this.lastHeard, p: new THREE.Vector3(x, y, z), yaw });
    if (this.snaps.length > 30) this.snaps.shift();
    this.object.visible = true;
  }

  update(): void {
    const n = this.snaps.length;
    if (!n) return;
    const at = performance.now() - DELAY_MS;
    let a = this.snaps[0];
    let b = this.snaps[n - 1];
    for (let i = 0; i < n - 1; i++) {
      if (this.snaps[i].t <= at && this.snaps[i + 1].t >= at) {
        a = this.snaps[i];
        b = this.snaps[i + 1];
        break;
      }
    }
    if (at >= b.t) {
      this.object.position.copy(b.p); // no newer snapshot: hold the last one
      this.visual.rotation.y = b.yaw;
      return;
    }
    const k = b.t === a.t ? 1 : THREE.MathUtils.clamp((at - a.t) / (b.t - a.t), 0, 1);
    this.object.position.lerpVectors(a.p, b.p, k);
    this.visual.rotation.y = a.yaw + shortAngle(a.yaw, b.yaw) * k;
  }

  /** Where it is drawn now (tests read it through the "remotes" probe). */
  get shown(): number[] {
    return this.object.position.toArray().map((v) => +v.toFixed(2));
  }

  dispose(): void {
    disposeObject(this.visual);
  }
}

function shortAngle(a: number, b: number): number {
  const d = (b - a) % (Math.PI * 2);
  return ((d + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
}

/** "P2" above the head: a canvas texture on a sprite (cheap, no font loading). */
function label(text: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.font = "bold 40px system-ui, sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.lineWidth = 6;
  g.strokeStyle = "rgba(0,0,0,0.6)";
  g.strokeText(text, 64, 32);
  g.fillStyle = "#ffffff";
  g.fillText(text, 64, 32);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  sprite.scale.set(0.8, 0.4, 1);
  sprite.position.y = 1.25;
  return sprite;
}
