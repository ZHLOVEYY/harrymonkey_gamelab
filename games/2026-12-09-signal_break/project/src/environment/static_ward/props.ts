import * as THREE from "three";
import { BILLBOARD, FACADE, WALK } from "./layout.ts";
import { additive, FOG_GLSL, fogUniforms, type GeoBuilder, glow, REFLECT_LAYER, rng } from "./util.ts";

/**
 * Street furniture: traffic lights (blinking amber), street lamps with light cones, vending
 * machines, a parked scooter and car, barricades closing the street openings, debris under the
 * billboard, trash, hanging cables with string lights. Opaque parts go into the shared prop
 * builder, glowing parts into the glow builder (one draw each); animated lamps are one
 * InstancedMesh; cones one additive mesh. Returns the box colliders it wants.
 */

export interface Collider {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  yaw?: number;
}

export interface Props {
  group: THREE.Group;
  colliders: Collider[];
  /** Positions + colours of lamp heads, for a few real point lights. */
  lampLights: { color: string; pos: THREE.Vector3 }[];
  update(time: number): void;
  /** Street-lamp light cones brightness (story: dips while Dead Channel grips the street). */
  setLampLevel(k: number): void;
  dispose(): void;
}

const CYL = new THREE.CylinderGeometry(1, 1, 1, 10);
CYL.userData.shared = true;
const ICO = new THREE.IcosahedronGeometry(1, 0);
ICO.userData.shared = true;

interface Blinker {
  pos: THREE.Vector3;
  color: string;
  /** 0 amber traffic blink, 1 dark (off) lamp, 2 warning beacon flash, 3 pedestrian signal pulse */
  mode: number;
  phase: number;
}

