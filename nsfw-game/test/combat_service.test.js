'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const CombatService = require('../script/combat_service.js');

const PROPERTY_SEED = 9061212;
const PROPERTY_CASES = 250;

function definition(overrides) {
  return Object.assign({
    encounterId: 'old-checkpoint-guard',
    playerMaxHp: 12,
    playerHp: 12,
    enemyMaxHp: 10,
    enemyHp: 10,
    playerMitigation: 2,
    enemyMitigation: 1,
    actions: {
      strike: { damage: 5, cooldownMs: 1000 },
      heavy: { damage: 12, cooldownMs: 2000, cost: { wine: 1 }, armorPenetration: 1 }
    },
    enemyAttack: { damage: 6, cooldownMs: 500 },
    supplies: { wine: 2, cloth: 2 },
    supplyDefinitions: { cloth: { heal: 4, cooldownMs: 300 } },
    escape: { eligible: true, chance: 0.4, cooldownMs: 750, cost: { wine: 1 } },
    reward: { coin: 3, cloth: 1 },
    safeReturnPoint: { x: 20, y: 20 }
  }, overrides || {});
}

function assertValid(state) {
  assert.deepEqual(CombatService.validate(state), []);
  assert.equal(CombatService.Phases.filter(phase => state.phase === phase).length, 1);
}

