import * as THREE from "three";
import { CapsuleSkin, type CharacterSkin } from "../game/animation/skin.ts";
import { instanceGLTF } from "../game/assets.ts";

/**
 * Shared visual layer for the glb characters (JUNO, Husk, ANCHORMAN): loads the model, turns
 * its materials into a 3-step toon ramp with a rim light, adds an inverted-hull outline, and runs
 * a small clip controller (looping state + one-shots that crossfade back). Each character only
 * declares a SkinProfile (data) in its <name>_skin.ts.
 *
 * The capsule stand-in shows until the glb has loaded (or forever if it fails to load).
 */

export interface StateDef {
  clip: string;
  loop?: boolean;
  /** Ground speed (m/s) the clip was authored for: setSpeed scales the clip's playback rate. */
  speed?: number;
}

export interface SkinProfile {
  /** Path under public/assets/. */
  path: string;
  height: number;
  capsule: { color: string; radius: number };
  /** Looping / held states (setState). Any clip name also works as a state. */
  states: Record<string, StateDef>;
  /** clip → clip to use when the model lacks it (followed in a chain). */
  fallbacks?: Record<string, string>;
  /** One-shot clips that hold their last pose instead of returning to the state (die, down). */
  hold?: string[];
  /** Outline thickness in metres (inverted hull); 0 disables it. */
  outline: number;
  outlineColor?: string;
  /** Default rim colour (sRGB); setTint replaces it. */
  rim: string;
  rimStrength?: number;
  /** Lowest lit level as a fraction of albedo (shadow side included), so the toon colours stay
   *  readable on the dark night street. Default 0.45 (white albedo stays under the 0.75 bloom threshold); 0 = pure lighting. */
  ambientFloor?: number;
  /** Node whose world position is weaponTip() (a glTF node name); falls back to tipFallback. */
  tip?: string;
  tipFallback?: string;
  /** Uniform scale applied to the model root (for variants such as the dasher). */
  scale?: number;
  /** Multiplies the base colour of every material (variant recolour, sRGB). */
  colorize?: string;
}

const FADE = 0.12;

let ramp: THREE.DataTexture | null = null;
/** 3-band toon ramp (shadow / mid / lit), nearest-filtered so the bands stay hard. */
function toonRamp(): THREE.DataTexture {
  if (ramp) return ramp;
  const steps = [110, 185, 255];
  const data = new Uint8Array(steps.length * 4);
  for (const [i, v] of steps.entries()) data.set([v, v, v, 255], i * 4);
  ramp = new THREE.DataTexture(data, steps.length, 1, THREE.RGBAFormat);
  ramp.minFilter = THREE.NearestFilter;
  ramp.magFilter = THREE.NearestFilter;
  ramp.generateMipmaps = false;
  ramp.needsUpdate = true;
  return ramp;
}

interface ToonUniforms {
  uRim: { value: THREE.Color };
  uRimStrength: { value: number };
  uFlash: { value: number };
  uFloor: { value: number };
}

// one function object so every toon material shares one shader program
function toonCompile(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, this.userData.toon as ToonUniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "void main() {",
      "uniform vec3 uRim;\nuniform float uRimStrength;\nuniform float uFlash;\nuniform float uFloor;\nvoid main() {",
    )
    .replace(
      "#include <opaque_fragment>",
      `// ambient floor: neon + a dim moon left the characters as silhouettes (main, 2026-12-09)
      outgoingLight = max(outgoingLight, diffuseColor.rgb * uFloor);
      float rimF = 1.0 - max(dot(normalize(normal), normalize(vViewPosition)), 0.0);
      outgoingLight += uRim * smoothstep(0.55, 0.9, rimF) * uRimStrength;
      outgoingLight = mix(outgoingLight, vec3(1.0), uFlash);
      #include <opaque_fragment>`,
    );
}

function outlineCompile(this: THREE.Material, shader: THREE.WebGLProgramParametersWithUniforms): void {
  shader.uniforms.uOutline = this.userData.outline;
  shader.vertexShader = shader.vertexShader
    .replace("void main() {", "uniform float uOutline;\nvoid main() {")
    // pushed in bind space before skinning: the hull follows the bones like the body
    .replace("#include <skinning_vertex>", "transformed += normalize(normal) * uOutline;\n#include <skinning_vertex>");
}

