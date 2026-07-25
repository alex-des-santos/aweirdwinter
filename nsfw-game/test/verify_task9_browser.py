#!/usr/bin/env python3
r"""Independent, auditable Playwright harness for Task 9 public integration.

Run from the standalone game root:
  .venv\Scripts\python.exe test\verify_task9_browser.py

The harness emits evidence only. It never reads, writes, or records a release gate.
"""

from __future__ import annotations

import argparse
from collections import Counter
import hashlib
import json
import math
import re
import struct
import sys
import threading
import zlib
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from playwright.sync_api import Browser, Page, sync_playwright

GAME_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_REPORT = Path(__file__).parent / "artifacts" / "task9-browser-report.json"
DEFAULT_SCREENSHOTS = Path(__file__).parent / "screenshots" / "task9"
SEEDS = {
    "encounter": "task9-browser-encounter-v1",
    "defeat": "task9-browser-defeat-v1",
    "loot": "task9-browser-full-loot-v1",
    "setpiece": "task9-browser-setpiece-v1",
    "landmarks": "task9-browser-landmarks-v1",
    "provenance": "task9-browser-provenance-v1",
    "responsive": "task9-browser-responsive-v1",
}
VIEWPORTS = ((360, 640), (768, 1024), (1366, 768))
MAX_COMBAT_ACTIONS = 12
MAX_FLIGHT_COUNTERS = 100
MIN_SCREENSHOT_BYTES = 4096
MIN_SCREENSHOT_COLORS = 16

JOURNEY_REQUIREMENTS = {
    "encounter-visible-resolutions": [
        "6.1", "6.2", "6.9", "6.10", "6.11", "12.1", "12.10",
    ],
    "social-resolution": ["6.2", "6.5", "6.10", "6.11"],
    "flight-resolution": ["6.2", "6.6", "6.10", "6.11", "12.7"],
    "fight-victory-automatic-cadence-loot-once": [
        "6.3", "6.4", "6.5", "6.7", "6.8", "6.12", "6.13", "6.14", "6.15",
        "6.16", "6.17", "12.7",
    ],
    "automatic-defeat-no-safe-return": ["6.7", "6.12", "6.13", "6.17"],
    "full-loot-public-preview-discard-claim": [
        "4.10", "4.11", "4.12", "5.6", "5.8", "5.9", "6.7", "6.12", "6.17", "12.7",
    ],
    "three-visible-encounter-tiers": ["6.1", "6.9"],
    "six-public-landmark-types": [
        "7.1", "7.2", "7.3", "7.4", "7.6", "7.7", "7.8", "7.9", "7.10", "7.11",
        "7.12", "7.13",
    ],
    "one-shot-setpiece-paid-reload-complete-revisit": [
        "7.1", "7.2", "7.3", "7.4", "7.5", "7.6", "7.7", "7.9",
    ],
    "repeatable-full-loom-narrative-reload-complete-cooldown-revisit": [
        "7.3", "7.4", "7.5", "7.6", "7.8", "7.9",
    ],
    "quiet-hospital-to-red-gate-public-provenance": [
        "7.10", "7.11", "7.12", "7.13", "12.7",
    ],
    "responsive-setpiece-360x640": [
        "2.4", "9.9", "9.10", "9.11", "9.12", "12.10", "12.11",
    ],
    "responsive-setpiece-768x1024": [
        "2.4", "9.9", "9.10", "9.11", "9.12", "12.10", "12.11",
    ],
    "responsive-setpiece-1366x768": [
        "2.4", "9.9", "9.10", "9.11", "9.12", "12.10", "12.11",
    ],
}

SECTION_JOURNEYS = {
    "encounter": ["encounter-visible-resolutions"],
    "combat": ["fight-victory-automatic-cadence-loot-once"],
    "defeat": ["automatic-defeat-no-safe-return"],
    "loot-full": ["full-loot-public-preview-discard-claim"],
    "social": ["social-resolution"],
    "flight": ["flight-resolution"],
    "tiers": ["three-visible-encounter-tiers"],
    "landmarks": ["six-public-landmark-types"],
    "reload": ["six-public-landmark-types"],
    "provenance": ["quiet-hospital-to-red-gate-public-provenance"],
}


def journey_for_label(label: str) -> str:
    exact = {
        "encounter presentation": "encounter-visible-resolutions",
        "public social resolution": "social-resolution",
        "public deterministic flight search": "flight-resolution",
        "public deterministic flight": "flight-resolution",
        "fight victory automatic attack heal cooldown loot-once":
            "fight-victory-automatic-cadence-loot-once",
        "automatic combat defeat": "automatic-defeat-no-safe-return",
        "full-capacity atomic discard and claim": "full-loot-public-preview-discard-claim",
        "one-shot setpiece reload and paid choice":
            "one-shot-setpiece-paid-reload-complete-revisit",
        "repeatable full Loom narrative escape":
            "repeatable-full-loom-narrative-reload-complete-cooldown-revisit",
        "Quiet Hospital to Red Gate public provenance":
            "quiet-hospital-to-red-gate-public-provenance",
    }
    if label in exact:
        return exact[label]
    if label.startswith("repeatable full Loom narrative escape"):
        return "repeatable-full-loom-narrative-reload-complete-cooldown-revisit"
    if label.startswith("visible encounter tier "):
        return "three-visible-encounter-tiers"
    if label.startswith("public landmark "):
        return "six-public-landmark-types"
    if label.startswith("isolated responsive viewport "):
        return "responsive-setpiece-" + label.rsplit(" ", 1)[-1]
    raise ValueError(f"unmapped browser journey label: {label}")


def semantic_assertion_id(section: str, name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", f"{section}-{name}".lower()).strip("-")
    return "browser." + slug.replace("-", ".", 1)


def detail_type(value: Any) -> str:
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float) and math.isfinite(value):
        return "number"
    if isinstance(value, str) and value.strip():
        return "string"
    if isinstance(value, dict) and value:
        return "object"
    if isinstance(value, list) and value:
        return "array"
    raise ValueError("browser assertion/journey detail must be non-empty and typed")

sys.path.insert(0, str(GAME_ROOT / "tools"))
from static_server import create_server  # noqa: E402


class Audit:
    def __init__(self) -> None:
        self.assertions: list[dict[str, Any]] = []
        self.runtime: dict[str, dict[str, list[Any]]] = {}
        self.journeys: list[dict[str, Any]] = []
        self.section_journeys: dict[str, list[str]] = {}
        self.evidence: dict[str, Any] = {
            "setupPolicy": {
                "evaluateAllowedFor": [
                    "declared deterministic validated fixture setup",
                    "read-only snapshots, service previews, and DOM/layout queries",
                    "public ExpeditionController facade actions",
                    "expiring the Loom cooldown as a declared fixture after proving persistence",
                ],
                "directDomainMutationAllowlist": ["setup_world", "expire_loom_cooldown_fixture"],
                "domainActions": "Playwright DOM interactions or explicitly named public facades after fixture setup",
                "directDomainMutationAfterFixture": "forbidden outside the declared allowlist",
                "randomness": "EncounterService deterministic seed/counter selection; bounded read-only flight search",
                "boundedLoops": {"combatActions": MAX_COMBAT_ACTIONS, "flightCounters": MAX_FLIGHT_COUNTERS},
            },
            "fixtures": [],
        }

    def bind_section(self, section: str, journey_id: str) -> None:
        if journey_id not in JOURNEY_REQUIREMENTS:
            raise ValueError(f"unknown browser journey: {journey_id}")
        self.section_journeys[section] = [journey_id]

    def assertion_journeys(self, section: str, name: str) -> list[str]:
        if section in self.section_journeys:
            return list(self.section_journeys[section])
        if section in SECTION_JOURNEYS:
            return list(SECTION_JOURNEYS[section])
        if section == "runtime":
            return [journey_for_label(name.split(" has zero ", 1)[0])]
        if section == "fixture":
            label = name.split(" cooldown-expiry fixture", 1)[0]
            label = label.split(" fixture is", 1)[0]
            return [journey_for_label(label)]
        if section in {"responsive", "screenshots"}:
            for width, height in VIEWPORTS:
                key = f"{width}x{height}"
                if key in name:
                    return [f"responsive-setpiece-{key}"]
        raise ValueError(f"browser assertion has no journey contract: {section}: {name}")

    def expect(self, section: str, name: str, condition: bool, detail: Any = None) -> None:
        journeys = self.assertion_journeys(section, name)
        requirements: list[str] = []
        for journey_id in journeys:
            for requirement in JOURNEY_REQUIREMENTS[journey_id]:
                if requirement not in requirements:
                    requirements.append(requirement)
        assertion_id = semantic_assertion_id(section, name)
        if any(item["id"] == assertion_id for item in self.assertions):
            raise ValueError(f"duplicate semantic browser assertion id: {assertion_id}")
        item = {
            "id": assertion_id,
            "section": section,
            "name": name,
            "passed": bool(condition),
            "requirements": requirements,
            "journeys": journeys,
            "detailType": detail_type(detail),
            "detail": detail,
        }
        self.assertions.append(item)
        print(f"[{'PASS' if condition else 'FAIL'}] {section}: {name}")

    def journey(self, journey_id: str, detail: Any) -> None:
        if journey_id not in JOURNEY_REQUIREMENTS:
            raise ValueError(f"unknown browser journey: {journey_id}")
        if any(item["id"] == journey_id for item in self.journeys):
            raise ValueError(f"duplicate browser journey: {journey_id}")
        self.journeys.append({
            "id": journey_id,
            "requirements": list(JOURNEY_REQUIREMENTS[journey_id]),
            "detailType": detail_type(detail),
            "detail": detail,
        })

    def observe(self, page: Page, label: str, base_url: str) -> None:
        journey_id = journey_for_label(label)
        bucket = self.runtime.setdefault(journey_id, {
            "consoleErrors": [], "pageErrors": [], "requestFailures": [],
            "httpErrors": [], "externalRequests": [],
        })
        origin = urlsplit(base_url).netloc
        page.on("console", lambda msg: bucket["consoleErrors"].append(
            {"label": label, "message": msg.text}) if msg.type == "error" else None)
        page.on("pageerror", lambda error: bucket["pageErrors"].append(
            {"label": label, "error": str(error)}))
        page.on("requestfailed", lambda req: bucket["requestFailures"].append(
            {"label": label, "url": req.url, "error": req.failure or "request failed"}))
        page.on("response", lambda response: bucket["httpErrors"].append(
            {"label": label, "url": response.url, "status": response.status})
                if response.status >= 400 else None)
        page.on("request", lambda request: bucket["externalRequests"].append(
            {"label": label, "url": request.url})
                if urlsplit(request.url).scheme not in {"data", "blob"}
                and urlsplit(request.url).netloc != origin else None)

    def health(self, label: str) -> None:
        journey_id = journey_for_label(label)
        bucket = self.runtime[journey_id]
        for key, title in (
            ("consoleErrors", "console errors"), ("pageErrors", "page errors"),
            ("requestFailures", "failed requests"), ("httpErrors", "HTTP errors"),
            ("externalRequests", "external requests"),
        ):
            detail = {"telemetry": key, "count": len(bucket[key]), "events": bucket[key]}
            self.expect("runtime", f"{label} has zero {title}", not bucket[key], detail)


