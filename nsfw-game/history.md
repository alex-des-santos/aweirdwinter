# History — The Red Den

Chronological log of decisions, code changes, and outcomes.
Each entry: `[YYYY-MM-DD] short title`.

---

## [2026-07-17] Reopened — Parlour brought online

**Decision:** Parlour built as a Den mirror (style Den, ~600 lines), not Outside-style.
User explicitly chose the heavier duplication over the lighter population loop.

**Created:**
- `script/parlour.js` — full Den module clone with `game.parlour.*` state,
  5 craftables (round bed, velvet curtain, private booth, stage, backroom) and
  3 upgrades (scent diffuser, polished silver, house champagne).
- `script/events/parlour.js` — 5 events (Stranger's Offer, Curtains Drawn,
  Patron's Gift, Loud Regular, Apothecary Visits).
- `css/parlour.css` — warmer palette overrides for the header tab and build
  buttons.

**Modified:**
- `index.html` — uncommented `parlour.js` and `events/parlour.js` script tags,
  added `parlour.css` link.
- `script/engine.js` — `Parlour.init()` now called in init when
  `features.location.parlour` is true.
- `script/events.js` — `EventPool` now concats `Events.Parlour`.
- `script/den.js` — `unlockParlour()` calls `Parlour.init()` when the
  `parlour` building is constructed.

**Test:** 294 / 294 Node; 43 / 43 Playwright. Green.

---

## [2026-07-17] More events — Den and Global

**Created events** in `script/events/den.js`:
- `A Toast` — companion level 1+, costs 1 wine, rewards 3 charm.
- `The Wardrobe Suggests` — one-shot behind `buildings['wardrobe'] > 0`.
- `An Unexpected Visitor` — companion level 2+, candles ≥3.

**Created events** in `script/events/global.js`:
- `The Rumour Mill` — costs 5 coin, rewards 8 charm.
- `A Wandering Musician` — random 5 %, rewards 2 charm.

**Test:** 294 / 294 Node.

---

## [2026-07-17] Image layer + ASCII toggle

**Created:** `img/` folder.

**Modified:**
- `index.html` — added `<div id="sceneImage">` and `<div id="sceneImageToggle">`
  to the wrapper.
- `css/main.css` — `#sceneImage` fixed right-side 280×380 with `position:fixed`,
  `display:none` until used. `#sceneImageToggle` smaller element below it.
  Added `.ascii` mode styling.
- `script/events.js` — `setSceneImage(url, opts)` extended with `_renderSceneASCII`
  via Canvas (56×36 luminance → 14-char ASCII ramp). `crossOrigin: anonymous` and
  CORS-aware error path.
- `script/engine.js` — `Engine.options.asciiMode` flag, menu button `ascii.`,
  `Engine.toggleAsciiMode()` handler bound to both menu and the toggle div.

**Test:** Manual visual check.

---

## [2026-07-17] Smoke tests wired up

**Verified green:**
- `node test/run.js` — 294 assertions (auto-discovers `Den.Craftables`,
  `Den.TradeGoods`, event scenes, `nextScene` probability keys, and target
  scenes from the standalone game root).
- `py -3.13 test\verify_browser.py` — 43 assertions in 10 sections
  (page load, DOM, button state, menu, notifications, $SM, lightCandles,
  stokeCandles, events, save/export). Headless Chromium.

**Playwright setup:** `pip install playwright` (already present on Python 3.13).
Run command requires `PYTHONIOENCODING=utf-8` prefix because the test prints
unicode box-drawing characters and Python 3.13 stdout defaults to cp1252 on
Windows.

**Screenshots:** `nsfw-game/test/screenshots/01..05_*.png`.

---

## [2026-07-17] Notifications hardening — spam fix

**Bug:** Clicking `light candles` 12+ times with `wine=0` filled the
notifications log with duplicate "not enough wine..." lines.

**Root cause:** `#notifications` `position:absolute; top:0` placed the log
inside the header (which is `z-index:100`), hiding the top entry. And there
was no dedup or DOM cap.

**Fix in `script/notifications.js`:**
- `#notifications` repositioned to `top:30px` (below header), `z-index:50`.
- `printMessage` now dedups by exact text against the most-recent entry
  (re-animates instead of appending).
- `clearHidden` switched from `position()` to `offset()` so it works even
  when the gradient is masked by `overflow:hidden`.
- Hard cap of 30 notifications in the DOM.

**Test:** New Playwright section 11 (20× spam → ≤ 30 elements). Green.

---

## [2026-07-17] Rename A Warm Room → The Red Den

**Modified:**
- `index.html` — `<title>` and head comment.
- `css/main.css` — header comment.
- `script/den.js` — `Header.addLocation('The Red Den', 'den', Den)` and the
  dynamic title pair `'The Red Den'` / `'Lit. Still Lit.'`.
- `script/engine.js` — `localStorage.warmRoomState` → `redDenState` (5
  occurrences: save / load / export / import / clear).
- `test/verify_browser.py` — title and localStorage key asserts.
- `test/browser-smoke.js` — instructions and asserts.

**Migration:** old saves in `localStorage.warmRoomState` are now orphaned.
Migration one-liner for the user:
```js
const old = JSON.parse(localStorage.warmRoomState || 'null');
if (old) { localStorage.redDenState = JSON.stringify(old); location.reload(); }
```

**Test:** 46 / 46 Playwright.

---

## [2026-07-17] Layout fix — notifications under header

**Bug:** Notifications visually behind the `#header` strip (z-index:100 covered
them).

**Fix in `css/main.css`:** `#notifications` `top:0` → `top:30px`; added
`z-index:50`.

**Verified visually** via Playwright screenshot `02_notifications_visible.png`.

---

## [2026-07-17] Splash screen + narrative rewrite

**Decision:** Somber/poetic first-person theme. User chose "keep A Dark Room
mechanics, just change the story."

**Created:**
- Splash overlay (`#splash`) on first visit, dismissed via `enter.` button.
  Triggered by `!$SM.get('game.splashSeen')`. Shows the lamplighter portrait
  to the left, title + four-line poetic intro to the right.
- 7 character-themed image files (renamed from the original timestamped PNGs):
  | File | Character |
  |------|-----------|
  | `woman_1_the_lamplighter.png` | the lamplighter — first arrival |
  | `woman_2_the_silversmith.png` | she stays / patron's gift |
  | `woman_3_the_apothecary.png` | behind the curtain (good), slap |
  | `woman_4_the_widow.png` | behind the curtain (other), curtains drawn |
  | `woman_5_the_patron.png` | the wardrobe suggests, stranger's offer good |
  | `woman_6_the_stranger.png` | the stranger at the door, stranger's offer start |
  | `woman_7_the_hostess.png` | curtains drawn, loud regular |

**Rewritten:**
- `script/events/den.js` — replaced all 5 original events with 7 new ones in
  the new voice: The Lamplighter, The Last Bottle, She Stays, Behind the
  Curtain, A Toast, The Wardrobe Suggests, The Stranger.
- `script/events/parlour.js` — rewrote 4 existing events (Stranger's Offer,
  Curtains Drawn, Patron's Gift, Loud Regular) and added a 5th (The Apothecary
  Visits). All carry `image:` hooks.
- `script/den.js` — added a third boot notification: "you are not sure when
  the door was last warm."
- `index.html` — splash markup + intro HTML comment block with the lore.

**Test:** 291 / 291 Node, 46 / 46 Playwright (after adding splash-dismiss
step at the top of the test).

---

## [2026-07-17] Control files created

**Created:** `context.md`, `history.md`, `tasks.md` in `nsfw-game/` — the
canonical state/changelog/backlog trio for any agent (human or AI) resuming
this project.

---

## [2026-07-18] Base-game deep report (two passes)

**Created originally and now retained locally:** `reference/a-dark-room-report.md` — 25 sections, ~26 KB.

**First pass:** module map, unlock chain (Room → Outside → World → Path →
Ship → Space → Fabricator), core loop, buildings in 4 phases, perks, world-map
geometry, prestige, code statistics (15,934 JS lines).

**Second pass** (4 parallel read agents, full-file verbatim reads of
`setpieces.js`, `executioner.js`, `outside.js`, `room.js`, `encounters.js`,
`global.js`, `world.js`, `space.js`, `ship.js`, `fabricator.js`,
`marketing.js`):
- All 13 setpieces with loot tables, one-shot vs repeatable flags, and state
  mutations.
- The full Executioner arc (6 events, 4 wings, gate chain via `World.state.*`)
  including the core lore reveal: the **immortal wanderer** ("not quite flesh.
  not quite metal either... says it can't die").
- Reconstructed world lore (§23): wanderers as human-machine hybrids, the
  planetary "harvest", the dead homefleet at the Rift.
- Gap analysis (§24): The Red Den covers ~1 of 15 base-game systems.

**Why it matters:** any future port of Outside/World/Ship/Space into The Red
Den should start from this report, not from re-reading the base game.

---

## [2026-07-18] Handoff prep for external AI tools

**Modified:** `context.md` — added a READ-THIS-FIRST header pointing at the
control-file trio + base-game report, and an "Environment specifics" section
(Python 3.13 + PYTHONIOENCODING for Playwright, port 8080 reuse, save key,
splash click-interception gotcha). `tasks.md` — added handoff pointer and
T-013.

---

## Decisions rejected

- **"Outside-style Parlour"** — rejected by user after explanation; user wanted
  full Den duplication.
- **ASCII-only images** — kept PNG as default; ASCII is a toggle, not the
  primary render mode.
- **Auto-generated splash text** — splash is static; no JS text generation.
- **Renaming `stores.*` keys** — kept as ADR-compatible (`wine`/`coin`/
  `charm`/`cloth`). New theme doesn't need new resource names.
