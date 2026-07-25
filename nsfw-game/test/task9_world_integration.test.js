'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const GAME_ROOT = path.resolve(__dirname, '..');
const RuntimeScheduler = require('../script/scheduler.js');
const WorldService = require('../script/world_service.js');
const BaseExpeditionService = require('../script/expedition_service.js');
const EncounterService = require('../script/events/encounters.js');
const CombatService = require('../script/combat_service.js');
const SetpieceService = require('../script/events/setpieces.js');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function activeExpedition(overrides = {}) {
  return BaseExpeditionService.normalize({
    status: 'active',
    inventory: { wine: 12, coin: 10, cloth: 5, charm: 5 },
    equipment: [],
    capacity: 40,
    health: 10,
    maxHealth: 10,
    safeReturnPoint: { x: 20, y: 20 },
    startedAt: 0,
    ...overrides
  });
}

function generatedWorld(seed = 'task9-world-integration') {
  return WorldService.loadOrGenerate(null, seed, 1, WorldService.Rules).world;
}

function harness(initialState, options = {}) {
  const state = clone(initialState || {
    world: generatedWorld(),
    expedition: activeExpedition(),
    stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  const calls = {
    addLoot: 0, previewLoot: 0, claimLoot: 0, defeat: 0, returnSafely: 0, saveGame: 0,
    travel: [], notifications: []
  };
  let saveResult = { ok: true };
  const ExpeditionService = Object.assign({}, BaseExpeditionService, {
    addLoot(expedition, loot) {
      calls.addLoot += 1;
      return BaseExpeditionService.addLoot(expedition, loot);
    },
    previewLoot(expedition, loot, discard) {
      calls.previewLoot += 1;
      return BaseExpeditionService.previewLoot(expedition, loot, discard);
    },
    claimLoot(expedition, loot, discard) {
      calls.claimLoot += 1;
      return BaseExpeditionService.claimLoot(expedition, loot, discard);
    },
    defeat(stores, expedition, cause) {
      calls.defeat += 1;
      return BaseExpeditionService.defeat(stores, expedition, cause);
    },
    returnSafely(stores, expedition, reason) {
      calls.returnSafely += 1;
      return BaseExpeditionService.returnSafely(stores, expedition, reason);
    }
  });
  const clock = RuntimeScheduler.manualClock(options.now === undefined ? 1000 : options.now);
  const scheduler = new RuntimeScheduler.Scheduler({
    clock,
    rng: RuntimeScheduler.seededRng(options.rngSeed || 'task9-world-harness')
  });
  const Engine = {
    scheduler,
    now: () => scheduler.now(),
    schedule: (key, dueAt, fn, scope) => scheduler.schedule(key, dueAt, fn, { scope }),
    cancelTimer: key => scheduler.cancel(key),
    disposeTimerScope: scope => scheduler.disposeScope(scope),
    getGuid: () => 'task9-guid',
    saveGame() { calls.saveGame += 1; return clone(saveResult); },
    updateSlider() {},
    moveStoresView() {}
  };
  const context = {
    console,
    JSON,
    Math,
    Number,
    Object,
    Array,
    String,
    Boolean,
    RegExp,
    isFinite,
    ExpeditionService,
    WorldService,
    EncounterService,
    CombatService,
    SetpieceService,
    Engine,
    $SM: {
      get: key => state[key],
      set: (key, value) => { state[key] = clone(value); },
      setM: (key, value) => { state[key] = clone(value); },
      fireUpdate() {}
    },
    Notifications: { notify(source, message) { calls.notifications.push(message); } },
    GameCoordinator: {
      lockStatus: () => ({ world: false }),
      travelTo: id => calls.travel.push(id)
    },
    DistrictEconomy: { normalize: value => value },
    District: {},
    module: undefined,
    exports: undefined
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(GAME_ROOT, 'script', 'world.js'), 'utf8'), context, {
    filename: 'script/world.js'
  });
  return {
    World: context.World,
    ExpeditionController: context.ExpeditionController,
    state,
    calls,
    clock,
    scheduler,
    setNow(value) { return clock.advanceTo(value); },
    advanceTo(value) { return clock.advanceTo(value); },
    advanceBy(value) { return clock.advanceBy(value); },
    now() { return clock.now(); },
    pendingTimers() { return clock.pendingCount(); },
    scheduledAt(key) { return scheduler.scheduledAt(key); },
    setSaveResult(value) { saveResult = clone(value); },
    snapshot() { return clone(state); }
  };
}

function forceEncounter(h, options = {}) {
  const world = clone(h.state.world);
  const expedition = h.state.expedition;
  const tier = options.tier || 1;
  const biome = options.biome || (tier === 1 ? 'outskirts' : tier === 2 ? 'ruins' : 'gate');
  const counter = options.counter || 0;
  const selected = EncounterService.select({
    seed: options.seed || world.seed,
    scope: 'world',
    tier,
    biome,
    counter,
    trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: true },
    expedition
  });
  assert.equal(selected.ok, true);
  selected.encounter.counter = counter;
  selected.encounter.selectionKey = selected.selectionKey;
  selected.encounter.status = 'offered';
  world.activeEncounter = selected.encounter;
  world.encounterCounter = counter + 1;
  h.state.world = world;
  return selected.encounter;
}