def clone_json(value: Any) -> Any:
    return json.loads(json.dumps(value))


def load_page(page: Page, url: str) -> None:
    response = page.goto(url, wait_until="networkidle")
    if response is None or response.status != 200:
        raise RuntimeError(f"navigation failed: {response.status if response else 'no response'}")
    page.wait_for_function("window.Engine && Engine._initialized === true")
    if page.locator("#splashBegin").count() and page.locator("#splash").is_visible():
        page.locator("#splashBegin").click()
        page.wait_for_timeout(75)


def reopen_world(page: Page) -> None:
    page.reload(wait_until="networkidle")
    page.wait_for_function("window.Engine && Engine._initialized === true")
    if page.locator("#splashBegin").count() and page.locator("#splash").is_visible():
        page.locator("#splashBegin").click()
        page.wait_for_timeout(75)
    page.locator("#location_world").click()
    page.locator("#worldPanel").wait_for(state="visible")


def snapshot(page: Page) -> dict[str, Any]:
    return page.evaluate(
        """() => ({
            world: JSON.parse(JSON.stringify($SM.get('world') || {})),
            expedition: World.expedition(),
            stores: JSON.parse(JSON.stringify($SM.get('stores') || {})),
            active: Engine.activeModule && Engine.activeModule.id,
            stateErrors: StateGateway.validate(State),
            save: JSON.parse(localStorage.redDenState),
            visible: {
                encounter: $('#worldEncounter').is(':visible'),
                combat: $('#worldCombat').is(':visible'),
                setpiece: $('#worldSetpiece').is(':visible'),
                exploration: $('#worldExploration').is(':visible')
            }
        })"""
    )


def setup_world(
    audit: Audit,
    page: Page,
    *,
    label: str,
    seed: str,
    inventory: dict[str, int] | None = None,
    capacity: int = 40,
    encounter: dict[str, Any] | None = None,
    landmark: str | None = None,
) -> dict[str, Any]:
    """Create and validate a deterministic fixture; no user-domain outcome is invoked here."""
    config = {
        "seed": seed,
        "inventory": inventory or {"wine": 12, "coin": 10, "cloth": 5, "charm": 5},
        "capacity": capacity,
        "encounter": encounter,
        "landmark": landmark,
    }
    result = page.evaluate(
        """(config) => {
            const generated = WorldService.loadOrGenerate(
                null, config.seed, WorldService.Rules.GENERATOR_VERSION, WorldService.Rules);
            const district = DistrictEconomy.normalize({}, Engine.now());
            district.population = 12;
            district.capacity = 12;
            district.unlocks.expedition = true;
            district.buildings['road-office'] = 1;
            const expedition = ExpeditionService.normalize({
                status: 'active', inventory: config.inventory, equipment: [],
                capacity: config.capacity, health: 10, maxHealth: 10,
                safeReturnPoint: generated.world.home, startedAt: 0
            });
            const world = generated.world;
            const ordered = WorldService.LandmarkDefinitions.map(item => item.id);
            if (config.landmark) {
                const targetIndex = ordered.indexOf(config.landmark);
                if (targetIndex < 0) throw new Error('unknown landmark fixture: ' + config.landmark);
                const setpieces = SetpieceService.createInitialState(config.inventory).setpieces;
                ordered.slice(0, targetIndex).forEach((id, index) => {
                    const mark = world.landmarks[id];
                    const definition = SetpieceService.getDefinition(id);
                    const completedAt = index + 1;
                    mark.status = 'cleared';
                    mark.completedAt = completedAt;
                    if (!world.visitedLandmarks.includes(id)) world.visitedLandmarks.push(id);
                    if (!world.clearedLandmarks.includes(id)) world.clearedLandmarks.push(id);
                    setpieces.completions[id] = {
                        count: 1, lastCompletedAt: definition && definition.repeatable ? 0 : completedAt
                    };
                    if (definition && definition.oneShot) {
                        setpieces.completed[id] = true;
                        setpieces.completedAt[id] = completedAt;
                    }
                });
                if (ordered.slice(0, targetIndex).includes('quiet-hospital')) {
                    setpieces.flags['sickness-revealed'] = true;
                    setpieces.unlocks['red-gate'] = true;
                }
                world.setpieces = setpieces;
                world.position = JSON.parse(JSON.stringify(world.landmarks[config.landmark].coordinate));
            }
            let selected = null;
            if (config.encounter) {
                selected = EncounterService.select({
                    seed: world.seed, scope: 'world', tier: config.encounter.tier,
                    biome: config.encounter.biome, counter: config.encounter.counter,
                    trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: true },
                    expedition
                });
                if (!selected.ok) throw new Error('encounter fixture rejected: ' + selected.reason);
                selected.encounter.counter = selected.counter;
                selected.encounter.selectionKey = selected.selectionKey;
                selected.encounter.status = 'offered';
                world.activeEncounter = selected.encounter;
                world.encounterCounter = selected.nextCounter;
            }
            $SM.set('district', district, true);
            $SM.set('features.location.district', true, true);
            $SM.set('game.buildings["district gate"]', 1, true);
            $SM.setM('stores', { wine: 100, coin: 100, cloth: 100, charm: 100 }, true);
            $SM.set('expedition', expedition, true);
            $SM.set('world', world, true);
            const save = Engine.saveGame();
            District.init();
            World.init();
            const travel = GameCoordinator.travelTo('world');
            World.render();
            return {
                generatedOk: generated.ok,
                generatedByFallback: generated.world.generatedByFallback,
                seed: generated.world.seed,
                worldErrors: WorldService.validate(world),
                expeditionErrors: ExpeditionService.validate(expedition),
                stateErrors: StateGateway.validate(State),
                saveOk: save.ok,
                travelOk: travel.ok,
                active: Engine.activeModule.id,
                position: world.position,
                landmark: config.landmark,
                encounter: selected && {
                    id: selected.encounter.id, tier: selected.encounter.tier,
                    counter: selected.counter, selectionKey: selected.selectionKey
                },
                services: {
                    encounter: typeof EncounterService !== 'undefined',
                    combat: typeof CombatService !== 'undefined',
                    setpiece: typeof SetpieceService !== 'undefined'
                }
            };
        }""",
        config,
    )
    valid = (
        result["generatedOk"] and result["generatedByFallback"] is False
        and result["seed"] == seed and not result["worldErrors"]
        and not result["expeditionErrors"] and not result["stateErrors"]
        and result["saveOk"] and result["travelOk"] and result["active"] == "world"
        and all(result["services"].values())
    )
    audit.expect("fixture", f"{label} fixture is generated, validated, saved, and active", valid, result)
    audit.evidence["fixtures"].append({
        "label": label,
        "helper": "setup_world",
        "purpose": "declared deterministic validated setup only",
        "directDomainMutation": "allowlisted fixture setup",
        "positionedAtLandmark": landmark,
        "encounter": encounter,
        "validation": result,
    })
    return result


def find_successful_flight(page: Page) -> dict[str, Any]:
    """Read-only deterministic search; setup_world installs the selected fixture separately."""
    return page.evaluate(
        """(limit) => {
            const world = World.worldState();
            const expedition = World.expedition();
            for (let counter = 0; counter < limit; counter += 1) {
                const selected = EncounterService.select({
                    seed: world.seed, scope: 'world', tier: 1, biome: 'outskirts', counter,
                    trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: true },
                    expedition
                });
                if (!selected.ok) continue;
                const preview = EncounterService.resolveNonCombat(
                    selected.encounter, 'flight', expedition, { seed: world.seed, counter });
                if (preview.ok && preview.escaped) {
                    return { found: true, counter, id: selected.encounter.id,
                        roll: preview.roll, probability: preview.probability, selectionKey: selected.selectionKey };
                }
            }
            return { found: false, limit };
        }""",
        MAX_FLIGHT_COUNTERS,
    )


def wait_combat_button(page: Page, prefix: str) -> Any:
    button = page.locator("#worldCombat button").filter(has_text=re.compile(rf"^{re.escape(prefix)}")).first
    page.wait_for_function(
        """(prefix) => Array.from(document.querySelectorAll('#worldCombat button'))
            .some(button => button.textContent.trim().startsWith(prefix) && !button.disabled)""",
        arg=prefix,
        timeout=5000,
    )
    return button


