import * as THREE from "three";
import { instanceGLTF } from "../assets.ts";
import { srgb } from "../colors.ts";
import type { Game } from "../game.ts";
import { disposeObject, GameNode } from "../node.ts";
import type { BodyDesc } from "../physics/physics.ts";
import type { LevelData, LevelObject } from "./level_data.ts";

/**
 * Level object kinds. A game object makes itself placeable by registering a kind next to its
 * class (e.g. characters/player/player.ts: registerKind("player", ...)) and importing that file
 * from src/kinds.ts. Built-ins: ground, box, sphere, sun, hemi, glb, marker.
 */

export interface KindContext {
  game: Game;
  level: LevelData;
}
export type KindFactory = (obj: LevelObject, ctx: KindContext) => GameNode | Promise<GameNode>;

const kinds = new Map<string, KindFactory>();

export function registerKind(kind: string, factory: KindFactory): void {
  kinds.set(kind, factory);
}

export function kindFactory(kind: string): KindFactory | undefined {
  return kinds.get(kind);
}

export function knownKinds(): Set<string> {
  return new Set(kinds.keys());
}

const DEG = Math.PI / 180;

/** Position / rotation (degrees) / scale from level data onto an object. */
export function applyTransform(object: THREE.Object3D, o: LevelObject): void {
  if (o.position) object.position.fromArray(o.position);
  if (o.rotation) object.rotation.set(o.rotation[0] * DEG, o.rotation[1] * DEG, o.rotation[2] * DEG);
  if (o.scale !== undefined) {
    if (typeof o.scale === "number") object.scale.setScalar(o.scale);
    else object.scale.fromArray(o.scale);
  }
}

/** A node holding one visual object; frees its GPU data and its physics body on removal. */
export class MeshNode extends GameNode {
  body: import("@dimforge/rapier3d").RigidBody | null = null;
  /** Static colliders for children (glTF `collider` hints). */
  readonly hints: { child: THREE.Object3D; shape: BodyDesc["shape"] }[] = [];
  private hintBodies: import("@dimforge/rapier3d").RigidBody[] = [];

  constructor(
    name: string,
    readonly visual: THREE.Object3D,
    private bodyDesc?: BodyDesc,
  ) {
    super(name);
    this.object.add(visual);
  }

  ready(): void {
    if (this.bodyDesc) {
      if (!this.game.physics) throw new Error(`${this.name}: level has physics objects but no physics world`);
      this.body = this.game.physics.addBody(this.object, this.bodyDesc);
    }
    if (this.hints.length && !this.game.physics)
      console.warn(`${this.name}: collider hints ignored, level has no physics`);
    for (const h of this.hints) {
      if (this.game.physics)
        this.hintBodies.push(this.game.physics.addBody(h.child, { body: "static", shape: h.shape }));
    }
  }

  dispose(): void {
    if (this.body && this.game.physics) this.game.physics.removeBody(this.body);
    for (const b of this.hintBodies) this.game.physics?.removeBody(b);
    disposeObject(this.visual);
  }
}

function lit(color: string | undefined, fallback: string): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: srgb(color ?? fallback), roughness: 0.9 });
}

function shadowed<T extends THREE.Object3D>(o: T): T {
  o.traverse((c) => {
    c.castShadow = true;
    c.receiveShadow = true;
  });
  return o;
}

registerKind("ground", (o) => {
  const [w, d] = o.size ?? [40, 40];
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lit(o.color, "#6d7a66"));
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  const node = new MeshNode(o.name ?? "ground", mesh, o.physics);
  applyTransform(node.object, o);
  if (o.props?.grid) {
    const grid = new THREE.GridHelper(Math.max(w, d), Math.max(w, d), 0x000000, 0x000000);
    (grid.material as THREE.Material).opacity = 0.15;
    (grid.material as THREE.Material).transparent = true;
    grid.position.y = 0.01;
    node.object.add(grid);
  }
  return node;
});

registerKind("box", (o) => {
  const [w, h, d] = o.size ?? [1, 1, 1];
  const node = new MeshNode(
    o.name ?? "box",
    shadowed(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lit(o.color, "#c9a26b"))),
    o.physics,
  );
  applyTransform(node.object, o);
  return node;
});

registerKind("sphere", (o) => {
  const [r] = o.size ?? [0.5];
  const node = new MeshNode(
    o.name ?? "sphere",
    shadowed(new THREE.Mesh(new THREE.SphereGeometry(r, 24, 16), lit(o.color, "#9bb7d4"))),
    o.physics,
  );
  applyTransform(node.object, o);
  return node;
});

registerKind("sun", (o) => {
  const light = new THREE.DirectionalLight(srgb(o.color ?? "#fff4e0"), Number(o.props?.intensity ?? 2.5));
  light.castShadow = true;
  const size = Number(o.props?.shadowSize ?? 20);
  Object.assign(light.shadow.camera, { left: -size, right: size, top: size, bottom: -size, near: 0.5, far: 80 });
  light.shadow.mapSize.set(2048, 2048);
  light.shadow.bias = -0.0005;
  const node = new GameNode(o.name ?? "sun");
  node.object.add(light, light.target);
  light.position.fromArray(o.position ?? [8, 15, 6]);
  return node;
});

registerKind("hemi", (o) => {
  const node = new GameNode(o.name ?? "hemi");
  const sky = srgb(o.color ?? "#cfe3ff");
  const ground = srgb(String(o.props?.ground ?? "#5a4d3c"));
  node.object.add(new THREE.HemisphereLight(sky, ground, Number(o.props?.intensity ?? 1.2)));
  return node;
});

/** Empty named point (spawns, waypoints, test spots); read with game.level.marker(name). */
registerKind("marker", (o) => {
  const node = new GameNode(o.name ?? "marker").addToGroup("marker");
  applyTransform(node.object, o);
  return node;
});

/**
 * A .glb from public/assets/. glTF custom properties (Blender: Object Properties → Custom
 * Properties, exported as extras) are read like Godot import hints:
 *   collider = "box" | "sphere" | "trimesh"  -> static collider for that child
 *   marker   = "<name>"                      -> a marker at that child (spawn, waypoint)
 */
registerKind("glb", async (o) => {
  const { scene } = await instanceGLTF(o.glb!);
  shadowed(scene);
  const node = new MeshNode(o.name ?? o.glb!, scene, o.physics);
  applyTransform(node.object, o);
  node.object.updateMatrixWorld(true);
  scene.traverse((c) => {
    const shape = c.userData.collider as BodyDesc["shape"] | undefined;
    if (shape) node.hints.push({ child: c, shape });
    if (typeof c.userData.marker === "string") {
      const m = new GameNode(c.userData.marker).addToGroup("marker");
      node.object.worldToLocal(c.getWorldPosition(m.object.position));
      node.addChild(m);
    }
  });
  return node;
});
