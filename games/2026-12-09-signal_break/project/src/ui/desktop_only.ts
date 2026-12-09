import { h } from "./screens.ts";

/**
 * Phones and tablets (touch only, no mouse) get a full-screen note instead of the game: the
 * prototypes need keyboard + mouse (owner decision 2026-12-08, GAME.desktopOnly). The link
 * can be copied to send to oneself. Returns true when the note was shown.
 */
export function blockTouchOnly(): boolean {
  const touchOnly = matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
  if (!touchOnly) return false;
  const zh = navigator.language.toLowerCase().startsWith("zh");
  const text = zh
    ? {
        title: "请在电脑上打开",
        body: "这个游戏需要键盘和鼠标。复制链接，发到电脑上玩吧。",
        copy: "复制链接",
        done: "已复制",
      }
    : {
        title: "Please open this on a computer",
        body: "This game needs a keyboard and mouse. Copy the link and open it on your computer.",
        copy: "Copy link",
        done: "Copied",
      };
  const copy = h("button", {}, text.copy);
  copy.onclick = () => void navigator.clipboard?.writeText(location.href).then(() => (copy.textContent = text.done));
  document.getElementById("loading")?.remove();
  document
    .getElementById("ui")!
    .append(
      h(
        "div",
        { className: "screen", id: "desktop-only" },
        h("div", { className: "panel" }, h("h2", {}, text.title), h("div", {}, text.body), copy),
      ),
    );
  return true;
}
