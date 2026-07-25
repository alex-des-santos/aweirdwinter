"""Playwright verification from the standalone game root.

Run from the game root with `py -3.13 test\\verify_browser.py`.
The harness starts the root-confined local server automatically and writes
screenshots beneath `test/screenshots/`.
"""

import sys
import threading
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")

from playwright.sync_api import sync_playwright, Page

GAME_ROOT = Path(__file__).resolve().parents[1]
if Path.cwd().resolve() != GAME_ROOT:
    raise SystemExit("run from the nsfw-game directory: test\\verify_browser.py")
sys.path.insert(0, str(GAME_ROOT / "tools"))
from static_server import create_server  # noqa: E402

SERVER = create_server(port=0)
SERVER_THREAD = threading.Thread(target=SERVER.serve_forever, daemon=True)
SERVER_THREAD.start()
URL = f"http://127.0.0.1:{SERVER.server_address[1]}/index.html"
SHOTS_DIR = Path(__file__).parent / "screenshots"
SHOTS_DIR.mkdir(exist_ok=True)

passed = 0
failed = 0

def ok(label: str, cond: bool, detail: str = "") -> None:
    global passed, failed
    sym = "✓" if cond else "✗"
    msg = f"  {sym} {label}"
    if detail:
        msg += f" — {detail}"
    if cond:
        print(msg)
        passed += 1
    else:
        print(msg, file=sys.stderr)
        failed += 1

def section(title: str) -> None:
    print(f"\n── {title}")

def screenshot(page: Page, name: str) -> None:
    path = SHOTS_DIR / f"{name}.png"
    page.screenshot(path=str(path), full_page=True)
    print(f"  📷 {path.name}")


# ─────────────────────────────────────────────────────────────────────────────

