import * as THREE from "three";
import { BILLBOARD, FACADE } from "./layout.ts";
import { additive, FOG_GLSL, fogUniforms, type GeoBuilder, REFLECT_LAYER } from "./util.ts";

/**
 * Neon signs: every sign is painted once into one canvas atlas (glowing tube text or a lit
 * lightbox) and drawn as quads of ONE additive mesh, so all signs are one draw call (+ one in
 * the reflection). Per-quad attributes pick a flicker pattern. Brand names are invented,
 * kanji-free (contract). Back plates and brackets go into the caller's opaque prop builder.
 */

type Style = "neon" | "box";
type Flicker = 0 | 1 | 2 | 3; // steady hum, rare drop-out, broken buzz, slow blink

interface Sign {
  text: string;
  color: string;
  style: Style;
  /** Centre of the sign face (world). */
  pos: [number, number, number];
  /** Facing yaw (radians, three.js; 0 faces +z). */
  yaw: number;
  /** Letter height in metres. */
  h: number;
  vertical?: boolean;
  /** Blade sign: readable from both sides (faces ±yaw). */
  blade?: boolean;
  /** Blade: unit direction [x, z] from the sign to the wall it hangs from. */
  arm?: [number, number];
  flicker?: Flicker;
  sub?: string;
  intensity?: number;
}

const N = FACADE.north + 0.12;
const E = FACADE.east - 0.12;
const W = FACADE.west + 0.12;
const S = FACADE.south - 0.12;
const PI = Math.PI;

const SIGNS: Sign[] = [
  // north facade, either side of the billboard (what the gameplay camera looks at)
  { text: "KANO NOODLE", color: "#ffd400", style: "box", pos: [-15.2, 4.1, N], yaw: 0, h: 0.95, flicker: 1 },
  { text: "24/7", color: "#22e5ff", style: "neon", pos: [-10.6, 7.4, N], yaw: 0, h: 1.5, flicker: 3 },
  { text: "CH 13", color: "#ff2e88", style: "neon", pos: [-21.5, 6.2, N], yaw: 0, h: 1.1 },
  {
    text: "HALFNOTE",
    sub: "COURIERS · ON THE BEAT",
    color: "#ff2e88",
    style: "neon",
    pos: [14.6, 8.6, N],
    yaw: 0,
    h: 1.6,
    intensity: 2.6,
  },
  { text: "LUCKY 88", color: "#ffd400", style: "neon", pos: [12.4, 4.4, N], yaw: 0, h: 0.85, flicker: 1 },
  { text: "OPEN", color: "#ff3b3b", style: "neon", pos: [17.4, 2.9, N], yaw: 0, h: 0.55, flicker: 2 },
  { text: "SODA·SODA", color: "#22e5ff", style: "box", pos: [23, 4.2, N], yaw: 0, h: 0.7 },
  // blade signs sticking out of the east / west facades: face the camera down the plaza
  {
    text: "HOTEL VOX",
    color: "#22e5ff",
    style: "neon",
    pos: [E - 0.9, 8.2, -12.5],
    yaw: 0,
    h: 0.95,
    vertical: true,
    blade: true,
    arm: [1, 0],
  },
  {
    text: "KARAOKE",
    color: "#ff2e88",
    style: "neon",
    pos: [E - 0.9, 6.8, 11],
    yaw: 0,
    h: 0.85,
    vertical: true,
    blade: true,
    flicker: 1,
    arm: [1, 0],
  },
  {
    text: "NOODLE",
    color: "#ffd400",
    style: "box",
    pos: [W + 0.9, 6.4, -13.5],
    yaw: 0,
    h: 0.85,
    vertical: true,
    blade: true,
    arm: [-1, 0],
  },
  {
    text: "BYTE BAR",
    color: "#a855ff",
    style: "neon",
    pos: [W + 0.9, 7.2, 10.5],
    yaw: 0,
    h: 0.85,
    vertical: true,
    blade: true,
    flicker: 2,
    arm: [-1, 0],
  },
  // flat signs on the east / west / south facades
  { text: "+ PHARMA 24H", color: "#5dff8f", style: "box", pos: [E, 4.0, -16], yaw: -PI / 2, h: 0.7 },
  { text: "ARCADE", color: "#ff2e88", style: "neon", pos: [W, 4.5, -15.5], yaw: PI / 2, h: 0.95, flicker: 3 },
  { text: "CH 03", color: "#22e5ff", style: "neon", pos: [W, 4.4, 14], yaw: PI / 2, h: 0.8 },
  { text: "PAWN·TV·FIX", color: "#ffd400", style: "box", pos: [E, 4.1, 15], yaw: -PI / 2, h: 0.6 },
  { text: "NEW EREBUS TRANSIT", color: "#a9dcff", style: "box", pos: [-14, 4.1, S], yaw: PI, h: 0.6 },
  { text: "MIDNIGHT MART", color: "#22e5ff", style: "neon", pos: [14, 4.4, S], yaw: PI, h: 0.75, flicker: 1 },
  // down the north street, behind the billboard: depth layers into the fog
  {
    text: "MOTEL",
    color: "#ff2e88",
    style: "neon",
    pos: [7.0, 7, -36],
    yaw: 0,
    h: 1.0,
    vertical: true,
    blade: true,
    arm: [1, 0],
  },
  {
    text: "RAMEN",
    color: "#ffd400",
    style: "box",
    pos: [-7.0, 6, -42],
    yaw: 0,
    h: 1.0,
    vertical: true,
    blade: true,
    arm: [-1, 0],
  },
  {
    text: "LIVE",
    color: "#22e5ff",
    style: "neon",
    pos: [7.0, 9, -52],
    yaw: 0,
    h: 1.2,
    vertical: true,
    blade: true,
    flicker: 3,
    arm: [1, 0],
  },
  // down the east / west streets
  {
    text: "DISCO",
    color: "#a855ff",
    style: "neon",
    pos: [34, 6.5, -6.0],
    yaw: PI / 2,
    h: 1.0,
    vertical: true,
    blade: true,
    arm: [0, -1],
  },
  {
    text: "CH 99",
    color: "#ff2e88",
    style: "neon",
    pos: [-36, 7, 6.0],
    yaw: PI / 2,
    h: 1.1,
    vertical: true,
    blade: true,
    arm: [0, 1],
  },
];