export class ToonSkin implements CharacterSkin {
  readonly object = new THREE.Group();
  readonly loaded: Promise<void>;
  private placeholder: CapsuleSkin | null;
  private model: THREE.Object3D | null = null;
  private mixer: THREE.AnimationMixer | null = null;
  private actions = new Map<string, THREE.AnimationAction>();
  private materials: THREE.Material[] = [];
  private uniforms: ToonUniforms;
  private tipNode: THREE.Object3D | null = null;
  private state = "";
  private stateDef: StateDef | null = null;
  private base: THREE.AnimationAction | null = null;
  private shot: THREE.AnimationAction | null = null;
  private holding = false;
  private speed = 0;
  private flashT = 0;
  private disposed = false;

  constructor(readonly profile: SkinProfile) {
    this.placeholder = new CapsuleSkin(profile.capsule.color, profile.height, profile.capsule.radius);
    this.object.add(this.placeholder.object);
    this.uniforms = {
      uRim: { value: new THREE.Color(profile.rim) },
      uRimStrength: { value: profile.rimStrength ?? 0.35 },
      uFlash: { value: 0 },
      uFloor: { value: profile.ambientFloor ?? 0.45 },
    };
    this.loaded = this.load().catch((e) => {
      console.warn(`[skin] ${profile.path} failed to load, keeping the capsule`, e);
    });
  }

  /** Clip names in the model (for the showroom and tests). */
  clipNames(): string[] {
    return [...this.actions.keys()];
  }

