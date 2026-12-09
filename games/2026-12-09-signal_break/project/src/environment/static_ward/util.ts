import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Shared helpers of the static_ward set: seeded random, a merged vertex-colour mesh builder
// (one draw call per material for hundreds of boxes) and an additive fx material with manual fog.

/** Layer of objects that show up in the wet-street reflection (wet_ground.ts). Enable it on
 *  emissive things (signs, windows, lamps); characters may enable it too. */
export const REFLECT_LAYER = 1;

/** Deterministic random (mulberry32) so the set looks the same on every load and in co-op. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** sRGB hex -> linear colour scaled by intensity (> 1 = bloom catches it). */
export function glow(hex: string, intensity = 1): THREE.Color {
  return new THREE.Color(hex).multiplyScalar(intensity);
}

const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpE = new THREE.Euler();
const tmpS = new THREE.Vector3();
const tmpP = new THREE.Vector3();

/** Collects transformed primitives with a flat vertex colour; build() merges them into one geometry. */
export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];

  /** Add a geometry at position / rotation (radians, XYZ) / scale with one colour. */
  add(
    geo: THREE.BufferGeometry,
    pos: [number, number, number],
    color: THREE.Color,
    rot: [number, number, number] = [0, 0, 0],
    scale: [number, number, number] = [1, 1, 1],
  ): void {
    tmpM.compose(tmpP.set(...pos), tmpQ.setFromEuler(tmpE.set(...rot)), tmpS.set(...scale));
    this.addMatrix(geo, tmpM, color);
  }

  addMatrix(geo: THREE.BufferGeometry, m: THREE.Matrix4, color: THREE.Color): void {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()).applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (k !== "position" && k !== "normal") g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = g.attributes.position.count;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) c.set([color.r, color.g, color.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(c, 3));
    this.parts.push(g);
  }

  /** Axis-aligned box by centre and size, optional yaw. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, color: THREE.Color, yaw = 0): void {
    this.add(UNIT_BOX, [x, y, z], color, [0, yaw, 0], [w, h, d]);
  }

  get count(): number {
    return this.parts.length;
  }

  build(): THREE.BufferGeometry {
    const g = this.parts.length ? mergeGeometries(this.parts, false) : new THREE.BufferGeometry();
    for (const p of this.parts) p.dispose();
    this.parts = [];
    g.computeBoundingSphere();
    return g;
  }
}

export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
UNIT_BOX.userData.shared = true;

/** Fog terms for hand-written shaders (three's fog adds fog colour to additive black). */
export const FOG_GLSL = /* glsl */ `
uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar;
float fogFade(float depth) { return 1.0 - smoothstep(uFogNear, uFogFar, depth); }
`;

// One uniform set per Fog object, shared by every hand-written shader of the set, so the story
// beats (fog lifting on "signal restored") change them all with syncFog().
const fogCache = new WeakMap<THREE.Fog, Record<string, THREE.IUniform>>();

export function fogUniforms(scene: THREE.Scene): Record<string, THREE.IUniform> {
  const f = scene.fog as THREE.Fog | null;
  if (!f) return { uFogColor: { value: new THREE.Color(0) }, uFogNear: { value: 1e5 }, uFogFar: { value: 2e5 } };
  let u = fogCache.get(f);
  if (!u) {
    u = { uFogColor: { value: f.color.clone() }, uFogNear: { value: f.near }, uFogFar: { value: f.far } };
    fogCache.set(f, u);
  }
  return u;
}

/** Copy the scene fog's current colour / near / far into the shared shader uniforms. */
export function syncFog(scene: THREE.Scene): void {
  const f = scene.fog as THREE.Fog | null;
  const u = f && fogCache.get(f);
  if (!f || !u) return;
  (u.uFogColor.value as THREE.Color).copy(f.color);
  u.uFogNear.value = f.near;
  u.uFogFar.value = f.far;
}

/** Additive, depth-tested, no depth write: glows, light cones, rain. */
export function additive(params: THREE.ShaderMaterialParameters): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    ...params,
  });
}

/** Box collider (half extents from full size) at a world position. */
export function boxCollider(
  physics: import("../../game/physics/physics.ts").Physics,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  yaw = 0,
): import("@dimforge/rapier3d").RigidBody {
  const o = new THREE.Object3D();
  o.position.set(x, y, z);
  o.rotation.y = yaw;
  o.updateMatrixWorld(true);
  return physics.addBody(o, { body: "static", shape: "box", size: [w / 2, h / 2, d / 2] });
}