function winCombat(h, startNonce = 1) {
  let nonce = startNonce;
  let now = h.state.world.activeCombat.cooldownUntil.strike || 0;
  while (h.state.world.activeCombat && h.state.world.activeCombat.phase === 'ACTIVE') {
    const result = h.World.combatPlayerAction('strike', nonce, now);
    assert.equal(result.ok, true, result.reason);
    nonce += 1;
    now += 1000;
  }
}

function setPositionAtLandmark(h, id) {
  const world = clone(h.state.world);
  world.position = clone(world.landmarks[id].coordinate);
  h.state.world = world;
}

test('index loads Task 9 services before world.js and public integration survives accepted hazard movement', () => {
  const html = fs.readFileSync(path.join(GAME_ROOT, 'index.html'), 'utf8');
  const combat = html.indexOf('script/combat_service.js');
  const encounters = html.indexOf('script/events/encounters.js');
  const setpieces = html.indexOf('script/events/setpieces.js');
  const worldScript = html.indexOf('script/world.js');
  assert.ok(combat >= 0 && encounters >= 0 && setpieces >= 0);
  assert.ok(combat < worldScript && encounters < worldScript && setpieces < worldScript);

  const h = harness();
  const world = clone(h.state.world);
  const targetX = world.position.x + 1;
  const row = world.rows[world.position.y];
  world.rows[world.position.y] = row.slice(0, targetX) + '!' + row.slice(targetX + 1);
  h.state.world = world;
  const moved = h.World.move('east');
  assert.equal(moved.ok, true);
  assert.equal(moved.hazard, true);
  assert.equal(h.state.world.encounterCounter, 1);
  assert.ok(h.state.world.activeEncounter);
  assert.equal(h.state.world.activeEncounter.counter, 0);
  assert.equal(typeof h.state.world.activeEncounter.selectionKey, 'string');
  assert.equal(h.World.encounterResolutions().length, 3);
});

test('enemy cadence is private, persists a full interval, keeps one logical timer, and attacks automatically once per deadline', () => {
  const source = fs.readFileSync(path.join(GAME_ROOT, 'script', 'world.js'), 'utf8');
  assert.doesNotMatch(source, /face enemy attack/);
  assert.doesNotMatch(source, /combatEnemyAction\s*:/);
  assert.doesNotMatch(source, /completeCurrentLandmark\s*:/);
  assert.doesNotMatch(source, /settleCombatAction\s*:/);
  assert.doesNotMatch(source, /\bpersist\s*:\s*function/);

  const h = harness(undefined, { now: 1000 });
  assert.equal(h.World.combatEnemyAction, undefined);
  assert.equal(h.World.completeCurrentLandmark, undefined);
  assert.equal(h.World.settleCombatAction, undefined);
  assert.equal(h.World.persist, undefined);
  assert.equal(WorldService.completeLandmark, undefined);
  const encounter = forceEncounter(h);
  const started = h.World.fightEncounter();
  const interval = encounter.combat.enemy.attack.cooldownMs;
  assert.equal(started.ok, true);
  assert.equal(h.state.world.activeCombat.cooldownUntil.enemy, 1000 + interval);
  assert.equal(h.scheduledAt('world.combat.enemy'), 1000 + interval);
  assert.equal(h.pendingTimers(), 1);

  h.World.render();
  h.World.render();
  assert.equal(h.pendingTimers(), 1, 'render must replace rather than fan out');
  const healthBefore = h.state.world.activeCombat.playerHp;
  h.advanceBy(interval - 1);
  assert.equal(h.state.world.activeCombat.playerHp, healthBefore);
  h.advanceBy(1);
  assert.ok(h.state.world.activeCombat.playerHp < healthBefore);
  assert.equal(h.state.world.activeCombat.commandNonce, 1);
  assert.equal(h.state.world.activeCombat.cooldownUntil.enemy, h.now() + interval);
  assert.equal(h.scheduledAt('world.combat.enemy'), h.now() + interval);
  assert.equal(h.pendingTimers(), 1);
  h.World.dispose();
  assert.equal(h.pendingTimers(), 0, 'World.dispose must cancel the cadence key');
});

test('enemy cadence rejects a forged future tick that is ahead of the scheduler clock', () => {
  const h = harness(undefined, { now: 1000 });
  forceEncounter(h);
  assert.equal(h.World.fightEncounter().ok, true);
  const deadline = h.state.world.activeCombat.cooldownUntil.enemy;
  const before = h.snapshot();
  const entry = h.scheduler.entries['world.combat.enemy'];
  assert.ok(entry && typeof entry.callback === 'function');

  entry.callback({
    key: 'world.combat.enemy',
    dueAt: deadline,
    now: deadline,
    ticks: 1
  });

  assert.equal(h.now(), 1000);
  assert.deepEqual(h.snapshot(), before);
  assert.equal(h.pendingTimers(), 0, 'an untrusted tick must pause rather than mutate or retry');
});

test('a future enemy operation has no public settlement or generic commit path', () => {
  const h = harness(undefined, { now: 1000 });
  forceEncounter(h);
  assert.equal(h.World.fightEncounter().ok, true);
  const combat = clone(h.state.world.activeCombat);
  const deadline = combat.cooldownUntil.enemy;
  const forged = CombatService.enemyAction(combat, deadline, combat.commandNonce + 1);
  const before = h.snapshot();

  assert.equal(forged.ok, true, 'the pure service may preview a due operation');
  assert.ok(deadline > h.now());
  assert.equal(h.World.settleCombatAction, undefined);
  assert.equal(h.World.persist, undefined);
  assert.deepEqual(h.snapshot(), before);
});

