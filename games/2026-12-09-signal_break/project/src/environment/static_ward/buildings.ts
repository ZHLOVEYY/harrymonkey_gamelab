import * as THREE from "three";
import { FACADE } from "./layout.ts";
import { additive, GeoBuilder, glow, REFLECT_LAYER, rng } from "./util.ts";

/**
 * The blocks around the crossroads, all procedural: one merged vertex-colour mesh for the
 * bodies (ledges, awnings, AC units, roof clutter, fire escapes), one merged emissive mesh for
 * shop fronts and neon edge strips, and one InstancedMesh of window quads with per-window
 * colour (most dark, some warm, a few TV-blue / magenta). Three draw calls for every building.
 */

interface Run {
  /** Facade line: x = fixed (axis "z") or z = fixed (axis "x"); the run goes from → to along axis. */
  axis: "x" | "z";
  fixed: number;
  from: number;
  to: number;
  /** Facade normal (points at the street). */
  normal: [number, number];
  /** Floors range; plaza-facing blocks are 4–8 stories (contract). */
  floors: [number, number];
}

const F = FACADE;
const RUNS: Run[] = [
  // around the plaza
  { axis: "x", fixed: F.north, from: -29, to: -8, normal: [0, 1], floors: [5, 8] },
  { axis: "x", fixed: F.north, from: 8, to: 29, normal: [0, 1], floors: [5, 8] },
  { axis: "x", fixed: F.south, from: -29, to: -8, normal: [0, -1], floors: [4, 7] },
  { axis: "x", fixed: F.south, from: 8, to: 29, normal: [0, -1], floors: [4, 7] },
  { axis: "z", fixed: F.east, from: -21, to: -7, normal: [-1, 0], floors: [5, 8] },
  { axis: "z", fixed: F.east, from: 7, to: 19, normal: [-1, 0], floors: [4, 7] },
  { axis: "z", fixed: F.west, from: -21, to: -7, normal: [1, 0], floors: [5, 8] },
  { axis: "z", fixed: F.west, from: 7, to: 19, normal: [1, 0], floors: [4, 7] },
  // down the four streets, into the fog
  { axis: "z", fixed: 8, from: -72, to: -31, normal: [-1, 0], floors: [3, 10] },
  { axis: "z", fixed: -8, from: -72, to: -31, normal: [1, 0], floors: [3, 10] },
  { axis: "z", fixed: 8, from: 29, to: 72, normal: [-1, 0], floors: [3, 9] },
  { axis: "z", fixed: -8, from: 29, to: 72, normal: [1, 0], floors: [3, 9] },
  { axis: "x", fixed: -7, from: 29, to: 72, normal: [0, 1], floors: [3, 10] },
  { axis: "x", fixed: 7, from: 29, to: 72, normal: [0, -1], floors: [3, 9] },
  { axis: "x", fixed: -7, from: -72, to: -29, normal: [0, 1], floors: [3, 10] },
  { axis: "x", fixed: 7, from: -72, to: -29, normal: [0, -1], floors: [3, 9] },
];

const WALLS = ["#1c1a26", "#221e2c", "#2a2433", "#181722", "#26222b", "#1f2230"];
const SHOP = ["#ffb46b", "#7ee8ff", "#ff7ab8", "#c9ff8a", "#ffe08a", "#a58bff"];
const NEON = ["#ff2e88", "#22e5ff", "#ffd400", "#a855ff"];

export interface Buildings {
  group: THREE.Group;
  /** Window instances that flicker like TVs (index, base colour). */
  update(time: number): void;
  /** Story: seconds since the signal was restored (< 0 none); dark windows near the ripple's
   *  path light up warm as it passes (delay = distance from `origin` / speed). */
  setRestore(t: number, origin: THREE.Vector2, speed: number): void;
  dispose(): void;
}

