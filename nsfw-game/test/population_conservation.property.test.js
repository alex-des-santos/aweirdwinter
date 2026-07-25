'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const DistrictEconomy = require('../script/district_economy.js');

const PROPERTY_SEED = 10306007;
const PROPERTY_CASES = 400;
const MAX_SEQUENCE_LENGTH = 100;

const operationArbitrary = fc.array(fc.oneof(
  fc.record({
    kind: fc.constant('assign'),
    jobId: fc.constantFrom(...DistrictEconomy.JobOrder),
    count: fc.integer({ min: 0, max: 12 })
  }),
  fc.record({
    kind: fc.constant('unassign'),
    jobId: fc.constantFrom(...DistrictEconomy.JobOrder),
    count: fc.integer({ min: 0, max: 12 })
  }),
  fc.record({ kind: fc.constant('load') }),
  fc.record({ kind: fc.constant('loss'), count: fc.integer({ min: 0, max: 30 }) })
), { minLength: 1, maxLength: MAX_SEQUENCE_LENGTH });

const stateArbitrary = fc.record({
  tenements: fc.integer({ min: 0, max: 5 }),
  watchPosts: fc.integer({ min: 0, max: 3 })
}).chain(shape => {
  const capacity = DistrictEconomy.Rules.INITIAL_CAPACITY +
    shape.tenements * DistrictEconomy.Rules.CAPACITY_PER_TENEMENT;
  return fc.integer({ min: 0, max: capacity }).map(population => ({ ...shape, population, capacity }));
}).map(({ tenements, watchPosts, population, capacity }) => DistrictEconomy.normalize({
  unlocked: true,
  population,
  capacity,
  assignments: {},
  buildings: {
    tenement: tenements,
    workroom: 0,
    'watch-post': watchPosts,
    'road-office': 0
  },
  productionTimestamps: {},
  lastCollectedAt: 0,
  unlocks: {}
}, 0));

function assertConservation(state, trace) {
  const assigned = DistrictEconomy.assignedPopulation(state);
  const unassigned = DistrictEconomy.availablePopulation(state);
  assert.equal(assigned + unassigned, state.population, `${trace}: population must be conserved`);
  assert.ok(assigned >= 0 && unassigned >= 0 && state.population >= 0,
    `${trace}: population terms must remain non-negative`);
  assert.deepEqual(DistrictEconomy.validate(state), [], `${trace}: normalized state must remain valid`);
}

function assertWithReproduction(property) {
  const details = fc.check(property, {
    seed: PROPERTY_SEED,
    numRuns: PROPERTY_CASES,
    verbose: true
  });
  if (!details.failed) return;
  const failure = details.errorInstance || details.error;
  throw new Error(
    `Property 1 failed (seed=${PROPERTY_SEED}, path=${JSON.stringify(details.counterexamplePath)}, ` +
    `counterexample=${JSON.stringify(details.counterexample)}). ` +
    'Reproduce with: node --test test/population_conservation.property.test.js\n' +
    (failure && failure.stack ? failure.stack : String(failure))
  );
}

// **Validates: Requirements 3.4, 3.6, 3.7**
test(`Property 1: population conservation (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(stateArbitrary, operationArbitrary, (initial, operations) => {
    let state = initial;
    assertConservation(state, 'initial state');

    operations.forEach((operation, index) => {
      const before = JSON.stringify(state);
      const now = index + 1;
      let result;
      if (operation.kind === 'assign') {
        result = DistrictEconomy.assign(state, operation.jobId, operation.count, now);
      } else if (operation.kind === 'unassign') {
        result = DistrictEconomy.unassign(state, operation.jobId, operation.count, now);
      } else if (operation.kind === 'loss') {
        result = DistrictEconomy.applyPopulationLoss(state, operation.count, now);
      } else {
        result = { ok: true, state: DistrictEconomy.normalize(JSON.parse(JSON.stringify(state)), now) };
      }
      assert.equal(JSON.stringify(state), before, `step ${index}: operation must not mutate its input`);
      state = result.state;
      assertConservation(state, `step ${index} (${operation.kind})`);
    });
  }));
});
