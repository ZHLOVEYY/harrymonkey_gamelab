import * as THREE from "three";

/**
 * Rapier wrapper. Rapier's wasm is ~0.85 MB brotli, so it is fetched only when a level asks
 * for physics (loadPhysics()). Godot mapping: StaticBody3D / RigidBody3D / CharacterBody3D
 * (KinematicCharacterController) / Area3D (sensor collider) / RayCast3D (castRay).
 */

export type Rapier = typeof import("@dimforge/rapier3d");

let rapierPromise: Promise<Rapier> | null = null;

export function loadRapier(): Promise<Rapier> {
  rapierPromise ??= (async () => {
    const mod = (await import("@dimforge/rapier3d")) as Rapier & { default?: Rapier; init?: () => Promise<void> };
    const R = (mod.default ?? mod) as Rapier & { init?: () => Promise<void> };
    // the compat build (unit tests in node) needs an explicit init; the wasm build does not
    if (typeof R.init === "function") await R.init();
    return R;
  })();
  return rapierPromise;
}

export interface BodyDesc {
  body: "static" | "dynamic" | "kinematic";
  shape: "box" | "sphere" | "capsule" | "trimesh";
  /** Half extents (box), radius (sphere), [halfHeight, radius] (capsule); derived from the mesh when omitted. */
  size?: number[];
  mass?: number;
  friction?: number;
  restitution?: number;
  /** true = trigger (Area3D): reports overlaps, no collision response. */
  sensor?: boolean;
}

export interface RayHit {
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  collider: import("@dimforge/rapier3d").Collider;
}

export class Physics {
  readonly world: import("@dimforge/rapier3d").World;
  /** Rigid bodies whose three.js object follows the simulation (dynamic / kinematic). */
  private synced: { body: import("@dimforge/rapier3d").RigidBody; object: THREE.Object3D }[] = [];

  constructor(
    readonly R: Rapier,
    gravity = -20,
  ) {
    this.world = new R.World({ x: 0, y: gravity, z: 0 });
  }

  static async create(gravity?: number): Promise<Physics> {
    return new Physics(await loadRapier(), gravity);
  }

  step(dt: number): void {
    this.world.timestep = dt;
    this.world.step();
    for (const { body, object } of this.synced) {
      const t = body.translation();
      const r = body.rotation();
      object.position.set(t.x, t.y, t.z);
      object.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  /** Body + collider for a three.js object, placed at its world transform. */
  addBody(object: THREE.Object3D, desc: BodyDesc): import("@dimforge/rapier3d").RigidBody {
    const R = this.R;
    object.updateWorldMatrix(true, true);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    object.matrixWorld.decompose(pos, quat, scale);
    const bodyDesc =
      desc.body === "dynamic"
        ? R.RigidBodyDesc.dynamic()
        : desc.body === "kinematic"
          ? R.RigidBodyDesc.kinematicPositionBased()
          : R.RigidBodyDesc.fixed();
    bodyDesc.setTranslation(pos.x, pos.y, pos.z).setRotation(quat);
    const body = this.world.createRigidBody(bodyDesc);
    const col = this.colliderDesc(object, desc, scale);
    if (desc.mass !== undefined) col.setMass(desc.mass);
    col.setFriction(desc.friction ?? 0.7).setRestitution(desc.restitution ?? 0);
    if (desc.sensor) col.setSensor(true);
    const collider = this.world.createCollider(col, body);
    collider.setActiveEvents(R.ActiveEvents.COLLISION_EVENTS);
    (collider as unknown as { userData: unknown }).userData = { object };
    if (desc.body !== "static") this.synced.push({ body, object });
    return body;
  }

  private colliderDesc(object: THREE.Object3D, desc: BodyDesc, scale: THREE.Vector3) {
    const R = this.R;
    const s = desc.size;
    if (desc.shape === "trimesh") return this.trimesh(object);
    const box = new THREE.Box3().setFromObject(object);
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    switch (desc.shape) {
      case "sphere":
        return R.ColliderDesc.ball(s?.[0] ?? Math.max(half.x, half.y, half.z));
      case "capsule":
        return R.ColliderDesc.capsule(s?.[0] ?? Math.max(0.01, half.y - half.x), s?.[1] ?? half.x);
      default:
        return s
          ? R.ColliderDesc.cuboid(s[0] * scale.x, s[1] * scale.y, s[2] * scale.z)
          : R.ColliderDesc.cuboid(Math.max(half.x, 0.01), Math.max(half.y, 0.01), Math.max(half.z, 0.01));
    }
  }

  /** Triangle collider from every mesh below object, in object space. */
  private trimesh(object: THREE.Object3D) {
    const verts: number[] = [];
    const idx: number[] = [];
    const inv = new THREE.Matrix4().copy(object.matrixWorld).invert();
    const m = new THREE.Matrix4();
    const v = new THREE.Vector3();
    object.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      m.multiplyMatrices(inv, mesh.matrixWorld);
      const g = mesh.geometry;
      const base = verts.length / 3;
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(m);
        verts.push(v.x, v.y, v.z);
      }
      if (g.index) for (let i = 0; i < g.index.count; i++) idx.push(base + g.index.getX(i));
      else for (let i = 0; i < p.count; i++) idx.push(base + i);
    });
    return this.R.ColliderDesc.trimesh(new Float32Array(verts), new Uint32Array(idx));
  }

  removeBody(body: import("@dimforge/rapier3d").RigidBody): void {
    this.synced = this.synced.filter((s) => s.body !== body);
    this.world.removeRigidBody(body);
  }

  /** First hit along a ray (RayCast3D). */
  castRay(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    maxDistance: number,
    exclude?: import("@dimforge/rapier3d").RigidBody,
  ): RayHit | null {
    const ray = new this.R.Ray(origin, dir);
    const hit = this.world.castRayAndGetNormal(ray, maxDistance, true, undefined, undefined, undefined, exclude);
    if (!hit) return null;
    const p = ray.pointAt(hit.timeOfImpact);
    return {
      point: new THREE.Vector3(p.x, p.y, p.z),
      normal: new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z),
      distance: hit.timeOfImpact,
      collider: hit.collider,
    };
  }

  /** Collider outlines as line segments (collider view). */
  debugLines(lines?: THREE.LineSegments): THREE.LineSegments {
    const { vertices, colors } = this.world.debugRender();
    const seg =
      lines ?? new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ vertexColors: true }));
    seg.geometry.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
    seg.geometry.setAttribute("color", new THREE.BufferAttribute(colors, 4));
    seg.frustumCulled = false;
    return seg;
  }

  dispose(): void {
    this.synced = [];
    this.world.free();
  }
}

