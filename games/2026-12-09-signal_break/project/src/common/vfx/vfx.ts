import * as THREE from "three";
import type { Game, GameSystem } from "../../game/game.ts";
import atlasTable from "./atlases.json";
import { type BurstSpec, EFFECTS, type LayerSpec } from "./effects.ts";
import { type Atlas, BarRing, type LayerKind, LayerMesh } from "./layers.ts";
import { Particles } from "./particles.ts";

// VFX API. Every effect is
// MiniMax Design effect videos recreated frame by frame as flipbook atlases (tools/vfx/), layered
// with procedural rings / pillar / beam / equaliser bars and pixel particles. Everything is pooled
// at boot: spawnVfx() only takes meshes from pools and writes uniforms. Effects run on game time
// (slow-mo slows them, hit-stop freezes them with the world).

export type VfxName =
  | "slash_light" // light combo arc, at the blade, oriented by yaw
  | "slash_heavy" // heavy / 4th hit arc, bigger
  | "hit_spark" // enemy struck
  | "shockwave" // skill "Feedback" ground ring (radius ~4 m)
  | "ult_burst" // ultimate "Drop the Beat" big blast (radius ~7 m)
  | "dodge_glitch" // perfect dodge afterimage / glitch burst on the player
  | "dash_trail" // normal dash streak
  | "enemy_spawn" // static tear a husk climbs out of
  | "enemy_death" // husk dissolves into static
  | "boss_slam" // anchorman ground slam impact
  | "boss_beam" // anchorman broadcast beam (line from position along yaw, length via scale)
  | "player_hurt"; // red static on the player

export const VFX_NAMES: readonly VfxName[] = [
  "slash_light",
  "slash_heavy",
  "hit_spark",
  "shockwave",
  "ult_burst",
  "dodge_glitch",
  "dash_trail",
  "enemy_spawn",
  "enemy_death",
  "boss_slam",
  "boss_beam",
  "player_hurt",
];

/**
 * Effects the VFX system fires by itself from combat events — gameplay must NOT spawn these
 * again for the same event. Everything else (slashes, shockwave, ult, boss_slam, boss_beam) is
 * spawned by gameplay at the moment its hitbox becomes active.
 */
export const AUTO_FIRED: Record<string, VfxName> = {
  "combat:hit (target enemy)": "hit_spark",
  "player:hurt": "player_hurt",
  "player:dodge (perfect)": "dodge_glitch",
  "player:move (dash)": "dash_trail",
  "enemy:spawn": "enemy_spawn",
  "enemy:died": "enemy_death",
};

export interface VfxOptions {
  position: THREE.Vector3;
  /** Facing in radians (three.js yaw, 0 = looking down -Z). */
  yaw?: number;
  /** Uniform size multiplier (1 = the contract size). */
  scale?: number;
  /** sRGB hex tint (co-op player colour). */
  color?: string;
  /** Follow this object while the effect lives. */
  follow?: THREE.Object3D;
}

interface AtlasEntry {
  file: string;
  cols: number;
  rows: number;
  frames: number;
}

const POOL: Record<LayerKind | "bars", number> = { flip: 72, ring: 24, pillar: 3, beam: 4, bars: 4 };
const UP = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** One live layer; pooled, reused by every spawn. */
class Live {
  spec!: LayerSpec;
  mesh: LayerMesh | null = null;
  bars: BarRing | null = null;
  age = 0;
  readonly origin = new THREE.Vector3();
  readonly followOffset = new THREE.Vector3();
  follow: THREE.Object3D | null = null;
  yaw = 0;
  scale = 1;
  roll = 0;
}

/** A delayed particle burst waiting for its time. */
class PendingBurst {
  spec!: BurstSpec;
  wait = 0;
  readonly origin = new THREE.Vector3();
  yaw = 0;
  scale = 1;
  tint: THREE.Color | null = null;
  readonly tintColor = new THREE.Color();
}

function easeOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

function envelope(t: number, fade: [number, number] | undefined): number {
  const [fi, fo] = fade ?? [0.05, 0.3];
  const a = fi > 0 ? Math.min(1, t / fi) : 1;
  const b = fo > 0 ? Math.min(1, (1 - t) / fo) : 1;
  return Math.max(0, Math.min(a, b));
}

export class VfxSystem implements GameSystem {
  readonly id = "vfx";
  readonly root = new THREE.Group();
  readonly particles = new Particles();
  readonly atlases = new Map<string, Atlas>();
  /** Spawns per name since boot (tests, probe). */
  readonly spawned = new Map<string, number>();
  /** Resolves when every atlas has loaded or failed. */
  ready: Promise<void> = Promise.resolve();
  private readonly free: Record<LayerKind, LayerMesh[]> = { flip: [], ring: [], pillar: [], beam: [] };
  private readonly freeBars: BarRing[] = [];
  private readonly all: (LayerMesh | BarRing)[] = [];
  private readonly live: Live[] = [];
  private readonly liveFree: Live[] = [];
  private readonly pending: PendingBurst[] = [];
  private readonly pendingFree: PendingBurst[] = [];
  private readonly specColors = new Map<object, THREE.Color[]>();
  private readonly hexCache = new Map<string, THREE.Color>();
  private readonly warned = new Set<string>();
  private time = 0;
  // scratch (no allocation per frame)
  private readonly v = new THREE.Vector3();
  private readonly v2 = new THREE.Vector3();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly buf = new THREE.Vector2();

  constructor(private readonly game: Game) {
    this.root.name = "vfx";
    this.root.add(this.particles.points);
    for (const kind of ["flip", "ring", "pillar", "beam"] as const) {
      for (let i = 0; i < POOL[kind]; i++) {
        const m = new LayerMesh(kind);
        this.free[kind].push(m);
        this.all.push(m);
        this.root.add(m.mesh);
      }
    }
    for (let i = 0; i < POOL.bars; i++) {
      const b = new BarRing();
      this.freeBars.push(b);
      this.all.push(b);
      this.root.add(b.mesh);
    }
    for (const def of Object.values(EFFECTS)) {
      for (const s of [...def.layers, ...def.bursts]) {
        if (s.colors)
          this.specColors.set(
            s,
            s.colors.map((c) => new THREE.Color(c)),
          );
      }
    }
  }

  /** Load every atlas listed in atlases.json (missing ones: the flipbook layers stay hidden). */
  loadAtlases(): Promise<void> {
    const loader = new THREE.TextureLoader();
    const base = `${import.meta.env.BASE_URL}assets/vfx/`;
    const table = atlasTable as Record<string, AtlasEntry>;
    this.ready = Promise.all(
      Object.entries(table).map(async ([name, a]) => {
        try {
          const texture = await loader.loadAsync(base + a.file);
          texture.colorSpace = THREE.SRGBColorSpace;
          texture.generateMipmaps = false; // mip levels would bleed neighbouring frames together
          texture.minFilter = THREE.LinearFilter;
          texture.magFilter = THREE.LinearFilter;
          this.atlases.set(name, { texture, cols: a.cols, rows: a.rows, frames: a.frames });
          this.game.renderer.initTexture(texture); // upload now, not on the first spawn's frame
        } catch (err) {
          console.warn(`[vfx] atlas ${name} failed to load`, err);
        }
      }),
    ).then(() => {});
    return this.ready;
  }

