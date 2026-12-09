import * as THREE from "three";

// Pooled meshes the effects are built from. Every layer is additive (black = invisible), so the
// MiniMax effect videos — generated on pure black — need no keying. Kinds:
//   flip   — a flipbook quad playing one atlas (frames recreated from an effect video)
//   ring   — procedural sound-wave ring on a quad (ground or upright)
//   pillar — open cylinder of scrolling light (ultimate)
//   beam   — crossed quads with scrolling test-card colour bars (boss beam core)
//   bars   — a circle of equaliser bars (InstancedMesh)
// Materials are created once per pooled mesh at boot; spawning only sets uniforms.

export interface Atlas {
  texture: THREE.Texture;
  cols: number;
  rows: number;
  frames: number;
}

const FLIP_FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec2 grid;
uniform float frame;
uniform float frames;
uniform vec3 color;
uniform float opacity;
uniform float edge;
uniform float mirror;
varying vec2 vUv;
vec3 cell(float f, vec2 uv) {
  vec2 c = vec2(mod(f, grid.x), floor(f / grid.x));
  return texture2D(map, (vec2(c.x, grid.y - 1.0 - c.y) + uv) / grid).rgb;
}
void main() {
  vec2 uv = vec2(mirror > 0.5 ? 1.0 - vUv.x : vUv.x, vUv.y);
  // half-texel inset keeps bilinear filtering from bleeding the neighbouring cell
  vec2 inset = mix(vec2(0.004), vec2(0.996), uv);
  float f = floor(frame);
  vec3 c = mix(cell(f, inset), cell(min(f + 1.0, frames - 1.0), inset), fract(frame));
  // last trim of the codec noise floor (tools/vfx crushes most of it) so no grey square shows
  c = max(c - 0.015, 0.0);
  vec2 e = smoothstep(vec2(0.0), vec2(edge), vUv) * smoothstep(vec2(0.0), vec2(edge), 1.0 - vUv);
  gl_FragColor = vec4(c * color * opacity * e.x * e.y, 1.0);
}`;

const RING_FRAG = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform float progress;
uniform float waves;
uniform float width;
uniform float time;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float d = length(p);
  float a = atan(p.y, p.x);
  // the ring front wobbles like a waveform; two echoes trail behind it
  float r = progress + 0.025 * sin(a * waves + time * 18.0);
  float w = width * (1.0 - 0.5 * progress);
  float ring = exp(-pow((d - r) / w, 2.0));
  ring += 0.45 * exp(-pow((d - r * 0.78) / (w * 0.7), 2.0));
  ring += 0.25 * exp(-pow((d - r * 0.58) / (w * 0.5), 2.0));
  float inner = smoothstep(r, 0.0, d) * 0.12 * (1.0 - progress);
  float fade = smoothstep(1.0, 0.92, d);
  gl_FragColor = vec4(color * opacity * (ring + inner) * fade, 1.0);
}`;

const PILLAR_FRAG = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform float time;
varying vec2 vUv;
void main() {
  float v = vUv.y;
  float stripes = 0.6 + 0.4 * sin((v * 18.0 - time * 14.0) * 3.14159);
  float core = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float fade = smoothstep(0.0, 0.08, v) * (1.0 - smoothstep(0.55, 1.0, v));
  vec3 hot = mix(color, vec3(1.0), 0.35 * stripes);
  gl_FragColor = vec4(hot * opacity * fade * (0.55 + 0.45 * stripes), 1.0);
}`;

const BEAM_FRAG = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform float time;
varying vec2 vUv;
void main() {
  // test-card colour bars scrolling along the beam, a white-hot core across it
  float across = abs(vUv.y * 2.0 - 1.0);
  float core = exp(-across * across * 9.0);
  float edge = smoothstep(1.0, 0.55, across);
  float bar = floor(fract(vUv.x * 6.0 - time * 3.0) * 7.0);
  vec3 bars = bar < 1.0 ? vec3(1.0, 1.0, 0.2) : bar < 2.0 ? vec3(0.2, 1.0, 1.0) : bar < 3.0 ? vec3(0.2, 1.0, 0.3)
    : bar < 4.0 ? vec3(1.0, 0.2, 0.8) : bar < 5.0 ? vec3(1.0, 0.2, 0.2) : bar < 6.0 ? vec3(0.25, 0.3, 1.0) : vec3(1.0);
  float scan = 0.8 + 0.2 * sin(vUv.y * 120.0 + time * 40.0);
  vec3 c = mix(color, bars * color.r * 0.8, 0.35) * edge * scan + vec3(core) * 1.6;
  float ends = smoothstep(0.0, 0.03, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
  gl_FragColor = vec4(c * opacity * ends, 1.0);
}`;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

function additive(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader,
    uniforms,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
}

