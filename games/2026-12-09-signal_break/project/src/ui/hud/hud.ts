import "../theme/theme.css";
import "./hud.css";
import { ROSTER } from "../../characters/roster.ts";
import type { Game } from "../../game/game.ts";
import { isPaused, showPause } from "../menus/pause.ts";
import { showResultScreen } from "../menus/result.ts";
import { showTitleScreen } from "../menus/title.ts";
import { h } from "../screens.ts";
import { peerColor } from "../theme/peer_colors.ts";
import { BOSS_CARD_SECONDS, BossCard, ClearStamp, STAMP_SECONDS } from "./boss_card.ts";
import { wornCourier } from "./courier_probe.ts";
import { CutIn } from "./cutin.ts";
import { DamageNumbers } from "./damage_numbers.ts";
import { WorldMarkers } from "./world_markers.ts";

// UI API. The HUD listens to combat events
// (src/game/combat/combat_events.ts); only the world markers (world_markers.ts) read enemy
// positions / hp and the soft-lock target, read-only. Look: the broadcast test-card element kit
// (source/ui/kit/kit.html → src/ui/theme/).

export interface RunResult {
  result: "clear" | "fail";
  time: number;
  score: number;
  rank: string;
  maxCombo: number;
}

/** Combo grade by hit count (shown beside HITS; flashes when it goes up). */
const GRADES: [number, string][] = [
  [50, "S"],
  [25, "A"],
  [10, "B"],
  [1, "C"],
];
/** Energy per SIGNAL segment, and what Q (Feedback) costs (game_design.md). */
const SIGNAL_SEGMENTS = 10;
const FEEDBACK_COST = 50;
/** Seconds the dash chip shows its cooldown sweep after a dash (visual only). */
const DASH_COOLDOWN = 0.6;
const BOSS_PHASES = 2;
/** The boss title card's lines (game_design.md). */
const BOSS_TITLE: Record<string, string> = { "THE ANCHORMAN": "HOST OF DEAD CHANNEL" };

let hud: Hud | null = null;

/** Mount the HUD (hidden until the run starts) and subscribe to events. Called once at boot. */
export function installUi(game: Game): void {
  hud ??= new Hud(game);
}

/**
 * Title screen. Resolves when the player picks a mode. "coop" means: open the co-op room menu
 * (src/ui/room/room_screen.ts openCoopMenu) — main does that, then starts the run.
 */
export function showTitle(game: Game): Promise<{ mode: "solo" | "coop" }> {
  installUi(game);
  hud?.setVisible(false);
  return showTitleScreen(game);
}

/** Result screen after a run. Resolves with the player's choice. */
export function showResult(game: Game, result: RunResult): Promise<"retry" | "title"> {
  installUi(game);
  hud?.setVisible(false);
  return showResultScreen(game, result);
}

/** The local player's co-op id (1 = host / solo), as the events' `peer` field names it. */
function localPeer(game: Game): number {
  try {
    return game.net?.session?.info().me ?? 1;
  } catch {
    return 1;
  }
}

function gradeOf(count: number): string {
  return GRADES.find(([n]) => count >= n)?.[1] ?? "";
}

/** A slanted meter: `fill` follows at once, `lag` (the white chunk of the kit's HP bar) trails. */
function meter(cls: string): { el: HTMLElement; set(frac: number): void } {
  const fill = h("b", { className: "fill" });
  const lag = h("b", { className: "lag" });
  const el = h("div", { className: `sb-meter ${cls}` }, lag, fill);
  let last = 1;
  return {
    el,
    set(frac: number) {
      const f = Math.max(0, Math.min(1, frac));
      fill.style.width = `${f * 100}%`;
      // only losses trail; gains move the lag along at once
      lag.style.transition = f >= last ? "none" : "";
      lag.style.width = `${f * 100}%`;
      last = f;
    },
  };
}

function restart(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth; // reflow so the animation plays again
  el.classList.add(cls);
}

class Hud {
  readonly root: HTMLElement;
  private readonly cutin: CutIn;
  private readonly bossCard = new BossCard();
  private readonly stamp = new ClearStamp();
  private readonly markers: WorldMarkers;
  private bossCardShown = false;
  private freecam = false;
  private readonly damage: DamageNumbers;
  private readonly mates = new Map<number, { el: HTMLElement; hp: ReturnType<typeof meter> }>();
  private readonly peerTag = h("span", { className: "sb-tag peer" }, "P1");
  private readonly plName = h("span", { className: "pl-name" }, "JUNO");
  private combo = 0;
  private grade = "";
  private comboTimer = 0;
  private bannerTimer = 0;
  private phaseTimer = 0;
  private boss = { hp: 0, max: 1, phase: 1, name: "" };

