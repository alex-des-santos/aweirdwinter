'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const ExpeditionService = require('../script/expedition_service.js');
const WorldService = require('../script/world_service.js');

const PROPERTY_SEED = 80512005;
const PROPERTY_CASES = 400;
const directions = Object.keys(WorldService.Directions);

function assertWithReproduction(property) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `Property 8 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/world_spatial_safety.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirements 5.3, 5.5**
test(`Property 8: spatial safety (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(
    fc.integer(),
    fc.array(fc.constantFrom(...directions), { minLength: 1, maxLength: 80 }),
    (seed, moves) => {
      let world = WorldService.loadOrGenerate(null, seed, 1, WorldService.Rules).world;
      let expedition = ExpeditionService.embark(
        { wine: moves.length + 1, cloth: 0, coin: 0, charm: 0 }, {},
        { inventory: { wine: moves.length + 1, cloth: 0, coin: 0, charm: 0 } },
        { capacity: Math.max(40, moves.length + 1) }
      ).expedition;
      moves.forEach(direction => {
        const result = WorldService.move(world, expedition, direction);
        if (!result.ok) return;
        world = result.world;
        expedition = result.expedition;
        assert.ok(world.position.x >= 0 && world.position.x < world.width);
        assert.ok(world.position.y >= 0 && world.position.y < world.height);
        world.revealed.forEach(value => {
          const [x, y] = value.split(',').map(Number);
          assert.ok(x >= 0 && x < world.width && y >= 0 && y < world.height);
        });
        assert.equal(WorldService.validate(world).length, 0);
      });
    }
  ));
});
