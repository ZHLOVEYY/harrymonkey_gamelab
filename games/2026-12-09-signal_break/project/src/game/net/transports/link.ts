/**
 * One connection to one other peer. Two transports implement it: WebRTC DataChannels (direct or
 * through TURN) and the WS relay through the signaling server. Everything above (Session, rpc)
 * only sees Link, so the game code is the same on every path (owner decision: transport swappable).
 */

export type Channel = 0 | 1; // 0 reliable ordered, 1 unreliable unordered (latest-wins state)
export type LinkPath = "direct" | "turn" | "ws";

export interface Link {
  readonly peer: number;
  /** Known once connected. */
  path: LinkPath | null;
  /** ms from start to open. */
  connectMs: number | null;
  readonly open: boolean;
  send(channel: Channel, data: Uint8Array): void;
  onMessage: ((channel: Channel, data: Uint8Array) => void) | null;
  onOpen: (() => void) | null;
  /** Lost after it was open, or never opened (reason). */
  onClose: ((reason: string) => void) | null;
  close(): void;
}
