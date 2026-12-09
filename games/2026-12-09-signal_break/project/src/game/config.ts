// Per-game settings. A copied prototype edits this file first (name, slug, default level).

export const GAME = {
  /** Shown in the tab title and HUD. */
  name: "SIGNAL//BREAK",
  /** Lower-case ASCII id: play counter key, co-op room scope, deploy folder. */
  slug: "signal_break",
  /** Level loaded when the URL has no ?level=. */
  defaultLevel: "static_ward",
  /** Co-op client (src/game/net/) is off unless this is true or the URL has ?net. */
  net: false,
  /**
   * Co-op entry points for players (title CO-OP button, invite links). Owner 2026-12-09: off for
   * the first release ("联机可以先不开，我们后续再说"); the co-op code stays and dev / test builds
   * still reach it with ?coop (title button) or ?net / ?autohost / ?autojoin.
   */
  coop: false,
  /** Play counter (src/game/stats/) posts to the region's service in release builds. */
  stats: true,
  /**
   * Owner decision 2026-12-08: prototypes are played on a computer (keyboard + mouse). A phone
   * or tablet sees a "please open this on a computer" screen with a copy-link button.
   */
  desktopOnly: true,
};

export type Region = "C" | "U" | "L";

/** Region per page domain (owner decision: no IP geolocation). */
export function regionForHost(host: string): Region {
  if (host.endsWith("harrymonkeyexe.cn")) return "C";
  if (host.endsWith("harrymonkeyexe.com")) return "U";
  return "L";
}

/** Signaling base per region. Local dev: a signaling server on localhost. */
export function serviceBase(region: Region): string {
  // ?netbase=<ws url> points a dev / test page at another signaling server; never in release
  const override = __DEBUG__ ? new URLSearchParams(location.search).get("netbase") : null;
  if (override) return override;
  switch (region) {
    case "C":
      return "wss://harrymonkeyexe.cn/net";
    case "U":
      return "wss://harrymonkeyexe.com/net";
    default:
      return `ws://${location.hostname || "127.0.0.1"}:8790/net`; // privacy-scan: allow loopback dev default
  }
}
