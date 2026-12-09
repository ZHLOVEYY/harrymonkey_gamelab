import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GameNode } from "../../game/node.ts";
import { type Billboard, createBillboard } from "./billboard.ts";
import { type Buildings, createBuildings } from "./buildings.ts";
import { BILLBOARD, CENTRE_FREE, GROUND_SIZE, WALK } from "./layout.ts";
import { createPosters, type Posters } from "./posters.ts";
import { type Collider, createProps, type Props } from "./props.ts";
import { createSigns, RESTORE_FLICKER, RESTORE_SPEED, type Signs } from "./signs.ts";
import { Story, type StoryBeat } from "./story.ts";
import { boxCollider, GeoBuilder, REFLECT_LAYER, syncFog } from "./util.ts";
import { createWeather, type Weather } from "./weather.ts";
import { createWetGround, type WetGround } from "./wet_ground.ts";

/**
 * The static_ward set — level kind "static_ward_set".
 * Owns the wet ground, buildings, neon signs, the Dead Channel billboard, props, weather, sky,
 * the neon environment map, the set's point lights and every static collider (boundary walls
 * + props). Reacts to run / boss events (billboard breach, red phase 2, glitches on boss hits)
 * and exposes breachBillboard() / glitchBillboard() for the run director. Group "environment".
 * Story beats of a run (story.ts): broadcast boot at the intro, Dead Channel's grip while waves
 * run, "signal restored" when THE ANCHORMAN dies, SIGNAL LOST on a fail.
 */

/** Billboard centre on the ground plane: origin of the "signal restored" ripple. */
const ORIGIN = new THREE.Vector2(0, BILLBOARD.z);
const SICK = [new THREE.Color("#d23cff"), new THREE.Color("#4dff5a")];
const WARM = new THREE.Color("#ffc58a");
const FOG_DAWN = new THREE.Color().setStyle("#3a2030");
export class StaticWardSet extends GameNode {
  private ground!: WetGround;
  private buildings!: Buildings;
  private signs!: Signs;
  private billboard!: Billboard;
  private props!: Props;
  private weather!: Weather;
  private posters!: Posters;
  private time = 0;
  private breachLeft = 0;
  private spillLight!: THREE.PointLight;
  private signLights: { light: THREE.PointLight; base: number; phase: number; color: THREE.Color; dist: number }[] = [];
  private lampLights: { light: THREE.PointLight; color: THREE.Color; dist: number }[] = [];
  /** The level's hemi / moon lights (not ours): dipped by the grip, put back on dispose. */
  private levelLights: { light: THREE.Light; base: number; color: THREE.Color }[] = [];
  private fogBase: { near: number; far: number; color: THREE.Color } | null = null;
  readonly story = new Story();
  private bodies: import("@dimforge/rapier3d").RigidBody[] = [];
  private envMap: THREE.Texture | null = null;
  private off: (() => void)[] = [];
  private disposables: { dispose(): void }[] = [];
  private colliders: Collider[] = [];

  constructor() {
    super("static_ward_set");
    this.addToGroup("environment");
  }

