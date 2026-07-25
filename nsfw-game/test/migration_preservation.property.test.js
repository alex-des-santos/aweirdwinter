'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const StateGateway = require('../script/state_gateway.js');

const PROPERTY_SEED = 16009109;
const PROPERTY_CASES = 300;
const MAX_STORE = 99999999999999;
const MAX_TIMESTAMP = Number.MAX_SAFE_INTEGER;

const quantityArbitrary = fc.oneof(
  fc.constant(0),
  fc.constant(1),
  fc.constant(MAX_STORE),
  fc.integer({ min: 2, max: 1000000 })
);
const timestampArbitrary = fc.oneof(
  fc.constant(0),
  fc.constant(1),
  fc.constant(MAX_TIMESTAMP),
  fc.integer({ min: 2, max: 4102444800000 })
);
const safeKeyArbitrary = fc.constantFrom(
  'café da manhã',
  'véu "rubro"',
  '夜の帳',
  'district.gate',
  'chave[velha]',
  'трактир'
);

function safeProgressionArbitrary(maxKeys) {
  return fc.dictionary(safeKeyArbitrary, quantityArbitrary, { maxKeys });
}

function progressionArbitrary(labels) {
  return fc.integer({ min: 0, max: labels.length - 1 })
    .map(value => ({ value, text: labels[value] }));
}

