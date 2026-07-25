'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const StateGateway = require('../script/state_gateway.js');

const PROPERTY_SEED = 15009009;
const PROPERTY_CASES = 300;
const MAX_STORE = 99999999999999;
const MAX_TIMESTAMP = Number.MAX_SAFE_INTEGER;

const quantityArbitrary = fc.oneof(
  fc.constant(0),
  fc.constant(1),
  fc.constant(MAX_STORE),
  fc.integer({ min: 2, max: 1000000 })
);
const boundaryQuantityArbitrary = fc.constantFrom(0, 1, MAX_STORE);
const timestampArbitrary = fc.oneof(
  fc.constant(0),
  fc.constant(1),
  fc.constant(MAX_TIMESTAMP),
  fc.integer({ min: 2, max: 4102444800000 })
);
const safeKeyArbitrary = fc.constantFrom(
  'cafe',
  'café da manhã',
  'véu "rubro"',
  '夜の帳',
  'district.gate',
  'chave[velha]',
  'трактир'
);

function progressionArbitrary(labels) {
  return fc.integer({ min: 0, max: labels.length - 1 })
    .map(value => ({ value, text: labels[value] }));
}

function keyedQuantitiesArbitrary(maxKeys) {
  return fc.dictionary(safeKeyArbitrary, quantityArbitrary, { maxKeys });
}

function gameStateArbitrary() {
  const candleArbitrary = progressionArbitrary(['dead', 'dim', 'flickering', 'warm', 'blazing']);
  const atmosphereArbitrary = progressionArbitrary(['cold', 'cool', 'comfortable', 'warm', 'intimate']);
  const locationsArbitrary = fc.record({
    den: fc.constant(true),
    parlour: fc.boolean()
  });
  const storesArbitrary = fc.tuple(
    quantityArbitrary,
    quantityArbitrary,
    quantityArbitrary,
    quantityArbitrary,
    boundaryQuantityArbitrary,
    keyedQuantitiesArbitrary(4)
  ).map(([wine, coin, charm, cloth, boundary, extras]) => ({
    ...extras,
    wine,
    coin,
    charm,
    cloth,
    'café da manhã': boundary,
    '夜の帳': charm
  }));
  const perksArbitrary = fc.tuple(fc.boolean(), fc.boolean(), fc.boolean())
    .map(([silverTongue, redVeil, nightMark]) => ({
      'silver tongue': silverTongue,
      'véu escarlate': redVeil,
      '夜の印': nightMark
    }));
  const buildingsArbitrary = fc.tuple(
    quantityArbitrary,
    quantityArbitrary,
    quantityArbitrary,
    quantityArbitrary,
    keyedQuantitiesArbitrary(3)
  ).map(([parlour, lounger, roundBed, velvetCurtain, extras]) => ({
    ...extras,
    parlour,
    lounger,
    'round bed': roundBed,
    'velvet curtain': velvetCurtain
  }));
  const incomeSourceArbitrary = fc.record({
    delay: fc.integer({ min: 1, max: 86400 }),
    stores: fc.record({
      wine: quantityArbitrary,
      coin: quantityArbitrary,
      charm: quantityArbitrary,
      cloth: quantityArbitrary
    }),
    lastCollectedAt: timestampArbitrary
  });
  const incomeArbitrary = fc.record({
    companion: incomeSourceArbitrary,
    parlourHostess: incomeSourceArbitrary,
    'anfitriã da noite': incomeSourceArbitrary
  });
  const timersArbitrary = fc.record({
    events: fc.record({ nextEventAt: timestampArbitrary }),
    den: fc.record({ candlesAt: timestampArbitrary, atmosphereAt: timestampArbitrary }),
    parlour: fc.record({ candlesAt: timestampArbitrary, atmosphereAt: timestampArbitrary }),
    'relógio.夜': timestampArbitrary
  });
  const cooldownArbitrary = fc.record({
    'den.light': timestampArbitrary,
    'parlour.stoke': timestampArbitrary,
    'ação[especial]': timestampArbitrary
  });
  const configArbitrary = fc.record({
    asciiMode: fc.boolean(),
    doubleTime: fc.boolean(),
    lightsOff: fc.boolean(),
    locale: fc.constantFrom('en-US', 'pt-BR', '日本語'),
    'tema noturno': fc.constantFrom('rubra', 'âmbar', '夜')
  });

  return fc.record({
    gameVersion: fc.constantFrom('1.0', '1.0-β', 'release-夜'),
    savedAt: timestampArbitrary,
    migrationHistory: fc.array(
      fc.constantFrom('0-to-1', 'ajuste-café', '移行-1'),
      { maxLength: 5 }
    ),
    locations: locationsArbitrary,
    stores: storesArbitrary,
    perks: perksArbitrary,
    buildings: buildingsArbitrary,
    denCandles: candleArbitrary,
    denAtmosphere: atmosphereArbitrary,
    denCompanionLevel: fc.integer({ min: -1, max: 4 }),
    parlourCandles: candleArbitrary,
    parlourAtmosphere: atmosphereArbitrary,
    parlourCompanionLevel: fc.integer({ min: -1, max: 4 }),
    income: incomeArbitrary,
    timers: timersArbitrary,
    cooldown: cooldownArbitrary,
    config: configArbitrary,
    unicodeProgress: keyedQuantitiesArbitrary(5)
  }).map(parts => ({
    meta: {
      schemaVersion: StateGateway.CURRENT_SCHEMA_VERSION,
      gameVersion: parts.gameVersion,
      savedAt: parts.savedAt,
      migrationHistory: parts.migrationHistory
    },
    features: { location: parts.locations },
    stores: parts.stores,
    character: { perks: parts.perks },
    income: parts.income,
    timers: parts.timers,
    game: {
      candles: parts.denCandles,
      atmosphere: parts.denAtmosphere,
      companion: { level: parts.denCompanionLevel },
      buildings: parts.buildings,
      parlour: {
        candles: parts.parlourCandles,
        atmosphere: parts.parlourAtmosphere,
        companion: { level: parts.parlourCompanionLevel },
        progression: {
          'café servido': parts.parlourCompanionLevel >= 3,
          '夜の帳': parts.unicodeProgress
        }
      },
      progression: {
        'den complete': parts.denCompanionLevel === 4,
        'véu.rubro': parts.unicodeProgress
      }
    },
    config: parts.config,
    cooldown: parts.cooldown
  }));
}

