import { GAME, type Region, regionForHost, serviceBase } from "../config.ts";
import { parseCode } from "./room_code.ts";
import type { Channel, Link } from "./transports/link.ts";
import { RtcLink, type SignalData } from "./transports/webrtc.ts";
import { decodeRelay, WsLink } from "./transports/ws_relay.ts";

/**
 * Co-op session (same design as Last Harness's Session: host / join / leave, transport behind
 * an interface). Host = peer 1; every joiner links to the host only (star), the host forwards.
 * Transport mode (URL ?transport=): auto (WebRTC, WS relay if it does not connect in 8 s),
 * webrtc, turn (WebRTC through TURN only), ws (relay only). Protocol:
 * the signaling server's protocol. Host leaves = room closed for everyone.
 */

export type TransportMode = "auto" | "webrtc" | "turn" | "ws";
export type Role = "none" | "host" | "client";

interface ServerMsg {
  t: string;
  [key: string]: unknown;
}

// session-level packet types (first byte of every link packet)
const DATA = 0;
const PING = 1;
const PONG = 2;

export class Session {
  role: Role = "none";
  code = "";
  me = 0;
  region: Region;
  status = "idle";
  readonly links = new Map<number, Link>();
  /** Why a link left WebRTC, per peer (shown on the room screen, reported to the server). */
  readonly fallbackReason = new Map<number, string>();
  readonly rtt = new Map<number, number>();

  onPeer: ((peer: number, link: Link) => void) | null = null;
  onPeerLeft: ((peer: number) => void) | null = null;
  onMessage: ((from: number, channel: Channel, data: Uint8Array) => void) | null = null;
  onEnded: ((reason: string) => void) | null = null;
  onStatus: ((status: string) => void) | null = null;