function legacyFixtureArbitrary() {
  const candlesArbitrary = progressionArbitrary(['dead', 'dim', 'flickering', 'warm', 'blazing']);
  const atmosphereArbitrary = progressionArbitrary(['cold', 'cool', 'comfortable', 'warm', 'intimate']);

  return fc.record({
    parlourUnlocked: fc.boolean(),
    wine: quantityArbitrary,
    cloth: quantityArbitrary,
    customStore: quantityArbitrary,
    silverTongue: fc.boolean(),
    unicodePerk: fc.boolean(),
    parlourBuilding: quantityArbitrary,
    customBuilding: quantityArbitrary,
    denCandles: candlesArbitrary,
    denAtmosphere: atmosphereArbitrary,
    denCompanionLevel: fc.integer({ min: -1, max: 4 }),
    parlourCandles: candlesArbitrary,
    parlourAtmosphere: atmosphereArbitrary,
    parlourCompanionLevel: fc.integer({ min: -1, max: 4 }),
    denProgression: safeProgressionArbitrary(6),
    parlourProgression: safeProgressionArbitrary(6),
    forwardProgression: safeProgressionArbitrary(6),
    asciiMode: fc.boolean(),
    doubleTime: fc.boolean(),
    locale: fc.constantFrom('en-US', 'pt-BR', '日本語'),
    includeIncome: fc.boolean(),
    includeTimers: fc.boolean(),
    includeCooldown: fc.boolean(),
    gameVersion: fc.constantFrom('0.9', 'legacy-β', 'release-夜'),
    savedAt: timestampArbitrary,
    migrationHistory: fc.array(
      fc.constantFrom('pre-schema-import', 'ajuste-café', '移行-0'),
      { maxLength: 4 }
    ),
    metadataProgression: safeProgressionArbitrary(3)
  }).map(parts => {
    const state = {
      features: {
        location: {
          den: true,
          parlour: parts.parlourUnlocked
        }
      },
      stores: {
        wine: 0,
        coin: 1,
        charm: MAX_STORE,
        cloth: parts.cloth,
        'café da manhã': parts.customStore,
        '夜の帳': parts.wine
      },
      character: {
        perks: {
          'silver tongue': parts.silverTongue,
          'véu escarlate': parts.unicodePerk,
          '夜の印': true
        }
      },
      game: {
        candles: parts.denCandles,
        atmosphere: parts.denAtmosphere,
        companion: { level: parts.denCompanionLevel },
        buildings: {
          parlour: parts.parlourBuilding,
          lounger: 0,
          'round bed': 1,
          'véu "rubro"': MAX_STORE,
          'chave[velha]': parts.customBuilding
        },
        progression: {
          ...parts.denProgression,
          'den complete': parts.denCompanionLevel === 4,
          'district.gate': parts.parlourUnlocked
        },
        parlour: {
          candles: parts.parlourCandles,
          atmosphere: parts.parlourAtmosphere,
          companion: { level: parts.parlourCompanionLevel },
          progression: {
            ...parts.parlourProgression,
            'café servido': parts.parlourCompanionLevel >= 3,
            '夜の帳': parts.forwardProgression
          }
        }
      },
      config: {
        asciiMode: parts.asciiMode,
        doubleTime: parts.doubleTime,
        locale: parts.locale,
        'tema noturno': 'rubra.夜'
      },
      futureProgression: {
        ...parts.forwardProgression,
        'final.arc[preview]': {
          unlocked: parts.parlourUnlocked,
          marker: 'não remover 夜'
        }
      }
    };

    if (parts.includeIncome) {
      state.income = {
        'anfitriã da noite': {
          delay: 1,
          stores: { wine: parts.wine },
          lastCollectedAt: parts.savedAt
        }
      };
    }
    if (parts.includeTimers) state.timers = { 'relógio.夜': parts.savedAt };
    if (parts.includeCooldown) state.cooldown = { 'ação[especial]': parts.savedAt };

    return {
      state,
      metadata: {
        gameVersion: parts.gameVersion,
        savedAt: parts.savedAt,
        migrationHistory: parts.migrationHistory,
        futureProgression: parts.metadataProgression
      }
    };
  });
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function expectedSchemaOne(source) {
  const expected = clone(source);
  if (!expected.meta || Array.isArray(expected.meta) || typeof expected.meta !== 'object') {
    expected.meta = {};
  }
  expected.meta.schemaVersion = StateGateway.CURRENT_SCHEMA_VERSION;
  if (expected.meta.gameVersion === undefined) expected.meta.gameVersion = '1.0';
  if (expected.meta.savedAt === undefined) expected.meta.savedAt = 0;
  if (!Array.isArray(expected.meta.migrationHistory)) expected.meta.migrationHistory = [];
  expected.meta.migrationHistory.push('0-to-1');
  expected.meta.migrationHistory.push('1-to-2');
  expected.meta.migrationHistory.push('2-to-3');

  StateGateway.OPTIONAL_BRANCHES.forEach(branch => {
    if (expected[branch] === undefined) expected[branch] = {};
  });
  return expected;
}

function establishedProgression(state) {
  return {
    den: {
      candles: state.game.candles,
      atmosphere: state.game.atmosphere,
      companion: state.game.companion,
      progression: state.game.progression
    },
    parlour: state.game.parlour,
    stores: state.stores,
    perks: state.character.perks,
    buildings: state.game.buildings,
    config: state.config,
    futureProgression: state.futureProgression
  };
}

function assertPreparedMigration(candidate, label) {
  const sourceSnapshot = clone(candidate);
  const migrator = new StateGateway.Migrator({
    currentVersion: StateGateway.CURRENT_SCHEMA_VERSION,
    migrations: StateGateway.migrations
  });
  const prepared = migrator.prepare(candidate);

  assert.equal(prepared.ok, true, `${label}: ${prepared.error || 'migration failed'}`);
  assert.deepEqual(
    prepared.migrations,
    ['0-to-1', '1-to-2', '2-to-3'],
    `${label}: migrations must run once in ascending schema order`
  );
  assert.deepEqual(
    prepared.state,
    expectedSchemaOne(sourceSnapshot),
    `${label}: migration may add only documented schema metadata and optional defaults`
  );
  assert.deepEqual(
    establishedProgression(prepared.state),
    establishedProgression(sourceSnapshot),
    `${label}: established and forward-compatible progression must be preserved`
  );
  assert.deepEqual(candidate, sourceSnapshot, `${label}: migration must not mutate its source object`);
  assert.deepEqual(StateGateway.validate(prepared.state), [], `${label}: migrated state must validate`);

  return prepared.state;
}

function assertWarmRoomLoad(candidate) {
  const sourceSnapshot = clone(candidate);
  const sourceRaw = JSON.stringify(candidate);
  const storage = StateGateway.createMemoryStorage({
    [StateGateway.LEGACY_KEY]: sourceRaw
  });
  const notices = [];
  const service = StateGateway.createSaveService({
    storage,
    notify(message) { notices.push(message); }
  });
  const loaded = service.load();
  const expected = expectedSchemaOne(sourceSnapshot);

  assert.equal(loaded.ok, true, loaded.error || 'warmRoom migration failed');
  assert.equal(loaded.migratedLegacy, true, 'warmRoom candidate must use the legacy migration path');
  assert.deepEqual(loaded.state, expected, 'warmRoom migration must preserve the generated fixture');
  assert.deepEqual(
    JSON.parse(storage.getItem(StateGateway.CURRENT_KEY)),
    expected,
    'warmRoom migration must commit the exact prepared current state'
  );
  assert.equal(
    storage.getItem(StateGateway.LEGACY_KEY),
    null,
    'validated warmRoom migration must remove the legacy storage key after commit'
  );
  assert.ok(
    notices.some(message => /migrated successfully/.test(message)),
    'warmRoom migration must report success only after validated commit'
  );
  assert.deepEqual(candidate, sourceSnapshot, 'warmRoom loading must not mutate its source fixture object');
  assert.equal(sourceRaw, JSON.stringify(sourceSnapshot), 'warmRoom source bytes must remain reproducible');
}

function assertWithReproduction(property) {
  try {
    fc.assert(property, {
      seed: PROPERTY_SEED,
      numRuns: PROPERTY_CASES,
      verbose: true
    });
  } catch (error) {
    throw new Error(
      `Property 16 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/migration_preservation.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirements 9.2, 9.6, 9.10**
test(`Property 16: preserving migration (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(legacyFixtureArbitrary(), fixture => {
    const warmRoomCandidate = clone(fixture.state);
    const versionlessCandidate = {
      ...clone(fixture.state),
      meta: clone(fixture.metadata)
    };
    const schemaZeroCandidate = {
      ...clone(fixture.state),
      meta: {
        ...clone(fixture.metadata),
        schemaVersion: 0
      }
    };

    assertPreparedMigration(warmRoomCandidate, 'warmRoom-shaped schema-v0 fixture');
    assertPreparedMigration(versionlessCandidate, 'versionless fixture');
    assertPreparedMigration(schemaZeroCandidate, 'explicit schema-v0 fixture');
    assertWarmRoomLoad(warmRoomCandidate);
  }));
});
