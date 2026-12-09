# SIGNAL//BREAK

**中文** | [English](README.en.md)

![demo](media/demo.gif)

一款浏览器里就能玩的风格化动作游戏（three.js）。2089 年的新厄瑞波斯，每晚三点一个叫
**Dead Channel** 的盗播电视台会把一个街区变成「静电」，人们被定住，静电站起来变成电视头的怪物。
你是半音信使 **JUNO**（或 **RIFF**），拿着随节拍震动的刀，冲进雨夜霓虹街口把信号切断。

一局两三分钟：开播 → 三波敌人 → 主播 **THE ANCHORMAN** → 结算成一张「今晚节目单」。

- **在线试玩**：<https://harrymonkeyexe.com/game/signal_break/>（国内 <https://harrymonkeyexe.cn/game/signal_break/>），用电脑打开
- **预告片**：[media/trailer.mp4](media/trailer.mp4)

## 它是怎么做出来的

**一句话需求生成的 demo。** 我给了一段需求就离开了电脑，下面所有东西都是我自己搭的自动开发系统做出来的；大家感兴趣，我就继续打磨。

这一版是一次「我不在场」的自主开发实验：一个主 agent 拆任务、写战斗核心和联机，
同时开 8 个并行分支（角色、场景、特效、UI、音效、第二个角色、场景故事节拍、UI 第二轮），
每个分支自己做完、自测、报告，主 agent 合并、修集成问题。

| 部分 | 工具与做法 |
|---|---|
| 角色 | MiniMax Design 出四视角设定图 → Tripo 多视图建模 + 自动绑骨（Mixamo 骨架规格）+ 文字生成动作 → Blender 脚本收尾 → 卡通着色（三阶色、描边、边缘光） |
| 场景 | 全部程序化：湿地面平面反射、楼群和窗户实例化、霓虹招牌图集、电视测试卡广告屏 shader、GPU 雨 |
| 特效 | MiniMax 生成 12 段黑底特效视频 → 逐帧切成序列帧图集 → 叠粒子和网格层 |
| UI | 自己的「电视测试卡 / 节目单」主题，先在 OpenPencil 做 .fig 元素库，再用 HTML/CSS 实现 |
| 声音 | ElevenLabs：29 个音效、4 首配乐、旁白 DJ VEX + JUNO + 主播（加了坏电视的处理） |
| 战斗 | 四段连击、重击、闪避（敌人出手前一刻闪 = PERFECT，世界 0.25 倍慢放）、技能、大招切入、命中停顿、地面预警 |
| 联机 | 1–4 人（这一版先关着）：敌人和伤害归房主，躲没躲开每个人自己判 |
| 预告片 | AI 自动打一局，虚拟时钟逐帧截图，按事件日志自动剪辑配乐 |

## 自己跑起来

```sh
cd project
npm ci
npm run dev      # 打开终端里给的地址
```

开发用的调试工具、测试和开发文档不在开源版里，这里只有游戏本身的代码和资源。

## 操作

WASD 移动，鼠标转镜头（点画面锁定），左键四段连击，右键重击，Shift / 空格闪避，Q 冲击波，E 大招，Esc 暂停。

## 局限

- 只有一个街区、一种 Boss；联机代码在，但第一版没开放。
- 角色动作是 Tripo 文字生成的动作，不是手 K 的；RIFF 的斧子只用右手拿。
- 只支持电脑（键鼠）。

## 版权

代码 MIT（见仓库根目录 [LICENSE](../../LICENSE)）。角色、美术、音乐和配音见 [ASSETS_LICENSE.md](../../ASSETS_LICENSE.md)。
字体 Anton、Chakra Petch 是 SIL OFL（许可证在 `project/public/assets/ui/fonts/`）。
第三方库的许可证清单在 `project/public/THIRD_PARTY_LICENSES.txt`。