const ATLAS = 2048;
const FONT = `900 PXpx "Avenir Next Condensed", "Arial Narrow", Impact, sans-serif`;
const PX_PER_M = 96;

interface Cell {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** "#rrggbb" blended toward white by t (the hot core of a neon tube). */
function mixWhite(hex: string, t: number): string {
  const c = new THREE.Color(hex).lerp(new THREE.Color("#ffffff"), t);
  return `#${c.getHexString()}`;
}

/** Paint one sign into its own canvas; returns it with its size in metres. */
function paintSign(s: Sign): { canvas: HTMLCanvasElement; wm: number; hm: number } {
  const fs = Math.round(s.h * PX_PER_M);
  const pad = Math.round(fs * 0.45);
  const tmp = document.createElement("canvas").getContext("2d")!;
  tmp.font = FONT.replace("PX", String(fs));
  const letters = s.vertical ? [...s.text.replace(/ /g, "")] : [s.text];
  const widths = letters.map((l) => tmp.measureText(l).width);
  const subFs = Math.round(fs * 0.32);
  tmp.font = FONT.replace("PX", String(subFs));
  const subW = s.sub ? tmp.measureText(s.sub).width : 0;
  const tw = Math.max(...widths, subW);
  const lineH = fs * (s.vertical ? 1.05 : 1.0);
  const th = lineH * letters.length + (s.sub ? subFs * 1.4 : 0);
  const c = document.createElement("canvas");
  c.width = Math.ceil(tw + pad * 2);
  c.height = Math.ceil(th + pad * 2);
  const g = c.getContext("2d")!;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const cx = c.width / 2;
  if (s.style === "box") {
    // lightbox: lit panel, dark letters, soft halo
    g.shadowColor = s.color;
    g.shadowBlur = pad * 0.8;
    g.fillStyle = s.color;
    const r = fs * 0.12;
    const x0 = pad * 0.45;
    const y0 = pad * 0.45;
    g.beginPath();
    g.roundRect(x0, y0, c.width - x0 * 2, c.height - y0 * 2, r);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = "rgba(255,255,255,0.35)";
    g.fillRect(x0 + r, y0 + r * 0.5, c.width - (x0 + r) * 2, fs * 0.08);
    g.fillStyle = "#120d18";
  }
  letters.forEach((l, i) => {
    const y = pad + lineH * (i + 0.5);
    g.font = FONT.replace("PX", String(fs));
    if (s.style === "neon") {
      // filled glyphs read cleaner than stroked outlines (a heavy font's outline is a double
      // line): wide halo, tight halo, then a whitened core
      g.fillStyle = s.color;
      g.shadowColor = s.color;
      for (const blur of [fs * 0.55, fs * 0.2]) {
        g.shadowBlur = blur;
        g.fillText(l, cx, y);
      }
      g.shadowBlur = fs * 0.05;
      g.shadowColor = "#ffffff";
      g.fillStyle = mixWhite(s.color, 0.55);
      g.fillText(l, cx, y);
      g.shadowBlur = 0;
    } else g.fillText(l, cx, y);
  });
  if (s.sub) {
    g.font = FONT.replace("PX", String(subFs));
    g.shadowColor = s.color;
    g.shadowBlur = subFs * 0.6;
    g.fillStyle = s.style === "neon" ? s.color : "#120d18";
    g.fillText(s.sub, cx, pad + lineH * letters.length + subFs * 0.8);
  }
  return { canvas: c, wm: c.width / PX_PER_M, hm: c.height / PX_PER_M };
}

export interface Signs {
  mesh: THREE.Mesh;
  /** Light colour + world position of the brightest signs (for point lights). */
  lights: { color: string; pos: THREE.Vector3 }[];
  update(time: number): void;
  /** Story beats: `grip` 0..1 the Dead Channel's sick magenta / green cast; `restore` seconds
   *  since the signal came back (< 0: not yet) — the warm ripple runs out from the billboard. */
  setStory(grip: number, restore: number): void;
  dispose(): void;
}

/** Speed (m/s) of the "signal restored" ripple, from the billboard outward. Shared with the
 *  windows and point lights so everything along the street comes back in the same wave. */
export const RESTORE_SPEED = 13;
/** How long a sign flickers before it holds its warm colour. */
export const RESTORE_FLICKER = 0.45;

export function createSigns(scene: THREE.Scene, plates: GeoBuilder): Signs {
  const atlas = document.createElement("canvas");
  atlas.width = atlas.height = ATLAS;
  const ag = atlas.getContext("2d")!;
  // shelf packer
  let sx = 0;
  let sy = 0;
  let shelf = 0;
  const painted = SIGNS.map((s) => {
    let p = paintSign(s);
    const scale = Math.min(1, (ATLAS - 4) / p.canvas.width, ATLAS / 3 / p.canvas.height);
    let cw = Math.floor(p.canvas.width * scale);
    let ch = Math.floor(p.canvas.height * scale);
    if (sx + cw > ATLAS) {
      sx = 0;
      sy += shelf + 2;
      shelf = 0;
    }
    if (sy + ch > ATLAS) {
      // out of room: shrink (never expected with this list)
      cw = Math.floor(cw / 2);
      ch = Math.floor(ch / 2);
    }
    ag.drawImage(p.canvas, sx, sy, cw, ch);
    const cell: Cell = { x: sx, y: sy, w: cw, h: ch };
    sx += cw + 2;
    shelf = Math.max(shelf, ch);
    const out = { sign: s, cell, wm: p.wm, hm: p.hm };
    p = null as never;
    return out;
  });

  const pos: number[] = [];
  const uv: number[] = [];
  const flick: number[] = [];
  const idx: number[] = [];
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const v = new THREE.Vector3();
  const lights: Signs["lights"] = [];
  painted.forEach(({ sign, cell, wm, hm }, i) => {
    const faces = sign.blade ? [sign.yaw, sign.yaw + PI] : [sign.yaw];
    const u0 = cell.x / ATLAS;
    const u1 = (cell.x + cell.w) / ATLAS;
    const v0 = 1 - (cell.y + cell.h) / ATLAS;
    const v1 = 1 - cell.y / ATLAS;
    for (const yaw of faces) {
      // blade faces sit 4 cm apart so the plate between them hides the back
      const off = sign.blade ? 0.05 : 0.0;
      m.compose(
        new THREE.Vector3(...sign.pos),
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
        new THREE.Vector3(1, 1, 1),
      );
      const base = pos.length / 3;
      for (const [x, y, uu, vv] of [
        [-wm / 2, -hm / 2, u0, v0],
        [wm / 2, -hm / 2, u1, v0],
        [wm / 2, hm / 2, u1, v1],
        [-wm / 2, hm / 2, u0, v1],
      ]) {
        v.set(x, y, off).applyMatrix4(m);
        pos.push(v.x, v.y, v.z);
        uv.push(uu, vv);
        flick.push(i * 1.618, sign.flicker ?? 0, sign.intensity ?? 2.4);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    // dark back plate / blade body + bracket
    const plate = new THREE.Color("#0d0b12");
    const yawQ = q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), sign.yaw);
    const back = new THREE.Vector3(0, 0, sign.blade ? 0 : -0.06)
      .applyQuaternion(yawQ)
      .add(new THREE.Vector3(...sign.pos));
    if (sign.blade || sign.style === "box")
      plates.add(PLATE, back.toArray(), plate, [0, sign.yaw, 0], [wm * 0.92, hm * 0.92, sign.blade ? 0.08 : 0.1]);
    if (sign.blade) {
      // arm back to the wall (+-x of the blade = toward the facade it hangs from)
      const [ax, az] = sign.arm ?? [1, 0];
      const reach = wm / 2 + 0.3;
      const size: [number, number, number] = [ax ? 0.6 : 0.08, 0.08, az ? 0.6 : 0.08];
      for (const dy of [hm * 0.35, -hm * 0.35])
        plates.add(
          PLATE,
          [sign.pos[0] + ax * reach, sign.pos[1] + dy, sign.pos[2] + az * reach],
          plate,
          [0, 0, 0],
          size,
        );
    }
    if ((sign.intensity ?? 2.4) >= 2.4 && sign.h >= 0.85 && Math.abs(sign.pos[2]) < 30 && Math.abs(sign.pos[0]) < 30)
      lights.push({
        color: sign.color,
        pos: new THREE.Vector3(0, 0, 1.6).applyQuaternion(yawQ).add(new THREE.Vector3(...sign.pos)),
      });
  });

  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute("aFlick", new THREE.Float32BufferAttribute(flick, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere();

  const tex = new THREE.CanvasTexture(atlas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const mat = additive({
    uniforms: {
      uMap: { value: tex },
      uTime: { value: 0 },
      uGrip: { value: 0 },
      uRestore: { value: -1 },
      uOrigin: { value: new THREE.Vector2(0, BILLBOARD.z) },
      ...fogUniforms(scene),
    },
    vertexShader: /* glsl */ `
attribute vec3 aFlick; uniform vec2 uOrigin; varying vec2 vUv; varying vec3 vFlick; varying float vDepth; varying float vDist;
void main() { vUv = uv; vFlick = aFlick; vDist = distance((modelMatrix * vec4(position, 1.0)).xz, uOrigin);
  vec4 mv = modelViewMatrix * vec4(position, 1.0); vDepth = -mv.z; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `
uniform sampler2D uMap; uniform float uTime; uniform float uGrip; uniform float uRestore;
varying vec2 vUv; varying vec3 vFlick; varying float vDepth; varying float vDist;
${FOG_GLSL}
float hash(float n) { return fract(sin(n) * 43758.5453); }
float flicker(float seed, float mode) {
  float t = uTime;
  float hum = 0.94 + 0.06 * sin(t * 50.0 + seed * 9.0);
  if (mode < 0.5) return hum;
  if (mode < 1.5) { float s = floor(t * 12.0 + seed * 31.0); return hash(s) > 0.985 ? 0.15 : hum; }
  if (mode < 2.5) { float s = floor(t * 18.0 + seed); float b = step(0.55, hash(s)) * step(0.5, fract(t * 0.23 + seed)); return mix(hum, 0.08 + 0.3 * hash(s + 1.0), b); }
  return 0.25 + 0.75 * step(0.32, fract(t * 0.7 + seed));
}
void main() {
  vec4 c = texture2D(uMap, vUv);
  vec3 col = c.rgb * c.a * vFlick.z * flicker(vFlick.x, vFlick.y);
  // the ripple: 0 still gripped, flickers for ${RESTORE_FLICKER} s as the wave passes, then 1
  float local = uRestore < 0.0 ? -1.0 : uRestore - vDist / ${RESTORE_SPEED.toFixed(1)};
  float back = step(${RESTORE_FLICKER}, local);
  float stutter = step(0.0, local) * (1.0 - back);
  float grip = uGrip * (1.0 - step(0.0, local));
  // Dead Channel's grip: drained to a sick magenta or green and dimmed, with a weak buzz
  float lum = dot(col, vec3(0.3, 0.59, 0.11));
  vec3 sick = lum * mix(vec3(1.15, 0.22, 0.95), vec3(0.35, 1.15, 0.3), step(0.5, fract(vFlick.x * 0.37)));
  // plus a rare drop-out, as if the channel tugs the power now and then
  float tug = step(0.97, hash(floor(uTime * 9.0) + vFlick.x * 3.0));
  col = mix(col, sick * (0.58 + 0.12 * sin(uTime * 23.0 + vFlick.x * 5.0)) * (1.0 - 0.8 * tug), grip);
  // the wave: off / on stutter, then the natural colour, a touch warmer and a short pop
  col *= mix(1.0, step(0.5, hash(floor(uTime * 22.0) + vFlick.x * 7.0)) * 1.4, stutter);
  col = mix(col, col * vec3(1.12, 0.98, 0.82) * (1.0 + 0.6 * exp(-(local - ${RESTORE_FLICKER}) * 4.0)), back);
  col *= fogFade(vDepth);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "neon_signs";
  mesh.layers.enable(REFLECT_LAYER);
  mesh.renderOrder = 2;
  return {
    mesh,
    lights,
    update(time) {
      mat.uniforms.uTime.value = time;
    },
    setStory(grip, restore) {
      mat.uniforms.uGrip.value = grip;
      mat.uniforms.uRestore.value = restore;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      tex.dispose();
    },
  };
}

const PLATE = new THREE.BoxGeometry(1, 1, 1);
PLATE.userData.shared = true;
