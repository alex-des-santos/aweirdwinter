'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const DistrictEconomy = require('../script/district_economy.js');
const ExpeditionService = require('../script/expedition_service.js');
const WorldService = require('../script/world_service.js');
const CombatService = require('../script/combat_service.js');
const SetpieceService = require('../script/events/setpieces.js');

const PROPERTY_SEED = 92612067;
const PROPERTY_CASES = 250;
const resources = ['wine', 'cloth', 'coin', 'charm'];

function assertProperty(name, property) {
  try {
    fc.assert(property, { seed: PROPERTY_SEED, numRuns: PROPERTY_CASES, verbose: true });
  } catch (error) {
    throw new Error(
      `${name} failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/task9_properties.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

function nonNegativeMap(value) {
  Object.values(value).forEach(quantity => {
    assert.equal(Number.isInteger(quantity), true);
    assert.ok(quantity >= 0);
  });
}

function combatDefinition(playerHp, mitigation, damage, supply, actionCost) {
  return {
    encounterId: 'property-economic-bounds',
    playerMaxHp: Math.max(1, playerHp),
    playerHp: Math.max(1, playerHp),
    enemyMaxHp: 100,
    enemyHp: 100,
    playerMitigation: mitigation,
    enemyMitigation: 0,
    actions: {
      spend: { damage: 1, cooldownMs: 0, cost: { wine: actionCost }, armorPenetration: 0 }
    },
    enemyAttack: { damage, cooldownMs: 0, armorPenetration: 0 },
    supplies: { wine: supply, cloth: 0, coin: 0, charm: 0 },
    reward: {},
    safeReturnPoint: { x: 20, y: 20 }
  };
}

const storesArbitrary = fc.record({
  wine: fc.integer({ min: 0, max: 50 }),
  cloth: fc.integer({ min: 0, max: 50 }),
  coin: fc.integer({ min: 0, max: 50 }),
  charm: fc.integer({ min: 0, max: 50 })
});

// **Validates: Requirements 3.7, 4.10, 6.4, 6.5, 7.5**
test(`Property 2: District, expedition, combat, and choice costs/losses stay bounded (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  const paidChoices = [
    ['abandoned-loom', 'weaving-room', 'oil-the-gears'],
    ['old-checkpoint', 'barricade', 'pay-bandages'],
    ['night-market', 'patrons-stall', 'buy-the-map'],
    ['night-market', 'patrons-stall', 'trade-a-secret'],
    ['quiet-hospital', 'sealed-ward', 'unseal-the-ledger']
  ];
  assertProperty('Property 2', fc.property(
    fc.integer({ min: 0, max: 30 }),
    fc.integer({ min: 0, max: 100 }),
    storesArbitrary,
    storesArbitrary,
    fc.record({
      wine: fc.integer({ min: 0, max: 60 }),
      cloth: fc.integer({ min: 0, max: 60 }),
      coin: fc.integer({ min: 0, max: 60 }),
      charm: fc.integer({ min: 0, max: 60 })
    }),
    fc.integer({ min: 1, max: 30 }),
    fc.integer({ min: 0, max: 40 }),
    fc.integer({ min: 0, max: 100 }),
    fc.integer({ min: 0, max: 20 }),
    fc.integer({ min: 1, max: 30 }),
    fc.constantFrom(...paidChoices),
    (population, requestedLoss, districtStores, expeditionStores, loadout, hp,
      mitigation, damage, supply, actionCost, paidChoice) => {
      districtStores = Object.assign({}, districtStores);
      expeditionStores = Object.assign({}, expeditionStores);
      loadout = Object.assign({}, loadout);
      const district = DistrictEconomy.normalize(Object.assign(DistrictEconomy.createState(0), {
        unlocked: true,
        population,
        capacity: Math.max(4, population),
        assignments: { host: population, runner: 0, confidante: 0, seamstress: 0 }
      }), 0);
      const districtLoss = DistrictEconomy.applyPopulationLoss(district, requestedLoss, 1);
      assert.ok(districtLoss.state.population >= 0);
      nonNegativeMap(districtLoss.state.assignments);
      assert.ok(DistrictEconomy.assignedPopulation(districtLoss.state) <= districtLoss.state.population);

      const districtBuilt = DistrictEconomy.increaseCapacity(
        DistrictEconomy.unlock(DistrictEconomy.createState(0), 0).state,
        districtStores,
        'tenement',
        1
      );
      nonNegativeMap(districtBuilt.stores);

      const embarkStoresSnapshot = structuredClone(expeditionStores);
      const embarked = ExpeditionService.embark(
        expeditionStores,
        {},
        { inventory: loadout },
        { capacity: ExpeditionService.Rules.BASE_CAPACITY, safeReturnPoint: { x: 20, y: 20 }, now: 1 }
      );
      nonNegativeMap(embarked.stores);
      nonNegativeMap(embarked.expedition.inventory);
      assert.deepEqual(expeditionStores, embarkStoresSnapshot);
      if (embarked.ok) {
        const defeated = ExpeditionService.defeat(embarked.stores, embarked.expedition, 'property-loss');
        nonNegativeMap(defeated.stores);
        nonNegativeMap(defeated.expedition.inventory);
        assert.equal(defeated.expedition.health, 0);
      }

      const combat = CombatService.createState(combatDefinition(hp, mitigation, damage, supply, actionCost));
      const attacked = CombatService.enemyAction(combat, 0, 1);
      assert.ok(attacked.state.playerHp >= 0);
      assert.ok(attacked.state.playerHp <= attacked.state.playerMaxHp);
      nonNegativeMap(attacked.state.supplies);
      const spent = CombatService.playerAction(combat, 'spend', 0, 2);
      nonNegativeMap(spent.state.supplies);

      const [setpieceId, sceneId, choiceId] = paidChoice;
      const setpiece = SetpieceService.createInitialState(expeditionStores);
      setpiece.setpieces.active = { setpieceId, landmarkId: setpieceId, sceneId };
      const choice = SetpieceService.choose(setpiece, choiceId, 1);
      nonNegativeMap(choice.state.stores);
    }
  ));
});

// **Validates: Requirements 4.3, 4.5, 5.4, 6.6, 7.5**
test(`Property 6: rejected embark, movement, choice, and combat action preserve snapshots (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertProperty('Property 6', fc.property(
    storesArbitrary,
    fc.integer(),
    fc.integer({ min: 0, max: 1000000 }),
    fc.integer({ min: 0, max: 1000000 }),
    (stores, worldSeed, invalidChoiceSuffix, invalidActionSuffix) => {
      stores = Object.assign({}, stores);
      const currentExpedition = ExpeditionService.createState({ safeReturnPoint: { x: 20, y: 20 } });
      const invalidLoadout = {
        inventory: { wine: stores.wine + 1, cloth: 0, coin: 0, charm: 0 }
      };
      const storesSnapshot = structuredClone(stores);
      const expeditionSnapshot = structuredClone(currentExpedition);
      const embark = ExpeditionService.embark(stores, currentExpedition, invalidLoadout, {
        capacity: 1000,
        safeReturnPoint: { x: 20, y: 20 },
        now: 1
      });
      assert.equal(embark.ok, false);
      assert.deepEqual(embark.stores, storesSnapshot);
      assert.deepEqual(embark.expedition, expeditionSnapshot);
      assert.deepEqual(stores, storesSnapshot);
      assert.deepEqual(currentExpedition, expeditionSnapshot);

      const world = WorldService.loadOrGenerate(null, worldSeed, 1, WorldService.Rules).world;
      const active = ExpeditionService.embark(
        { wine: 1, cloth: 0, coin: 0, charm: 0 },
        {},
        { inventory: { wine: 1, cloth: 0, coin: 0, charm: 0 } },
        { safeReturnPoint: world.home, now: 1 }
      ).expedition;
      const worldSnapshot = structuredClone(world);
      const activeSnapshot = structuredClone(active);
      const movement = WorldService.move(world, active, 'invalid-direction');
      assert.equal(movement.ok, false);
      assert.deepEqual(movement.world, worldSnapshot);
      assert.deepEqual(movement.expedition, activeSnapshot);
      assert.deepEqual(world, worldSnapshot);
      assert.deepEqual(active, activeSnapshot);

      const setpiece = SetpieceService.createInitialState(stores);
      setpiece.setpieces.active = {
        setpieceId: 'night-market', landmarkId: 'night-market', sceneId: 'patrons-stall'
      };
      const setpieceSnapshot = structuredClone(setpiece);
      const choice = SetpieceService.choose(setpiece, `invalid-choice-${invalidChoiceSuffix}`, 1);
      assert.equal(choice.ok, false);
      assert.deepEqual(choice.state, setpieceSnapshot);
      assert.deepEqual(setpiece, setpieceSnapshot);

      const combat = CombatService.createState(combatDefinition(10, 0, 1, 1, 1));
      const combatSnapshot = structuredClone(combat);
      const action = CombatService.playerAction(combat, `invalid-action-${invalidActionSuffix}`, 0, 1);
      assert.equal(action.ok, false);
      assert.deepEqual(action.state, combatSnapshot);
      assert.deepEqual(combat, combatSnapshot);
    }
  ));
});