export function createProps(scene: THREE.Scene, body: GeoBuilder, glowB: GeoBuilder): Props {
  const R = rng(42);
  const colliders: Collider[] = [];
  const blinkers: Blinker[] = [];
  const lampLights: Props["lampLights"] = [];
  const cones: { x: number; z: number; top: number; r: number; color: string }[] = [];
  const metal = new THREE.Color("#2a2832");
  const dark = new THREE.Color("#111018");
  const yellow = new THREE.Color("#c9a400");

  // traffic lights at the junction corners (outside the free centre)
  // north poles sit where, from the gameplay camera, they fall between KANO NOODLE / LUCKY 88
  // and the billboard; their short arms keep the heads off the screen
  for (const [px, pz, ax, arm] of [
    [-7.6, -11.5, 1, 2.6],
    [7.6, -11.5, -1, 2.6],
    [-9.6, 9.8, 1, 5.2],
    [9.6, 9.8, -1, 5.2],
  ] as const) {
    body.add(CYL, [px, 2.7, pz], metal, [0, 0, 0], [0.12, 5.4, 0.12]);
    body.add(CYL, [px, 0.1, pz], dark, [0, 0, 0], [0.3, 0.2, 0.3]);
    body.box(px + (ax * (arm + 0.1)) / 2, 5.2, pz, arm + 0.1, 0.12, 0.12, metal);
    // hanging head over the road, lamps on both faces
    const hx = px + ax * arm;
    body.box(hx, 4.6, pz, 0.42, 1.2, 0.36, dark);
    body.box(hx, 5.0, pz, 0.08, 0.6, 0.08, metal);
    for (const face of [-1, 1])
      for (let k = 0; k < 3; k++)
        blinkers.push({
          pos: new THREE.Vector3(hx, 4.98 - k * 0.37, pz + face * 0.19),
          color: ["#ff2a2a", "#ffb000", "#2aff8a"][k],
          mode: k === 1 ? 0 : 1,
          phase: 0,
        });
    // pedestrian signal on the pole
    body.box(px + ax * 0.2, 3.0, pz, 0.3, 0.45, 0.3, dark);
    blinkers.push({
      pos: new THREE.Vector3(px + ax * 0.2, 3.0, pz + (pz < 0 ? 0.16 : -0.16)),
      color: "#ff3b2a",
      mode: 3,
      phase: R(),
    });
    colliders.push({ x: px, y: 1.5, z: pz, w: 0.4, h: 3, d: 0.4 });
  }

  // street lamps: tall pole, arm, glowing head, light cone to the ground
  const lamp = (x: number, z: number, armDir: [number, number], color: string) => {
    body.add(CYL, [x, 3.4, z], metal, [0, 0, 0], [0.1, 6.8, 0.1]);
    const hx = x + armDir[0] * 1.4;
    const hz = z + armDir[1] * 1.4;
    body.box((x + hx) / 2, 6.75, (z + hz) / 2, Math.abs(hx - x) + 0.1, 0.1, Math.abs(hz - z) + 0.1, metal);
    body.box(hx, 6.6, hz, 0.7, 0.18, 0.4, dark);
    glowB.box(hx, 6.49, hz, 0.6, 0.04, 0.3, glow(color, 4));
    cones.push({ x: hx, z: hz, top: 6.45, r: 3.0, color });
    lampLights.push({ color, pos: new THREE.Vector3(hx, 6.0, hz) });
    if (Math.abs(x) <= WALK.maxX && z >= WALK.minZ && z <= WALK.maxZ)
      colliders.push({ x, y: 1.5, z, w: 0.3, h: 3, d: 0.3 });
  };
  // arms point at the east-west street: sideways arms put the heads in front of HALFNOTE / NOODLE
  lamp(-15.8, -9.6, [0, 1], "#ffe2b0");
  lamp(15.8, -9.6, [0, 1], "#bfe8ff");
  lamp(-15.8, 15.5, [1, 0], "#bfe8ff");
  lamp(15.8, 15.5, [-1, 0], "#ffe2b0");
  for (const z of [-34, -48, 30, 44]) {
    lamp(7.6, z, [-1, 0], R() < 0.5 ? "#ffd39a" : "#a9d8ff");
    lamp(-7.6, z + 7, [1, 0], R() < 0.5 ? "#ffd39a" : "#a9d8ff");
  }
  for (const x of [30, 46, -30, -46]) lamp(x, x > 0 ? -6.6 : 6.6, [0, x > 0 ? 1 : -1], "#ffd39a");

  // vending machines against the facades (collidable cover near the edges)
  const vend = (x: number, z: number, yaw: number, color: string) => {
    const fwd = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    body.box(x, 0.95, z, 1.0, 1.9, 0.8, new THREE.Color("#1d1b24"), yaw);
    const f = fwd.clone().multiplyScalar(0.41);
    glowB.add(
      new THREE.BoxGeometry(1, 1, 1),
      [x + f.x, 1.2, z + f.z],
      glow(color, 1.6),
      [0, yaw, 0],
      [0.82, 1.1, 0.02],
    );
    glowB.add(
      new THREE.BoxGeometry(1, 1, 1),
      [x + f.x * 1.02, 1.86, z + f.z * 1.02],
      glow("#ffffff", 2.5),
      [0, yaw, 0],
      [0.82, 0.12, 0.02],
    );
    // product rows
    for (let r = 0; r < 3; r++)
      for (let c = 0; c < 4; c++) {
        const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar(-0.3 + c * 0.2);
        const pc = ["#ff2e88", "#22e5ff", "#ffd400", "#f4f4f8"][(r + c) % 4];
        body.add(
          new THREE.BoxGeometry(1, 1, 1),
          [x + f.x * 1.06 + side.x, 0.85 + r * 0.3, z + f.z * 1.06 + side.z],
          glow(pc, 0.35),
          [0, yaw, 0],
          [0.12, 0.2, 0.04],
        );
      }
    colliders.push({ x, y: 0.95, z, w: 1.0, h: 1.9, d: 0.8, yaw });
  };
  vend(9.4, FACADE.north + 2.5, 0, "#bfefff");
  vend(10.5, FACADE.north + 2.5, 0, "#ffc2e0");
  vend(11.6, FACADE.north + 2.5, 0, "#fff2b0");
  vend(-16.4, -11.5, Math.PI / 2, "#c2ffd8");
  vend(-16.4, -12.6, Math.PI / 2, "#bfefff");
  vend(16.4, 10.5, -Math.PI / 2, "#ffc2e0");

  // parked scooter (Halfnote courier magenta)
  {
    const sx = 13.8;
    const sz = 12.8;
    const yaw = 0.5;
    const rot = (dx: number, dz: number) =>
      [sx + dx * Math.cos(yaw) + dz * Math.sin(yaw), sz - dx * Math.sin(yaw) + dz * Math.cos(yaw)] as const;
    for (const dz of [-0.62, 0.62]) {
      const [wx, wz] = rot(0, dz);
      body.add(CYL, [wx, 0.28, wz], dark, [0, yaw, Math.PI / 2], [0.28, 0.16, 0.28]);
    }
    const [bx, bz] = rot(0, 0);
    body.box(bx, 0.5, bz, 0.42, 0.28, 1.3, new THREE.Color("#3a1428"), yaw);
    body.box(bx, 0.78, bz, 0.4, 0.14, 0.7, new THREE.Color("#140f18"), yaw);
    const [fx, fz] = rot(0, -0.55);
    body.box(fx, 0.85, fz, 0.36, 0.8, 0.2, new THREE.Color("#ff2e88").multiplyScalar(0.35), yaw);
    body.box(fx, 1.28, fz, 0.7, 0.05, 0.05, metal, yaw);
    glowB.box(fx - Math.sin(yaw) * 0.12, 1.05, fz - Math.cos(yaw) * 0.12, 0.18, 0.1, 0.05, glow("#ffffff", 3), yaw);
    const [tx, tz] = rot(0, 0.68);
    glowB.box(tx, 0.62, tz, 0.3, 0.06, 0.04, glow("#ff2030", 3), yaw);
    glowB.box(bx, 0.38, bz, 0.44, 0.03, 1.2, glow("#ff2e88", 2), yaw);
    colliders.push({ x: bx, y: 0.6, z: bz, w: 0.6, h: 1.2, d: 1.5, yaw });
  }

  // parked car behind the south barrier, across the street
  {
    const cx = 2.5;
    const cz = 19.8;
    const paint = new THREE.Color("#1f3346");
    body.box(cx, 0.6, cz, 4.4, 0.7, 1.8, paint);
    body.box(cx + 0.2, 1.2, cz, 2.3, 0.6, 1.6, new THREE.Color("#0c1018"));
    for (const dx of [-1.4, 1.4])
      for (const dz of [-0.85, 0.85])
        body.add(CYL, [cx + dx, 0.34, cz + dz], dark, [Math.PI / 2, 0, 0], [0.34, 0.25, 0.34]);
    glowB.box(cx - 2.21, 0.7, cz - 0.6, 0.03, 0.12, 0.35, glow("#ff1e2e", 3));
    glowB.box(cx - 2.21, 0.7, cz + 0.6, 0.03, 0.12, 0.35, glow("#ff1e2e", 3));
    glowB.box(cx + 2.21, 0.72, cz - 0.6, 0.03, 0.14, 0.4, glow("#f6f2ff", 3));
    glowB.box(cx + 2.21, 0.72, cz + 0.6, 0.03, 0.14, 0.4, glow("#f6f2ff", 3));
  }

  // barricades: jersey barriers (east, south), sawhorses (west), each with warning beacons
  const jersey = (x: number, z: number, along: "x" | "z") => {
    const w = along === "x" ? 2.0 : 0.6;
    const d = along === "x" ? 0.6 : 2.0;
    body.box(x, 0.42, z, w, 0.84, d, new THREE.Color("#5a5660"));
    for (let i = 0; i < 4; i++) {
      const o = -0.75 + i * 0.5;
      body.box(
        along === "x" ? x + o : x,
        0.88,
        along === "x" ? z : z + o,
        along === "x" ? 0.25 : 0.62,
        0.08,
        along === "x" ? 0.62 : 0.25,
        i % 2 ? dark : yellow,
      );
    }
    colliders.push({ x, y: 0.5, z, w, h: 1.0, d });
  };
  for (let z = -5; z <= 5; z += 2.5) jersey(16.6, z, "z");
  blinkers.push({ pos: new THREE.Vector3(16.6, 1.05, -5), color: "#ffb000", mode: 2, phase: 0 });
  blinkers.push({ pos: new THREE.Vector3(16.6, 1.05, 5), color: "#ffb000", mode: 2, phase: 0.5 });
  for (let x = -6; x <= 6; x += 3) jersey(x, 16.6, "x");
  blinkers.push({ pos: new THREE.Vector3(-6, 1.05, 16.6), color: "#ff2e88", mode: 2, phase: 0.25 });
  blinkers.push({ pos: new THREE.Vector3(6, 1.05, 16.6), color: "#ff2e88", mode: 2, phase: 0.75 });
  for (let z = -5; z <= 5; z += 2.5) {
    // sawhorse: two legs and a striped rail
    body.box(-16.6, 0.5, z - 0.8, 0.08, 1.0, 0.5, metal);
    body.box(-16.6, 0.5, z + 0.8, 0.08, 1.0, 0.5, metal);
    for (let i = 0; i < 5; i++)
      body.box(
        -16.6,
        0.95,
        z - 0.8 + i * 0.4,
        0.06,
        0.22,
        0.4,
        i % 2 ? new THREE.Color("#f4f4f8") : new THREE.Color("#c0154f"),
      );
    colliders.push({ x: -16.6, y: 0.5, z, w: 0.4, h: 1.0, d: 2.0 });
  }
  blinkers.push({ pos: new THREE.Vector3(-16.6, 1.15, 0), color: "#ff2e88", mode: 2, phase: 0.1 });

  // debris + cones under the billboard pillars (the boss path |x| < 4 stays clear)
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const x = s * (5 + R() * 3.5);
      const z = BILLBOARD.z + 2.2 + R() * 2.2;
      const sz = 0.15 + R() * 0.35;
      body.add(
        ICO,
        [x, sz * 0.5, z],
        new THREE.Color("#18161f"),
        [R() * 3, R() * 3, R() * 3],
        [sz * 1.6, sz, sz * 1.3],
      );
    }
    for (let i = 0; i < 3; i++) {
      const x = s * (4.6 + i * 1.1);
      const z = BILLBOARD.z + 3.1 + (i % 2) * 0.6;
      body.add(new THREE.ConeGeometry(0.22, 0.7, 8), [x, 0.35, z], new THREE.Color("#ff5a1f"), [0, 0, 0], [1, 1, 1]);
      body.box(x, 0.03, z, 0.5, 0.06, 0.5, dark);
      glowB.add(new THREE.CylinderGeometry(0.13, 0.17, 0.08, 8), [x, 0.42, z], glow("#f4f4f8", 0.8));
    }
    // fallen screen panel shard leaning on the pillar
    body.add(
      new THREE.BoxGeometry(1, 1, 1),
      [s * 7.4, 0.9, BILLBOARD.z + 1.8],
      new THREE.Color("#0b0a10"),
      [0.25, s * 0.4, s * 0.35],
      [2.2, 1.6, 0.08],
    );
    colliders.push({ x: s * 7.4, y: 0.9, z: BILLBOARD.z + 1.8, w: 2.2, h: 1.8, d: 0.6, yaw: s * 0.4 });
  }

  // trash bags and crates in the plaza corners
  for (const [cx, cz] of [
    [15.6, -18],
    [-15.4, -18.2],
    [-15.8, 16.2],
    [15.9, 16.4],
  ]) {
    for (let i = 0; i < 5; i++) {
      const s = 0.35 + R() * 0.25;
      body.add(
        ICO,
        [cx + (R() - 0.5) * 1.6, s * 0.7, cz + (R() - 0.5) * 1.0],
        new THREE.Color("#0f0e14"),
        [R(), R() * 3, R()],
        [s, s * 0.8, s],
      );
    }
    body.box(cx + 0.9, 0.35, cz - 0.2, 0.7, 0.7, 0.7, new THREE.Color("#3a2c22"), R());
    colliders.push({ x: cx, y: 0.5, z: cz, w: 2.2, h: 1.0, d: 1.4 });
  }

  // hanging cables across the plaza (catenaries), two strung with bulbs
  const cableB: THREE.BufferGeometry[] = [];
  const cable = (a: THREE.Vector3, b: THREE.Vector3, sag: number, bulbs?: string) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 16; i++) {
      const t = i / 16;
      pts.push(new THREE.Vector3().lerpVectors(a, b, t).add(new THREE.Vector3(0, -sag * 4 * t * (1 - t), 0)));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    cableB.push(new THREE.TubeGeometry(curve, 24, 0.035, 4, false));
    if (bulbs)
      for (let i = 1; i < 20; i++)
        glowB.box(
          ...curve
            .getPointAt(i / 20)
            .add(new THREE.Vector3(0, -0.1, 0))
            .toArray(),
          0.12,
          0.16,
          0.12,
          glow(i % 3 ? bulbs : "#ff2e88", 3),
        );
  };
  const N = FACADE.north;
  const S = FACADE.south;
  const E = FACADE.east;
  const W = FACADE.west;
  cable(new THREE.Vector3(W, 11, -9), new THREE.Vector3(E, 12, -11), 2.6, "#ffcf8a");
  cable(new THREE.Vector3(W, 12.5, 8), new THREE.Vector3(E, 11.5, 6), 2.4, "#ffcf8a");
  for (let i = 0; i < 9; i++) {
    const a = new THREE.Vector3(W, 8 + R() * 6, -20 + R() * 38);
    const b = new THREE.Vector3(E, 8 + R() * 6, -20 + R() * 38);
    cable(a, b, 1.5 + R() * 2.5);
  }
  for (let i = 0; i < 6; i++) {
    const x = -25 + R() * 50;
    cable(new THREE.Vector3(x, 9 + R() * 5, N), new THREE.Vector3(x + (R() - 0.5) * 16, 9 + R() * 5, S), 3 + R() * 2);
  }
  // cables from the gantry truss to the facades either side
  for (const s of [-1, 1])
    for (let i = 0; i < 3; i++)
      cable(
        new THREE.Vector3(s * (BILLBOARD.w / 2 + 0.6), BILLBOARD.y + BILLBOARD.h + 0.8, BILLBOARD.z - 0.3),
        new THREE.Vector3(s * (10 + i * 3), 11.2 + i * 1.2, N + 0.2), // above the signs
        0.6 + i * 0.4,
      );
  const cableColor = new THREE.Color("#07060b");
  for (const g of cableB) {
    body.addMatrix(g, new THREE.Matrix4(), cableColor);
    g.dispose();
  }

  // animated lamps: one InstancedMesh, colour per frame
  const lampGeo = new THREE.SphereGeometry(0.13, 10, 8);
  const lampMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, blinkers.length);
  lamps.name = "blink_lamps";
  const m = new THREE.Matrix4();
  blinkers.forEach((b, i) => {
    lamps.setMatrixAt(i, m.makeTranslation(b.pos.x, b.pos.y, b.pos.z));
    lamps.setColorAt(i, new THREE.Color(0));
  });
  lamps.computeBoundingSphere();
  lamps.layers.enable(REFLECT_LAYER);

  // light cones: one additive mesh, alpha fades to the floor and at the silhouette
  const coneGeos: THREE.BufferGeometry[] = [];
  for (const c of cones) {
    if (c.r <= 0) continue;
    const g = new THREE.CylinderGeometry(0.25, c.r, c.top, 20, 1, true);
    g.translate(c.x, c.top / 2, c.z);
    const col = new THREE.Color(c.color);
    const n = g.attributes.position.count;
    const arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([col.r, col.g, col.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    g.deleteAttribute("normal");
    coneGeos.push(g.toNonIndexed());
    g.dispose();
  }
  const coneGeo = new THREE.BufferGeometry();
  {
    const total = coneGeos.reduce((s, g) => s + g.attributes.position.count, 0);
    const P = new Float32Array(total * 3);
    const C = new Float32Array(total * 3);
    const U = new Float32Array(total * 2);
    let o = 0;
    for (const g of coneGeos) {
      P.set(g.attributes.position.array as Float32Array, o * 3);
      C.set(g.attributes.color.array as Float32Array, o * 3);
      U.set(g.attributes.uv.array as Float32Array, o * 2);
      o += g.attributes.position.count;
      g.dispose();
    }
    coneGeo.setAttribute("position", new THREE.BufferAttribute(P, 3));
    coneGeo.setAttribute("color", new THREE.BufferAttribute(C, 3));
    coneGeo.setAttribute("uv", new THREE.BufferAttribute(U, 2));
    coneGeo.computeVertexNormals();
    coneGeo.computeBoundingSphere();
  }
  const coneMat = additive({
    uniforms: { uTime: { value: 0 }, uLevel: { value: 1 }, ...fogUniforms(scene) },
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
attribute vec3 color; varying vec3 vColor; varying float vV; varying float vDepth; varying vec3 vN; varying vec3 vView;
void main() { vColor = color; vV = uv.y; vec4 mv = modelViewMatrix * vec4(position, 1.0); vDepth = -mv.z;
  vN = normalize(normalMatrix * normal); vView = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `
varying vec3 vColor; varying float vV; varying float vDepth; varying vec3 vN; varying vec3 vView; uniform float uTime; uniform float uLevel;
${FOG_GLSL}
void main() {
  float edge = pow(abs(dot(normalize(vN), normalize(vView))), 1.5);
  float a = pow(vV, 1.6) * edge * 0.11 * smoothstep(0.0, 0.12, vV + 0.02);
  gl_FragColor = vec4(vColor * a * uLevel * fogFade(vDepth), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const coneMesh = new THREE.Mesh(coneGeo, coneMat);
  coneMesh.name = "light_cones";
  coneMesh.renderOrder = 3;

  const group = new THREE.Group();
  group.name = "props";
  group.add(lamps, coneMesh);
  const tmp = new THREE.Color();
  return {
    group,
    colliders,
    lampLights,
    setLampLevel(k) {
      coneMat.uniforms.uLevel.value = k;
    },
    update(time) {
      coneMat.uniforms.uTime.value = time;
      blinkers.forEach((b, i) => {
        let k = 0;
        if (b.mode === 0)
          k = Math.sin(time * Math.PI * 1.1) > 0 ? 3.5 : 0.05; // amber blink, malfunction
        else if (b.mode === 1) k = 0.04;
        else if (b.mode === 2) k = (time * 1.4 + b.phase) % 1 < 0.18 ? 5 : 0.05;
        else k = (time * 0.5 + b.phase) % 1 < 0.5 ? 2.5 : 0.6;
        // the dead channel glitches the red lamps now and then
        if (b.mode === 1 && b.color === "#ff2a2a" && Math.sin(time * 0.7 + i) > 0.985) k = 3;
        lamps.setColorAt(i, tmp.set(b.color).multiplyScalar(k));
      });
      if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
    },
    dispose() {
      lampGeo.dispose();
      lampMat.dispose();
      lamps.dispose();
      coneGeo.dispose();
      coneMat.dispose();
    },
  };
}
