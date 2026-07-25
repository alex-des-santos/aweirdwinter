'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const WorldService = require('../script/world_service.js');

const PROPERTY_SEED = 70512006;
const PROPERTY_CASES = 400;

function assertWithReproduction(property) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `Property 7 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/world_determinism.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

const supportedVersionArbitrary = fc.constantFrom(...WorldService.SupportedGeneratorVersions);
const seedArbitrary = fc.oneof(
  fc.integer(),
  fc.string({ minLength: 1, maxLength: 64 })
);
const rateArbitrary = fc.integer({ min: 0, max: 80 }).chain(blockedPercent =>
  fc.integer({ min: 0, max: 100 - blockedPercent }).map(hazardPercent => ({
    BLOCKED_RATE: blockedPercent / 100,
    HAZARD_RATE: hazardPercent / 100
  }))
);
const ruleOptionsArbitrary = fc.record({
  VISIBILITY_RADIUS: fc.integer({ min: 0, max: 8 }),
  WINE_PER_MOVE: fc.integer({ min: 1, max: 5 }),
  MAX_GENERATION_ATTEMPTS: fc.integer({ min: 1, max: 6 }),
  MIN_PASSABLE_RATIO: fc.integer({ min: 0, max: 100 }).map(value => value / 100),
  rates: rateArbitrary
});

// **Validates: Requirements 5.1, 5.2, 12.6**
test(`Property 7: world determinism (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(
    seedArbitrary,
    supportedVersionArbitrary,
    ruleOptionsArbitrary,
    (seed, version, options) => {
      const rules = {
        ...WorldService.Rules,
        GENERATOR_VERSION: version,
        HOME: { ...WorldService.Rules.HOME },
        VISIBILITY_RADIUS: options.VISIBILITY_RADIUS,
        WINE_PER_MOVE: options.WINE_PER_MOVE,
        MAX_GENERATION_ATTEMPTS: options.MAX_GENERATION_ATTEMPTS,
        BLOCKED_RATE: options.rates.BLOCKED_RATE,
        HAZARD_RATE: options.rates.HAZARD_RATE,
        MIN_PASSABLE_RATIO: options.MIN_PASSABLE_RATIO
      };
      assert.deepEqual(WorldService.validateRules(rules, version), []);
      const rulesBefore = structuredClone(rules);
      const first = WorldService.loadOrGenerate(null, seed, version, rules);
      const second = WorldService.loadOrGenerate(null, seed, version, rules);
      assert.equal(first.ok, true);
      assert.equal(second.ok, true);
      assert.deepEqual(second.world, first.world);
      assert.deepEqual(second.world.rows, first.world.rows);
      assert.deepEqual(second.world.landmarks, first.world.landmarks);
      assert.deepEqual(
        WorldService.progressionRoute(second.world),
        WorldService.progressionRoute(first.world)
      );
      assert.deepEqual(WorldService.validate(first.world, rules), []);
      assert.deepEqual(rules, rulesBefore);
    }
  ));
});
