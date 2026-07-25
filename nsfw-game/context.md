# Context — The Red Den

> **READ THIS FIRST if you are an AI tool picking up this project.**
> Control files: `context.md` (this file — current state), `history.md`
> (chronological change log with rationale), `tasks.md` (prioritized backlog
> with acceptance criteria). Base-game reference: `reference/a-dark-room-report.md`
> (25-section local copy of the original analysis — mechanics, lore, event text,
> and gap analysis vs this fork).

## Project

`nsfw-game/` is a fork of [A Dark Room](https://github.com/doublespeakgames/adarkroom)
(MPL-2.0), adapted to an NSFW theme under the name **The Red Den**.

## Current Handoff

The authoritative execution checklist is
`.kiro/specs/the-red-den-expansion-roadmap/tasks.md`; this section supersedes
the 2026-07-18 baseline below.

- **Foundation / G0:** complete and `PASS`; the recorded run has 26 checks,
  1,822 assertions passed, 0 failed, and no blockers.
- **District / G1:** complete and `PASS`; the recorded run has 8 checks,
  689 assertions passed, 0 failed, and no blockers.
- **Task 7 — Expedition and World Map:** implementation checklist complete.
- **Task 8 / G2:** complete and `PASS`; the recorded run has 8 checks,
  781 assertions passed, 0 failed, and no blockers. Encounters is authorized
  by the gate but has not been implemented; proceed with roadmap Task 9 only
  when requested.
- **Workspace hygiene validation:** the current inventory has 17 root items,
  4 parent references, and 97 stable scanned files, all present and hash-bound.
  The focused inventory suite passes 15 tests; vendor/hash/license validation
  passes; package validation reports 43 local inputs; active-reference audit
  reports 0 findings.
- `tools/dependency-inventory.json` and `.md` are the regenerated current
  inventory. Historical archive/rollback evidence remains separate in
  `gate-evidence/archive-rollback.json`; its `archiveManifest` snapshot was not
  replaced by the current inventory.

## Historical Baseline (2026-07-18; superseded)

### What works end-to-end
- **Splash screen** with the lamplighter portrait and a four-line poetic intro.
  Tracked via `game.splashSeen` (one-shot).
- **Den** — fully functional local module with independent candles/atmosphere/companion
  loops, 8 craftables (lounger/wardrobe/wine rack/parlour/boutique/boudoir/club/perfume/bribe)
  and 4 upgrades (evening wear / masquerade mask / formal attire / silk robe).
- **Parlour** — second location, unlocked after building the `parlour` building.
  Mirrors the Den's module shape with its own candles/atmosphere/companion state
  under `game.parlour.*`. 5 craftables, 3 upgrades.
- **Notifications** — scrolling left-column log. Hard-cap 30 messages, dedup
  window 3 s, auto-fade after 12 s. Spam-safe.
- **Event engine** — 18 events total (4 Global, 9 Den, 5 Parlour) with
  `isAvailable` gates, `nextScene` probability maps, and per-scene
  `image:` hooks that pipe into `Events.setSceneImage()`.
- **Image rendering** — `#sceneImage` panel right-side, displays a PNG.
  Toggle to ASCII via Canvas (config option `Engine.options.asciiMode`).
- **Save/load** — `localStorage.redDenState` (renamed from `warmRoomState`).
  Export/import via Base64 round-trip.

### Test status
- `node test/run.js` → **291 / 291** ✓
- `py -3.13 test\verify_browser.py` (Playwright + Chromium) → **46 / 46** ✓
- Both commands run directly from this game root.
- 12 screenshots in `test/screenshots/` covering load, candles lit,
  events, splash, and lamplighter narrative.

### Run it
```powershell
.venv\Scripts\python.exe tools\static_server.py
# In a browser: http://127.0.0.1:8080/index.html
```

### Environment specifics (Windows 11 — matters for any AI tool)
- **Python:** use the isolated Python 3.13 environment created by
  `tools\bootstrap_venv.ps1` for dependency-free tooling. Use `py -3.13` for
  the Playwright harness because that interpreter owns the browser package.
- **Port 8080:** if occupied, pass another local port, for example `--port 8081`.
  The automated browser harness chooses an available ephemeral port.
- **Node tests:** run `node test\run.js` from this game root.
- **Save key:** `localStorage.redDenState`. To reset a playthrough:
  `localStorage.removeItem('redDenState'); location.reload()`. Old saves may
  exist under the legacy key `warmRoomState` (pre-rename).
- **Splash gate:** first visit shows a splash overlay (`#splash`, z-index 900)
  that intercepts ALL clicks until dismissed. Any browser automation must
  click `#splashBegin` first (the Playwright suite already does this).

## Architecture Map

```
nsfw-game/
├── index.html               ← splash + #sceneImage + #sceneImageToggle
├── css/
│   ├── main.css             ← core layout, notifications, scene image, splash
│   ├── den.css              ← den-specific overrides
│   └── parlour.css          ← warmer palette overrides
├── script/
│   ├── Button.js            ← verbatim from ADR (Button.cooldown etc.)
│   ├── header.js            ← verbatim from ADR (Header.addLocation)
│   ├── engine.js            ← core orchestrator, save/load, asciiMode toggle
│   ├── state_manager.js     ← $SM: get/set/add/addM/setM/addPerk/hasPerk
│   ├── notifications.js     ← scrolling log + dedup + hard-cap
│   ├── events.js            ← scene/event engine + Events.setSceneImage
│   ├── den.js               ← starting location, candles/atmos/companion
│   ├── parlour.js           ← second location, same module shape
│   └── events/
│       ├── global.js        ← 4 global events
│       ├── den.js           ← 9 den-specific events
│       └── parlour.js       ← 5 parlour-specific events
├── img/
│   ├── woman_1_the_lamplighter.png
│   ├── woman_2_the_silversmith.png
│   ├── woman_3_the_apothecary.png
│   ├── woman_4_the_widow.png
│   ├── woman_5_the_patron.png
│   ├── woman_6_the_stranger.png
│   └── woman_7_the_hostess.png
└── test/
    ├── run.js               ← node vm-sandbox assertions
    ├── browser-smoke.js     ← paste-into-console smoke
    ├── verify_browser.py    ← Playwright E2E
    └── screenshots/         ← generated
```

## Known Issues / Quirks

- **First paint shows nothing inside `#sceneImage`** until an event fires.
  Container is `display:none` until `Events.setSceneImage()` is called — intentional.
- **Click spam on `light candles`** is silent after first notify (dedup). No
  need to fix.
- **`Engine._debug` mode** compresses timers to ~5 s; toggle via `localStorage`
  by adding `Engine._debug = true; Engine.init({debug:true})` in the console.
- **No service worker** — checked; not registered anywhere. (User reported
  "page opens twice"; root cause was the browser gesture, not the code.)
- **Standalone dependencies** — runtime libraries live in `vendor/`, the
  base-game development report lives in `reference/`, and all active
  consumers use paths beneath this game root. Run the active-reference audit
  after changing runtime, tests, tooling, packaging, or maintained docs.
- **7 images integrated** but only 1 (lamplighter) is on the splash. The other
  6 are wired through events but not yet all used in Parlour scenes — see
  history.md for the exact mapping.

## Design Decisions Locked In

1. **Parlour = Den mirror**, not Outside-style population loop. Two independent
   candle/atmosphere/companion loops was the explicit user choice.
2. **Store keys are shared** (`stores.wine`, `stores.coin`, `stores.charm`,
   `stores.cloth`). No new resources introduced.
3. **Perk system** (`Engine.Perks`) defined but only `silver key` is granted
   in-game (via the Patron's Gift event). Hook is in place for more.
4. **Theme**: somber/poetic first-person, melancholic with black humour.
   Chosen over comedy and over grim.
5. **Image set is final**: 7 portraits, each tied to one in-game character.
   No need to add more unless the user asks.

## What This Document Is Not

- Not a changelog (see history.md).
- Not a TODO list (see tasks.md).
- Not a code reference — read the files directly.
