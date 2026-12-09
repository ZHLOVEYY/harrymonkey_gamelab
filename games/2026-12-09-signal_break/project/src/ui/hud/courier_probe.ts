import type { Game } from "../../game/game.ts";

/**
 * The courier id the local hero wears (main's `courier` probe), or null. Guarded: the probe
 * throws on levels whose player is not a Hero (arena / test yard capsule has no `.courier`).
 */
export function wornCourier(game: Game): string | null {
  try {
    const id = game.probes.get("courier")?.();
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}
