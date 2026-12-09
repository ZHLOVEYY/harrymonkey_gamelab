import * as THREE from "three";
import { srgb } from "../colors.ts";
import type { Game } from "../game.ts";
import { GameNode } from "../node.ts";
import { Physics } from "../physics/physics.ts";
import { kindFactory, knownKinds } from "./kinds.ts";
import { type LevelData, needsPhysics, type SpawnPoint, validateLevel } from "./level_data.ts";

type LevelScript = { setup?: (game: Game, data: LevelData) => void | Promise<void> };

// Every level folder: src/levels/<name>/<name>.json (+ optional <name>.ts with setup()).
// Test levels live in src/debug/levels/ and exist only in dev / test builds (__DEBUG__ is a
// build-time constant, so release builds drop the whole branch and its files).
const levelFiles: Record<string, () => Promise<LevelData>> = {
  ...import.meta.glob<LevelData>("../../levels/*/*.json", { import: "default" }),
  ...(__DEBUG__ ? import.meta.glob<LevelData>("../../debug/levels/*/*.json", { import: "default" }) : {}),
};
const levelScripts: Record<string, () => Promise<LevelScript>> = {
  ...import.meta.glob<LevelScript>("../../levels/*/*.ts"),
  ...(__DEBUG__ ? import.meta.glob<LevelScript>("../../debug/levels/*/*.ts") : {}),
};

function fileOf(name: string, ext: string): string | undefined {
  const tail = `/levels/${name}/${name}.${ext}`;
  return Object.keys(ext === "json" ? levelFiles : levelScripts).find((k) => k.endsWith(tail));
}

export function levelNames(): string[] {
  return Object.keys(levelFiles).map((p) => p.split("/").at(-2)!);
}

/**
 * Loads and unloads levels. unload() removes every node the level made, its physics world and
 * its listeners — three.js has no reload_current_scene(), so this is the reset path; restart =
 * load(current) again.
 */
export class LevelManager {
  root: GameNode | null = null;
  data: LevelData | null = null;
  current = "";

  constructor(private game: Game) {}

  async load(name: string): Promise<void> {
    const file = fileOf(name, "json");
    const loadData = file ? levelFiles[file] : undefined;
    if (!loadData) throw new Error(`level "${name}" not found (have: ${levelNames().join(", ")})`);
    this.unload();
    const game = this.game;
    game.events.emit("level:loading", { name, progress: 0 });
    const data = structuredClone(await loadData());
    const errors = validateLevel(data, knownKinds());
    if (errors.length) throw new Error(`level "${name}" is invalid:\n  ${errors.join("\n  ")}`);

    if (needsPhysics(data)) game.physics = await Physics.create(data.gravity);
    game.scene.background = data.background ? srgb(data.background) : null;
    game.scene.fog = data.fog ? new THREE.Fog(srgb(data.fog[0]), data.fog[1], data.fog[2]) : null;

    const root = new GameNode(`level:${name}`);
    this.root = root;
    this.data = data;
    this.current = name;
    const ctx = { game, level: data };
    let done = 0;
    for (const obj of data.objects) {
      const node = await kindFactory(obj.kind)!(obj, ctx);
      root.addChild(node);
      game.events.emit("level:loading", { name, progress: ++done / data.objects.length });
    }
    game.root.addChild(root);
    const scriptFile = fileOf(name, "ts");
    const script = scriptFile ? levelScripts[scriptFile] : undefined;
    if (script) await (await script()).setup?.(game, data);
    game.events.emit("level:loaded", { name });
  }

  unload(): void {
    if (!this.root) return;
    const name = this.current;
    this.game.root.removeChild(this.root);
    this.game.flushFree();
    this.game.physics?.dispose();
    this.game.physics = null;
    this.root = null;
    this.data = null;
    this.game.events.emit("level:unloaded", { name });
  }

  /** Restart the current level (Godot reload_current_scene). */
  reload(): Promise<void> {
    return this.load(this.current);
  }

  spawn(name = "default"): SpawnPoint | null {
    return this.data?.spawns?.find((s) => s.name === name) ?? this.data?.spawns?.[0] ?? null;
  }

  /** World position of a marker object or spawn point by name. */
  marker(name: string): THREE.Vector3 | null {
    const node = this.root?.find(name);
    if (node) return node.object.getWorldPosition(new THREE.Vector3());
    const s = this.data?.spawns?.find((sp) => sp.name === name);
    return s ? new THREE.Vector3(...s.position) : null;
  }
}
