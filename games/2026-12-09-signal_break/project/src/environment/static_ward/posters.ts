import * as THREE from "three";
import { assetUrl } from "../../game/assets.ts";
import { BILLBOARD } from "./layout.ts";
import type { Collider } from "./props.ts";

/**
 * Wheat-pasted street posters (art: MiniMax Design, one 3:1 strip of five posters,
 * public/assets/environment/posters.jpg; raw in source/environment/). Two advertising kiosks
 * wrapped in the whole strip, plus single posters on the billboard pillars and the east
 * barricade. One mesh, one draw call; wet-ish material so the neon catches them.
 */

/** u range of each poster in the strip (measured on the image). */
const CELLS: [number, number][] = [
  [0.022, 0.208],
  [0.214, 0.404],
  [0.41, 0.598],
  [0.604, 0.79],
  [0.797, 0.984],
];
const V0 = 0.035;
const V1 = 0.965;

export interface Posters {
  mesh: THREE.Mesh;
  colliders: Collider[];
  dispose(): void;
}

export function createPosters(): Posters {
  const parts: THREE.BufferGeometry[] = [];
  const colliders: Collider[] = [];
  const kioskBody: THREE.BufferGeometry[] = [];

  // kiosks: the strip wraps a cylinder (circumference : band height = 3 : 1)
  for (const [x, z, rot] of [
    [-14.6, -15.6, 0.4],
    [15.4, -16.6, 2.1],
    [13.2, 15.2, 1.2],
  ]) {
    const r = 0.7;
    const band = (2 * Math.PI * r) / 3;
    const g = new THREE.CylinderGeometry(r, r, band, 40, 1, true);
    g.rotateY(rot);
    g.translate(x, 0.45 + band / 2, z);
    parts.push(g);
    // plinth and cap use a dark corner of the strip (its torn black wall)
    const cap = new THREE.CylinderGeometry(r + 0.08, r + 0.08, 0.22, 24);
    cap.translate(x, 0.45 + band + 0.11, z);
    const dome = new THREE.SphereGeometry(r * 0.75, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    dome.scale(1, 0.5, 1);
    dome.translate(x, 0.45 + band + 0.22, z);
    const base = new THREE.CylinderGeometry(r + 0.05, r + 0.1, 0.45, 24);
    base.translate(x, 0.225, z);
    for (const b of [cap, dome, base]) {
      const uv = b.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.005, 0.01);
      kioskBody.push(b);
    }
    colliders.push({ x, y: 1.2, z, w: 1.5, h: 2.4, d: 1.5 });
  }

  // flat posters: [cell, x, y, z, yaw, scale]
  const px = BILLBOARD.w / 2 + 0.75;
  const pz = BILLBOARD.z + 0.01;
  const flats: [number, number, number, number, number, number][] = [
    [0, -px, 1.3, pz, 0, 0.55],
    [4, -px, 2.5, pz, 0, 0.5],
    [1, px, 1.3, pz, 0, 0.55],
    [3, px, 2.45, pz, 0, 0.5],
    [2, 16.28, 0.45, -2.5, -Math.PI / 2, 0.36],
    [0, 16.28, 0.45, 2.5, -Math.PI / 2, 0.36],
  ];
  for (const [cell, x, y, z, yaw, s] of flats) {
    const [u0, u1] = CELLS[cell];
    const w = 1.0 * s;
    const h = 1.62 * s;
    const g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) ? u1 : u0, uv.getY(i) ? V1 : V0);
    g.rotateY(yaw);
    g.translate(x, y, z);
    parts.push(g);
  }

  const all = [...parts, ...kioskBody].map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    return n;
  });
  const geo = new THREE.BufferGeometry();
  const count = all.reduce((s, g) => s + g.attributes.position.count, 0);
  const P = new Float32Array(count * 3);
  const N = new Float32Array(count * 3);
  const U = new Float32Array(count * 2);
  let o = 0;
  for (const g of all) {
    P.set(g.attributes.position.array as Float32Array, o * 3);
    N.set(g.attributes.normal.array as Float32Array, o * 3);
    U.set(g.attributes.uv.array as Float32Array, o * 2);
    o += g.attributes.position.count;
    g.dispose();
  }
  geo.setAttribute("position", new THREE.BufferAttribute(P, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(N, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(U, 2));
  geo.computeBoundingSphere();

  const tex = new THREE.TextureLoader().load(assetUrl("environment/posters.jpg"));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35, metalness: 0, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "posters";
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return {
    mesh,
    colliders,
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}
