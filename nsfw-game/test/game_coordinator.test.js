'use strict';

module.exports = function runGameCoordinatorTests(api) {
  const { ok, section, ctx, fs, path, root } = api;
  const vm = require('vm');
  const coordinator = ctx.GameCoordinator;

  function cleanG1Evidence() {
    return {
      gate: 'G1',
      milestone: 'District',
      decision: 'PASS',
      sourceEvidenceSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      assertionCounts: { passed: 3, failed: 0 },
      resultCounts: {
        checksPassed: 2, checksFailed: 0, assertionsPassed: 3, assertionsFailed: 0
      },
      testResults: [
        { name: 'node', status: 'PASS', assertionsPassed: 2, assertionsFailed: 0 },
        { name: 'browser', status: 'PASS', assertionsPassed: 1, assertionsFailed: 0 }
      ],
      blockerDefects: [],
      requiredArtifacts: ['districtRun', 'browserLog'],
      artifacts: ['districtRun', 'browserLog'],
      missingArtifacts: [],
      nextMilestoneLock: { milestone: 'World Exploration', locked: false }
    };
  }

  section('0.4 Game Coordinator — lifecycle, travel, and milestone locks');
  const calls = [];
  const locations = [
    { id: 'den', isUnlocked: () => true, init: () => calls.push('init:den') },
    { id: 'parlour', isUnlocked: () => false, init: () => calls.push('init:parlour') },
    { id: 'district', isUnlocked: () => true, init: () => calls.push('init:district') },
    { id: 'world', isUnlocked: () => true, init: () => calls.push('init:world') }
  ];
  locations.forEach(location => {
    location.name = location.id;
    location.onArrival = () => {};
    location.dispose = () => {};
  });
  const registry = {
    allLocations: () => locations,
    get: id => locations.find(location => location.id === id) || null
  };
  const engine = { travelTo: location => calls.push('travel:' + location.id) };
  coordinator._resetForTests();
  coordinator.configure({ LocationRegistry: registry, Engine: engine });

  ok('World is locked before G1 evidence and is not initialized',
    coordinator.lockStatus().world === true && coordinator.initialize() === true &&
      calls.join(',') === 'init:den,init:district', calls.join(','));
  ok('initialize is idempotent', coordinator.initialize() === false && calls.length === 2);
  ok('World travel is fail-closed before G1 without side effects',
    coordinator.travelTo('world').reason === 'milestone-locked' && calls.length === 2);
  ok('unknown locations reject travel without side effects',
    coordinator.travelTo('missing').reason === 'unknown-location' && calls.length === 2);

  const failedGate = coordinator.completeMilestone('district', {
    decision: 'FAIL', assertionCounts: { failed: 1 }, blockerDefects: []
  });
  ok('a failed G1 keeps World locked without travel side effects',
    failedGate.ok === false && coordinator.lockStatus().world === true &&
      coordinator.travelTo('world').reason === 'milestone-locked' && calls.length === 2);
  const passedGate = coordinator.completeMilestone('district', cleanG1Evidence());
  ok('only complete clean G1 District evidence unlocks World',
    passedGate.ok === true && coordinator.lockStatus().world === false);
  ok('unlocked District travel initializes then delegates to Engine',
    coordinator.travelTo('district').ok === true && calls.slice(-2).join(',') === 'init:district,travel:district');
  ok('adjacent location navigation follows registered unlocked order',
    coordinator.adjacentLocation('den', 1) === 'district' &&
      coordinator.adjacentLocation('district', -1) === 'den');

  const reopenedEvidence = cleanG1Evidence();
  reopenedEvidence.decision = 'FAIL';
  reopenedEvidence.blockerDefects = [{ id: 'district-regression', severity: 'BLOCKER' }];
  reopenedEvidence.nextMilestoneLock.locked = true;
  const reopenedGate = coordinator.completeMilestone('district', reopenedEvidence);
  const callsAfterReopen = calls.length;
  ok('reopened G1 restores the World lock and blocks travel',
    reopenedGate.ok === false && coordinator.lockStatus().world === true &&
      coordinator.travelTo('world').reason === 'milestone-locked' && calls.length === callsAfterReopen);

  coordinator._resetForTests();
  const bootstrapContext = {};
  vm.createContext(bootstrapContext);
  vm.runInContext(fs.readFileSync(path.join(root, 'script', 'g1_bootstrap.js'), 'utf8'), bootstrapContext);
  const distributedBootstrap = bootstrapContext.G1Bootstrap;
  const bootstrapStart = calls.length;
  coordinator.configure({
    LocationRegistry: registry, Engine: engine, G1Bootstrap: distributedBootstrap
  });
  coordinator.initialize();
  const distributedEvidence = distributedBootstrap.getEvidence();
  ok('distributed bootstrap API is valid, hash-bound, and deeply frozen',
    distributedBootstrap.isValid() === true && Object.isFrozen(distributedBootstrap) &&
      Object.isFrozen(distributedEvidence) &&
      distributedEvidence.sourceEvidenceSha256 === distributedBootstrap.source.sha256);
  ok('standalone bootstrap consumes packaged G1 evidence without fetch or test injection',
    calls.slice(bootstrapStart).join(',') === 'init:den,init:district,init:world');

  const isolated = {};
  vm.createContext(isolated);
  vm.runInContext(fs.readFileSync(path.join(root, 'script', 'content_registry.js'), 'utf8'), isolated);
  const item = { id: 'district-gate', name: 'district gate', kind: 'building', maximum: 1, cost: { coin: 10 } };
  const job = { id: 'host', name: 'host', intervalMs: 10000, output: { wine: 1 } };
  isolated.ContentRegistry.registerItem(item);
  isolated.ContentRegistry.registerJob(job);
  ok('item and job registries retain stable definitions by id',
    isolated.ContentRegistry.getItem('district-gate') === item &&
      isolated.ContentRegistry.getJob('host') === job &&
      isolated.ContentRegistry.allItems().length === 1 && isolated.ContentRegistry.allJobs().length === 1);
  ok('registered item/job definitions participate in validation',
    isolated.ContentRegistry.validateAll().length === 0);
  let duplicateRejected = false;
  try {
    isolated.ContentRegistry.registerJob({ id: 'host', name: 'duplicate', intervalMs: 1, output: { wine: 1 } });
  } catch (error) {
    duplicateRejected = /duplicate job id/.test(error.message);
  }
  ok('registries reject a second definition with the same id', duplicateRejected);

  coordinator._resetForTests();
};
