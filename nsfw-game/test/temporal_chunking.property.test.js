'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const DistrictEconomy = require('../script/district_economy.js');

const PROPERTY_SEED = 40512007;
const PROPERTY_CASES = 400;

const assignmentsArbitrary = fc.tuple(
  fc.integer({ min: 0, max: 4 }),
  fc.integer({ min: 0, max: 4 }),
  fc.integer({ min: 0, max: 4 }),
  fc.integer({ min: 0, max: 4 })
).filter(values => values.reduce((sum, value) => sum + value, 0) <= 4);

const elapsedArbitrary = fc.record({
  first: fc.integer({ min: 0, max: DistrictEconomy.Rules.MAX_CATCH_UP_MS }),
  second: fc.integer({ min: 0, max: DistrictEconomy.Rules.MAX_CATCH_UP_MS })
}).filter(value => value.first + value.second <= DistrictEconomy.Rules.MAX_CATCH_UP_MS);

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
      `Property 4 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/temporal_chunking.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirements 3.5, 3.10**
test(`Property 4: temporal chunking independence (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(assignmentsArbitrary, elapsedArbitrary, (assignments, elapsed) => {
    const state = stateWithAssignments(assignments);
    const stores = { wine: 0, coin: 0, charm: 0, cloth: 0 };
    const t1 = elapsed.first;
    const t2 = elapsed.first + elapsed.second;

    const single = DistrictEconomy.collect(state, stores, t2);
    const firstChunk = DistrictEconomy.collect(state, stores, t1);
    const chunked = DistrictEconomy.collect(firstChunk.state, firstChunk.stores, t2);

    assert.equal(single.ok, true);
    assert.equal(chunked.ok, true);
    assert.deepEqual(chunked.stores, single.stores);
    assert.deepEqual(chunked.state.productionTimestamps, single.state.productionTimestamps);
    assert.equal(chunked.state.lastCollectedAt, single.state.lastCollectedAt);
  }));
});