  spawn(name: string, opts: VfxOptions): void {
    const def = EFFECTS[name];
    if (!def) {
      if (!this.warned.has(name)) console.warn(`[vfx] unknown effect "${name}"`);
      this.warned.add(name);
      return;
    }
    this.spawned.set(name, (this.spawned.get(name) ?? 0) + 1);
    const yaw = opts.yaw ?? 0;
    const scale = opts.scale ?? 1;
    const tint = opts.color ? this.hex(opts.color) : null;
    const mirror = Math.random() < 0.5;
    for (const spec of def.layers) this.startLayer(spec, opts, yaw, scale, tint, mirror);
    for (const b of def.bursts) {
      if (b.delay) {
        const p = this.pendingFree.pop() ?? new PendingBurst();
        p.spec = b;
        p.wait = b.delay;
        p.origin.copy(opts.position);
        p.yaw = yaw;
        p.scale = scale;
        p.tint = tint ? p.tintColor.copy(tint) : null;
        this.pending.push(p);
      } else {
        this.emit(b, opts.position, yaw, scale, tint);
      }
    }
  }

  private startLayer(
    spec: LayerSpec,
    opts: VfxOptions,
    yaw: number,
    scale: number,
    tint: THREE.Color | null,
    mirror: boolean,
  ): void {
    let mesh: LayerMesh | null = null;
    let bars: BarRing | null = null;
    if (spec.kind === "bars") {
      bars = this.freeBars.pop() ?? null;
      if (!bars) {
        this.overBudget("bars");
        return;
      }
      bars.setup(spec.bars?.[0] ?? 24, this.specColors.get(spec) ?? [this.hex("#ffffff")], spec.intensity ?? 1.5);
    } else if (spec.kind === "flip") {
      const atlas = spec.atlas ? this.atlases.get(spec.atlas) : undefined;
      if (!atlas) return; // atlas not built / not loaded yet: particles and rings still play
      mesh = this.free.flip.pop() ?? null;
      if (!mesh) {
        this.overBudget("flip");
        return;
      }
      mesh.setAtlas(atlas);
      mesh.u.mirror.value = spec.flipX || (spec.mirror && mirror) ? 1 : 0;
    } else {
      mesh = this.free[spec.kind].pop() ?? null;
      if (!mesh) {
        this.overBudget(spec.kind);
        return;
      }
      if (spec.kind === "ring") {
        mesh.u.waves.value = spec.waves ?? 12;
        mesh.u.width.value = spec.width ?? 0.05;
      }
    }
    const l = this.liveFree.pop() ?? new Live();
    l.spec = spec;
    l.mesh = mesh;
    l.bars = bars;
    l.age = 0;
    l.yaw = yaw;
    l.scale = scale;
    l.roll = spec.roll ? Math.random() * spec.roll : 0;
    l.follow = opts.follow ?? null;
    l.origin.copy(opts.position);
    if (l.follow) l.followOffset.copy(opts.position).sub(l.follow.getWorldPosition(this.v));
    if (mesh) {
      const c = mesh.u.color.value as THREE.Color;
      const src = spec.tint && tint ? tint : spec.color ? this.hex(spec.color) : null;
      if (src) c.copy(src);
      else c.setRGB(1, 1, 1);
      c.multiplyScalar(spec.intensity ?? 1.5);
      if (spec.channel) {
        c.r *= spec.channel[0];
        c.g *= spec.channel[1];
        c.b *= spec.channel[2];
      }
    }
    this.live.push(l);
    this.updateLayer(l, 0);
  }

  private overBudget(kind: string): void {
    if (!this.warned.has(kind)) console.warn(`[vfx] ${kind} pool exhausted — effect layer skipped`);
    this.warned.add(kind);
  }

  /** Effect-local offset (x right, y up, z back) rotated by yaw. */
  private local(x: number, y: number, z: number, yaw: number, out: THREE.Vector3): THREE.Vector3 {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    return out.set(x * c + z * s, y, -x * s + z * c);
  }