function encodeState(state) {
  return Buffer.from(JSON.stringify(state), 'utf8').toString('base64');
}

function decodeState(encoded) {
  return JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
}

function assertJsonSemanticEqual(actual, expected, message, path = '$') {
  const actualType = actual === null ? 'null' : typeof actual;
  const expectedType = expected === null ? 'null' : typeof expected;
  assert.equal(actualType, expectedType, `${message}: type mismatch at ${path}`);

  if (actualType === 'null' || actualType === 'string' || actualType === 'boolean') {
    assert.equal(actual, expected, `${message}: value mismatch at ${path}`);
    return;
  }
  if (actualType === 'number') {
    assert.equal(Number.isFinite(actual), true, `${message}: non-JSON number at ${path}`);
    assert.equal(Number.isFinite(expected), true, `${message}: non-JSON number at ${path}`);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), `${message}: value mismatch at ${path}`);
    return;
  }
  assert.equal(actualType, 'object', `${message}: unsupported JSON value at ${path}`);

  const actualIsArray = Array.isArray(actual);
  const expectedIsArray = Array.isArray(expected);
  assert.equal(actualIsArray, expectedIsArray, `${message}: container mismatch at ${path}`);
  if (actualIsArray) {
    assert.equal(actual.length, expected.length, `${message}: array length mismatch at ${path}`);
    for (let index = 0; index < actual.length; index += 1) {
      assert.equal(
        Object.prototype.hasOwnProperty.call(actual, index),
        Object.prototype.hasOwnProperty.call(expected, index),
        `${message}: sparse array mismatch at ${path}[${index}]`
      );
      assertJsonSemanticEqual(actual[index], expected[index], message, `${path}[${index}]`);
    }
    return;
  }

  const actualKeys = Object.keys(actual).sort();
  const expectedKeys = Object.keys(expected).sort();
  assert.deepEqual(actualKeys, expectedKeys, `${message}: object keys mismatch at ${path}`);
  for (const key of actualKeys) {
    assertJsonSemanticEqual(actual[key], expected[key], message, `${path}[${JSON.stringify(key)}]`);
  }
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
      `Property 15 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/save_round_trip.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirements 9.9**
test(`Property 15: save round-trip (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  let persistenceAccesses = 0;
  let notifications = 0;
  const storageTrap = {
    getItem() { persistenceAccesses += 1; throw new Error('property codec must not read persistence'); },
    setItem() { persistenceAccesses += 1; throw new Error('property codec must not write persistence'); },
    removeItem() { persistenceAccesses += 1; throw new Error('property codec must not remove persistence'); }
  };
  const normalizer = StateGateway.createSaveService({
    storage: storageTrap,
    notify() { notifications += 1; }
  });

  assertWithReproduction(fc.property(gameStateArbitrary(), state => {
    const untouchedInput = StateGateway.snapshot(state);
    const normalizedOriginal = normalizer.prepare(state);
    assert.equal(normalizedOriginal.ok, true, normalizedOriginal.error);
    assert.deepEqual(StateGateway.validate(normalizedOriginal.state), []);

    const decoded = decodeState(encodeState(state));
    const normalizedDecoded = normalizer.prepare(decoded);
    assert.equal(normalizedDecoded.ok, true, normalizedDecoded.error);
    assertJsonSemanticEqual(
      normalizedDecoded.state,
      normalizedOriginal.state,
      'round-trip must preserve every JSON key and value'
    );
    assertJsonSemanticEqual(
      state,
      untouchedInput,
      'normalization and codec must not mutate the generated state'
    );
    assert.equal(persistenceAccesses, 0, 'round-trip must not access save persistence');
    assert.equal(notifications, 0, 'round-trip must not emit persistence notifications');
  }));
});
