'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const EncounterService = require('../script/events/encounters.js');

const clone = value => JSON.parse(JSON.stringify(value));

function expedition(overrides = {}) {
  return {
    status: 'active',
    health: 10,
    inventory: { wine: 8, coin: 10, cloth: 5, charm: 5 },
    statusEffects: [],
    ...overrides
  };
}

function context(overrides = {}) {
  return {
    seed: 'task-9-unit-seed',
    scope: 'world',
    tier: 1,
    biome: 'outskirts',
    counter: 0,
    trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: true },
    expedition: expedition(),
    ...overrides
  };
}

// Task 9.1; validates Requirements 6.1, 6.2, 6.10, 6.11.
test('catalog is valid and documents increasing threat/reward tiers, scopes, biomes, and triggers', () => {
  assert.deepEqual(EncounterService.validateCatalog(EncounterService.Catalog), []);
  assert.equal(EncounterService.TierDocumentation.length, 3);
  assert.ok(EncounterService.Scopes.includes('world'));
  assert.ok(EncounterService.Scopes.includes('landmark'));
  assert.ok(EncounterService.Biomes.length >= 3);

  const tiers = [1, 2, 3].map(tier =>
    EncounterService.Catalog.filter(encounter => encounter.tier === tier));
  tiers.forEach((definitions, index) => {
    assert.ok(definitions.length >= 2, `tier ${index + 1} should offer deterministic selection choices`);
    definitions.forEach(definition => {
      assert.ok(definition.scopes.length > 0);
      assert.ok(definition.biomes.length > 0);
      definition.triggers.forEach(id => assert.ok(EncounterService.TriggerDocumentation[id]));
      assert.deepEqual(definition.resolutions.map(item => item.type), ['fight', 'flight', 'social']);
      definition.resolutions.forEach(resolution => {
        assert.equal(typeof resolution.eligibility.description, 'string');
        assert.ok(Array.isArray(resolution.costs));
        assert.equal(typeof resolution.consequence.summary, 'string');
      });
      assert.ok(definition.combat.enemy.maxHealth > 0);
      assert.ok(definition.combat.enemy.attack.cooldownMs > 0);
      assert.ok(Number.isFinite(definition.combat.enemy.attack.cooldownMs));
      assert.ok(definition.combat.player.actions.length > 0);
      assert.deepEqual(
        Object.keys(definition.combat.player.initialCooldowns).sort(),
        definition.combat.player.actions.map(action => action.id).sort()
      );
    });
  });

  for (let tier = 1; tier < tiers.length; tier += 1) {
    const previousThreat = Math.max(...tiers[tier - 1].map(item => item.threat.value));
    const nextThreat = Math.min(...tiers[tier].map(item => item.threat.value));
    const previousReward = Math.max(...tiers[tier - 1].map(item => item.rewardRange.max));
    const nextReward = Math.min(...tiers[tier].map(item => item.rewardRange.min));
    assert.ok(nextThreat > previousThreat);
    assert.ok(nextReward > previousReward);
  }
});

test('9.11.1 encounter registry is the sole source of canonical combat and reward definitions', () => {
  const selected = EncounterService.select(context());
  const carried = {
    status: 'active', health: 8, maxHealth: 12,
    inventory: { wine: 4, coin: 1, cloth: 2, charm: 0 },
    equipment: ['evening wear'], safeReturnPoint: { x: 20, y: 20 }
  };
  const reward = EncounterService.canonicalReward(selected.encounter);
  const combat = EncounterService.combatDefinition(selected.encounter, carried);

  assert.deepEqual(reward, EncounterService.canonicalReward(clone(selected.encounter)));
  assert.ok(reward.coin >= selected.encounter.rewardRange.min);
  assert.ok(reward.coin <= selected.encounter.rewardRange.max);
  assert.equal(combat.encounterId, selected.encounter.id);
  assert.equal(combat.enemyAttack.cooldownMs,
    selected.encounter.combat.enemy.attack.cooldownMs);
  assert.deepEqual(combat.reward, reward);
  assert.deepEqual(combat.supplies, carried.inventory);
  assert.deepEqual(combat.safeReturnPoint, carried.safeReturnPoint);

  const zeroInterval = clone(selected.encounter);
  zeroInterval.combat.enemy.attack.cooldownMs = 0;
  assert.ok(EncounterService.validateEncounter(zeroInterval).some(error =>
    /cooldown/i.test(error)));
  const infiniteInterval = clone(selected.encounter);
  infiniteInterval.combat.enemy.attack.cooldownMs = Infinity;
  assert.ok(EncounterService.validateEncounter(infiniteInterval).some(error =>
    /cooldown/i.test(error)));
});

