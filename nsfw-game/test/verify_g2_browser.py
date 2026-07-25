#!/usr/bin/env python3
"""Auditable Playwright harness for the Expedition/World G2 evidence scope.

Run from the standalone game root:
  .venv\\Scripts\\python.exe test\\verify_g2_browser.py

This harness emits evidence only. It never records or mutates the G2 gate decision.
"""

from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
import math
import struct
import sys
import threading
import zlib
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from playwright.sync_api import Browser, BrowserContext, Page, sync_playwright

GAME_ROOT = Path(__file__).resolve().parents[1]
FIXTURES_DIR = Path(__file__).parent / "fixtures" / "saves"
DEFAULT_REPORT = Path(__file__).parent / "artifacts" / "g2-browser-report.json"
DEFAULT_SCREENSHOTS = Path(__file__).parent / "screenshots" / "g2"
SEED = "g2-browser-audit-v1"
GENERATOR_VERSION = 1
VIEWPORTS = ((360, 640), (768, 1024), (1366, 768))
IMPORT_LIMIT_BYTES = 1024 * 1024
MIN_SCREENSHOT_BYTES = 4096
MIN_SCREENSHOT_UNIQUE_COLORS = 16
MIN_SCREENSHOT_ENTROPY_BITS = 0.10
MAX_SCREENSHOT_DOMINANT_COLOR_RATIO = 0.995


def analyze_png(path: Path) -> dict[str, Any]:
    """Decode an 8-bit non-interlaced PNG and report content-derived quality metrics."""
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"not a PNG: {path}")

    width = height = bit_depth = color_type = interlace = None
    compressed = bytearray()
    offset = 8
    while offset < len(data):
        if offset + 12 > len(data):
            raise ValueError(f"truncated PNG chunk: {path}")
        length = struct.unpack(">I", data[offset:offset + 4])[0]
        chunk_type = data[offset + 4:offset + 8]
        chunk_data = data[offset + 8:offset + 8 + length]
        expected_crc = struct.unpack(">I", data[offset + 8 + length:offset + 12 + length])[0]
        actual_crc = zlib.crc32(chunk_type + chunk_data) & 0xFFFFFFFF
        if actual_crc != expected_crc:
            raise ValueError(f"PNG CRC mismatch in {chunk_type!r}: {path}")
        offset += length + 12
        if chunk_type == b"IHDR":
            width, height, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", chunk_data)
        elif chunk_type == b"IDAT":
            compressed.extend(chunk_data)
        elif chunk_type == b"IEND":
            break

    channels_by_color_type = {0: 1, 2: 3, 4: 2, 6: 4}
    if bit_depth != 8 or color_type not in channels_by_color_type or interlace != 0:
        raise ValueError(
            f"unsupported PNG layout bitDepth={bit_depth} colorType={color_type} interlace={interlace}: {path}"
        )
    if not isinstance(width, int) or not isinstance(height, int) or width <= 0 or height <= 0:
        raise ValueError(f"invalid PNG dimensions: {path}")

    channels = channels_by_color_type[color_type]
    stride = width * channels
    raw = zlib.decompress(bytes(compressed))
    if len(raw) != height * (stride + 1):
        raise ValueError(f"unexpected PNG payload length: {path}")

    previous = bytearray(stride)
    colors: Counter[bytes] = Counter()
    cursor = 0
    for _ in range(height):
        filter_type = raw[cursor]
        cursor += 1
        encoded = raw[cursor:cursor + stride]
        cursor += stride
        decoded = bytearray(stride)
        for index, value in enumerate(encoded):
            left = decoded[index - channels] if index >= channels else 0
            up = previous[index]
            upper_left = previous[index - channels] if index >= channels else 0
            if filter_type == 0:
                predictor = 0
            elif filter_type == 1:
                predictor = left
            elif filter_type == 2:
                predictor = up
            elif filter_type == 3:
                predictor = (left + up) // 2
            elif filter_type == 4:
                estimate = left + up - upper_left
                distances = (abs(estimate - left), abs(estimate - up), abs(estimate - upper_left))
                predictor = (left, up, upper_left)[distances.index(min(distances))]
            else:
                raise ValueError(f"unsupported PNG filter {filter_type}: {path}")
            decoded[index] = (value + predictor) & 0xFF
        colors.update(bytes(decoded[index:index + channels]) for index in range(0, stride, channels))
        previous = decoded

    pixel_count = width * height
    entropy = -sum((count / pixel_count) * math.log2(count / pixel_count) for count in colors.values())
    dominant_count = max(colors.values())
    return {
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "width": width,
        "height": height,
        "pixelCount": pixel_count,
        "bitDepth": bit_depth,
        "colorType": color_type,
        "uniqueColors": len(colors),
        "colorEntropyBits": entropy,
        "dominantColorRatio": dominant_count / pixel_count,
    }

sys.path.insert(0, str(GAME_ROOT / "tools"))
from static_server import create_server  # noqa: E402


class Audit:
    def __init__(self) -> None:
        self.assertions: list[dict[str, Any]] = []
        self.runtime: dict[str, dict[str, list[Any]]] = {}
        self.evidence: dict[str, Any] = {}
        self.journeys_executed: list[dict[str, Any]] = []

    def mark_journey(self, journey_id: str, detail: Any = None) -> None:
        self.journeys_executed.append({"id": journey_id, "detail": detail})

    def expect(self, section: str, name: str, condition: bool, detail: Any = "") -> None:
        if not isinstance(detail, str):
            detail = json.dumps(detail, ensure_ascii=False, sort_keys=True)
        item = {
            "section": section,
            "name": name,
            "passed": bool(condition),
            "detail": detail,
        }
        self.assertions.append(item)
        marker = "PASS" if condition else "FAIL"
        print(f"[{marker}] {section}: {name}" + (f" — {detail}" if detail else ""))

    def observe(self, page: Page, label: str, base_url: str) -> dict[str, list[Any]]:
        bucket: dict[str, list[Any]] = {
            "consoleErrors": [],
            "pageErrors": [],
            "requestFailures": [],
            "httpErrors": [],
            "externalRequests": [],
        }
        origin = urlsplit(base_url).netloc
        page.on(
            "console",
            lambda message: bucket["consoleErrors"].append(message.text)
            if message.type == "error"
            else None,
        )
        page.on("pageerror", lambda error: bucket["pageErrors"].append(str(error)))
        page.on(
            "requestfailed",
            lambda request: bucket["requestFailures"].append(
                {"url": request.url, "error": request.failure or "request failed"}
            ),
        )
        page.on(
            "response",
            lambda response: bucket["httpErrors"].append(
                {"url": response.url, "status": response.status}
            )
            if response.status >= 400
            else None,
        )
        page.on(
            "request",
            lambda request: bucket["externalRequests"].append(request.url)
            if urlsplit(request.url).scheme not in {"data", "blob"}
            and urlsplit(request.url).netloc != origin
            else None,
        )
        self.runtime[label] = bucket
        return bucket

    def health(self, label: str) -> None:
        bucket = self.runtime[label]
        self.expect("runtime health", f"{label} has zero console errors", not bucket["consoleErrors"], bucket["consoleErrors"])
        self.expect("runtime health", f"{label} has zero page errors", not bucket["pageErrors"], bucket["pageErrors"])
        self.expect("runtime health", f"{label} has zero failed requests", not bucket["requestFailures"], bucket["requestFailures"])
        self.expect("runtime health", f"{label} has zero HTTP errors", not bucket["httpErrors"], bucket["httpErrors"])
        self.expect("runtime health", f"{label} has zero external requests", not bucket["externalRequests"], bucket["externalRequests"])


