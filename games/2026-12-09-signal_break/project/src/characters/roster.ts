import { CapsuleSkin, type CharacterSkin } from "../game/animation/skin.ts";
import { load, save } from "../game/save.ts";
import { createHeroSkin } from "./hero/hero_skin.ts";

/**
 * Playable couriers. All share JUNO's moveset (hero.ts); a courier is a skin, a name and a
 * cut-in. A skin factory that is not in the build yet (a branch still making it) falls back to
 * a capsule, so the roster can list it early.
 */

export interface Courier {
  id: string;
  name: string;
  createSkin(): CharacterSkin;
}

// optional skins delivered by branches: picked up when their file exists
const optional = import.meta.glob<{ createRiffSkin?: () => CharacterSkin }>("./riff/riff_skin.ts", { eager: true });
const riffSkin = Object.values(optional)[0]?.createRiffSkin;

export const ROSTER: Courier[] = [
  { id: "juno", name: "JUNO", createSkin: createHeroSkin },
  { id: "riff", name: "RIFF", createSkin: riffSkin ?? (() => new CapsuleSkin("#ff8a1f", 1.9, 0.4)) },
];

const KEY = "courier";

export function courier(id: string): Courier {
  return ROSTER.find((c) => c.id === id) ?? ROSTER[0];
}

/** The local player's pick (saved). */
export function chosenCourier(): Courier {
  return courier(load<string>(KEY) ?? "juno");
}

export function chooseCourier(id: string): void {
  save(KEY, courier(id).id);
}
