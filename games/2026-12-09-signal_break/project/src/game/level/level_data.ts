import type { BodyDesc } from "../physics/physics.ts";

/**
 * A level is data, not code: src/levels/<name>/<name>.json, read by the
 * LevelManager. Each object has a `kind`; kinds are registered by code (built-ins in
 * kinds.ts, game objects register their own, e.g. "player"). An optional
 * src/levels/<name>/<name>.ts exports `setup(game, data)` for level-only logic.
 * Pattern: Kinema LevelDataV2 (objects with source / transform / physics / userData).
 */

export type Vec3 = [number, number, number];

export interface LevelObject {
  kind: string;
  name?: string;
  position?: Vec3;
  /** Degrees, XYZ order (as in Blender / the Godot inspector). */
  rotation?: Vec3;
  scale?: Vec3 | number;
  /** sRGB hex. */
  color?: string;
  /** Kind-specific size: box [w, h, d], ground [w, d], sphere [r]. */
  size?: number[];
  /** For kind "glb": path under public/assets/. */
  glb?: string;
  physics?: BodyDesc;
  /** Anything else the kind reads (tuning, ids, links). */
  props?: Record<string, unknown>;
}

export interface SpawnPoint {
  name: string;
  position: Vec3;
  /** Yaw in degrees. */
  yaw?: number;
}

export interface LevelData {
  version: 1;
  name: string;
  /** sRGB hex background; fog [color, near, far]. */
  background?: string;
  fog?: [string, number, number];
  /** Load Rapier for this level (also implied by any object with `physics`). */
  physics?: boolean;
  gravity?: number;
  spawns?: SpawnPoint[];
  objects: LevelObject[];
}

export function needsPhysics(data: LevelData): boolean {
  return !!data.physics || data.objects.some((o) => o.physics);
}

/** Problems a loader would trip on, as readable strings (empty = valid). */
export function validateLevel(data: unknown, knownKinds: Set<string>): string[] {
  const errors: string[] = [];
  const d = data as Partial<LevelData>;
  if (!d || typeof d !== "object") return ["not an object"];
  if (d.version !== 1) errors.push(`version must be 1, got ${String(d.version)}`);
  if (typeof d.name !== "string") errors.push("name missing");
  if (!Array.isArray(d.objects)) return [...errors, "objects must be an array"];
  d.objects.forEach((o, i) => {
    if (!knownKinds.has(o.kind)) errors.push(`objects[${i}]: unknown kind "${o.kind}"`);
    for (const key of ["position", "rotation"] as const) {
      const v = o[key];
      if (v && (!Array.isArray(v) || v.length !== 3 || v.some((n) => typeof n !== "number"))) {
        errors.push(`objects[${i}].${key} must be [x, y, z]`);
      }
    }
    if (o.kind === "glb" && !o.glb) errors.push(`objects[${i}]: kind glb needs "glb"`);
  });
  for (const s of d.spawns ?? [])
    if (!s.name || s.position?.length !== 3) errors.push(`spawn ${s.name ?? "?"} is malformed`);
  return errors;
}
