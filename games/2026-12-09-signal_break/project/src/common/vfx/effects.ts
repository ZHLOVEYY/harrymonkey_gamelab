// Effect definitions — data, not code. Each effect is layers (flipbook quads recreated from the
// MiniMax effect videos + procedural rings / pillar / beam / bars) and particle bursts. Sizes and
// lives follow the design notes; `scale` multiplies sizes and speeds at spawn.
// Local frame of every effect: x = right, y = up, z = back (forward is -Z), rotated by yaw.

/** How a quad is oriented. */
export type Orient =
  | "billboard" // faces the camera
  | "upright" // stands on the ground, turns about Y to face the camera
  | "ground" // lies flat, texture top pointing forward
  | "slash" // tilted plane in front of the player (tilt° from upright, 90 = flat)
  | "facing" // upright plane facing forward (yaw)
  | "cross"; // crossed quads from the origin along forward (beams, streaks)

export interface LayerSpec {
  kind: "flip" | "ring" | "pillar" | "beam" | "bars";
  /** flip: atlas name (atlases.json). */
  atlas?: string;
  orient?: Orient;
  /** Width × height in metres (cross: length × width; ring: diameter; pillar: radius × height). */
  size: [number, number];
  offset?: [number, number, number];
  delay?: number;
  life: number;
  /** Scale from → to over the life (ease-out). */
  grow?: [number, number];
  /** Fade-in / fade-out fractions of the life. */
  fade?: [number, number];
  /** sRGB hex. "tint" layers take VfxOptions.color instead when given. */
  color?: string;
  tint?: boolean;
  /** HDR multiplier (> 1 so bloom catches it). */
  intensity?: number;
  /** Per-channel multiplier (RGB split). */
  channel?: [number, number, number];
  tilt?: number;
  /** Mirror the texture at random per spawn (alternating slash directions). */
  mirror?: boolean;
  /** Always mirror the texture horizontally (a streak whose head is drawn on the left). */
  flipX?: boolean;
  /** Rotation in the quad's own plane, degrees (slash / ground orients). */
  spin?: number;
  /** Random roll (billboard) in radians: 0..roll. */
  roll?: number;
  /** Glitch: random sideways jump per frame, metres. */
  jitter?: number;
  /** Fraction of the atlas to play (0..1 start, end) — default the whole active window. */
  frames?: [number, number];
  /** Bigger with scale on the long axis only (beam length = 14 × scale, width fixed). */
  lengthOnly?: boolean;
  /** ring: wave count and relative line width. */
  waves?: number;
  width?: number;
  /** bars: count, bar height, bar width. */
  bars?: [number, number, number];
  colors?: string[];
}

export interface BurstSpec {
  count: number;
  delay?: number;
  shape: "sphere" | "ring" | "up" | "cone" | "disc" | "line" | "body";
  /** Spawn radius (line: length along forward). */
  radius?: number;
  offset?: [number, number, number];
  speed: [number, number];
  /** Added upward speed. */
  up?: number;
  life: [number, number];
  size: [number, number];
  colors: string[];
  tint?: boolean;
  intensity?: number;
  gravity?: number;
  drag?: number;
  flicker?: boolean;
}

export interface EffectDef {
  layers: LayerSpec[];
  bursts: BurstSpec[];
}

const CYAN = "#22e5ff";
const MAGENTA = "#ff2e88";
const YELLOW = "#ffd400";
const WHITE = "#f4f4f8";
const GREY = "#9aa0ad";
const BARS = ["#ffd400", "#22e5ff", "#3dff7a", "#ff2e88", "#ff3b3b", "#4a5bff", "#f4f4f8"];