// Task 9.1; validates Requirements 6.1 and 6.2.
test('accepted eligible trigger selects only matching tier/scope/biome and exposes every resolution', () => {
  const input = context();
  const before = clone(input);
  const result = EncounterService.select(input);

  assert.equal(result.ok, true);
  assert.equal(result.counter, 0);
  assert.equal(result.nextCounter, 1);
  assert.equal(result.encounter.tier, input.tier);
  assert.ok(result.encounter.scopes.includes(input.scope));
  assert.ok(result.encounter.biomes.includes(input.biome));
  assert.ok(result.encounter.triggers.includes(input.trigger.id));
  assert.deepEqual(result.encounter.resolutions.map(item => item.type), ['fight', 'flight', 'social']);
  assert.ok(result.encounter.resolutions.every(item => typeof item.eligible === 'boolean'));
  assert.ok(result.encounter.resolutions.every(item => Array.isArray(item.blockedReasons)));
  assert.deepEqual(input, before, 'selection must not mutate integration state');
});

// Task 9.1; validates Requirements 6.1 and 12.7.
test('selection is deterministic by seed/scope/tier/biome/counter and does not consume global RNG', () => {
  const inputs = Array.from({ length: 16 }, (_, counter) => context({ counter }));
  const originalRandom = Math.random;
  Math.random = () => { throw new Error('global RNG must not be used'); };
  try {
    const first = inputs.map(input => EncounterService.select(input));
    const second = inputs.map(input => EncounterService.select(clone(input)));
    assert.deepEqual(second, first);
    assert.ok(first.every(result => result.ok));
    assert.ok(new Set(first.map(result => result.selectionKey)).size === inputs.length);
    assert.ok(new Set(first.map(result => result.encounter.id)).size > 1);

    const changedDimensions = [
      context({ seed: 'another-seed' }),
      context({ tier: 2, biome: 'ruins' }),
      context({ tier: 3, biome: 'gate' }),
      context({
        scope: 'landmark',
        biome: 'market',
        trigger: {
          id: 'accepted-hostile-landmark', event: 'landmark-entered',
          accepted: true, landmarkType: 'hostile'
        }
      })
    ].map(input => EncounterService.select(input));
    assert.ok(changedDimensions.every(result => result.ok));
    assert.equal(new Set(changedDimensions.map(result => result.selectionKey)).size, changedDimensions.length);
  } finally {
    Math.random = originalRandom;
  }
});

// Task 9.1; validates Requirements 6.1 and rejection-without-effect.
test('rejected or ineligible triggers produce no encounter, do not advance counter, and have no effect', () => {
  const cases = [
    context({ trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: false, hazard: true } }),
    context({ trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: false } }),
    context({ expedition: expedition({ status: 'returned' }) })
  ];

  cases.forEach(input => {
    const before = clone(input);
    const result = EncounterService.select(input);
    assert.equal(result.ok, false);
    assert.equal(result.encounter, null);
    assert.equal(result.nextCounter, input.counter);
    assert.deepEqual(input, before);
    assert.deepEqual(EncounterService.eligibleEncounters(input), []);
  });
  assert.equal(EncounterService.select(cases[0]).reason, 'trigger-rejected');
  assert.equal(EncounterService.select(cases[1]).reason, 'trigger-ineligible');
  assert.equal(EncounterService.select(cases[2]).reason, 'expedition-not-active');
});