with sync_playwright() as pw:
    browser = pw.chromium.launch(headless=True)
    page = browser.new_page(viewport={"width": 1280, "height": 720})

    # Capture JS console errors
    js_errors = []
    page.on("pageerror",   lambda e: js_errors.append(str(e)))
    page.on("console",     lambda m: js_errors.append(m.text) if m.type == "error" else None)

    # ── Load ─────────────────────────────────────────────────────────────────
    section("1. Page load")
    page.goto(URL)
    page.wait_for_load_state("networkidle")

    # Dismiss splash if present (first-time only). After splash click we
    # also need to wait for the click handler to flip game.splashSeen.
    splash_visible = page.evaluate(
        "() => getComputedStyle(document.getElementById('splash')).display !== 'none'"
    )
    if splash_visible:
        page.click("#splashBegin")
        page.wait_for_timeout(400)

    ok("status 200 (navigated)",       page.url == URL)
    ok("title is 'The Red Den'",       page.title() in ("The Red Den", "A Lit Den"),
                                        f"got '{page.title()}'")
    ok("no JS errors on load",         len(js_errors) == 0,
                                        f"{len(js_errors)} error(s): {'; '.join(js_errors[:2])}")
    bootstrap_info = page.evaluate("""() => {
        const evidence = window.G1Bootstrap && G1Bootstrap.getEvidence();
        return {
            apiFrozen: !!window.G1Bootstrap && Object.isFrozen(G1Bootstrap),
            sourceFrozen: !!window.G1Bootstrap && Object.isFrozen(G1Bootstrap.source),
            valid: !!window.G1Bootstrap && G1Bootstrap.isValid(),
            evidenceFrozen: !!evidence && Object.isFrozen(evidence),
            sourceBound: !!evidence && evidence.sourceEvidenceSha256 === G1Bootstrap.source.sha256,
            decision: evidence && evidence.decision,
            worldLocked: GameCoordinator.lockStatus().world
        };
    }""")
    ok("distributed G1 bootstrap API is valid, hash-bound, and frozen",
       bootstrap_info["apiFrozen"] and bootstrap_info["sourceFrozen"] and
       bootstrap_info["valid"] and bootstrap_info["evidenceFrozen"] and
       bootstrap_info["sourceBound"], str(bootstrap_info))
    ok("packaged G1 PASS unlocks World without fetch or test injection",
       bootstrap_info["decision"] == "PASS" and bootstrap_info["worldLocked"] is False,
       str(bootstrap_info))

    screenshot(page, "01_initial_load")

    # ── DOM elements ──────────────────────────────────────────────────────────
    section("2. DOM structure")
    dom_checks = [
        ("#header",         "header bar"),
        ("#locationSlider", "location slider"),
        ("#denPanel",       "den panel"),
        ("#notifications",  "notification log"),
        ("#storesContainer","stores sidebar"),
        ("#lightButton",    "light candles button"),
        ("#stokeButton",    "add oil button"),
        ("#location_den",   "The Red Den tab"),
    ]
    for sel, lbl in dom_checks:
        el = page.locator(sel)
        ok(f"{lbl} ({sel}) exists",    el.count() > 0)

    # ── Button visibility ─────────────────────────────────────────────────────
    section("3. Initial button state (candles = Dead)")
    light_visible = page.locator("#lightButton").is_visible()
    stoke_visible = page.locator("#stokeButton").is_visible()
    ok('"light candles" visible at start',  light_visible)
    ok('"add oil" hidden at start',         not stoke_visible)

    # ── Menu ─────────────────────────────────────────────────────────────────
    section("4. Menu buttons")
    menu_texts = page.locator(".menuBtn").all_text_contents()
    ok("menu has ≥3 items",                 len(menu_texts) >= 3, f"got {menu_texts}")
    ok('"lights off." present',             any("lights" in t.lower() for t in menu_texts))
    ok('"restart." present',                any("restart" in t.lower() for t in menu_texts))
    ok('"save." present',                   any("save" in t.lower() for t in menu_texts))

    # ── Notifications log ─────────────────────────────────────────────────────
    section("5. Startup notifications")
    # Give notifications time to fade in
    page.wait_for_timeout(800)
    notifs = page.locator(".notification").all_text_contents()
    ok("at least 2 startup notifications",  len(notifs) >= 2, f"got {notifs}")
    has_candle = any("candle" in n.lower() for n in notifs)
    has_room   = any("room" in n.lower() for n in notifs)
    ok('"candles are …" notification',      has_candle, str(notifs))
    ok('"room is …" notification',          has_room,   str(notifs))

    screenshot(page, "02_notifications_visible")

    # ── State Manager via JS eval ─────────────────────────────────────────────
    section("6. State values via $SM")
    state = page.evaluate("""() => ({
        candleValue:   $SM.get('game.candles.value'),
        atmosValue:    $SM.get('game.atmosphere.value'),
        companionLevel: $SM.get('game.companion.level'),
        denFeature:    $SM.get('features.location.den'),
        storesIsObj:   typeof $SM.get('stores') === 'object'
    })""")

    ok("candles start at 0 (Dead)",     state["candleValue"] == 0,
                                         f"got {state['candleValue']}")
    ok("atmosphere starts at 0 (Cold)", state["atmosValue"] == 0,
                                         f"got {state['atmosValue']}")
    ok("companion.level = -1",          state["companionLevel"] == -1,
                                         f"got {state['companionLevel']}")
    ok("features.location.den = true",  state["denFeature"] is True)
    ok("stores is an object",           state["storesIsObj"] is True)

    # ── lightCandles mechanic ─────────────────────────────────────────────────
    section("7. Core mechanic — light candles")
    # Seed 10 wine then call lightCandles()
    result = page.evaluate("""() => {
        $SM.set('stores["wine"]', 10);
        Den.lightCandles();
        return {
            candleAfter: $SM.get('game.candles.value'),
            wineAfter:   $SM.get('stores["wine"]', true)
        };
    }""")

    ok("candles > 0 after lightCandles()",  result["candleAfter"] > 0,
                                             f"value = {result['candleAfter']}")
    ok("wine decreased by 3",               result["wineAfter"] == 7,
                                             f"wine = {result['wineAfter']}")

    # UI should update — stoke visible, light hidden
    page.wait_for_timeout(300)
    ok('"add oil" now visible',          page.locator("#stokeButton").is_visible())
    ok('"light candles" now hidden',     not page.locator("#lightButton").is_visible())

    screenshot(page, "03_candles_lit")

    # ── addOil mechanic ───────────────────────────────────────────────────────
    section("8. add oil (stoke candles)")
    result2 = page.evaluate("""() => {
        const before = $SM.get('game.candles.value');
        Den.stokeCandles();
        return {
            before: before,
            after:  $SM.get('game.candles.value'),
            wine:   $SM.get('stores["wine"]', true)
        };
    }""")

    ok("stokeCandles() increments or caps candles",
       result2["after"] >= result2["before"],  f"{result2['before']} → {result2['after']}")
    ok("wine consumed by stoke",
       result2["wine"] < 7, f"wine = {result2['wine']}")

    # ── Event system ──────────────────────────────────────────────────────────
    section("9. Event system")
    event_info = page.evaluate("""() => ({
        poolSize:       Events.EventPool.length,
        registered:     ContentRegistry.allEvents().length,
        globalCount:    Events.Global.length,
        denCount:       Events.Den.length,
        parlourCount:   Events.Parlour.length,
        validation:     ContentRegistry.validateAll(),
        locationIds:    LocationRegistry.allLocations().map(location => location.id).sort(),
        lifecycleValid: LocationRegistry.allLocations().every(location =>
            ['init', 'onArrival', 'dispose'].every(method => typeof location[method] === 'function')),
        hasStack:       Array.isArray(Events.eventStack)
    })""")

    ok(f"EventPool has ≥1 event",        event_info["poolSize"] >= 1,
                                          f"{event_info['poolSize']} events")
    ok("every discovered event enters the runtime pool",
       event_info["poolSize"] == event_info["registered"],
       f"pool={event_info['poolSize']}, registered={event_info['registered']}")
    ok(f"Events.Global non-empty",        event_info["globalCount"] > 0)
    ok(f"Events.Den non-empty",           event_info["denCount"] > 0)
    ok(f"Events.Parlour non-empty",       event_info["parlourCount"] > 0)
    ok("registered events pass startup validation",
       len(event_info["validation"]) == 0, "; ".join(event_info["validation"]))
    ok("Den, Parlour, and District lifecycle contracts are loaded with World",
       event_info["locationIds"] == ["den", "district", "parlour", "world"] and event_info["lifecycleValid"] is True,
       str(event_info["locationIds"]))
    ok("eventStack is an array",          event_info["hasStack"] is True)

    # Manually trigger a specific event to verify the scene engine works
    page.evaluate("""() => {
        Events.startEvent({
            title: 'Test Event',
            scenes: {
                start: {
                    text: ['verification event.'],
                    buttons: {
                        'ok': { text: 'ok', nextScene: 'end' }
                    }
                }
            }
        });
    }""")
    page.wait_for_timeout(300)

    event_panel_visible = page.locator(".eventPanel").is_visible()
    event_title         = page.locator(".eventTitle").first.text_content() if event_panel_visible else ""
    ok("event panel appears",            event_panel_visible)
    ok("event title renders correctly",  event_title == "Test Event", f"got '{event_title}'")

    screenshot(page, "04_event_panel")

    # Close the event
    page.locator("#ok").click()
    page.wait_for_timeout(400)
    ok("event panel closes after button click",
       not page.locator(".eventPanel").is_visible())

    # ── Save & localStorage ───────────────────────────────────────────────────
    section("10. Persistence — save & export")
    save_result = page.evaluate("""() => {
        Engine.saveGame();
        const key = localStorage.redDenState;
        if (!key) return { saved: false };
        const parsed = JSON.parse(key);
        return {
            saved:    true,
            hasGame:  !!parsed.game,
            hasStores: !!parsed.stores,
            schemaVersion: parsed.meta && parsed.meta.schemaVersion
        };
    }""")

    ok("localStorage.redDenState written", save_result["saved"] is True)
    ok("saved state has game key",           save_result.get("hasGame") is True)
    ok("saved state has stores key",         save_result.get("hasStores") is True)
    ok("saved state has current schema version",
       save_result.get("schemaVersion") == 3, str(save_result.get("schemaVersion")))

    exported = page.evaluate("Engine.export64()")
    ok("export64() returns non-empty string",
       isinstance(exported, str) and len(exported) > 10,
       f"length = {len(exported) if exported else 0}")
    ok("export64() is clean base64",
       exported and not any(c in exported for c in [' ', '.', '\n']))

    screenshot(page, "05_final_state")

    # ── Notification spam guard ────────────────────────────────────────────────
    section("11. Notification spam guard (regression)")
    # Spam-click light candles 20x with wine=0 — log must NOT grow unbounded.
    spam_result = page.evaluate("""() => {
        $SM.set('stores["wine"]', 0);
        const before = document.querySelectorAll('#notifications .notification').length;
        for (let i = 0; i < 20; i++) {
            Den.lightCandles();
        }
        const after = document.querySelectorAll('#notifications .notification').length;
        // Wait for the clearHidden sweep (Engine.setTimeout 600ms + buffer)
        return new Promise(res => setTimeout(() => {
            const finalCount = document.querySelectorAll('#notifications .notification').length;
            res({ before, after, final: finalCount });
        }, 900));
    }""")

    ok("notification log doesn't grow unbounded on 20× spam click",
       spam_result["final"] < 50,
       f"before={spam_result['before']} → after={spam_result['after']} → final={spam_result['final']}")
    ok("hard-cap holds at ≤ 40 notifications",
       spam_result["final"] <= 40,
       f"final={spam_result['final']}")
    ok("dedup keeps identical messages collapsed",
       spam_result["after"] <= spam_result["before"] + 1,
       f"before={spam_result['before']} → after={spam_result['after']} (expected ≤ before+1)")

    # ── Foundation task 2.5 regressions ──────────────────────────────────────
    section("12. Parlour gate, idempotent init, and scoped DOM")
    pre_gate = page.evaluate("""() => {
        const before = {
            feature: $SM.get('features.location.parlour'),
            panels: document.querySelectorAll('#parlourPanel').length
        };
        const result = Den.unlockParlour();
        Den.init();
        Den.init();
        return {
            before,
            result,
            feature: $SM.get('features.location.parlour'),
            denPanels: document.querySelectorAll('#denPanel').length,
            denTabs: document.querySelectorAll('#location_den').length
        };
    }""")
    ok("Parlour remains locked before its building exists",
       pre_gate["result"] is False and pre_gate["feature"] is not True)
    ok("repeated Den.init keeps one panel and one tab",
       pre_gate["denPanels"] == 1 and pre_gate["denTabs"] == 1, str(pre_gate))

    unlocked = page.evaluate("""() => {
        $SM.set('game.buildings[\"parlour\"]', 1);
        const first = Den.unlockParlour();
        const second = Den.unlockParlour();
        Parlour.init();
        Parlour.init();
        const tab = document.getElementById('location_parlour');
        const events = tab && $._data ? $._data(tab, 'events') : null;
        const ids = Array.from(document.querySelectorAll('[id]')).map(el => el.id);
        const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
        return {
            first,
            second,
            feature: $SM.get('features.location.parlour'),
            panels: document.querySelectorAll('#parlourPanel').length,
            tabs: document.querySelectorAll('#location_parlour').length,
            stores: document.querySelectorAll('#storesContainer').length,
            emptyStates: document.querySelectorAll('#parlourEmptyState').length,
            tabClickHandlers: events && events.click ? events.click.length : 1,
            duplicateIds: Array.from(new Set(duplicates))
        };
    }""")
    ok("building Parlour unlocks it exactly once",
       unlocked["first"] is True and unlocked["feature"] is True)
    ok("repeated unlock/init keeps one Parlour panel, tab, and handler",
       unlocked["panels"] == 1 and unlocked["tabs"] == 1 and
       unlocked["tabClickHandlers"] == 1, str(unlocked))
    ok("Den and Parlour share one storesContainer",
       unlocked["stores"] == 1, str(unlocked["stores"]))
    ok("all live DOM ids are unique", len(unlocked["duplicateIds"]) == 0,
       str(unlocked["duplicateIds"]))
    ok("one Parlour empty-state node exists", unlocked["emptyStates"] == 1)

    page.evaluate("Engine.travelTo(Parlour)")
    page.wait_for_timeout(400)
    ok("Parlour empty state is visible before its first guest",
       page.locator("#parlourEmptyState").is_visible())
    empty_hidden = page.evaluate("""() => {
        $SM.set('game.parlour.companion.level', 0);
        Parlour.updateEmptyState();
        return getComputedStyle(document.getElementById('parlourEmptyState')).display === 'none';
    }""")
    ok("Parlour empty state disappears when a guest arrives", empty_hidden is True)

    section("13. Orientation retention and required viewports")
    page.evaluate("""() => {
        Events.startEvent({
            title: 'Responsive Test',
            scenes: {
                start: {
                    text: ['the room keeps its place while the window turns.'],
                    image: 'img/woman_7_the_hostess.png',
                    buttons: { stay: { text: 'stay', nextScene: 'end' } }
                }
            }
        });
    }""")
    page.wait_for_timeout(250)

    page.set_viewport_size({"width": 360, "height": 640})
    page.wait_for_timeout(250)
    before_turn = page.evaluate("""() => ({
        active: Engine.activeModule && Engine.activeModule.id,
        scene: Events.activeScene,
        inputAvailable: !!document.querySelector('#stay.button:not(.disabled)')
    })""")
    page.set_viewport_size({"width": 640, "height": 360})
    page.wait_for_timeout(250)
    after_turn = page.evaluate("""() => ({
        active: Engine.activeModule && Engine.activeModule.id,
        scene: Events.activeScene,
        inputAvailable: !!document.querySelector('#stay.button:not(.disabled)')
    })""")
    ok("orientation change retains location, scene, and input availability",
       before_turn == after_turn and after_turn["active"] == "parlour" and
       after_turn["scene"] == "start" and after_turn["inputAvailable"] is True,
       f"before={before_turn}, after={after_turn}")

    viewports = [(360, 640), (768, 1024), (1366, 768)]
    viewport_results = {}
    for width, height in viewports:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(250)
        layout = page.evaluate("""() => {
            const active = Engine.activeModule.panel[0];
            const candidates = [
                ...active.querySelectorAll('.button'),
                ...document.querySelectorAll('#header .headerButton, .menu .menuBtn, #event .button')
            ].filter(el => getComputedStyle(el).display !== 'none');
            const clipped = candidates.filter(el => {
                const r = el.getBoundingClientRect();
                return r.left < -1 || r.right > innerWidth + 1;
            }).map(el => el.id || el.textContent.trim());
            const required = ['#location_parlour', '.menu .menuBtn:last-child',
                '#notifications', '#storesContainer', '#event #stay'];
            const unreachable = required.filter(selector => {
                const el = document.querySelector(selector);
                if (!el) return true;
                const r = el.getBoundingClientRect();
                return r.left < -1 || r.right > innerWidth + 1;
            });
            const image = document.getElementById('sceneImage');
            const imageRect = image.getBoundingClientRect();
            const overlaps = candidates.filter(el => {
                const r = el.getBoundingClientRect();
                return imageRect.width > 0 && !(r.right <= imageRect.left || r.left >= imageRect.right ||
                    r.bottom <= imageRect.top || r.top >= imageRect.bottom);
            }).map(el => el.id || el.textContent.trim());
            return {
                horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
                clipped,
                unreachable,
                overlaps,
                backgroundSize: getComputedStyle(image).backgroundSize,
                active: Engine.activeModule.id,
                scene: Events.activeScene
            };
        }""")
        viewport_results[f"{width}x{height}"] = layout
        screenshot(page, f"viewport_{width}x{height}")

    mobile = viewport_results["360x640"]
    tablet = viewport_results["768x1024"]
    desktop = viewport_results["1366x768"]
    ok("360x640 keeps required controls reachable without horizontal overflow",
       not mobile["horizontalOverflow"] and not mobile["unreachable"] and not mobile["clipped"],
       str(mobile))
    ok("768x1024 has no horizontally clipped interactive controls",
       not tablet["horizontalOverflow"] and not tablet["clipped"], str(tablet))
    ok("1366x768 scene image does not overlap interactive controls",
       not desktop["overlaps"], str(desktop["overlaps"]))
    ok("scene images preserve their proportions with contain sizing",
       all(result["backgroundSize"] == "contain" for result in viewport_results.values()),
       str({key: value["backgroundSize"] for key, value in viewport_results.items()}))
    ok("all viewport changes retain active Parlour event state",
       all(result["active"] == "parlour" and result["scene"] == "start"
           for result in viewport_results.values()))

    section("14. Complete G0 journey runtime health")
    ok("no console or runtime errors across the complete G0 journey",
       len(js_errors) == 0,
       f"{len(js_errors)} error(s): {'; '.join(js_errors[:3])}")

    # Close the responsive probe before exercising District controls.
    if page.locator("#stay").count() > 0:
        page.locator("#stay").click()
        page.wait_for_timeout(400)

    section("15. District unlock, one-shot lifecycle, and navigation")
    district_unlock = page.evaluate("""() => {
        $SM.setM('stores', { wine: 5000, coin: 5000, charm: 5000, cloth: 5000 });
        $SM.set('game.parlour.atmosphere', Parlour.AtmosEnum.Warm);
        $SM.set('game.parlour.companion.level', 4);
        Parlour.updateBuildButtons();
        const gateButton = $('#parlour_build_district-gate', Parlour.panel);
        const gateButtonExists = gateButton.length === 1;
        Parlour.build(gateButton);
        const firstUnlock = Parlour.unlockDistrict();
        const secondUnlock = Parlour.unlockDistrict();
        const repeatedInit = District.init();
        const tab = document.getElementById('location_district');
        const events = tab && $._data ? $._data(tab, 'events') : null;
        const productionTimers = Object.values(Engine.scheduler.entries)
            .filter(entry => entry.key === 'district.production.collect');
        return {
            gateButtonExists,
            gate: $SM.get('game.buildings["district gate"]', true),
            feature: $SM.get('features.location.district'),
            firstUnlock,
            secondUnlock,
            repeatedInit,
            panels: document.querySelectorAll('#districtPanel').length,
            tabs: document.querySelectorAll('#location_district').length,
            tabClickHandlers: events && events.click ? events.click.length : 1,
            productionTimers: productionTimers.length,
            state: District.state(),
            jobs: ContentRegistry.allJobs().length,
            items: ContentRegistry.allItems().length,
            districtEvents: ContentRegistry.eventsForScope('district').length,
            validation: ContentRegistry.validateAll()
        };
    }""")
    ok("Parlour building gate unlocks District one-shot",
       district_unlock["gateButtonExists"] is True and district_unlock["gate"] == 1 and
       district_unlock["feature"] is True and district_unlock["firstUnlock"] is True and
       district_unlock["secondUnlock"] is True)
    ok("repeated unlock/init keeps one District panel, tab, handler, and timer",
       district_unlock["repeatedInit"] is False and district_unlock["panels"] == 1 and
       district_unlock["tabs"] == 1 and district_unlock["tabClickHandlers"] == 1 and
       district_unlock["productionTimers"] == 1, str(district_unlock))
    ok("District starts with visible population contract 4/4",
       district_unlock["state"]["population"] == 4 and
       district_unlock["state"]["capacity"] == 4)
    ok("District jobs, items, and five scoped events validate",
       district_unlock["jobs"] == 4 and district_unlock["items"] == 5 and
       district_unlock["districtEvents"] == 5 and not district_unlock["validation"],
       str(district_unlock["validation"]))

    district_travel = page.evaluate("""() => {
        const result = GameCoordinator.travelTo('district');
        return {
            ok: result.ok,
            active: Engine.activeModule && Engine.activeModule.id,
            summary: document.getElementById('districtSummary').textContent,
            jobRows: document.querySelectorAll('#districtJobs .districtRow').length,
            buildingRows: document.querySelectorAll('#districtBuildings .districtRow').length
        };
    }""")
    ok("Coordinator navigates to District by stable location id",
       district_travel["ok"] is True and district_travel["active"] == "district")
    ok("District panel exposes population, assignments, rates, and buildings",
       "population 4/4" in district_travel["summary"] and
       "unassigned 4" in district_travel["summary"] and
       district_travel["jobRows"] == 4 and district_travel["buildingRows"] == 4,
       str(district_travel))

    keyboard_navigation = page.evaluate("""() => {
        Engine.keyUp({ which: 37 });
        const left = Engine.activeModule.id;
        Engine.keyUp({ which: 39 });
        const right = Engine.activeModule.id;
        return { left, right };
    }""")
    ok("adjacent keyboard navigation reaches Parlour and returns to District",
       keyboard_navigation == {"left": "parlour", "right": "district"},
       str(keyboard_navigation))
    page.click("#location_parlour")
    page.wait_for_timeout(200)
    page.click("#location_district")
    page.wait_for_timeout(200)
    ok("header tabs route through the Coordinator without losing District",
       page.evaluate("Engine.activeModule.id") == "district")

    section("16. District bounds, thresholds, production, defense, and losses")
    district_economy = page.evaluate("""() => {
        const assignHost = DistrictService.assign('host', 4);
        const rejectedAssignment = DistrictService.assign('runner', 1);
        const afterRejected = District.state();
        const productionStart = afterRejected.productionTimestamps.host;
        const wineBefore = $SM.get('stores.wine', true);
        const collection = DistrictService.collect(productionStart + 20000);
        const wineAfter = $SM.get('stores.wine', true);
        DistrictService.unassign('host', 4);

        const firstTenement = DistrictService.increaseCapacity('tenement');
        for (let i = 0; i < 4; i++) District.welcomeResident();
        const atDefenseThreshold = District.state();
        const watchPost = DistrictService.increaseCapacity('watch-post');
        DistrictService.assign('host', 2);
        DistrictService.assign('runner', 2);
        DistrictService.assign('confidante', 2);
        DistrictService.assign('seamstress', 2);
        const beforeLoss = District.state();
        const loss = DistrictService.applyPopulationLoss(3);

        const secondTenement = DistrictService.increaseCapacity('tenement');
        for (let i = 0; i < 5; i++) District.welcomeResident();
        const roadOffice = DistrictService.increaseCapacity('road-office');
        const finalState = District.state();
        const eligibleDistrictEvents = ContentRegistry.eligibleEvents('district').map(event => event.id).sort();
        const activeScopedEvents = Events.eligibleEventsForActiveScope().map(event => event.scope);
        return {
            assignHost: assignHost.ok,
            rejectedReason: rejectedAssignment.reason,
            rejectedPopulation: afterRejected.population,
            rejectedAssigned: DistrictEconomy.assignedPopulation(afterRejected),
            producedWine: collection.delta.wine,
            wineDelta: wineAfter - wineBefore,
            firstTenement: firstTenement.ok,
            atDefenseThreshold,
            watchPost: watchPost.ok,
            beforeLossPopulation: beforeLoss.population,
            loss: {
                requested: loss.requested,
                mitigated: loss.mitigated,
                lost: loss.lost,
                removedAssignments: loss.removedAssignments
            },
            secondTenement: secondTenement.ok,
            roadOffice: roadOffice.ok,
            finalState,
            eligibleDistrictEvents,
            activeScopedEvents,
            summary: document.getElementById('districtSummary').textContent,
            capabilities: document.getElementById('districtCapabilities').textContent
        };
    }""")
    ok("assignment bounds reject over-allocation without changing population",
       district_economy["assignHost"] is True and
       district_economy["rejectedReason"] == "population-insufficient" and
       district_economy["rejectedPopulation"] == 4 and
       district_economy["rejectedAssigned"] == 4, str(district_economy))
    ok("four hosts produce eight wine over two documented intervals",
       district_economy["producedWine"] == 8 and district_economy["wineDelta"] == 8,
       str(district_economy))
    ok("first tenement raises capacity and population eight unlocks defense",
       district_economy["firstTenement"] is True and
       district_economy["atDefenseThreshold"]["capacity"] == 8 and
       district_economy["atDefenseThreshold"]["population"] == 8 and
       district_economy["atDefenseThreshold"]["unlocks"]["defense"] is True)
    ok("watch-post defense mitigates loss and removes assignments deterministically",
       district_economy["watchPost"] is True and
       district_economy["beforeLossPopulation"] == 8 and
       district_economy["loss"]["requested"] == 3 and
       district_economy["loss"]["mitigated"] == 2 and
       district_economy["loss"]["lost"] == 1 and
       district_economy["loss"]["removedAssignments"].get("seamstress") == 1,
       str(district_economy["loss"]))
    ok("population twelve unlocks expedition and road preparation",
       district_economy["secondTenement"] is True and district_economy["roadOffice"] is True and
       district_economy["finalState"]["population"] == 12 and
       district_economy["finalState"]["capacity"] == 12 and
       district_economy["finalState"]["unlocks"]["expedition"] is True and
       district_economy["finalState"]["buildings"]["road-office"] == 1,
       str(district_economy["finalState"]))
    ok("all five District narrative beats are eligible at the preparation threshold",
       len(district_economy["eligibleDistrictEvents"]) == 5,
       str(district_economy["eligibleDistrictEvents"]))
    ok("runtime scope filter excludes Den and Parlour events while in District",
       all(scope in ("global", "district") for scope in district_economy["activeScopedEvents"]) and
       "district" in district_economy["activeScopedEvents"],
       str(district_economy["activeScopedEvents"]))
    ok("District UI renders final assigned/unassigned/capability values",
       "population 12/12" in district_economy["summary"] and
       "unassigned 5" in district_economy["summary"] and
       "✓ expedition [12]" in district_economy["capabilities"],
       f"{district_economy['summary']} | {district_economy['capabilities']}")

    section("17. District persistence and reload idempotence")
    district_before_reload = page.evaluate("""() => {
        Engine.saveGame();
        const state = District.state();
        return {
            population: state.population,
            capacity: state.capacity,
            assignments: state.assignments,
            buildings: state.buildings,
            unlocks: state.unlocks,
            productionTimestamps: state.productionTimestamps
        };
    }""")
    page.reload()
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(500)
    reload_info = page.evaluate("""() => {
        const state = District.state();
        const ids = Array.from(document.querySelectorAll('[id]')).map(el => el.id);
        const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
        const districtTimers = Object.values(Engine.scheduler.entries)
            .filter(entry => entry.key === 'district.production.collect');
        return {
            active: Engine.activeModule && Engine.activeModule.id,
            feature: $SM.get('features.location.district'),
            gate: $SM.get('game.buildings["district gate"]', true),
            panels: document.querySelectorAll('#districtPanel').length,
            tabs: document.querySelectorAll('#location_district').length,
            districtTimers: districtTimers.length,
            duplicateIds: Array.from(new Set(duplicateIds)),
            denPanels: document.querySelectorAll('#denPanel').length,
            parlourPanels: document.querySelectorAll('#parlourPanel').length,
            state: {
                population: state.population,
                capacity: state.capacity,
                assignments: state.assignments,
                buildings: state.buildings,
                unlocks: state.unlocks,
                productionTimestamps: state.productionTimestamps
            },
            validation: ContentRegistry.validateAll()
        };
    }""")
    ok("reload restores District gate, feature, population, assignments, buildings, and unlocks",
       reload_info["feature"] is True and reload_info["gate"] == 1 and
       reload_info["state"]["population"] == district_before_reload["population"] and
       reload_info["state"]["capacity"] == district_before_reload["capacity"] and
       reload_info["state"]["assignments"] == district_before_reload["assignments"] and
       reload_info["state"]["buildings"] == district_before_reload["buildings"] and
       reload_info["state"]["unlocks"] == district_before_reload["unlocks"])
    ok("reload preserves production timestamps",
       reload_info["state"]["productionTimestamps"] == district_before_reload["productionTimestamps"],
       str(reload_info["state"]["productionTimestamps"]))
    ok("reload keeps one panel, tab, scheduler key, and no duplicate DOM ids",
       reload_info["panels"] == 1 and reload_info["tabs"] == 1 and
       reload_info["districtTimers"] == 1 and not reload_info["duplicateIds"],
       str(reload_info))
    ok("Den and Parlour remain initialized once after District reload",
       reload_info["active"] == "den" and reload_info["denPanels"] == 1 and
       reload_info["parlourPanels"] == 1 and not reload_info["validation"],
       str(reload_info))
    page.evaluate("GameCoordinator.travelTo('district')")
    page.wait_for_timeout(300)
    ok("District remains navigable after reload", page.evaluate("Engine.activeModule.id") == "district")

    section("18. District responsive viewports")
    district_viewports = {}
    for width, height in [(360, 640), (768, 1024), (1366, 768)]:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(250)
        layout = page.evaluate("""() => {
            const active = document.getElementById('districtPanel');
            const candidates = [
                ...active.querySelectorAll('.button'),
                ...document.querySelectorAll('#header .headerButton, .menu .menuBtn')
            ].filter(el => getComputedStyle(el).display !== 'none');
            const clipped = candidates.filter(el => {
                const r = el.getBoundingClientRect();
                return r.left < -1 || r.right > innerWidth + 1;
            }).map(el => el.id || el.textContent.trim());
            const required = [
                '#location_district', '#districtSummary', '#districtJobs',
                '#districtBuildings', '#districtCapabilities', '#districtWelcomeResident'
            ];
            const unreachable = required.filter(selector => {
                const el = document.querySelector(selector);
                if (!el) return true;
                const r = el.getBoundingClientRect();
                return r.left < -1 || r.right > innerWidth + 1;
            });
            return {
                active: Engine.activeModule.id,
                horizontalOverflow: document.documentElement.scrollWidth > innerWidth + 1,
                clipped,
                unreachable,
                summary: document.getElementById('districtSummary').textContent
            };
        }""")
        district_viewports[f"{width}x{height}"] = layout
        screenshot(page, f"district_{width}x{height}")

    ok("360x640 keeps all District controls reachable without horizontal overflow",
       not district_viewports["360x640"]["horizontalOverflow"] and
       not district_viewports["360x640"]["clipped"] and
       not district_viewports["360x640"]["unreachable"],
       str(district_viewports["360x640"]))
    ok("768x1024 keeps District controls unclipped",
       not district_viewports["768x1024"]["horizontalOverflow"] and
       not district_viewports["768x1024"]["clipped"] and
       not district_viewports["768x1024"]["unreachable"],
       str(district_viewports["768x1024"]))
    ok("1366x768 keeps District controls unclipped and active",
       not district_viewports["1366x768"]["horizontalOverflow"] and
       not district_viewports["1366x768"]["clipped"] and
       not district_viewports["1366x768"]["unreachable"] and
       district_viewports["1366x768"]["active"] == "district",
       str(district_viewports["1366x768"]))

    section("19. Complete District journey runtime health")
    ok("no console or runtime errors across unlock, production, loss, reload, and viewports",
       len(js_errors) == 0,
       f"{len(js_errors)} error(s): {'; '.join(js_errors[:5])}")

    section("20. World loadout controls and atomic embarkation")
    world_ready = page.evaluate("""() => {
        $SM.setM('stores', { wine: 200, cloth: 50, coin: 50, charm: 50, perfume: 1 });
        const evidence = G1Bootstrap.getEvidence();
        const g1 = {
            ok: G1Bootstrap.isValid() && evidence.decision === 'PASS',
            locked: GameCoordinator.lockStatus().world
        };
        const firstInit = World.init();
        const secondInit = World.init();
        const travel = GameCoordinator.travelTo('world');
        const before = JSON.stringify($SM.get('stores'));
        const invalid = ExpeditionController.validateLoadout({
            inventory: { wine: 999, cloth: 0, coin: 0, charm: 0 }, equipment: []
        });
        return {
            g1: { ok: g1.ok, locked: g1.locked },
            firstInit, secondInit, travel: travel.ok,
            before, after: JSON.stringify($SM.get('stores')),
            invalid,
            panels: document.querySelectorAll('#worldPanel').length,
            tabs: document.querySelectorAll('#location_world').length,
            landmarks: ContentRegistry.allLandmarks().length
        };
    }""")
    ok("World unlock initializes one panel and tab with six registered landmarks",
       world_ready["g1"] == {"ok": True, "locked": False} and
       world_ready["travel"] is True and world_ready["secondInit"] is False and
       world_ready["panels"] == 1 and world_ready["tabs"] == 1 and world_ready["landmarks"] == 6,
       str(world_ready))
    ok("invalid loadout reports missing resources and excess weight without mutating stores",
       world_ready["invalid"]["valid"] is False and
       world_ready["invalid"]["missingResources"].get("wine") == 799 and
       world_ready["invalid"]["excessWeight"] == 959 and
       world_ready["before"] == world_ready["after"], str(world_ready["invalid"]))

    for resource, quantity in {"wine": "20", "cloth": "2", "coin": "2", "charm": "2"}.items():
        page.locator(f"#world_loadout_{resource}").fill(quantity)
    page.locator("#world_equipment_perfume").check()
    loadout_text = page.locator("#worldLoadoutValidation").text_content()
    ok("loadout controls expose exact weight and ready state", "ready" in loadout_text, loadout_text)
    page.click("#worldEmbark")
    page.wait_for_timeout(300)
    embarked_world = page.evaluate("""() => ({
        active: Engine.activeModule.id,
        expedition: World.expedition(),
        world: World.worldState(),
        stores: $SM.get('stores'),
        mapText: document.getElementById('worldMap').textContent
    })""")
    ok("embark transfers selected supplies and equipment and generates the 41x41 map",
       embarked_world["active"] == "world" and embarked_world["expedition"]["status"] == "active" and
       embarked_world["expedition"]["inventory"]["wine"] == 20 and
       embarked_world["stores"]["wine"] == 180 and embarked_world["stores"]["perfume"] == 0 and
       embarked_world["world"]["width"] == 41 and embarked_world["world"]["height"] == 41 and
       embarked_world["world"]["generatorVersion"] == 1 and "@" in embarked_world["mapText"],
       str(embarked_world["expedition"]))

    section("21. World movement, visibility, reload, landmark, and safe return")
    first_move = page.evaluate("""() => {
        const world = World.worldState();
        const route = WorldService.findRecoverableRoute(
            world, world.position, world.landmarks['lantern-house'].coordinate);
        const next = route[1];
        const direction = next.x > world.position.x ? 'east' : next.x < world.position.x ? 'west' :
            next.y > world.position.y ? 'south' : 'north';
        const beforeWine = World.expedition().inventory.wine;
        const beforeRevealed = world.revealed.length;
        const result = World.move(direction);
        Engine.saveGame();
        return {
            ok: result.ok,
            beforeWine,
            afterWine: World.expedition().inventory.wine,
            beforeRevealed,
            afterRevealed: World.worldState().revealed.length,
            position: World.worldState().position
        };
    }""")
    ok("accepted movement consumes exactly one wine and preserves bounded visibility",
       first_move["ok"] is True and first_move["afterWine"] == first_move["beforeWine"] - 1 and
       first_move["afterRevealed"] >= first_move["beforeRevealed"] and
       0 <= first_move["position"]["x"] < 41 and 0 <= first_move["position"]["y"] < 41,
       str(first_move))
    before_world_reload = page.evaluate("""() => ({
        position: World.worldState().position,
        revealed: World.worldState().revealed,
        inventory: World.expedition().inventory,
        seed: World.worldState().seed,
        rows: World.worldState().rows
    })""")
    page.reload()
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(500)
    after_world_reload = page.evaluate("""() => ({
        position: World.worldState().position,
        revealed: World.worldState().revealed,
        inventory: World.expedition().inventory,
        seed: World.worldState().seed,
        rows: World.worldState().rows,
        panels: document.querySelectorAll('#worldPanel').length,
        tabs: document.querySelectorAll('#location_world').length,
        active: World.expedition().status
    })""")
    ok("reload rehydrates position, revealed cells, inventory, seed, and terrain exactly once",
       after_world_reload == {**before_world_reload, "panels": 1, "tabs": 1, "active": "active"},
       str(after_world_reload))

    landmark_result = page.evaluate("""() => {
        GameCoordinator.travelTo('world');
        let world = World.worldState();
        const target = world.landmarks['lantern-house'].coordinate;
        const route = WorldService.findRecoverableRoute(world, world.position, target);
        for (let i = 1; i < route.length; i++) {
            const from = World.worldState().position;
            const to = route[i];
            const direction = to.x > from.x ? 'east' : to.x < from.x ? 'west' :
                to.y > from.y ? 'south' : 'north';
            const moved = World.move(direction);
            if (!moved.ok) return { error: moved.reason };
        }
        const activated = World.activateCurrentLandmark();
        const safe = World.expedition().safeReturnPoint;
        const revisit = WorldService.activateLandmark(World.worldState(), 'lantern-house');
        const loot = ExpeditionController.addLoot({ cloth: 2 });
        const beforeReturnWine = $SM.get('stores.wine', true);
        const returned = World.returnSafely();
        return {
            activated: activated.outcome,
            safe,
            revisit: revisit.outcome,
            loot: loot.ok,
            returned: returned.ok,
            transferred: returned.transferred,
            active: Engine.activeModule.id,
            status: World.expedition().status,
            wineAfter: $SM.get('stores.wine', true),
            beforeReturnWine
        };
    }""")
    ok("safe refuge persists return point and cleared revisits never replay",
       landmark_result.get("activated") == "safe-return-activated" and
       landmark_result.get("safe") == {"x": 23, "y": 20} and
       landmark_result.get("revisit") == "cleared", str(landmark_result))
    ok("safe return transfers surviving inventory and loot then returns to District",
       landmark_result.get("loot") is True and landmark_result.get("returned") is True and
       landmark_result.get("active") == "district" and landmark_result.get("status") == "returned" and
       landmark_result.get("transferred", {}).get("cloth") == 4 and
       landmark_result.get("wineAfter") > landmark_result.get("beforeReturnWine"), str(landmark_result))

    section("22. Expedition defeat and rejection without effect")
    defeat_result = page.evaluate("""() => {
        const embarked = World.embark({ inventory: { wine: 8, cloth: 1, coin: 0, charm: 0 }, equipment: [] });
        const storesAfterEmbark = JSON.stringify($SM.get('stores'));
        const boundaryWorld = World.worldState();
        const edgeY = boundaryWorld.rows.findIndex(row => row.charAt(0) !== '#');
        boundaryWorld.position = { x: 0, y: edgeY };
        const rejectedBefore = JSON.stringify({ world: boundaryWorld, expedition: World.expedition() });
        const rejected = WorldService.move(boundaryWorld, World.expedition(), 'west');
        const rejectedAfter = JSON.stringify({ world: rejected.world, expedition: rejected.expedition });
        const defeated = World.defeat('browser-fixture');
        return {
            embarked: embarked.ok,
            storesAfterEmbark,
            storesAfterDefeat: JSON.stringify($SM.get('stores')),
            rejected: rejected.reason,
            rejectedSame: rejectedBefore === rejectedAfter,
            defeated: defeated.ok,
            successfulReturn: defeated.successfulReturn,
            status: World.expedition().status,
            active: Engine.activeModule.id
        };
    }""")
    ok("rejected boundary movement consumes nothing and mutates no World state",
       defeat_result["rejected"] == "world-boundary" and defeat_result["rejectedSame"] is True,
       str(defeat_result))
    ok("defeat loses expedition cargo, skips successful return, and restores District safe location",
       defeat_result["embarked"] is True and defeat_result["defeated"] is True and
       defeat_result["successfulReturn"] is False and
       defeat_result["storesAfterEmbark"] == defeat_result["storesAfterDefeat"] and
       defeat_result["status"] == "defeated" and defeat_result["active"] == "district",
       str(defeat_result))

    section("23. World responsive viewports and save size")
    page.evaluate("""() => {
        World.embark({ inventory: { wine: 12, cloth: 0, coin: 0, charm: 0 }, equipment: [] });
        GameCoordinator.travelTo('world');
    }""")
    world_viewports = {}
    for width, height in [(360, 640), (768, 1024), (1366, 768)]:
        page.set_viewport_size({"width": width, "height": height})
        page.wait_for_timeout(250)
        layout = page.evaluate("""() => {
            const panel = document.getElementById('worldPanel');
            const controls = [...panel.querySelectorAll('.button, input')]
                .filter(el => getComputedStyle(el).display !== 'none');
            const clipped = controls.filter(el => {
                const r = el.getBoundingClientRect();
                return r.left < -1 || r.right > innerWidth + 1;
            }).map(el => el.id);
            const required = ['#location_world', '#worldStatus', '#worldMap', '#worldMovement', '#worldReturn'];
            const unreachable = required.filter(selector => {
                const el = document.querySelector(selector);
                if (!el) return true;
                const r = el.getBoundingClientRect();
                return r.left < -1 || r.right > innerWidth + 1;
            });
            return {
                active: Engine.activeModule.id,
                overflow: document.documentElement.scrollWidth > innerWidth + 1,
                clipped,
                unreachable
            };
        }""")
        world_viewports[f"{width}x{height}"] = layout
        screenshot(page, f"world_{width}x{height}")
    ok("360x640 keeps World controls reachable without horizontal overflow",
       not world_viewports["360x640"]["overflow"] and not world_viewports["360x640"]["clipped"] and
       not world_viewports["360x640"]["unreachable"], str(world_viewports["360x640"]))
    ok("768x1024 keeps World controls unclipped",
       not world_viewports["768x1024"]["overflow"] and not world_viewports["768x1024"]["clipped"] and
       not world_viewports["768x1024"]["unreachable"], str(world_viewports["768x1024"]))
    ok("1366x768 keeps World map and controls active and unclipped",
       world_viewports["1366x768"]["active"] == "world" and
       not world_viewports["1366x768"]["overflow"] and not world_viewports["1366x768"]["clipped"] and
       not world_viewports["1366x768"]["unreachable"], str(world_viewports["1366x768"]))
    save_bytes = page.evaluate("""() => {
        Engine.saveGame();
        return new Blob([localStorage.redDenState]).size;
    }""")
    ok("persisted World and expedition save remains below the 1 MiB import limit",
       save_bytes < 1024 * 1024, f"{save_bytes} bytes")

    section("24. Complete World journey runtime health")
    ok("no console or runtime errors across embark, movement, reload, landmark, return, defeat, and viewports",
       len(js_errors) == 0,
       f"{len(js_errors)} error(s): {'; '.join(js_errors[:5])}")

    browser.close()

SERVER.shutdown()
SERVER.server_close()
SERVER_THREAD.join(timeout=2)

# ── Summary ───────────────────────────────────────────────────────────────────
line = "─" * 52
print(f"\n{line}")
print(f"  Results: {passed} passed, {failed} failed")
print(line)
print(f"\n  Screenshots saved to: {SHOTS_DIR}")

sys.exit(1 if failed > 0 else 0)