export function createBuildings(): Buildings {
  const R = rng(1208);
  const body = new GeoBuilder();
  const glowB = new GeoBuilder();
  // kind 0 = window, 1 = shop front (patterned differently in the shader); seed picks blinds etc.
  const windows: { m: THREE.Matrix4; c: THREE.Color; tv: boolean; kind: number; seed: number }[] = [];
  const M = new THREE.Matrix4();
  const L = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();

  // local frame per building: x along the facade, +z out of it (facade at z = 0), y up
  const lbox = (b: GeoBuilder, x: number, y: number, z: number, w: number, h: number, d: number, c: THREE.Color) => {
    L.compose(p.set(x, y, z), q.identity(), s.set(w, h, d));
    b.addMatrix(UNIT, new THREE.Matrix4().multiplyMatrices(M, L), c);
  };

  for (const run of RUNS) {
    const yaw = Math.atan2(run.normal[0], run.normal[1]);
    const dir = Math.sign(run.to - run.from);
    let at = run.from;
    while (Math.abs(run.to - at) > 3) {
      const w = Math.min(Math.abs(run.to - at), 6 + R() * 7);
      const mid = at + (dir * w) / 2;
      at += dir * w;
      const floors = run.floors[0] + Math.floor(R() * (run.floors[1] - run.floors[0] + 1));
      const H = 4.2 + (floors - 1) * 3.2 + 0.4;
      const D = 10 + R() * 4;
      const wx = run.axis === "x" ? mid : run.fixed;
      const wz = run.axis === "x" ? run.fixed : mid;
      M.compose(p.set(wx, 0, wz), q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), one);
      const wall = new THREE.Color(WALLS[Math.floor(R() * WALLS.length)]).multiplyScalar(0.8 + R() * 0.4);
      const dark = wall.clone().multiplyScalar(0.6);
      const trim = wall.clone().multiplyScalar(1.35);
      const ww = w - 0.15; // small gap between neighbours reads as separate buildings
      lbox(body, 0, H / 2, -D / 2, ww, H, D, wall);
      // parapet + roof clutter
      lbox(body, 0, H + 0.35, -D / 2, ww + 0.2, 0.7, D + 0.2, trim);
      if (R() < 0.6) lbox(body, (R() - 0.5) * ww * 0.5, H + 1.2, -D * 0.6, 1.6, 1.6, 1.6, dark);
      if (R() < 0.5) lbox(body, (R() - 0.5) * ww * 0.6, H + 2.5, -D * 0.4, 0.12, 5, 0.12, dark);
      if (R() < 0.4) {
        // water tank on legs
        const tx = (R() - 0.5) * ww * 0.4;
        lbox(body, tx, H + 1.0, -D * 0.5, 2.2, 0.15, 2.2, dark);
        const tank = new THREE.CylinderGeometry(1.0, 1.0, 2.2, 10);
        L.compose(p.set(tx, H + 2.3, -D * 0.5), q.identity(), one);
        body.addMatrix(tank, new THREE.Matrix4().multiplyMatrices(M, L), trim);
        tank.dispose();
      }
      // ground floor: shop window glow, mullions, awning, dark base
      const shop = new THREE.Color(SHOP[Math.floor(R() * SHOP.length)]);
      const shopW = ww * (0.55 + R() * 0.3);
      const lit = R() < 0.8;
      L.compose(p.set(0, 1.8, 0.03), q.identity(), s.set(shopW, 2.6, 1));
      windows.push({
        m: new THREE.Matrix4().multiplyMatrices(M, L),
        c: shop.clone().multiplyScalar(lit ? 0.7 + R() * 0.9 : 0.06),
        tv: false,
        kind: 1,
        seed: R(),
      });
      for (let m = -shopW / 2; m <= shopW / 2 + 0.01; m += shopW / Math.max(2, Math.round(shopW / 1.6)))
        lbox(body, m, 1.8, 0.08, 0.1, 2.7, 0.1, dark);
      lbox(body, 0, 0.25, 0.05, ww, 0.5, 0.1, dark);
      if (R() < 0.65) {
        const awn = new THREE.Color(NEON[Math.floor(R() * NEON.length)]).multiplyScalar(0.18);
        lbox(body, 0, 3.55, 0.6, shopW + 0.6, 0.18, 1.2, awn);
        lbox(glowB, 0, 3.45, 1.2, shopW + 0.6, 0.06, 0.06, glow(NEON[Math.floor(R() * NEON.length)], 2.2));
      }
      // floor ledges
      for (let f = 1; f < floors; f++) lbox(body, 0, 4.2 + (f - 1) * 3.2 - 0.1, 0.12, ww, 0.18, 0.25, trim);
      // windows
      const cols = Math.max(1, Math.floor((ww - 1) / 1.9));
      const cw = (ww - 1) / cols;
      const fireEscape = R() < 0.3 && floors > 3;
      const feX = (R() < 0.5 ? -1 : 1) * (ww / 2 - 1.6);
      for (let f = 1; f < floors; f++) {
        const y = 4.2 + (f - 1) * 3.2 + 1.5;
        for (let cIdx = 0; cIdx < cols; cIdx++) {
          const x = -ww / 2 + 0.5 + cw * (cIdx + 0.5);
          const roll = R();
          let c: THREE.Color;
          let tv = false;
          if (roll < 0.22) c = glow("#ffb36b", 0.9 + R() * 0.9);
          else if (roll < 0.29) c = glow("#a9dcff", 0.8 + R() * 0.6);
          else if (roll < 0.33) {
            c = glow(R() < 0.5 ? "#22e5ff" : "#ff2e88", 1.2);
            tv = true;
          } else c = glow("#1d2033", 0.6 + R() * 0.6);
          L.compose(p.set(x, y, 0.03), q.identity(), s.set(Math.min(1.2, cw * 0.7), 1.55, 1));
          windows.push({ m: new THREE.Matrix4().multiplyMatrices(M, L), c, tv, kind: 0, seed: R() });
          if (R() < 0.12) lbox(body, x, y - 1.0, 0.3, 0.8, 0.5, 0.5, trim); // AC unit
        }
        if (fireEscape) {
          lbox(body, feX, y - 1.35, 0.7, 2.6, 0.08, 1.2, dark);
          lbox(body, feX, y - 0.85, 1.28, 2.6, 0.05, 0.05, dark);
          lbox(body, feX + (f % 2 ? 0.5 : -0.5), y - 2.9, 0.7, 0.08, 3.1, 0.6, dark);
        }
      }
      // neon edge strip on some corners
      if (R() < 0.35) {
        const side = R() < 0.5 ? -1 : 1;
        lbox(
          glowB,
          (side * ww) / 2,
          4.2 + (H - 4.2) / 2,
          0.05,
          0.08,
          H - 4.4,
          0.08,
          glow(NEON[Math.floor(R() * NEON.length)], 2.6),
        );
      }
    }
  }

  // far skyline: towers beyond the fog read as dark silhouettes on the glowing horizon; red
  // aviation lights on top punch through the fog (their own shader, half fog)
  const beacons: number[] = [];
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + R() * 0.2;
    const dist = 95 + R() * 70;
    const tw = 14 + R() * 18;
    const th = 45 + R() * 75;
    const x = Math.sin(a) * dist;
    const z = Math.cos(a) * dist;
    M.identity();
    lbox(body, x, th / 2, z, tw, th, tw, new THREE.Color("#120c1c"));
    if (R() < 0.5) lbox(body, x, th + 4, z, 0.6, 8, 0.6, new THREE.Color("#120c1c"));
    beacons.push(x, th + (R() < 0.5 ? 8.2 : 0.4), z, R());
  }

  const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05 });
  const bodies = new THREE.Mesh(body.build(), bodyMat);
  bodies.name = "buildings";
  bodies.castShadow = true;
  bodies.receiveShadow = true;
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const glows = new THREE.Mesh(glowB.build(), glowMat);
  glows.name = "building_glow";
  glows.layers.enable(REFLECT_LAYER);

  const winGeo = new THREE.PlaneGeometry(1, 1);
  winGeo.setAttribute(
    "aWin",
    new THREE.InstancedBufferAttribute(new Float32Array(windows.flatMap((w) => [w.kind, w.seed])), 2),
  );
  const winMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });
  // procedural interiors: frame + mullion, a ceiling-lamp gradient, blinds / curtains on some
  // windows; shop fronts get shelves and a bright counter line
  winMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec2 aWin; varying vec2 vWin; varying vec2 vQuv;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvWin = aWin; vQuv = uv;");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vWin; varying vec2 vQuv;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec2 u = vQuv; float seed = vWin.y; float k = 1.0;
  if (vWin.x < 0.5) {
    float fr = step(0.07, u.x) * step(u.x, 0.93) * step(0.06, u.y) * step(u.y, 0.94);
    k *= mix(0.12, 1.0, fr) * mix(0.25, 1.0, step(0.035, abs(u.x - 0.5)));
    k *= 0.6 + 0.6 * u.y;
    if (seed > 0.62) k *= 0.55 + 0.45 * step(0.35, fract(u.y * 11.0));
    else if (seed > 0.32) k *= mix(0.35, 1.0, step(0.22, u.x) * step(u.x, 0.78));
    if (seed < 0.12) k *= 0.5 + 0.5 * smoothstep(0.2, 0.6, length(u - vec2(0.3 + seed * 3.0, 0.55)));
  } else {
    k *= 0.35 + 0.9 * pow(u.y, 1.5);
    k *= 0.7 + 0.3 * step(0.12, fract(u.y * 4.0 + seed));
    k += 1.2 * smoothstep(0.03, 0.0, abs(u.y - 0.33)) ;
    k *= 0.8 + 0.2 * step(0.5, fract(u.x * (6.0 + seed * 6.0)));
  }
  diffuseColor.rgb *= k;
}`,
      );
  };
  const win = new THREE.InstancedMesh(winGeo, winMat, windows.length);
  win.name = "windows";
  const tvs: { i: number; c: THREE.Color }[] = [];
  windows.forEach((w, i) => {
    win.setMatrixAt(i, w.m);
    win.setColorAt(i, w.c);
    if (w.tv) tvs.push({ i, c: w.c });
  });
  win.instanceMatrix.needsUpdate = true;
  // "signal restored": about a third of the dark windows near the plaza come on warm
  const wake: { i: number; pos: THREE.Vector3; on: THREE.Color }[] = [];
  const WR = rng(808);
  windows.forEach((w, i) => {
    if (w.kind !== 0 || w.tv || w.c.r > 0.2 || WR() > 0.35) return;
    const pos = new THREE.Vector3().setFromMatrixPosition(w.m);
    if (Math.abs(pos.x) > 40 || Math.abs(pos.z) > 40) return;
    wake.push({ i, pos, on: glow(WR() < 0.75 ? "#ffb36b" : "#ffe2b0", 0.9 + WR() * 0.8) });
  });
  let woke = 0; // how many of `wake` are lit (they are reset all at once)
  win.computeBoundingSphere();
  win.layers.enable(REFLECT_LAYER);

  const beaconGeo = new THREE.BufferGeometry();
  const bp = new Float32Array((beacons.length / 4) * 3);
  const bs = new Float32Array(beacons.length / 4);
  for (let i = 0; i < beacons.length / 4; i++) {
    bp.set(beacons.slice(i * 4, i * 4 + 3), i * 3);
    bs[i] = beacons[i * 4 + 3];
  }
  beaconGeo.setAttribute("position", new THREE.BufferAttribute(bp, 3));
  beaconGeo.setAttribute("aPhase", new THREE.BufferAttribute(bs, 1));
  const beaconMat = additive({
    uniforms: { uTime: { value: 0 }, uPx: { value: window.devicePixelRatio || 1 } },
    vertexShader: /* glsl */ `attribute float aPhase; uniform float uTime; uniform float uPx; varying float vOn;