def wait_for_automatic_enemy_action(page: Page, previous_nonce: int) -> dict[str, Any]:
    """Observe one scheduled enemy action without invoking a combat domain method."""
    page.wait_for_function(
        """(nonce) => {
            const expedition = World.expedition();
            const world = World.worldState();
            const combat = world && world.activeCombat;
            return expedition.status !== 'active' || !combat || combat.commandNonce > nonce;
        }""",
        arg=previous_nonce,
        timeout=5000,
    )
    return snapshot(page)


def win_by_public_strikes(page: Page) -> int:
    actions = 0
    while actions < MAX_COMBAT_ACTIONS:
        state = snapshot(page)
        if not state["world"].get("activeCombat"):
            return actions
        combat = state["world"]["activeCombat"]
        if combat.get("phase") != "ACTIVE":
            return actions
        wait_combat_button(page, "strike").click()
        actions += 1
    raise RuntimeError(f"combat did not terminate in {MAX_COMBAT_ACTIONS} public strikes")


def test_encounter_presentation(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    label = "encounter presentation"
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=label, seed=SEEDS["encounter"],
                    encounter={"tier": 1, "biome": "outskirts", "counter": 0})
        panel = page.locator("#worldEncounter")
        panel.wait_for(state="visible")
        evidence = page.evaluate(
            """() => ({
                text: document.querySelector('#worldEncounter').innerText,
                resolutions: Array.from(document.querySelectorAll('#worldEncounter [data-resolution]')).map(button => ({
                    type: button.dataset.resolution, label: button.textContent.trim(), disabled: button.disabled,
                    card: button.closest('.worldChoiceCard').innerText
                })),
                encounter: JSON.parse(JSON.stringify(World.worldState().activeEncounter))
            })"""
        )
        types = [item["type"] for item in evidence["resolutions"]]
        transparent = all("cost:" in item["card"] and "consequence:" in item["card"] for item in evidence["resolutions"])
        audit.expect("encounter", "visible encounter offers fight, flee, and social", types == ["fight", "flight", "social"], evidence)
        audit.expect("encounter", "every visible resolution publishes eligibility, cost, and consequence", transparent, evidence)
        audit.journey("encounter-visible-resolutions", {"interaction": "DOM inspection", "types": types})
        audit.evidence["encounterPresentation"] = evidence
        audit.health(label)
    finally:
        context.close()


def test_fight_victory(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    label = "fight victory automatic attack heal cooldown loot-once"
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=label, seed=SEEDS["encounter"],
                    encounter={"tier": 1, "biome": "outskirts", "counter": 1})
        before = snapshot(page)
        expected_reward = page.evaluate(
            "() => EncounterService.canonicalReward(World.worldState().activeEncounter)"
        )
        page.locator('[data-resolution="fight"]').click()
        page.locator("#worldCombat").wait_for(state="visible")
        started = snapshot(page)
        hp_text = page.locator("#worldCombat .worldCombatHp").inner_text()
        cadence_text = page.locator("#worldCombat .worldEnemyCadence").inner_text()
        manual_attack_buttons = page.locator("#worldCombat button").filter(
            has_text=re.compile(r"^face enemy attack")
        ).count()
        combat = started["world"]["activeCombat"]
        audit.expect("combat", "fight starts with visible HP and one persisted automatic enemy deadline",
                     combat["playerHp"] > 0 and combat["enemyHp"] > 0 and "HP" in hp_text
                     and combat["cooldownUntil"]["enemy"] > 0
                     and "enemy attack in" in cadence_text and manual_attack_buttons == 0,
                     {"action": "DOM fight click", "hpText": hp_text, "cadence": cadence_text,
                      "manualAttackButtons": manual_attack_buttons, "combat": combat})

        player_before = combat["playerHp"]
        cloth_before = started["expedition"]["inventory"]["cloth"]
        after_attack = wait_for_automatic_enemy_action(page, combat["commandNonce"])
        attacked = after_attack["world"]["activeCombat"]
        wait_combat_button(page, "heal (").click()
        after_heal = snapshot(page)
        heal_label = page.locator("#worldCombat button").filter(has_text=re.compile(r"^heal \(")).first.inner_text()
        audit.expect("combat", "scheduled enemy attack lowers HP and public heal consumes one cloth",
                     attacked["commandNonce"] == combat["commandNonce"] + 1
                     and attacked["playerHp"] < player_before
                     and attacked["cooldownUntil"]["enemy"] > combat["cooldownUntil"]["enemy"]
                     and after_heal["world"]["activeCombat"]["playerHp"] > attacked["playerHp"]
                     and after_heal["expedition"]["inventory"]["cloth"] == cloth_before - 1,
                     {"attackAction": "automatic persisted timer", "healAction": "DOM heal click",
                      "beforeHp": player_before, "attackedHp": attacked["playerHp"],
                      "healedHp": after_heal["world"]["activeCombat"]["playerHp"],
                      "healLabel": heal_label})

        wait_combat_button(page, "strike").click()
        cooldown_text = page.locator("#worldCombat button").filter(has_text=re.compile(r"^strike")).first.inner_text()
        cooldown_disabled = page.locator("#worldCombat button").filter(has_text=re.compile(r"^strike")).first.is_disabled()
        audit.expect("combat", "public strike applies damage and exposes a visible disabled cooldown",
                     "ms" in cooldown_text and cooldown_disabled,
                     {"action": "DOM strike click", "label": cooldown_text, "disabled": cooldown_disabled})

        further_actions = win_by_public_strikes(page)
        won = snapshot(page)
        reward_applied = won["expedition"]["inventory"]["coin"] == (
            before["expedition"]["inventory"]["coin"] + expected_reward.get("coin", 0))
        audit.expect("combat", "bounded public strikes win and apply canonical loot exactly once",
                     not won["world"].get("activeCombat") and not won["world"].get("activeEncounter")
                     and won["world"]["combatResolution"]["rewardStatus"] == "applied" and reward_applied,
                     {"actions": 1 + further_actions, "expectedReward": expected_reward,
                      "coinBefore": before["expedition"]["inventory"]["coin"],
                      "coinAfter": won["expedition"]["inventory"]["coin"],
                      "resolution": won["world"]["combatResolution"]})
        page.wait_for_timeout(100)
        stable = snapshot(page)
        audit.expect("combat", "victory remains terminal and loot is not duplicated after render timers",
                     stable["expedition"] == won["expedition"] and stable["world"].get("activeCombat") is None
                     and stable["world"]["combatResolution"]["rewardStatus"] == "applied",
                     {"inventoryAfterVictory": won["expedition"]["inventory"],
                      "inventoryAfterSettling": stable["expedition"]["inventory"]})
        audit.journey("fight-victory-automatic-cadence-loot-once", {
            "interaction": "DOM clicks plus automatic timer observation",
            "automaticEnemyActionsObserved": 1, "strikeClicks": 1 + further_actions})
        audit.evidence["fightVictory"] = {
            "hpText": hp_text, "cadenceLabel": cadence_text, "cooldownLabel": cooldown_text,
            "expectedReward": expected_reward, "before": before["expedition"], "after": won["expedition"],
        }
        audit.health(label)
    finally:
        context.close()


def test_defeat(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    label = "automatic combat defeat"
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=label, seed=SEEDS["defeat"],
                    inventory={"wine": 7, "coin": 6, "cloth": 2, "charm": 1},
                    encounter={"tier": 3, "biome": "gate", "counter": 0})
        before = snapshot(page)
        page.locator('[data-resolution="fight"]').click()
        page.locator("#worldCombat").wait_for(state="visible")
        current = snapshot(page)
        cadence_text = page.locator("#worldCombat .worldEnemyCadence").inner_text()
        manual_attack_buttons = page.locator("#worldCombat button").filter(
            has_text=re.compile(r"^face enemy attack")
        ).count()
        attacks = 0
        while attacks < MAX_COMBAT_ACTIONS and current["expedition"]["status"] == "active":
            combat = current["world"].get("activeCombat")
            if not combat:
                break
            current = wait_for_automatic_enemy_action(page, combat["commandNonce"])
            attacks += 1
        if attacks >= MAX_COMBAT_ACTIONS and current["expedition"]["status"] == "active":
            raise RuntimeError("automatic defeat did not terminate within the bounded enemy actions")
        defeated = snapshot(page)
        empty = defeated["expedition"]["inventory"]
        audit.expect("defeat", "automatic cadence defeats the idle expedition and returns to District safe point",
                     attacks > 0 and manual_attack_buttons == 0 and "enemy attack in" in cadence_text
                     and defeated["expedition"]["status"] == "defeated"
                     and defeated["expedition"]["health"] == 0
                     and defeated["active"] == "district"
                     and defeated["world"]["position"] == before["expedition"]["safeReturnPoint"],
                     {"automaticActions": attacks, "cadence": cadence_text,
                      "manualAttackButtons": manual_attack_buttons, "active": defeated["active"],
                      "position": defeated["world"]["position"],
                      "safeReturnPoint": before["expedition"]["safeReturnPoint"]})
        audit.expect("defeat", "defeat loses cargo and is explicitly not a safe return",
                     all(value == 0 for value in empty.values())
                     and defeated["expedition"]["returnReason"] == "defeat"
                     and defeated["expedition"]["status"] != "returned"
                     and defeated["stores"] == before["stores"]
                     and defeated["world"]["combatResolution"]["rewardStatus"] == "defeat",
                     {"cargoBefore": before["expedition"]["inventory"], "cargoAfter": empty,
                      "storesBefore": before["stores"], "storesAfter": defeated["stores"],
                      "returnReason": defeated["expedition"]["returnReason"]})
        audit.journey("automatic-defeat-no-safe-return", {
            "interaction": "automatic timer observation; no combat action clicks",
            "automaticEnemyActions": attacks})
        audit.evidence["defeat"] = {
            "before": before["expedition"], "after": defeated["expedition"],
            "automaticEnemyActions": attacks,
        }
        audit.health(label)
    finally:
        context.close()