  // nodes the events update
  private readonly hpMeter = meter("hp");
  private readonly hpText = h("span", { className: "hp-text" }, "100 / 100");
  private readonly signal = h("div", { className: "sb-signal" });
  private readonly ultMeter = meter("ult");
  private readonly ultLabel = h("span", { className: "sb-label ult-label" }, "PRIME TIME");
  private readonly player = h("div", { className: "hud-player" });
  private readonly matesBox = h("div", { className: "hud-mates" });
  private readonly comboBox = h("div", { className: "hud-combo" });
  private readonly comboCount = h("span", { className: "combo-count" }, "0");
  private readonly comboGrade = h("span", { className: "combo-grade" });
  private readonly banner = h("div", { className: "hud-banner" });
  private readonly bossBox = h("div", { className: "hud-boss", hidden: true });
  private readonly bossMeter = meter("boss");
  private readonly bossName = h("span", { className: "boss-name" });
  private readonly bossPips = h("span", { className: "boss-pips" });
  private readonly perfect = h("div", { className: "hud-perfect" }, h("span", {}, "PERFECT"));
  private readonly lost = h("div", { className: "hud-lost" }, h("span", { className: "sb-tag lost" }, "SIGNAL LOST"));
  private readonly keys: Record<string, HTMLElement> = {};

  constructor(private game: Game) {
    for (let i = 0; i < SIGNAL_SEGMENTS; i++) this.signal.append(h("i"));
    for (let i = 0; i < BOSS_PHASES; i++) this.bossPips.append(h("i"));

    this.player.append(
      this.matesBox,
      h("div", { className: "pl-head" }, this.plName, this.peerTag, this.hpText),
      this.hpMeter.el,
      h("div", { className: "pl-row" }, h("span", { className: "sb-label" }, "SIGNAL"), this.signal),
      h("div", { className: "pl-row" }, this.ultLabel, this.ultMeter.el),
    );
    this.comboBox.append(
      this.comboCount,
      h("span", { className: "combo-hits" }, h("span", {}, "HITS"), this.comboGrade),
    );
    this.bossBox.append(
      h(
        "div",
        { className: "boss-plate" },
        h("span", { className: "sb-tag on-air" }, "ON AIR"),
        this.bossName,
        this.bossPips,
      ),
      this.bossMeter.el,
    );
    const keyRow = h("div", { className: "hud-keys" });
    for (const [id, key, label] of [
      ["light", "LMB", "COMBO"],
      ["heavy", "RMB", "HEAVY"],
      ["dash", "SHIFT", "DASH"],
      ["skill", "Q", "FEEDBACK"],
      ["ult", "E", "DROP THE BEAT"],
    ] as const) {
      const chip = h("div", { className: "key-chip" }, h("b", { className: "cd" }), h("span", {}, key));
      const el = h("div", { className: `key key-${id} ready` }, chip, h("span", { className: "sb-label" }, label));
      this.keys[id] = el;
      keyRow.append(el);
    }
    const channel = h(
      "div",
      { className: "hud-channel" },
      h("span", { className: "sb-tag on-air" }, "LIVE"),
      h("span", { className: "sb-label" }, "CH 03 · DEAD CHANNEL"),
    );
    this.cutin = new CutIn();
    this.damage = new DamageNumbers(game);
    this.markers = new WorldMarkers(game);
    this.root = h(
      "div",
      { id: "hud", className: "hud", hidden: true },
      h("div", { className: "hud-vignette" }),
      this.bossBox,
      channel,
      this.banner,
      this.player,
      this.comboBox,
      keyRow,
      this.perfect,
      this.lost,
      this.markers.el,
      this.damage.el,
      this.stamp.el,
      this.cutin.el,
      this.bossCard.el,
    );
    // first child of #ui: menus pushed later stack above it
    document.getElementById("ui")!.prepend(this.root);
    this.subscribe();
    this.setEnergy({ energy: 0, max: 100, ult: 0, ultMax: 100 });
    game.probes.set("ui", () => ({
      hud: !this.root.hidden,
      combo: this.combo,
      grade: this.grade,
      banner: this.banner.classList.contains("show") ? this.banner.querySelector(".title")?.textContent : null,
      boss: this.bossBox.hidden ? null : { ...this.boss },
      mates: [...this.mates.keys()],
      cutin: this.cutin.active,
      bossCard: this.bossCard.active,
      stamp: this.stamp.active,
      enemyBars: this.markers.barCount,
      lock: this.markers.lockedId,
      paused: isPaused(),
      downMates: [...this.mates].filter(([, m]) => m.el.classList.contains("down")).map(([p]) => p),
      damageNumbers: this.damage.count,
      screen: document.querySelector("#title-screen")
        ? "title"
        : document.querySelector("#result-screen")
          ? "result"
          : document.querySelector("#pause-screen")
            ? "pause"
            : null,
    }));
    this.wirePause();
  }

