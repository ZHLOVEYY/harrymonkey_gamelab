import * as THREE from "three";
import { GAME } from "./config.ts";
import { EventBus } from "./events.ts";
import { Input } from "./input/input.ts";
import { LevelManager } from "./level/level_manager.ts";
import { GameLoop } from "./loop.ts";
import { GameNode } from "./node.ts";
import type { Physics } from "./physics/physics.ts";
import { autoResize, createRenderer, gpuName } from "./render/renderer.ts";

/**
 * Systems that are not nodes (score, waves, net sync): registered once, told when a level
 * starts and ends (pattern: Kinema RuntimeSystem).
 */
export interface GameSystem {
  readonly id: string;
  setupLevel?(game: Game): void;
  teardownLevel?(game: Game): void;
  physicsUpdate?(dt: number): void;
  update?(dt: number, alpha: number): void;
}

/** URL flags a shipped page accepts (co-op invite links, a transport workaround). */
const RELEASE_FLAGS = new Set(["net", "autojoin", "autohost", "transport"]);

/** The whole running game: renderer, scene, loop, input, level, physics, node tree. */
export class Game {
  readonly events = new EventBus();
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  readonly renderer: THREE.WebGLRenderer;
  readonly input: Input;
  readonly loop: GameLoop;
  readonly levels: LevelManager;
  /** Tree root; the level root and global nodes hang below it. */
  readonly root = new GameNode("root");
  physics: Physics | null = null;
  /** URL flags (?god, ?wave=3, ?bench): read them anywhere as game.flags.god etc. */
  readonly flags: Record<string, string | true>;
  /** Named commands external tools can run. */
  readonly commands = new Map<string, (...args: unknown[]) => unknown>();
  /** Named state readers for external tools. */
  readonly probes = new Map<string, () => unknown>();
  /** Camera override: another camera controller sets this; null = the game's own camera logic runs. */
  cameraOwner: string | null = null;
  /** Draws one frame; the post stack (render/post.ts) replaces it with its composer. */
  renderFrame: () => void = () => this.renderer.render(this.scene, this.camera);

  private systems: GameSystem[] = [];
  private nodes = new Set<GameNode>();
  private groups = new Map<string, Set<GameNode>>();
  private toFree: GameNode[] = [];
  private stopResize: () => void;

  constructor(readonly container: HTMLElement) {
    // release builds only honour the flags players may use (co-op links); ?god, ?level,
    // development-only flags must not work on a shipped page
    this.flags = Object.fromEntries(
      [...new URLSearchParams(location.search)]
        .filter(([k]) => __DEBUG__ || RELEASE_FLAGS.has(k))
        .map(([k, v]) => [k, v === "" ? true : v]),
    );
    this.renderer = createRenderer(container);
    this.stopResize = autoResize(this.renderer, this.camera, container);
    this.input = new Input(this.renderer.domElement);
    this.levels = new LevelManager(this);
    this.scene.add(this.root.object);
    this.root.enterTree(this);
    this.camera.position.set(0, 6, 12);
    this.camera.lookAt(0, 0, 0);
    this.events.on("level:loaded", () => {
      for (const s of this.systems) s.setupLevel?.(this);
    });
    this.events.on("level:unloaded", () => {
      for (const s of this.systems) s.teardownLevel?.(this);
    });
    this.loop = new GameLoop({
      beginFrame: () => this.input.beginFrame(),
      physicsUpdate: (dt) => {
        this.root._physics(dt);
        for (const s of this.systems) s.physicsUpdate?.(dt);
      },
      stepPhysics: (dt) => {
        this.physics?.step(dt);
        this.input.afterPhysicsStep();
      },
      update: (dt, alpha) => {
        this.root._update(dt, alpha);
        for (const s of this.systems) s.update?.(dt, alpha);
        this.flushFree();
      },
      render: () => this.renderFrame(),
    });
    this.probes.set("game", () => ({
      name: GAME.name,
      level: this.levels.current,
      frames: this.loop.frames,
      simulating: this.loop.simulate,
      nodes: this.nodes.size,
      physics: !!this.physics,
      gpu: gpuName(this.renderer),
    }));
  }

  addSystem(system: GameSystem): void {
    this.systems.push(system);
    if (this.levels.current) system.setupLevel?.(this);
  }

  getSystem<T extends GameSystem>(id: string): T | undefined {
    return this.systems.find((s) => s.id === id) as T | undefined;
  }

  /** Every node in a group ("player", "enemy"), like get_tree().get_nodes_in_group(). */
  group(name: string): GameNode[] {
    return [...(this.groups.get(name) ?? [])];
  }

  first(name: string): GameNode | undefined {
    return this.groups.get(name)?.values().next().value;
  }

  /** @internal GameNode.enterTree */
  registerNode(node: GameNode): void {
    this.nodes.add(node);
    for (const g of node.groups) {
      const set = this.groups.get(g) ?? new Set<GameNode>();
      this.groups.set(g, set);
      set.add(node);
    }
  }

  /** @internal GameNode.exitTree */
  unregisterNode(node: GameNode): void {
    this.nodes.delete(node);
    for (const g of node.groups) this.groups.get(g)?.delete(node);
  }

  /** @internal GameNode.queueFree */
  queueFree(node: GameNode): void {
    this.toFree.push(node);
  }

  /** Remove nodes queued with queueFree() (end of frame). */
  flushFree(): void {
    for (const n of this.toFree.splice(0)) n.parent?.removeChild(n);
  }

  dispose(): void {
    this.loop.stop();
    this.levels.unload();
    this.input.dispose();
    this.stopResize();
    this.renderer.dispose();
    this.events.clear();
  }
}