export const EFFECTS: Record<string, EffectDef> = {
  slash_light: {
    layers: [
      {
        kind: "flip",
        atlas: "slash_light",
        orient: "slash",
        tilt: 72,
        size: [2.2, 2.2],
        offset: [0, 1.0, -0.7],
        life: 0.25,
        grow: [0.9, 1.05],
        fade: [0.05, 0.35],
        intensity: 2.2,
        tint: true,
        mirror: true,
      },
    ],
    bursts: [
      {
        count: 12,
        shape: "cone",
        offset: [0, 1.0, -1.1],
        speed: [3, 7],
        life: [0.12, 0.28],
        size: [0.035, 0.07],
        colors: [CYAN, WHITE],
        tint: true,
        intensity: 2.5,
        drag: 4,
        flicker: true,
      },
    ],
  },
  slash_heavy: {
    layers: [
      {
        kind: "flip",
        atlas: "slash_heavy",
        orient: "slash",
        tilt: 68,
        size: [3.5, 3.5],
        offset: [0, 1.1, -1.0],
        life: 0.4,
        grow: [0.85, 1.08],
        fade: [0.04, 0.35],
        intensity: 2.4,
        mirror: true,
      },
      {
        kind: "ring",
        orient: "facing",
        size: [2.6, 2.6],
        offset: [0, 1.1, -1.4],
        life: 0.35,
        delay: 0.04,
        grow: [0.3, 1],
        color: MAGENTA,
        intensity: 2.2,
        waves: 16,
        width: 0.06,
      },
      {
        kind: "ring",
        orient: "facing",
        size: [3.4, 3.4],
        offset: [0, 1.1, -1.6],
        life: 0.38,
        delay: 0.1,
        grow: [0.3, 1],
        color: CYAN,
        intensity: 1.8,
        waves: 10,
        width: 0.05,
      },
    ],
    bursts: [
      {
        count: 26,
        shape: "cone",
        offset: [0, 1.1, -1.4],
        speed: [4, 10],
        life: [0.15, 0.4],
        size: [0.04, 0.09],
        colors: [MAGENTA, CYAN, WHITE],
        intensity: 2.6,
        drag: 3.5,
        flicker: true,
      },
    ],
  },
  hit_spark: {
    layers: [
      {
        kind: "flip",
        atlas: "hit_spark",
        orient: "billboard",
        size: [0.8, 0.8],
        life: 0.2,
        grow: [0.8, 1.2],
        fade: [0, 0.4],
        intensity: 2.6,
        roll: Math.PI * 2,
      },
    ],
    bursts: [
      {
        count: 8,
        shape: "sphere",
        speed: [2.5, 5.5],
        life: [0.1, 0.22],
        size: [0.03, 0.06],
        colors: [WHITE, GREY],
        intensity: 2.5,
        drag: 5,
      },
      {
        count: 6,
        shape: "sphere",
        radius: 0.15,
        speed: [0.6, 1.6],
        life: [0.12, 0.3],
        size: [0.06, 0.11],
        colors: [CYAN, MAGENTA],
        intensity: 2.2,
        drag: 3,
        flicker: true,
      },
    ],
  },
  shockwave: {
    layers: [
      {
        kind: "flip",
        atlas: "shockwave",
        orient: "ground",
        size: [8, 8],
        offset: [0, 0.04, 0],
        life: 0.6,
        grow: [0.55, 1],
        fade: [0.02, 0.4],
        intensity: 2.0,
        tint: true,
      },
      {
        kind: "ring",
        orient: "ground",
        size: [8, 8],
        offset: [0, 0.06, 0],
        life: 0.55,
        grow: [1, 1],
        color: CYAN,
        tint: true,
        intensity: 2.2,
        waves: 20,
        width: 0.035,
      },
      {
        kind: "bars",
        size: [3.2, 1.2],
        life: 0.6,
        bars: [28, 1.3, 0.16],
        colors: [CYAN, MAGENTA, WHITE],
        intensity: 1.8,
      },
    ],
    bursts: [
      {
        count: 36,
        shape: "ring",
        radius: 0.6,
        speed: [5, 8],
        up: 0.8,
        life: [0.25, 0.5],
        size: [0.05, 0.09],
        colors: [CYAN, WHITE],
        tint: true,
        intensity: 2.3,
        drag: 3,
        offset: [0, 0.15, 0],
      },
    ],
  },
  ult_burst: {
    layers: [
      {
        kind: "pillar",
        size: [1.4, 16],
        life: 1.0,
        grow: [0.4, 1.3],
        fade: [0.03, 0.5],
        color: MAGENTA,
        tint: true,
        intensity: 3.0,
      },
      {
        kind: "flip",
        atlas: "ult_burst",
        orient: "upright",
        size: [9, 9],
        offset: [0, 4.5, 0],
        life: 1.2,
        grow: [0.9, 1.1],
        fade: [0.02, 0.35],
        intensity: 2.4,
      },
      {
        kind: "flip",
        atlas: "shockwave",
        orient: "ground",
        size: [14, 14],
        offset: [0, 0.05, 0],
        life: 0.9,
        delay: 0.08,
        grow: [0.4, 1],
        fade: [0.02, 0.4],
        color: MAGENTA,
        intensity: 2.2,
      },
      {
        kind: "ring",
        orient: "ground",
        size: [14, 14],
        offset: [0, 0.07, 0],
        life: 0.8,
        grow: [1, 1],
        color: YELLOW,
        intensity: 2.4,
        waves: 24,
        width: 0.03,
      },
      {
        kind: "ring",
        orient: "ground",
        size: [14, 14],
        offset: [0, 0.08, 0],
        life: 0.9,
        delay: 0.18,
        grow: [1, 1],
        color: CYAN,
        intensity: 2.0,
        waves: 14,
        width: 0.03,
      },
      { kind: "bars", size: [5, 3], life: 1.1, delay: 0.1, bars: [40, 2.8, 0.3], colors: BARS, intensity: 2.0 },
    ],
    bursts: [
      {
        count: 70,
        shape: "up",
        radius: 1,
        speed: [6, 13],
        up: 6,
        life: [0.6, 1.1],
        size: [0.12, 0.24],
        colors: BARS,
        intensity: 2.2,
        gravity: 9,
        drag: 0.8,
      },
      {
        count: 50,
        shape: "ring",
        radius: 1.5,
        speed: [8, 14],
        up: 1,
        life: [0.3, 0.7],
        size: [0.06, 0.1],
        colors: [WHITE, MAGENTA],
        intensity: 2.6,
        drag: 2.5,
        offset: [0, 0.3, 0],
      },
    ],
  },
  dodge_glitch: {
    layers: [
      {
        kind: "flip",
        atlas: "dodge_glitch",
        orient: "upright",
        size: [2.6, 2.6],
        offset: [0, 1.05, 0],
        life: 1.5,
        fade: [0.02, 0.45],
        intensity: 2.0,
        jitter: 0.06,
      },
      {
        kind: "flip",
        atlas: "dodge_glitch",
        orient: "upright",
        size: [2.6, 2.6],
        offset: [0.35, 1.05, 0.2],
        life: 0.9,
        delay: 0.05,
        fade: [0.02, 0.6],
        intensity: 0.8,
        color: CYAN,
        tint: true,
        jitter: 0.1,
      },
    ],
    bursts: [
      {
        count: 44,
        shape: "body",
        radius: 0.45,
        offset: [0, 1.0, 0],
        speed: [0.3, 1.6],
        life: [0.4, 1.3],
        size: [0.05, 0.12],
        colors: [CYAN, MAGENTA, WHITE],
        tint: true,
        intensity: 2.3,
        drag: 1.5,
        flicker: true,
      },
    ],
  },
  dash_trail: {
    layers: [
      {
        kind: "flip",
        atlas: "dash_trail",
        orient: "cross",
        size: [4.2, 1.1],
        offset: [0, 0.95, 0.6],
        life: 0.3,
        fade: [0.02, 0.45],
        intensity: 2.0,
        tint: true,
        mirror: true,
      },
    ],
    bursts: [
      {
        count: 14,
        shape: "line",
        radius: 3.5,
        offset: [0, 0.9, 0],
        speed: [0.2, 1.2],
        life: [0.12, 0.3],
        size: [0.03, 0.06],
        colors: [CYAN, WHITE],
        tint: true,
        intensity: 2.2,
        drag: 3,
      },
    ],
  },
  enemy_spawn: {
    layers: [
      {
        kind: "flip",
        atlas: "enemy_spawn",
        orient: "upright",
        size: [2.6, 2.6],
        offset: [0, 1.25, 0],
        life: 1.0,
        fade: [0.03, 0.3],
        intensity: 2.0,
        jitter: 0.03,
      },
      {
        kind: "ring",
        orient: "ground",
        size: [2.4, 2.4],
        offset: [0, 0.04, 0],
        life: 0.7,
        grow: [1, 1],
        color: GREY,
        intensity: 1.6,
        waves: 30,
        width: 0.08,
      },
    ],
    bursts: [
      {
        count: 30,
        shape: "body",
        radius: 0.5,
        offset: [0, 1.2, 0],
        speed: [0.2, 1.2],
        up: 0.6,
        life: [0.3, 0.9],
        size: [0.05, 0.1],
        colors: [GREY, WHITE, CYAN],
        intensity: 1.9,
        drag: 1.5,
        flicker: true,
      },
    ],
  },
  enemy_death: {
    layers: [
      {
        kind: "flip",
        atlas: "enemy_death",
        orient: "upright",
        size: [2.4, 2.4],
        offset: [0, 1.15, 0],
        life: 0.8,
        fade: [0.02, 0.3],
        intensity: 1.9,
      },
    ],
    bursts: [
      {
        count: 70,
        shape: "body",
        radius: 0.45,
        offset: [0, 1.0, 0],
        speed: [0.1, 0.8],
        up: 1.4,
        life: [0.5, 0.95],
        size: [0.05, 0.11],
        colors: [GREY, WHITE, GREY],
        intensity: 1.8,
        gravity: -1.5,
        drag: 0.6,
        flicker: true,
      },
    ],
  },
  boss_slam: {
    layers: [
      {
        kind: "flip",
        atlas: "boss_slam",
        orient: "ground",
        size: [12, 12],
        offset: [0, 0.05, 0],
        life: 0.8,
        grow: [0.6, 1],
        fade: [0.02, 0.4],
        intensity: 2.0,
      },
      {
        kind: "ring",
        orient: "ground",
        size: [12, 12],
        offset: [0, 0.07, 0],
        life: 0.6,
        grow: [1, 1],
        color: YELLOW,
        intensity: 2.2,
        waves: 9,
        width: 0.045,
      },
    ],
    bursts: [
      {
        count: 40,
        shape: "ring",
        radius: 0.8,
        speed: [4, 9],
        up: 5,
        life: [0.5, 0.8],
        size: [0.1, 0.22],
        colors: ["#3a3346", "#ff8a3d", "#5a5068"],
        intensity: 1.6,
        gravity: 16,
        drag: 0.5,
      },
      {
        count: 30,
        shape: "ring",
        radius: 1.5,
        speed: [2.5, 5],
        up: 0.4,
        life: [0.5, 0.8],
        size: [0.3, 0.55],
        colors: [GREY],
        intensity: 0.5,
        drag: 2.5,
        offset: [0, 0.3, 0],
      },
    ],
  },
  boss_beam: {
    layers: [
      {
        kind: "flip",
        atlas: "boss_beam",
        orient: "cross",
        size: [14, 3.2],
        offset: [0, 2.2, 0],
        life: 1.0,
        fade: [0.05, 0.3],
        intensity: 2.2,
        lengthOnly: true,
      },
      {
        kind: "beam",
        orient: "cross",
        size: [14, 1.1],
        offset: [0, 2.2, 0],
        life: 1.0,
        grow: [0.3, 1],
        fade: [0.05, 0.25],
        color: MAGENTA,
        intensity: 2.6,
        lengthOnly: true,
      },
      {
        kind: "flip",
        atlas: "hit_spark",
        orient: "billboard",
        size: [2.6, 2.6],
        offset: [0, 2.2, 0],
        life: 1.0,
        fade: [0.02, 0.3],
        color: MAGENTA,
        intensity: 2.6,
        roll: 6.28,
      },
    ],
    bursts: [
      {
        count: 40,
        shape: "line",
        radius: 13,
        offset: [0, 2.2, 0],
        speed: [0.5, 2.5],
        up: 0.5,
        life: [0.2, 0.6],
        size: [0.06, 0.12],
        colors: [MAGENTA, WHITE, YELLOW],
        intensity: 2.4,
        drag: 2,
        flicker: true,
      },
      {
        count: 20,
        delay: 0.4,
        shape: "line",
        radius: 13,
        offset: [0, 2.2, 0],
        speed: [0.5, 2.5],
        up: 0.5,
        life: [0.2, 0.5],
        size: [0.06, 0.12],
        colors: [MAGENTA, CYAN],
        intensity: 2.4,
        drag: 2,
        flicker: true,
      },
    ],
  },
  player_hurt: {
    layers: [
      {
        kind: "flip",
        atlas: "player_hurt",
        orient: "billboard",
        size: [1.7, 1.7],
        offset: [0, 1.0, 0],
        life: 0.3,
        fade: [0, 0.4],
        color: "#ff4040",
        intensity: 2.2,
        jitter: 0.05,
        roll: 0.4,
      },
    ],
    bursts: [
      {
        count: 16,
        shape: "body",
        radius: 0.35,
        offset: [0, 1.0, 0],
        speed: [1.5, 3.5],
        life: [0.1, 0.28],
        size: [0.04, 0.08],
        colors: ["#ff2e2e", WHITE],
        intensity: 2.4,
        drag: 4,
        flicker: true,
      },
    ],
  },
};
