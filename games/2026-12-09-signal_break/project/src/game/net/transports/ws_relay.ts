import type { Channel, Link, LinkPath } from "./link.ts";

/**
 * WS relay link (owner decision: fallback where WebRTC fails): game packets ride the signaling
 * WebSocket and the server forwards them. Frame (protocol.md): [u8 1][u16 LE peer][u8 channel]
 * [payload]; to the server `peer` is the destination, from it the source. Both channels are
 * reliable here (TCP); channel is kept so the API matches WebRTC.
 */

export function encodeRelay(peer: number, channel: Channel, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length);
  out[0] = 1;
  out[1] = peer & 0xff;
  out[2] = (peer >> 8) & 0xff;
  out[3] = channel;
  out.set(payload, 4);
  return out;
}

export function decodeRelay(frame: Uint8Array): { peer: number; channel: Channel; payload: Uint8Array } | null {
  if (frame.length < 4 || frame[0] !== 1) return null;
  return { peer: frame[1] | (frame[2] << 8), channel: (frame[3] & 1) as Channel, payload: frame.subarray(4) };
}

export class WsLink implements Link {
  path: LinkPath | null = "ws";
  connectMs: number | null;
  onMessage: ((channel: Channel, data: Uint8Array) => void) | null = null;
  onOpen: (() => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  private closed = false;

  constructor(
    readonly peer: number,
    private socket: WebSocket,
    startedAt: number,
  ) {
    this.connectMs = Math.round(performance.now() - startedAt);
  }

  get open(): boolean {
    return !this.closed && this.socket.readyState === WebSocket.OPEN;
  }

  /** Called by the session once both ends agreed to relay. */
  activate(): void {
    queueMicrotask(() => this.onOpen?.());
  }

  send(channel: Channel, data: Uint8Array): void {
    if (this.open) this.socket.send(encodeRelay(this.peer, channel, data) as Uint8Array<ArrayBuffer>);
  }

  /** The session routes incoming relay frames from this peer here. */
  receive(channel: Channel, data: Uint8Array): void {
    this.onMessage?.(channel, data);
  }

  close(reason = "closed by us"): void {
    if (this.closed) return;
    this.closed = true;
    this.onClose?.(reason);
  }
}