void main() { vOn = step(0.82, fract(uTime * 0.6 + aPhase)); vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = uPx * 7.0; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `varying float vOn;
void main() { float r = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, 0.0, r);
  gl_FragColor = vec4(vec3(1.0, 0.08, 0.1) * (0.15 + 2.5 * vOn) * a * a, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const beaconPts = new THREE.Points(beaconGeo, beaconMat);
  beaconPts.name = "aviation_lights";

  const group = new THREE.Group();
  group.name = "buildings";
  group.add(bodies, glows, win, beaconPts);
  const tmpC = new THREE.Color();
  return {
    group,
    update(time) {
      beaconMat.uniforms.uTime.value = time;
      // TV windows flicker (a few instance colours, cheap)
      for (const t of tvs) {
        const k = 0.5 + 0.5 * Math.sin(time * (7 + (t.i % 5)) + t.i) * Math.sin(time * 2.3 + t.i * 0.7);
        win.setColorAt(t.i, tmpC.copy(t.c).multiplyScalar(0.4 + k));
      }
      if (win.instanceColor) win.instanceColor.needsUpdate = true;
    },
    setRestore(t, origin, speed) {
      if (t < 0) {
        if (woke === 0) return;
        for (const w of wake) win.setColorAt(w.i, windows[w.i].c);
        woke = 0;
      } else {
        let n = 0;
        for (const w of wake) {
          // each window switches on a beat after the ripple passes it
          const lit = t - Math.hypot(w.pos.x - origin.x, w.pos.z - origin.y) / speed - 0.3 > 0;
          win.setColorAt(w.i, lit ? w.on : windows[w.i].c);
          if (lit) n++;
        }
        if (n === woke && n === wake.length) return;
        woke = n;
      }
      if (win.instanceColor) win.instanceColor.needsUpdate = true;
    },
    dispose() {
      bodies.geometry.dispose();
      glows.geometry.dispose();
      winGeo.dispose();
      bodyMat.dispose();
      glowMat.dispose();
      winMat.dispose();
      beaconGeo.dispose();
      beaconMat.dispose();
      win.dispose();
    },
  };
}

const UNIT = new THREE.BoxGeometry(1, 1, 1);
UNIT.userData.shared = true;
