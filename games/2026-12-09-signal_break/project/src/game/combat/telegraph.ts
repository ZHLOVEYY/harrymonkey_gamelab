import * as THREE from "three";
import type { EnemyStrike } from "./combat.ts";

/**
 * Ground warnings for enemy blows: the strike's shape drawn on the floor in warning red, its
 * fill sweeping in until the blow lands, then a white flash. Part of combat readability (a
 * dodge must be answerable by eye), so it lives with Combat rather than in the VFX branch.
 * Pooled; geometry rebuilt only per strike (a handful per second).
 */

const RED = new THREE.Color("#ff2e63").multiplyScalar(1.1);
const WHITE = new THREE.Color("#ffd0dc").multiplyScalar(0.9);

interface Mark {
  group: THREE.Group;
  edge: THREE.Mesh;
  fill: THREE.Mesh;
  edgeMat: THREE.MeshBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
  start: number;
  end: number;
  busy: boolean;
}

function shapeGeometry(s: EnemyStrike, k: number): THREE.BufferGeometry {
  // drawn in local space: -Z forward, on the XZ plane
  if (s.shape === "circle") return new THREE.CircleGeometry(s.range * k, 48).rotateX(-Math.PI / 2);
  if (s.shape === "line") {
    const w = s.width ?? 1;
    return new THREE.PlaneGeometry(w, s.range * k).rotateX(-Math.PI / 2).translate(0, 0, (-s.range * k) / 2);
  }
  const arc = s.arc ?? Math.PI;
  // CircleGeometry starts at +X going counter-clockwise; centre the sector on -Z
  return new THREE.CircleGeometry(s.range * k, 40, Math.PI / 2 - arc / 2 + Math.PI, arc)
    .rotateX(-Math.PI / 2)
    .rotateY(Math.PI);
}

export class Telegraphs {
  private marks: Mark[] = [];

  constructor(private scene: THREE.Object3D) {}

  private mark(): Mark {
    let m = this.marks.find((x) => !x.busy);
    if (!m) {
      const edgeMat = new THREE.MeshBasicMaterial({
        color: RED,
        transparent: true,
        opacity: 0.25,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const fillMat = edgeMat.clone();
      fillMat.opacity = 0.32;
      const group = new THREE.Group();
      const edge = new THREE.Mesh(new THREE.BufferGeometry(), edgeMat);
      const fill = new THREE.Mesh(new THREE.BufferGeometry(), fillMat);
      edge.renderOrder = fill.renderOrder = 5;
      group.add(edge, fill);
      m = { group, edge, fill, edgeMat, fillMat, start: 0, end: 0, busy: false };
      this.marks.push(m);
    }
    return m;
  }

  add(s: EnemyStrike, now: number): void {
    const m = this.mark();
    m.busy = true;
    m.start = now;
    m.end = s.impactAt;
    m.edge.geometry.dispose();
    m.edge.geometry = shapeGeometry(s, 1);
    m.fill.geometry.dispose();
    m.fill.geometry = shapeGeometry(s, 1);
    m.group.position.set(s.origin.x, 0.03, s.origin.z);
    m.group.rotation.y = s.yaw;
    m.edgeMat.color.copy(RED);
    m.fillMat.color.copy(RED);
    this.scene.add(m.group);
  }

  update(now: number): void {
    for (const m of this.marks) {
      if (!m.busy) continue;
      const span = Math.max(0.01, m.end - m.start);
      const k = (now - m.start) / span;
      if (k < 1) {
        // fill grows from the attacker outward; the edge pulses faster as the blow nears
        m.fill.scale.setScalar(Math.max(0.02, k));
        m.edgeMat.opacity = 0.18 + 0.12 * Math.sin(now * (10 + 30 * k));
      } else if (k < 1 + 0.12 / span) {
        m.fill.scale.setScalar(1);
        m.fillMat.color.copy(WHITE);
        m.fillMat.opacity = 0.35;
      } else {
        m.busy = false;
        m.group.removeFromParent();
      }
    }
  }

  clear(): void {
    for (const m of this.marks) {
      m.busy = false;
      m.group.removeFromParent();
    }
  }
}
