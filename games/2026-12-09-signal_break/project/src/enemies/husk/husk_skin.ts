import { type SkinProfile, ToonSkin } from "../../characters/toon_skin.ts";
import type { CharacterSkin } from "../../game/animation/skin.ts";

// Visual layer of the Static Husk (grunt enemy) and its "dasher" variant (same model, violet
// recolour, a little smaller). public/assets/enemies/husk/husk.glb.

export const huskProfile: SkinProfile = {
  path: "enemies/husk/husk.glb",
  height: 1.8,
  capsule: { color: "#5a6170", radius: 0.4 },
  states: {
    idle: { clip: "idle" },
    walk: { clip: "walk", speed: 1.4 },
    run: { clip: "run", speed: 4 },
    die: { clip: "die", loop: false },
  },
  fallbacks: { run: "walk", lunge: "attack", spawn: "idle" },
  hold: ["die"],
  outline: 0.007,
  rim: "#22e5ff",
  rimStrength: 0.45,
  tipFallback: "RightHand",
};

export function createHuskSkin(variant: "husk" | "husk_dasher"): CharacterSkin {
  if (variant === "husk") return new ToonSkin(huskProfile);
  return new ToonSkin({
    ...huskProfile,
    capsule: { color: "#7a3cff", radius: 0.36 },
    scale: 0.92,
    colorize: "#c9a8ff",
    rim: "#ff2e88",
    rimStrength: 0.8,
  });
}