def test_full_loot(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    label = "full-capacity atomic discard and claim"
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=label, seed=SEEDS["loot"],
                    inventory={"wine": 1, "coin": 0, "cloth": 0, "charm": 0}, capacity=1,
                    encounter={"tier": 1, "biome": "outskirts", "counter": 0})
        before = snapshot(page)
        page.locator('[data-resolution="fight"]').click()
        strike_clicks = win_by_public_strikes(page)
        pending = snapshot(page)
        warning = page.locator("#worldCombat .worldBlocked").inner_text()
        preview_before = snapshot(page)
        public_preview = page.evaluate("() => ExpeditionController.previewPendingLoot()")
        preview_after = snapshot(page)
        audit.expect("loot-full", "public preview proves integral pending reward and is read-only",
                     public_preview["reason"] == "capacity-exceeded"
                     and public_preview["claimable"] is False
                     and public_preview["requiredFreeWeight"] > 0
                     and preview_after == preview_before,
                     {"facade": "ExpeditionController.previewPendingLoot", "preview": public_preview,
                      "stateUnchanged": preview_after == preview_before})
        audit.expect("loot-full", "capacity-full reward is visible and inventory remains byte-equivalent",
                     "integral reward pending" in warning
                     and pending["expedition"]["inventory"] == before["expedition"]["inventory"]
                     and pending["world"]["combatResolution"]["rewardStatus"] == "capacity-exceeded"
                     and pending["world"].get("pendingLoot", {}).get("coin", 0) > 0,
                     {"warning": warning, "inventoryBefore": before["expedition"]["inventory"],
                      "inventoryPending": pending["expedition"]["inventory"],
                      "pendingLoot": pending["world"].get("pendingLoot")})

        page.locator('[data-pending-discard="wine"]').fill("1")
        preview_text = page.locator("#worldPendingLootPreview").inner_text()
        claim_button_enabled = page.locator("#worldClaimPendingLoot").is_enabled()
        discard_preview = page.evaluate(
            "() => ExpeditionController.previewPendingLoot({ wine: 1 })"
        )
        audit.expect("loot-full", "discard preview publishes exact capacity math before claim",
                     discard_preview["ok"] is True and discard_preview["claimable"] is True
                     and discard_preview["discard"].get("wine") == 1
                     and "claim ready" in preview_text and claim_button_enabled,
                     {"facade": "ExpeditionController.previewPendingLoot", "preview": discard_preview,
                      "visiblePreview": preview_text, "claimButtonEnabled": claim_button_enabled})

        claimed = page.evaluate(
            "() => ExpeditionController.claimPendingLoot({ wine: 1 })"
        )
        resolved = snapshot(page)
        reward = pending["world"]["pendingLoot"]
        audit.expect("loot-full", "public facade atomically discards cargo and claims the full reward",
                     claimed["ok"] is True and claimed["discarded"].get("wine") == 1
                     and claimed["added"] == reward
                     and not resolved["world"].get("pendingLoot")
                     and not resolved["world"].get("activeCombat")
                     and not resolved["world"].get("activeEncounter")
                     and resolved["expedition"]["inventory"].get("wine") == 0
                     and resolved["expedition"]["inventory"].get("coin") == reward.get("coin")
                     and resolved["world"]["combatResolution"]["rewardStatus"] == "applied",
                     {"facade": "ExpeditionController.claimPendingLoot", "claim": claimed,
                      "inventoryAfter": resolved["expedition"]["inventory"],
                      "resolution": resolved["world"]["combatResolution"]})
        stable_before = snapshot(page)
        duplicate = page.evaluate(
            "() => ExpeditionController.claimPendingLoot({ wine: 1 })"
        )
        stable_after = snapshot(page)
        audit.expect("loot-full", "a repeated public claim is rejected without duplicating reward",
                     duplicate["ok"] is False and duplicate["reason"] == "no-pending-loot"
                     and stable_after == stable_before,
                     {"secondClaim": duplicate, "stateUnchanged": stable_after == stable_before})
        audit.journey("full-loot-public-preview-discard-claim", {
            "interaction": "DOM discard input plus ExpeditionController public facade",
            "strikeClicks": strike_clicks, "discard": {"wine": 1}})
        audit.evidence["fullLoot"] = {
            "warning": warning, "pending": pending["world"].get("pendingLoot"),
            "preview": public_preview, "discardPreview": discard_preview,
            "claim": {"added": claimed.get("added"), "discarded": claimed.get("discarded")},
            "resolution": resolved["world"]["combatResolution"],
        }
        audit.health(label)
    finally:
        context.close()


def test_social_and_flight(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    social_label = "public social resolution"
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, social_label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=social_label, seed=SEEDS["encounter"],
                    encounter={"tier": 1, "biome": "outskirts", "counter": 2})
        before = snapshot(page)
        social_view = page.evaluate(
            """() => EncounterService.availableResolutions(
                World.worldState().activeEncounter, World.expedition()).find(item => item.type === 'social')"""
        )
        page.locator('[data-resolution="social"]').click()
        after = snapshot(page)
        paid = all(after["expedition"]["inventory"][cost["resource"]] ==
                   before["expedition"]["inventory"][cost["resource"]] - cost["quantity"]
                   for cost in social_view["costs"])
        audit.expect("social", "public social resolution pays displayed cost and returns control to World",
                     paid and not after["world"].get("activeEncounter") and after["visible"]["exploration"],
                     {"action": "DOM social click", "costs": social_view["costs"],
                      "before": before["expedition"]["inventory"], "after": after["expedition"]["inventory"]})
        audit.journey("social-resolution", {"interaction": "DOM click", "costs": social_view["costs"]})
        audit.health(social_label)
    finally:
        context.close()

    flight_label = "public deterministic flight"
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, flight_label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=f"{flight_label} search", seed=SEEDS["encounter"])
        fixture = find_successful_flight(page)
        audit.expect("flight", "bounded read-only deterministic search finds a successful flight fixture",
                     fixture.get("found") is True and fixture["counter"] < MAX_FLIGHT_COUNTERS, fixture)
        if not fixture.get("found"):
            raise RuntimeError("no successful flight fixture found within the bounded search")
        installed = setup_world(
            audit, page, label=flight_label, seed=SEEDS["encounter"],
            encounter={"tier": 1, "biome": "outskirts", "counter": fixture["counter"]},
        )
        audit.expect("flight", "declared setup installs the read-only selected encounter",
                     installed["encounter"]["id"] == fixture["id"]
                     and installed["encounter"]["selectionKey"] == fixture["selectionKey"],
                     {"search": fixture, "installed": installed["encounter"]})
        page.locator('[data-resolution="flight"]').click()
        after = snapshot(page)
        audit.expect("flight", "public Flee succeeds without reward or combat and returns control to World",
                     not after["world"].get("activeEncounter") and not after["world"].get("activeCombat")
                     and after["expedition"]["status"] == "active" and after["visible"]["exploration"],
                     {"action": "DOM Flee click", "fixture": fixture, "status": after["expedition"]["status"]})
        audit.journey("flight-resolution", {"interaction": "DOM click", **fixture})
        audit.evidence["socialFlight"] = {"socialCost": social_view["costs"], "flight": fixture}
        audit.health(flight_label)
    finally:
        context.close()


