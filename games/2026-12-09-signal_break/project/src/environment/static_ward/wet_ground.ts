import * as THREE from "three";
import { GROUND_SIZE, STREET_EW, STREET_NS } from "./layout.ts";
import { REFLECT_LAYER, rng } from "./util.ts";

/**
 * Wet asphalt. Albedo (markings, crosswalks, box junction) and a wetness map are painted on
 * canvases at load; the material is MeshStandardMaterial (so shadows and lights work) with a
 * planar reflection added as emissive: before the ground draws, the scene's REFLECT_LAYER
 * objects (signs, windows, lamps — not the whole scene, ~10 draw calls) are rendered from a
 * camera mirrored under y = 0 into a half-size target; the ground samples it streaked
 * vertically and rippled by rain, strongest in puddles. Pattern: three's Reflector.
 */

const PX = 2048; // albedo canvas; GROUND_SIZE metres
const WPX = 1024; // wetness canvas

function toPx(m: number, n: number): number {
  return ((m + GROUND_SIZE / 2) * n) / GROUND_SIZE;
}

function paintAlbedo(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = PX;
  const g = c.getContext("2d")!;
  const k = PX / GROUND_SIZE;
  const R = rng(7);
  const rect = (x0: number, z0: number, x1: number, z1: number) =>
    g.fillRect(toPx(x0, PX), toPx(z0, PX), (x1 - x0) * k, (z1 - z0) * k);
  const H = GROUND_SIZE / 2;
  // sidewalk concrete + tile grid
  g.fillStyle = "#2a2731";
  g.fillRect(0, 0, PX, PX);
  g.strokeStyle = "rgba(10,8,16,0.55)";
  g.lineWidth = 1.2;
  for (let m = -H; m <= H; m += 1.5) {
    g.beginPath();
    g.moveTo(toPx(m, PX), 0);
    g.lineTo(toPx(m, PX), PX);
    g.moveTo(0, toPx(m, PX));
    g.lineTo(PX, toPx(m, PX));
    g.stroke();
  }
  // streets
  g.fillStyle = "#17151d";
  rect(-H, -STREET_EW, H, STREET_EW);
  rect(-STREET_NS, -H, STREET_NS, H);
  // asphalt grain
  for (let i = 0; i < 90000; i++) {
    const v = 10 + R() * 34;
    g.fillStyle = `rgba(${v},${v - 2},${v + 6},${0.25 + R() * 0.4})`;
    g.fillRect(R() * PX, R() * PX, 1 + R() * 2, 1 + R() * 2);
  }
  // tar seams
  g.strokeStyle = "rgba(4,3,8,0.7)";
  for (let i = 0; i < 70; i++) {
    g.lineWidth = 1 + R() * 2.5;
    let x = R() * PX;
    let y = R() * PX;
    g.beginPath();
    g.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += (R() - 0.5) * 60;
      y += (R() - 0.5) * 60;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // curbs (light edge) and gutters (dark) where a street meets a sidewalk
  const curb = (x0: number, z0: number, x1: number, z1: number) => {
    g.fillStyle = "#4a4652";
    rect(x0, z0, x1, z1);
  };
  const cw = 0.28;
  for (const s of [-1, 1]) {
    curb(-H, s * STREET_EW - cw / 2, -STREET_NS, s * STREET_EW + cw / 2);
    curb(STREET_NS, s * STREET_EW - cw / 2, H, s * STREET_EW + cw / 2);
    curb(s * STREET_NS - cw / 2, -H, s * STREET_NS + cw / 2, -STREET_EW);
    curb(s * STREET_NS - cw / 2, STREET_EW, s * STREET_NS + cw / 2, H);
  }
  // yellow box junction
  g.save();
  g.beginPath();
  g.rect(toPx(-STREET_NS + 0.4, PX), toPx(-STREET_EW + 0.4, PX), (STREET_NS * 2 - 0.8) * k, (STREET_EW * 2 - 0.8) * k);
  g.clip();
  g.strokeStyle = "rgba(255,212,0,0.42)";
  g.lineWidth = 0.16 * k;
  for (let d = -30; d <= 30; d += 2.2) {
    g.beginPath();
    g.moveTo(toPx(d - 15, PX), toPx(-15, PX));
    g.lineTo(toPx(d + 15, PX), toPx(15, PX));
    g.moveTo(toPx(d + 15, PX), toPx(-15, PX));
    g.lineTo(toPx(d - 15, PX), toPx(15, PX));
    g.stroke();
  }
  g.restore();
  g.strokeStyle = "rgba(255,212,0,0.6)";
  g.lineWidth = 0.2 * k;
  g.strokeRect(
    toPx(-STREET_NS + 0.4, PX),
    toPx(-STREET_EW + 0.4, PX),
    (STREET_NS * 2 - 0.8) * k,
    (STREET_EW * 2 - 0.8) * k,
  );
  // crosswalks (zebra) on the four approaches, stop lines behind them
  g.fillStyle = "rgba(196,196,208,0.55)";
  for (const s of [-1, 1]) {
    for (let x = -STREET_NS + 0.6; x < STREET_NS - 0.6; x += 1.0)
      rect(x, s > 0 ? 6.8 : -9.8, x + 0.5, s > 0 ? 9.8 : -6.8);
    for (let z = -STREET_EW + 0.6; z < STREET_EW - 0.6; z += 1.0)
      rect(s > 0 ? 7.8 : -10.8, z, s > 0 ? 10.8 : -7.8, z + 0.5);
  }
  g.fillStyle = "rgba(196,196,208,0.5)";
  rect(-STREET_NS + 0.3, 10.6, 0, 11.0);
  rect(0, -11.0, STREET_NS - 0.3, -10.6);
  rect(11.6, 0, 12.0, STREET_EW - 0.3);
  rect(-12.0, -STREET_EW + 0.3, -11.6, 0);
  // double yellow centre lines and white lane dashes outside the junction
  g.fillStyle = "rgba(255,200,0,0.7)";
  for (const o of [-0.18, 0.08]) {
    rect(-H, o, -12.2, o + 0.1);
    rect(12.2, o, H, o + 0.1);
    rect(o, -H, o + 0.1, -11.2);
    rect(o, 11.2, o + 0.1, H);
  }
  g.fillStyle = "rgba(230,230,240,0.55)";
  for (let m = 12.5; m < H; m += 4) {
    for (const lane of [-3.2, 3.2]) {
      rect(m, lane, m + 2, lane + 0.12);
      rect(-m - 2, lane, -m, lane + 0.12);
    }
    for (const lane of [-3.6, 3.6]) {
      rect(lane, m, lane + 0.12, m + 2);
      rect(lane, -m - 2, lane + 0.12, -m);
    }
  }
  // painted words on the south approach (read from the gameplay camera) and the north one
  const word = (text: string, x: number, z: number, rot: number, color: string) => {
    g.save();
    g.translate(toPx(x, PX), toPx(z, PX));
    g.rotate(rot);
    g.scale(1, 1.9);
    g.fillStyle = color;
    g.font = `bold ${1.1 * k}px Impact, "Arial Narrow", sans-serif`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, 0, 0);
    g.restore();
  };
  word("SLOW", -3.5, 13.6, 0, "rgba(235,235,245,0.6)");
  word("BUS", 3.5, 13.6, 0, "rgba(255,200,0,0.5)");
  word("ON AIR", 0, -14, Math.PI, "rgba(255,46,136,0.45)");
  // manholes
  for (const [x, z] of [
    [-14, -10],
    [14.5, -12],
    [-13, 14],
    [9.5, 13],
    [3, -3.5],
  ]) {
    const cx = toPx(x, PX);
    const cy = toPx(z, PX);
    g.fillStyle = "#0c0b10";
    g.beginPath();
    g.arc(cx, cy, 0.42 * k, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "rgba(90,86,100,0.8)";
    g.lineWidth = 2;
    g.stroke();
    for (let i = -3; i <= 3; i++) {
      g.beginPath();
      g.moveTo(cx - 0.32 * k, cy + i * 0.1 * k);
      g.lineTo(cx + 0.32 * k, cy + i * 0.1 * k);
      g.stroke();
    }
  }
  // wear: knock speckles out of everything
  for (let i = 0; i < 26000; i++) {
    g.fillStyle = `rgba(20,18,26,${0.3 + R() * 0.5})`;
    g.fillRect(R() * PX, R() * PX, 1 + R() * 3, 1 + R() * 3);
  }
  return c;
}

function paintWetness(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = WPX;
  const g = c.getContext("2d")!;
  const R = rng(11);
  g.fillStyle = "rgb(70,70,70)";
  g.fillRect(0, 0, WPX, WPX);
  g.filter = "blur(6px)";
  for (let i = 0; i < 500; i++) {
    const v = 40 + R() * 80;
    g.fillStyle = `rgba(${v},${v},${v},0.6)`;
    g.beginPath();
    g.ellipse(R() * WPX, R() * WPX, 4 + R() * 30, 4 + R() * 30, R() * 3, 0, Math.PI * 2);
    g.fill();
  }
  g.filter = "blur(3px)";
  const puddle = (x: number, z: number, r: number) => {
    g.fillStyle = "rgba(255,255,255,0.95)";
    g.beginPath();
    for (let a = 0; a < Math.PI * 2; a += 0.4) {
      const rr = r * (0.6 + R() * 0.55);
      const px = toPx(x + Math.cos(a) * rr, WPX);
      const py = toPx(z + Math.sin(a) * rr * (0.5 + R() * 0.3), WPX);
      if (a === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
  };
  // gutters collect water; scattered puddles in the plaza and the streets
  for (let i = 0; i < 70; i++) {
    const s = R() < 0.5 ? -1 : 1;
    const along = (R() - 0.5) * 120;
    if (R() < 0.5) puddle(along, s * (STREET_EW - 0.5), 0.6 + R() * 1.2);
    else puddle(s * (STREET_NS - 0.5), along, 0.6 + R() * 1.2);
  }
  for (let i = 0; i < 120; i++) puddle((R() - 0.5) * 60, (R() - 0.5) * 60, 0.5 + R() * 2.6);
  // two big ones the gameplay camera sees mirroring the billboard and the signs
  puddle(-2.5, -4, 3.2);
  puddle(4, 4.5, 2.4);
  puddle(-6, 6, 2.0);
  puddle(0.5, -11, 3.6);
  g.filter = "none";
  return c;
}

export interface WetGround {
  mesh: THREE.Mesh;
  update(time: number): void;
  dispose(): void;
}

export function createWetGround(renderer: THREE.WebGLRenderer): WetGround {
  const map = new THREE.CanvasTexture(paintAlbedo());
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = renderer.capabilities.getMaxAnisotropy();
  map.generateMipmaps = true;
  const wet = new THREE.CanvasTexture(paintWetness());
  wet.colorSpace = THREE.NoColorSpace;

  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const rt = new THREE.WebGLRenderTarget(Math.max(256, size.x >> 1), Math.max(256, size.y >> 1), {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const texMat = new THREE.Matrix4();
  const uniforms = {
    uRefl: { value: rt.texture },
    uTexMat: { value: texMat },
    uWet: { value: wet },
    uTime: { value: 0 },
    uReflStrength: { value: 1.0 },
  };

  const mat = new THREE.MeshStandardMaterial({ map, roughness: 0.62, metalness: 0.0, envMapIntensity: 0.06 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;")
      .replace("#include <fog_vertex>", "#include <fog_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        /* glsl */ `#include <common>
varying vec3 vWPos;
uniform sampler2D uRefl; uniform mat4 uTexMat; uniform sampler2D uWet; uniform float uTime; uniform float uReflStrength;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
// rain ripples: one expanding ring per 0.7 m cell, random phase
vec2 ripple(vec2 p, float t) {
  vec2 cell = floor(p / 0.7); vec2 acc = vec2(0.0);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = cell + vec2(i, j); float r = h21(c);
    vec2 centre = (c + vec2(h21(c + 3.1), h21(c + 7.7))) * 0.7;
    float ph = fract(t * (0.9 + r * 0.6) + r * 7.0);
    vec2 d = p - centre; float dist = length(d);
    float ring = sin(clamp((dist - ph * 0.55) * 40.0, -3.14159, 3.14159)) * (1.0 - ph) * smoothstep(0.55, 0.0, dist);
    acc += d / max(dist, 1e-3) * ring;
  }
  return acc;
}
float gWet;`,
      )
      .replace(
        "#include <map_fragment>",
        /* glsl */ `#include <map_fragment>
gWet = smoothstep(0.35, 0.85, texture2D(uWet, vMapUv).r);
diffuseColor.rgb *= mix(1.0, 0.45, gWet);`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        /* glsl */ `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor * (0.85 + 0.3 * vnoise(vWPos.xz * 9.0)), 0.05, gWet);`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        /* glsl */ `#include <emissivemap_fragment>
{
  vec4 rc = uTexMat * vec4(vWPos, 1.0);
  vec2 ruv = rc.xy / rc.w;
  vec2 rip = ripple(vWPos.xz, uTime) * gWet;
  vec2 grain = (vec2(vnoise(vWPos.xz * 3.0), vnoise(vWPos.zx * 3.0 + 5.0)) - 0.5);
  ruv += rip * 0.012 + grain * mix(0.035, 0.006, gWet);
  float lod = mix(3.2, 1.0, gWet);
  float streak = mix(0.018, 0.008, gWet);
  vec3 r = texture2D(uRefl, ruv, lod).rgb * 0.28;
  r += texture2D(uRefl, ruv + vec2(0.0, streak), lod).rgb * 0.2;
  r += texture2D(uRefl, ruv - vec2(0.0, streak), lod).rgb * 0.2;
  r += texture2D(uRefl, ruv + vec2(0.0, streak * 2.5), lod + 0.8).rgb * 0.16;
  r += texture2D(uRefl, ruv - vec2(0.0, streak * 2.5), lod + 0.8).rgb * 0.16;
  vec3 V = normalize(cameraPosition - vWPos);
  float fres = 0.35 + 0.65 * pow(1.0 - max(V.y, 0.0), 3.0);
  totalEmissiveRadiance += r * mix(0.22, 1.0, gWet) * fres * uReflStrength;
  totalEmissiveRadiance += vec3(0.5, 0.6, 1.0) * length(rip) * 0.02;
}`,
      );
  };

  const geo = new THREE.PlaneGeometry(GROUND_SIZE, GROUND_SIZE);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "wet_ground";
  mesh.receiveShadow = true;

  // mirrored camera under y = 0
  const virt = new THREE.PerspectiveCamera();
  virt.layers.set(REFLECT_LAYER);
  const camPos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const up = new THREE.Vector3();
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const drawSize = new THREE.Vector2();
  mesh.onBeforeRender = (r, scene, camera) => {
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera || camera === virt) return;
    r.getDrawingBufferSize(drawSize);
    const w = Math.max(256, drawSize.x >> 1);
    const h = Math.max(256, drawSize.y >> 1);
    if (rt.width !== w || rt.height !== h) rt.setSize(w, h);
    camPos.setFromMatrixPosition(camera.matrixWorld);
    if (camPos.y < 0.05) return;
    look.set(0, 0, -1).transformDirection(camera.matrixWorld).add(camPos);
    up.set(0, 1, 0).transformDirection(camera.matrixWorld);
    virt.position.set(camPos.x, -camPos.y, camPos.z);
    virt.up.set(up.x, -up.y, up.z);
    virt.lookAt(look.x, -look.y, look.z);
    virt.updateMatrixWorld();
    virt.projectionMatrix.copy(camera.projectionMatrix);
    virt.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    texMat.copy(bias).multiply(virt.projectionMatrix).multiply(virt.matrixWorldInverse);
    const prevTarget = r.getRenderTarget();
    const prevShadow = r.shadowMap.autoUpdate;
    const prevXr = r.xr.enabled;
    r.xr.enabled = false;
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(rt);
    r.state.buffers.depth.setMask(true);
    if (r.autoClear === false) r.clear();
    r.render(scene, virt);
    r.xr.enabled = prevXr;
    r.shadowMap.autoUpdate = prevShadow;
    r.setRenderTarget(prevTarget);
    // restore the outer viewport (Reflector does the same)
    const vp = (camera as THREE.PerspectiveCamera & { viewport?: THREE.Vector4 }).viewport;
    if (vp) r.state.viewport(vp);
  };

  return {
    mesh,
    update(time) {
      uniforms.uTime.value = time;
    },
    dispose() {
      rt.dispose();
      map.dispose();
      wet.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
