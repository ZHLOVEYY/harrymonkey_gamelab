import * as THREE from "three";
import { additive, FOG_GLSL, fogUniforms, rng } from "./util.ts";

/**
 * Rain, splashes and steam — all GPU-animated (positions computed in the vertex shader from a
 * seed and time), one draw call each. Rain and splashes wrap around the camera so the volume
 * is always filled wherever a camera or a cut-in looks.
 */

export interface Weather {
  group: THREE.Group;
  update(time: number, camera: THREE.Camera): void;
  /** Share of the rain still falling, 0..1 (thins out when the signal is restored). */
  density: number;
  dispose(): void;
}

const RAIN_BOX = new THREE.Vector3(44, 22, 44);

export function createWeather(scene: THREE.Scene, vents: [number, number][]): Weather {
  const R = rng(99);
  const fog = fogUniforms(scene);
  const shared = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector3() }, uRain: { value: 1 }, ...fog };

  // rain: line segments, two vertices per drop
  const DROPS = 9000;
  const seeds = new Float32Array(DROPS * 2 * 4);
  for (let i = 0; i < DROPS; i++) {
    const s = [R(), R(), R(), 0.8 + R() * 0.4];
    seeds.set([...s.slice(0, 3), 0], i * 8);
    seeds.set([...s.slice(0, 3), 1], i * 8 + 4);
    seeds[i * 8 + 3] = 0;
    seeds[i * 8 + 7] = s[3];
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(DROPS * 2 * 3), 3));
  rainGeo.setAttribute("aSeed", new THREE.BufferAttribute(seeds, 4));
  rainGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const rainMat = additive({
    uniforms: { ...shared, uBox: { value: RAIN_BOX } },
    vertexShader: /* glsl */ `
attribute vec4 aSeed; uniform float uTime; uniform vec3 uCenter; uniform vec3 uBox; uniform float uRain;
varying float vA; varying float vDepth; varying vec3 vTint;
void main() {
  float speed = 17.0 + aSeed.z * 6.0;
  vec3 wind = vec3(1.6, 0.0, 0.7);
  vec3 p;
  p.xz = mod(aSeed.xz * uBox.xz - uCenter.xz + uBox.xz * 0.5 + wind.xz * uTime, uBox.xz) - uBox.xz * 0.5 + uCenter.xz;
  p.y = mod(aSeed.y * uBox.y - uTime * speed, uBox.y) - 0.5;
  float len = aSeed.w > 0.0 ? 0.55 * aSeed.w : 0.0;
  p -= normalize(vec3(wind.x, -speed, wind.z)) * len;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vDepth = -mv.z;
  vA = aSeed.w > 0.0 ? 0.0 : 1.0;
  // thinning: drops above the density share go dark (one stable subset, no popping)
  vA *= step(fract(aSeed.x * 7.31 + aSeed.y * 3.17), uRain);
  // tint by where the drop is: magenta west, cyan east, warm near the south
  vTint = mix(vec3(0.75, 0.85, 1.0), mix(vec3(1.0, 0.45, 0.8), vec3(0.4, 0.95, 1.0), smoothstep(-15.0, 15.0, p.x)), 0.45);
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
varying float vA; varying float vDepth; varying vec3 vTint;
${FOG_GLSL}
void main() {
  float near = smoothstep(0.6, 3.0, vDepth);
  gl_FragColor = vec4(vTint * 0.32 * vA * near * fogFade(vDepth * 0.7), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.name = "rain";
  rain.frustumCulled = false;
  rain.renderOrder = 5;

  // splashes on the ground around the camera
  const SPL = 1800;
  const sSeed = new Float32Array(SPL * 3);
  for (let i = 0; i < SPL; i++) sSeed.set([R(), R(), R()], i * 3);
  const splGeo = new THREE.BufferGeometry();
  splGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SPL * 3), 3));
  splGeo.setAttribute("aSeed", new THREE.BufferAttribute(sSeed, 3));
  const splMat = additive({
    uniforms: { ...shared, uPx: { value: 1 } },
    vertexShader: /* glsl */ `
attribute vec3 aSeed; uniform float uTime; uniform vec3 uCenter; uniform float uPx; uniform float uRain;
varying float vLife; varying float vDepth;
void main() {
  float cyc = uTime * (2.2 + aSeed.z) + aSeed.z * 10.0;
  float k = floor(cyc);
  vLife = fract(cyc);
  vec2 jitter = fract(vec2(sin(k * 12.9898 + aSeed.x * 78.2), sin(k * 39.346 + aSeed.y * 11.1)) * 43758.5453);
  vec2 xz = (fract(aSeed.xy + jitter * 0.37) - 0.5) * 36.0 + floor(uCenter.xz);
  vec4 mv = modelViewMatrix * vec4(xz.x, 0.03, xz.y, 1.0);
  vDepth = -mv.z;
  gl_PointSize = uPx * clamp((1.0 + vLife * 5.0) * 5.0 / max(vDepth, 0.5), 1.0, 9.0) * step(aSeed.z, uRain);
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
varying float vLife; varying float vDepth;
${FOG_GLSL}
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float ring = smoothstep(0.55, 0.85, r) * smoothstep(1.0, 0.85, r);
  gl_FragColor = vec4(vec3(0.7, 0.8, 1.0) * ring * pow(1.0 - vLife, 2.0) * 0.3 * smoothstep(1.5, 4.0, vDepth) * fogFade(vDepth), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const splashes = new THREE.Points(splGeo, splMat);
  splashes.name = "splashes";
  splashes.frustumCulled = false;

  // steam from the manholes
  const PER = 70;
  const steamN = vents.length * PER;
  const stPos = new Float32Array(steamN * 3);
  const stSeed = new Float32Array(steamN * 3);
  vents.forEach(([x, z], v) => {
    for (let i = 0; i < PER; i++) {
      const k = v * PER + i;
      stPos.set([x, 0, z], k * 3);
      stSeed.set([R(), R(), R()], k * 3);
    }
  });
  const stGeo = new THREE.BufferGeometry();
  stGeo.setAttribute("position", new THREE.BufferAttribute(stPos, 3));
  stGeo.setAttribute("aSeed", new THREE.BufferAttribute(stSeed, 3));
  stGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 60);
  const stMat = additive({
    uniforms: { ...shared, uPx: { value: 1 } },
    vertexShader: /* glsl */ `
attribute vec3 aSeed; uniform float uTime; uniform float uPx; varying float vLife; varying float vDepth;
void main() {
  vLife = fract(uTime / 3.2 + aSeed.x);
  vec3 p = position;
  float t = vLife;
  p.y += t * 3.4;
  p.x += sin(uTime * 0.9 + aSeed.y * 6.28) * 0.25 * t + (aSeed.z - 0.5) * 1.2 * t + t * t * 0.9;
  p.z += cos(uTime * 0.7 + aSeed.z * 6.28) * 0.25 * t + (aSeed.y - 0.5) * 1.2 * t;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vDepth = -mv.z;
  gl_PointSize = uPx * (60.0 + 260.0 * t) / max(vDepth, 0.5);
  gl_Position = projectionMatrix * mv;
}`,
    fragmentShader: /* glsl */ `
varying float vLife; varying float vDepth;
${FOG_GLSL}
void main() {
  float r = length(gl_PointCoord - 0.5) * 2.0;
  float a = smoothstep(1.0, 0.0, r) * smoothstep(0.0, 0.12, vLife) * (1.0 - vLife);
  gl_FragColor = vec4(vec3(0.62, 0.55, 0.78) * a * 0.075 * fogFade(vDepth), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const steam = new THREE.Points(stGeo, stMat);
  steam.name = "steam";

  const group = new THREE.Group();
  group.name = "weather";
  group.add(rain, splashes, steam);
  const camPos = new THREE.Vector3();
  return {
    group,
    get density() {
      return shared.uRain.value;
    },
    set density(v: number) {
      shared.uRain.value = v;
    },
    update(time, camera) {
      shared.uTime.value = time;
      camera.getWorldPosition(camPos);
      shared.uCenter.value.copy(camPos);
      const px = window.devicePixelRatio || 1;
      splMat.uniforms.uPx.value = px;
      stMat.uniforms.uPx.value = px;
    },
    dispose() {
      rainGeo.dispose();
      rainMat.dispose();
      splGeo.dispose();
      splMat.dispose();
      stGeo.dispose();
      stMat.dispose();
    },
  };
}