  setVisible(on: boolean): void {
    if (on) {
      const id = wornCourier(this.game);
      this.plName.textContent = ROSTER.find((c) => c.id === id)?.name ?? "JUNO";
      const me = localPeer(this.game);
      this.peerTag.textContent = `P${me}`;
      this.peerTag.style.background = peerColor(me);
    }
    if (on === !this.root.hidden) return;
    this.root.hidden = !on;
    this.markers.setRunning(on);
  }

  /**
   * Esc (action `pause`) during a run opens the pause menu. With the pointer locked the browser
   * eats that Esc to release the lock, so losing the lock mid-run opens it too.
   */
  private wirePause(): void {
    const canPause = () =>
      !this.root.hidden && !this.freecam && !isPaused() && !document.querySelector("#ui > .screen");
    const pause = () => {
      if (!canPause()) return;
      void showPause(this.game).then((how) => {
        if (how === "quit") this.setVisible(false);
      });
    };
    addEventListener("keydown", (e) => {
      if (e.code === "Escape" && !e.repeat) pause();
    });
    document.addEventListener("pointerlockchange", () => {
      if (!document.pointerLockElement) pause();
    });
    this.game.events.on("debug:freecam", ({ on }) => {
      this.freecam = on;
    });
  }

  private subscribe(): void {
    const ev = this.game.events;
    ev.on("run:phase", ({ phase, wave, waves }) => {
      this.setVisible(phase === "intro" || phase === "wave" || phase === "boss");
      if (phase === "intro" || phase === "title") this.resetRun();
      // a wave just ended: stamp first, the next banner / boss card once it lands
      const cleared = (phase === "wave" && (wave ?? 0) > 1) || phase === "boss";
      if (cleared)
        this.stamp.play("WAVE CLEAR", phase === "boss" ? "ALL WAVES · STAND BY" : `WAVE ${(wave ?? 2) - 1} OFF AIR`);
      const after = cleared ? STAMP_SECONDS * 800 : 0;
      clearTimeout(this.phaseTimer);
      this.phaseTimer = window.setTimeout(() => {
        if (phase === "intro") this.showBanner("DEAD CHANNEL", "NOW SHOWING · 03:00", "on-air");
        else if (phase === "wave" && wave) this.showBanner(`WAVE ${wave}/${waves ?? 3}`, `03:0${wave} · CH 03`, "");
        else if (phase === "boss") this.playBossCard("THE ANCHORMAN");
      }, after);
      if (phase !== "boss") this.bossBox.hidden = true;
    });
    ev.on("run:end", () => this.setVisible(false));
    ev.on("player:hp", ({ peer, hp, max }) => {
      if (peer === localPeer(this.game)) {
        this.hpMeter.set(hp / max);
        this.hpText.textContent = `${Math.max(0, Math.ceil(hp))} / ${max}`;
        this.player.classList.toggle("low", hp / max <= 0.3);
        if (hp > 0) this.lost.classList.remove("show");
      } else {
        const m = this.mate(peer);
        m.hp.set(hp / max);
        m.el.classList.toggle("down", hp <= 0);
      }
    });
    ev.on("player:energy", (e) => {
      if (e.peer === localPeer(this.game)) this.setEnergy(e);
    });
    ev.on("player:hurt", ({ peer }) => {
      if (peer === localPeer(this.game)) restart(this.player, "hurt");
    });
    ev.on("player:down", ({ peer }) => {
      if (peer === localPeer(this.game)) this.lost.classList.add("show");
      else this.mate(peer).el.classList.add("down");
    });
    ev.on("player:move", ({ peer, move }) => {
      if (peer !== localPeer(this.game)) return;
      const key = this.keys[move.startsWith("light") ? "light" : move];
      if (key) restart(key, "pulse");
      if (move === "dash") this.cooldown("dash", DASH_COOLDOWN);
    });
    ev.on("player:dodge", ({ peer, perfect }) => {
      if (peer === localPeer(this.game) && perfect) restart(this.perfect, "show");
    });
    ev.on("combo", ({ count }) => this.setCombo(count));
    ev.on("boss:hp", ({ hp, max, name, phase }) => {
      this.boss = { hp, max, name, phase };
      if (!this.bossCardShown && hp > 0) this.playBossCard(name);
      this.bossBox.hidden = hp <= 0;
      this.bossName.textContent = name;
      this.bossMeter.set(hp / max);
      for (const [i, pip] of [...this.bossPips.children].entries()) pip.classList.toggle("on", i < phase);
      this.bossBox.classList.toggle("phase2", phase >= 2);
    });
    ev.on("combat:hit", (hit) => {
      if (hit.target === "enemy" && hit.kind === "anchorman") restart(this.bossBox, "hit");
      this.damage.onHit(hit);
    });
    ev.on("fx:slowmo", ({ on }) => this.root.classList.toggle("slowmo", on));
    ev.on("ult:cutin", ({ character }) => this.cutin.play(character));
    ev.on("net:peer_left", ({ peer }) => {
      this.mates.get(peer)?.el.remove();
      this.mates.delete(peer);
    });
    ev.on("level:unloaded", () => this.damage.clear());
  }

