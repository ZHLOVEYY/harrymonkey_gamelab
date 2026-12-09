import * as THREE from "three";
import { BILLBOARD } from "./layout.ts";
import { FOG_GLSL, fogUniforms, GeoBuilder, glow, REFLECT_LAYER, rng } from "./util.ts";

/**
 * The Dead Channel billboard: a giant, cracked screen on a steel gantry spanning the north
 * street. Shader-only picture (SMPTE-like colour bars, rolling static, scanlines, an LCD
 * subpixel grid, tearing) under a painted overlay (DEAD CHANNEL test-card circle, a blinking
 * ON AIR tag, CH 00, the 03:00 clock) and a painted crack mask with dead shards. `glitch()`
 * kicks a burst; `breach` (0..1) bulges and floods it with static as the boss comes through.
 * Story beats (story.ts): `power` (0..1) opens / collapses the picture like a CRT (dot → line →
 * full and back), `screen` swaps the painted overlay (idle test card, the LIVE ticker of the
 * run, SIGNAL LOST on a fail).
 */

export type BillboardScreen = "idle" | "live" | "lost";

const TEX_W = 1024;
const TEX_H = 576;

function paintOverlay(mode: BillboardScreen): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = TEX_W;
  c.height = TEX_H;
  const g = c.getContext("2d")!;
  const font = (px: number) => `900 ${px}px "Avenir Next Condensed", "Arial Narrow", Impact, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  // test-card circle with the station ident
  const cx = TEX_W / 2;
  const cy = TEX_H * 0.42;
  g.lineWidth = 10;
  g.strokeStyle = "rgba(244,244,248,0.9)";
  g.beginPath();
  g.arc(cx, cy, TEX_H * 0.32, 0, Math.PI * 2);
  g.stroke();
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(cx - TEX_H * 0.32, cy);
  g.lineTo(cx + TEX_H * 0.32, cy);
  g.moveTo(cx, cy - TEX_H * 0.32);
  g.lineTo(cx, cy + TEX_H * 0.32);
  g.stroke();
  const lost = mode === "lost";
  g.fillStyle = "rgba(7,6,13,0.92)";
  g.fillRect(cx - 300, cy - 62, 600, 124);
  g.font = font(lost ? 112 : 104);
  g.fillStyle = lost ? "#ff2e3c" : "#f4f4f8";
  g.fillText(lost ? "SIGNAL LOST" : "DEAD CHANNEL", cx, cy + 4);
  g.font = font(lost ? 44 : 30);
  g.fillStyle = lost ? "#f4f4f8" : "#ff2e88";
  if (lost) {
    g.fillStyle = "rgba(7,6,13,0.85)";
    g.fillRect(cx - 290, cy + TEX_H * 0.22 - 30, 580, 60);
    g.fillStyle = "#f4f4f8";
  }
  g.fillText("— PLEASE STAND BY —", cx, cy + TEX_H * 0.22);
  // ON AIR tag (top-left, blinks in the shader: uv x 0.03..0.25, y 0.84..0.96)
  g.fillStyle = "#ff1e3c";
  g.beginPath();
  g.roundRect(TEX_W * 0.03, TEX_H * 0.04, TEX_W * 0.22, TEX_H * 0.12, 10);
  g.fill();
  g.font = font(54);
  g.fillStyle = "#ffffff";
  g.fillText(mode === "live" ? "● LIVE" : lost ? "■ OFF AIR" : "● ON AIR", TEX_W * 0.14, TEX_H * 0.103);
  // channel + clock (top-right)
  g.font = font(58);
  g.textAlign = "right";
  g.fillStyle = "#ffd400";
  g.fillText("CH 00", TEX_W * 0.96, TEX_H * 0.1);
  g.font = font(40);
  g.fillStyle = "#f4f4f8";
  g.fillText("03:00", TEX_W * 0.96, TEX_H * 0.2);
  // crawl strip at the bottom
  g.fillStyle = "rgba(7,6,13,0.85)";
  g.fillRect(0, TEX_H * 0.9, TEX_W, TEX_H * 0.1);
  g.textAlign = "left";
  g.font = font(34);
  g.fillStyle = "#22e5ff";
  const crawl = {
    idle: "STAY TUNED ▶ STAY STILL ▶ STAY TUNED ▶ STAY STILL ▶ STAY TUNED ▶ STAY STILL ▶",
    live: "DEAD CHANNEL — LIVE ▶ YOU ARE WATCHING ▶ DEAD CHANNEL — LIVE ▶ DO NOT CHANGE THE CHANNEL ▶",
    lost: "NO SIGNAL ▶ NO SIGNAL ▶ NO SIGNAL ▶ NO SIGNAL ▶ NO SIGNAL ▶ NO SIGNAL ▶ NO SIGNAL ▶",
  }[mode];
  if (mode === "live") g.fillStyle = "#ff2e88";
  if (lost) g.fillStyle = "#ff2e3c";
  g.fillText(crawl, 12, TEX_H * 0.952);
  return c;
}

/** R = crack lines, G = dead shards (painted once, deterministic). */
function paintCracks(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 288;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, 512, 288);
  const R = rng(3);
  const ix = 512 * 0.8;
  const iy = 288 * 0.68; // canvas y down: lower right of the screen
  // dead shards around the impact
  g.fillStyle = "rgb(0,255,0)";
  for (let i = 0; i < 7; i++) {
    const a0 = R() * Math.PI * 2;
    const a1 = a0 + 0.3 + R() * 0.6;
    const r = 20 + R() * 70;
    g.beginPath();
    g.moveTo(ix, iy);
    g.lineTo(ix + Math.cos(a0) * r, iy + Math.sin(a0) * r);
    g.lineTo(ix + Math.cos(a1) * r * 0.8, iy + Math.sin(a1) * r * 0.8);
    g.fill();
  }
  // radial cracks
  g.strokeStyle = "rgb(255,0,0)";
  for (let i = 0; i < 16; i++) {
    let a = R() * Math.PI * 2;
    let x = ix;
    let y = iy;
    g.lineWidth = 1.5 + R() * 2;
    g.beginPath();
    g.moveTo(x, y);
    const len = 60 + R() * 300;
    for (let d = 0; d < len; d += 14) {
      a += (R() - 0.5) * 0.5;
      x += Math.cos(a) * 14;
      y += Math.sin(a) * 14;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // concentric rings
  g.lineWidth = 1.2;
  for (const r of [18, 34, 55]) {
    g.beginPath();
    for (let a = 0; a < Math.PI * 2; a += 0.35) {
      const rr = r * (0.8 + R() * 0.4);
      g.lineTo(ix + Math.cos(a) * rr, iy + Math.sin(a) * rr);
    }
    g.closePath();
    g.stroke();
  }
  // an old crack top-left
  g.beginPath();
  g.lineWidth = 2;
  g.moveTo(0, 40);
  g.bezierCurveTo(70, 60, 120, 20, 190, 70);
  g.stroke();
  return c;
}

export interface Billboard {
  group: THREE.Group;
  /** Average screen colour this frame (drives the spill light). */
  spill: THREE.Color;
  /** 0..1 breach as the boss comes through the screen. */
  breach: number;
  /** Boss phase 2: the picture turns red. */
  phase2: boolean;
  /** CRT power 0..1: 0 black, small = a bright line, 1 the full picture (story beats). */
  power: number;
  /** Painted overlay: idle test card, the run's LIVE ticker, SIGNAL LOST. */
  screen: BillboardScreen;
  glitch(amount?: number): void;
  update(time: number, dt: number): void;
  dispose(): void;
}

export function createBillboard(scene: THREE.Scene, frame: GeoBuilder): Billboard {
  const { z, y, w, h } = BILLBOARD;
  const overlays = {} as Record<BillboardScreen, THREE.CanvasTexture>;
  for (const m of ["idle", "live", "lost"] as const) {
    const t = new THREE.CanvasTexture(paintOverlay(m));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    overlays[m] = t;
  }
  const overlay = overlays.idle;
  const cracks = new THREE.CanvasTexture(paintCracks());
  cracks.colorSpace = THREE.NoColorSpace;
  const uniforms = {
    uText: { value: overlay },
    uCrack: { value: cracks },
    uTime: { value: 0 },
    uGlitch: { value: 0 },
    uBreach: { value: 0 },
    uRed: { value: 0 },
    uPower: { value: 1 },
    uLost: { value: 0 },
    ...fogUniforms(scene),
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
uniform float uBreach; uniform float uTime; varying vec2 vUv; varying float vDepth;
void main() {
  vUv = uv;
  vec3 p = position;
  // bulge toward the plaza while the boss pushes through
  vec2 d = uv - vec2(0.5, 0.42);
  p.z += uBreach * 2.2 * exp(-dot(d, d) * 9.0) * (0.85 + 0.15 * sin(uTime * 30.0));
  vec4 mv = modelViewMatrix * vec4(p, 1.0); vDepth = -mv.z; gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
uniform sampler2D uText; uniform sampler2D uCrack; uniform float uTime; uniform float uGlitch; uniform float uBreach; uniform float uRed;
uniform float uPower; uniform float uLost;
varying vec2 vUv; varying float vDepth;
${FOG_GLSL}
float h12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 bars(vec2 uv) {
  float i = floor(uv.x * 7.0);
  if (uv.y > 0.33) {
    vec3 c[7] = vec3[7](vec3(.75), vec3(.75,.75,0), vec3(0,.75,.75), vec3(0,.75,0), vec3(.75,0,.75), vec3(.75,0,0), vec3(0,0,.75));
    return c[int(i)];
  }
  if (uv.y > 0.25) {
    vec3 c[7] = vec3[7](vec3(0,0,.75), vec3(.03), vec3(.75,0,.75), vec3(.03), vec3(0,.75,.75), vec3(.03), vec3(.75));
    return c[int(i)];
  }
  float j = floor(uv.x * 6.0);
  vec3 c[6] = vec3[6](vec3(0,.13,.3), vec3(1.0), vec3(.2,0,.42), vec3(.03), vec3(.0), vec3(.06));
  return c[int(j)];
}
void main() {
  vec2 uv = vUv;
  float t = uTime;
  vec4 crk = texture2D(uCrack, uv);
  // tearing: rows shift in bursts (always a little, much more when glitching)
  float row = floor(uv.y * 90.0);
  float burst = step(0.92 - uGlitch * 0.5 - uBreach * 0.4, h12(vec2(row, floor(t * 14.0))));
  uv.x += (h12(vec2(row, floor(t * 30.0))) - 0.5) * burst * (0.02 + uGlitch * 0.12 + uBreach * 0.2);
  // broken shards display a displaced picture
  uv += crk.g * vec2(0.03, -0.05);
  float ca = 0.002 + uGlitch * 0.01 + uBreach * 0.015;
  vec3 col = vec3(bars(fract(uv + vec2(ca, 0.0))).r, bars(fract(uv)).g, bars(fract(uv - vec2(ca, 0.0))).b);
  vec4 tx = texture2D(uText, uv);
  // the crawl scrolls; ON AIR blinks
  if (vUv.y < 0.1) tx = texture2D(uText, vec2(fract(uv.x + t * 0.05), uv.y));
  float onair = step(0.03, vUv.x) * step(vUv.x, 0.25) * step(0.84, vUv.y) * step(vUv.y, 0.96);
  tx.rgb *= mix(1.0, 0.25 + 0.75 * step(0.45, fract(t * 0.9)), onair);
  // SIGNAL LOST: the bars drain to a grey snow field under the card
  col = mix(col, vec3(0.16, 0.17, 0.22), uLost * 0.85);
  col = mix(col, tx.rgb, tx.a);
  // rolling bright band + static
  col *= 0.9 + 0.25 * smoothstep(0.0, 0.08, abs(fract(uv.y * 0.5 - t * 0.12) - 0.5) - 0.42);
  float n = h12(floor(vUv * vec2(480.0, 270.0)) + floor(t * 24.0) * 13.0);
  float stat = 0.1 + uGlitch * 0.6 + uBreach * 0.75 + uLost * 0.25 * (1.0 - tx.a);
  col = mix(col, vec3(n), stat);
  // scanlines + LCD subpixels
  col *= 0.82 + 0.18 * sin(vUv.y * 270.0 * 3.14159 * 2.0);
  float sp = mod(floor(vUv.x * 480.0 * 3.0), 3.0);
  col *= mix(vec3(1.0), vec3(sp == 0.0 ? 1.25 : 0.85, sp == 1.0 ? 1.25 : 0.85, sp == 2.0 ? 1.25 : 0.85), 0.35);
  // boss phase 2 / breach: red / magenta flood
  col = mix(col, col * vec3(1.6, 0.25, 0.35) + vec3(0.12, 0.0, 0.02), uRed);
  col = mix(col, col * vec3(1.4, 0.4, 1.1), uBreach * 0.6);
  // cracks: dark lines with a bright edge, dead shards black with sparkles
  float line = crk.r;
  col = mix(col, vec3(0.02), line * 0.85);
  col += vec3(0.6, 0.8, 1.0) * line * 0.25 * h12(vUv * 700.0 + t);
  float dead = smoothstep(0.4, 0.6, crk.g);
  col = mix(col, vec3(step(0.995, h12(floor(vUv * vec2(480.0, 270.0)) + floor(t * 10.0)))) * vec3(1.0, 0.2, 0.6), dead);
  // edge vignette of the panel
  vec2 e = abs(vUv - 0.5) * 2.0;
  col *= 1.0 - 0.35 * pow(max(e.x, e.y), 6.0);
  col *= 1.9 + uGlitch * 0.8;
  // CRT power: the picture opens dot → horizontal line → full height (and collapses back);
  // the thin line burns white-hot like a tube's last scan
  float hx = smoothstep(0.0, 0.3, uPower);
  float vy = smoothstep(0.3, 1.0, uPower);
  float halfH = max(vy * 0.5, 0.006);
  float inside = step(abs(vUv.x - 0.5), hx * 0.5) * smoothstep(halfH, halfH * 0.7, abs(vUv.y - 0.5));
  col = mix(vec3(3.2, 3.4, 4.0) * (0.6 + 0.4 * n), col, smoothstep(0.0, 0.25, vy));
  col = mix(vec3(0.004, 0.004, 0.008), col, inside * step(0.001, uPower));
  col = mix(uFogColor, col, fogFade(vDepth) * 0.9 + 0.1);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const geo = new THREE.PlaneGeometry(w, h, 32, 18);
  const screen = new THREE.Mesh(geo, mat);
  screen.name = "dead_channel_screen";
  screen.position.set(0, y + h / 2, z);
  screen.layers.enable(REFLECT_LAYER);

  // gantry: frame behind the screen, two pillars, a top truss, a catwalk with lamp boxes
  const steel = new THREE.Color("#2b2833");
  const dark = new THREE.Color("#121018");
  const cy = y + h / 2;
  frame.box(0, cy, z - 0.35, w + 0.7, h + 0.7, 0.6, dark);
  frame.box(0, y + h + 0.55, z - 0.3, w + 2.4, 0.5, 0.9, steel);
  frame.box(0, y + h + 1.2, z - 0.3, w + 2.4, 0.12, 0.12, steel);
  for (let i = -6; i <= 6; i++) frame.box(i * ((w + 2.4) / 12), y + h + 0.9, z - 0.3, 0.1, 0.7, 0.1, steel, 0);
  for (const s of [-1, 1]) {
    const px = s * (w / 2 + 0.75);
    frame.box(px, (y + h + 1.2) / 2, z - 0.4, 0.8, y + h + 1.2, 0.8, steel);
    frame.box(px, 0.15, z - 0.4, 1.4, 0.3, 1.4, dark);
    // diagonal braces
    frame.add(new THREE.BoxGeometry(1, 1, 1), [px - s * 0.9, 1.6, z - 0.9], steel, [0, 0, s * 0.7], [0.12, 3.2, 0.12]);
  }
  frame.box(0, y - 0.35, z + 0.4, w + 1.0, 0.12, 1.2, steel); // catwalk
  frame.box(0, y - 0.05, z + 0.98, w + 1.0, 0.5, 0.04, dark); // railing panel
  const lampGlow = new GeoBuilder();
  for (let i = 0; i < 6; i++) {
    const lx = -w / 2 + 0.8 + (i * (w - 1.6)) / 5;
    frame.box(lx, y - 0.18, z + 0.6, 0.35, 0.22, 0.3, dark);
    lampGlow.box(lx, y - 0.06, z + 0.6, 0.26, 0.04, 0.22, glow("#e8f0ff", 4));
  }
  // red aviation lights on the truss
  for (const s of [-1, 1]) lampGlow.box(s * (w / 2 + 1.1), y + h + 0.95, z - 0.3, 0.2, 0.2, 0.2, glow("#ff2030", 5));
  const lampMat = new THREE.MeshBasicMaterial({ vertexColors: true });
  const lamps = new THREE.Mesh(lampGlow.build(), lampMat);
  lamps.name = "billboard_lamps";
  lamps.layers.enable(REFLECT_LAYER);

  const group = new THREE.Group();
  group.name = "billboard";
  group.add(screen, lamps);

  const spill = new THREE.Color();
  const api: Billboard = {
    group,
    spill,
    breach: 0,
    phase2: false,
    power: 1,
    screen: "idle",
    glitch(amount = 1) {
      uniforms.uGlitch.value = Math.min(1.5, uniforms.uGlitch.value + amount);
    },
    update(time, dt) {
      uniforms.uTime.value = time;
      // ambient glitches every few seconds
      if (Math.random() < dt * 0.25) api.glitch(0.35 + Math.random() * 0.5);
      uniforms.uGlitch.value = Math.max(0, uniforms.uGlitch.value - dt * 2.2);
      uniforms.uBreach.value = THREE.MathUtils.damp(uniforms.uBreach.value, api.breach, 4, dt);
      uniforms.uRed.value = THREE.MathUtils.damp(uniforms.uRed.value, api.phase2 ? 1 : 0, 2, dt);
      uniforms.uPower.value = api.power;
      uniforms.uLost.value = THREE.MathUtils.damp(uniforms.uLost.value, api.screen === "lost" ? 1 : 0, 6, dt);
      if (uniforms.uText.value !== overlays[api.screen]) uniforms.uText.value = overlays[api.screen];
      // spill: the bars average a cool white; static flashes and red phase tint it
      const g = uniforms.uGlitch.value;
      spill.setRGB(
        0.55 + g * 0.4 + uniforms.uRed.value * 0.5 - uniforms.uLost.value * 0.15,
        0.5 + g * 0.3 - uniforms.uRed.value * 0.35 - uniforms.uLost.value * 0.2,
        0.75 + g * 0.3 - uniforms.uLost.value * 0.25,
      );
      spill.multiplyScalar(Math.min(1, api.power * 1.4));
      // blink of the aviation lights
      lamps.visible = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
      for (const t of Object.values(overlays)) t.dispose();
      cracks.dispose();
      lamps.geometry.dispose();
      lampMat.dispose();
    },
  };
  return api;
}