test('landmark completion and commit adapters are private and defeat ignores injected snapshots', () => {
  const h = harness();
  const injectedWorld = clone(h.state.world);
  const target = injectedWorld.landmarks['red-gate'];
  target.status = 'cleared';
  target.completedAt = 42;
  injectedWorld.visitedLandmarks.push('red-gate');
  injectedWorld.clearedLandmarks.push('red-gate');

  assert.equal(WorldService.completeLandmark, undefined);
  assert.equal(h.World.persist, undefined);
  const defeated = h.World.defeat('manual-test', injectedWorld, activeExpedition());
  assert.equal(defeated.ok, true);
  assert.equal(h.state.expedition.status, 'defeated');
  assert.equal(h.state.world.landmarks['red-gate'].status, 'available');
  assert.equal(h.state.world.clearedLandmarks.includes('red-gate'), false);
});

test('reload applies at most one overdue enemy attack and legacy combat receives a persisted full interval first', () => {
  const original = harness(undefined, { now: 1000 });
  const encounter = forceEncounter(original);
  assert.equal(original.World.fightEncounter().ok, true);
  const interval = encounter.combat.enemy.attack.cooldownMs;
  const snapshot = original.snapshot();
  const overdueNow = snapshot.world.activeCombat.cooldownUntil.enemy + interval * 5;

  const overdue = harness(snapshot, { now: overdueNow });
  const healthBefore = overdue.state.world.activeCombat.playerHp;
  overdue.World.render();
  assert.equal(overdue.pendingTimers(), 1);
  overdue.advanceBy(0);
  assert.ok(overdue.state.world.activeCombat.playerHp < healthBefore);
  const afterOne = clone(overdue.state.world.activeCombat);
  assert.equal(afterOne.cooldownUntil.enemy, overdueNow + interval);
  overdue.advanceBy(0);
  assert.deepEqual(overdue.state.world.activeCombat, afterOne, 'overdue intervals must not catch up in a burst');

  const legacySnapshot = clone(snapshot);
  delete legacySnapshot.world.activeCombat.cooldownUntil.enemy;
  const legacy = harness(legacySnapshot, { now: overdueNow });
  const legacyHealth = legacy.state.world.activeCombat.playerHp;
  legacy.World.render();
  assert.equal(legacy.calls.saveGame, 1, 'deadline must commit before the timer is armed');
  assert.equal(legacy.state.world.activeCombat.cooldownUntil.enemy, overdueNow + interval);
  assert.equal(legacy.scheduledAt('world.combat.enemy'), overdueNow + interval);
  legacy.advanceBy(interval - 1);
  assert.equal(legacy.state.world.activeCombat.playerHp, legacyHealth);
  legacy.advanceBy(1);
  assert.ok(legacy.state.world.activeCombat.playerHp < legacyHealth);
});

test('failed automatic enemy persistence restores the snapshot and pauses retries until a later transaction', () => {
  const h = harness(undefined, { now: 1000 });
  forceEncounter(h);
  assert.equal(h.World.fightEncounter().ok, true);
  const deadline = h.state.world.activeCombat.cooldownUntil.enemy;
  const before = h.snapshot();
  h.setSaveResult({ ok: false, reason: 'quota-denied' });
  h.advanceTo(deadline);
  assert.deepEqual(h.snapshot(), before);
  assert.equal(h.pendingTimers(), 0);

  h.World.render();
  h.advanceBy(0);
  assert.deepEqual(h.snapshot(), before, 'render must not retry a paused failed attack');
  assert.equal(h.pendingTimers(), 0);

  h.setSaveResult({ ok: true });
  assert.equal(h.World.combatPlayerAction('strike', 50, h.now()).ok, true);
  assert.equal(h.pendingTimers(), 1, 'a later committed transaction may resume cadence');
  const healthAfterTransaction = h.state.world.activeCombat.playerHp;
  h.advanceBy(0);
  assert.ok(h.state.world.activeCombat.playerHp < healthAfterTransaction);
});