  ready(): void {
    const game = this.game;
    const scene = game.scene;
    const root = this.object;

    this.ground = createWetGround(game.renderer);
    root.add(this.ground.mesh);

    this.buildings = createBuildings();
    root.add(this.buildings.group);

    // opaque prop builder shared by signs (plates), billboard (gantry) and props
    const propB = new GeoBuilder();
    const glowB = new GeoBuilder();
    this.signs = createSigns(scene, propB);
    root.add(this.signs.mesh);
    this.billboard = createBillboard(scene, propB);
    root.add(this.billboard.group);
    this.props = createProps(scene, propB, glowB);
    root.add(this.props.group);
    const propMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
    const propMesh = new THREE.Mesh(propB.build(), propMat);
    propMesh.name = "props_static";
    propMesh.castShadow = true;
    propMesh.receiveShadow = true;
    const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const glowMesh = new THREE.Mesh(glowB.build(), glowMat);
    glowMesh.name = "props_glow";
    glowMesh.layers.enable(REFLECT_LAYER);
    this.posters = createPosters();
    root.add(propMesh, glowMesh, this.posters.mesh);
    this.disposables.push(propMesh.geometry, propMat, glowMesh.geometry, glowMat);

    this.weather = createWeather(scene, [
      [-14, -10],
      [14.5, -12],
      [-13, 14],
      [9.5, 13],
      [3, -3.5],
    ]);
    root.add(this.weather.group);

    root.add(this.createSky());

    // neon-tinted environment for PBR sheen (characters, props); removed on unload
    const pmrem = new THREE.PMREMGenerator(game.renderer);
    const envScene = new RoomEnvironment();
    envScene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshBasicMaterial | THREE.MeshLambertMaterial | undefined;
      if (m && "emissive" in m && m.emissive) m.emissive.multiply(new THREE.Color("#c77dff"));
      if (m && "color" in m && m.color && !("emissive" in m)) m.color.multiply(new THREE.Color("#6a5a9a"));
    });
    this.envMap = pmrem.fromScene(envScene, 0.04).texture;
    envScene.dispose();
    pmrem.dispose();
    scene.environment = this.envMap;
    scene.environmentIntensity = 0.35;

    // a few real lights: billboard spill, the strongest signs, the plaza lamps
    this.spillLight = new THREE.PointLight("#c9d4ff", 60, 34, 1.6);
    this.spillLight.position.set(0, BILLBOARD.y + 2.5, BILLBOARD.z + 4.5);
    root.add(this.spillLight);
    for (const s of this.signs.lights.slice(0, 5)) {
      const l = new THREE.PointLight(s.color, 22, 16, 1.7);
      l.position.copy(s.pos);
      root.add(l);
      this.signLights.push({
        light: l,
        base: 22,
        phase: Math.random() * 10,
        color: l.color.clone(),
        dist: ORIGIN.distanceTo(new THREE.Vector2(s.pos.x, s.pos.z)),
      });
    }
    for (const s of this.props.lampLights.slice(0, 4)) {
      const l = new THREE.PointLight(s.color, 18, 12, 1.7);
      l.position.copy(s.pos);
      root.add(l);
      this.lampLights.push({
        light: l,
        color: l.color.clone(),
        dist: ORIGIN.distanceTo(new THREE.Vector2(s.pos.x, s.pos.z)),
      });
    }
    scene.traverse((o) => {
      const l = o as THREE.Light;
      if ((l as THREE.HemisphereLight).isHemisphereLight || (l as THREE.DirectionalLight).isDirectionalLight)
        this.levelLights.push({ light: l, base: l.intensity, color: l.color.clone() });
    });
    const fog = scene.fog as THREE.Fog | null;
    if (fog?.isFog) this.fogBase = { near: fog.near, far: fog.far, color: fog.color.clone() };

    this.buildColliders();
    this.listen();

    game.probes.set("environment", () => ({
      colliders: this.colliders.length + 5,
      centreFree: this.centreFree(),
      breach: +this.billboard.breach.toFixed(2),
      phase2: this.billboard.phase2,
      triangles: this.triangles(),
      story: {
        mode: this.story.mode,
        power: +this.story.power.toFixed(2),
        screen: this.story.screen,
        grip: +this.story.grip.toFixed(2),
        restore: +this.story.restore.toFixed(2),
        rain: +this.weather.density.toFixed(2),
        fogFar: +((this.game.scene.fog as THREE.Fog | null)?.far ?? 0).toFixed(1),
      },
    }));
    game.commands.set("env_story", (beat) => {
      const b = String(beat ?? "") as StoryBeat;
      if (!["boot", "live", "restore", "fail", "reset"].includes(b))
        throw new Error(`env_story: boot | live | restore | fail | reset (got "${b}")`);
      this.story.beat(b);
      return this.story.mode;
    });
    game.commands.set("env_drawcalls", () => this.measureDrawCalls());
    game.commands.set("billboard_glitch", (a) => this.glitchBillboard(Number(a ?? 1)));
    game.commands.set("billboard_breach", (s) => this.breachBillboard(Number(s ?? 3)));
    game.commands.set("billboard_phase2", (on) => {
      this.billboard.phase2 = on !== false && on !== "false" && on !== 0;
    });
  }

  /** Flood the screen with static and bulge it for `seconds` (the boss coming through). */
  breachBillboard(seconds = 3): void {
    this.breachLeft = seconds;
    this.billboard.glitch(1.2);
  }

  glitchBillboard(amount = 1): void {
    this.billboard.glitch(amount);
  }

  update(dt: number): void {
    // dt is world time: perfect-dodge slow-mo slows the rain and the flicker too (intended)
    this.time += dt;
    const t = this.time;
    if (this.breachLeft > 0) {
      this.breachLeft -= dt;
      this.billboard.breach = 1;
    } else this.billboard.breach = 0;
    this.ground.update(t);
    this.buildings.update(t);
    this.signs.update(t);
    this.billboard.update(t, dt);
    this.props.update(t);
    this.weather.update(t, this.game.camera);
    this.applyStory(dt);
    this.spillLight.color.copy(this.billboard.spill);
    this.spillLight.intensity = 55 + 25 * this.billboard.breach + Math.sin(t * 37) * 3;
  }

  /** Story beats → billboard, signs, windows, lights, rain and fog (story.ts). */
  private applyStory(dt: number): void {
    // world dt like the rest of the set: in perfect-dodge slow-mo the beats run slower too
    const st = this.story;
    const burst = st.update(dt);
    if (burst > 0) this.billboard.glitch(burst);
    this.billboard.power = st.power;
    this.billboard.screen = st.screen;
    this.signs.setStory(st.grip, st.restore);
    this.buildings.setRestore(st.restore, ORIGIN, RESTORE_SPEED);
    // street lamps dip with the grip and come back with the wave (they stand near the plaza)
    const lampGrip = st.gripAt(14, RESTORE_SPEED);
    this.props.setLampLevel(1 - 0.5 * lampGrip);
    const t = this.time;
    this.signLights.forEach((s, i) => {
      const g = st.gripAt(s.dist, RESTORE_SPEED);
      const warm = st.restoredAt(s.dist, RESTORE_SPEED, RESTORE_FLICKER);
      const stutter = st.restoredAt(s.dist, RESTORE_SPEED) && !warm ? (Math.sin(t * 70 + i) > 0 ? 1.3 : 0.1) : 1;
      s.light.color.copy(s.color).lerp(SICK[i % 2], g * 0.6);
      if (warm) s.light.color.lerp(WARM, 0.3);
      s.light.intensity =
        s.base * (0.92 + 0.08 * Math.sin(t * 50 + s.phase)) * (1 - 0.4 * g) * (warm ? 1.2 : 1) * stutter;
    });
    for (const l of this.lampLights) {
      const g = st.gripAt(l.dist, RESTORE_SPEED);
      l.light.color.copy(l.color);
      if (st.restoredAt(l.dist, RESTORE_SPEED, RESTORE_FLICKER)) l.light.color.lerp(WARM, 0.3);
      l.light.intensity = 18 * (1 - 0.55 * g);
    }
    // the moon / sky light dips under the grip; after the restore it comes back warmer, brighter
    for (const l of this.levelLights) {
      l.light.intensity = l.base * (1 - 0.4 * lampGrip + 0.3 * st.lift);
      l.light.color.copy(l.color).lerp(WARM, 0.25 * st.lift);
    }
    this.weather.density = 1 - 0.6 * st.lift;
    const fog = this.game.scene.fog as THREE.Fog | null;
    if (fog?.isFog && this.fogBase) {
      fog.near = this.fogBase.near + 6 * st.lift;
      fog.far = this.fogBase.far + 34 * st.lift;
      fog.color.copy(this.fogBase.color).lerp(FOG_DAWN, 0.3 * st.lift);
      syncFog(this.game.scene);
    }
  }

  dispose(): void {
    for (const f of this.off) f();
    for (const l of this.levelLights) {
      l.light.intensity = l.base;
      l.light.color.copy(l.color);
    }
    for (const b of this.bodies) this.game.physics?.removeBody(b);
    this.ground.dispose();
    this.buildings.dispose();
    this.signs.dispose();
    this.billboard.dispose();
    this.props.dispose();
    this.weather.dispose();
    this.posters.dispose();
    for (const d of this.disposables) d.dispose();
    if (this.game.scene.environment === this.envMap) this.game.scene.environment = null;
    this.envMap?.dispose();
    for (const k of ["env_drawcalls", "billboard_glitch", "billboard_breach", "billboard_phase2", "env_story"])
      this.game.commands.delete(k);
    this.game.probes.delete("environment");
  }

  private listen(): void {
    const ev = this.game.events;
    this.off.push(
      ev.on("run:phase", (p) => {
        if (p.phase === "boss") this.breachBillboard(3);
        if (p.phase !== "boss") this.billboard.phase2 = false;
        if (p.phase === "intro") this.story.boot();
        else if (p.phase === "wave" || p.phase === "boss") this.story.live();
        else if (p.phase === "title") this.story.reset();
      }),
      ev.on("run:end", (e) => {
        if (e.result === "clear") this.story.restoreSignal();
        else this.story.fail();
      }),
      ev.on("enemy:spawn", (e) => {
        if (e.kind === "anchorman") this.breachBillboard(2.5);
      }),
      ev.on("boss:hp", (b) => {
        this.billboard.phase2 = b.phase >= 2 && b.hp > 0;
      }),
      ev.on("combat:hit", (h) => {
        if (h.kind === "anchorman") this.billboard.glitch(h.crit ? 0.8 : 0.3);
      }),
      ev.on("enemy:died", (e) => {
        if (e.kind === "anchorman") {
          this.billboard.glitch(1.5);
          this.story.restoreSignal();
        }
      }),
      ev.on("fx:shake", (s) => {
        if (s.strength > 0.5) this.billboard.glitch(0.4);
      }),
    );
  }

  private buildColliders(): void {
    const physics = this.game.physics;
    if (!physics) {
      console.warn("static_ward_set: level has no physics, colliders skipped");
      return;
    }
    // ground (top at y = 0) and the four boundary walls (invisible; the set's barricades,
    // facades and the billboard sell them)
    this.bodies.push(boxCollider(physics, 0, -0.25, 0, GROUND_SIZE, 0.5, GROUND_SIZE));
    const wh = 12;
    const cx = (WALK.minX + WALK.maxX) / 2;
    const cz = (WALK.minZ + WALK.maxZ) / 2;
    const spanX = WALK.maxX - WALK.minX + 2;
    const spanZ = WALK.maxZ - WALK.minZ + 2;
    this.bodies.push(boxCollider(physics, WALK.minX - 0.5, wh / 2, cz, 1, wh, spanZ));
    this.bodies.push(boxCollider(physics, WALK.maxX + 0.5, wh / 2, cz, 1, wh, spanZ));
    this.bodies.push(boxCollider(physics, cx, wh / 2, WALK.minZ - 0.5, spanX, wh, 1));
    this.bodies.push(boxCollider(physics, cx, wh / 2, WALK.maxZ + 0.5, spanX, wh, 1));
    this.colliders = [...this.props.colliders, ...this.posters.colliders].filter((c) => {
      // only what a player can reach; the rest is decoration outside the walls
      const inside = c.x > WALK.minX - 1 && c.x < WALK.maxX + 1 && c.z > WALK.minZ - 1 && c.z < WALK.maxZ + 1;
      if (inside) this.bodies.push(boxCollider(physics, c.x, c.y, c.z, c.w, c.h, c.d, c.yaw ?? 0));
      return inside;
    });
  }

  private centreFree(): boolean {
    return this.colliders.every((c) => Math.hypot(c.x, c.z) - Math.hypot(c.w, c.d) / 2 >= CENTRE_FREE - 0.5);
  }

  private triangles(): number {
    let n = 0;
    this.object.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry) return;
      const g = m.geometry;
      const tris = (g.index ? g.index.count : g.attributes.position.count) / 3;
      n += (m as THREE.InstancedMesh).isInstancedMesh ? tris * (m as THREE.InstancedMesh).count : tris;
    });
    return Math.round(n);
  }

  /** Draw calls of one full frame from the current camera, reflection pass included. */
  private measureDrawCalls(): { calls: number; triangles: number } {
    const r = this.game.renderer;
    const auto = r.info.autoReset;
    r.info.autoReset = false;
    r.info.reset();
    r.render(this.game.scene, this.game.camera);
    const out = { calls: r.info.render.calls, triangles: r.info.render.triangles };
    r.info.autoReset = auto;
    return out;
  }

  private createSky(): THREE.Mesh {
    const geo = new THREE.SphereGeometry(400, 32, 16);
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: { uTime: { value: 0 } },
      // rotation only: the dome is always centred on the camera, at the far plane
      vertexShader: /* glsl */ `varying vec3 vDir; void main() { vDir = normalize(position); vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */ `
varying vec3 vDir;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float y = vDir.y;
  // city glow at the horizon (matches the fog colour), ink black overhead
  vec3 horizon = vec3(0.105, 0.045, 0.16);
  vec3 zenith = vec3(0.012, 0.01, 0.025);
  vec3 col = mix(horizon, zenith, smoothstep(-0.02, 0.45, y));
  // low clouds lit from below by magenta / cyan neon
  vec2 uv = vDir.xz / max(y + 0.15, 0.05) * 1.6;
  float c = n2(uv) * 0.6 + n2(uv * 2.3) * 0.3 + n2(uv * 5.1) * 0.1;
  vec3 tint = mix(vec3(0.5, 0.12, 0.4), vec3(0.1, 0.3, 0.45), n2(uv * 0.3 + 4.0));
  col += tint * smoothstep(0.45, 0.85, c) * smoothstep(0.6, 0.05, y) * smoothstep(-0.05, 0.08, y) * 0.35;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    const sky = new THREE.Mesh(geo, mat);
    sky.name = "sky";
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    sky.layers.enable(REFLECT_LAYER);
    this.disposables.push(geo, mat);
    return sky;
  }
}
