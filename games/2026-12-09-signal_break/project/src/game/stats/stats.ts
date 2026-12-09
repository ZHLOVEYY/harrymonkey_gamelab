import { regionForHost, serviceBase } from "../config.ts";

/**
 * Play counter: one "start" per page load, a "beat" every 30 s while the tab is visible, "end"
 * when the page hides. The service turns them into plays and session length per game
 * (the site's /net/stats endpoint). Internal numbers only; never shown on a page.
 */
export function startStats(game: string): void {
  const region = regionForHost(location.hostname);
  if (region === "L") return; // local dev: nothing to count
  const url = `${serviceBase(region).replace(/^ws/, "http")}/stats`;
  const sid = crypto.randomUUID();
  const send = (ev: "start" | "beat" | "end") => {
    const body = JSON.stringify({ game, sid, ev, region });
    // text/plain keeps sendBeacon a "simple" request (no CORS preflight)
    if (!navigator.sendBeacon?.(url, new Blob([body], { type: "text/plain" }))) {
      fetch(url, { method: "POST", body, keepalive: true }).catch(() => {});
    }
  };
  send("start");
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") send("beat");
  }, 30_000);
  addEventListener("pagehide", () => {
    clearInterval(timer);
    send("end");
  });
}