  private emit(b: BurstSpec, origin: THREE.Vector3, yaw: number, scale: number, tint: THREE.Color | null): void {
    const colors = this.specColors.get(b) ?? [];
    const [ox, oy, oz] = b.offset ?? [0, 0, 0];
    this.local(ox * scale, oy * scale, oz * scale, yaw, this.v);
    const cx = origin.x + this.v.x;
    const cy = origin.y + this.v.y;
    const cz = origin.z + this.v.z;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const r = (b.radius ?? 0) * scale;
    const k = b.intensity ?? 1.5;
    for (let i = 0; i < b.count; i++) {
      const speed = (b.speed[0] + Math.random() * (b.speed[1] - b.speed[0])) * scale;
      // random unit vector
      const u = Math.random() * 2 - 1;
      const th = Math.random() * Math.PI * 2;
      const sq = Math.sqrt(1 - u * u);
      let dx = sq * Math.cos(th);
      let dy = u;
      let dz = sq * Math.sin(th);
      let px = cx;
      let py = cy;
      let pz = cz;
      switch (b.shape) {
        case "sphere":
          px += dx * r * Math.random();
          py += dy * r * Math.random();
          pz += dz * r * Math.random();
          break;
        case "ring":
        case "disc": {
          const a = Math.random() * Math.PI * 2;
          dx = Math.cos(a);
          dy = 0;
          dz = Math.sin(a);
          const rr = b.shape === "ring" ? r : r * Math.random();
          px += dx * rr;
          pz += dz * rr;
          break;
        }
        case "up": {
          const a = Math.random() * Math.PI * 2;
          const rr = r * Math.sqrt(Math.random());
          px += Math.cos(a) * rr;
          pz += Math.sin(a) * rr;
          dx *= 0.45;
          dz *= 0.45;
          dy = 0.6 + 0.4 * Math.abs(dy);
          break;
        }
        case "cone":
          dx = fx + dx * 0.7;
          dz = fz + dz * 0.7;
          dy *= 0.5;
          break;
        case "line": {
          const d = Math.random() * r;
          px += fx * d + dx * 0.15 * scale;
          py += dy * 0.15 * scale;
          pz += fz * d + dz * 0.15 * scale;
          break;
        }
        case "body": {
          const a = Math.random() * Math.PI * 2;
          const rr = r * Math.sqrt(Math.random());
          px += Math.cos(a) * rr;
          py += (Math.random() * 2 - 1) * 0.8 * scale;
          pz += Math.sin(a) * rr;
          break;
        }
      }
      const col = b.tint && tint && Math.random() < 0.7 ? tint : colors[(Math.random() * colors.length) | 0];
      this.particles.emit({
        x: px,
        y: py,
        z: pz,
        vx: dx * speed,
        vy: dy * speed + (b.up ?? 0) * scale,
        vz: dz * speed,
        life: b.life[0] + Math.random() * (b.life[1] - b.life[0]),
        size: (b.size[0] + Math.random() * (b.size[1] - b.size[0])) * scale,
        r: col ? col.r * k : k,
        g: col ? col.g * k : k,
        b: col ? col.b * k : k,
        gravity: (b.gravity ?? 0) * scale,
        drag: b.drag ?? 0,
        flicker: !!b.flicker,
      });
    }
  }

  private hex(h: string): THREE.Color {
    let c = this.hexCache.get(h);
    if (!c) {
      c = new THREE.Color(h);
      this.hexCache.set(h, c);
    }
    return c;
  }

