/* Application coordinator for location lifecycle and milestone locks. */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GameCoordinator = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var MILESTONE_ORDER = ['foundation', 'district', 'world', 'encounters', 'final', 'release'];
  var NEXT_MILESTONE = {
    foundation: 'district', district: 'world', world: 'encounters',
    encounters: 'final', final: 'release'
  };
  var dependencies = {};
  var initialized = false;
  var milestoneLocks = {
    foundation: false,
    district: false,
    world: true,
    encounters: true,
    final: true,
    release: true
  };

  function dependency(name) {
    return dependencies[name] || (root && root[name]);
  }

  function configure(options) {
    dependencies = options || {};
    return api;
  }

  function isNonNegativeInteger(value) {
    return typeof value === 'number' && isFinite(value) && Math.floor(value) === value && value >= 0;
  }

  function completeCountSet(counts) {
    var names = ['checksPassed', 'checksFailed', 'assertionsPassed', 'assertionsFailed'];
    if (!counts || typeof counts !== 'object') return false;
    return names.every(function (name) {
      return Object.prototype.hasOwnProperty.call(counts, name) && isNonNegativeInteger(counts[name]);
    });
  }

  function cleanDistrictG1Evidence(evidence) {
    if (!evidence || evidence.gate !== 'G1' || evidence.milestone !== 'District' ||
        evidence.decision !== 'PASS' ||
        !/^[a-f0-9]{64}$/.test(String(evidence.sourceEvidenceSha256 || ''))) return false;
    if (!evidence.assertionCounts || !isNonNegativeInteger(evidence.assertionCounts.passed) ||
        evidence.assertionCounts.passed === 0 || evidence.assertionCounts.failed !== 0) return false;
    if (!completeCountSet(evidence.resultCounts) || evidence.resultCounts.checksPassed === 0 ||
        evidence.resultCounts.checksFailed !== 0 || evidence.resultCounts.assertionsPassed === 0 ||
        evidence.resultCounts.assertionsFailed !== 0) return false;

    var blockers = evidence.blockerDefects;
    var missingArtifacts = evidence.missingArtifacts;
    var requiredArtifacts = evidence.requiredArtifacts;
    var artifacts = evidence.artifacts;
    var testResults = evidence.testResults;
    if (!Array.isArray(blockers) || blockers.length !== 0 ||
        !Array.isArray(missingArtifacts) || missingArtifacts.length !== 0 ||
        !Array.isArray(requiredArtifacts) || requiredArtifacts.length === 0 ||
        !Array.isArray(artifacts) || !Array.isArray(testResults) || testResults.length === 0) return false;

    var availableArtifacts = new Set(artifacts);
    if (!requiredArtifacts.every(function (artifact) { return availableArtifacts.has(artifact); })) return false;
    if (!testResults.every(function (result) {
      return result && result.status === 'PASS' &&
        isNonNegativeInteger(result.assertionsPassed) && result.assertionsFailed === 0;
    })) return false;

    var assertionsPassed = testResults.reduce(function (total, result) {
      return total + result.assertionsPassed;
    }, 0);
    return evidence.resultCounts.checksPassed === testResults.length &&
      evidence.resultCounts.assertionsPassed === assertionsPassed &&
      evidence.assertionCounts.passed === assertionsPassed &&
      evidence.nextMilestoneLock && evidence.nextMilestoneLock.locked === false;
  }

  function locationAllowed(locationId) {
    if (locationId === 'den' || locationId === 'parlour') return true;
    if (locationId === 'district') return !milestoneLocks.district;
    if (locationId === 'world') return !milestoneLocks.world;
    return true;
  }

  function evidenceFromBootstrap() {
    var bootstrap = dependency('G1Bootstrap');
    if (!bootstrap || !Object.isFrozen(bootstrap) || bootstrap.schemaVersion !== 1 ||
        bootstrap.algorithm !== 'SHA-256' ||
        !/^[a-f0-9]{64}$/.test(String(bootstrap.payloadSha256 || '')) ||
        !bootstrap.source || !Object.isFrozen(bootstrap.source) ||
        !/^[a-f0-9]{64}$/.test(String(bootstrap.source.sha256 || '')) ||
        typeof bootstrap.isValid !== 'function' || !bootstrap.isValid() ||
        typeof bootstrap.getEvidence !== 'function') return null;
    var evidence = bootstrap.getEvidence();
    if (!evidence || !Object.isFrozen(evidence) ||
        evidence.sourceEvidenceSha256 !== bootstrap.source.sha256) return null;
    return evidence;
  }

  function initialize() {
    if (initialized) return false;
    var registry = dependency('LocationRegistry');
    if (!registry) throw new Error('LocationRegistry is required');
    var g1Evidence = evidenceFromBootstrap();
    if (g1Evidence) completeMilestone('district', g1Evidence);
    var locations = registry.allLocations();
    for (var i = 0; i < locations.length; i++) {
      var location = locations[i];
      if (locationAllowed(location.id) && location.isUnlocked()) location.init();
    }
    initialized = true;
    return true;
  }

  function travelTo(locationId) {
    var registry = dependency('LocationRegistry');
    var engine = dependency('Engine');
    if (!registry || !engine) throw new Error('LocationRegistry and Engine are required');
    var location = registry.get(locationId);
    if (!location) return { ok: false, reason: 'unknown-location', locationId: locationId };
    if (!locationAllowed(locationId)) return { ok: false, reason: 'milestone-locked', locationId: locationId };
    if (!location.isUnlocked()) return { ok: false, reason: 'location-locked', locationId: locationId };
    location.init();
    engine.travelTo(location);
    return { ok: true, locationId: locationId, location: location };
  }

  function completeMilestone(milestone, evidence) {
    var normalized = String(milestone || '').toLowerCase();
    if (MILESTONE_ORDER.indexOf(normalized) === -1) {
      return { ok: false, reason: 'unknown-milestone', milestone: normalized };
    }
    var next = NEXT_MILESTONE[normalized];
    if (!next) return { ok: true, milestone: normalized, nextMilestone: null };
    var failed = evidence && evidence.assertionCounts
      ? Number(evidence.assertionCounts.failed || 0)
      : Number(evidence && evidence.assertionsFailed || 0);
    var blockers = evidence && (evidence.blockerDefects || evidence.blockers) || [];
    var passed = normalized === 'district'
      ? cleanDistrictG1Evidence(evidence)
      : !!evidence && evidence.decision === 'PASS' && failed === 0 && blockers.length === 0;
    milestoneLocks[next] = !passed;
    return {
      ok: passed,
      milestone: normalized,
      nextMilestone: next,
      locked: milestoneLocks[next],
      reason: passed ? null : 'gate-not-pass'
    };
  }

  function adjacentLocation(currentId, direction) {
    var registry = dependency('LocationRegistry');
    var locations = registry.allLocations().filter(function (location) {
      return locationAllowed(location.id) && location.isUnlocked();
    });
    var index = locations.findIndex(function (location) { return location.id === currentId; });
    var target = locations[index + (direction < 0 ? -1 : 1)];
    return target ? target.id : null;
  }

  function beginExpedition(selection) {
    if (milestoneLocks.world) return { ok: false, reason: 'world-milestone-locked', selection: selection };
    var service = dependency('ExpeditionService');
    return service && typeof service.embark === 'function'
      ? service.embark(selection)
      : { ok: false, reason: 'expedition-service-unavailable' };
  }

  function returnFromExpedition(reason) {
    var service = dependency('ExpeditionService');
    return service && typeof service.returnSafely === 'function'
      ? service.returnSafely(reason)
      : { ok: false, reason: 'expedition-service-unavailable' };
  }

  function lockStatus() {
    return Object.assign({}, milestoneLocks);
  }

  function resetForTests() {
    dependencies = {};
    initialized = false;
    milestoneLocks = {
      foundation: false, district: false, world: true,
      encounters: true, final: true, release: true
    };
  }

  var api = {
    MILESTONE_ORDER: MILESTONE_ORDER.slice(),
    configure: configure,
    initialize: initialize,
    travelTo: travelTo,
    adjacentLocation: adjacentLocation,
    beginExpedition: beginExpedition,
    returnFromExpedition: returnFromExpedition,
    completeMilestone: completeMilestone,
    lockStatus: lockStatus,
    _resetForTests: resetForTests
  };
  return api;
}));
