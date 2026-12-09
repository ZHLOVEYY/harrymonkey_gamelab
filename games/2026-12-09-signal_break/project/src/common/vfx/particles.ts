import * as THREE from "three";

// One pooled buffer of square "pixel" particles (the broadcast-static motif) for every effect:
// a single THREE.Points draw, CPU-simulated, fixed-size typed arrays — spawning never allocates.
// Dead particles are swap-removed so the live ones stay packed in [0, count).

export const MAX_PARTICLES = 1024;
const ATTRS = ["position", "tint", "size", "alpha"] as const;

const VERT = /* glsl */ `
attribute float size;
attribute float alpha;
attribute vec3 tint;
uniform float uPx;
varying vec3 vTint;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = max(1.0, size * uPx / max(0.1, -mv.z));
  vTint = tint;
  vAlpha = alpha;
}`;

const FRAG = /* glsl */ `
varying vec3 vTint;
varying float vAlpha;
void main() {
  // square pixels with a slightly brighter core: reads as a lit screen pixel, not a soft blob
  vec2 c = abs(gl_PointCoord - 0.5) * 2.0;
  float core = 1.0 - 0.45 * max(c.x, c.y);
  gl_FragColor = vec4(vTint * vAlpha * core, 1.0);
}`;

export interface EmitParams {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size: number;
  r: number;
  g: number;
  b: number;
  gravity: number;
  drag: number;
  flicker: boolean;
}

export class Particles {
  readonly points: THREE.Points;
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  private readonly pos = new Float32Array(MAX_PARTICLES * 3);
  private readonly col = new Float32Array(MAX_PARTICLES * 3);
  private readonly siz = new Float32Array(MAX_PARTICLES);
  private readonly alp = new Float32Array(MAX_PARTICLES);
  private readonly vel = new Float32Array(MAX_PARTICLES * 3);
  private readonly age = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly size0 = new Float32Array(MAX_PARTICLES);
  private readonly grav = new Float32Array(MAX_PARTICLES);
  private readonly drag = new Float32Array(MAX_PARTICLES);
  private readonly flick = new Uint8Array(MAX_PARTICLES);
  private readonly rgb = new Float32Array(MAX_PARTICLES * 3);
  count = 0;
  /** Highest live count seen (budget check in tests). */
  peak = 0;

  constructor() {
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("tint", new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("size", new THREE.BufferAttribute(this.siz, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("alpha", new THREE.BufferAttribute(this.alp, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uPx: { value: 600 } },
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
    this.points.name = "vfx_particles";
  }

  emit(p: EmitParams): void {
    if (this.count >= MAX_PARTICLES) return; // over budget: drop, never grow
    const i = this.count++;
    const i3 = i * 3;
    this.pos[i3] = p.x;
    this.pos[i3 + 1] = p.y;
    this.pos[i3 + 2] = p.z;
    this.vel[i3] = p.vx;
    this.vel[i3 + 1] = p.vy;
    this.vel[i3 + 2] = p.vz;
    this.rgb[i3] = p.r;
    this.rgb[i3 + 1] = p.g;
    this.rgb[i3 + 2] = p.b;
    this.age[i] = 0;
    this.life[i] = p.life;
    this.size0[i] = p.size;
    this.grav[i] = p.gravity;
    this.drag[i] = p.drag;
    this.flick[i] = p.flicker ? 1 : 0;
    if (this.count > this.peak) this.peak = this.count;
  }

  /** Pixels per metre at distance 1 for the current camera and canvas. */
  setPixelScale(px: number): void {
    this.mat.uniforms.uPx.value = px;
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.move(this.count - 1, i);
        this.count--;
        continue;
      }
      const i3 = i * 3;
      const k = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i3] *= k;
      this.vel[i3 + 1] = this.vel[i3 + 1] * k - this.grav[i] * dt;
      this.vel[i3 + 2] *= k;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const t = this.age[i] / this.life[i];
      let a = 1 - t * t;
      if (this.flick[i] && Math.random() < 0.35) a *= 0.15; // glitch blink
      this.alp[i] = a;
      this.siz[i] = this.size0[i] * (1 - 0.5 * t);
      this.col[i3] = this.rgb[i3];
      this.col[i3 + 1] = this.rgb[i3 + 1];
      this.col[i3 + 2] = this.rgb[i3 + 2];
      i++;
    }
    this.geo.setDrawRange(0, this.count);
    for (const name of ATTRS) {
      const attr = this.geo.getAttribute(name) as THREE.BufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, this.count * attr.itemSize);
      attr.needsUpdate = true;
    }
  }

  clear(): void {
    this.count = 0;
    this.geo.setDrawRange(0, 0);
  }

  private move(from: number, to: number): void {
    if (from === to) return;
    const f3 = from * 3;
    const t3 = to * 3;
    for (let k = 0; k < 3; k++) {
      this.pos[t3 + k] = this.pos[f3 + k];
      this.vel[t3 + k] = this.vel[f3 + k];
      this.rgb[t3 + k] = this.rgb[f3 + k];
    }
    this.age[to] = this.age[from];
    this.life[to] = this.life[from];
    this.size0[to] = this.size0[from];
    this.grav[to] = this.grav[from];
    this.drag[to] = this.drag[from];
    this.flick[to] = this.flick[from];
  }

  dispose(): void {
    this.geo.dispose();
    this.mat.dispose();
  }
}