/** Shared geometries (built once). */
export const GEO = {
  /** 1×1 quad centred on the origin, in the XY plane. */
  quad: new THREE.PlaneGeometry(1, 1),
  /** Two crossed 1×1 quads along +X from the origin (one upright, one flat): beams, streaks. */
  cross: (() => {
    const a = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0);
    const b = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2).translate(0.5, 0, 0);
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array([...a.attributes.position.array, ...b.attributes.position.array]);
    const uv = new Float32Array([...a.attributes.uv.array, ...b.attributes.uv.array]);
    const ia = a.index!.array;
    const idx = [...ia, ...Array.from(ia, (i) => i + 4)];
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    a.dispose();
    b.dispose();
    return g;
  })(),
  /** Open cylinder, radius 1, height 1, base at y = 0. */
  pillar: new THREE.CylinderGeometry(1, 1, 1, 32, 1, true).translate(0, 0.5, 0),
  /** Equaliser bar: 1×1×1 box with its base at y = 0. */
  bar: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
};

export type LayerKind = "flip" | "ring" | "pillar" | "beam";

/** One pooled mesh with its own material (so its uniforms are its own). */
export class LayerMesh {
  readonly mesh: THREE.Mesh;
  readonly u: Record<string, THREE.IUniform>;

  constructor(readonly kind: LayerKind) {
    const common = {
      color: { value: new THREE.Color(1, 1, 1) },
      opacity: { value: 1 },
    };
    let mat: THREE.ShaderMaterial;
    let geo: THREE.BufferGeometry = GEO.quad;
    if (kind === "flip") {
      mat = additive(FLIP_FRAG, {
        ...common,
        map: { value: null },
        grid: { value: new THREE.Vector2(1, 1) },
        frame: { value: 0 },
        frames: { value: 1 },
        edge: { value: 0.06 },
        mirror: { value: 0 },
      });
    } else if (kind === "ring") {
      mat = additive(RING_FRAG, {
        ...common,
        progress: { value: 0 },
        waves: { value: 12 },
        width: { value: 0.05 },
        time: { value: 0 },
      });
    } else if (kind === "pillar") {
      mat = additive(PILLAR_FRAG, { ...common, time: { value: 0 } });
      geo = GEO.pillar;
    } else {
      mat = additive(BEAM_FRAG, { ...common, time: { value: 0 } });
      geo = GEO.cross;
    }
    this.u = mat.uniforms;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
    this.mesh.matrixAutoUpdate = true;
  }

  setAtlas(a: Atlas): void {
    this.u.map.value = a.texture;
    (this.u.grid.value as THREE.Vector2).set(a.cols, a.rows);
    this.u.frames.value = a.frames;
  }

  dispose(): void {
    (this.mesh.material as THREE.Material).dispose();
  }
}

/** A ring of equaliser bars (InstancedMesh); heights are animated per frame without allocating. */
export class BarRing {
  readonly mesh: THREE.InstancedMesh;
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly axis = new THREE.Vector3(0, 1, 0);
  private readonly phase: Float32Array;
  private readonly mat: THREE.MeshBasicMaterial;

  constructor(readonly max = 40) {
    this.mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    });
    this.mesh = new THREE.InstancedMesh(GEO.bar, this.mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 6;
    this.phase = new Float32Array(max);
    const c = new THREE.Color();
    for (let i = 0; i < max; i++) this.mesh.setColorAt(i, c);
  }

  /** Recolour for a new spawn: cycles through the given linear colours. */
  setup(count: number, colors: THREE.Color[], intensity: number): void {
    this.mesh.count = Math.min(count, this.max);
    const c = this.tmpColor;
    for (let i = 0; i < this.mesh.count; i++) {
      c.copy(colors[i % colors.length]).multiplyScalar(intensity);
      this.mesh.setColorAt(i, c);
      this.phase[i] = Math.random() * Math.PI * 2;
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  private readonly tmpColor = new THREE.Color();

  /** radius / barHeight in metres, t = 0..1 of the layer's life, time in seconds. */
  pose(radius: number, barHeight: number, barWidth: number, t: number, time: number, opacity: number): void {
    const n = this.mesh.count;
    const rise = Math.min(1, t * 4) * (1 - Math.max(0, (t - 0.6) / 0.4));
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const h = barHeight * rise * (0.35 + 0.65 * Math.abs(Math.sin(time * 11 + this.phase[i])));
      this.p.set(Math.cos(a) * radius, 0, Math.sin(a) * radius);
      this.q.setFromAxisAngle(this.axis, -a);
      this.s.set(barWidth, Math.max(0.001, h), barWidth * 0.35);
      this.m.compose(this.p, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mat.opacity = opacity;
    this.mat.color.setScalar(opacity);
  }

  dispose(): void {
    this.mat.dispose();
  }
}