  /** Once per run: the full-screen title card, then the PRIME TIME banner. */
  private playBossCard(name: string): void {
    if (this.bossCardShown) return;
    this.bossCardShown = true;
    this.bossCard.play(name, BOSS_TITLE[name] ?? "LIVE ON CH 03");
    clearTimeout(this.phaseTimer);
    this.phaseTimer = window.setTimeout(
      () => this.showBanner(name, "PRIME TIME · LIVE", "boss"),
      BOSS_CARD_SECONDS * 1000,
    );
  }

  private resetRun(): void {
    this.bossCardShown = false;
    this.setCombo(0);
    this.comboBox.classList.remove("show", "drop");
    this.lost.classList.remove("show");
    this.player.classList.remove("low");
    this.bossBox.hidden = true;
  }

  private mate(peer: number) {
    let m = this.mates.get(peer);
    if (!m) {
      const hp = meter("hp mini");
      const tag = h("span", { className: "sb-tag peer" }, `P${peer}`);
      tag.style.background = peerColor(peer);
      const el = h("div", { className: "mate" }, tag, hp.el, h("span", { className: "sb-tag lost mate-down" }, "DOWN"));
      this.matesBox.append(el);
      m = { el, hp };
      this.mates.set(peer, m);
    }
    return m;
  }

  private setEnergy(e: { energy: number; max: number; ult: number; ultMax: number }): void {
    const lit = Math.floor((e.energy / e.max) * SIGNAL_SEGMENTS + 1e-6);
    for (const [i, seg] of [...this.signal.children].entries()) seg.classList.toggle("on", i < lit);
    const ult = e.ult / e.ultMax;
    this.ultMeter.set(ult);
    const ready = ult >= 1;
    this.player.classList.toggle("ult-ready", ready);
    this.ultLabel.textContent = ready ? "READY · E" : "PRIME TIME";
    this.fill("skill", Math.min(1, e.energy / FEEDBACK_COST));
    this.fill("ult", ult);
  }

  /** Key chip readiness: 1 = ready, below 1 = the height of the cooldown shade still left. */
  private fill(id: string, frac: number): void {
    const key = this.keys[id];
    if (!key) return;
    const cd = key.querySelector<HTMLElement>(".cd")!;
    cd.style.transition = "";
    cd.style.height = `${(1 - Math.max(0, Math.min(1, frac))) * 100}%`;
    key.classList.toggle("ready", frac >= 1);
  }

  private cooldown(id: string, seconds: number): void {
    const key = this.keys[id];
    const cd = key?.querySelector<HTMLElement>(".cd");
    if (!key || !cd) return;
    key.classList.remove("ready");
    cd.style.transition = "none";
    cd.style.height = "100%";
    void cd.offsetWidth;
    cd.style.transition = `height ${seconds}s linear`;
    cd.style.height = "0%";
    window.setTimeout(() => key.classList.add("ready"), seconds * 1000);
  }

  private setCombo(count: number): void {
    const prev = this.combo;
    this.combo = count;
    clearTimeout(this.comboTimer);
    if (count <= 0) {
      if (prev > 0) {
        this.comboBox.classList.add("drop");
        this.comboTimer = window.setTimeout(() => this.comboBox.classList.remove("show", "drop"), 700);
      }
      this.grade = "";
      return;
    }
    this.comboBox.classList.remove("drop");
    this.comboBox.classList.add("show");
    this.comboCount.textContent = String(count);
    restart(this.comboCount, "bump");
    const g = gradeOf(count);
    if (g !== this.grade) {
      this.grade = g;
      this.comboGrade.textContent = g;
      this.comboBox.dataset.grade = g;
      restart(this.comboGrade, "flash");
    }
  }

  private showBanner(title: string, kicker: string, variant: string): void {
    clearTimeout(this.bannerTimer);
    this.banner.className = `hud-banner ${variant}`;
    this.banner.replaceChildren(
      h("span", { className: "kicker" }, kicker),
      h("span", { className: "title" }, title),
      h("div", { className: "sb-testbars" }, ...Array.from({ length: 7 }, () => h("i"))),
    );
    restart(this.banner, "show");
    this.bannerTimer = window.setTimeout(() => this.banner.classList.remove("show"), 2400);
  }
}