  update(dt: number): void {
    this.time += dt;
    const cam = this.game.camera;
    this.game.renderer.getDrawingBufferSize(this.buf);
    this.particles.setPixelScale(this.buf.y / (2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)));
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const p = this.pending[i];
      p.wait -= dt;
      if (p.wait > 0) continue;
      this.emit(p.spec, p.origin, p.yaw, p.scale, p.tint);
      this.pending[i] = this.pending[this.pending.length - 1];
      this.pending.pop();
      this.pendingFree.push(p);
    }
    for (let i = this.live.length - 1; i >= 0; i--) {
      const l = this.live[i];
      if (!this.updateLayer(l, dt)) {
        this.release(l);
        this.live[i] = this.live[this.live.length - 1];
        this.live.pop();
      }
    }
    this.particles.update(dt);
  }

  /** Advance one layer; false when it has finished. */
  private updateLayer(l: Live, dt: number): boolean {
    const s = l.spec;
    l.age += dt;
    const delay = s.delay ?? 0;
    const obj = l.mesh ? l.mesh.mesh : l.bars!.mesh;
    if (l.age < delay) {
      obj.visible = false;
      return true;
    }
    const t = (l.age - delay) / s.life;
    if (t >= 1) return false;
    obj.visible = true;
    const [g0, g1] = s.grow ?? [1, 1];
    const g = g0 + (g1 - g0) * easeOut(t);
    const k = s.lengthOnly ? 1 : l.scale;
    const op = envelope(t, s.fade);

    // anchor: the follow target (keeping the spawn offset) or the spawn position
    const p = this.v;
    if (l.follow) l.follow.getWorldPosition(p).add(l.followOffset);
    else p.copy(l.origin);
    const [ox, oy, oz] = s.offset ?? [0, 0, 0];
    p.add(this.local(ox * k, oy * k, oz * k, l.yaw, this.v2));
    if (s.jitter && Math.random() < 0.3)
      p.add(this.local((Math.random() * 2 - 1) * s.jitter * 3, 0, 0, l.yaw, this.v2));
    obj.position.copy(p);

    if (l.bars) {
      const [, barH, barW] = s.bars ?? [24, 1, 0.15];
      obj.rotation.set(0, l.yaw, 0);
      l.bars.pose(s.size[0] * k * g, barH * k, barW * k, t, this.time, op);
      return true;
    }
    const m = l.mesh!;
    m.u.opacity.value = s.jitter && Math.random() < 0.15 ? op * 0.3 : op;
    if (m.u.time) m.u.time.value = this.time;
    if (m.kind === "flip") {
      const [f0, f1] = s.frames ?? [0, 1];
      m.u.frame.value = (f0 + (f1 - f0) * t) * (m.u.frames.value - 1);
    } else if (m.kind === "ring") {
      m.u.progress.value = 0.05 + 0.9 * easeOut(t);
    }

    const [w, h] = s.size;
    if (m.kind === "pillar") {
      obj.rotation.set(0, l.yaw, 0);
      obj.scale.set(w * k * g, h * l.scale * Math.min(1, t * 6), w * k * g);
      return true;
    }
    if (s.orient === "cross") {
      // beams shoot out over the first quarter of their life, then hold their full length
      const len = w * l.scale * (s.lengthOnly ? Math.min(1, 0.3 + t * 4) : g);
      obj.scale.set(len, h * g, h * g);
    } else {
      obj.scale.set(w * k * g, h * k * g, 1);
    }
    const cam = this.game.camera;
    switch (s.orient ?? "billboard") {
      case "billboard":
        obj.quaternion.copy(cam.quaternion).multiply(this.q.setFromAxisAngle(Z, l.roll));
        break;
      case "upright":
        obj.rotation.set(0, Math.atan2(cam.position.x - p.x, cam.position.z - p.z), 0);
        break;
      case "ground":
        obj.quaternion.setFromEuler(this.e.set(-Math.PI / 2, l.yaw, THREE.MathUtils.degToRad(s.spin ?? 0), "YXZ"));
        break;
      case "slash":
        obj.quaternion.setFromEuler(
          this.e.set(-THREE.MathUtils.degToRad(s.tilt ?? 70), l.yaw, THREE.MathUtils.degToRad(s.spin ?? 0), "YXZ"),
        );
        break;
      case "facing":
        obj.quaternion.setFromAxisAngle(UP, l.yaw);
        break;
      case "cross":
        obj.quaternion.setFromAxisAngle(UP, l.yaw + Math.PI / 2);
        break;
    }
    return true;
  }

  private release(l: Live): void {
    if (l.mesh) {
      l.mesh.mesh.visible = false;
      this.free[l.mesh.kind].push(l.mesh);
    }
    if (l.bars) {
      l.bars.mesh.visible = false;
      this.freeBars.push(l.bars);
    }
    l.mesh = null;
    l.bars = null;
    l.follow = null;
    this.liveFree.push(l);
  }

  /** Kill every live effect (level change, gallery reset). */
  clear(): void {
    for (const l of this.live) this.release(l);
    this.live.length = 0;
    for (const p of this.pending) this.pendingFree.push(p);
    this.pending.length = 0;
    this.particles.clear();
  }

  teardownLevel(): void {
    this.clear();
  }

  stats(): { layers: number; particles: number; peakParticles: number; atlases: number; pooled: number } {
    return {
      layers: this.live.length,
      particles: this.particles.count,
      peakParticles: this.particles.peak,
      atlases: this.atlases.size,
      pooled: this.all.length,
    };
  }
}

