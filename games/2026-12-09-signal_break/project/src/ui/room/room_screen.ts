import type { Game } from "../../game/game.ts";
import { createNet } from "../../game/net/net.ts";
import { formatCode, inviteLink } from "../../game/net/room_code.ts";
import { h, Screens } from "../screens.ts";
import { peerColor } from "../theme/peer_colors.ts";

/**
 * Co-op menu and room screen (HTML). Single player / Host / Join by code; the room shows the
 * code with a Copy button, the players and how each is connected (direct, TURN relay, server
 * relay), and Start for the host; a client drops into the game once connected. In game a
 * corner HUD keeps the room code and every link's path / round trip. ?autohost / ?autojoin=CODE skip the menu (tests, agents).
 * A game hooks its own start with game.events "net:status" or by replacing onStart.
 */

// ?autohost / ?autojoin act once per page load, not again when the menu reopens after a room ends
let autoUsed = false;

const PATH_LABEL: Record<string, string> = { direct: "direct", turn: "via TURN relay", ws: "via server relay" };

export function openCoopMenu(game: Game, onStart: () => void = () => {}): void {
  const screens = new Screens(game);
  // a new session per attempt; the last one (ended or not) stays in game.net for the probe
  let s = game.net?.session ?? createNet(game).session;
  const status = h("div", { className: "hint" });
  const error = h("div", { className: "error" });
  const code = h("input", {
    placeholder: "Room code",
    maxLength: 7,
    autocomplete: "off",
    style: "text-transform:uppercase",
  });

  const showRoom = () => {
    screens.clear();
    const codeLine = h("h2", {}, formatCode(s.code));
    const copy = h("button", {}, "Copy code");
    copy.onclick = () => void navigator.clipboard?.writeText(s.code).then(() => (copy.textContent = "Copied"));
    // invite link: opens the game, joins this room (the code's region picks the server)
    const invite = h("button", {}, "Copy invite link");
    invite.onclick = () =>
      void navigator.clipboard?.writeText(inviteLink(s.code)).then(() => (invite.textContent = "Link copied"));
    const players = h("div", {});
    // host: Start any time (others can still join); client: drops into the game once linked
    const start = h("button", { hidden: s.role !== "host" }, "Start");
    let inGame = false;
    const enterGame = () => {
      if (inGame) return;
      inGame = true;
      screens.clear();
      hud.hidden = false;
      onStart();
    };
    start.onclick = enterGame;
    const leave = h("button", {}, "Leave");
    leave.onclick = () => s.leave();
    // styled in src/ui/theme/theme.css (#net-hud)
    const hud = h("div", { id: "net-hud", hidden: true });
    document.getElementById("ui")!.append(hud);
    const describe = () => {
      const info = s.info();
      const lines = [`You: player ${info.me}${info.role === "host" ? " (host)" : ""}`];
      // which player each line is about (colour chip); 0 = a status line
      const peers = [info.me];
      for (const p of info.peers) {
        peers.push(p.peer);
        const how = p.open ? (PATH_LABEL[p.path ?? ""] ?? "connecting") : "connecting…";
        lines.push(`player ${p.peer}: ${how}${p.rttMs !== null ? ` · ${p.rttMs} ms` : ""}`);
      }
      if (!info.peers.length) lines.push(info.role === "host" ? "Waiting for players…" : "Connecting to the host…");
      return { info, lines, peers };
    };
    // markup only: a colour chip per player (theme/peer_colors.ts), the line text unchanged
    const row = (l: string, peer: number | undefined, cls = "") =>
      h(
        "div",
        { className: `${cls} player-row`.trim() },
        ...(peer ? [h("span", { className: "peer-chip", style: `background:${peerColor(peer)}` }, `P${peer}`)] : []),
        l,
      );
    const refresh = () => {
      const { info, lines, peers } = describe();
      players.replaceChildren(...lines.map((l, i) => row(l, peers[i], i ? "hint" : "")));
      hud.replaceChildren(h("div", {}, `Room ${formatCode(s.code)}`), ...lines.map((l, i) => row(l, peers[i])));
      if (info.role === "client" && info.peers.some((p) => p.open)) enterGame();
    };
    const timer = setInterval(refresh, 500);
    screens.push(
      h(
        "div",
        {},
        h(
          "div",
          { className: "panel", id: "room" },
          h("div", { className: "hint" }, "Room code"),
          codeLine,
          copy,
          invite,
          players,
          start,
          leave,
        ),
      ),
    );
    // after push: a WS-relay join is already linked here, and entering the game must close
    // the room screen, not run before it opens
    refresh();
    s.onEnded = (reason) => {
      game.events.emit("net:ended", { reason });
      clearInterval(timer);
      hud.remove();
      screens.clear();
      openCoopMenu(game, onStart);
      const e = document.querySelector("#coop .error");
      if (e) e.textContent = reason;
    };
  };

  const run = async (fn: () => Promise<unknown>) => {
    error.textContent = "";
    status.textContent = "Connecting…";
    if (s.status !== "idle") s = createNet(game).session;
    try {
      await fn();
      showRoom();
    } catch (err) {
      status.textContent = "";
      error.textContent = err instanceof Error ? err.message : String(err);
    }
  };

  const host = h("button", {}, "Host a room");
  host.onclick = () => void run(() => s.host());
  const join = h("button", {}, "Join");
  join.onclick = () => void run(() => s.join(code.value));
  code.onkeydown = (e) => {
    if ((e as KeyboardEvent).key === "Enter") join.click();
  };
  const solo = h("button", {}, "Single player");
  solo.onclick = () => {
    s.leave("single player");
    screens.clear();
    onStart();
  };
  screens.push(
    h(
      "div",
      {},
      h(
        "div",
        { className: "panel", id: "coop" },
        h("h2", {}, "Co-op"),
        host,
        h("div", { style: "display:flex;gap:8px" }, code, join),
        solo,
        status,
        error,
      ),
    ),
  );

  if (autoUsed) return;
  autoUsed = true;
  if (game.flags.autohost) host.click();
  else if (typeof game.flags.autojoin === "string") {
    code.value = game.flags.autojoin;
    join.click();
  }
}
