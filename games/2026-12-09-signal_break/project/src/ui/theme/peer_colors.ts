/** Co-op player colours (sRGB), matching the in-world capsules / tints: P1 orange, P2 blue, P3 green, P4 yellow. */
export const PEER_COLORS = ["#e8734a", "#4a90e8", "#5cc46a", "#e8c84a", "#b05ce8", "#4ad0d0", "#e85c9c", "#9a9a9a"];

export function peerColor(peer: number): string {
  return PEER_COLORS[(Math.max(1, peer) - 1) % PEER_COLORS.length];
}