// Task 9.1; validates Requirements 6.2 and 6.10.
test('social resolution exposes cost, eligibility, and consequence before pure resolution', () => {
  const selected = EncounterService.select(context()).encounter;
  const poorExpedition = expedition({ inventory: { coin: 0, charm: 0, cloth: 0 } });
  const poorBefore = clone(poorExpedition);
  const views = EncounterService.availableResolutions(selected, poorExpedition);
  const social = views.find(resolution => resolution.type === 'social');

  assert.ok(social.costs.length > 0);
  assert.equal(typeof social.costs[0].display, 'string');
  assert.equal(typeof social.eligibility.description, 'string');
  assert.equal(typeof social.consequence.summary, 'string');
  assert.equal(social.eligible, false);
  assert.ok(social.blockedReasons.some(reason => reason.startsWith('missing-resource:')));

  const rejected = EncounterService.resolveNonCombat(selected, 'social', poorExpedition, {});
  assert.equal(rejected.ok, false);
  assert.equal(rejected.applied, false);
  assert.deepEqual(rejected.expedition, poorBefore);
  assert.deepEqual(poorExpedition, poorBefore);

  const richExpedition = expedition();
  const richBefore = clone(richExpedition);
  const accepted = EncounterService.resolveNonCombat(selected, 'social', richExpedition, {});
  assert.equal(accepted.ok, true);
  assert.equal(accepted.outcome, 'peaceful-passage-no-reward');
  accepted.costsPaid.forEach(entry => {
    assert.equal(accepted.expedition.inventory[entry.resource], richBefore.inventory[entry.resource] - entry.quantity);
  });
  assert.deepEqual(richExpedition, richBefore);
});

// Task 9.1; validates Requirement 6.9.
test('flight publishes eligibility/probability rules and resolves reproducibly without global random state', () => {
  const selected = EncounterService.select(context()).encounter;
  const flight = EncounterService.availableResolutions(selected, expedition())
    .find(resolution => resolution.type === 'flight');
  assert.equal(flight.eligible, true);
  assert.ok(flight.probability.success >= 0 && flight.probability.success <= 1);
  assert.equal(typeof flight.probability.rule, 'string');
  assert.equal(typeof flight.consequence.success, 'string');
  assert.equal(typeof flight.consequence.failure, 'string');

  const active = expedition();
  const activeBefore = clone(active);
  const first = EncounterService.resolveNonCombat(selected, 'flight', active, { seed: 'flight-seed', counter: 4 });
  const second = EncounterService.resolveNonCombat(selected, 'flight', clone(active), { seed: 'flight-seed', counter: 4 });
  assert.equal(first.ok, true);
  assert.deepEqual(second, first);
  assert.equal(first.escaped, first.roll < first.probability);
  assert.deepEqual(first.expedition, activeBefore);
  assert.deepEqual(active, activeBefore);

  const restrained = expedition({ statusEffects: ['restrained'] });
  const blocked = EncounterService.availableResolutions(selected, restrained)
    .find(resolution => resolution.type === 'flight');
  assert.equal(blocked.eligible, false);
  assert.ok(blocked.blockedReasons.includes('status-blocked:restrained'));
});

