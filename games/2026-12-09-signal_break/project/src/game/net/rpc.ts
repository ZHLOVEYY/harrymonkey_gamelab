import type { Session } from "./session.ts";
import type { Channel } from "./transports/link.ts";

/**
 * Small RPC layer over the session (Godot @rpc equivalent). Messages are JSON
 * {n: name, a: args, f: original sender, to}. Clients only talk to the host; the host forwards
 * messages meant for everyone or for another client, so the star topology is invisible here.
 *   net.on("hit", (from, id, dmg) => ...)
 *   net.call("hit", [id, 10])                    everyone else, reliable
 *   net.call("pos", [x, z], { to: 1, unreliable: true })
 * `unreliable` = latest-wins state (positions); it may be dropped or reordered on WebRTC.
 */

type Handler = (from: number, ...args: unknown[]) => void;

interface Packet {
  n: string;
  a: unknown[];
  f: number;
  /** 0 = everyone but the sender. */
  to: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

export class Rpc {
  private handlers = new Map<string, Handler>();

  constructor(readonly session: Session) {
    session.onMessage = (from, channel, data) => this.receive(from, channel, data);
  }

  on(name: string, fn: Handler): () => void {
    this.handlers.set(name, fn);
    return () => this.handlers.delete(name);
  }

  has(name: string): boolean {
    return this.handlers.has(name);
  }

  call(name: string, args: unknown[] = [], opts: { to?: number; unreliable?: boolean } = {}): void {
    const s = this.session;
    const to = opts.to ?? 0;
    const channel: Channel = opts.unreliable ? 1 : 0;
    const packet: Packet = { n: name, a: args, f: s.me, to };
    const bytes = enc.encode(JSON.stringify(packet));
    if (s.role === "host") s.send(to, channel, bytes);
    else s.send(1, channel, bytes); // the host delivers or forwards
  }

  private receive(from: number, channel: Channel, data: Uint8Array): void {
    let p: Packet;
    try {
      p = JSON.parse(dec.decode(data)) as Packet;
    } catch {
      return;
    }
    const s = this.session;
    if (s.role === "host") {
      // a client may only speak for itself
      p.f = from;
      if (p.to !== 1) {
        const bytes = enc.encode(JSON.stringify(p));
        for (const peer of s.links.keys())
          if (peer !== from && (p.to === 0 || p.to === peer)) s.send(peer, channel, bytes);
      }
      if (p.to !== 0 && p.to !== 1) return;
    }
    const fn = this.handlers.get(p.n);
    if (fn) fn(p.f, ...p.a);
    else console.warn(`[rpc] no handler for "${p.n}"`);
  }
}
