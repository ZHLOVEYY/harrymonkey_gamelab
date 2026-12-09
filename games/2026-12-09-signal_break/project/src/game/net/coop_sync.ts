import * as THREE from "three";
import type { Hero } from "../../characters/hero/hero.ts";
import { RemoteHero } from "../../characters/hero/remote_hero.ts";
import { ROSTER } from "../../characters/roster.ts";
import combatData from "../../data/combat.json";
import type { Enemy } from "../../enemies/enemy.ts";
import { Combat, type EnemyStrike, type HitInfo } from "../combat/combat.ts";
import type { EnemyKind, PlayerMove, RunPhase } from "../combat/combat_events.ts";
import { RunDirector } from "../combat/run.ts";
import type { Game, GameSystem } from "../game.ts";

/**
 * SIGNAL//BREAK co-op (replaces the template's capsule PlayerSync; registered under the same id
 * "player_sync" so createNet() does not add the capsule demo). Authority, per the co-op
 * board:
 *   own body (pose, moves, dodges, own hp)  → that player; others draw it (RemoteHero)
 *   enemies, damage to enemies, waves, end  → host; clients get spawns, 15 Hz snapshots, deaths
 *   enemy blows                             → host announces them; each client judges its own hero
 *   hit sparks, sounds, numbers             → local, at once
 * RPCs: hp (pose, unreliable 20 Hz), mv (move started), hit (client → host), strike, spawn,
 * snap (unreliable 15 Hz), die, phase, end.
 */

const POSE_HZ = 20;
const SNAP_HZ = 15;
const SILENT_MS = 3000;
const STATES = ["spawn", "chase", "hurt", "windup", "lunge", "recover", "intro", "stagger", "dead"];
const HERO_STATES = ["move", "attack", "dash", "hurt", "down"];
const SHAPES = ["arc", "circle", "line"] as const;
const PHASES: RunPhase[] = ["title", "intro", "wave", "boss", "result"];
const MOVES = combatData.moves as Record<string, { dur: number; hit: number }>;

export class CoopSync implements GameSystem {
  readonly id = "player_sync";
  readonly remotes = new Map<number, RemoteHero>();
  private poseT = 0;
  private snapT = 0;
  private wired = false;
  private placedFor = 0;

  constructor(private game: Game) {
    game.events.on("net:peer_left", ({ peer }) => this.drop(peer));
    game.events.on("net:ended", () => {
      for (const p of [...this.remotes.keys()]) this.drop(p);
      this.placedFor = 0;
      this.hero()?.setPeer(1);
    });
    game.events.on("net:peer_joined", ({ peer }) => this.welcome(peer));
    game.events.on("player:move", (m) => {
      const s = this.session();
      if (s && m.peer === this.hero()?.peer) this.game.net?.rpc.call("mv", [m.move, +m.yaw.toFixed(3)]);
    });
    game.probes.set("coop", () => ({
      remotes: [...this.remotes.values()].map((r) => ({ peer: r.peer, state: r.state, hp: r.hp })),
      role: this.session()?.role ?? "none",
    }));
  }

  private session() {
    const s = this.game.net?.session;
    return s && s.role !== "none" ? s : null;
  }

  private hero(): Hero | undefined {
    return this.game.first("player") as Hero | undefined;
  }

  private wire(): void {
    const net = this.game.net;
    if (!net || this.wired) return;
    this.wired = true;
    const rpc = net.rpc;
    const combat = Combat.of(this.game);
    const run = RunDirector.of(this.game);

    combat.sendHit = (id, h) =>
      rpc.call(
        "hit",
        [id, h.amount, h.crit ? 1 : 0, h.move, h.knock, h.stagger, +h.from.x.toFixed(2), +h.from.z.toFixed(2), h.peer],
        { to: 1 },
      );
    combat.sendStrike = (s) =>
      rpc.call("strike", [
        s.enemyId,
        s.kind,
        s.attack,
        SHAPES.indexOf(s.shape),
        +s.origin.x.toFixed(2),
        +s.origin.z.toFixed(2),
        +s.yaw.toFixed(3),
        s.range,
        s.arc ?? 0,
        s.width ?? 0,
        s.damage,
        +(s.impactAt - combat.time).toFixed(3),
      ]);
    run.onSpawn = (e, marker) =>
      rpc.call("spawn", [e.id, e.kind, marker, +e.position.x.toFixed(2), +e.position.z.toFixed(2)]);
    run.onPhase = (phase, wave) => rpc.call("phase", [PHASES.indexOf(phase), wave]);
    this.game.events.on("enemy:died", ({ id }) => {
      if (combat.authority && this.session()) rpc.call("die", [id]);
    });
    this.game.events.on("run:end", (r) => {
      if (combat.authority && this.session()) rpc.call("end", [r.result, r.time, r.score, r.rank, r.maxCombo]);
    });

    rpc.on("hp", (from, x, y, z, yaw, st, hp, ch) =>
      this.pose(from, x as number, y as number, z as number, yaw as number, st as number, hp as number, ch as number),
    );
    rpc.on("mv", (from, move, yaw) => {
      const m = MOVES[move as string];
      this.remotes.get(from)?.playMove(move as PlayerMove, yaw as number, m?.dur ?? combatData.dash.dur, m?.hit ?? 0);
    });
    rpc.on("hit", (_from, id, amount, crit, move, knock, stagger, fx, fz, peer) => {
      const hit: HitInfo = {
        amount: amount as number,
        crit: !!crit,
        move: move as string,
        knock: knock as number,
        stagger: stagger as number,
        from: new THREE.Vector3(fx as number, 0, fz as number),
        peer: peer as number,
      };
      combat.applyRemoteHit(id as number, hit);
    });
    rpc.on("strike", (_from, enemyId, kind, attack, shape, ox, oz, yaw, range, arc, width, damage, delay) => {
      if (combat.authority) return;
      const s: EnemyStrike = {
        enemyId: enemyId as number,
        kind: kind as EnemyKind,
        attack: attack as string,
        shape: SHAPES[shape as number],
        origin: new THREE.Vector3(ox as number, 0, oz as number),
        yaw: yaw as number,
        range: range as number,
        arc: (arc as number) || undefined,
        width: (width as number) || undefined,
        damage: damage as number,
        impactAt: combat.time + (delay as number),
      };
      combat.scheduleEnemyStrike(s, true);
      this.enemy(s.enemyId)?.remoteAttack(s.attack, delay as number, s);
    });
    rpc.on("spawn", (_from, id, kind, marker, x, z) => {
      if (combat.authority || this.enemy(id as number)) return;
      run.spawn(kind as EnemyKind, marker as string, id as number, new THREE.Vector3(x as number, 0, z as number));
    });
    rpc.on("snap", (_from, ...flat) => {
      if (combat.authority) return;
      for (let i = 0; i + 5 < flat.length; i += 6) {
        const e = this.enemy(flat[i] as number);
        e?.applySnapshot({
          id: e.id,
          kind: e.kind,
          x: flat[i + 1] as number,
          z: flat[i + 2] as number,
          yaw: flat[i + 3] as number,
          hp: flat[i + 4] as number,
          state: STATES[flat[i + 5] as number] ?? "chase",
        });
      }
    });
    rpc.on("die", (_from, id) => {
      if (!combat.authority) this.enemy(id as number)?.die();
    });
    rpc.on("phase", (_from, p, wave) => {
      if (combat.authority) return;
      run.setPhase(PHASES[p as number], wave as number);
    });
    rpc.on("end", (_from, result, time, score, rank, maxCombo) => {
      if (combat.authority) return;
      run.remoteEnd({
        result: result as "clear" | "fail",
        time: time as number,
        score: score as number,
        rank: rank as string,
        maxCombo: Math.max(maxCombo as number, Combat.of(this.game).maxCombo),
      });
    });
  }