/**
 * CharacterBody3D equivalent: a kinematic capsule moved by Rapier's KinematicCharacterController
 * (slides along walls, climbs small steps, snaps to ground). Call move() in physicsUpdate.
 */
export class CharacterBody {
  readonly body: import("@dimforge/rapier3d").RigidBody;
  readonly collider: import("@dimforge/rapier3d").Collider;
  readonly controller: import("@dimforge/rapier3d").KinematicCharacterController;
  velocity = new THREE.Vector3();
  grounded = false;

  constructor(
    readonly physics: Physics,
    position: THREE.Vector3,
    readonly radius = 0.35,
    readonly halfHeight = 0.55,
  ) {
    const R = physics.R;
    this.body = physics.world.createRigidBody(
      R.RigidBodyDesc.kinematicPositionBased().setTranslation(position.x, position.y, position.z),
    );
    this.collider = physics.world.createCollider(R.ColliderDesc.capsule(halfHeight, radius), this.body);
    this.controller = physics.world.createCharacterController(0.02);
    this.controller.enableAutostep(0.35, 0.2, true);
    this.controller.enableSnapToGround(0.3);
    this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    this.controller.setApplyImpulsesToDynamicBodies(true);
  }

  /** Move by velocity * dt with collision; updates grounded. */
  move(dt: number): void {
    const d = this.velocity.clone().multiplyScalar(dt);
    this.controller.computeColliderMovement(this.collider, d);
    const m = this.controller.computedMovement();
    const t = this.body.translation();
    this.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
    this.grounded = this.controller.computedGrounded();
    // a blocked vertical move must not keep accumulating speed (landing, head on a ceiling)
    if (this.grounded && this.velocity.y < 0) this.velocity.y = 0;
    if (this.velocity.y > 0 && m.y < d.y - 1e-4) this.velocity.y = 0;
  }

  get position(): THREE.Vector3 {
    const t = this.body.translation();
    return new THREE.Vector3(t.x, t.y, t.z);
  }

  teleport(p: THREE.Vector3): void {
    this.body.setTranslation(p, true);
    this.body.setNextKinematicTranslation(p);
    this.velocity.set(0, 0, 0);
  }

  dispose(): void {
    this.physics.world.removeCharacterController(this.controller);
    this.physics.world.removeRigidBody(this.body);
  }
}
