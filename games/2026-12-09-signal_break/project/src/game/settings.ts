import { load, save } from "./save.ts";

// Player-facing settings (volume, sensitivity, quality). Defaults here; changes saved locally.

export interface Settings {
  volume: number;
  sensitivity: number;
  /** Max device pixel ratio; lower = faster on weak phones. */
  pixelRatio: number;
  shadows: boolean;
}

const DEFAULTS: Settings = { volume: 0.8, sensitivity: 1, pixelRatio: 2, shadows: true };

export const settings: Settings = { ...DEFAULTS, ...(load<Partial<Settings>>("settings") ?? {}) };

export function saveSettings(): void {
  save("settings", settings);
}

export function resetSettings(): void {
  Object.assign(settings, DEFAULTS);
  save("settings", null);
}
