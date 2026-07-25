'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const WorldService = require('../script/world_service.js');

const PROPERTY_SEED = 90512009;
const PROPERTY_CASES = 400;

function pointKey(point) { return `${point.x},${point.y}`; }
function assertWithReproduction(property) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `Property 9 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/world_recoverability.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirement 5.9**
test(`Property 9: recoverable progression (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(fc.integer(), seed => {
    const generated = WorldService.loadOrGenerate(null, seed, 1, WorldService.Rules);
    assert.equal(generated.ok, true);
    const world = generated.world;
    const route = WorldService.progressionRoute(world);
    assert.ok(Array.isArray(route) && route.length > 0);
    const routeKeys = new Set(route.map(pointKey));
    WorldService.LandmarkDefinitions.forEach(definition => {
      assert.ok(routeKeys.has(pointKey(world.landmarks[definition.id].coordinate)));
      assert.deepEqual(world.landmarks[definition.id].requires, definition.requires);
    });
    assert.equal(pointKey(route[0]), pointKey(world.home));
    assert.equal(
      pointKey(route[route.length - 1]),
      pointKey(world.landmarks['red-gate'].coordinate)
    );
  }));
});
