// Game events of SIGNAL//BREAK. The contract between gameplay (main) and the presentation
// branches: audio (src/game/audio/), VFX (src/common/vfx/), UI (src/ui/hud/) subscribe here and
// never reach into gameplay objects. Owned by main; branches read it, never edit it.
// Positions are world [x, y, z] arrays so payloads can also cross the network unchanged.

export type Vec3Arr = [number, number, number];

/** Moves a player can make; skins play the clip of the same name. */
export type PlayerMove = "light1" | "light2" | "light3" | "light4" | "heavy" | "skill" | "ult" | "dash";

export type EnemyKind = "husk" | "husk_dasher" | "anchorman";

/** Run phases: title screen, the intro voice line, a wave, the boss, the result screen. */
export type RunPhase = "title" | "intro" | "wave" | "boss" | "result";

/** Narration / voice cue ids (audio branch maps each to one or more voice files). */
export type VoiceCue =
  | "intro"
  | "wave1"
  | "wave2"
  | "wave3"
  | "boss_intro"
  | "boss_phase2"
  | "perfect_dodge"
  | "ult"
  | "player_down"
  | "clear"
  | "fail";

declare module "../events.ts" {
  interface EventMap {
    "run:phase": { phase: RunPhase; wave?: number; waves?: number };
    "run:end": { result: "clear" | "fail"; time: number; score: number; rank: string; maxCombo: number };
    /** Local player's vitals; peer = co-op id (1 = host / solo). */
    "player:hp": { peer: number; hp: number; max: number };
    "player:energy": { peer: number; energy: number; max: number; ult: number; ultMax: number };
    /** A move started (swing, dash). yaw: facing in radians (three.js, 0 = -Z). */
    "player:move": { peer: number; move: PlayerMove; position: Vec3Arr; yaw: number };
    "player:dodge": { peer: number; perfect: boolean; position: Vec3Arr };
    "player:hurt": { peer: number; amount: number; position: Vec3Arr };
    "player:down": { peer: number };
    /** Damage landed on an enemy or a player. */
    "combat:hit": {
      target: "enemy" | "player";
      targetId: number;
      kind: EnemyKind | "player";
      amount: number;
      crit: boolean;
      move: string;
      position: Vec3Arr;
    };
    /** Local combo counter (0 = combo dropped). */
    combo: { count: number };
    "enemy:spawn": { id: number; kind: EnemyKind; position: Vec3Arr };
    "enemy:attack": { id: number; kind: EnemyKind; attack: string; position: Vec3Arr; yaw: number };
    "enemy:died": { id: number; kind: EnemyKind; position: Vec3Arr };
    "boss:hp": { hp: number; max: number; name: string; phase: number };
    /** Perfect-dodge slow motion of the world. */
    "fx:slowmo": { on: boolean; scale: number };
    /** Ultimate cut-in: the UI shows the character art, audio plays the sting. */
    "ult:cutin": { peer: number; character: string };
    /** Screen shake / flash requests anyone may make (main's camera + post read them). */
    "fx:shake": { strength: number; duration: number };
    voice: { cue: VoiceCue };
  }
}