test('fight exposes cooldown and explicit nonce deduplication, wins once, and applies reward once', () => {
  const h = harness();
  forceEncounter(h);
  const started = h.World.fightEncounter();
  assert.equal(started.ok, true);
  assert.ok(h.state.world.activeCombat.playerHp > 0);
  assert.ok(h.state.world.activeCombat.enemyHp > 0);

  const first = h.World.combatPlayerAction('strike', 10, 0);
  assert.equal(first.ok, true);
  const afterFirst = clone(h.state.world.activeCombat);
  const duplicate = h.World.combatPlayerAction('strike', 10, 1000);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(h.state.world.activeCombat, afterFirst);

  const cooldown = h.World.combatPlayerAction('strike', 11, 1);
  assert.equal(cooldown.ok, false);
  assert.equal(cooldown.reason, 'cooldown-active');
  assert.ok(cooldown.remaining > 0);
  assert.deepEqual(h.World.combatActionStatus('strike', 1), {
    eligible: false,
    remaining: cooldown.remaining
  });

  const healthBeforeAttack = h.state.world.activeCombat.playerHp;
  const clothBeforeHeal = h.state.expedition.inventory.cloth;
  h.advanceTo(h.state.world.activeCombat.cooldownUntil.enemy);
  assert.ok(h.state.world.activeCombat.playerHp < healthBeforeAttack);
  assert.equal(h.state.world.activeCombat.commandNonce, 11,
    'automatic enemy nonce must be derived from the latest persisted combat state');
  assert.ok(h.state.world.activeCombat.resolvedNonces.includes(11));
  const healed = h.World.combatHeal('cloth', 21, h.now());
  assert.equal(healed.ok, true);
  assert.ok(healed.healed > 0);
  assert.equal(h.state.expedition.inventory.cloth, clothBeforeHeal - 1);

  winCombat(h, 30);
  assert.equal(h.calls.claimLoot, 1);
  assert.equal(h.state.world.activeCombat, undefined);
  assert.equal(h.state.world.activeEncounter, undefined);
  assert.equal(h.state.world.combatResolution.rewardStatus, 'applied');
  assert.equal(h.pendingTimers(), 0);
  const afterVictory = clone(h.state.expedition.inventory);
  assert.equal(h.World.combatPlayerAction('strike', 99, 9999).reason, 'no-active-combat');
  assert.equal(h.calls.claimLoot, 1);
  assert.deepEqual(h.state.expedition.inventory, afterVictory);
});

test('flee and social resolution synchronize outcomes/costs and return control to World', () => {
  const socialHarness = harness();
  const encounter = forceEncounter(socialHarness);
  const social = EncounterService.availableResolutions(encounter, socialHarness.state.expedition)
    .find(value => value.type === 'social');
  const cost = social.costs[0];
  const before = socialHarness.state.expedition.inventory[cost.resource];
  const socialResult = socialHarness.World.socialEncounter();
  assert.equal(socialResult.ok, true);
  assert.equal(socialHarness.state.expedition.inventory[cost.resource], before - cost.quantity);
  assert.equal(socialHarness.state.expedition.currentWeight,
    BaseExpeditionService.normalize(socialHarness.state.expedition).currentWeight);
  assert.equal(socialHarness.state.world.activeEncounter, undefined);

  let fleeHarness;
  let fleeResult;
  for (let counter = 0; counter < 100; counter += 1) {
    const candidate = harness();
    const selected = forceEncounter(candidate, { counter });
    const preview = EncounterService.resolveNonCombat(selected, 'flight', candidate.state.expedition, {
      seed: candidate.state.world.seed,
      counter
    });
    if (preview.escaped) {
      fleeHarness = candidate;
      fleeResult = candidate.World.fleeEncounter();
      break;
    }
  }
  assert.ok(fleeHarness, 'expected a deterministic successful flight in bounded counters');
  assert.equal(fleeResult.escaped, true);
  assert.equal(fleeHarness.state.world.activeEncounter, undefined);
  assert.equal(fleeHarness.state.world.activeCombat, undefined);
  assert.equal(fleeHarness.state.expedition.status, 'active');
});