// Task 9.1 normalization and safe boundary validation.
test('normalization is stable and validators reject arbitrary malformed shapes without throwing', () => {
  const normalized = EncounterService.normalizeContext({
    seed: 42,
    scope: ' WORLD ',
    tier: 2,
    biome: ' RUINS ',
    counter: 3,
    trigger: { type: 'MOVEMENT', accepted: true, hazard: true },
    expedition: expedition()
  });
  assert.equal(normalized.seed, '42');
  assert.equal(normalized.scope, 'world');
  assert.equal(normalized.biome, 'ruins');
  assert.equal(normalized.trigger.id, 'accepted-hazard-move');
  assert.deepEqual(EncounterService.validateContext(normalized), []);

  [null, [], 'encounter', 7, { tier: 99 }, { trigger: [] }].forEach(value => {
    assert.doesNotThrow(() => EncounterService.validateContext(value));
    assert.ok(EncounterService.validateContext(value).length > 0);
    assert.doesNotThrow(() => EncounterService.validateEncounter(value));
    assert.ok(EncounterService.validateEncounter(value).length > 0);
  });

  const malformedCatalog = clone(EncounterService.Catalog);
  malformedCatalog[0].resolutions[0].consequence = null;
  assert.ok(EncounterService.validateCatalog(malformedCatalog).length > 0);
});


// Task 9.1 regression coverage for fail-closed eligibility validation.
test('eligibility rules are validated deeply and malformed definitions fail closed without throwing', () => {
  const malformed = [
    definition => { delete definition.resolutions[0].eligibility.rules; },
    definition => { definition.resolutions[1].eligibility.rules = { kind: 'expedition-status' }; },
    definition => {
      definition.resolutions[2].eligibility.rules = [
        { kind: 'inventory-at-least', resource: 'unknown-resource', quantity: 1 }
      ];
    }
  ].map(mutate => {
    const definition = clone(EncounterService.Catalog[0]);
    mutate(definition);
    return definition;
  });

  malformed.forEach(definition => {
    assert.doesNotThrow(() => EncounterService.validateEncounter(definition));
    assert.ok(EncounterService.validateEncounter(definition).length > 0);
    assert.doesNotThrow(() => EncounterService.availableResolutions(definition, expedition()));
    assert.deepEqual(EncounterService.availableResolutions(definition, expedition()), []);
  });
});



test('resolution costs require matching eligibility and affordability is checked defensively', () => {
  const definition = clone(EncounterService.Catalog[0]);
  const social = definition.resolutions.find(item => item.type === 'social');
  const cost = social.costs[0];
  social.eligibility.rules = social.eligibility.rules.map(rule =>
    rule.kind === 'inventory-at-least'
      ? { kind: 'inventory-at-least', resource: 'charm', quantity: rule.quantity }
      : rule);

  assert.ok(EncounterService.validateEncounter(definition).some(error =>
    error.includes('exact inventory-at-least')));
  const poor = expedition({ inventory: { wine: 8, coin: 0, cloth: 5, charm: 5 } });
  const before = clone(poor);
  assert.deepEqual(EncounterService.availableResolutions(definition, poor), []);
  const rejected = EncounterService.resolveNonCombat(definition, social.id, poor, {});
  assert.equal(rejected.ok, false);
  assert.equal(rejected.applied, false);
  assert.deepEqual(rejected.expedition, before);
  assert.deepEqual(poor, before);
  assert.equal(cost.resource, 'coin');
});



test('duplicate costs cannot reuse one affordability rule or overdraw inventory', () => {
  const definition = clone(EncounterService.Catalog[0]);
  const social = definition.resolutions.find(item => item.type === 'social');
  const cost = clone(social.costs[0]);
  social.costs.push(clone(cost));
  const poor = expedition({ inventory: { wine: 8, coin: 0, cloth: 5, charm: 0 } });
  poor.inventory[cost.resource] = cost.quantity;
  const before = clone(poor);

  assert.ok(EncounterService.validateEncounter(definition).some(error =>
    error.includes('at most once')));
  assert.deepEqual(EncounterService.availableResolutions(definition, poor), []);
  const result = EncounterService.resolveNonCombat(definition, social.id, poor, {});
  assert.equal(result.ok, false);
  assert.equal(result.applied, false);
  assert.deepEqual(result.expedition, before);
  assert.deepEqual(poor, before);
});