function assertProperty(label, property) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `${label} failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/combat_service.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

test('9.2.1 creates, normalizes and validates one ACTIVE phase with positive HP', () => {
  const combat = CombatService.createState(definition({ playerHp: 0, enemyHp: -4 }));
  assert.equal(combat.phase, 'ACTIVE');
  assert.equal(combat.playerHp, 12);
  assert.equal(combat.enemyHp, 10);
  assertValid(combat);

  const normalized = CombatService.normalize(Object.assign({}, combat, { phase: 'DEFEAT', playerHp: 8 }));
  assert.equal(normalized.phase, 'DEFEAT');
  assert.equal(normalized.playerHp, 0);
  assertValid(normalized);
});

test('9.2.2 player and enemy damage apply mitigation and never make HP negative', () => {
  let combat = CombatService.start(definition());
  const player = CombatService.playerAction(combat, 'strike', 100, 1);
  assert.equal(player.ok, true);
  assert.equal(player.damage, 4);
  assert.equal(player.state.enemyHp, 6);
  assert.equal(combat.enemyHp, 10, 'source state must not mutate');

  const enemy = CombatService.enemyAction(player.state, 100, 2);
  assert.equal(enemy.damage, 4);
  assert.equal(enemy.state.playerHp, 8);
  const lethal = CombatService.enemyAction(Object.assign({}, enemy.state, {
    playerHp: 1,
    cooldownUntil: Object.assign({}, enemy.state.cooldownUntil, { enemy: 0 })
  }), 101, 3);
  assert.equal(lethal.state.playerHp, 0);
  assert.equal(lethal.state.phase, 'DEFEAT');
  assert.deepEqual(lethal.returnedTo, { x: 20, y: 20 });
  assertValid(lethal.state);
});

test('9.2.2 supplies heal to max, consume once and stay non-negative', () => {
  const combat = CombatService.start(definition({ playerHp: 7 }));
  const healed = CombatService.useSupply(combat, 'cloth', 10, 1);
  assert.equal(healed.ok, true);
  assert.equal(healed.healed, 4);
  assert.equal(healed.state.playerHp, 11);
  assert.equal(healed.state.supplies.cloth, 1);

  const capped = CombatService.useSupply(healed.state, 'cloth', 310, 2);
  assert.equal(capped.state.playerHp, 12);
  assert.equal(capped.healed, 1);
  assert.equal(capped.state.supplies.cloth, 0);
  assertValid(capped.state);
});

test('9.2.3 cooldown and eligibility expose remaining time and rejection has no effect', () => {
  const combat = CombatService.start(definition());
  const attacked = CombatService.playerAction(combat, 'strike', 100, 1);
  assert.equal(CombatService.remainingCooldown(attacked.state, 'strike', 250), 850);
  assert.deepEqual(CombatService.actionStatus(attacked.state, 'strike', 250), { eligible: false, remaining: 850 });
  const snapshot = structuredClone(attacked.state);
  const rejected = CombatService.playerAction(attacked.state, 'strike', 999, 2);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'cooldown-active');
  assert.equal(rejected.remaining, 101);
  assert.deepEqual(rejected.state, snapshot);
  assert.deepEqual(attacked.state, snapshot);
});

test('9.2.3 unavailable action, costs, full-health heal and malformed input preserve snapshots', () => {
  const combat = CombatService.start(definition({ supplies: { wine: 0, cloth: 2 } }));
  [
    CombatService.playerAction(combat, 'missing', 0, 1),
    CombatService.playerAction(combat, 'heavy', 0, 1),
    CombatService.useSupply(combat, 'cloth', 0, 1),
    CombatService.enemyAction(combat, -1, 1),
    CombatService.enemyAction(combat, 0, -1)
  ].forEach(result => {
    assert.equal(result.ok, false);
    assert.deepEqual(result.state, combat);
  });
  assert.equal(CombatService.actionStatus(combat, 'missing', 0).eligible, false);
  assert.deepEqual(CombatService.actionStatus(combat, 'heavy', 0), {
    eligible: false, remaining: 0, reason: 'insufficient-supplies'
  });
});

test('9.2.3 malformed nested state rejects safely without changing its snapshot', () => {
  const cases = [
    { mutate: state => { state.actions.strike.cost = null; }, run: state => CombatService.playerAction(state, 'strike', 0, 1) },
    { mutate: state => { state.enemyAttack = null; }, run: state => CombatService.enemyAction(state, 0, 1) },
    { mutate: state => { state.supplyDefinitions = null; }, run: state => CombatService.useSupply(state, 'cloth', 0, 1) },
    { mutate: state => { state.escape = null; }, run: state => CombatService.attemptEscape(state, 0, 1, true) }
  ];
  cases.forEach(entry => {
    const malformed = CombatService.start(definition({ playerHp: 8 }));
    entry.mutate(malformed);
    const snapshot = structuredClone(malformed);
    const result = entry.run(malformed);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'invalid-state');
    assert.deepEqual(result.state, snapshot);
    assert.deepEqual(malformed, snapshot);
  });
});

test('9.2.4 escape eligibility and injected outcome are deterministic', () => {
  const combat = CombatService.start(definition());
  const failed = CombatService.attemptEscape(combat, 50, 1, () => 0.9);
  assert.equal(failed.ok, true);
  assert.equal(failed.escaped, false);
  assert.equal(failed.state.phase, 'ACTIVE');
  assert.equal(failed.state.supplies.wine, 1);

  const escaped = CombatService.attemptEscape(failed.state, 800, 2, true);
  assert.equal(escaped.escaped, true);
  assert.equal(escaped.state.phase, 'ESCAPED');
  assert.deepEqual(escaped.returnedTo, { x: 20, y: 20 });
  assertValid(escaped.state);

  const ineligible = CombatService.start(definition({ escape: { eligible: false, chance: 1 } }));
  const denied = CombatService.attemptEscape(ineligible, 0, 1, 0);
  assert.equal(denied.reason, 'escape-ineligible');
  assert.deepEqual(denied.state, ineligible);
});

test('9.2.4 victory, defeat and escaped states are terminal and irreversible', () => {
  const victory = CombatService.playerAction(CombatService.start(definition({ enemyHp: 3 })), 'strike', 0, 1);
  const defeat = CombatService.enemyAction(CombatService.start(definition({ playerHp: 2 })), 0, 1);
  const escaped = CombatService.attemptEscape(CombatService.start(definition()), 0, 1, true);
  [victory.state, defeat.state, escaped.state].forEach(terminal => {
    const snapshot = structuredClone(terminal);
    const attempts = [
      CombatService.playerAction(terminal, 'strike', 9000, 99),
      CombatService.enemyAction(terminal, 9000, 99),
      CombatService.useSupply(terminal, 'cloth', 9000, 99),
      CombatService.attemptEscape(terminal, 9000, 99, true)
    ];
    attempts.forEach(result => {
      assert.equal(result.ok, false);
      assert.equal(result.reason, 'combat-ended');
      assert.deepEqual(result.state, snapshot);
    });
  });
});

test('9.2.5 duplicate nonce is ignored and victory reward resolves exactly once', () => {
  const combat = CombatService.start(definition({ enemyHp: 3 }));
  const won = CombatService.playerAction(combat, 'strike', 10, 7);
  assert.equal(won.state.phase, 'VICTORY');
  assert.equal(won.state.rewardResolved, true);
  assert.deepEqual(won.rewardGranted, { coin: 3, cloth: 1 });
  const duplicate = CombatService.playerAction(won.state, 'strike', 20, 7);
  assert.equal(duplicate.ok, false, 'terminal guard rejects all later resolution');
  assert.deepEqual(duplicate.state, won.state);
  assert.deepEqual(duplicate.state.awardedReward, { coin: 3, cloth: 1 });
});

test('9.2.5 duplicate active nonce is a successful no-op across action kinds', () => {
  const combat = CombatService.start(definition());
  const attacked = CombatService.playerAction(combat, 'strike', 0, 5);
  const duplicate = CombatService.enemyAction(attacked.state, 1000, 5);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.accepted, false);
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.state, attacked.state);
});

test('9.11.2 persisted combat canonicalization preserves extensions and rejects intrinsic tampering', () => {
  const canonicalDefinition = definition();
  const persisted = CombatService.createState(canonicalDefinition);
  persisted.playerHp = 7;
  persisted.enemyHp = 6;
  persisted.cooldownUntil = { strike: 1200, enemy: 1500 };
  persisted.commandNonce = 4;
  persisted.resolvedNonces = [4];
  persisted.futureMetadata = { preserved: ['schema-3-extension'] };
  const source = structuredClone(persisted);

  const canonicalized = CombatService.canonicalizePersisted(persisted, canonicalDefinition);
  assert.equal(canonicalized.ok, true);
  assert.deepEqual(canonicalized.errors, []);
  assert.deepEqual(canonicalized.state, source);
  assert.deepEqual(persisted, source, 'canonicalization must not mutate source state');
  assert.deepEqual(
    CombatService.canonicalizePersisted(canonicalized.state, canonicalDefinition),
    canonicalized,
    'canonicalization must be idempotent'
  );

  const corruptions = [
    state => { state.actions.strike.damage += 1; },
    state => { state.enemyAttack.cooldownMs += 1; },
    state => { state.reward.coin += 1; },
    state => { state.playerMaxHp += 1; }
  ];
  corruptions.forEach(mutate => {
    const candidate = structuredClone(source);
    mutate(candidate);
    const before = structuredClone(candidate);
    const rejected = CombatService.canonicalizePersisted(candidate, canonicalDefinition);
    assert.equal(rejected.ok, false);
    assert.ok(rejected.errors.length > 0);
    assert.deepEqual(rejected.state, before);
    assert.deepEqual(candidate, before);
  });

  const victory = CombatService.playerAction(
    CombatService.createState(definition({ enemyHp: 3 })), 'strike', 0, 1).state;
  const forgedAward = structuredClone(victory);
  forgedAward.awardedReward.coin += 1;
  assert.ok(CombatService.validate(forgedAward).some(error => /awardedReward/.test(error)));
  assert.equal(
    CombatService.canonicalizePersisted(forgedAward, definition({ enemyHp: 3 })).ok,
    false
  );
});

test('9.13 enemy deadline arms once, preserves persisted deadlines, and rearms from current time', () => {
  const fresh = CombatService.createState(definition());
  const freshBefore = structuredClone(fresh);
  const armed = CombatService.armEnemyDeadline(fresh, 100);
  assert.equal(armed.ok, true);
  assert.equal(armed.armed, true);
  assert.equal(armed.deadline, 600);
  assert.equal(armed.state.cooldownUntil.enemy, 600);
  assert.deepEqual(fresh, freshBefore);

  const preserved = CombatService.armEnemyDeadline(armed.state, 200);
  assert.equal(preserved.ok, true);
  assert.equal(preserved.armed, false);
  assert.equal(preserved.deadline, 600);
  assert.deepEqual(preserved.state, armed.state);

  const overdue = CombatService.enemyAction(preserved.state, 5000, 1);
  assert.equal(overdue.ok, true);
  assert.equal(overdue.state.cooldownUntil.enemy, 5500,
    'one overdue attack must rearm from now rather than catch up old intervals');
  assert.equal(overdue.state.resolvedNonces.length, 1);

  const malformed = structuredClone(fresh);
  malformed.enemyAttack.cooldownMs = 0;
  const malformedBefore = structuredClone(malformed);
  const rejected = CombatService.armEnemyDeadline(malformed, 100);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'invalid-state');
  assert.deepEqual(rejected.state, malformedBefore);
});

// **Validates: Requirements 4.3, 4.5, 5.4, 6.6, 7.5**
test(`Property 6: invalid combat actions have no effect (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertProperty('Property 6', fc.property(
    fc.integer({ min: 1, max: 10000 }),
    fc.integer({ min: 1, max: 10000 }),
    fc.constantFrom('missing-action', 'strike'),
    (now, cooldown, actionId) => {
      const combat = CombatService.start(definition({ supplies: { wine: 0, cloth: 0 } }));
      combat.cooldownUntil.strike = now + cooldown;
      const snapshot = structuredClone(combat);
      const result = actionId === 'strike'
        ? CombatService.playerAction(combat, actionId, now, 1)
        : CombatService.playerAction(combat, actionId, now, 1);
      assert.equal(result.ok, false);
      assert.deepEqual(result.state, snapshot);
      assert.deepEqual(combat, snapshot);
    }
  ));
});

