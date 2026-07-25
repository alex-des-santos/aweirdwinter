'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const fc = require('fast-check');
const SetpieceService = require('../script/events/setpieces.js');

const GAME_ROOT = path.resolve(__dirname, '..');
const PROPERTY_SEED = 9000406;
const PROPERTY_CASES = 200;

function chooseOk(state, choiceId, now) {
  const result = SetpieceService.choose(state, choiceId, now);
  assert.equal(result.ok, true, `${choiceId}: ${result.reason || 'choice rejected'}`);
  return result;
}

function finishLanternHouse(state, now = 1) {
  let result = SetpieceService.enter(state, 'lantern-house', now);
  assert.equal(result.ok, true);
  result = chooseOk(result.state, 'step-inside', now);
  return chooseOk(result.state, 'mark-the-road', now);
}

function activeState(setpieceId, sceneId, stores) {
  const state = SetpieceService.createInitialState(stores);
  state.setpieces.active = { setpieceId, landmarkId: setpieceId, sceneId };
  return state;
}

function assertProperty(property, name) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `${name} failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/setpiece_service.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

test('9.4 registry defines and validates exactly the six landmark contracts', () => {
  const expected = [
    ['lantern-house', 'early', 'safe-refuge'],
    ['abandoned-loom', 'early', 'resource'],
    ['old-checkpoint', 'mid', 'hostile'],
    ['night-market', 'mid', 'social'],
    ['quiet-hospital', 'late', 'lore'],
    ['red-gate', 'late', 'final-gate']
  ];
  const definitions = SetpieceService.Registry.all();

  assert.deepEqual(
    definitions.map(definition => [definition.id, definition.progression, definition.type]),
    expected
  );
  assert.equal(SetpieceService.validateAll({
    assetExists: relativePath => fs.existsSync(path.join(GAME_ROOT, relativePath))
  }).length, 0);
  assert.deepEqual(SetpieceService.Schema.resources.slice().sort(), ['charm', 'cloth', 'coin', 'wine']);
  assert.equal(SetpieceService.Registry.get('not-a-landmark'), null);
});

test('9.4 scenes are connected, deterministic, cost-transparent, and use mapped local portraits', () => {
  SetpieceService.Definitions.forEach(definition => {
    const sceneIds = Object.keys(definition.scenes);
    if (definition.type !== 'safe-refuge') assert.ok(sceneIds.length >= 3, definition.id);

    sceneIds.forEach(sceneId => {
      const scene = definition.scenes[sceneId];
      assert.ok(scene.text.length > 0, `${definition.id}.${sceneId}`);
      if (scene.character) {
        assert.equal(scene.image, SetpieceService.Portraits[scene.character]);
        assert.ok(scene.image.startsWith('img/'));
        assert.ok(fs.existsSync(path.join(GAME_ROOT, scene.image)));
      }
      Object.values(scene.choices).forEach(choice => {
        assert.equal(typeof choice.nextScene, 'string');
        assert.ok(choice.nextScene === 'end' || definition.scenes[choice.nextScene]);
        assert.ok(choice.condition.length > 0);
        assert.ok(choice.consequence.length > 0);
        Object.entries(choice.cost || {}).forEach(([resource, quantity]) => {
          assert.match(choice.condition, new RegExp(`${quantity} ${resource}`));
        });
      });
    });
  });
});

test('9.4 choices expose eligibility before selection and reject missing resources', () => {
  const state = activeState('night-market', 'patrons-stall', { coin: 2, charm: 0 });
  const scene = SetpieceService.presentScene(state, 'night-market', 'patrons-stall');

  assert.equal(scene.choices['buy-the-map'].cost.coin, 3);
  assert.equal(scene.choices['buy-the-map'].condition, 'requires 3 coin');
  assert.match(scene.choices['buy-the-map'].consequence, /route/);
  assert.equal(scene.choices['buy-the-map'].eligible, false);
  assert.equal(scene.choices['buy-the-map'].unavailableReason, 'insufficient-resource');
  assert.equal(scene.choices['listen-from-rain'].eligible, true);

  const before = structuredClone(state);
  const rejected = SetpieceService.choose(state, 'buy-the-map', 10);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'insufficient-resource');
  assert.deepEqual(rejected.state, before);
  assert.deepEqual(state, before, 'input snapshot must not be mutated');
});

test('9.5 one-shot completion persists before map return and revisits are cleared', () => {
  const initial = SetpieceService.createInitialState({ wine: 2 });
  const completed = finishLanternHouse(initial, 25);

  assert.equal(completed.outcome, 'cleared');
  assert.equal(completed.returnToWorld, true);
  assert.equal(completed.persistedBeforeReturn, true);
  assert.equal(completed.state.setpieces.completed['lantern-house'], true);
  assert.deepEqual(completed.state.setpieces.completions['lantern-house'], {
    count: 1,
    lastCompletedAt: 25
  });
  assert.equal(completed.state.setpieces.safeReturnPoint, 'lantern-house');
  assert.equal(completed.state.setpieces.unlocks['abandoned-loom'], true);
  assert.equal(completed.state.setpieces.active, null);

  const revisit = SetpieceService.enter(completed.state, 'lantern-house', 26);
  assert.equal(revisit.ok, true);
  assert.equal(revisit.outcome, 'cleared');
  assert.equal(revisit.replay, false);
  assert.equal(revisit.scene, null);
  assert.deepEqual(revisit.state, completed.state);
});

test('9.5 repeatable setpiece applies cooldown and resets deterministically', () => {
  let result = finishLanternHouse(SetpieceService.createInitialState({ wine: 2 }), 100);
  result = SetpieceService.enter(result.state, 'abandoned-loom', 101);
  result = chooseOk(result.state, 'follow-the-thread', 101);
  result = chooseOk(result.state, 'oil-the-gears', 102);
  result = chooseOk(result.state, 'leave-it-resting', 103);

  assert.equal(result.outcome, 'cooldown');
  assert.equal(result.state.stores.wine, 1);
  assert.equal(result.state.stores.cloth, 4);
  assert.equal(result.state.setpieces.completed['abandoned-loom'], undefined);
  assert.equal(result.state.setpieces.completions['abandoned-loom'].count, 1);
  assert.equal(result.cooldownUntil, 300103);
  assert.equal(result.state.setpieces.unlocks['old-checkpoint'], true);

  const snapshot = structuredClone(result.state);
  const coolingDown = SetpieceService.enter(result.state, 'abandoned-loom', 300102);
  assert.equal(coolingDown.ok, false);
  assert.equal(coolingDown.reason, 'setpiece-cooldown-active');
  assert.deepEqual(coolingDown.state, snapshot);

  const reset = SetpieceService.enter(result.state, 'abandoned-loom', 300103);
  assert.equal(reset.ok, true);
  assert.equal(reset.replay, true);
  assert.equal(reset.state.setpieces.active.sceneId, 'start');
  assert.equal(reset.state.setpieces.cooldowns['abandoned-loom'], undefined);
});

test('active repeatable cooldown rejects choose without mutating state', () => {
  const state = activeState('abandoned-loom', 'weaving-room', {
    wine: 1, coin: 0, cloth: 0, charm: 0
  });
  state.setpieces.completions['abandoned-loom'] = { count: 1, lastCompletedAt: 20 };
  state.setpieces.completedAt['abandoned-loom'] = 20;
  state.setpieces.cooldowns['abandoned-loom'] = 300020;
  const before = structuredClone(state);

  const rejected = SetpieceService.choose(state, 'oil-the-gears', 20);

  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'setpiece-cooldown-active');
  assert.equal(rejected.cooldownUntil, 300020);
  assert.deepEqual(rejected.state, before);
  assert.deepEqual(state, before, 'input snapshot must not be mutated');
});

test('fractional repeatable cooldown cannot advance choose or mutate state', () => {
  const state = activeState('abandoned-loom', 'weaving-room', {
    wine: 1, coin: 0, cloth: 0, charm: 0
  });
  state.setpieces.completions['abandoned-loom'] = { count: 1, lastCompletedAt: 20 };
  state.setpieces.completedAt['abandoned-loom'] = 20;
  state.setpieces.cooldowns['abandoned-loom'] = 300020.5;
  const before = structuredClone(state);

  const rejected = SetpieceService.choose(state, 'oil-the-gears', 20);

  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'setpiece-cooldown-active');
  assert.equal(rejected.cooldownUntil, 300020.5);
  assert.deepEqual(rejected.state, before);
  assert.deepEqual(state, before, 'input snapshot must not be mutated');
});

test('Correction C: full Loom has a resource-neutral narrative route that survives reload', () => {
  const state = activeState('abandoned-loom', 'weaving-room', {
    wine: 5, coin: 0, cloth: 0, charm: 0
  });
  const scene = SetpieceService.presentScene(state, 'abandoned-loom', 'weaving-room');

  assert.deepEqual(scene.choices['oil-the-gears'].effects.reward, { cloth: 4 });
  assert.deepEqual(scene.choices['cut-one-bolt'].effects.reward, { cloth: 1 });
  assert.equal(scene.choices['read-the-pattern'].cost, undefined);
  assert.equal(scene.choices['read-the-pattern'].effects, undefined);

  const storesBefore = structuredClone(state.stores);
  const advanced = SetpieceService.choose(state, 'read-the-pattern', 104);
  assert.equal(advanced.ok, true);
  assert.equal(advanced.state.setpieces.active.sceneId, 'last-shuttle');
  assert.deepEqual(advanced.state.stores, storesBefore);
  assert.deepEqual(state.stores, storesBefore, 'input snapshot must not be mutated');

  const reloaded = structuredClone(advanced.state);
  const completed = SetpieceService.choose(reloaded, 'leave-it-resting', 105);
  assert.equal(completed.ok, true);
  assert.equal(completed.returnToWorld, true);
  assert.equal(completed.state.setpieces.active, null);
  assert.deepEqual(completed.state.stores, storesBefore);
});

test('9.5 progression is recoverable and flags/unlocks are monotonic through the final gate', () => {
  let result = finishLanternHouse(SetpieceService.createInitialState({ wine: 0, coin: 0, charm: 0, cloth: 0 }), 1);
  const seenTrueFlags = new Set(Object.keys(result.state.setpieces.flags).filter(key => result.state.setpieces.flags[key]));
  const seenTrueUnlocks = new Set(Object.keys(result.state.setpieces.unlocks).filter(key => result.state.setpieces.unlocks[key]));

  const route = [
    ['abandoned-loom', ['follow-the-thread', 'cut-one-bolt', 'leave-it-resting']],
    ['old-checkpoint', ['approach-barricade', 'break-chain', 'take-the-east-road']],
    ['night-market', ['enter-the-aisle', 'listen-from-rain', 'keep-the-map-dry']],
    ['quiet-hospital', ['open-the-ward', 'read-the-impressions', 'carry-the-truth']],
    ['red-gate', ['read-the-inscription', 'name-the-roads', 'mark-the-threshold']]
  ];

  route.forEach(([setpieceId, choices], routeIndex) => {
    result = SetpieceService.enter(result.state, setpieceId, 10 + routeIndex);
    assert.equal(result.ok, true, setpieceId);
    choices.forEach(choiceId => {
      result = chooseOk(result.state, choiceId, 10 + routeIndex);
      seenTrueFlags.forEach(flag => assert.equal(result.state.setpieces.flags[flag], true, flag));
      seenTrueUnlocks.forEach(unlock => assert.equal(result.state.setpieces.unlocks[unlock], true, unlock));
      Object.keys(result.state.setpieces.flags).forEach(flag => {
        if (result.state.setpieces.flags[flag]) seenTrueFlags.add(flag);
      });
      Object.keys(result.state.setpieces.unlocks).forEach(unlock => {
        if (result.state.setpieces.unlocks[unlock]) seenTrueUnlocks.add(unlock);
      });
    });
  });

  assert.equal(result.state.setpieces.completed['red-gate'], true);
  assert.equal(result.state.setpieces.flags['sickness-revealed'], true);
  assert.equal(result.state.setpieces.flags['red-gate-reached'], true);
  assert.equal(result.state.setpieces.unlocks['red-gate'], true);
  assert.equal(result.state.setpieces.unlocks['final-arc-introduction'], true);
  assert.deepEqual(SetpieceService.validateProgressionProvenance(result.state.setpieces), []);
  assert.ok(result.state.stores.wine >= 0);
  assert.ok(result.state.stores.coin >= 0);
  assert.ok(result.state.stores.charm >= 0);
  assert.ok(result.state.stores.cloth >= 0);
});

test('9.11.4 Red Gate entry and persisted effects require explicit Quiet Hospital provenance', () => {
  const forgedPrerequisite = SetpieceService.createInitialState();
  forgedPrerequisite.setpieces.completed['quiet-hospital'] = true;
  forgedPrerequisite.setpieces.completions['quiet-hospital'] = {
    count: 1, lastCompletedAt: 10
  };
  forgedPrerequisite.setpieces.completedAt['quiet-hospital'] = 10;
  const before = structuredClone(forgedPrerequisite);
  const denied = SetpieceService.enter(forgedPrerequisite, 'red-gate', 11);
  assert.equal(denied.ok, false);
  assert.equal(denied.reason, 'setpiece-prerequisites-missing');
  assert.ok(denied.missing.includes('flag:sickness-revealed'));
  assert.ok(denied.missing.includes('unlock:red-gate'));
  assert.deepEqual(denied.state, before);
  assert.deepEqual(forgedPrerequisite, before);

  const forgedUnlock = SetpieceService.createInitialState();
  forgedUnlock.setpieces.unlocks['red-gate'] = true;
  const unlockErrors = SetpieceService.validateProgressionProvenance(
    forgedUnlock.setpieces);
  assert.ok(unlockErrors.some(error => /quiet-hospital/.test(error)));
  assert.ok(unlockErrors.some(error => /sickness-revealed/.test(error)));

  const forgedFinalArc = SetpieceService.createInitialState();
  forgedFinalArc.setpieces.unlocks['final-arc-introduction'] = true;
  const finalErrors = SetpieceService.validateProgressionProvenance(
    forgedFinalArc.setpieces);
  assert.ok(finalErrors.some(error => /red-gate/.test(error)));
  assert.ok(finalErrors.some(error => /red-gate-reached/.test(error)));
});

test('Property 2: every generated setpiece cost preserves non-negative stores', () => {
  const costChoices = [
    { setpieceId: 'abandoned-loom', sceneId: 'weaving-room', choiceId: 'oil-the-gears' },
    { setpieceId: 'old-checkpoint', sceneId: 'barricade', choiceId: 'pay-bandages' },
    { setpieceId: 'night-market', sceneId: 'patrons-stall', choiceId: 'buy-the-map' },
    { setpieceId: 'night-market', sceneId: 'patrons-stall', choiceId: 'trade-a-secret' },
    { setpieceId: 'quiet-hospital', sceneId: 'sealed-ward', choiceId: 'unseal-the-ledger' }
  ];
  const storesArbitrary = fc.record({
    wine: fc.integer({ min: 0, max: 20 }),
    coin: fc.integer({ min: 0, max: 20 }),
    charm: fc.integer({ min: 0, max: 20 }),
    cloth: fc.integer({ min: 0, max: 20 })
  });

  assertProperty(fc.property(
    fc.constantFrom(...costChoices),
    storesArbitrary,
    fc.integer({ min: 0, max: 1000000 }),
    (selection, stores, now) => {
      const state = activeState(selection.setpieceId, selection.sceneId, stores);
      const before = structuredClone(state);
      const result = SetpieceService.choose(state, selection.choiceId, now);
      Object.values(result.state.stores).forEach(value => assert.ok(value >= 0));
      assert.deepEqual(state, before, 'operation mutated its input');
      if (!result.ok) assert.deepEqual(result.state, before);
    }
  ), 'Property 2');
});

test('Property 6: invalid or ineligible generated choices have no effect', () => {
  const storesArbitrary = fc.record({
    wine: fc.integer({ min: 0, max: 20 }),
    coin: fc.integer({ min: 0, max: 20 }),
    charm: fc.integer({ min: 0, max: 20 }),
    cloth: fc.integer({ min: 0, max: 20 })
  });

  assertProperty(fc.property(
    storesArbitrary,
    fc.integer({ min: 0, max: 1000000 }),
    fc.integer({ min: 0, max: 1000000 }),
    (stores, suffix, now) => {
      const state = activeState('night-market', 'patrons-stall', stores);
      const before = structuredClone(state);
      const result = SetpieceService.choose(state, `invalid-choice-${suffix}`, now);
      assert.equal(result.ok, false);
      assert.equal(result.reason, 'unknown-choice');
      assert.deepEqual(result.state, before);
      assert.deepEqual(state, before);
    }
  ), 'Property 6 invalid choice');

  const insufficientCases = [
    ['abandoned-loom', 'weaving-room', 'oil-the-gears', 'wine', 1],
    ['old-checkpoint', 'barricade', 'pay-bandages', 'cloth', 2],
    ['night-market', 'patrons-stall', 'buy-the-map', 'coin', 3],
    ['night-market', 'patrons-stall', 'trade-a-secret', 'charm', 2],
    ['quiet-hospital', 'sealed-ward', 'unseal-the-ledger', 'charm', 1]
  ];
  insufficientCases.forEach(([setpieceId, sceneId, choiceId, resource, cost]) => {
    const stores = { wine: 20, coin: 20, charm: 20, cloth: 20 };
    stores[resource] = cost - 1;
    const state = activeState(setpieceId, sceneId, stores);
    const before = structuredClone(state);
    const result = SetpieceService.choose(state, choiceId, 99);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'insufficient-resource');
    assert.deepEqual(result.state, before);
  });

  const locked = SetpieceService.createInitialState({ wine: 5 });
  const lockedBefore = structuredClone(locked);
  const rejectedEntry = SetpieceService.enter(locked, 'red-gate', 5);
  assert.equal(rejectedEntry.ok, false);
  assert.equal(rejectedEntry.reason, 'setpiece-prerequisites-missing');
  assert.deepEqual(rejectedEntry.state, lockedBefore);
});

test('factory facade follows enter/choose/complete contract without leaking mutable state', () => {
  const service = SetpieceService.createService(SetpieceService.createInitialState(), { now: () => 7 });
  const entered = service.enter('lantern-house');
  assert.equal(entered.ok, true);
  const leaked = service.getState();
  leaked.stores.wine = 999;
  assert.equal(service.getState().stores.wine, 0);
  assert.equal(service.choose('step-inside').ok, true);
  const completed = service.complete('lantern-house');
  assert.equal(completed.ok, true);
  assert.equal(service.getState().setpieces.completed['lantern-house'], true);
});