def test_tiers(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    observed: list[dict[str, Any]] = []
    for tier, biome in ((1, "outskirts"), (2, "ruins"), (3, "gate")):
        label = f"visible encounter tier {tier}"
        context = browser.new_context(viewport={"width": 1366, "height": 768})
        page = context.new_page()
        audit.observe(page, label, base_url)
        try:
            load_page(page, url)
            setup_world(audit, page, label=label, seed=SEEDS["encounter"],
                        encounter={"tier": tier, "biome": biome, "counter": tier})
            page.locator("#worldEncounter").wait_for(state="visible")
            entry = page.evaluate(
                """() => ({
                    id: World.worldState().activeEncounter.id,
                    tier: World.worldState().activeEncounter.tier,
                    threat: World.worldState().activeEncounter.threat.value,
                    reward: World.worldState().activeEncounter.rewardRange,
                    visibleThreat: document.querySelector('#worldEncounter .worldThreat').textContent,
                    title: document.querySelector('#worldEncounter h2').textContent
                })"""
            )
            observed.append(entry)
            audit.expect("tiers", f"tier {tier} encounter is visibly rendered", entry["tier"] == tier and str(entry["threat"]) in entry["visibleThreat"], entry)
            audit.health(label)
        finally:
            context.close()
    increasing = all(observed[index]["threat"] < observed[index + 1]["threat"]
                     and observed[index]["reward"]["max"] < observed[index + 1]["reward"]["min"]
                     for index in range(2))
    audit.expect("tiers", "tiers 1/2/3 visibly increase threat and use non-overlapping increasing rewards", increasing, observed)
    audit.journey("three-visible-encounter-tiers", {"tiers": observed})
    audit.evidence["tiers"] = observed


def test_landmark_types(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    definitions = [
        ("lantern-house", "safe-refuge"), ("abandoned-loom", "resource"),
        ("old-checkpoint", "hostile"), ("night-market", "social"),
        ("quiet-hospital", "lore"), ("red-gate", "final-gate"),
    ]
    observed: list[dict[str, Any]] = []
    for index, (landmark_id, expected_type) in enumerate(definitions):
        label = f"public landmark {landmark_id}"
        context = browser.new_context(viewport={"width": 1366, "height": 768})
        page = context.new_page()
        audit.observe(page, label, base_url)
        try:
            load_page(page, url)
            setup_world(audit, page, label=label, seed=f"{SEEDS['landmarks']}-{index}", landmark=landmark_id)
            status_before = page.locator("#worldLandmarkStatus").inner_text()
            page.locator("#worldLandmark").click()
            after = snapshot(page)
            definition = page.evaluate("id => SetpieceService.getDefinition(id)", landmark_id)

            hostile_evidence = None
            if landmark_id == "old-checkpoint":
                offered = snapshot(page)
                offered_identity = clone_json(offered["world"]["activeEncounter"])
                reopen_world(page)
                restored_offer = snapshot(page)
                offer_restored = (
                    restored_offer["visible"]["encounter"]
                    and restored_offer["world"]["activeEncounter"] == offered_identity
                    and restored_offer["world"]["pendingLandmarkId"] == "old-checkpoint"
                )
                audit.expect("reload", "real reload preserves the hostile offered encounter exactly",
                             offer_restored,
                             {"before": offered_identity,
                              "after": restored_offer["world"].get("activeEncounter")})

                page.locator('[data-resolution="fight"]').click()
                page.locator("#worldCombat").wait_for(state="visible")
                wait_combat_button(page, "strike").click()
                active_before_reload = snapshot(page)
                reopen_world(page)
                active_after_reload = snapshot(page)
                before_combat = active_before_reload["world"]["activeCombat"]
                after_combat = active_after_reload["world"]["activeCombat"]
                nonce_delta = after_combat["commandNonce"] - before_combat["commandNonce"]
                strike_button = page.locator("#worldCombat button").filter(
                    has_text=re.compile(r"^strike")).first
                cadence_after_reload = page.locator("#worldCombat .worldEnemyCadence").inner_text()
                manual_attack_buttons = page.locator("#worldCombat button").filter(
                    has_text=re.compile(r"^face enemy attack")
                ).count()
                active_restored = (
                    active_after_reload["visible"]["combat"]
                    and after_combat["encounterId"] == before_combat["encounterId"]
                    and after_combat["phase"] == "ACTIVE"
                    and nonce_delta in (0, 1)
                    and after_combat["enemyHp"] == before_combat["enemyHp"]
                    and after_combat["playerHp"] <= before_combat["playerHp"]
                    and "enemy attack" in cadence_after_reload
                    and manual_attack_buttons == 0
                )
                audit.expect("reload", "real reload restores ACTIVE combat with at most one overdue enemy action",
                             active_restored,
                             {"before": before_combat, "after": after_combat,
                              "nonceDelta": nonce_delta, "strikeLabel": strike_button.inner_text(),
                              "cadence": cadence_after_reload,
                              "manualAttackButtons": manual_attack_buttons})

                strike_clicks = 1 + win_by_public_strikes(page)
                resolved = snapshot(page)
                encounter_recorded = (
                    resolved["world"].get("hostileLandmarkEncounters", {}).get("old-checkpoint") is True
                    and not resolved["world"].get("pendingLandmarkId")
                    and not resolved["world"].get("activeEncounter")
                )
                page.locator("#worldLandmark").click()
                after = snapshot(page)
                hostile_evidence = {
                    "offeredReload": offer_restored,
                    "activeCombatReload": active_restored,
                    "encounterRecorded": encounter_recorded,
                    "strikeClicks": strike_clicks,
                    "setpieceVisibleAfterResolution": after["visible"]["setpiece"],
                }

            public_result = {
                "id": landmark_id, "type": definition["type"], "progression": definition["progression"],
                "statusBefore": status_before,
                "visibleTitle": page.locator("#worldSetpiece h2").inner_text()
                if page.locator("#worldSetpiece h2").count() else None,
                "safeRefugeCleared": landmark_id in after["world"].get("clearedLandmarks", []),
                "setpieceVisible": after["visible"]["setpiece"],
                "hostile": hostile_evidence,
            }
            accepted = (definition["type"] == expected_type and landmark_id in status_before and (
                public_result["safeRefugeCleared"] if landmark_id == "lantern-house"
                else public_result["setpieceVisible"] and bool(public_result["visibleTitle"])))
            if landmark_id == "old-checkpoint":
                accepted = accepted and all((
                    hostile_evidence["offeredReload"],
                    hostile_evidence["activeCombatReload"],
                    hostile_evidence["encounterRecorded"],
                    hostile_evidence["setpieceVisibleAfterResolution"],
                ))
            audit.expect("landmarks", f"public {expected_type} landmark activates through #worldLandmark", accepted, public_result)
            observed.append(public_result)

            if landmark_id == "old-checkpoint":
                setup_world(audit, page, label=f"{label} pending loot reload", seed=SEEDS["loot"],
                            inventory={"wine": 1, "coin": 0, "cloth": 0, "charm": 0}, capacity=1,
                            encounter={"tier": 1, "biome": "outskirts", "counter": 0})
                page.locator('[data-resolution="fight"]').click()
                win_by_public_strikes(page)
                pending_before = snapshot(page)
                reopen_world(page)
                pending_after = snapshot(page)
                pending_restored = (
                    pending_after["visible"]["combat"]
                    and pending_after["world"].get("pendingLoot") == pending_before["world"].get("pendingLoot")
                    and pending_after["world"].get("activeCombat") == pending_before["world"].get("activeCombat")
                    and pending_after["world"]["combatResolution"]["rewardStatus"] == "capacity-exceeded"
                    and page.get_by_role("button", name="abandon loot").is_visible()
                )
                audit.expect("reload", "real reload preserves VICTORY pending loot without applying reward",
                             pending_restored,
                             {"before": pending_before["world"], "after": pending_after["world"]})
                page.get_by_role("button", name="abandon loot").click()
                abandoned = snapshot(page)
                audit.expect("reload", "reloaded pending loot can be abandoned once through the public control",
                             not abandoned["world"].get("pendingLoot")
                             and not abandoned["world"].get("activeCombat")
                             and abandoned["world"]["combatResolution"]["rewardStatus"] == "abandoned"
                             and abandoned["expedition"]["inventory"] == pending_before["expedition"]["inventory"],
                             {"action": "DOM abandon loot click", "after": abandoned["world"]})
            audit.health(label)
        finally:
            context.close()
    audit.expect("landmarks", "all six documented landmark types are covered exactly once",
                 [entry["type"] for entry in observed] == [item[1] for item in definitions]
                 and len({entry["id"] for entry in observed}) == 6, observed)
    audit.journey("six-public-landmark-types", {"landmarks": observed})
    audit.evidence["landmarkTypes"] = observed


def click_choice(page: Page, name: str) -> None:
    page.get_by_role("button", name=name, exact=True).click()


def wait_for_scene_image(page: Page) -> None:
    page.wait_for_function(
        """() => {
            const image = document.querySelector('#worldSetpiece .worldSceneImage');
            return image && image.complete && image.naturalWidth > 0 && image.naturalHeight > 0;
        }""",
        timeout=5000,
    )


def test_one_shot_setpiece(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    label = "one-shot setpiece reload and paid choice"
    audit.bind_section("setpiece", "one-shot-setpiece-paid-reload-complete-revisit")
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=label, seed=SEEDS["setpiece"],
                    inventory={"wine": 8, "coin": 3, "cloth": 2, "charm": 0}, landmark="night-market")
        page.locator("#worldLandmark").click()
        wait_for_scene_image(page)
        start = page.evaluate(
            """() => ({
                title: document.querySelector('#worldSetpiece h2').textContent,
                image: (() => { const image = document.querySelector('#worldSetpiece img'); return image && {
                    src: image.getAttribute('src'), alt: image.alt, naturalWidth: image.naturalWidth,
                    naturalHeight: image.naturalHeight, width: image.getBoundingClientRect().width,
                    height: image.getBoundingClientRect().height }; })(),
                scene: World.worldState().setpieces.active.sceneId,
                text: document.querySelector('#worldSetpiece').innerText
            })"""
        )
        audit.expect("setpiece", "public one-shot setpiece shows title, narrative scene, and mapped portrait",
                     start["title"] == "Night Market" and start["scene"] == "start"
                     and start["image"] and start["image"]["src"].startswith("img/")
                     and start["image"]["naturalWidth"] > 0 and start["image"]["naturalHeight"] > 0,
                     start)
        click_choice(page, "enter the narrow aisle")
        paid_button = page.get_by_role("button", name="buy the hospital map", exact=True)
        blocked_button = page.get_by_role("button", name="trade a district secret", exact=True)
        cards = page.locator("#worldSetpiece .worldChoiceCard").all_inner_texts()
        audit.expect("setpiece", "costs and consequences are visible before choice and insufficient choice is blocked",
                     paid_button.is_enabled() and blocked_button.is_disabled()
                     and any("cost: 3 coin" in card and "consequence:" in card for card in cards)
                     and any("cost: 2 charm" in card and "consequence:" in card for card in cards),
                     {"cards": cards, "paidEnabled": paid_button.is_enabled(), "blockedDisabled": blocked_button.is_disabled()})
        before_paid = snapshot(page)
        paid_button.click()
        after_paid = snapshot(page)
        audit.expect("setpiece", "public paid choice charges exactly its displayed cost and advances one scene",
                     after_paid["expedition"]["inventory"]["coin"] == before_paid["expedition"]["inventory"]["coin"] - 3
                     and after_paid["world"]["setpieces"]["active"]["sceneId"] == "closing-bells",
                     {"action": "DOM buy the hospital map click",
                      "coinBefore": before_paid["expedition"]["inventory"]["coin"],
                      "coinAfter": after_paid["expedition"]["inventory"]["coin"],
                      "scene": after_paid["world"]["setpieces"]["active"]["sceneId"]})

        reopen_world(page)
        restored = snapshot(page)
        restored_text = page.locator("#worldSetpiece").inner_text()
        audit.expect("setpiece", "real reload preserves the exact active scene and charged inventory",
                     restored["world"]["setpieces"]["active"]["sceneId"] == "closing-bells"
                     and restored["expedition"]["inventory"] == after_paid["expedition"]["inventory"]
                     and "three bells close the market" in restored_text,
                     {"scene": restored["world"]["setpieces"]["active"], "text": restored_text})
        click_choice(page, "keep the map dry")
        completed = snapshot(page)
        saved_world = completed["save"]["world"]
        persisted_before_return = (
            completed["visible"]["exploration"]
            and completed["world"]["setpieces"]["active"] is None
            and completed["world"]["setpieces"]["completed"].get("night-market") is True
            and "night-market" in completed["world"]["clearedLandmarks"]
            and saved_world["setpieces"]["completed"].get("night-market") is True
            and "night-market" in saved_world["clearedLandmarks"]
        )
        audit.expect("setpiece", "one-shot completion is saved before public return to map", persisted_before_return,
                     {"action": "DOM keep the map dry click", "activeSetpiece": completed["world"]["setpieces"]["active"],
                      "cleared": completed["world"]["clearedLandmarks"],
                      "savedCompletion": saved_world["setpieces"]["completed"].get("night-market")})
        before_revisit = clone_json(completed["world"])
        page.locator("#worldLandmark").click()
        notification = page.locator(".notification").filter(has_text="only the cleared rooms remain").first
        notification.wait_for(state="visible")
        revisited = snapshot(page)
        replay_contract = page.evaluate(
            """() => {
                const result = WorldService.activateLandmark(World.worldState(), 'night-market');
                return { ok: result.ok, outcome: result.outcome, replay: result.replay };
            }"""
        )
        audit.expect("setpiece", "public one-shot revisit remains cleared with replay:false and no state mutation",
                     notification.is_visible() and replay_contract == {"ok": True, "outcome": "cleared", "replay": False}
                     and revisited["world"] == before_revisit and not revisited["visible"]["setpiece"],
                     {"action": "DOM #worldLandmark revisit click", "notification": notification.inner_text(),
                      "contractQuery": replay_contract})
        audit.journey("one-shot-setpiece-paid-reload-complete-revisit", {
            "interaction": "DOM clicks", "landmark": "night-market", "reload": True, "replay": False})
        audit.evidence["oneShotSetpiece"] = {
            "start": start, "choiceCards": cards, "paidScene": after_paid["world"]["setpieces"]["active"],
            "reloadScene": restored["world"]["setpieces"]["active"], "persistedBeforeReturn": persisted_before_return,
            "revisit": replay_contract,
        }
        audit.health(label)
    finally:
        context.close()


def expire_loom_cooldown_fixture(audit: Audit, page: Page, label: str) -> dict[str, Any]:
    """Declared allowlisted fixture: move only the proven Loom cooldown into the past."""
    result = page.evaluate(
        """() => {
            const world = World.worldState();
            const lastCompletedAt = 0;
            world.setpieces.completions['abandoned-loom'].lastCompletedAt = lastCompletedAt;
            world.setpieces.completedAt['abandoned-loom'] = lastCompletedAt;
            world.setpieces.cooldowns['abandoned-loom'] = lastCompletedAt + 300000;
            $SM.set('world', world, true);
            const save = Engine.saveGame();
            World.render();
            return { saveOk: save.ok, stateErrors: StateGateway.validate(State) };
        }"""
    )
    valid = result["saveOk"] and not result["stateErrors"]
    audit.expect("fixture", f"{label} cooldown-expiry fixture is validated and saved", valid, result)
    audit.evidence["fixtures"].append({
        "label": f"{label} cooldown expiry",
        "helper": "expire_loom_cooldown_fixture",
        "purpose": "expire only a previously persisted repeatable cooldown",
        "directDomainMutation": "allowlisted fixture setup",
        "validation": result,
    })
    return result


def test_loom_repeatable(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    label = "repeatable full Loom narrative escape"
    audit.bind_section(
        "setpiece", "repeatable-full-loom-narrative-reload-complete-cooldown-revisit"
    )
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup_world(audit, page, label=label, seed=f"{SEEDS['setpiece']}-loom",
                    inventory={"wine": 5, "coin": 0, "cloth": 0, "charm": 0}, capacity=5,
                    landmark="abandoned-loom")
        page.locator("#worldLandmark").click()
        click_choice(page, "follow the loose thread")
        cards = page.locator("#worldSetpiece .worldChoiceCard").all_inner_texts()
        full = snapshot(page)
        inventory_before = clone_json(full["expedition"]["inventory"])
        weight_before = full["expedition"]["currentWeight"]

        click_choice(page, "oil the gears")
        after_oil = snapshot(page)
        capacity_notifications = page.locator(".notification").filter(
            has_text=re.compile(r"\bcapacity\b|\bexcess\b", re.IGNORECASE)
        )
        capacity_notification_count = capacity_notifications.count()
        capacity_feedback_visible = (
            capacity_notification_count > 0 and capacity_notifications.last.is_visible()
        )
        capacity_feedback = (
            capacity_notifications.last.inner_text() if capacity_notification_count > 0 else None
        )
        audit.expect("setpiece", "full Loom publicly explains capacity rejection after heavy choice",
                     capacity_feedback_visible,
                     {"action": "DOM oil the gears click", "notification": capacity_feedback})
        click_choice(page, "cut one reachable bolt")
        after_cut = snapshot(page)
        rewards_rejected_atomically = (
            after_oil["world"] == full["world"]
            and after_oil["expedition"] == full["expedition"]
            and after_cut["world"] == full["world"]
            and after_cut["expedition"] == full["expedition"]
        )
        audit.expect("setpiece", "full Loom rejects both reward choices atomically",
                     rewards_rejected_atomically,
                     {"capacity": full["expedition"]["capacity"], "cards": cards,
                      "inventory": inventory_before,
                      "oilUnchanged": after_oil["expedition"] == full["expedition"],
                      "cutUnchanged": after_cut["expedition"] == full["expedition"]})

        click_choice(page, "read the woven warning")
        advanced = snapshot(page)
        audit.expect("setpiece", "public resource-neutral Loom choice advances without inventory or weight change",
                     any("read the woven warning" in card and "cost: none" in card for card in cards)
                     and advanced["world"]["setpieces"]["active"]["sceneId"] == "last-shuttle"
                     and advanced["expedition"]["inventory"] == inventory_before
                     and advanced["expedition"]["currentWeight"] == weight_before,
                     {"action": "DOM read the woven warning click", "cards": cards,
                      "inventory": advanced["expedition"]["inventory"],
                      "weight": advanced["expedition"]["currentWeight"]})

        reopen_world(page)
        restored = snapshot(page)
        audit.expect("setpiece", "real reload restores the Loom exit with full inventory unchanged",
                     restored["visible"]["setpiece"]
                     and restored["world"]["setpieces"]["active"]["sceneId"] == "last-shuttle"
                     and restored["expedition"]["inventory"] == inventory_before
                     and restored["expedition"]["currentWeight"] == weight_before,
                     {"scene": restored["world"]["setpieces"]["active"],
                      "inventory": restored["expedition"]["inventory"],
                      "weight": restored["expedition"]["currentWeight"]})

        click_choice(page, "leave the loom resting")
        completed = snapshot(page)
        cooldown_until = completed["world"]["setpieces"]["cooldowns"]["abandoned-loom"]
        completion = completed["world"]["setpieces"]["completions"]["abandoned-loom"]
        audit.expect("setpiece", "resource-neutral Loom exit persists cooldown and preserves full load",
                     completed["visible"]["exploration"]
                     and completed["world"]["setpieces"]["active"] is None
                     and completion["count"] == 1 and cooldown_until > 0
                     and completed["expedition"]["inventory"] == inventory_before
                     and completed["expedition"]["currentWeight"] == weight_before
                     and "abandoned-loom" in completed["world"]["clearedLandmarks"]
                     and completed["save"]["world"]["setpieces"]["cooldowns"]["abandoned-loom"] == cooldown_until,
                     {"action": "DOM leave the loom resting click", "completion": completion,
                      "cooldownUntil": cooldown_until, "inventory": completed["expedition"]["inventory"],
                      "weight": completed["expedition"]["currentWeight"]})

        before_blocked_revisit = clone_json(completed["world"])
        page.locator("#worldLandmark").click()
        blocked_revisit = snapshot(page)
        audit.expect("setpiece", "immediate public Loom revisit honors the persisted cooldown without mutation",
                     blocked_revisit["world"] == before_blocked_revisit
                     and not blocked_revisit["visible"]["setpiece"]
                     and blocked_revisit["visible"]["exploration"],
                     {"action": "DOM #worldLandmark click", "cooldownUntil": cooldown_until,
                      "worldUnchanged": blocked_revisit["world"] == before_blocked_revisit})

        expired = expire_loom_cooldown_fixture(audit, page, label)
        page.locator("#worldLandmark").click()
        revisited = snapshot(page)
        audit.expect("setpiece", "public Loom revisit starts a fresh scene after deterministic cooldown expiry",
                     expired["saveOk"] and not expired["stateErrors"]
                     and revisited["visible"]["setpiece"]
                     and revisited["world"]["setpieces"]["active"]["sceneId"] == "start"
                     and revisited["world"]["setpieces"]["completions"]["abandoned-loom"]["count"] == 1,
                     {"fixture": "cooldown expiry only", "action": "DOM #worldLandmark click",
                      "active": revisited["world"]["setpieces"]["active"],
                      "completion": revisited["world"]["setpieces"]["completions"]["abandoned-loom"]})
        audit.journey("repeatable-full-loom-narrative-reload-complete-cooldown-revisit", {
            "interaction": "DOM clicks", "reload": True,
            "cooldownFixture": "expired after persistence proof", "completionCount": completion["count"]})
        audit.evidence["repeatableLoom"] = {
            "choiceCards": cards, "capacity": full["expedition"]["capacity"],
            "inventoryBefore": inventory_before, "weightBefore": weight_before,
            "rewardChoicesRejectedAtomically": rewards_rejected_atomically,
            "narrativeScene": advanced["world"]["setpieces"]["active"],
            "reloadScene": restored["world"]["setpieces"]["active"],
            "completion": completion, "cooldownUntil": cooldown_until,
            "blockedRevisitWorldUnchanged": blocked_revisit["world"] == before_blocked_revisit,
            "revisitedScene": revisited["world"]["setpieces"]["active"],
        }
        audit.health(label)
    finally:
        context.close()


def route_to_landmark(page: Page, landmark_id: str) -> dict[str, Any]:
    """Read-only BFS over non-hazard passable tiles; returned steps are executed through DOM controls."""
    return page.evaluate(
        """(landmarkId) => {
            const world = World.worldState();
            const targetLandmark = world.landmarks[landmarkId];
            if (!targetLandmark) return { found: false, reason: 'unknown-landmark' };
            const start = { x: world.position.x, y: world.position.y };
            const target = targetLandmark.coordinate;
            const moves = [
                { name: 'north', dx: 0, dy: -1 },
                { name: 'west', dx: -1, dy: 0 },
                { name: 'south', dx: 0, dy: 1 },
                { name: 'east', dx: 1, dy: 0 }
            ];
            const key = point => point.x + ',' + point.y;
            const queue = [{ point: start, directions: [], points: [start] }];
            const visited = new Set([key(start)]);
            while (queue.length) {
                const current = queue.shift();
                if (current.point.x === target.x && current.point.y === target.y) {
                    return { found: true, start, target, directions: current.directions,
                        points: current.points, hazardFree: true };
                }
                moves.forEach(move => {
                    const next = { x: current.point.x + move.dx, y: current.point.y + move.dy };
                    const nextKey = key(next);
                    const tile = WorldService.tileAt(world, next);
                    if (visited.has(nextKey) || tile === null || tile === '#' || tile === '!') return;
                    visited.add(nextKey);
                    queue.push({ point: next, directions: current.directions.concat(move.name),
                        points: current.points.concat([next]) });
                });
            }
            return { found: false, reason: 'no-hazard-free-route', start, target };
        }""",
        landmark_id,
    )


def follow_public_route(page: Page, route: dict[str, Any]) -> None:
    if not route.get("found"):
        raise RuntimeError(f"public route unavailable: {route}")
    for direction, expected in zip(route["directions"], route["points"][1:]):
        page.locator(f"#world_move_{direction}").click()
        page.wait_for_function(
            """(point) => {
                const world = World.worldState();
                return world && world.position.x === point.x && world.position.y === point.y;
            }""",
            arg=expected,
            timeout=3000,
        )


def test_quiet_hospital_to_red_gate(audit: Audit, browser: Browser, url: str, base_url: str) -> None:
    label = "Quiet Hospital to Red Gate public provenance"
    context = browser.new_context(viewport={"width": 1366, "height": 768})
    page = context.new_page()
    audit.observe(page, label, base_url)
    try:
        load_page(page, url)
        setup_world(
            audit, page, label=label, seed=SEEDS["provenance"],
            inventory={"wine": 40, "coin": 0, "cloth": 0, "charm": 1}, capacity=60,
            landmark="quiet-hospital",
        )
        page.locator("#worldLandmark").click()
        click_choice(page, "open the sealed ward")
        click_choice(page, "read the impressions beneath the ink")
        click_choice(page, "carry the truth to the gate")
        hospital = snapshot(page)
        hospital_setpieces = hospital["world"]["setpieces"]
        hospital_saved = hospital["save"]["world"]["setpieces"]
        audit.expect("provenance", "public Quiet Hospital completion persists the Red Gate provenance",
                     hospital["visible"]["exploration"]
                     and hospital_setpieces["completed"].get("quiet-hospital") is True
                     and hospital_setpieces["completions"]["quiet-hospital"]["count"] == 1
                     and hospital_setpieces["flags"].get("sickness-revealed") is True
                     and hospital_setpieces["unlocks"].get("red-gate") is True
                     and "quiet-hospital" in hospital["world"]["clearedLandmarks"]
                     and hospital_saved["flags"].get("sickness-revealed") is True
                     and hospital_saved["unlocks"].get("red-gate") is True
                     and not hospital["stateErrors"],
                     {"actions": ["open the sealed ward", "read the impressions beneath the ink",
                                  "carry the truth to the gate"],
                      "setpieces": hospital_setpieces, "stateErrors": hospital["stateErrors"]})

        route = route_to_landmark(page, "red-gate")
        audit.expect("provenance", "generated map exposes a bounded hazard-free public route to Red Gate",
                     route.get("found") is True and route.get("hazardFree") is True
                     and 0 < len(route.get("directions", [])) <= 1600,
                     route)
        follow_public_route(page, route)
        arrived = snapshot(page)
        red_gate_coordinate = arrived["world"]["landmarks"]["red-gate"]["coordinate"]
        audit.expect("provenance", "DOM movement reaches Red Gate without losing persisted hospital effects",
                     arrived["world"]["position"] == red_gate_coordinate
                     and not arrived["world"].get("activeEncounter")
                     and not arrived["world"].get("activeCombat")
                     and arrived["world"]["setpieces"]["flags"].get("sickness-revealed") is True
                     and arrived["world"]["setpieces"]["unlocks"].get("red-gate") is True
                     and arrived["expedition"]["inventory"]["wine"]
                     == hospital["expedition"]["inventory"]["wine"] - len(route["directions"]),
                     {"interaction": "DOM movement controls", "route": route,
                      "wineBefore": hospital["expedition"]["inventory"]["wine"],
                      "wineAfter": arrived["expedition"]["inventory"]["wine"]})

        page.locator("#worldLandmark").click()
        entered = snapshot(page)
        audit.expect("provenance", "public Red Gate entry accepts only the persisted Quiet Hospital provenance",
                     entered["visible"]["setpiece"]
                     and entered["world"]["setpieces"]["active"] == {
                         "setpieceId": "red-gate", "landmarkId": "red-gate", "sceneId": "start"
                     }
                     and not entered["stateErrors"],
                     {"action": "DOM #worldLandmark click",
                      "active": entered["world"]["setpieces"]["active"],
                      "stateErrors": entered["stateErrors"]})
        click_choice(page, "read the iron inscription")
        click_choice(page, "name the three roads")
        click_choice(page, "mark the threshold")
        completed = snapshot(page)
        setpieces = completed["world"]["setpieces"]
        saved_setpieces = completed["save"]["world"]["setpieces"]
        final_effects = (
            setpieces["completed"].get("red-gate") is True
            and setpieces["completions"]["red-gate"]["count"] == 1
            and setpieces["flags"].get("sickness-revealed") is True
            and setpieces["flags"].get("red-gate-reached") is True
            and setpieces["unlocks"].get("red-gate") is True
            and setpieces["unlocks"].get("final-arc-introduction") is True
            and "red-gate" in completed["world"]["clearedLandmarks"]
            and setpieces["active"] is None
        )
        saved_effects = (
            saved_setpieces["completed"].get("red-gate") is True
            and saved_setpieces["flags"].get("red-gate-reached") is True
            and saved_setpieces["unlocks"].get("final-arc-introduction") is True
        )
        audit.expect("provenance", "public Red Gate completion atomically persists Final Arc effects",
                     final_effects and saved_effects and not completed["stateErrors"],
                     {"actions": ["read the iron inscription", "name the three roads", "mark the threshold"],
                      "setpieces": setpieces, "savedSetpieces": saved_setpieces,
                      "stateErrors": completed["stateErrors"]})

        expected_world = clone_json(completed["world"])
        expected_expedition = clone_json(completed["expedition"])
        reopen_world(page)
        restored = snapshot(page)
        audit.expect("provenance", "real reload preserves the completed provenance and final unlock exactly",
                     restored["world"] == expected_world
                     and restored["expedition"] == expected_expedition
                     and restored["world"]["setpieces"]["flags"].get("red-gate-reached") is True
                     and restored["world"]["setpieces"]["unlocks"].get("final-arc-introduction") is True
                     and not restored["stateErrors"],
                     {"reload": True, "stateErrors": restored["stateErrors"],
                      "finalFlags": restored["world"]["setpieces"]["flags"],
                      "finalUnlocks": restored["world"]["setpieces"]["unlocks"]})
        audit.journey("quiet-hospital-to-red-gate-public-provenance", {
            "interaction": "DOM setpiece choices and movement controls only",
            "routeLength": len(route["directions"]), "reload": True,
            "finalUnlock": "final-arc-introduction"})
        audit.evidence["quietHospitalToRedGate"] = {
            "hospitalCompletion": {
                "flags": hospital_setpieces["flags"], "unlocks": hospital_setpieces["unlocks"]
            },
            "route": route,
            "redGateCompletion": {"flags": setpieces["flags"], "unlocks": setpieces["unlocks"]},
            "reloadPreserved": restored["world"] == expected_world,
        }
        audit.health(label)
    finally:
        context.close()


def analyze_png(path: Path) -> dict[str, Any]:
    """Return decoded PNG dimensions/color count plus the required content digest."""
    data = path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"not a PNG: {path}")
    width = height = bit_depth = color_type = interlace = None
    compressed = bytearray()
    offset = 8
    while offset < len(data):
        if offset + 12 > len(data):
            raise ValueError(f"truncated PNG: {path}")
        length = struct.unpack(">I", data[offset:offset + 4])[0]
        kind = data[offset + 4:offset + 8]
        payload = data[offset + 8:offset + 8 + length]
        expected_crc = struct.unpack(">I", data[offset + 8 + length:offset + 12 + length])[0]
        if zlib.crc32(kind + payload) & 0xFFFFFFFF != expected_crc:
            raise ValueError(f"PNG CRC mismatch: {path}")
        offset += length + 12
        if kind == b"IHDR":
            width, height, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", payload)
        elif kind == b"IDAT":
            compressed.extend(payload)
        elif kind == b"IEND":
            break
    channels_by_type = {0: 1, 2: 3, 4: 2, 6: 4}
    if bit_depth != 8 or color_type not in channels_by_type or interlace != 0:
        raise ValueError(f"unsupported PNG layout: {path}")
    channels = channels_by_type[color_type]
    stride = width * channels
    raw = zlib.decompress(bytes(compressed))
    if len(raw) != height * (stride + 1):
        raise ValueError(f"unexpected PNG payload: {path}")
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
    return {
        "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data),
        "width": width, "height": height, "uniqueColors": len(colors),
    }


def test_viewports(audit: Audit, browser: Browser, url: str, base_url: str,
                   screenshots_dir: Path) -> None:
    screenshots_dir.mkdir(parents=True, exist_ok=True)
    viewport_evidence: dict[str, Any] = {}
    screenshots: list[dict[str, Any]] = []
    for index, (width, height) in enumerate(VIEWPORTS):
        key = f"{width}x{height}"
        label = f"isolated responsive viewport {key}"
        context = browser.new_context(viewport={"width": width, "height": height})
        page = context.new_page()
        audit.observe(page, label, base_url)
        try:
            load_page(page, url)
            setup_world(audit, page, label=label, seed=f"{SEEDS['responsive']}-{index}",
                        inventory={"wine": 8, "coin": 3, "cloth": 2, "charm": 0},
                        landmark="night-market")
            page.locator("#worldLandmark").click()
            click_choice(page, "enter the narrow aisle")
            page.locator("#worldSetpiece").wait_for(state="visible")
            wait_for_scene_image(page)
            layout = page.evaluate(
                """() => {
                    const root = document.documentElement;
                    const body = document.body;
                    const image = document.querySelector('#worldSetpiece .worldSceneImage');
                    const controls = Array.from(document.querySelectorAll('#worldSetpiece button'))
                        .filter(control => {
                            const style = getComputedStyle(control);
                            const rect = control.getBoundingClientRect();
                            return style.display !== 'none' && style.visibility !== 'hidden' &&
                                rect.width > 0 && rect.height > 0;
                        }).map(control => {
                            const rect = control.getBoundingClientRect();
                            return { text: control.textContent.trim(), width: rect.width,
                                height: rect.height, disabled: control.disabled };
                        });
                    const rect = image && image.getBoundingClientRect();
                    const imageStyle = image && getComputedStyle(image);
                    const contentScale = image && Math.min(
                        rect.width / image.naturalWidth, rect.height / image.naturalHeight);
                    return {
                        viewport: { width: innerWidth, height: innerHeight },
                        document: { clientWidth: root.clientWidth, scrollWidth: root.scrollWidth,
                            bodyClientWidth: body.clientWidth, bodyScrollWidth: body.scrollWidth },
                        controls,
                        image: image && { src: image.getAttribute('src'), alt: image.alt,
                            naturalWidth: image.naturalWidth, naturalHeight: image.naturalHeight,
                            width: rect.width, height: rect.height, objectFit: imageStyle.objectFit,
                            naturalRatio: image.naturalWidth / image.naturalHeight,
                            contentWidth: image.naturalWidth * contentScale,
                            contentHeight: image.naturalHeight * contentScale,
                            contentRatio: (image.naturalWidth * contentScale) /
                                (image.naturalHeight * contentScale) }
                    };
                }"""
            )
            no_overflow = (
                layout["document"]["scrollWidth"] <= layout["document"]["clientWidth"] + 1
                and layout["document"]["bodyScrollWidth"] <= layout["document"]["bodyClientWidth"] + 1
            )
            controls_sized = bool(layout["controls"]) and all(
                control["width"] >= 44 and control["height"] >= 44
                for control in layout["controls"]
            )
            image = layout["image"] or {}
            image_proportional = (
                image.get("naturalWidth", 0) > 0 and image.get("naturalHeight", 0) > 0
                and image.get("width", 0) > 0 and image.get("height", 0) > 0
                and image.get("objectFit") == "contain"
                and abs(image.get("naturalRatio", 0) - image.get("contentRatio", 1)) < 0.001
                and image.get("contentWidth", width + 1) <= image.get("width", 0) + 1
                and image.get("contentHeight", height + 1) <= image.get("height", 0) + 1
                and image.get("width", width + 1) <= width
            )
            audit.expect("responsive", f"{key} has no horizontal document overflow",
                         no_overflow, layout["document"])
            audit.expect("responsive", f"{key} visible setpiece controls are at least 44px",
                         controls_sized, layout["controls"])
            audit.expect("responsive", f"{key} portrait loads and preserves its aspect ratio",
                         image_proportional, image)

            path = screenshots_dir / f"setpiece-{key}.png"
            page.screenshot(path=str(path), full_page=True)
            png = analyze_png(path)
            relative = str(path.relative_to(GAME_ROOT)).replace("\\", "/")
            png_ok = (
                png["bytes"] >= MIN_SCREENSHOT_BYTES and png["width"] == width
                and png["height"] >= height and png["uniqueColors"] >= MIN_SCREENSHOT_COLORS
                and len(png["sha256"]) == 64
            )
            screenshot_entry = {"viewport": key, "path": relative, **png}
            audit.expect("screenshots", f"{key} screenshot is a non-trivial decoded PNG with sha256",
                         png_ok, screenshot_entry)
            viewport_evidence[key] = {
                "isolatedContext": True, "interaction": "Playwright DOM clicks",
                "noHorizontalOverflow": no_overflow, "controlsAtLeast44px": controls_sized,
                "imageProportional": image_proportional, "layout": layout,
                "screenshot": screenshot_entry,
            }
            screenshots.append(screenshot_entry)
            audit.journey(f"responsive-setpiece-{key}", {
                "interaction": "DOM #worldLandmark and narrative choice clicks",
                "noHorizontalOverflow": no_overflow, "controlsAtLeast44px": controls_sized,
                "imageProportional": image_proportional})
            audit.health(label)
        finally:
            context.close()
    audit.evidence["viewports"] = viewport_evidence
    audit.evidence["screenshots"] = screenshots


def quote_command_part(part: str) -> str:
    escaped = part.replace('"', '\\"')
    return f'"{escaped}"' if re.search(r'[\s"]', part) else part


def command_text(argv: list[str]) -> str:
    return " ".join(quote_command_part(part) for part in argv)


def build_report(audit: Audit, argv: list[str], error: str | None = None) -> dict[str, Any]:
    command = command_text(argv)
    passed = sum(1 for item in audit.assertions if item["passed"])
    failed = len(audit.assertions) - passed
    runtime_totals = {
        key: sum(len(bucket[key]) for bucket in audit.runtime.values())
        for key in ("consoleErrors", "pageErrors", "requestFailures", "httpErrors", "externalRequests")
    }
    blockers = ([error] if error else []) + [
        item["name"] for item in audit.assertions if not item["passed"]
    ]
    if any(runtime_totals.values()):
        blockers.append("runtime telemetry is not clean")
    screenshots = audit.evidence.get("screenshots", [])
    viewports = audit.evidence.get("viewports", {})
    counts = {
        "assertions": len(audit.assertions), "passed": passed, "failed": failed,
        "blockers": len(blockers), "journeys": len(audit.journeys),
        "viewports": len(viewports), "seeds": len(SEEDS), "screenshots": len(screenshots),
        **runtime_totals,
    }
    reconciliation = {
        "assertions": counts["assertions"] == counts["passed"] + counts["failed"],
        "blockers": counts["blockers"] == len(blockers),
        "viewports": counts["viewports"] == len(VIEWPORTS),
        "screenshots": counts["screenshots"] == len(VIEWPORTS),
        "screenshotDigests": all(len(item.get("sha256", "")) == 64 for item in screenshots),
        "runtimeClean": not any(runtime_totals.values()),
    }
    if not all(reconciliation.values()):
        blockers.append("report reconciliation failed")
        counts["blockers"] = len(blockers)
        reconciliation["blockers"] = counts["blockers"] == len(blockers)
    status = "PASS" if failed == 0 and not blockers and all(reconciliation.values()) else "FAIL"
    return {
        "schema": "the-red-den/task9-browser-audit-v1",
        "status": status,
        "scope": "Task 9 encounters, automatic combat, atomic loot, setpiece provenance, catalog, and responsive UI",
        "gateRecorded": False,
        "g3Recorded": False,
        "argv": argv,
        "command": command,
        "counts": counts,
        "reconciliation": reconciliation,
        "blockers": blockers,
        "assertions": audit.assertions,
        "runtime": {"totals": runtime_totals, "journeys": audit.runtime},
        "journeys": audit.journeys,
        "viewports": viewports,
        "seeds": SEEDS,
        "screenshots": screenshots,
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
    python_executable = GAME_ROOT / (
        ".venv/Scripts/python.exe" if sys.platform == "win32" else ".venv/bin/python"
    )
    command_argv = [
        str(python_executable),
        "test/verify_task9_browser.py",
        "--report",
        str(report_path),
        "--screenshots",
        str(screenshots_dir),
    ]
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
                test_encounter_presentation(audit, browser, url, base_url)
                test_social_and_flight(audit, browser, url, base_url)
                test_fight_victory(audit, browser, url, base_url)
                test_defeat(audit, browser, url, base_url)
                test_full_loot(audit, browser, url, base_url)
                test_tiers(audit, browser, url, base_url)
                test_landmark_types(audit, browser, url, base_url)
                test_one_shot_setpiece(audit, browser, url, base_url)
                test_loom_repeatable(audit, browser, url, base_url)
                test_quiet_hospital_to_red_gate(audit, browser, url, base_url)
                test_viewports(audit, browser, url, base_url, screenshots_dir)
            finally:
                browser.close()
    except Exception as exc:
        error = f"{type(exc).__name__}: {exc}"
        print(f"[ERROR] {error}", file=sys.stderr)
    finally:
        if server is not None:
            server.shutdown()
            server.server_close()
        if thread is not None:
            thread.join(timeout=2)

    report = build_report(audit, command_argv, error)
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({
        "status": report["status"], "counts": report["counts"],
        "report": str(report_path), "screenshots": str(screenshots_dir),
        "g3Recorded": report["g3Recorded"],
    }, indent=2, ensure_ascii=False))
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
