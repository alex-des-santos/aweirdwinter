# Tasks — The Red Den

Concrete next steps, in priority order. Each task has a one-line summary and
acceptance criteria.

> **Handoff note:** before starting any task, read `context.md` (current
> state + environment specifics) and skim `history.md` (what was already
> decided/rejected — don't relitigate). For any task that ports a base-game
> system (T-001, T-003, T-004, T-013), the authoritative local reference is
> `reference/a-dark-room-report.md`.

---

## Current roadmap handoff

The authoritative execution checklist is
`.kiro/specs/the-red-den-expansion-roadmap/tasks.md`; the legacy backlog below
is retained for traceability and is not the current execution queue.

- Foundation/G0 is complete and `PASS`: 26 checks, 1,822 assertions passed,
  0 failed, no blockers.
- District/G1 is complete and `PASS`: 8 checks, 689 assertions passed,
  0 failed, no blockers. T-001 and T-002 were delivered through that milestone.
- Roadmap Task 7 (expeditions and persistent World Map) is complete. The World
  portion of T-013 is delivered.
- Roadmap Task 8 / G2 is complete and `PASS`: 8 checks, 781 assertions passed,
  0 failed, no blockers. Encounters is authorized but not implemented; Task 9
  remains the next roadmap work and should start only when requested.
- Current hygiene checks: inventory `PASS` (17 root items, 4 parent references,
  97 stable scanned files; 15 focused unit tests), vendor/hash/license `PASS`,
  package `PASS` (43 local inputs), active-reference audit `PASS` (0 findings).
- Current inventory lives in `tools/dependency-inventory.json`; historical
  archive/rollback evidence remains separately preserved in
  `gate-evidence/archive-rollback.json`.

---

## Legacy backlog mapping (superseded by the roadmap spec)

### T-001 — Add District module (3rd location)
Mirror Parlour/Den for a third location: outside the Den, into the streets.
Currently commented in `script/engine.js` line 116 and `index.html` line 36.
**Acceptance:** `script/district.js` + `script/events/district.js` + CSS, plus
a building `gate` in `Den.Craftables` or `Parlour.Craftables` that unlocks it.
Tests still green.

### T-002 — More Den events using remaining portraits
We have 7 portraits but only some events reference them. Candidates:
- A new event using `woman_2_the_silversmith.png` alone (currently co-used).
- A late-game event using `woman_4_the_widow.png` on its own.
**Acceptance:** at least 1 new event in `script/events/den.js` per remaining
portrait, all wired with `image:`.

### T-003 — Combat system (encounters)
**Roadmap assignment:** Encounters milestone, Task 9.1–9.3; accepted by G3.
`script/events/encounters.js` was planned but never built. The Events engine
already has `combat` and `fighter` CSS. Spec: an encounter fires from outside,
the player chooses fight/flight/charm with consequences.
**Acceptance:** at least 1 encounter event with a 2-option start scene
(fight or flee), fight leads to combat via `Events.startCombat`.

### T-004 — Setpiece scenes (landmark beats)
**Roadmap assignment:** Encounters milestone, Task 9.4–9.5; accepted by G3.
`script/events/setpieces.js` was planned. Spec: 1-2 high-stakes setpieces that
fire once at a specific `game.candles.value` or `companion.level`. E.g. "The
Last Autumn" at companion level 4 — a multi-scene narrative arc.
**Acceptance:** 1 setpiece with 3+ scenes, gated by a one-shot flag.

### T-013 — Port a base-game system using the deep report
`reference/a-dark-room-report.md` §15–§24 documents every base-game system with
verbatim text, loot tables, and unlock chains. Highest-value ports for The
Red Den, in order: (1) Outside-equivalent (village/population loop, §18),
(2) World map + encounters (§20, §22), (3) an Executioner-style multi-wing
finale (§16 — the 4-wing gate pattern via one-shot state flags).
**Acceptance:** chosen system implemented following the report's mechanics,
re-themed to The Red Den's voice; both test suites still green.

---

## Polish

### T-005 — Mobile / small-viewport layout
The `#wrapper` is fixed 700 px wide and overflows small viewports (see the
284×107 user screenshot from earlier — only the left edge was visible).
**Acceptance:** at 360×640 viewport, the wrapper either fits or has a
horizontal scroll that reveals all controls (header, light candles, stores,
notifications).

### T-006 — `light candles` button placement
The button sits in the upper-left of the Den panel because of CSS
specificity. Currently feels detached from the rest of the panel.
**Acceptance:** move to a clear position (under header, above notifications)
with consistent spacing.

### T-007 — Parlour empty state
When the Parlour panel first appears, it has only the two candle buttons and
a blank stores area. Could use a poetic one-liner ("the parlour waits for
its first guest.") until `companion.level >= 0`.
**Acceptance:** conditional welcome text appears once.

---

## Maintenance

### T-008 — Consolidate JavaScript lockfiles
The parent workspace still has competing lockfiles from its original server.
The Red Den now uses the local Python static server and has no Node runtime
package dependency; preserve that standalone boundary while selecting one
workspace lockfile in the Foundation cleanup.
**Assignment:** Foundation milestone / G0 quality gate.
**Acceptance:** npm is the sole package manager, `package-lock.json` is the only
JavaScript lock, exact toolchain versions are recorded, and Foundation baseline
evidence retains at least 291 Node and 46 browser assertions. The change record
explains that `yarn.lock` was removed.

### T-009 — Migrate legacy saves
Users who played before the rename have data in `localStorage.warmRoomState`.
Provide a one-click migration option in the menu ("import old save" or
auto-migrate on load if old key exists).
**Acceptance:** loading the game auto-imports `warmRoomState` → `redDenState`
if present, then deletes the old key.

### T-010 — Re-add `nextScene` parser test coverage
Node smoke currently validates probability keys and target scenes exist, but
not every new event added after that. The 291-pass count includes new events,
but they were validated by hand, not by the test.
**Acceptance:** adding any new event triggers the smoke test to fail unless
its scenes all resolve.

---

## Documentation

### T-011 — Player-facing README
`README.md` still describes the engine in developer terms. Could use a short
"how to play" section: candles → wine → companion → build parlour → host
guests.
**Acceptance:** top-of-README player section, 5-10 lines.

### T-012 — Changelog file
Once changes accumulate, a `CHANGELOG.md` (Keep-a-Changelog format) would
help. Not started yet.
**Acceptance:** first CHANGELOG.md with sections for each session day.

---

## Verification matrix

After any task in "Backlog" or "Polish":

```powershell
node test\run.js                                           # → 291+
py -3.13 test\verify_browser.py                   # → 46+
.venv\Scripts\python.exe tools\package_builder.py --check
.venv\Scripts\python.exe tools\active_reference_audit.py
```

Both must report `0 failed` before the task is considered done.

After "Maintenance" or "Documentation":

- Confirm the relevant file/section is in place.
- Re-run smoke tests only if code paths changed.
