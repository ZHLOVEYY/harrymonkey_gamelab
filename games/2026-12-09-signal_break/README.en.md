# SIGNAL//BREAK

[中文](README.md) | **English**

![demo](media/demo.gif)

A stylized action game that runs in the browser (three.js). New Erebus, 2089: every night at
03:00 a pirate broadcast called **DEAD CHANNEL** floods a district with static, people freeze and
the static stands up as TV-headed husks. You are **JUNO** (or **RIFF**), a Halfnote courier with a
blade that hums on the beat, riding into a rain-soaked neon crossroads to break the signal.

One run is two or three minutes: broadcast boot → three waves → **THE ANCHORMAN** → a result card
styled as tonight's TV guide.

- **Play online**: <https://harrymonkeyexe.com/game/signal_break/> (desktop browser)
- **Trailer**: [media/trailer.mp4](media/trailer.mp4)

## How it was made

**A demo generated from a one-paragraph brief.** I gave the brief and left my desk; everything below was made by the autonomous development system I built. If people like it, I will keep polishing it.

This version was an experiment in autonomous development with me away:
one coordinating agent split the work and wrote the combat core and co-op, while eight parallel
branches (characters, environment, VFX, UI, audio, a second courier, the street's story beats, a
second UI pass) each built, tested and reported on their own; the coordinator merged them and fixed
the integration issues.

| Part | Tools and method |
|---|---|
| Characters | MiniMax Design four-view sheets → Tripo multiview model + auto-rig (Mixamo skeleton spec) + text-to-motion → Blender finishing script → toon shading (3-band ramp, outline, rim) |
| Environment | fully procedural: planar reflections on wet asphalt, instanced buildings and windows, a neon sign atlas, a test-card billboard shader, GPU rain |
| VFX | 12 effect videos generated with MiniMax on black → cut frame by frame into flipbook atlases → layered with particles and meshes |
| UI | its own "broadcast test card / TV guide" theme: a .fig element kit in OpenPencil first, then HTML/CSS |
| Audio | ElevenLabs: 29 sound effects, 4 music tracks, narrator DJ VEX + JUNO + THE ANCHORMAN (broken-CRT processing) |
| Combat | 4-hit combo, heavy, dash (dodge right before a blow lands = PERFECT, world at 0.25×), skill, ultimate with cut-in, hit-stop, ground telegraphs |
| Co-op | 1–4 players (off in this release): the host owns enemies and damage, every player judges their own dodges |
| Trailer | the AI plays a run, a virtual clock captures every frame, an editor cuts it from the event log and scores it |

## Run it

```sh
cd project
npm ci
npm run dev      # open the address it prints
```

Development tools, tests and notes are not part of the open-source copy: this is the game's own code
and assets.

## Controls

WASD move, mouse camera (click to lock), LMB combo, RMB heavy, Shift / Space dash, Q shockwave,
E ultimate, Esc pause.

## Limits

- One district, one boss; the co-op code is there but not open in this release.
- Animations are Tripo text-to-motion, not hand-keyed; RIFF holds his axe in the right hand only.
- Desktop only (keyboard and mouse).

## License

Code: MIT ([LICENSE](../../LICENSE)). Characters, art, music and voices: [ASSETS_LICENSE.md](../../ASSETS_LICENSE.md).
Fonts Anton and Chakra Petch are SIL OFL (licences in `project/public/assets/ui/fonts/`).
Third-party library licences: `project/public/THIRD_PARTY_LICENSES.txt`.
