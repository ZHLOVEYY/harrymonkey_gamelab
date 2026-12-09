import type { CharacterSkin } from "../../game/animation/skin.ts";
import { type SkinProfile, ToonSkin } from "../toon_skin.ts";

// Visual layer of RIFF, the second playable courier: public/assets/characters/riff/riff.glb,
// same pipeline as JUNO. Same clip names as JUNO (he shares
// hero.ts moves; play(clip, seconds) stretches his heavier swings to JUNO's timings). The axe
// LOW END is a mesh on the right-hand bone "weapon"; its tip node "weapon_tip" feeds the trails.

export const riffProfile: SkinProfile = {
  path: "characters/riff/riff.glb",
  height: 1.9,
  capsule: { color: "#ff8a1f", radius: 0.4 },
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
  outline: 0.007,
  rim: "#ff8a1f",
  tip: "weapon_tip",
  tipFallback: "weapon",
};

export function createRiffSkin(): CharacterSkin {
  return new ToonSkin(riffProfile);
}
