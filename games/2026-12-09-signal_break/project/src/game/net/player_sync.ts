import * as THREE from "three";
import { RemotePlayer } from "../../characters/remote_player/remote_player.ts";
import type { Game, GameSystem } from "../game.ts";

/**
 * Minimal co-op sync (template demo): every player sends its own capsule's position and facing
 * 20 times a second on the unreliable channel ("my body, I decide" — no waiting for the host);
 * everyone draws the others as RemotePlayer capsules. The host forwards between clients (Rpc).
 * A player silent for 3 s, or reported gone, is removed. A real game replaces the payload with
 * its own state and adds host-decided events (pickups, damage) as reliable RPCs.
 */

const SEND_HZ = 20;
const SILENT_MS = 3000;

interface LocalPlayer {
  object: THREE.Object3D;
  setPeer?(peer: number): void;
  teleport?(p: THREE.Vector3): void;
  facing?(): number;
}

export class PlayerSync implements GameSystem {
  readonly id = "player_sync";
  readonly remotes = new Map<number, RemotePlayer>();
  private sinceSend = 0;
  private placedFor = 0;

  constructor(private game: Game) {
    game.events.on("net:peer_left", ({ peer }) => this.drop(peer));
    game.events.on("net:ended", () => {
      for (const peer of [...this.remotes.keys()]) this.drop(peer);
      this.placedFor = 0;
      this.local()?.setPeer?.(1);
    });
    game.probes.set("remotes", () => [...this.remotes.values()].map((r) => ({ peer: r.peer, position: r.shown })));
  }

  private local(): LocalPlayer | undefined {
    return this.game.first("player") as unknown as LocalPlayer | undefined;
  }

  teardownLevel(): void {
    // the level's nodes (remote capsules included) were freed with it
    this.remotes.clear();
    this.placedFor = 0;
  }

  update(dt: number): void {
    const net = this.game.net;
    const s = net?.session;
    if (!net || !s || s.role === "none" || !s.links.size) return;
    const me = this.local();
    if (!me) return;

    if (!net.rpc.has("pos"))
      net.rpc.on("pos", (from, x, y, z, yaw) =>
        this.receive(from, x as number, y as number, z as number, yaw as number),
      );

    // first link of this session: colour and spread the players so capsules do not overlap
    if (this.placedFor !== s.me) {
      this.placedFor = s.me;
      me.setPeer?.(s.me);
      const spawn = this.game.levels.marker("default");
      if (spawn && s.me > 1) me.teleport?.(spawn.clone().add(new THREE.Vector3((s.me - 1) * 1.5, 1, 0)));
    }

    this.sinceSend += dt || 1 / 60;
    if (this.sinceSend >= 1 / SEND_HZ) {
      this.sinceSend = 0;
      const p = me.object.position;
      net.rpc.call("pos", [round(p.x), round(p.y), round(p.z), round(me.facing?.() ?? 0)], { unreliable: true });
    }

    const now = performance.now();
    for (const [peer, r] of this.remotes) if (now - r.lastHeard > SILENT_MS) this.drop(peer);
  }

  private receive(from: number, x: number, y: number, z: number, yaw: number): void {
    const s = this.game.net?.session;
    if (!s || from === s.me) return;
    let r = this.remotes.get(from);
    if (!r) {
      const root = this.game.levels.root;
      if (!root) return;
      r = root.addChild(new RemotePlayer(from));
      this.remotes.set(from, r);
    }
    r.push(x, y, z, yaw);
  }

  private drop(peer: number): void {
    const r = this.remotes.get(peer);
    if (!r) return;
    this.remotes.delete(peer);
    r.queueFree();
  }
}

const round = (v: number) => Math.round(v * 1000) / 1000;