def load_page(page: Page, url: str) -> None:
    response = page.goto(url, wait_until="networkidle")
    if response is None or response.status != 200:
        raise RuntimeError(f"navigation failed: {response.status if response else 'no response'}")
    page.wait_for_function("window.Engine && Engine._initialized === true")
    if page.locator("#splashBegin").count() and page.locator("#splash").is_visible():
        page.locator("#splashBegin").click()
        page.wait_for_timeout(100)


def fixture_context(browser: Browser, fixture_key: str, raw: str) -> BrowserContext:
    context = browser.new_context()
    script = "localStorage.setItem(%s, %s);" % (
        json.dumps(fixture_key),
        json.dumps(raw),
    )
    context.add_init_script(script=script)
    return context


def fill_world_loadout(page: Page, inventory: dict[str, int], equipment: set[str] | None = None) -> None:
    """Populate the public World preparation controls without bypassing their handlers."""
    equipment = equipment or set()
    for resource in ("wine", "cloth", "coin", "charm"):
        page.locator(f"#world_loadout_{resource}").fill(str(inventory.get(resource, 0)))
    controls = page.locator("#worldPreparation [data-equipment]")
    for index in range(controls.count()):
        control = controls.nth(index)
        item = control.get_attribute("data-equipment")
        if item in equipment:
            control.check()
        else:
            control.uncheck()


def world_snapshot(page: Page) -> dict[str, Any]:
    """Capture browser state without invoking a domain action."""
    return page.evaluate(
        """() => {
            const world = World.worldState();
            const expedition = World.expedition();
            return {
                stateRaw: JSON.stringify(State),
                saveRaw: localStorage.redDenState,
                stores: JSON.parse(JSON.stringify($SM.get('stores'))),
                expedition,
                world,
                active: Engine.activeModule && Engine.activeModule.id,
                panels: document.querySelectorAll('#worldPanel').length,
                tabs: document.querySelectorAll('#location_world').length,
                stateErrors: StateGateway.validate(State)
            };
        }"""
    )


def route_to_landmark(page: Page, landmark_id: str) -> dict[str, Any]:
    """Read the current passable route; this query does not mutate State or the save."""
    return page.evaluate(
        """(landmarkId) => {
            const world = World.worldState();
            const target = world.landmarks[landmarkId].coordinate;
            const route = WorldService.findRecoverableRoute(world, world.position, target);
            const directions = [];
            for (let index = 1; index < route.length; index++) {
                const from = route[index - 1];
                const to = route[index];
                directions.push(to.x > from.x ? 'east' : to.x < from.x ? 'west' :
                    to.y > from.y ? 'south' : 'north');
            }
            return {
                landmarkId,
                target,
                route,
                directions,
                passable: route.every(point => WorldService.tileAt(world, point) !== '#')
            };
        }""",
        landmark_id,
    )


def click_world_moves(page: Page, directions: list[str]) -> None:
    for direction in directions:
        page.locator(f"#world_move_{direction}").click()


def control_reachability(page: Page, selector: str) -> dict[str, Any]:
    """Scroll a public control into view, then measure viewport and panel reachability."""
    locator = page.locator(selector)
    locator.scroll_into_view_if_needed()
    page.wait_for_timeout(50)
    return page.evaluate(
        """(selector) => {
            const element = document.querySelector(selector);
            const panel = document.getElementById('worldPanel');
            if (!element || !panel) return { selector, exists: false };
            const rect = element.getBoundingClientRect();
            const panelRect = panel.getBoundingClientRect();
            const style = getComputedStyle(element);
            const intersection = (subject, bounds) => {
                const horizontalPixels = Math.max(0, Math.min(subject.right, bounds.right) -
                    Math.max(subject.left, bounds.left));
                const verticalPixels = Math.max(0, Math.min(subject.bottom, bounds.bottom) -
                    Math.max(subject.top, bounds.top));
                return {
                    horizontalPixels,
                    verticalPixels,
                    horizontal: horizontalPixels > 0,
                    vertical: verticalPixels > 0
                };
            };
            return {
                selector,
                exists: true,
                scrollIntoViewIfNeeded: true,
                rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom,
                    width: rect.width, height: rect.height },
                panelRect: { left: panelRect.left, top: panelRect.top, right: panelRect.right,
                    bottom: panelRect.bottom, width: panelRect.width, height: panelRect.height },
                viewportIntersection: intersection(rect, {
                    left: 0, top: 0, right: innerWidth, bottom: innerHeight
                }),
                panelIntersection: intersection(rect, panelRect),
                display: style.display,
                visibility: style.visibility,
                pointerEvents: style.pointerEvents,
                disabled: element.disabled === true,
                disabledClass: element.classList.contains('disabled'),
                ariaDisabled: element.getAttribute('aria-disabled'),
                viewport: { width: innerWidth, height: innerHeight },
                panel: {
                    clientWidth: panel.clientWidth,
                    clientHeight: panel.clientHeight,
                    scrollWidth: panel.scrollWidth,
                    scrollHeight: panel.scrollHeight,
                    scrollLeft: panel.scrollLeft,
                    scrollTop: panel.scrollTop
                }
            };
        }""",
        selector,
    )


def is_reachable(measurement: dict[str, Any], require_enabled: bool = True) -> bool:
    return bool(
        measurement.get("exists")
        and measurement.get("scrollIntoViewIfNeeded")
        and measurement.get("display") != "none"
        and measurement.get("visibility") not in {"hidden", "collapse"}
        and measurement.get("pointerEvents") != "none"
        and measurement.get("viewportIntersection", {}).get("horizontal")
        and measurement.get("viewportIntersection", {}).get("vertical")
        and measurement.get("panelIntersection", {}).get("horizontal")
        and measurement.get("panelIntersection", {}).get("vertical")
        and (not require_enabled or (
            not measurement.get("disabled")
            and not measurement.get("disabledClass")
            and measurement.get("ariaDisabled") != "true"
        ))
    )


def setup_isolated_world(page: Page) -> dict[str, Any]:
    """Install the deterministic unlocked World fixture used by isolated action journeys."""
    return page.evaluate(
        """(seed) => {
            const generated = WorldService.loadOrGenerate(
                null, seed, WorldService.Rules.GENERATOR_VERSION, WorldService.Rules);
            const district = DistrictEconomy.normalize({}, Engine.now());
            district.population = 12;
            district.capacity = 12;
            district.unlocks.expedition = true;
            district.buildings['road-office'] = 1;
            $SM.set('district', district, true);
            $SM.set('features.location.district', true, true);
            $SM.set('game.buildings[\"district gate\"]', 1, true);
            $SM.setM('stores', { wine: 100, cloth: 50, coin: 50, charm: 50 }, true);
            $SM.set('world', generated.world, true);
            const saved = Engine.saveGame();
            District.init();
            World.init();
            const travel = GameCoordinator.travelTo('world');
            return {
                generatedOk: generated.ok,
                fallback: generated.world.generatedByFallback,
                seed: generated.world.seed,
                saveOk: saved.ok,
                travelOk: travel.ok,
                active: Engine.activeModule.id,
                encountersLoaded: typeof window.EncounterService !== 'undefined' ||
                    !!document.querySelector('script[src*=\"encounters\"]'),
                stateErrors: StateGateway.validate(State)
            };
        }""",
        SEED,
    )