  private enemy(id: number): Enemy | undefined {
    return this.game.group("enemy").find((e) => (e as Enemy).id === id) as Enemy | undefined;
  }

  /** Host: a player joined mid-run — send the phase and every living enemy. */
  private welcome(peer: number): void {
    const s = this.session();
    if (!s || s.role !== "host") return;
    const rpc = this.game.net!.rpc;
    const run = RunDirector.of(this.game);
    rpc.call("phase", [PHASES.indexOf(run.phase), run.wave], { to: peer });
    for (const n of this.game.group("enemy")) {
      const e = n as Enemy;
      if (e.alive)
        rpc.call("spawn", [e.id, e.kind, "boss", +e.position.x.toFixed(2), +e.position.z.toFixed(2)], { to: peer });
    }
  }

  private pose(from: number, x: number, y: number, z: number, yaw: number, st: number, hp: number, ch = 0): void {
    const s = this.session();
    if (!s || from === s.me) return;
    let r = this.remotes.get(from);
    const courierId = ROSTER[ch]?.id ?? "juno";
    if (r && r.courierId !== courierId) {
      this.drop(from);
      r = undefined;
    }
    if (!r) {
      const root = this.game.levels.root;
      if (!root) return;
      r = root.addChild(new RemoteHero(from, courierId));
      this.remotes.set(from, r);
    }
    r.push(x, y, z, yaw, HERO_STATES[st] ?? "move", hp);
  }

  private drop(peer: number): void {
    const r = this.remotes.get(peer);
    if (!r) return;
    this.remotes.delete(peer);
    r.queueFree();
  }

  teardownLevel(): void {
    this.remotes.clear();
    this.placedFor = 0;
  }

  update(dt: number): void {
    const s = this.session();
    if (!s || !s.links.size) return;
    this.wire();
    const rpc = this.game.net!.rpc;
    const hero = this.hero();
    const real = dt || 1 / 60;
    if (hero) {
      if (this.placedFor !== s.me) {
        this.placedFor = s.me;
        hero.setPeer(s.me);
        const spawn = this.game.levels.marker(`p${Math.min(4, s.me)}`);
        if (spawn && s.me > 1) hero.teleport(spawn);
      }
      this.poseT += real;
      if (this.poseT >= 1 / POSE_HZ) {
        this.poseT = 0;
        const p = hero.position;
        rpc.call(
          "hp",
          [
            +p.x.toFixed(3),
            +p.y.toFixed(3),
            +p.z.toFixed(3),
            +hero.yaw.toFixed(3),
            HERO_STATES.indexOf(hero.state),
            hero.hp,
            Math.max(
              0,
              ROSTER.findIndex((c) => c.id === hero.courier.id),
            ),
          ],
          { unreliable: true },
        );
      }
    }
    if (s.role === "host") {
      this.snapT += real;
      if (this.snapT >= 1 / SNAP_HZ) {
        this.snapT = 0;
        const flat: number[] = [];
        for (const n of this.game.group("enemy")) {
          const e = n as Enemy;
          if (!e.alive) continue;
          const sn = e.snapshot();
          flat.push(sn.id, sn.x, sn.z, sn.yaw, sn.hp, Math.max(0, STATES.indexOf(sn.state)));
        }
        if (flat.length) rpc.call("snap", flat, { unreliable: true });
      }
    }
    const now = performance.now();
    for (const [peer, r] of this.remotes) if (now - r.lastHeard > SILENT_MS) this.drop(peer);
  }
}

/** Install before any co-op session starts (main.ts). */
export function installCoop(game: Game): void {
  if (!game.getSystem("player_sync")) game.addSystem(new CoopSync(game));
}
