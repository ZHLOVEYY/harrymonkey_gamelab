import type { CharacterSkin } from "../../game/animation/skin.ts";
import { type SkinProfile, ToonSkin } from "../toon_skin.ts";

// Visual layer of JUNO (the playable courier): public/assets/characters/hero/hero.glb, made
// MiniMax Design sheet → Tripo → Blender → Tripo rig + motions.
// The blade BASSLINE is a mesh on the right-hand
// bone "weapon"; its tip node "weapon_tip" feeds the slash trails.

export const heroProfile: SkinProfile = {
  path: "characters/hero/hero.glb",
  height: 1.7,
  capsule: { color: "#ff4fa3", radius: 0.33 },
  states: {
    idle: { clip: "idle" },
    run: { clip: "run", speed: 6 },
    sprint: { clip: "sprint", speed: 9 },
    walk: { clip: "run", speed: 6 },
    down: { clip: "down", loop: false },
    victory: { clip: "victory", loop: false },
  },
  fallbacks: { sprint: "run", light4: "light1", heavy: "light3", skill: "heavy", ult: "heavy", dash: "run" },
  hold: ["down"],
  outline: 0.006,
  rim: "#22e5ff",
  tip: "weapon_tip",
  tipFallback: "weapon",
};

export function createHeroSkin(): CharacterSkin {
  return new ToonSkin(heroProfile);
}
