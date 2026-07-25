'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fastCheckPackage = require('fast-check/package.json');

test('fast-check is resolved at the Foundation-pinned version', () => {
  assert.equal(fastCheckPackage.version, '4.9.0');
});

require('./scene_terminality.property.test.js');
require('./save_round_trip.property.test.js');
require('./migration_preservation.property.test.js');
require('./lifecycle_initialization.property.test.js');
require('./milestone_blocking.property.test.js');
require('./population_conservation.property.test.js');
require('./income_idempotence.property.test.js');
require('./temporal_chunking.property.test.js');
require('./embark_conservation.property.test.js');
require('./world_determinism.property.test.js');
require('./world_spatial_safety.property.test.js');
require('./world_recoverability.property.test.js');
