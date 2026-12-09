import type { Game } from "../game.ts";
import { PlayerSync } from "./player_sync.ts";
import { inviteLink } from "./room_code.ts";
import { Rpc } from "./rpc.ts";
import { Session, type TransportMode } from "./session.ts";

/**
 * Wires a co-op session into the game: game.net = { session, rpc }, a "net" state reader
 * and commands (net_host, net_join, net_say). Games register their
 * own RPCs on net.rpc. Off unless GAME.net or ?net (main.ts).
 */

export interface Net {
  session: Session;
  rpc: Rpc;
  /** Last messages of the built-in "say" RPC (delivery can be checked with it). */
  inbox: { from: number; text: string; t: number }[];
}

declare module "../game.ts" {
  interface Game {
    net?: Net;
  }
}

export function createNet(game: Game): Net {
  if (game.net && game.net.session.status !== "ended") game.net.session.leave("replaced");
  const flag = game.flags.transport;
  const mode = (typeof flag === "string" ? flag : "auto") as TransportMode;
  // ?rtctimeout=<ms>: make WebRTC give up early (tests the relay fallback)
  const session = new Session(mode, (__DEBUG__ && Number(game.flags.rtctimeout)) || 8000);
  const rpc = new Rpc(session);
  const net: Net = { session, rpc, inbox: [] };
  rpc.on("say", (from, text) => {
    net.inbox.push({ from, text: String(text), t: Math.round(performance.now()) });
    if (net.inbox.length > 20) net.inbox.shift();
  });
  session.onStatus = (s) => game.events.emit("net:status", { state: s });
  session.onPeer = (peer) => game.events.emit("net:peer_joined", { peer });
  session.onPeerLeft = (peer) => game.events.emit("net:peer_left", { peer });
  game.net = net;
  if (!game.getSystem("player_sync")) game.addSystem(new PlayerSync(game));
  game.probes.set("net", () => ({
    ...session.info(),
    inbox: net.inbox,
    invite: session.code ? inviteLink(session.code) : null,
  }));
  game.commands.set("net_host", () => net.session.host());
  game.commands.set("net_join", (code) => net.session.join(String(code)));
  game.commands.set("net_say", (text, to) => rpc.call("say", [String(text)], { to: Number(to ?? 0) }));
  game.commands.set("net_leave", () => net.session.leave());
  return net;
}
