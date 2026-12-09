import * as THREE from "three";
import type { Game } from "./game.ts";

/**
 * Godot-like node: a three.js object plus lifecycle. Subclass it for every object (player,
 * enemy, prop) and override the hooks you need:
 *   ready()              once, after the node is in the tree (game is set)
 *   physicsUpdate(dt)    every fixed 60 Hz step (movement, physics queries)
 *   update(dt, alpha)    every render frame (animation, visuals; alpha interpolates physics)
 *   dispose()            when removed: free colliders, listeners, GPU resources you created
 * Children are updated after their parent. Groups work like Godot groups ("player", "enemy").
 */
export class GameNode {
  readonly object = new THREE.Group();
  readonly children: GameNode[] = [];
  readonly groups = new Set<string>();
  parent: GameNode | null = null;
  /** Set when the node enters the tree; valid from ready() on. */
  game!: Game;
  private inTree = false;
  private freed = false;

  constructor(public name = "node") {
    this.object.name = name;
  }

  ready(): void {}
  physicsUpdate(_dt: number): void {}
  update(_dt: number, _alpha: number): void {}
  dispose(): void {}

  addChild<T extends GameNode>(child: T): T {
    if (child.parent) child.parent.removeChild(child);
    child.parent = this;
    this.children.push(child);
    this.object.add(child.object);
    if (this.inTree) child.enterTree(this.game);
    return child;
  }

  removeChild(child: GameNode): void {
    const i = this.children.indexOf(child);
    if (i < 0) return;
    this.children.splice(i, 1);
    this.object.remove(child.object);
    child.parent = null;
    child.exitTree();
  }

  /** Remove at the end of the frame (safe inside update loops). */
  queueFree(): void {
    if (this.freed) return;
    this.freed = true;
    this.game?.queueFree(this);
  }

  addToGroup(group: string): this {
    this.groups.add(group);
    return this;
  }

  /** Depth-first search by name below this node. */
  find(name: string): GameNode | null {
    for (const c of this.children) {
      if (c.name === name) return c;
      const hit = c.find(name);
      if (hit) return hit;
    }
    return null;
  }

  /** @internal */
  enterTree(game: Game): void {
    this.game = game;
    this.inTree = true;
    game.registerNode(this);
    this.ready();
    for (const c of this.children) c.enterTree(game);
  }

  /** @internal */
  exitTree(): void {
    for (const c of [...this.children]) c.exitTree();
    this.dispose();
    this.game?.unregisterNode(this);
    this.inTree = false;
  }

  /** @internal called by Game each step / frame */
  _physics(dt: number): void {
    this.physicsUpdate(dt);
    for (const c of this.children) c._physics(dt);
  }

  /** @internal */
  _update(dt: number, alpha: number): void {
    this.update(dt, alpha);
    for (const c of this.children) c._update(dt, alpha);
  }
}

/** Free the geometries and materials of a subtree (skips ones marked userData.shared). */
export function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry && !mesh.geometry.userData.shared) mesh.geometry.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : mesh.material ? [mesh.material] : [];
    for (const m of mats) if (!m.userData.shared) m.dispose();
  });
}