def test_fixtures(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    cases = (
        ("current-v1 migration", "redDenState", "current-v1.json"),
        ("legacy-v0 migration", "warmRoomState", "legacy-v0.json"),
        ("malformed-world recovery", "redDenState", "current-v2-malformed-world.json"),
    )
    fixture_evidence: dict[str, Any] = {}

    for label, key, name in cases:
        raw = (FIXTURES_DIR / name).read_text(encoding="utf-8")
        context = fixture_context(browser, key, raw)
        page = context.new_page()
        audit.observe(page, label, base_url)
        try:
            load_page(page, url)
            if name == "current-v1.json":
                result = page.evaluate(
                    """() => ({
                        schemaVersion: State.meta.schemaVersion,
                        migrationHistory: State.meta.migrationHistory,
                        wine: State.stores.wine,
                        parlour: State.features.location.parlour,
                        expedition: State.expedition,
                        world: State.world,
                        stored: JSON.parse(localStorage.redDenState)
                    })"""
                )
                audit.expect("fixture migration", "current-v1 migrates through the runtime to schema 3",
                             result["schemaVersion"] == 3
                             and "1-to-2" in result["migrationHistory"]
                             and "2-to-3" in result["migrationHistory"], result)
                audit.expect("fixture migration", "current-v1 preserves progression and adds World defaults",
                             result["wine"] == 44 and result["parlour"] is True
                             and result["expedition"] == {} and result["world"] == {}, result)
                audit.expect("fixture migration", "current-v1 migration is committed to localStorage",
                             result["stored"]["meta"]["schemaVersion"] == 3, result["stored"]["meta"])
            elif name == "legacy-v0.json":
                result = page.evaluate(
                    """() => ({
                        schemaVersion: State.meta.schemaVersion,
                        migrationHistory: State.meta.migrationHistory,
                        wine: State.stores.wine,
                        charm: State.stores.charm,
                        parlour: State.features.location.parlour,
                        currentExists: localStorage.redDenState !== undefined && localStorage.redDenState !== null,
                        legacyRemoved: localStorage.warmRoomState === undefined || localStorage.warmRoomState === null
                    })"""
                )
                audit.expect("fixture migration", "legacy-v0 migrates contiguously to schema 3",
                             result["schemaVersion"] == 3
                             and result["migrationHistory"] == ["0-to-1", "1-to-2", "2-to-3"], result)
                audit.expect("fixture migration", "legacy-v0 preserves progression and commits before source removal",
                             result["wine"] == 44 and result["charm"] == 12 and result["parlour"] is True
                             and result["currentExists"] and result["legacyRemoved"], result)
            else:
                result = page.evaluate(
                    """(expected) => {
                        const before = localStorage.redDenState;
                        const save = Engine.saveGame();
                        const after = localStorage.redDenState;
                        const exported = Engine.getSaveService().exportSave(State);
                        return {
                            beforeSame: before === expected,
                            afterSame: after === expected,
                            saveRejected: !!save && save.ok === false,
                            writeBlocked: Engine.getSaveService().writeBlocked === true,
                            recovery: save && save.recovery,
                            backupExact: exported.ok === true && exported.recoveryBackup === true &&
                                StateGateway.decodeBase64(exported.encoded) === expected
                        };
                    }""",
                    raw,
                )
                audit.expect("fixture recovery", "malformed World source is preserved byte-for-byte",
                             result["beforeSame"] and result["afterSame"], result)
                audit.expect("fixture recovery", "malformed World blocks writes with documented recovery choices",
                             result["saveRejected"] and result["writeBlocked"]
                             and result["recovery"] == ["import", "reset", "compatible-backup"], result)
                audit.expect("fixture recovery", "compatible backup exports the exact preserved source",
                             result["backupExact"], result)
            fixture_evidence[name] = result
            audit.mark_journey(f"fixture:{name}", {"runtimeLabel": label})
            audit.health(label)
        finally:
            context.close()

    audit.evidence["fixtures"] = fixture_evidence


def run_main_journey(audit: Audit, browser: Browser, url: str, base_url: str,
                     screenshots_dir: Path) -> None:
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, "main G2 journey", base_url)
    try:
        load_page(page, url)

        setup = page.evaluate(
            """(seed) => {
                const bootstrap = G1Bootstrap.getEvidence();
                const generated = WorldService.loadOrGenerate(
                    null, seed, WorldService.Rules.GENERATOR_VERSION, WorldService.Rules);
                const district = DistrictEconomy.normalize({}, Engine.now());
                district.population = 12;
                district.capacity = 12;
                district.unlocks.expedition = true;
                district.buildings['road-office'] = 1;
                $SM.set('district', district, true);
                $SM.set('features.location.district', true, true);
                $SM.set('game.buildings["district gate"]', 1, true);
                $SM.setM('stores', {
                    wine: 100, cloth: 50, coin: 50, charm: 50, perfume: 3
                }, true);
                $SM.set('world', generated.world, true);
                const saved = Engine.saveGame();
                const districtInitialized = District.init();
                const initialized = World.init();
                const travel = GameCoordinator.travelTo('world');
                return {
                    bootstrapValid: G1Bootstrap.isValid() && bootstrap.decision === 'PASS',
                    worldUnlocked: GameCoordinator.lockStatus().world === false,
                    generatedOk: generated.ok,
                    generated: generated.generated,
                    fallback: generated.world.generatedByFallback,
                    requestedSeed: seed,
                    seed: generated.world.seed,
                    generatorVersion: generated.world.generatorVersion,
                    generatorRuleVersion: WorldService.Rules.GENERATOR_VERSION,
                    runtimePath: {
                        documentUrl: location.href,
                        pathname: location.pathname,
                        baseUri: document.baseURI,
                        scriptPaths: Array.from(document.scripts)
                            .map(script => script.src)
                            .filter(Boolean)
                            .map(source => new URL(source).pathname)
                    },
                    worldErrors: WorldService.validate(generated.world),
                    saveOk: saved.ok,
                    districtInitialized,
                    initialized,
                    travelOk: travel.ok,
                    active: Engine.activeModule.id,
                    encountersLoaded: typeof window.EncounterService !== 'undefined' ||
                        !!document.querySelector('script[src*="encounters"]')
                };
            }""",
            SEED,
        )
        audit.expect("deterministic setup", "packaged G1 evidence opens the coordinator World lock",
                     setup["bootstrapValid"] and setup["worldUnlocked"], setup)
        audit.expect("deterministic setup", "real generator accepts the exact registered seed without fallback",
                     setup["generatedOk"] and setup["generated"] and setup["fallback"] is False
                     and setup["requestedSeed"] == SEED and setup["seed"] == SEED
                     and setup["generatorRuleVersion"] == GENERATOR_VERSION
                     and setup["generatorVersion"] == GENERATOR_VERSION
                     and not setup["worldErrors"], setup)
        runtime_path = setup["runtimePath"]
        audit.expect("runtime provenance", "browser executed the served standalone index runtime",
                     runtime_path["documentUrl"] == url and runtime_path["pathname"] == "/index.html"
                     and runtime_path["baseUri"] == url
                     and any(path.endswith("/world.js") for path in runtime_path["scriptPaths"]),
                     runtime_path)
        audit.mark_journey("deterministic-world-generation", {
            "api": "WorldService.loadOrGenerate",
            "requestedSeed": setup["requestedSeed"],
            "observedSeed": setup["seed"],
            "generatorVersion": setup["generatorVersion"],
            "generatedByFallback": setup["fallback"],
        })
        audit.expect("scope", "Task 9 Encounter services load without changing the G2 World scope",
                     setup["encountersLoaded"], setup)
        audit.expect("deterministic setup", "World initializes and is reached through the coordinator",
                     setup["saveOk"] and setup["travelOk"] and setup["active"] == "world", setup)

        before_embark = world_snapshot(page)
        fill_world_loadout(
            page,
            {"wine": 30, "cloth": 2, "coin": 2, "charm": 2},
            {"perfume"},
        )
        page.locator("#worldEmbark").click()
        page.locator("#worldExploration").wait_for(state="visible")
        embark = world_snapshot(page)
        before_state = json.loads(before_embark["stateRaw"])
        after_state = json.loads(embark["stateRaw"])
        expected_after = dict(before_embark["stores"])
        for resource, quantity in {"wine": 30, "cloth": 2, "coin": 2, "charm": 2, "perfume": 1}.items():
            expected_after[resource] -= quantity
        unrelated_exact = all(
            before_state.get(branch) == after_state.get(branch)
            for branch in ("character", "district", "config")
        )
        embark_evidence = {
            "action": "DOM #worldEmbark click",
            "storesBefore": before_embark["stores"],
            "storesAfter": embark["stores"],
            "expedition": embark["expedition"],
            "seed": embark["world"]["seed"],
            "position": embark["world"]["position"],
            "unrelatedExact": unrelated_exact,
            "stateErrors": embark["stateErrors"],
        }
        audit.expect("atomic embark", "public embark conserves every selected store item atomically",
                     embark["stores"] == expected_after and unrelated_exact
                     and not embark["stateErrors"], embark_evidence)
        expedition = embark["expedition"]
        audit.expect("atomic embark", "public embark receives the exact DOM loadout and deterministic World",
                     expedition["status"] == "active"
                     and expedition["inventory"] == {"wine": 30, "cloth": 2, "coin": 2, "charm": 2}
                     and expedition["equipment"] == ["perfume"]
                     and embark["world"]["seed"] == SEED
                     and embark["world"]["position"] == {"x": 20, "y": 20}, embark_evidence)

        lantern_route = route_to_landmark(page, "lantern-house")
        before_first_move = world_snapshot(page)
        first_direction = lantern_route["directions"][0]
        page.locator(f"#world_move_{first_direction}").click()
        after_first_move = world_snapshot(page)
        before_position = before_first_move["world"]["position"]
        after_position = after_first_move["world"]["position"]
        manhattan = abs(after_position["x"] - before_position["x"]) + abs(
            after_position["y"] - before_position["y"]
        )
        before_inventory = before_first_move["expedition"]["inventory"]
        after_inventory = after_first_move["expedition"]["inventory"]
        other_inventory_same = all(
            before_inventory[key] == after_inventory[key]
            for key in before_inventory
            if key != "wine"
        )
        expected_visible = [
            f"{x},{y}"
            for y in range(after_position["y"] - 2, after_position["y"] + 3)
            for x in range(after_position["x"] - 2, after_position["x"] + 3)
            if 0 <= x < after_first_move["world"]["width"]
            and 0 <= y < after_first_move["world"]["height"]
            and abs(x - after_position["x"]) + abs(y - after_position["y"]) <= 2
        ]
        expected_all_revealed = sorted(set(before_first_move["world"]["revealed"] + expected_visible))
        movement = {
            "action": f"DOM #world_move_{first_direction} click",
            "direction": first_direction,
            "beforePosition": before_position,
            "afterPosition": after_position,
            "beforeInventory": before_inventory,
            "afterInventory": after_inventory,
            "expectedVisible": expected_visible,
            "expectedAllRevealed": expected_all_revealed,
            "revealed": after_first_move["world"]["revealed"],
            "stateErrors": after_first_move["stateErrors"],
        }
        audit.expect("movement", "public movement advances exactly one orthogonal passable cell",
                     lantern_route["passable"] and manhattan == 1
                     and not after_first_move["stateErrors"], movement)
        audit.expect("movement", "public movement consumes exactly one wine and nothing else",
                     after_inventory["wine"] == before_inventory["wine"] - 1
                     and other_inventory_same, movement)
        audit.expect("visibility", "movement reveals exactly the prior cells plus the Manhattan radius-2 neighborhood",
                     expected_all_revealed == after_first_move["world"]["revealed"], movement)

        click_world_moves(page, lantern_route["directions"][1:])
        at_landmark = world_snapshot(page)
        landmark_reachability = control_reachability(page, "#worldLandmark")
        audit.expect("landmark", "#worldLandmark is vertically and horizontally reachable before action",
                     is_reachable(landmark_reachability), landmark_reachability)
        page.locator("#worldLandmark").click()
        landmark = world_snapshot(page)
        landmark_evidence = {
            "action": "DOM #worldLandmark click",
            "route": lantern_route,
            "position": landmark["world"]["position"],
            "safeReturnPoint": landmark["expedition"]["safeReturnPoint"],
            "visited": landmark["world"]["visitedLandmarks"],
            "cleared": landmark["world"]["clearedLandmarks"],
            "landmarkStatus": landmark["world"]["landmarks"]["lantern-house"]["status"],
            "stateErrors": landmark["stateErrors"],
        }
        audit.expect("landmark", "public movement reaches and #worldLandmark clears the safe refuge",
                     at_landmark["world"]["position"] == lantern_route["target"]
                     and landmark_evidence["landmarkStatus"] == "cleared"
                     and not landmark["stateErrors"], landmark_evidence)
        audit.expect("landmark", "cleared refuge is visited and becomes the safe return point",
                     "lantern-house" in landmark_evidence["visited"]
                     and "lantern-house" in landmark_evidence["cleared"]
                     and landmark_evidence["safeReturnPoint"] == landmark_evidence["position"],
                     landmark_evidence)

        before_reload = landmark
        page.reload(wait_until="networkidle")
        page.wait_for_function("window.Engine && Engine._initialized === true")
        page.locator("#location_world").click()
        after_reload = world_snapshot(page)
        audit.expect("real reload", "reload exactly restores expedition and persistent World state",
                     after_reload["expedition"] == before_reload["expedition"]
                     and after_reload["world"] == before_reload["world"]
                     and not after_reload["stateErrors"], after_reload)
        audit.expect("real reload", "reload initializes exactly one World panel and tab",
                     after_reload["panels"] == 1 and after_reload["tabs"] == 1
                     and after_reload["active"] == "world", after_reload)
        page.locator("#worldLandmark").click()
        after_revisit = world_snapshot(page)
        expected_revisit_notification = "only the cleared rooms remain. they do not ask twice."
        revisit_notifications = page.locator(".notification").filter(
            has_text=expected_revisit_notification
        )
        revisit_notification_texts = revisit_notifications.all_text_contents()
        cleared_unchanged = (
            after_revisit["world"]["clearedLandmarks"]
            == after_reload["world"]["clearedLandmarks"]
        )
        visited_unchanged = (
            after_revisit["world"]["visitedLandmarks"]
            == after_reload["world"]["visitedLandmarks"]
        )
        expedition_unchanged = after_revisit["expedition"] == after_reload["expedition"]
        replay_confirmed = (
            expected_revisit_notification in revisit_notification_texts
            and cleared_unchanged
            and visited_unchanged
            and expedition_unchanged
            and not after_revisit["stateErrors"]
        )
        revisit_evidence = {
            "action": "DOM #worldLandmark click after real reload",
            "notificationExpected": expected_revisit_notification,
            "notificationsObserved": revisit_notification_texts,
            "clearedLandmarksBefore": after_reload["world"]["clearedLandmarks"],
            "clearedLandmarksAfter": after_revisit["world"]["clearedLandmarks"],
            "visitedLandmarksBefore": after_reload["world"]["visitedLandmarks"],
            "visitedLandmarksAfter": after_revisit["world"]["visitedLandmarks"],
            "clearedLandmarksUnchanged": cleared_unchanged,
            "visitedLandmarksUnchanged": visited_unchanged,
            "expeditionUnchanged": expedition_unchanged,
            "stateErrors": after_revisit["stateErrors"],
        }
        if replay_confirmed:
            revisit_evidence["replay"] = False
            landmark_evidence["replay"] = False
        landmark_evidence["revisit"] = revisit_evidence
        audit.expect("landmark", "cleared landmark DOM revisit reports no replay",
                     replay_confirmed, revisit_evidence)

        route = page.evaluate(
            """() => {
                const world = World.worldState();
                const route = WorldService.progressionRoute(world);
                const ids = WorldService.LandmarkDefinitions.map(item => item.id);
                const landmarkIndexes = ids.map(id => route.findIndex(point => {
                    const target = world.landmarks[id].coordinate;
                    return point.x === target.x && point.y === target.y;
                }));
                let orthogonal = true;
                let passable = true;
                for (let i = 1; i < route.length; i++) {
                    orthogonal = orthogonal && Math.abs(route[i].x - route[i - 1].x) +
                        Math.abs(route[i].y - route[i - 1].y) === 1;
                    passable = passable && WorldService.tileAt(world, route[i]) !== '#';
                }
                return {
                    exists: Array.isArray(route) && route.length > 0,
                    length: route.length,
                    first: route[0],
                    last: route[route.length - 1],
                    expectedLast: world.landmarks['red-gate'].coordinate,
                    landmarkIndexes,
                    orthogonal,
                    passable
                };
            }"""
        )
        audit.expect("recoverable route", "seeded World has a passable orthogonal progression route",
                     route["exists"] and route["first"] == {"x": 20, "y": 20}
                     and route["last"] == route["expectedLast"] and route["orthogonal"] and route["passable"], route)
        audit.expect("recoverable route", "all prerequisite landmarks occur in progression order",
                     route["landmarkIndexes"] == sorted(route["landmarkIndexes"])
                     and all(index >= 0 for index in route["landmarkIndexes"]), route)

        before_return = world_snapshot(page)
        safe_before = before_return["expedition"]["safeReturnPoint"]
        expected_return_stores = dict(before_return["stores"])
        for resource, quantity in before_return["expedition"]["inventory"].items():
            expected_return_stores[resource] = expected_return_stores.get(resource, 0) + quantity
        for item in before_return["expedition"]["equipment"]:
            expected_return_stores[item] = expected_return_stores.get(item, 0) + 1
        return_reachability = control_reachability(page, "#worldReturn")
        audit.expect("safe return", "#worldReturn is vertically and horizontally reachable before action",
                     is_reachable(return_reachability), return_reachability)
        page.locator("#worldReturn").click()
        safe_return = world_snapshot(page)
        safe_return_evidence = {
            "action": "DOM #worldReturn click",
            "storesBefore": before_return["stores"],
            "survivingInventory": before_return["expedition"]["inventory"],
            "survivingEquipment": before_return["expedition"]["equipment"],
            "storesAfter": safe_return["stores"],
            "status": safe_return["expedition"]["status"],
            "active": safe_return["active"],
            "safeBefore": safe_before,
            "position": safe_return["world"]["position"],
            "stateErrors": safe_return["stateErrors"],
        }
        audit.expect("safe return", "public safe return transfers surviving carried items exactly once",
                     safe_return["stores"] == expected_return_stores
                     and not safe_return["stateErrors"], safe_return_evidence)
        audit.expect("safe return", "public safe return ends in District at the persisted safe location",
                     safe_return["expedition"]["status"] == "returned"
                     and safe_return["active"] == "district"
                     and safe_return["world"]["position"] == safe_before, safe_return_evidence)

        # Responsive action coverage runs below in three fresh browser contexts.

        metrics = page.evaluate(
            """async (iterations) => {
                const raw = localStorage.redDenState;
                const encoder = new TextEncoder();
                const serializeMs = [];
                const parseMs = [];
                for (let i = 0; i < iterations; i++) {
                    let start = performance.now();
                    const serialized = JSON.stringify(State);
                    serializeMs.push(performance.now() - start);
                    start = performance.now();
                    const parsed = JSON.parse(raw);
                    parseMs.push(performance.now() - start);
                    if (!serialized.length || !parsed.meta) throw new Error('benchmark result invalid');
                }
                const summarize = values => {
                    const sorted = values.slice().sort((a, b) => a - b);
                    return {
                        samples: values.length,
                        totalMs: values.reduce((sum, value) => sum + value, 0),
                        averageMs: values.reduce((sum, value) => sum + value, 0) / values.length,
                        p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
                        maxMs: sorted[sorted.length - 1]
                    };
                };
                let originStorageEstimate = null;
                if (navigator.storage && navigator.storage.estimate) {
                    originStorageEstimate = await navigator.storage.estimate();
                }
                return {
                    saveBytes: encoder.encode(raw).byteLength,
                    importLimitBytes: 1024 * 1024,
                    serialize: summarize(serializeMs),
                    parse: summarize(parseMs),
                    originStorageEstimate: originStorageEstimate && {
                        usageBytes: originStorageEstimate.usage,
                        quotaBytes: originStorageEstimate.quota
                    },
                    stateErrors: StateGateway.validate(State)
                };
            }""",
            200,
        )
        estimate = metrics.get("originStorageEstimate") or {}
        quota = estimate.get("quotaBytes")
        metrics["estimatedOriginQuotaUtilization"] = metrics["saveBytes"] / quota if quota else None
        timing_values = [
            metrics[k][field]
            for k in ("serialize", "parse")
            for field in ("totalMs", "averageMs", "p95Ms", "maxMs")
        ]
        audit.expect("save metrics", "save remains below the 1 MiB import limit",
                     0 < metrics["saveBytes"] < IMPORT_LIMIT_BYTES
                     and metrics["importLimitBytes"] == IMPORT_LIMIT_BYTES and not metrics["stateErrors"], metrics)
        audit.expect("save metrics", "general origin-storage quota estimate has headroom for the localStorage save",
                     isinstance(quota, (int, float)) and quota > metrics["saveBytes"], metrics)
        audit.expect("save metrics", "serialize and parse timings contain 200 finite samples each",
                     metrics["serialize"]["samples"] == 200 and metrics["parse"]["samples"] == 200
                     and all(isinstance(value, (int, float)) and math.isfinite(value) and value >= 0
                             for value in timing_values), metrics)
        audit.evidence["metrics"] = metrics
        audit.evidence["route"] = route
        entrypoint = GAME_ROOT / "index.html"
        audit.evidence["provenance"] = {
            "seed": {"expected": SEED, "observed": setup["seed"]},
            "generatorVersion": {
                "expected": GENERATOR_VERSION,
                "runtimeRule": setup["generatorRuleVersion"],
                "observed": setup["generatorVersion"],
            },
            "generatedByFallback": setup["fallback"],
            "generationApi": "WorldService.loadOrGenerate",
            "runtimePath": {
                "servedRoot": str(GAME_ROOT.resolve()),
                "entrypoint": str(entrypoint.resolve()),
                "entrypointSha256": hashlib.sha256(entrypoint.read_bytes()).hexdigest(),
                **runtime_path,
            },
        }
        audit.evidence["seed"] = {
            "value": setup["seed"],
            "expectedValue": SEED,
            "generatorVersion": setup["generatorVersion"],
            "expectedGeneratorVersion": GENERATOR_VERSION,
            "generatedByFallback": setup["fallback"],
        }
        audit.evidence["journey"] = {
            "embark": embark_evidence,
            "movement": movement,
            "reload": after_reload,
            "landmark": {**landmark_evidence, "reachability": landmark_reachability},
            "safeReturn": {**safe_return_evidence, "reachability": return_reachability},
        }
        for journey_id, detail in (
            ("atomic-embark-dom", {"seed": embark["world"]["seed"]}),
            ("movement-and-visibility-dom", {"direction": movement["direction"]}),
            ("landmark-activation-dom", {
                "landmark": lantern_route["landmarkId"],
                "moves": len(lantern_route["directions"]),
                **({"replay": False} if landmark_evidence.get("replay") is False else {}),
            }),
            ("real-reload", {"active": after_reload["active"], "panels": after_reload["panels"]}),
            ("recoverable-progression-route", {"exists": route["exists"], "length": route["length"]}),
            ("safe-return-dom", {
                "status": safe_return["expedition"]["status"],
                "active": safe_return["active"],
            }),
            ("save-metrics", {"serializeSamples": metrics["serialize"]["samples"], "parseSamples": metrics["parse"]["samples"]}),
        ):
            audit.mark_journey(journey_id, detail)
        audit.health("main G2 journey")
    finally:
        context.close()