let system: VfxSystem | null = null;
const scratch = new THREE.Vector3();
const scratch2 = new THREE.Vector3();

/** The running VFX system (debug tools, tests); null before installVfx. */
export function vfxSystem(): VfxSystem | null {
  return system;
}

/** Called once at boot (after the first level loads). */
export function installVfx(game: Game): void {
  if (system) return;
  const vfx = new VfxSystem(game);
  system = vfx;
  game.scene.add(vfx.root);
  game.addSystem(vfx);
  void vfx.loadAtlases();
  const at = (p: [number, number, number]) => scratch.set(p[0], p[1], p[2]);
  const ev = game.events;
  // see AUTO_FIRED: these effects follow events, gameplay does not spawn them
  ev.on("combat:hit", (e) => {
    if (e.target !== "enemy") return;
    vfx.spawn("hit_spark", { position: at(e.position), scale: e.crit || e.move === "heavy" ? 1.5 : 1 });
  });
  ev.on("player:hurt", (e) =>
    vfx.spawn("player_hurt", { position: at(e.position), follow: nearestPlayer(game, e.position) }),
  );
  ev.on("player:dodge", (e) => {
    if (e.perfect) vfx.spawn("dodge_glitch", { position: at(e.position), follow: nearestPlayer(game, e.position) });
  });
  ev.on("player:move", (e) => {
    if (e.move === "dash") vfx.spawn("dash_trail", { position: at(e.position), yaw: e.yaw });
  });
  ev.on("enemy:spawn", (e) =>
    vfx.spawn("enemy_spawn", { position: at(e.position), scale: e.kind === "anchorman" ? 2.2 : 1 }),
  );
  ev.on("enemy:died", (e) =>
    vfx.spawn("enemy_death", { position: at(e.position), scale: e.kind === "anchorman" ? 2.2 : 1 }),
  );
  game.probes.set("vfx", () => ({ ...vfx.stats(), spawned: Object.fromEntries(vfx.spawned) }));
  game.commands.set("vfx", (name, x, y, z, yaw, scale) =>
    vfx.spawn(String(name), {
      position: scratch.set(Number(x ?? 0), Number(y ?? 0), Number(z ?? 0)),
      yaw: Number(yaw ?? 0),
      scale: Number(scale ?? 1),
    }),
  );
  game.commands.set("vfx_clear", () => vfx.clear());
}

/** The player node standing at a payload position (follow target for effects on the player). */
function nearestPlayer(game: Game, p: [number, number, number]): THREE.Object3D | undefined {
  let best: THREE.Object3D | undefined;
  let bestD = 4; // within 2 m
  for (const n of game.group("player")) {
    n.object.getWorldPosition(scratch2);
    const d = (scratch2.x - p[0]) ** 2 + (scratch2.z - p[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = n.object;
    }
  }
  return best;
}

/** Fire-and-forget effect. Unknown names are ignored (warn once). */
export function spawnVfx(name: VfxName, opts: VfxOptions): void {
  system?.spawn(name, opts);
}
