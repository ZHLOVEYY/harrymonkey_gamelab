import { GAME } from "./config.ts";

// localStorage, namespaced per game so prototypes on one domain do not share saves.
// Use for settings, rebinds and small saves; IndexedDB only when a save grows past ~1 MB.

const key = (name: string) => `${GAME.slug}:${name}`;

export function load<T>(name: string): T | null {
  try {
    const raw = localStorage.getItem(key(name));
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

/** null removes the entry. */
export function save(name: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key(name));
    else localStorage.setItem(key(name), JSON.stringify(value));
  } catch {
    // private mode / quota: the game keeps running without persistence
  }
}
