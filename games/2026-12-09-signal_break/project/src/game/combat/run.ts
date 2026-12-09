import * as THREE from "three";
import waves from "../../data/waves.json";
import { Anchorman } from "../../enemies/anchorman/anchorman.ts";
import type { Enemy } from "../../enemies/enemy.ts";
import { Husk } from "../../enemies/husk/husk.ts";
import type { Game, GameSystem } from "../game.ts";
import { Combat } from "./combat.ts";
import type { EnemyKind, RunPhase } from "./combat_events.ts";

/**
 * One run of a district: intro → waves → boss → result. The host (or solo game) decides; the
 * co-op layer mirrors phases and spawns to clients (`onSpawn`, `onPhase` hooks). Ends with
 * `run:end`; main shows the result screen.
 */

export interface RunEnd {
  result: "clear" | "fail";
  time: number;
  score: number;
  rank: string;
  maxCombo: number;
  /** Quit from the pause menu: no result screen. */
  aborted?: boolean;
}

export class RunDirector implements GameSystem {
  readonly id = "run";
  phase: RunPhase = "title";
  wave = 0;
  elapsed = 0;
  private alive = new Set<Enemy>();
  private timer = 0;
  private pendingSpawns: { kind: EnemyKind; at: string; t: number }[] = [];
  private boss: Anchorman | null = null;
  private finished = false;
  /** Seconds left of the post-kill hold (-1 = not started). */
  private holdLeft = -1;
  /** Number of players in the run (boss hp scaling). */
  players = 1;
  /** Co-op hooks (host broadcasts; clients replay). */
  onSpawn: ((e: Enemy, marker: string) => void) | null = null;
  onPhase: ((phase: RunPhase, wave: number) => void) | null = null;
  resolveEnd: ((r: RunEnd) => void) | null = null;

  static of(game: Game): RunDirector {
    let r = game.getSystem<RunDirector>("run");
    if (!r) {
      r = new RunDirector(game);
      game.addSystem(r);
    }
    return r;
  }

  private constructor(private game: Game) {
    game.events.on("enemy:died", ({ id }) => {
      for (const e of this.alive) if (e.id === id) this.alive.delete(e);
    });
    game.probes.set("run", () => ({
      phase: this.phase,
      wave: this.wave,
      alive: this.alive.size,
      elapsed: +this.elapsed.toFixed(1),
    }));
    game.commands.set("run_start", () => this.start());
    game.commands.set("quit_run", () => this.abort());
    game.commands.set("skip_wave", () => {
      for (const e of [...this.alive]) e.die();
      this.pendingSpawns = [];
    });
    game.commands.set("goto_boss", () => {
      for (const e of [...this.alive]) e.die();
      this.pendingSpawns = [];
      this.setPhase("boss", waves.waves.length);
      this.timer = 1;
    });
  }

  teardownLevel(): void {
    this.alive.clear();
    this.pendingSpawns = [];
    this.boss = null;
  }

  private get authority(): boolean {
    return Combat.of(this.game).authority;
  }

  /** Begin a run (title → intro). Resolves at the end. */
  start(): Promise<RunEnd> {
    this.finished = false;
    this.holdLeft = -1;
    this.elapsed = 0;
    this.wave = 0;
    this.boss = null;
    Combat.of(this.game).resetStats();
    this.setPhase("intro", 0);
    this.timer = waves.introDelay;
    this.game.events.emit("voice", { cue: "intro" });
    return new Promise((ok) => {
      this.resolveEnd = ok;
    });
  }

  setPhase(phase: RunPhase, wave: number): void {
    this.phase = phase;
    this.wave = wave;
    this.game.events.emit("run:phase", { phase, wave, waves: waves.waves.length });
    if (phase === "wave") this.game.events.emit("voice", { cue: `wave${wave}` as "wave1" });
    if (phase === "boss") this.game.events.emit("voice", { cue: "boss_intro" });
    if (this.authority) this.onPhase?.(phase, wave);
  }