def test_isolated_viewports(audit: Audit, browser: Browser, url: str, base_url: str,
                            screenshots_dir: Path) -> None:
    """Prove vertical reachability and public actions in one fresh context per viewport."""
    screenshots_dir.mkdir(parents=True, exist_ok=True)
    viewport_evidence: dict[str, Any] = {}

    for width, height in VIEWPORTS:
        key = f"{width}x{height}"
        label = f"isolated viewport {key}"
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        audit.observe(page, label, base_url)
        try:
            load_page(page, url)
            setup = setup_isolated_world(page)
            audit.expect("isolated viewport setup", f"{key} deterministic World context is valid",
                         setup["generatedOk"] and setup["fallback"] is False
                         and setup["seed"] == SEED and setup["saveOk"]
                         and setup["travelOk"] and setup["active"] == "world"
                         and setup["encountersLoaded"] is True and not setup["stateErrors"], setup)

            embark_control = control_reachability(page, "#worldEmbark")
            fill_world_loadout(page, {"wine": 12, "cloth": 0, "coin": 0, "charm": 0})
            before_embark = world_snapshot(page)
            page.locator("#worldEmbark").click()
            page.locator("#worldExploration").wait_for(state="visible")
            after_embark = world_snapshot(page)
            embark_observed = (
                after_embark["expedition"]["status"] == "active"
                and after_embark["expedition"]["inventory"]["wine"] == 12
                and after_embark["stores"]["wine"] == before_embark["stores"]["wine"] - 12
            )
            audit.expect("isolated viewport action", f"{key} loadout and embark use a reachable DOM control",
                         is_reachable(embark_control) and embark_observed, {
                             "control": embark_control,
                             "status": after_embark["expedition"]["status"],
                             "wineCarried": after_embark["expedition"]["inventory"]["wine"],
                             "storeWineBefore": before_embark["stores"]["wine"],
                             "storeWineAfter": after_embark["stores"]["wine"],
                         })

            route = route_to_landmark(page, "lantern-house")
            if not route["directions"] or not route["passable"]:
                raise RuntimeError(f"{key} has no first passable movement")
            direction = route["directions"][0]
            move_selector = f"#world_move_{direction}"
            move_control = control_reachability(page, move_selector)
            before_move = world_snapshot(page)
            page.locator(move_selector).click()
            after_move = world_snapshot(page)
            before_position = before_move["world"]["position"]
            after_position = after_move["world"]["position"]
            manhattan = abs(after_position["x"] - before_position["x"]) + abs(
                after_position["y"] - before_position["y"]
            )
            wine_delta = before_move["expedition"]["inventory"]["wine"] - (
                after_move["expedition"]["inventory"]["wine"]
            )
            action_observed = (
                before_move["expedition"]["status"] == "active"
                and after_move["expedition"]["status"] == "active"
                and manhattan == 1 and wine_delta == 1
                and not after_move["stateErrors"]
            )
            audit.expect("isolated viewport action",
                         f"{key} passable DOM movement preserves active status, moves Manhattan +1, and consumes wine -1",
                         is_reachable(move_control) and route["passable"] and action_observed, {
                             "control": move_control,
                             "direction": direction,
                             "statusBefore": before_move["expedition"]["status"],
                             "statusAfter": after_move["expedition"]["status"],
                             "positionBefore": before_position,
                             "positionAfter": after_position,
                             "manhattanDelta": manhattan,
                             "wineBefore": before_move["expedition"]["inventory"]["wine"],
                             "wineAfter": after_move["expedition"]["inventory"]["wine"],
                             "wineDelta": wine_delta,
                         })

            landmark_control = control_reachability(page, "#worldLandmark")
            return_control = control_reachability(page, "#worldReturn")
            controls = {
                "worldEmbark": embark_control,
                "passableMovement": move_control,
                "worldLandmark": landmark_control,
                "worldReturn": return_control,
            }
            measurements_complete = all(
                measurement.get("exists")
                and all(name in measurement for name in (
                    "display", "visibility", "pointerEvents", "disabled", "disabledClass",
                    "viewportIntersection", "panelIntersection", "panel"
                ))
                and all(isinstance(measurement["panel"].get(name), int)
                        and measurement["panel"][name] >= 0
                        for name in ("clientWidth", "clientHeight", "scrollWidth", "scrollHeight"))
                for measurement in controls.values()
            )
            reachability_observed = (
                measurements_complete
                and is_reachable(landmark_control, require_enabled=False)
                and is_reachable(return_control)
            )
            audit.expect("isolated viewport reachability",
                         f"{key} measures panel dimensions and both-axis intersections for all public controls",
                         reachability_observed, controls)

            path = screenshots_dir / f"world-{key}.png"
            page.screenshot(path=str(path), full_page=True)
            png = analyze_png(path)
            try:
                screenshot = str(path.relative_to(GAME_ROOT)).replace("\\", "/")
            except ValueError:
                screenshot = str(path).replace("\\", "/")
            audit.expect("screenshot integrity", f"{key} screenshot is a non-trivial rendered PNG",
                         png["bytes"] >= MIN_SCREENSHOT_BYTES
                         and png["width"] == width and png["height"] >= height
                         and png["pixelCount"] == png["width"] * png["height"]
                         and png["uniqueColors"] >= MIN_SCREENSHOT_UNIQUE_COLORS
                         and png["colorEntropyBits"] >= MIN_SCREENSHOT_ENTROPY_BITS
                         and png["dominantColorRatio"] <= MAX_SCREENSHOT_DOMINANT_COLOR_RATIO,
                         {"screenshot": screenshot, **png})

            viewport_evidence[key] = {
                "isolatedContext": True,
                "interaction": "playwright-dom-click",
                "actionObserved": action_observed and embark_observed and reachability_observed,
                "reachabilityObserved": reachability_observed,
                "encounters": False,
                "viewport": {"width": width, "height": height},
                "panel": return_control["panel"],
                "controls": controls,
                "embark": {
                    "status": after_embark["expedition"]["status"],
                    "wine": after_embark["expedition"]["inventory"]["wine"],
                    "actionObserved": embark_observed,
                },
                "movement": {
                    "selector": move_selector,
                    "passable": route["passable"],
                    "statusBefore": before_move["expedition"]["status"],
                    "statusAfter": after_move["expedition"]["status"],
                    "manhattanDelta": manhattan,
                    "wineDelta": wine_delta,
                    "actionObserved": action_observed,
                },
                "screenshot": screenshot,
                **png,
            }
            audit.mark_journey(f"isolated-viewport-{key}", {
                "interaction": "playwright-dom-click",
                "actionObserved": action_observed and embark_observed and reachability_observed,
                "movement": move_selector,
            })
            audit.health(label)
        finally:
            context.close()

    audit.evidence["viewports"] = viewport_evidence
    audit.evidence["screenshotPolicy"] = {
        "minimumBytes": MIN_SCREENSHOT_BYTES,
        "minimumUniqueColors": MIN_SCREENSHOT_UNIQUE_COLORS,
        "minimumColorEntropyBits": MIN_SCREENSHOT_ENTROPY_BITS,
        "maximumDominantColorRatio": MAX_SCREENSHOT_DOMINANT_COLOR_RATIO,
        "dimensions": "decoded full-page PNG width equals viewport width and height is at least viewport height",
    }


