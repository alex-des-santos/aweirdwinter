'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const DistrictEconomy = require('../script/district_economy.js');

const PROPERTY_SEED = 30512005;
const PROPERTY_CASES = 400;

const assignmentsArbitrary = fc.tuple(
  fc.integer({ min: 0, max: 4 }),
  fc.integer({ min: 0, max: 4 }),
  fc.integer({ min: 0, max: 4 }),
  fc.integer({ min: 0, max: 4 })
).filter(values => values.reduce((sum, value) => sum + value, 0) <= 4);

const storesArbitrary = fc.record({
  wine: fc.integer({ min: 0, max: 100000 }),
  coin: fc.integer({ min: 0, max: 100000 }),
  charm: fc.integer({ min: 0, max: 100000 }),
  cloth: fc.integer({ min: 0, max: 100000 })
});

function stateWithAssignments(values) {
  let state = DistrictEconomy.unlock(DistrictEconomy.createState(0), 0).state;
  DistrictEconomy.JobOrder.forEach((jobId, index) => {
    state = DistrictEconomy.assign(state, jobId, values[index], 0).state;
  });
  return state;
}

function assertWithReproduction(property) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `Property 3 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/income_idempotence.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirements 3.5, 12.5**
test(`Property 3: income idempotence (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(
    assignmentsArbitrary,
    storesArbitrary,
    fc.integer({ min: 0, max: DistrictEconomy.Rules.MAX_CATCH_UP_MS }),
    (assignments, stores, now) => {
      const state = stateWithAssignments(assignments);
      const first = DistrictEconomy.collect(state, stores, now);
      const second = DistrictEconomy.collect(first.state, first.stores, now);

      assert.equal(first.ok, true);
      assert.equal(second.ok, true);
      assert.deepEqual(second.stores, first.stores);
      assert.deepEqual(second.state, first.state);
      assert.deepEqual(second.delta, { wine: 0, coin: 0, charm: 0, cloth: 0 });
    }
  ));
});
