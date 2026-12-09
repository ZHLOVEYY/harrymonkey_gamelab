import { type SkinProfile, ToonSkin } from "../../characters/toon_skin.ts";
import type { CharacterSkin } from "../../game/animation/skin.ts";

// Visual layer of THE ANCHORMAN (boss, 4.5 m, CRT-head broadcaster).
// public/assets/enemies/anchorman/anchorman.glb.

export const anchormanProfile: SkinProfile = {
  path: "enemies/anchorman/anchorman.glb",
  height: 4.5,
  capsule: { color: "#2b2f3a", radius: 1.1 },
  states: {
    idle: { clip: "idle" },
    walk: { clip: "walk", speed: 2 },
    run: { clip: "walk", speed: 2 },
    stagger: { clip: "stagger", loop: false },
    die: { clip: "die", loop: false },
  },
  fallbacks: { roar: "idle", beam: "slam", sweep: "slam", hurt: "stagger" },
  hold: ["die"],
  outline: 0.018,
  rim: "#ff2e88",
  rimStrength: 0.5,
  tipFallback: "RightHand",
};

export function createAnchormanSkin(): CharacterSkin {
  return new ToonSkin(anchormanProfile);
}
