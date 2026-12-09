# harrymonkey_gamelab

[中文](README.md) | **English**

Small games I made, cleaned up and open-sourced: each one plays in the browser, and the source runs
locally.

**AI builds, I review.** Most of these games are developed by AI agents following my design and
workflow (models, animation, VFX and audio all go through AI tools); I play every finished build and
run its tests before it goes here. Each entry says how it was made, so the workflow can be reused.

## Games

| Date | Game | Genre | Engine | Play |
|---|---|---|---|---|
| 2026-12-09 | [SIGNAL//BREAK](games/2026-12-09-signal_break/) | stylized action · 1–4 players (co-op not open yet) | three.js | [play](https://harrymonkeyexe.com/game/signal_break/) |

## What an entry holds

`games/<date>-<slug>/`: `README.md` / `README.en.md` (what it is, how it was made, how to run, limits),
`media/` (GIF, trailer, stills) and a runnable `project/` (a source snapshot, replaced whole on each update).

## License

Code: MIT ([LICENSE](LICENSE)); characters, art, music and voices: [ASSETS_LICENSE.md](ASSETS_LICENSE.md).
Third-party fonts and libraries keep their own licences; each game lists them with full texts in
`project/public/THIRD_PARTY_LICENSES.txt` (shipped with its build).

Technique reproductions and bookmarks live in [harrymonkey_resource](https://github.com/ZHLOVEYY/harrymonkey_resource).