test('automatic enemy attack applies mitigation and combat defeat calls World.defeat exactly once, never safe return', () => {
  const expedition = activeExpedition({ equipment: ['evening wear'] });
  const h = harness({
    world: generatedWorld('defeat-seed'), expedition, stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  forceEncounter(h, { tier: 3, biome: 'gate' });
  h.World.fightEncounter();
  const combat = clone(h.state.world.activeCombat);
  const healthBefore = combat.playerHp;
  h.advanceTo(combat.cooldownUntil.enemy);
  assert.equal(healthBefore - h.state.world.activeCombat.playerHp, CombatService.calculateDamage(
    h.state.world.activeEncounter.combat.enemy.attack.max,
    1,
    Math.max(0, h.state.world.activeEncounter.tier - 2)
  ));
  while (h.state.expedition.status === 'active') {
    h.advanceTo(h.state.world.activeCombat.cooldownUntil.enemy);
  }
  assert.equal(h.state.expedition.status, 'defeated');
  assert.equal(h.state.expedition.health, 0);
  assert.equal(h.calls.defeat, 1);
  assert.equal(h.calls.returnSafely, 0);
  assert.equal(h.state.world.combatResolution.rewardStatus, 'defeat');
  assert.equal(h.pendingTimers(), 0);
  h.advanceBy(10000);
  assert.equal(h.calls.defeat, 1);
});

test('full capacity keeps victory loot atomic and offers idempotent abandonment', () => {
  const h = harness({
    world: generatedWorld('full-loot-seed'),
    expedition: activeExpedition({ inventory: { wine: 1, coin: 0, cloth: 0, charm: 0 }, capacity: 1 }),
    stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  forceEncounter(h);
  const before = clone(h.state.expedition.inventory);
  h.World.fightEncounter();
  winCombat(h);
  assert.equal(h.state.world.combatResolution.rewardStatus, 'capacity-exceeded');
  assert.ok(h.state.world.pendingLoot.coin > 0);
  assert.equal(h.pendingTimers(), 0);
  assert.deepEqual(h.state.expedition.inventory, before);
  assert.equal(h.calls.claimLoot, 1);

  const abandoned = h.World.abandonPendingLoot();
  assert.equal(abandoned.ok, true);
  assert.equal(h.state.world.pendingLoot, undefined);
  assert.equal(h.state.world.activeCombat, undefined);
  assert.deepEqual(h.state.expedition.inventory, before);
  assert.equal(h.World.abandonPendingLoot().reason, 'no-pending-loot');
});

test('public pending loot preview exposes exact weight and discard plus claim commits atomically once', () => {
  const pending = pendingLootSnapshot('public-pending-loot');
  const h = harness(pending);
  const before = h.snapshot();
  assert.equal(typeof h.ExpeditionController.previewPendingLoot, 'function');
  assert.equal(typeof h.ExpeditionController.claimPendingLoot, 'function');
  assert.equal(typeof h.ExpeditionController.abandonPendingLoot, 'function');

  const preview = h.ExpeditionController.previewPendingLoot();
  assert.equal(preview.reason, 'capacity-exceeded');
  assert.equal(preview.claimable, false);
  assert.deepEqual(preview.reward, pending.world.pendingLoot);
  assert.equal(preview.currentWeight, pending.expedition.currentWeight);
  assert.equal(preview.capacity, pending.expedition.capacity);
  assert.ok(preview.requiredFreeWeight > 0);
  assert.deepEqual(h.snapshot(), before, 'preview must be read-only');

  const invalid = h.ExpeditionController.claimPendingLoot({ wine: 2 });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.reason, 'discard-exceeds-inventory');
  assert.deepEqual(h.snapshot(), before);
  assert.equal(h.calls.saveGame, 0);

  const claimed = h.ExpeditionController.claimPendingLoot({ wine: 1 });
  assert.equal(claimed.ok, true);
  assert.deepEqual(claimed.discarded, { wine: 1 });
  assert.deepEqual(claimed.added, pending.world.pendingLoot);
  assert.equal(h.state.expedition.inventory.wine, 0);
  assert.equal(h.state.expedition.inventory.coin, pending.world.pendingLoot.coin);
  assert.equal(h.state.world.pendingLoot, undefined);
  assert.equal(h.state.world.activeCombat, undefined);
  assert.equal(h.state.world.activeEncounter, undefined);
  assert.equal(h.state.world.combatResolution.rewardStatus, 'applied');
  assert.equal(h.pendingTimers(), 0);

  const afterClaim = h.snapshot();
  const claimCalls = h.calls.claimLoot;
  assert.equal(h.ExpeditionController.claimPendingLoot({}).reason, 'no-pending-loot');
  assert.equal(h.calls.claimLoot, claimCalls);
  assert.deepEqual(h.snapshot(), afterClaim);
});

test('setpiece maps expedition inventory, persists every scene for reload, charges atomically, clears and resets cooldown', () => {
  const h = harness({
    world: generatedWorld('setpiece-preservation-seed'),
    expedition: activeExpedition({
      inventory: { wine: 12, coin: 10, cloth: 5, charm: 5, relic: 1 }
    }),
    stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  setPositionAtLandmark(h, 'lantern-house');
  const refuge = h.World.activateCurrentLandmark(10);
  assert.equal(refuge.ok, true);
  assert.equal(h.state.world.setpieces.active, null, 'Lantern House must remain immediate');
  assert.equal(h.state.world.clearedLandmarks.includes('lantern-house'), true);
  assert.deepEqual(h.state.expedition.safeReturnPoint, h.state.world.landmarks['lantern-house'].coordinate);

  setPositionAtLandmark(h, 'abandoned-loom');
  const entered = h.World.activateCurrentLandmark(20);
  assert.equal(entered.ok, true);
  assert.equal(h.state.world.setpieces.active.sceneId, 'start');
  assert.equal(h.World.chooseSetpiece('follow-the-thread', 21).ok, true);
  assert.equal(h.state.world.setpieces.active.sceneId, 'weaving-room');

  const reloaded = harness(h.snapshot());
  assert.equal(reloaded.World.activeSetpieceScene().text.length > 0, true);
  assert.equal(reloaded.state.world.setpieces.active.sceneId, 'weaving-room');
  const wineBefore = reloaded.state.expedition.inventory.wine;
  assert.equal(reloaded.World.chooseSetpiece('oil-the-gears', 22).ok, true);
  assert.equal(reloaded.state.expedition.inventory.wine, wineBefore - 1);
  assert.equal(reloaded.state.expedition.inventory.cloth, 9);
  assert.equal(reloaded.state.expedition.inventory.relic, 1);
  assert.equal(reloaded.state.world.setpieces.active.sceneId, 'last-shuttle');
  const completed = reloaded.World.chooseSetpiece('leave-it-resting', 23);
  assert.equal(completed.ok, true);
  assert.equal(completed.persistedBeforeReturn, true);
  assert.equal(reloaded.state.world.setpieces.active, null);
  assert.equal(reloaded.state.world.clearedLandmarks.includes('abandoned-loom'), true);
  assert.equal(reloaded.state.world.setpieces.cooldowns['abandoned-loom'], 300023);

  setPositionAtLandmark(reloaded, 'abandoned-loom');
  const cooling = reloaded.World.activateCurrentLandmark(300022);
  assert.equal(cooling.ok, false);
  assert.equal(cooling.reason, 'setpiece-cooldown-active');
  const reset = reloaded.World.activateCurrentLandmark(300023);
  assert.equal(reset.ok, true);
  assert.equal(reloaded.state.world.setpieces.active.sceneId, 'start');
  assert.equal(reset.setpiece.replay, true);
});

test('Correction C: full Loom rejects both rewards atomically and keeps a reload-safe narrative exit', () => {
  const h = harness({
    world: generatedWorld('setpiece-capacity-seed'),
    expedition: activeExpedition({ inventory: { wine: 5, coin: 0, cloth: 0, charm: 0 }, capacity: 5 }),
    stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  setPositionAtLandmark(h, 'lantern-house');
  h.World.activateCurrentLandmark(1);
  setPositionAtLandmark(h, 'abandoned-loom');
  h.World.activateCurrentLandmark(2);
  h.World.chooseSetpiece('follow-the-thread', 3);

  const fullSnapshot = h.snapshot();
  ['oil-the-gears', 'cut-one-bolt'].forEach((choiceId, index) => {
    const rejected = h.World.chooseSetpiece(choiceId, 4 + index);
    assert.equal(rejected.ok, false, choiceId);
    assert.equal(rejected.reason, 'capacity-exceeded', choiceId);
    assert.deepEqual(h.snapshot(), fullSnapshot, `${choiceId} must be atomic`);
  });

  const inventoryBefore = clone(h.state.expedition.inventory);
  const weightBefore = h.state.expedition.currentWeight;
  const advanced = h.World.chooseSetpiece('read-the-pattern', 6);
  assert.equal(advanced.ok, true);
  assert.equal(h.state.world.setpieces.active.sceneId, 'last-shuttle');
  assert.deepEqual(h.state.expedition.inventory, inventoryBefore);
  assert.equal(h.state.expedition.currentWeight, weightBefore);

  const reloaded = harness(h.snapshot());
  assert.equal(reloaded.World.activeSetpieceScene().text.length > 0, true);
  assert.equal(reloaded.state.world.setpieces.active.sceneId, 'last-shuttle');
  assert.deepEqual(reloaded.state.expedition.inventory, inventoryBefore);
  assert.equal(reloaded.state.expedition.currentWeight, weightBefore);

  const completed = reloaded.World.chooseSetpiece('leave-it-resting', 7);
  assert.equal(completed.ok, true);
  assert.equal(completed.returnToWorld, true);
  assert.equal(reloaded.state.world.setpieces.active, null);
  assert.deepEqual(reloaded.state.expedition.inventory, inventoryBefore);
  assert.equal(reloaded.state.expedition.currentWeight, weightBefore);
});



test('hostile landmark offers its encounter once, records resolution, then resumes the setpiece', () => {
  const h = harness();
  const world = clone(h.state.world);
  ['lantern-house', 'abandoned-loom'].forEach(id => {
    world.landmarks[id].status = 'cleared';
    if (!world.visitedLandmarks.includes(id)) world.visitedLandmarks.push(id);
    if (!world.clearedLandmarks.includes(id)) world.clearedLandmarks.push(id);
  });
  world.position = clone(world.landmarks['old-checkpoint'].coordinate);
  h.state.world = world;

  const offered = h.World.activateCurrentLandmark(100);
  assert.equal(offered.ok, true);
  assert.equal(offered.outcome, 'encounter-offered');
  assert.equal(h.state.world.pendingLandmarkId, 'old-checkpoint');
  assert.equal(h.state.world.activeEncounter.status, 'offered');
  assert.ok(h.state.world.activeEncounter.triggers.includes('accepted-hostile-landmark'));

  const resolved = h.World.socialEncounter();
  assert.equal(resolved.ok, true);
  assert.equal(h.state.world.activeEncounter, undefined);
  assert.equal(h.state.world.pendingLandmarkId, undefined);
  assert.equal(h.state.world.hostileLandmarkEncounters['old-checkpoint'], true);

  const resumed = h.World.activateCurrentLandmark(101);
  assert.equal(resumed.ok, true);
  assert.equal(h.state.world.activeEncounter, undefined);
  assert.equal(h.state.world.setpieces.active.landmarkId, 'old-checkpoint');
  assert.equal(h.state.world.setpieces.active.sceneId, 'start');
});

test('reload restores offered encounter and ACTIVE combat cooldown/nonces without replaying commands', () => {
  const offeredHarness = harness();
  forceEncounter(offeredHarness, { counter: 7 });
  const offeredBefore = offeredHarness.snapshot();
  const offeredReload = harness(offeredBefore);
  assert.deepEqual(offeredReload.state.world.activeEncounter, offeredBefore.world.activeEncounter);
  assert.deepEqual(offeredReload.World.encounterResolutions().map(item => item.type), ['fight', 'flight', 'social']);

  offeredReload.World.fightEncounter();
  const first = offeredReload.World.combatPlayerAction('strike', 41, 0);
  assert.equal(first.ok, true);
  const combatBefore = offeredReload.snapshot();
  const combatReload = harness(combatBefore);
  assert.deepEqual(combatReload.state.world.activeCombat, combatBefore.world.activeCombat);
  assert.equal(combatReload.World.combatActionStatus('strike', 1).remaining,
    combatBefore.world.activeCombat.cooldownUntil.strike - 1);

  const duplicate = combatReload.World.combatPlayerAction('strike', 41, 1000);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(combatReload.state.world.activeCombat, combatBefore.world.activeCombat);
});

test('reload preserves VICTORY pending loot for idempotent abandon or single claim', () => {
  const h = harness({
    world: generatedWorld('pending-loot-reload-seed'),
    expedition: activeExpedition({ inventory: { wine: 1, coin: 0, cloth: 0, charm: 0 }, capacity: 1 }),
    stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  forceEncounter(h);
  h.World.fightEncounter();
  winCombat(h);
  const pendingSnapshot = h.snapshot();
  assert.equal(pendingSnapshot.world.activeCombat.phase, 'VICTORY');
  assert.equal(pendingSnapshot.world.activeCombat.rewardResolved, true);
  assert.ok(pendingSnapshot.world.pendingLoot.coin > 0);

  const abandonReload = harness(pendingSnapshot);
  assert.equal(abandonReload.calls.claimLoot, 0);
  assert.equal(abandonReload.World.abandonPendingLoot().ok, true);
  const afterAbandon = abandonReload.snapshot();
  assert.equal(abandonReload.World.abandonPendingLoot().reason, 'no-pending-loot');
  assert.deepEqual(abandonReload.snapshot(), afterAbandon);

  const claimReload = harness(pendingSnapshot);
  const beforeClaim = clone(claimReload.state.expedition.inventory);
  const claimed = claimReload.World.claimPendingLoot({ wine: 1 });
  assert.equal(claimed.ok, true);
  assert.deepEqual(claimed.discarded, { wine: 1 });
  assert.equal(claimReload.calls.claimLoot, 1);
  assert.equal(claimReload.state.expedition.capacity, pendingSnapshot.expedition.capacity,
    'reload claim must not increase capacity');
  assert.equal(claimReload.state.expedition.inventory.wine, beforeClaim.wine - 1);
  assert.equal(claimReload.state.expedition.inventory.coin,
    beforeClaim.coin + pendingSnapshot.world.pendingLoot.coin);
  const afterClaim = claimReload.snapshot();
  assert.equal(claimReload.World.claimPendingLoot({ wine: 1 }).reason, 'no-pending-loot');
  assert.equal(claimReload.calls.claimLoot, 1);
  assert.deepEqual(claimReload.snapshot(), afterClaim);
});



function prepareFinalStrike(h, startNonce = 500) {
  let nonce = startNonce;
  let now = 0;
  const damage = h.state.world.activeCombat.actions.strike.damage;
  while (h.state.world.activeCombat.enemyHp > damage) {
    const result = h.World.combatPlayerAction('strike', nonce, now);
    assert.equal(result.ok, true, result.reason);
    nonce += 1;
    now += 1000;
  }
  return { nonce, now };
}

test('save failure rolls back social costs and setpiece scene/cost transitions', () => {
  const social = harness();
  forceEncounter(social);
  const socialBefore = social.snapshot();
  social.setSaveResult({ ok: false, reason: 'quota-denied' });
  const socialResult = social.World.socialEncounter();
  assert.equal(socialResult.ok, false);
  assert.equal(socialResult.reason, 'save-failed');
  assert.equal(socialResult.rolledBack, true);
  assert.deepEqual(social.snapshot(), socialBefore);

  const setpiece = harness({
    world: generatedWorld('setpiece-save-failure-seed'),
    expedition: activeExpedition(), stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  const world = clone(setpiece.state.world);
  world.landmarks['lantern-house'].status = 'cleared';
  world.visitedLandmarks.push('lantern-house');
  world.clearedLandmarks.push('lantern-house');
  world.position = clone(world.landmarks['abandoned-loom'].coordinate);
  setpiece.state.world = world;
  assert.equal(setpiece.World.activateCurrentLandmark(1).ok, true);
  assert.equal(setpiece.World.chooseSetpiece('follow-the-thread', 2).ok, true);
  const setpieceBefore = setpiece.snapshot();
  setpiece.setSaveResult({ ok: false, reason: 'read-back-invalid' });
  const choice = setpiece.World.chooseSetpiece('oil-the-gears', 3);
  assert.equal(choice.ok, false);
  assert.equal(choice.reason, 'save-failed');
  assert.deepEqual(setpiece.snapshot(), setpieceBefore);
});

test('save failure rolls back both direct victory and pending-loot victory boundaries', () => {
  [
    { seed: 'victory-save-failure', inventory: { wine: 5, coin: 0, cloth: 0, charm: 0 }, capacity: 40 },
    { seed: 'pending-save-failure', inventory: { wine: 1, coin: 0, cloth: 0, charm: 0 }, capacity: 1 }
  ].forEach(fixture => {
    const h = harness({
      world: generatedWorld(fixture.seed),
      expedition: activeExpedition({ inventory: fixture.inventory, capacity: fixture.capacity }),
      stores: {},
      district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
    });
    forceEncounter(h);
    assert.equal(h.World.fightEncounter().ok, true);
    const final = prepareFinalStrike(h);
    const before = h.snapshot();
    h.setSaveResult({ ok: false, reason: 'quota-denied' });
    const failed = h.World.combatPlayerAction('strike', final.nonce, final.now);
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, 'save-failed');
    assert.equal(failed.rolledBack, true);
    assert.deepEqual(h.snapshot(), before);

    h.setSaveResult({ ok: true });
    const retried = h.World.combatPlayerAction('strike', final.nonce, final.now);
    assert.equal(retried.ok, true);
    if (fixture.capacity === 1) {
      assert.equal(h.state.world.activeCombat.phase, 'VICTORY');
      assert.equal(h.state.world.combatResolution.rewardStatus, 'capacity-exceeded');
      assert.ok(h.state.world.pendingLoot.coin > 0);
    } else {
      assert.equal(h.state.world.activeCombat, undefined);
      assert.equal(h.state.world.combatResolution.rewardStatus, 'applied');
    }
  });
});



function prepareFinalEnemyAttack(h) {
  const combat = h.state.world.activeCombat;
  const damage = CombatService.calculateDamage(
    combat.enemyAttack.damage, combat.playerMitigation, combat.enemyAttack.armorPenetration);
  while (h.state.world.activeCombat.playerHp > damage) {
    h.advanceTo(h.state.world.activeCombat.cooldownUntil.enemy);
  }
  return { deadline: h.state.world.activeCombat.cooldownUntil.enemy };
}

function pendingLootSnapshot(seed) {
  const h = harness({
    world: generatedWorld(seed),
    expedition: activeExpedition({ inventory: { wine: 1, coin: 0, cloth: 0, charm: 0 }, capacity: 1 }),
    stores: {},
    district: { unlocks: { expedition: true }, buildings: { 'road-office': 1 } }
  });
  forceEncounter(h);
  assert.equal(h.World.fightEncounter().ok, true);
  winCombat(h);
  assert.equal(h.state.world.activeCombat.phase, 'VICTORY');
  return h.snapshot();
}

test('save failure rolls back defeat, claim, abandon, refuge, and hostile offer boundaries', () => {
  const defeat = harness();
  forceEncounter(defeat, { tier: 3, biome: 'gate' });
  assert.equal(defeat.World.fightEncounter().ok, true);
  const finalEnemy = prepareFinalEnemyAttack(defeat);
  const defeatBefore = defeat.snapshot();
  defeat.setSaveResult({ ok: false, reason: 'quota-denied' });
  defeat.advanceTo(finalEnemy.deadline);
  assert.deepEqual(defeat.snapshot(), defeatBefore);
  assert.deepEqual(defeat.calls.travel, []);
  assert.deepEqual(defeat.calls.notifications, []);
  assert.equal(defeat.pendingTimers(), 0);

  const defeatReload = harness(defeatBefore, { now: defeat.now() });
  defeatReload.World.render();
  defeatReload.advanceBy(0);
  assert.equal(defeatReload.state.expedition.status, 'defeated');
  assert.deepEqual(defeatReload.calls.travel, ['district']);

  const pending = pendingLootSnapshot('remaining-terminal-rollbacks');
  const claim = harness(pending);
  const claimBefore = claim.snapshot();
  claim.setSaveResult({ ok: false, reason: 'read-back-invalid' });
  assert.equal(claim.World.claimPendingLoot({ wine: 1 }).reason, 'save-failed');
  assert.deepEqual(claim.snapshot(), claimBefore);
  claim.setSaveResult({ ok: true });
  const committedClaim = claim.World.claimPendingLoot({ wine: 1 });
  assert.equal(committedClaim.ok, true);
  assert.deepEqual(committedClaim.discarded, { wine: 1 });
  assert.equal(claim.World.claimPendingLoot({}).reason, 'no-pending-loot');

  const abandon = harness(pending);
  const abandonBefore = abandon.snapshot();
  abandon.setSaveResult({ ok: false, reason: 'quota-denied' });
  assert.equal(abandon.World.abandonPendingLoot().reason, 'save-failed');
  assert.deepEqual(abandon.snapshot(), abandonBefore);
  abandon.setSaveResult({ ok: true });
  assert.equal(abandon.World.abandonPendingLoot().ok, true);
  assert.equal(abandon.World.abandonPendingLoot().reason, 'no-pending-loot');

  const refuge = harness();
  setPositionAtLandmark(refuge, 'lantern-house');
  const refugeBefore = refuge.snapshot();
  refuge.setSaveResult({ ok: false, reason: 'quota-denied' });
  assert.equal(refuge.World.activateCurrentLandmark(1).reason, 'save-failed');
  assert.deepEqual(refuge.snapshot(), refugeBefore);
  assert.deepEqual(refuge.calls.notifications, []);
  refuge.setSaveResult({ ok: true });
  assert.equal(refuge.World.activateCurrentLandmark(1).ok, true);
  assert.equal(refuge.state.world.clearedLandmarks.includes('lantern-house'), true);

  const hostile = harness();
  const hostileWorld = clone(hostile.state.world);
  ['lantern-house', 'abandoned-loom'].forEach(id => {
    hostileWorld.landmarks[id].status = 'cleared';
    hostileWorld.visitedLandmarks.push(id);
    hostileWorld.clearedLandmarks.push(id);
  });
  hostileWorld.position = clone(hostileWorld.landmarks['old-checkpoint'].coordinate);
  hostile.state.world = hostileWorld;
  const hostileBefore = hostile.snapshot();
  hostile.setSaveResult({ ok: false, reason: 'quota-denied' });
  assert.equal(hostile.World.activateCurrentLandmark(2).reason, 'save-failed');
  assert.deepEqual(hostile.snapshot(), hostileBefore);
  assert.deepEqual(hostile.calls.notifications, []);
  hostile.setSaveResult({ ok: true });
  const offered = hostile.World.activateCurrentLandmark(2);
  assert.equal(offered.ok, true);
  assert.equal(offered.outcome, 'encounter-offered');
  assert.equal(hostile.state.world.pendingLandmarkId, 'old-checkpoint');
});