  /** Spawn an enemy at a level marker (host / solo; clients get it via the co-op layer). */
  spawn(kind: EnemyKind, marker: string, id?: number, pos?: THREE.Vector3): Enemy {
    const at = pos ?? this.game.levels.marker(marker) ?? new THREE.Vector3();
    let e: Enemy;
    if (kind === "anchorman") {
      const a = new Anchorman(id, 1 + waves.bossHpPerExtraPlayer * (this.players - 1));
      a.onSummon = () => {
        for (const [k, m] of waves.summon) this.queue(k as EnemyKind, m, 0.3);
      };
      this.boss = a;
      e = a;
    } else e = new Husk(kind, id);
    e.object.position.copy(at);
    // face the players' side of the arena
    e.object.rotation.y = Math.atan2(-(0 - at.x), -(10 - at.z));
    const level = this.game.levels.root ?? this.game.root;
    level.addChild(e);
    this.alive.add(e);
    if (this.authority) this.onSpawn?.(e, marker);
    return e;
  }

  private queue(kind: EnemyKind, at: string, delay: number): void {
    this.pendingSpawns.push({ kind, at, t: delay });
  }

  private startWave(n: number): void {
    this.setPhase("wave", n);
    waves.waves[n - 1].forEach(([kind, at], i) => {
      this.queue(kind as EnemyKind, at, 0.6 + i * waves.spawnStagger);
    });
  }

  private playersDown(): boolean {
    const heroes = [...this.game.group("player"), ...this.game.group("player_proxy")] as unknown as {
      state?: string;
    }[];
    return heroes.length > 0 && heroes.every((h) => h.state === "down");
  }

  private end(result: "clear" | "fail"): void {
    if (this.finished) return;
    this.finished = true;
    const c = Combat.of(this.game);
    const timeBonus = result === "clear" ? Math.max(0, 300 - this.elapsed) * 15 : 0;
    const score = Math.round(c.damageDealt + c.maxCombo * 40 + timeBonus + (result === "clear" ? 2000 : 0));
    const rank = result === "clear" ? (waves.ranks.find(([, min]) => score >= (min as number))?.[0] as string) : "F";
    const r: RunEnd = { result, time: +this.elapsed.toFixed(1), score, rank, maxCombo: c.maxCombo };
    this.setPhase("result", this.wave);
    this.game.events.emit("run:end", r);
    this.game.events.emit("voice", { cue: result });
    this.resolveEnd?.(r);
  }

  /** Leave the run without a result (pause menu → quit to title). */
  abort(): void {
    if (this.finished || this.phase === "title") return;
    this.finished = true;
    this.pendingSpawns = [];
    this.phase = "title";
    this.resolveEnd?.({ result: "fail", time: this.elapsed, score: 0, rank: "-", maxCombo: 0, aborted: true });
  }

  /** Co-op client: the host ended the run. */
  remoteEnd(r: RunEnd): void {
    if (this.finished) return;
    this.finished = true;
    this.phase = "result";
    this.game.events.emit("run:end", r);
    this.game.events.emit("voice", { cue: r.result });
    this.resolveEnd?.(r);
  }

  physicsUpdate(dt: number): void {
    if (this.phase === "title" || this.phase === "result") return;
    this.elapsed += dt;
    if (!this.authority) return;
    for (let i = this.pendingSpawns.length - 1; i >= 0; i--) {
      const s = this.pendingSpawns[i];
      s.t -= dt;
      if (s.t <= 0) {
        this.pendingSpawns.splice(i, 1);
        this.spawn(s.kind, s.at);
      }
    }
    if (this.playersDown()) {
      this.end("fail");
      return;
    }
    this.timer -= dt;
    if (this.phase === "intro" && this.timer <= 0) this.startWave(1);
    else if (this.phase === "wave" && !this.alive.size && !this.pendingSpawns.length) {
      if (this.timer > waves.waveGap) this.timer = waves.waveGap;
      if (this.timer <= 0) {
        if (this.wave < waves.waves.length) this.startWave(this.wave + 1);
        else {
          this.setPhase("boss", this.wave);
          this.timer = 1.5;
        }
      }
    } else if (this.phase === "wave") this.timer = 999;
    else if (this.phase === "boss") {
      if (!this.boss && this.timer <= 0) this.spawn("anchorman", "boss");
      // hold 4.2 s after the kill: the street's "signal restored" climax (billboard dies, signs
      // ripple back on) must play before the result card covers it
      if (this.boss && !this.boss.alive) {
        if (this.holdLeft < 0) this.holdLeft = 4.2;
        this.holdLeft -= dt;
        if (this.holdLeft <= 0) this.end("clear");
      }
    }
  }
}
