'use strict';

module.exports = function runDistrictTests(api) {
  const { ok, section, ctx, $SM, District, DistrictEconomy, ContentRegistry, LocationRegistry, Parlour } = api;

  section('0.5 District — unlock, interface contract, and registries');
  ctx.State = ctx.StateGateway.createDefaultState();
  $SM.init();
  ok('District is registered before the fourth World location',
    LocationRegistry.get('district') === District && LocationRegistry.allLocations().length === 4);
  ok('District remains locked before both its feature and building gate exist', District.isUnlocked() === false);
  $SM.set('features.location.district', true);
  ok('feature flag alone cannot bypass the District building gate', District.isUnlocked() === false);
  $SM.set('game.buildings["district gate"]', 1);
  ok('District unlock requires persisted feature and building gate', District.isUnlocked() === true);
  ok('four shared-resource jobs and five District items are registered',
    ContentRegistry.allJobs().length === 4 && ContentRegistry.allItems().length === 5);
  ok('District jobs cover wine, coin, charm, and cloth exactly once',
    ContentRegistry.allJobs().map(job => Object.keys(job.output)[0]).sort().join(',') === 'charm,cloth,coin,wine');

  const originalInit = District.init;
  let initCalls = 0;
  District.init = () => { initCalls++; District._initialized = true; return initCalls === 1; };
  $SM.set('features.location.district', false);
  ok('Parlour District gate unlocks the feature one-shot',
    Parlour.unlockDistrict() === true && Parlour.unlockDistrict() === true &&
      $SM.get('features.location.district') === true && initCalls === 1);
  District._initialized = false;
  District.init = originalInit;

  section('0.6.1 District Economy — population and assignment conservation');
  const locked = DistrictEconomy.normalize(DistrictEconomy.createState(1000), 1000);
  ok('threshold zero remains locked until District unlock',
    locked.unlocked === false && Object.keys(locked.unlocks).length === 0);
  let unlocked = DistrictEconomy.unlock(locked, 1000);
  ok('unlock creates the documented initial population and capacity',
    unlocked.ok && unlocked.state.population === 4 && unlocked.state.capacity === 4);
  ok('threshold zero and population-four trade unlock fire on initial state',
    unlocked.state.unlocks.production === true && unlocked.state.unlocks.trade === true &&
      unlocked.newlyUnlocked.join(',') === 'production,trade');
  const thresholdAgain = DistrictEconomy.evaluateThresholds(unlocked.state);
  ok('threshold unlocks are one-shot', thresholdAgain.newlyUnlocked.length === 0);

  let assigned = DistrictEconomy.assign(unlocked.state, 'host', 3, 1000);
  ok('assign decreases available population without changing total population',
    assigned.ok && assigned.state.population === 4 && assigned.state.assignments.host === 3 &&
      DistrictEconomy.availablePopulation(assigned.state) === 1);
  const overAssigned = DistrictEconomy.assign(assigned.state, 'runner', 2, 1000);
  ok('assignment beyond available population rejects without mutation',
    !overAssigned.ok && overAssigned.reason === 'population-insufficient' &&
      overAssigned.state.assignments.runner === 0 && overAssigned.state.population === 4);
  let unassigned = DistrictEconomy.unassign(assigned.state, 'host', 2, 1000);
  ok('unassign returns workers to the available population',
    unassigned.ok && unassigned.state.assignments.host === 1 &&
      DistrictEconomy.availablePopulation(unassigned.state) === 3);
  ok('negative and unknown assignments are rejected',
    DistrictEconomy.assign(unassigned.state, 'host', -1, 1000).reason === 'count-must-be-non-negative-integer' &&
      DistrictEconomy.assign(unassigned.state, 'unknown', 1, 1000).reason === 'unknown-job');

  section('0.6.2 District Economy — buildings, costs, capacity, and limits');
  const stores = { wine: 10000, coin: 10000, charm: 10000, cloth: 10000 };
  const tenement = DistrictEconomy.increaseCapacity(unassigned.state, stores, 'tenement', 1000);
  ok('tenement pays documented costs and increases capacity by four',
    tenement.ok && tenement.state.capacity === 8 && tenement.state.buildings.tenement === 1 &&
      tenement.stores.coin === 9900 && tenement.stores.cloth === 9920);
  const admitted = DistrictEconomy.admit(tenement.state, 4, 1000);
  ok('population can grow to new capacity and unlock defense at threshold eight',
    admitted.ok && admitted.state.population === 8 && admitted.state.unlocks.defense === true &&
      admitted.newlyUnlocked.join(',') === 'defense');
  const capacityRejected = DistrictEconomy.admit(admitted.state, 1, 1000);
  ok('population growth cannot exceed capacity',
    !capacityRejected.ok && capacityRejected.reason === 'capacity-exceeded');

  let maximumState = unlocked.state;
  let maximumStores = stores;
  for (let level = 0; level < DistrictEconomy.BuildingDefinitions.tenement.maximum; level++) {
    const built = DistrictEconomy.increaseCapacity(maximumState, maximumStores, 'tenement', 1000);
    maximumState = built.state;
    maximumStores = built.stores;
  }
  const beyondMaximum = DistrictEconomy.increaseCapacity(maximumState, maximumStores, 'tenement', 1000);
  ok('building levels stop at their documented maximum',
    !beyondMaximum.ok && beyondMaximum.reason === 'building-at-maximum' &&
      beyondMaximum.state.buildings.tenement === 5 && beyondMaximum.state.capacity === 24);
  ok('building rejects atomically when a documented resource is insufficient', (() => {
    const before = JSON.stringify(unlocked.state);
    const rejected = DistrictEconomy.increaseCapacity(unlocked.state, { coin: 0, cloth: 0 }, 'workroom', 1000);
    return !rejected.ok && rejected.reason === 'resource-insufficient:coin' &&
      JSON.stringify(unlocked.state) === before && rejected.stores.coin === 0;
  })());

  section('0.6.3 District Economy — thresholds and one-shot progression');
  let thresholdState = DistrictEconomy.increaseCapacity(admitted.state, tenement.stores, 'tenement', 1000).state;
  const expedition = DistrictEconomy.admit(thresholdState, 4, 1000);
  ok('population twelve unlocks expedition once without relocking earlier capabilities',
    expedition.ok && expedition.state.population === 12 && expedition.state.unlocks.production === true &&
      expedition.state.unlocks.trade === true && expedition.state.unlocks.defense === true &&
      expedition.state.unlocks.expedition === true && expedition.newlyUnlocked.join(',') === 'expedition');
  ok('normalization does not duplicate already persisted threshold notifications',
    DistrictEconomy.evaluateThresholds(DistrictEconomy.normalize(expedition.state, 1000)).newlyUnlocked.length === 0);

  section('0.6.4 District Economy — defense, losses, and deterministic reduction');
  const watchPost = DistrictEconomy.increaseCapacity(admitted.state, tenement.stores, 'watch-post', 1000);
  const defendedLoss = DistrictEconomy.applyPopulationLoss(watchPost.state, 3, 2000);
  ok('watch-post defense mitigates population loss by its documented rating',
    watchPost.ok && watchPost.state.defenses === 2 && defendedLoss.requested === 3 &&
      defendedLoss.mitigated === 2 && defendedLoss.lost === 1 && defendedLoss.state.population === 7);

  const lossState = DistrictEconomy.normalize({
    unlocked: true,
    population: 8,
    capacity: 12,
    assignments: { host: 2, runner: 2, confidante: 2, seamstress: 2 },
    buildings: { tenement: 2, workroom: 0, 'watch-post': 0, 'road-office': 0 },
    productionTimestamps: { host: 0, runner: 0, confidante: 0, seamstress: 0 },
    lastCollectedAt: 0,
    defenses: 0,
    unlocks: {}
  }, 0);
  const loss = DistrictEconomy.applyPopulationLoss(lossState, 5, 2000);
  ok('population loss clamps at zero and preserves conservation',
    loss.ok && loss.state.population === 3 &&
      DistrictEconomy.assignedPopulation(loss.state) <= loss.state.population &&
      DistrictEconomy.validate(loss.state).length === 0);
  ok('loss reduces assignments deterministically in documented reverse order',
    loss.removedAssignments.seamstress === 2 && loss.removedAssignments.confidante === 2 &&
      loss.removedAssignments.runner === 1 && loss.state.assignments.host === 2);
  const totalLoss = DistrictEconomy.applyPopulationLoss(loss.state, 999, 3000);
  ok('oversized loss never creates negative population or assignments',
    totalLoss.state.population === 0 && DistrictEconomy.assignedPopulation(totalLoss.state) === 0 &&
      DistrictEconomy.validate(totalLoss.state).length === 0);

  section('0.7 District Economy — temporal production, catch-up, and persistence');
  let productionState = DistrictEconomy.unlock(DistrictEconomy.createState(0), 0).state;
  productionState = DistrictEconomy.assign(productionState, 'host', 2, 0).state;
  productionState = DistrictEconomy.assign(productionState, 'runner', 1, 0).state;
  const firstCollection = DistrictEconomy.collect(productionState, { wine: 0, coin: 0 }, 24000);
  ok('assigned jobs produce corresponding Shared Resources at documented intervals',
    firstCollection.ok && firstCollection.delta.wine === 4 && firstCollection.delta.coin === 2 &&
      firstCollection.stores.wine === 4 && firstCollection.stores.coin === 2);
  const duplicateCollection = DistrictEconomy.collect(firstCollection.state, firstCollection.stores, 24000);
  ok('collecting twice at the same timestamp is idempotent',
    duplicateCollection.delta.wine === 0 && duplicateCollection.delta.coin === 0 &&
      JSON.stringify(duplicateCollection.stores) === JSON.stringify(firstCollection.stores));
  const chunkOne = DistrictEconomy.collect(productionState, { wine: 0, coin: 0 }, 12000);
  const chunkTwo = DistrictEconomy.collect(chunkOne.state, chunkOne.stores, 24000);
  ok('chunked and single collection produce the same stores and timestamps',
    JSON.stringify(chunkTwo.stores) === JSON.stringify(firstCollection.stores) &&
      JSON.stringify(chunkTwo.state.productionTimestamps) === JSON.stringify(firstCollection.state.productionTimestamps));

  let workroomState = DistrictEconomy.unlock(DistrictEconomy.createState(0), 0).state;
  workroomState = DistrictEconomy.assign(workroomState, 'host', 4, 0).state;
  workroomState = DistrictEconomy.increaseCapacity(workroomState, stores, 'workroom', 0).state;
  const workroomCollection = DistrictEconomy.collect(workroomState, { wine: 0 }, 10000);
  ok('workroom productivity applies one documented bonus per four assigned workers',
    workroomCollection.delta.wine === 5 && workroomCollection.stores.wine === 5);

  let catchUpState = DistrictEconomy.unlock(DistrictEconomy.createState(0), 0).state;
  catchUpState = DistrictEconomy.assign(catchUpState, 'host', 1, 0).state;
  const catchUp = DistrictEconomy.collect(
    catchUpState, { wine: 0 }, DistrictEconomy.Rules.MAX_CATCH_UP_MS + 60 * 60 * 1000);
  ok('offline production is arithmetically capped at the documented 24 hours',
    catchUp.delta.wine === Math.floor(DistrictEconomy.Rules.MAX_CATCH_UP_MS / 10000));
  const backwards = DistrictEconomy.collect(firstCollection.state, firstCollection.stores, 23000);
  ok('collection rejects backwards time without changing persisted stores',
    !backwards.ok && backwards.reason === 'time-cannot-move-backwards' &&
      JSON.stringify(backwards.stores) === JSON.stringify(firstCollection.stores));
  ok('production timestamps and District branches remain persistable data',
    Number.isFinite(firstCollection.state.lastCollectedAt) &&
      DistrictEconomy.JobOrder.every(id => Number.isFinite(firstCollection.state.productionTimestamps[id])) &&
      ctx.StateGateway.OPTIONAL_BRANCHES.includes('district'));
};
