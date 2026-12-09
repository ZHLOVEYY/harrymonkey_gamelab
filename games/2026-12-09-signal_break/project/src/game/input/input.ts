import defaults from "../../data/input_map.json";
import { load, save } from "../save.ts";

/**
 * Action map input (Godot InputMap equivalent; Kinema's InputManager is hard-coded, so this is
 * our own). Bindings live in src/data/input_map.json; a player's rebinds are saved locally.
 * Query by action name: pressed("jump"), justPressed("jump"), vector(...) for movement.
 * Presses are latched: a key that goes down and up between two frames still counts once.
 */

export type ActionMap = Record<string, string[]>;

const DEADZONE = 0.25;
const SAVE_KEY = "input_map";

export class Input {
  map: ActionMap;
  /** Pointer movement since the last frame (pixels); zero while the pointer is free. */
  mouseDX = 0;
  mouseDY = 0;
  wheel = 0;
  /** Actions a camera controller (or a menu) has taken away from the game. */
  blocked = new Set<string>();
  /** Everything blocked (menus, text fields). */
  suspended = false;

  private down = new Set<string>();
  /** Press edges not yet seen by a physics step (a frame can run zero fixed steps). */
  private edges = new Set<string>();
  private stepped = true;
  private latched = new Set<string>();
  private now = new Map<string, number>();
  private prev = new Map<string, number>();
  private accDX = 0;
  private accDY = 0;
  private accWheel = 0;
  private unsubs: (() => void)[] = [];

  constructor(target: HTMLElement) {
    this.map = { ...defaults.actions, ...(load<ActionMap>(SAVE_KEY) ?? {}) };
    const on = <K extends keyof WindowEventMap>(t: EventTarget, type: K, fn: (e: WindowEventMap[K]) => void) => {
      t.addEventListener(type, fn as EventListener);
      this.unsubs.push(() => t.removeEventListener(type, fn as EventListener));
    };
    on(window, "keydown", (e) => {
      if (isTextField(e.target)) return;
      this.press(e.code);
    });
    on(window, "keyup", (e) => this.down.delete(e.code));
    on(target, "mousedown", (e) => this.press(`mouse:${e.button}`));
    on(window, "mouseup", (e) => this.down.delete(`mouse:${e.button}`));
    on(window, "mousemove", (e) => {
      this.accDX += e.movementX;
      this.accDY += e.movementY;
    });
    on(target, "wheel", (e) => {
      this.accWheel += e.deltaY;
    });
    on(window, "blur", () => this.down.clear());
  }

  private press(code: string): void {
    this.down.add(code);
    this.latched.add(code);
  }

  /** Called once per frame by the loop, before the physics steps. */
  beginFrame(): void {
    [this.prev, this.now] = [this.now, this.prev];
    this.now.clear();
    const pads = navigator.getGamepads?.() ?? [];
    for (const [action, bindings] of Object.entries(this.map)) {
      let v = 0;
      for (const b of bindings) v = Math.max(v, this.read(b, pads));
      if (v > 0) this.now.set(action, v);
    }
    this.latched.clear();
    if (this.stepped) this.edges.clear();
    for (const action of this.now.keys()) if (!this.prev.has(action)) this.edges.add(action);
    this.stepped = false;
    this.mouseDX = this.accDX;
    this.mouseDY = this.accDY;
    this.wheel = this.accWheel;
    this.accDX = this.accDY = this.accWheel = 0;
  }

  private read(binding: string, pads: (Gamepad | null)[]): number {
    if (this.down.has(binding) || this.latched.has(binding)) return 1;
    if (!binding.startsWith("pad:")) return 0;
    let best = 0;
    const axis = /^pad:axis(\d+)([+-])$/.exec(binding);
    for (const pad of pads) {
      if (!pad) continue;
      if (axis) {
        const raw = (pad.axes[Number(axis[1])] ?? 0) * (axis[2] === "+" ? 1 : -1);
        if (raw > DEADZONE) best = Math.max(best, (raw - DEADZONE) / (1 - DEADZONE));
      } else {
        best = Math.max(best, pad.buttons[Number(binding.slice(4))]?.value ?? 0);
      }
    }
    return best;
  }

  /** 0..1 (analog for stick / trigger bindings). */
  strength(action: string): number {
    if (this.suspended || this.blocked.has(action)) return 0;
    return this.now.get(action) ?? 0;
  }

  pressed(action: string): boolean {
    return this.strength(action) > 0;
  }

  /**
   * True from the frame an action went down until a physics step has run (so a tap is never
   * lost on a frame without a fixed step). Every step of that frame sees it.
   */
  justPressed(action: string): boolean {
    if (this.suspended || this.blocked.has(action)) return false;
    return this.edges.has(action);
  }

  /** @internal the loop calls this after each fixed step */
  afterPhysicsStep(): void {
    this.stepped = true;
  }

  justReleased(action: string): boolean {
    return !this.pressed(action) && this.prev.has(action) && !this.blocked.has(action);
  }

  /** -1..1 from two actions. */
  axis(negative: string, positive: string): number {
    return this.strength(positive) - this.strength(negative);
  }

  /** Movement vector (x right, y forward), length <= 1. */
  vector(left: string, right: string, back: string, forward: string): { x: number; y: number } {
    const x = this.axis(left, right);
    const y = this.axis(back, forward);
    const len = Math.hypot(x, y);
    return len > 1 ? { x: x / len, y: y / len } : { x, y };
  }

  /** Replace an action's bindings and remember them on this device. */
  rebind(action: string, bindings: string[]): void {
    this.map[action] = bindings;
    const changed: ActionMap = {};
    for (const [a, b] of Object.entries(this.map)) {
      if (JSON.stringify(b) !== JSON.stringify((defaults.actions as ActionMap)[a])) changed[a] = b;
    }
    save(SAVE_KEY, changed);
  }

  resetBindings(): void {
    this.map = { ...defaults.actions };
    save(SAVE_KEY, null);
  }

  /** Simulate an action (held until released). */
  setVirtual(action: string, on: boolean): void {
    const code = `virtual:${action}`;
    if (!this.map[action]?.includes(code)) this.map[action] = [...(this.map[action] ?? []), code];
    if (on) this.press(code);
    else this.down.delete(code);
  }

  dispose(): void {
    for (const u of this.unsubs) u();
  }
}

function isTextField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
}
