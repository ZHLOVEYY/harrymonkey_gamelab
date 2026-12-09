import type { Channel, Link, LinkPath } from "./link.ts";

/**
 * WebRTC link: the browser's own RTCPeerConnection with two pre-negotiated DataChannels
 * (id 0 reliable ordered, id 1 unreliable unordered — negotiated, so neither side waits for
 * ondatachannel). Offer / answer / ICE candidates go through the signaling server. `relayOnly`
 * sets iceTransportPolicy "relay" (forced TURN, for tests and networks where direct fails).
 * After connecting it reads the selected candidate pair: relay = "turn", else "direct".
 */

export type SignalData =
  | { kind: "offer" | "answer"; sdp: string }
  | { kind: "candidate"; candidate: RTCIceCandidateInit | null };

export class RtcLink implements Link {
  path: LinkPath | null = null;
  connectMs: number | null = null;
  onMessage: ((channel: Channel, data: Uint8Array) => void) | null = null;
  onOpen: (() => void) | null = null;
  onClose: ((reason: string) => void) | null = null;
  /** Candidate types of the selected pair, for the connection report. */
  local = "";
  remote = "";
  proto = "";

  private pc: RTCPeerConnection;
  private channels: RTCDataChannel[];
  private started = performance.now();
  private pending: RTCIceCandidateInit[] = [];
  private opened = false;
  private closed = false;
  private timer: ReturnType<typeof setTimeout>;

  constructor(
    readonly peer: number,
    ice: RTCIceServer[],
    relayOnly: boolean,
    private sendSignal: (data: SignalData) => void,
    timeoutMs = 8000,
  ) {
    this.pc = new RTCPeerConnection({ iceServers: ice, iceTransportPolicy: relayOnly ? "relay" : "all" });
    this.channels = [
      this.pc.createDataChannel("reliable", { negotiated: true, id: 0, ordered: true }),
      this.pc.createDataChannel("unreliable", { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 }),
    ];
    this.channels.forEach((dc, ch) => {
      dc.binaryType = "arraybuffer";
      dc.onopen = () => this.checkOpen();
      dc.onclose = () => this.fail("channel closed");
      dc.onmessage = (e) => {
        const data =
          typeof e.data === "string" ? new TextEncoder().encode(e.data) : new Uint8Array(e.data as ArrayBuffer);
        this.onMessage?.(ch as Channel, data);
      };
    });
    this.pc.onicecandidate = (e) => this.sendSignal({ kind: "candidate", candidate: e.candidate?.toJSON() ?? null });
    this.pc.onconnectionstatechange = () => {
      const s = this.pc.connectionState;
      if (s === "failed") this.fail("ice failed");
      if (s === "closed") this.fail("closed");
      // "disconnected" can recover by itself; the session's heartbeat decides
    };
    this.timer = setTimeout(() => {
      if (!this.opened) this.fail(`no connection after ${timeoutMs} ms (ice ${this.pc.iceConnectionState})`);
    }, timeoutMs);
  }

  get open(): boolean {
    return this.opened && !this.closed;
  }

  /** The side that starts (the joiner) makes the offer. */
  async start(): Promise<void> {
    try {
      const offer = await this.pc.createOffer();
      // the link may have timed out or closed while the offer was being made
      if (this.closed) return;
      await this.pc.setLocalDescription(offer);
      this.sendSignal({ kind: "offer", sdp: offer.sdp ?? "" });
    } catch (err) {
      this.fail(`offer: ${String(err)}`);
    }
  }

  async handleSignal(data: SignalData): Promise<void> {
    if (this.closed) return;
    try {
      if (data.kind === "offer") {
        await this.pc.setRemoteDescription({ type: "offer", sdp: data.sdp });
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.sendSignal({ kind: "answer", sdp: answer.sdp ?? "" });
        await this.flushCandidates();
      } else if (data.kind === "answer") {
        await this.pc.setRemoteDescription({ type: "answer", sdp: data.sdp });
        await this.flushCandidates();
      } else if (data.kind === "candidate" && data.candidate) {
        // candidates can arrive before the remote description; keep them until it is set
        if (this.pc.remoteDescription) await this.pc.addIceCandidate(data.candidate);
        else this.pending.push(data.candidate);
      }
    } catch (err) {
      this.fail(`signal ${data.kind}: ${String(err)}`);
    }
  }

  private async flushCandidates(): Promise<void> {
    for (const c of this.pending.splice(0)) await this.pc.addIceCandidate(c);
  }

  private checkOpen(): void {
    if (this.opened || this.channels.some((c) => c.readyState !== "open")) return;
    this.opened = true;
    clearTimeout(this.timer);
    this.connectMs = Math.round(performance.now() - this.started);
    void this.readPath().finally(() => this.onOpen?.());
  }

  private async readPath(): Promise<void> {
    try {
      const stats = await this.pc.getStats();
      let pairId = "";
      stats.forEach((s) => {
        if (s.type === "transport" && s.selectedCandidatePairId) pairId = s.selectedCandidatePairId;
      });
      let pair: RTCIceCandidatePairStats | undefined;
      stats.forEach((s) => {
        if (s.type === "candidate-pair" && (s.id === pairId || (!pairId && s.nominated && s.state === "succeeded")))
          pair = s;
      });
      const local =
        pair && (stats.get(pair.localCandidateId) as { candidateType?: string; protocol?: string } | undefined);
      const remote = pair && (stats.get(pair.remoteCandidateId) as { candidateType?: string } | undefined);
      this.local = local?.candidateType ?? "";
      this.remote = remote?.candidateType ?? "";
      this.proto = local?.protocol ?? "";
      this.path = this.local === "relay" || this.remote === "relay" ? "turn" : "direct";
    } catch {
      this.path = "direct";
    }
  }

  send(channel: Channel, data: Uint8Array): void {
    const dc = this.channels[channel];
    if (dc.readyState === "open") dc.send(data as Uint8Array<ArrayBuffer>);
  }

  private fail(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.pc.close();
    this.onClose?.(reason);
  }

  close(): void {
    this.fail("closed by us");
  }
}