def test_wine_insufficient(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    """Exercise wine exhaustion through public controls in a fresh browser context."""
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    label = "isolated wine-insufficient journey"
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup = page.evaluate(
            """(seed) => {
                const generated = WorldService.loadOrGenerate(
                    null, seed, WorldService.Rules.GENERATOR_VERSION, WorldService.Rules);
                const district = DistrictEconomy.normalize({}, Engine.now());
                district.population = 12;
                district.capacity = 12;
                district.unlocks.expedition = true;
                district.buildings['road-office'] = 1;
                $SM.set('district', district, true);
                $SM.set('features.location.district', true, true);
                $SM.set('game.buildings["district gate"]', 1, true);
                $SM.setM('stores', { wine: 10, cloth: 0, coin: 0, charm: 0 }, true);
                $SM.set('world', generated.world, true);
                const saved = Engine.saveGame();
                const districtInitialized = District.init();
                const worldInitialized = World.init();
                const travel = GameCoordinator.travelTo('world');
                return {
                    generatedOk: generated.ok,
                    fallback: generated.world.generatedByFallback,
                    seed: generated.world.seed,
                    saveOk: saved.ok,
                    districtInitialized,
                    worldInitialized,
                    travelOk: travel.ok,
                    active: Engine.activeModule.id,
                    encountersLoaded: typeof window.EncounterService !== 'undefined' ||
                        !!document.querySelector('script[src*="encounters"]'),
                    stateErrors: StateGateway.validate(State)
                };
            }""",
            SEED,
        )
        audit.expect("wine-insufficient setup", "isolated deterministic World setup is valid",
                     setup["generatedOk"] and setup["fallback"] is False
                     and setup["seed"] == SEED and setup["saveOk"]
                     and setup["travelOk"] and setup["active"] == "world"
                     and setup["encountersLoaded"] is True
                     and not setup["stateErrors"], setup)

        fill_world_loadout(page, {"wine": 1, "cloth": 0, "coin": 0, "charm": 0})
        page.locator("#worldEmbark").click()
        page.locator("#worldExploration").wait_for(state="visible")
        route = route_to_landmark(page, "lantern-house")
        if len(route["directions"]) < 2:
            raise RuntimeError("wine-insufficient route does not expose two passable moves")

        page.locator(f"#world_move_{route['directions'][0]}").click()
        before_rejection = world_snapshot(page)
        expected_notification = "the last measure of wine is gone."
        page.locator(f"#world_move_{route['directions'][1]}").click()
        notification = page.locator(".notification").filter(has_text=expected_notification).first
        notification.wait_for(state="visible")
        observed_notification = notification.text_content()
        after_rejection = world_snapshot(page)

        state_exact = after_rejection["stateRaw"] == before_rejection["stateRaw"]
        save_exact = after_rejection["saveRaw"] == before_rejection["saveRaw"]
        diagnostics = {
            "actions": [
                "DOM #worldEmbark click with 1 wine",
                f"DOM #world_move_{route['directions'][0]} click",
                f"DOM #world_move_{route['directions'][1]} click",
            ],
            "route": route,
            "notificationExpected": expected_notification,
            "notificationObserved": observed_notification,
            "stateByteExact": state_exact,
            "saveByteExact": save_exact,
            "stateBytes": len(before_rejection["stateRaw"].encode("utf-8")),
            "saveBytes": len(before_rejection["saveRaw"].encode("utf-8")),
            "stateSha256Before": hashlib.sha256(before_rejection["stateRaw"].encode("utf-8")).hexdigest(),
            "stateSha256After": hashlib.sha256(after_rejection["stateRaw"].encode("utf-8")).hexdigest(),
            "saveSha256Before": hashlib.sha256(before_rejection["saveRaw"].encode("utf-8")).hexdigest(),
            "saveSha256After": hashlib.sha256(after_rejection["saveRaw"].encode("utf-8")).hexdigest(),
            "positionBefore": before_rejection["world"]["position"],
            "positionAfter": after_rejection["world"]["position"],
            "wineBefore": before_rejection["expedition"]["inventory"]["wine"],
            "wineAfter": after_rejection["expedition"]["inventory"]["wine"],
            "stateErrorsBefore": before_rejection["stateErrors"],
            "stateErrorsAfter": after_rejection["stateErrors"],
        }
        audit.expect("wine-insufficient", "second passable DOM movement reports the exact notification",
                     observed_notification == expected_notification, diagnostics)
        audit.expect("wine-insufficient", "rejected movement preserves State and save byte-for-byte",
                     state_exact and save_exact
                     and diagnostics["positionBefore"] == diagnostics["positionAfter"]
                     and diagnostics["wineBefore"] == 0 and diagnostics["wineAfter"] == 0
                     and not diagnostics["stateErrorsBefore"] and not diagnostics["stateErrorsAfter"], diagnostics)
        audit.evidence["wineInsufficient"] = diagnostics
        audit.mark_journey("wine-insufficient-dom", diagnostics["actions"])
        audit.health(label)
    finally:
        context.close()


def build_report(audit: Audit, command: str, error: str | None = None) -> dict[str, Any]:
    passed = sum(1 for item in audit.assertions if item["passed"])
    failed = len(audit.assertions) - passed
    blockers = [] if error is None else [error]
    if failed:
        blockers.extend(item["name"] for item in audit.assertions if not item["passed"])
    console_errors = sum(len(bucket["consoleErrors"]) for bucket in audit.runtime.values())
    runtime_errors = sum(
        len(bucket[key])
        for bucket in audit.runtime.values()
        for key in ("pageErrors", "requestFailures", "httpErrors")
    )
    external_requests = sum(len(bucket["externalRequests"]) for bucket in audit.runtime.values())

    journey = audit.evidence.get("journey", {})
    embark = journey.get("embark", {})
    movement = journey.get("movement", {})
    landmark = journey.get("landmark", {})
    safe_return = journey.get("safeReturn", {})
    wine = audit.evidence.get("wineInsufficient", {})

    def capability(name: str, action_observed: bool, evidence: Any) -> dict[str, Any]:
        return {
            "name": name,
            "interaction": "playwright-dom-click",
            "actionObserved": bool(action_observed),
            "evidence": evidence,
        }

    movement_before = movement.get("beforePosition", {})
    movement_after = movement.get("afterPosition", {})
    movement_before_inventory = movement.get("beforeInventory", {})
    movement_after_inventory = movement.get("afterInventory", {})
    movement_manhattan = (
        abs(movement_after.get("x", 0) - movement_before.get("x", 0))
        + abs(movement_after.get("y", 0) - movement_before.get("y", 0))
    )
    landmark_capability_evidence = {
        "action": landmark.get("action"),
        "landmarkStatus": landmark.get("landmarkStatus"),
        "reachability": landmark.get("reachability"),
        "revisit": landmark.get("revisit"),
    }
    if landmark.get("replay") is False:
        landmark_capability_evidence["replay"] = False

    capabilities = [
        capability("public-dom-embark",
                   embark.get("expedition", {}).get("status") == "active",
                   {"action": embark.get("action"), "status": embark.get("expedition", {}).get("status")}),
        capability("public-dom-movement",
                   movement_manhattan == 1
                   and movement_after_inventory.get("wine") == movement_before_inventory.get("wine", 0) - 1,
                   {"action": movement.get("action"), "manhattanDelta": movement_manhattan,
                    "wineBefore": movement_before_inventory.get("wine"),
                    "wineAfter": movement_after_inventory.get("wine")}),
        capability("public-dom-safe-landmark",
                   landmark.get("landmarkStatus") == "cleared"
                   and is_reachable(landmark.get("reachability", {}))
                   and landmark.get("replay") is False,
                   landmark_capability_evidence),
        capability("public-dom-safe-return",
                   safe_return.get("status") == "returned"
                   and is_reachable(safe_return.get("reachability", {})),
                   {"action": safe_return.get("action"), "status": safe_return.get("status"),
                    "reachability": safe_return.get("reachability")}),
        capability("wine-insufficient-public-byte-exact",
                   wine.get("stateByteExact") is True and wine.get("saveByteExact") is True
                   and wine.get("notificationObserved") == wine.get("notificationExpected"),
                   {"actions": wine.get("actions"), "stateByteExact": wine.get("stateByteExact"),
                    "saveByteExact": wine.get("saveByteExact"),
                    "notificationObserved": wine.get("notificationObserved")}),
    ]
    for width, height in VIEWPORTS:
        key = f"{width}x{height}"
        viewport = audit.evidence.get("viewports", {}).get(key, {})
        capabilities.append(capability(
            f"vertical-reachability-and-action-{key}",
            viewport.get("actionObserved") is True,
            {"isolatedContext": viewport.get("isolatedContext"),
             "viewport": viewport.get("viewport"), "panel": viewport.get("panel"),
             "controls": viewport.get("controls"), "movement": viewport.get("movement")},
        ))

    expected_capabilities = [
        "public-dom-embark",
        "public-dom-movement",
        "public-dom-safe-landmark",
        "public-dom-safe-return",
        "wine-insufficient-public-byte-exact",
        "vertical-reachability-and-action-360x640",
        "vertical-reachability-and-action-768x1024",
        "vertical-reachability-and-action-1366x768",
    ]
    capability_names = [item["name"] for item in capabilities]
    capabilities_unique = len(capability_names) == len(set(capability_names))
    capabilities_complete = capability_names == expected_capabilities
    capabilities_passed = sum(1 for item in capabilities if item["actionObserved"])
    capabilities_failed = len(capabilities) - capabilities_passed
    if not capabilities_unique:
        blockers.append("capability names are not unique")
    if not capabilities_complete:
        blockers.append("capability inventory does not match schema v2")
    if capabilities_failed:
        blockers.extend(item["name"] for item in capabilities if not item["actionObserved"])

    counts = {
        "assertions": len(audit.assertions),
        "passed": passed,
        "failed": failed,
        "blockers": len(blockers),
        "screenshots": len(audit.evidence.get("viewports", {})),
        "seeds": 1 if "seed" in audit.evidence else 0,
        "journeysExecuted": len(audit.journeys_executed),
        "capabilities": len(capabilities),
        "capabilitiesPassed": capabilities_passed,
        "capabilitiesFailed": capabilities_failed,
        "consoleErrors": console_errors,
        "runtimeErrors": runtime_errors,
        "externalRequests": external_requests,
    }
    reconciliation = {
        "assertions": counts["assertions"] == counts["passed"] + counts["failed"],
        "capabilities": counts["capabilities"] == (
            counts["capabilitiesPassed"] + counts["capabilitiesFailed"]
        ),
        "blockers": counts["blockers"] == len(blockers),
        "screenshots": counts["screenshots"] == len(VIEWPORTS),
        "capabilityNamesUnique": capabilities_unique,
        "capabilityInventoryComplete": capabilities_complete,
    }
    if not all(reconciliation.values()):
        blockers.append("report counts are not reconciled")
        counts["blockers"] = len(blockers)
        reconciliation["blockers"] = counts["blockers"] == len(blockers)

    return {
        "schema": "the-red-den/g2-browser-audit-v2",
        "status": "PASS" if failed == 0 and not blockers else "FAIL",
        "scope": "Expedition and World only",
        "encounters": False,
        "excludedClaims": {"defeat": False, "loot": False, "setpiece": False},
        "gateRecorded": False,
        "command": command,
        "counts": counts,
        "reconciliation": reconciliation,
        "capabilities": capabilities,
        "blockers": blockers,
        "journeysExecuted": audit.journeys_executed,
        "assertions": audit.assertions,
        "runtime": audit.runtime,
        "evidence": audit.evidence,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--screenshots", type=Path, default=DEFAULT_SCREENSHOTS)
    args = parser.parse_args()
    if Path.cwd().resolve() != GAME_ROOT:
        parser.error("run this command from the nsfw-game directory")

    report_path = args.report.resolve()
    screenshots_dir = args.screenshots.resolve()
    command = ".venv\\Scripts\\python.exe test\\verify_g2_browser.py"
    audit = Audit()
    error: str | None = None
    server = None
    thread = None

    try:
        server = create_server(port=0, root=GAME_ROOT)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base_url = f"http://127.0.0.1:{server.server_address[1]}"
        url = f"{base_url}/index.html"
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(headless=True)
            try:
                test_fixtures(audit, browser, url, base_url)
                run_main_journey(audit, browser, url, base_url, screenshots_dir)
                test_isolated_viewports(audit, browser, url, base_url, screenshots_dir)
                test_wine_insufficient(audit, browser, url, base_url)
            finally:
                browser.close()
    except Exception as exc:  # Always leave a machine-readable blocker.
        error = f"{type(exc).__name__}: {exc}"
        print(f"[ERROR] {error}", file=sys.stderr)
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()
        if thread is not None:
            thread.join(timeout=2)

    report = build_report(audit, command, error)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({
        "status": report["status"],
        "counts": report["counts"],
        "report": str(report_path),
        "screenshots": str(screenshots_dir),
        "gateRecorded": report["gateRecorded"],
    }, indent=2, ensure_ascii=False))
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