// **Validates: Requirements 6.7, 6.12**
test(`Property 11: repeated nonces do not change combat resolution (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertProperty('Property 11', fc.property(
    fc.uniqueArray(fc.integer({ min: 0, max: 100000 }), { minLength: 1, maxLength: 20 }),
    nonces => {
      const totalHp = nonces.length * 12;
      const base = CombatService.start(definition({
        enemyMaxHp: totalHp,
        enemyHp: totalHp,
        supplies: { wine: nonces.length, cloth: 0 }
      }));
      const deduplicatedState = nonces.reduce((state, nonce, index) => {
        return CombatService.playerAction(state, 'heavy', index * 2000, nonce).state;
      }, base);
      const duplicated = nonces.flatMap(nonce => [nonce, nonce]);
      const duplicatedState = duplicated.reduce((state, nonce, index) => {
        return CombatService.playerAction(state, 'heavy', Math.floor(index / 2) * 2000, nonce).state;
      }, base);
      assert.equal(duplicatedState.playerHp, deduplicatedState.playerHp);
      assert.equal(duplicatedState.enemyHp, deduplicatedState.enemyHp);
      assert.deepEqual(duplicatedState.supplies, deduplicatedState.supplies);
      assert.deepEqual(duplicatedState.cooldownUntil, deduplicatedState.cooldownUntil);
      assert.deepEqual(duplicatedState.awardedReward, deduplicatedState.awardedReward);
      assert.equal(duplicatedState.rewardResolved, deduplicatedState.rewardResolved);
      assert.equal(duplicatedState.supplies.wine, 0, 'unique commands must consume inventory');
      assert.equal(duplicatedState.phase, 'VICTORY');
      assert.deepEqual(duplicatedState.awardedReward, { coin: 3, cloth: 1 });
    }
  ));
});

// **Validates: Requirements 6.7, 6.8**
test(`Property 12: phases are exclusive and terminal phases never reactivate (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  const operationArbitrary = fc.array(fc.constantFrom('player', 'enemy', 'escape', 'heal'), { minLength: 1, maxLength: 40 });
  assertProperty('Property 12', fc.property(operationArbitrary, operations => {
    let state = CombatService.start(definition({ playerHp: 8, enemyHp: 8 }));
    let terminalPhase = null;
    operations.forEach((operation, index) => {
      let result;
      const now = index * 3000;
      const nonce = index + 1;
      if (operation === 'player') result = CombatService.playerAction(state, 'strike', now, nonce);
      if (operation === 'enemy') result = CombatService.enemyAction(state, now, nonce);
      if (operation === 'escape') result = CombatService.attemptEscape(state, now, nonce, index % 2 === 0);
      if (operation === 'heal') result = CombatService.useSupply(state, 'cloth', now, nonce);
      state = result.state;
      assert.equal(CombatService.Phases.filter(phase => state.phase === phase).length, 1);
      if (terminalPhase === null && state.phase !== 'ACTIVE') terminalPhase = state.phase;
      if (terminalPhase !== null) assert.equal(state.phase, terminalPhase);
      assertValid(state);
    });
  }));
});
