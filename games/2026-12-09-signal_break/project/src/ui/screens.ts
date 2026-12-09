import type { Game } from "../game/game.ts";

/**
 * Screen stack for menus over the game (pause, room, settings). While any screen is open the
 * game's input is suspended, so typing a room code does not move the player.
 */
export class Screens {
  private stack: HTMLElement[] = [];
  private readonly layer = document.getElementById("ui")!;

  constructor(private game: Game) {}

  push(el: HTMLElement): HTMLElement {
    el.classList.add("screen");
    this.layer.append(el);
    this.stack.push(el);
    this.game.input.suspended = true;
    if (document.pointerLockElement) document.exitPointerLock();
    return el;
  }

  pop(): void {
    this.stack.pop()?.remove();
    this.game.input.suspended = this.stack.length > 0;
  }

  clear(): void {
    while (this.stack.length) this.pop();
  }

  get open(): boolean {
    return this.stack.length > 0;
  }
}

/** Tiny element helper: h("button", {onclick}, "Play"). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { style?: string; [prop: string]: unknown } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { style, ...rest } = props;
  Object.assign(el, rest);
  if (typeof style === "string") el.style.cssText = style;
  el.append(...children);
  return el;
}