  private socket: WebSocket | null = null;
  private ice: RTCIceServer[] = [];
  private pending = new Map<string, (msg: ServerMsg) => void>();
  private pings = new Map<number, number>();
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    readonly mode: TransportMode = "auto",
    /** How long WebRTC may take before auto mode falls back to the relay. */
    readonly rtcTimeoutMs = 8000,
  ) {
    this.region = regionForHost(location.hostname);
  }

  // ---------------------------------------------------------------- public

  async host(maxPlayers = 4): Promise<string> {
    await this.connect(this.region);
    const msg = await this.request({ t: "create", max: maxPlayers }, "created");
    this.role = "host";
    this.code = String(msg.code);
    this.me = 1;
    this.ice = msg.ice as RTCIceServer[];
    this.setStatus(`hosting ${this.code}`);
    this.startPings();
    return this.code;
  }

  async join(rawCode: string): Promise<void> {
    const parsed = parseCode(rawCode);
    if (!parsed) throw new Error("That is not a room code (6 characters, e.g. C7KQ2M).");
    // the code's region picks the server, so a .com page can join a .cn room
    this.region = parsed.region;
    await this.connect(parsed.region);
    const msg = await this.request({ t: "join", code: parsed.code }, "joined");
    this.role = "client";
    this.code = parsed.code;
    this.me = Number(msg.peer);
    this.ice = msg.ice as RTCIceServer[];
    this.setStatus(`joining ${this.code}`);
    this.startPings();
    await this.linkTo(1, true);
  }

  leave(reason = "left"): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.sendServer({ t: "leave" });
    this.end(reason);
  }

  /** Send to one peer; peer 0 = every linked peer. */
  send(peer: number, channel: Channel, data: Uint8Array): void {
    const packet = new Uint8Array(data.length + 1);
    packet[0] = DATA;
    packet.set(data, 1);
    if (peer === 0) for (const l of this.links.values()) l.send(channel, packet);
    else this.links.get(peer)?.send(channel, packet);
  }

  /** Snapshot for the room screen and state readers. */
  info() {
    return {
      role: this.role,
      code: this.code,
      me: this.me,
      region: this.region,
      mode: this.mode,
      status: this.status,
      peers: [...this.links.values()].map((l) => ({
        peer: l.peer,
        open: l.open,
        path: l.path,
        connectMs: l.connectMs,
        rttMs: this.rtt.get(l.peer) ?? null,
        fallback: this.fallbackReason.get(l.peer) ?? null,
      })),
    };
  }

  // ---------------------------------------------------------------- server socket

  private connect(region: Region): Promise<void> {
    const url = `${serviceBase(region)}/ws?v=1&game=${encodeURIComponent(GAME.slug)}`;
    return new Promise((ok, fail) => {
      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      this.socket = ws;
      const timer = setTimeout(() => fail(new Error("The co-op server did not answer.")), 8000);
      ws.onopen = () => {
        clearTimeout(timer);
        ok();
      };
      ws.onerror = () => {
        clearTimeout(timer);
        fail(new Error("Could not reach the co-op server."));
      };
      ws.onclose = () => this.end("connection to the co-op server lost");
      ws.onmessage = (e) => {
        if (typeof e.data === "string") this.onServer(JSON.parse(e.data) as ServerMsg);
        else this.onRelayFrame(new Uint8Array(e.data as ArrayBuffer));
      };
    });
  }

  private sendServer(msg: ServerMsg): void {
    this.socket?.send(JSON.stringify(msg));
  }

  /** Send and wait for the answer `answer` (or an error message). */
  private request(msg: ServerMsg, answer: string): Promise<ServerMsg> {
    return new Promise((ok, fail) => {
      this.pending.set(answer, ok);
      this.pending.set("error", (m) => fail(new Error(errorText(String(m.code), String(m.msg ?? "")))));
      this.sendServer(msg);
    });
  }

  private onServer(msg: ServerMsg): void {
    const waiter = this.pending.get(msg.t);
    if (waiter) {
      this.pending.delete(msg.t);
      this.pending.delete("error");
      waiter(msg);
      return;
    }
    switch (msg.t) {
      case "peer_joined":
        if (this.role === "host") void this.linkTo(Number(msg.peer), false);
        break;
      case "peer_left":
        this.dropPeer(Number(msg.peer));
        break;
      case "signal": {
        const link = this.links.get(Number(msg.from));
        if (link instanceof RtcLink) void link.handleSignal(msg.data as SignalData);
        break;
      }
      case "relay":
        // the other end gave up on WebRTC for our link: switch it to the relay
        if (msg.on) this.useRelay(Number(msg.peer), "other side fell back", false);
        break;
      case "room_closed":
        this.end(msg.reason === "host_left" ? "The host left the game." : `Room closed (${String(msg.reason)}).`);
        break;
      case "error":
        console.warn(`[net] server error ${String(msg.code)}: ${String(msg.msg ?? "")}`);
        break;
      case "pong":
        break;
    }
  }

  private onRelayFrame(frame: Uint8Array): void {
    const f = decodeRelay(frame);
    if (!f) return;
    const link = this.links.get(f.peer);
    if (link instanceof WsLink) link.receive(f.channel, f.payload);
  }

  // ---------------------------------------------------------------- links

  /** `initiator` = the joiner: it makes the offer, decides the fallback and sends the report. */
  private async linkTo(peer: number, initiator: boolean): Promise<void> {
    if (this.mode === "ws") {
      if (initiator) this.useRelay(peer, "relay forced (?transport=ws)", true);
      return;
    }
    const started = performance.now();
    const link = new RtcLink(
      peer,
      this.ice,
      this.mode === "turn",
      (data) => this.sendServer({ t: "signal", to: peer, data }),
      this.rtcTimeoutMs,
    );
    this.attach(link, started, initiator);
    link.onClose = (reason) => {
      if (this.links.get(peer) !== link) return;
      if (!link.connectMs && this.mode === "auto") {
        // never connected: fall back to the relay (the joiner decides, the host follows)
        if (initiator) this.useRelay(peer, reason, true);
        return;
      }
      if (!link.connectMs && initiator) this.report(peer, "failed", null, reason);
      this.dropPeer(peer);
    };
    if (initiator) await link.start();
  }

  private useRelay(peer: number, reason: string, tellOther: boolean): void {
    const old = this.links.get(peer);
    if (old instanceof WsLink) return;
    this.links.delete(peer);
    old?.close();
    this.fallbackReason.set(peer, reason);
    if (tellOther) this.sendServer({ t: "relay", peer, on: true });
    const link = new WsLink(peer, this.socket!, performance.now());
    this.attach(link, performance.now(), this.role === "client");
    link.onClose = () => this.dropPeer(peer);
    link.activate();
  }

  private attach(link: Link, _started: number, reports: boolean): void {
    this.links.set(link.peer, link);
    link.onMessage = (channel, data) => this.onLinkData(link.peer, channel, data);
    link.onOpen = () => {
      this.setStatus(`${this.role === "host" ? "hosting" : "joined"} ${this.code}`);
      if (reports) this.report(link.peer, link.path ?? "direct", link);
      this.onPeer?.(link.peer, link);
    };
  }

  private report(peer: number, path: string, link: Link | null, reason?: string): void {
    const rtc = link instanceof RtcLink ? link : null;
    this.sendServer({
      t: "report",
      peer,
      path,
      ms: link?.connectMs ?? null,
      reason: reason ?? this.fallbackReason.get(peer) ?? undefined,
      local: rtc?.local,
      remote: rtc?.remote,
      proto: rtc?.proto,
    });
  }

  private onLinkData(peer: number, channel: Channel, packet: Uint8Array): void {
    const kind = packet[0];
    if (kind === PING) {
      const pong = packet.slice();
      pong[0] = PONG;
      this.links.get(peer)?.send(0, pong);
    } else if (kind === PONG) {
      const sent = this.pings.get(peer);
      if (sent) this.rtt.set(peer, Math.round(performance.now() - sent));
    } else this.onMessage?.(peer, channel, packet.subarray(1));
  }

  /** Round trip to every peer once a second (shown on the room screen). */
  private startPings(): void {
    this.pingTimer = setInterval(() => {
      for (const l of this.links.values()) {
        if (!l.open) continue;
        this.pings.set(l.peer, performance.now());
        l.send(0, new Uint8Array([PING]));
      }
      if (this.socket?.readyState === WebSocket.OPEN) this.sendServer({ t: "ping" });
    }, 1000);
  }

  private dropPeer(peer: number): void {
    const link = this.links.get(peer);
    if (!link) return;
    this.links.delete(peer);
    link.onClose = null;
    link.close();
    this.rtt.delete(peer);
    this.onPeerLeft?.(peer);
    if (this.role === "client" && peer === 1) this.end("The host left the game.");
  }

  private setStatus(s: string): void {
    this.status = s;
    this.onStatus?.(s);
  }

  private end(reason: string): void {
    if (this.status === "ended") return;
    this.status = "ended";
    if (this.pingTimer) clearInterval(this.pingTimer);
    for (const l of this.links.values()) {
      l.onClose = null;
      l.close();
    }
    this.links.clear();
    const ws = this.socket;
    this.socket = null;
    if (ws) {
      ws.onclose = null;
      ws.close();
    }
    this.role = "none";
    this.onEnded?.(reason);
  }
}

function errorText(code: string, msg: string): string {
  switch (code) {
    case "room_not_found":
      return "No room with that code (or it is for another game).";
    case "room_full":
      return "That room is full.";
    case "wrong_region":
      return "That code belongs to the other server region.";
    case "rate_limited":
      return "Too many tries, wait a moment.";
    default:
      return msg || code;
  }
}