  private async load(): Promise<void> {
    const { scene, animations } = await instanceGLTF(this.profile.path);
    if (this.disposed) return;
    const p = this.profile;
    if (p.scale) scene.scale.setScalar(p.scale);
    const tint = p.colorize ? new THREE.Color(p.colorize) : null;
    const outlineMat = p.outline > 0 ? this.makeOutlineMaterial() : null;
    const meshes: THREE.Mesh[] = [];
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
      if (p.tip && o.name === p.tip) this.tipNode = o;
    });
    if (!this.tipNode && p.tipFallback) this.tipNode = scene.getObjectByName(p.tipFallback) ?? null;
    for (const mesh of meshes) {
      mesh.castShadow = true;
      mesh.frustumCulled = false; // skinned bounds follow the bind pose, not the animation
      const src = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const toon = src.map((m) => this.toonize(m as THREE.MeshStandardMaterial, tint));
      mesh.material = Array.isArray(mesh.material) ? toon : toon[0];
      if (outlineMat && !mesh.userData.noOutline && !mesh.name.includes("blade_glow")) {
        const hull = (mesh as THREE.SkinnedMesh).isSkinnedMesh
          ? new THREE.SkinnedMesh(mesh.geometry, outlineMat)
          : new THREE.Mesh(mesh.geometry, outlineMat);
        if ((hull as THREE.SkinnedMesh).isSkinnedMesh) {
          const sm = mesh as THREE.SkinnedMesh;
          (hull as THREE.SkinnedMesh).bind(sm.skeleton, sm.bindMatrix);
        }
        hull.name = `${mesh.name}_outline`;
        hull.frustumCulled = false;
        hull.position.copy(mesh.position);
        hull.quaternion.copy(mesh.quaternion);
        hull.scale.copy(mesh.scale);
        mesh.parent?.add(hull);
      }
    }
    this.model = scene;
    this.mixer = new THREE.AnimationMixer(scene);
    for (const clip of animations) this.actions.set(clip.name, this.mixer.clipAction(clip));
    this.mixer.addEventListener("finished", (e) => this.onFinished(e.action));
    if (this.placeholder) {
      this.object.remove(this.placeholder.object);
      this.placeholder.dispose();
      this.placeholder = null;
    }
    this.object.add(scene);
    const s = this.state || "idle";
    this.state = "";
    this.setState(s);
  }

  private toonize(src: THREE.MeshStandardMaterial, tint: THREE.Color | null): THREE.Material {
    const m = new THREE.MeshToonMaterial({
      name: src.name,
      color: src.color.clone(),
      map: src.map,
      gradientMap: toonRamp(),
      emissive: src.emissive?.clone() ?? new THREE.Color(0),
      emissiveMap: src.emissiveMap,
      emissiveIntensity: src.emissiveIntensity ?? 1,
      transparent: src.transparent,
      alphaTest: src.alphaTest,
      side: src.side,
    });
    if (tint) m.color.multiply(tint);
    m.userData.toon = this.uniforms;
    m.onBeforeCompile = toonCompile;
    this.materials.push(m);
    return m;
  }

  private makeOutlineMaterial(): THREE.Material {
    const m = new THREE.MeshBasicMaterial({
      color: new THREE.Color(this.profile.outlineColor ?? "#07060d"),
      side: THREE.BackSide,
    });
    m.userData.outline = { value: this.profile.outline };
    m.onBeforeCompile = outlineCompile;
    this.materials.push(m);
    return m;
  }

  private resolve(name: string): THREE.AnimationAction | null {
    const seen = new Set<string>();
    let n: string | undefined = name;
    while (n && !seen.has(n)) {
      seen.add(n);
      const key: string = n;
      const clip: string = this.profile.states[key]?.clip ?? key;
      const a = this.actions.get(clip);
      if (a) return a;
      n = this.profile.fallbacks?.[key] ?? (clip !== key ? this.profile.fallbacks?.[clip] : undefined);
    }
    return null;
  }

  setState(state: string): void {
    if (state === this.state) return;
    this.state = state;
    this.placeholder?.setState(state);
    if (!this.mixer) return;
    this.stateDef = this.profile.states[state] ?? null;
    const next = this.resolve(state);
    const held = this.holding;
    this.holding = false;
    if (!next) return;
    const loop = this.stateDef?.loop ?? true;
    const prev = this.base;
    this.base = next;
    if (prev === next && !this.shot) return;
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    next.clampWhenFinished = !loop;
    next.setEffectiveTimeScale(this.rate());
    if (this.shot && !held && this.shot.isRunning()) {
      // an attack is playing: the new state takes over when it ends
      next.setEffectiveWeight(0).play();
      return;
    }
    // a held pose (die / down) or a finished shot gives way at once
    this.shot?.fadeOut(FADE);
    this.shot = null;
    next.setEffectiveWeight(1).fadeIn(FADE).play();
    if (prev && prev !== next) prev.fadeOut(FADE);
  }

  /** Drop any one-shot (also a held die / down pose) and return to the current state. */
  stop(): void {
    if (!this.shot) return;
    this.holding = false;
    this.shot.fadeOut(FADE);
    this.shot = null;
    if (this.base) {
      this.base.enabled = true;
      this.base.setEffectiveTimeScale(this.rate());
      this.base.fadeIn(FADE).play();
    }
  }

  private rate(): number {
    const v = this.stateDef?.speed;
    if (!v) return 1;
    return THREE.MathUtils.clamp(this.speed / v, 0.6, 1.8);
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.placeholder?.setSpeed(speed);
    if (this.base && !this.shot && this.stateDef?.speed) this.base.setEffectiveTimeScale(this.rate());
  }

  play(clip: string, seconds?: number): void {
    this.placeholder?.play(clip);
    const a = this.resolve(clip);
    if (!a) return;
    const prev = this.shot;
    a.reset();
    a.setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = true;
    a.setEffectiveTimeScale(seconds && seconds > 0 ? a.getClip().duration / seconds : 1);
    a.setEffectiveWeight(1);
    // short fade: combat timing is authored in gameplay, the pose must arrive at once
    a.fadeIn(0.05).play();
    if (prev && prev !== a) prev.fadeOut(0.05);
    if (this.base && this.base !== a) this.base.fadeOut(0.05);
    this.shot = a;
    this.holding = (this.profile.hold ?? []).includes(clip);
  }

  private onFinished(action: THREE.AnimationAction): void {
    if (action !== this.shot) return;
    if (this.holding) return;
    this.shot = null;
    const base = this.base;
    if (base && base !== action) {
      base.enabled = true;
      base.setEffectiveTimeScale(this.rate());
      base.fadeIn(0.18).play();
    }
    action.fadeOut(0.18);
  }

  setTint(hex: string): void {
    this.uniforms.uRim.value.set(hex);
    // capped: main's bloom (threshold 0.75) turned a 0.9 rim into a glow blob (main, 2026-12-08)
    this.uniforms.uRimStrength.value = Math.max(this.uniforms.uRimStrength.value, 0.5);
    this.placeholder?.setTint(hex);
  }

  flash(intensity: number): void {
    this.flashT = THREE.MathUtils.clamp(intensity, 0, 1);
    this.placeholder?.flash(intensity);
  }

  weaponTip(out: THREE.Vector3): boolean {
    if (this.tipNode) {
      this.tipNode.getWorldPosition(out);
      return true;
    }
    if (this.placeholder) return this.placeholder.weaponTip(out);
    return false;
  }

  update(dt: number): void {
    this.placeholder?.update(dt);
    this.mixer?.update(dt);
    if (this.flashT > 0) this.flashT = Math.max(0, this.flashT - dt * 7);
    this.uniforms.uFlash.value = this.flashT * 0.85;
  }

  dispose(): void {
    this.disposed = true;
    this.placeholder?.dispose();
    this.mixer?.stopAllAction();
    for (const m of this.materials) m.dispose();
    this.materials = [];
    this.model?.removeFromParent();
  }
}
