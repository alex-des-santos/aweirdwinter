'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const ExpeditionService = require('../script/expedition_service.js');

const PROPERTY_SEED = 50512004;
const PROPERTY_CASES = 400;
const resources = Object.keys(ExpeditionService.Rules.SUPPLY_WEIGHTS);

const loadoutArbitrary = fc.record({
  wine: fc.integer({ min: 1, max: 30 }),
  cloth: fc.integer({ min: 0, max: 20 }),
  coin: fc.integer({ min: 0, max: 40 }),
  charm: fc.integer({ min: 0, max: 30 })
}).filter(inventory => ExpeditionService.calculateWeight(inventory, []) <= ExpeditionService.Rules.BASE_CAPACITY);

function assertWithReproduction(property) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `Property 5 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/embark_conservation.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirements 4.4, 4.6**
test(`Property 5: embark conservation (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(
    loadoutArbitrary,
    fc.record({ wine: fc.integer({ min: 0, max: 1000 }), cloth: fc.integer({ min: 0, max: 1000 }),
      coin: fc.integer({ min: 0, max: 1000 }), charm: fc.integer({ min: 0, max: 1000 }) }),
    (inventory, surplus) => {
      const stores = {};
      resources.forEach(id => { stores[id] = inventory[id] + surplus[id]; });
      const snapshot = JSON.parse(JSON.stringify(stores));
      const embarked = ExpeditionService.embark(stores, {}, { inventory }, { capacity: 40 });
      assert.equal(embarked.ok, true);
      resources.forEach(id => {
        assert.equal(snapshot[id] - embarked.stores[id], inventory[id]);
        assert.equal(embarked.expedition.inventory[id], inventory[id]);
      });
      const returned = ExpeditionService.returnSafely(embarked.stores, embarked.expedition);
      assert.equal(returned.ok, true);
      resources.forEach(id => assert.equal(returned.stores[id], snapshot[id]));
      assert.deepEqual(stores, snapshot, 'operations must not mutate source stores');
    }
  ));
});
