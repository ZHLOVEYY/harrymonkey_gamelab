# harrymonkey_gamelab

**中文** | [English](README.en.md)

我做的小游戏，整理后开源在这里：每一个都能在浏览器里玩，也能把源码拉下来自己跑。

**AI 执行，我验收。** 这些游戏多数由 AI agent 按我的设计和流程开发（建模、动画、特效、音效都走 AI 工具链），
每一个我都玩过成品、跑过测试才放上来。每个条目写清楚它是怎么做出来的，方便你复用流程。

## 游戏

| 日期 | 游戏 | 类型 | 引擎 | 在线玩 |
|---|---|---|---|---|
| 2026-12-09 | [SIGNAL//BREAK](games/2026-12-09-signal_break/) | 风格化动作 · 1–4 人（联机暂未开放） | three.js | [试玩](https://harrymonkeyexe.com/game/signal_break/) |

## 每个条目里有什么

`games/<日期>-<短名>/`：`README.md` / `README.en.md`（是什么、怎么做的、怎么跑、局限）、`media/`（GIF、预告片、截图）、
可运行的 `project/`（源码快照，随游戏更新整体替换）。

## 版权

代码 MIT（[LICENSE](LICENSE)）；角色、美术、音乐、配音见 [ASSETS_LICENSE.md](ASSETS_LICENSE.md)。
第三方字体和库保留各自的许可证，清单和全文在每个游戏的 `project/public/THIRD_PARTY_LICENSES.txt`（随网页版一起发布）。

另一个仓库 [harrymonkey_resource](https://github.com/ZHLOVEYY/harrymonkey_resource) 放的是技术复现和收藏。
