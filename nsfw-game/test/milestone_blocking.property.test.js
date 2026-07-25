'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const fc = require('fast-check');
const { evaluateQualityGate } = require('../script/gate_evaluator.js');

const PROPERTY_SEED = 18009209;
const PROPERTY_CASES = 500;
const ARTIFACT_IDS = [
  'node-results',
  'browser-results',
  'property-results',
  'asset-report',
  'defect-report',
  'environment-report'
];

const testResultArbitrary = fc.record({
  name: fc.constantFrom('node', 'browser', 'python', 'property', 'packaging'),
  status: fc.constantFrom('PASS', 'FAIL'),
  assertionsPassed: fc.integer({ min: 0, max: 2000 }),
  assertionsFailed: fc.integer({ min: 0, max: 20 })
});

const defectArbitrary = fc.record({
  id: fc.string({ minLength: 1, maxLength: 24 }),
  severity: fc.constantFrom('BLOCKER', 'NON_BLOCKER')
});

const gateInputArbitrary = fc.record({
  milestone: fc.constantFrom('Foundation', 'District', 'World', 'Encounters', 'FinalArc'),
  testResults: fc.array(testResultArbitrary, { minLength: 1, maxLength: 6 }),
  defects: fc.array(defectArbitrary, { maxLength: 8 }),
  requiredArtifacts: fc.uniqueArray(fc.constantFrom(...ARTIFACT_IDS), {
    minLength: 1,
    maxLength: ARTIFACT_IDS.length
  }),
  artifacts: fc.uniqueArray(fc.constantFrom(...ARTIFACT_IDS, 'optional-screenshot'), {
    maxLength: ARTIFACT_IDS.length + 1
  })
});

function expectedUnlock(input) {
  const completePass = input.testResults.every(
    result => result.status === 'PASS' && result.assertionsFailed === 0
  );
  const hasBlocker = input.defects.some(defect => defect.severity === 'BLOCKER');
  const availableArtifacts = new Set(input.artifacts);
  const hasEveryRequiredArtifact = input.requiredArtifacts.every(
    artifact => availableArtifacts.has(artifact)
  );
  return completePass && !hasBlocker && hasEveryRequiredArtifact;
}

function assertWithReproduction(property) {
  const details = fc.check(property, {
    seed: PROPERTY_SEED,
    numRuns: PROPERTY_CASES,
    verbose: true
  });
  if (!details.failed) return;

  const failure = details.errorInstance || details.error;
  const failureStack = failure && failure.stack ? failure.stack : String(failure);
  throw new Error(
    `Property 18 failed (seed=${PROPERTY_SEED}, path=${JSON.stringify(details.counterexamplePath)}, ` +
    `numRuns=${PROPERTY_CASES}, counterexample=${JSON.stringify(details.counterexample)}). ` +
    'Reproduce with: node --test test/milestone_blocking.property.test.js\n' +
    failureStack
  );
}

// **Validates: Requirements 2.3, 2.4, 12.12**
test(`Property 18: milestone blocking (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(gateInputArbitrary, input => {
    const evidence = evaluateQualityGate(input);
    const shouldUnlock = expectedUnlock(input);

    assert.equal(evidence.nextMilestoneUnlocked, shouldUnlock, JSON.stringify(input));
    assert.equal(evidence.decision, shouldUnlock ? 'PASS' : 'FAIL', JSON.stringify(input));
    assert.equal(
      evidence.assertionsFailed,
      input.testResults.reduce((total, result) => total + result.assertionsFailed, 0)
    );
    assert.deepEqual(
      evidence.blockerDefects,
      input.defects.filter(defect => defect.severity === 'BLOCKER')
    );
    assert.deepEqual(
      evidence.missingArtifacts,
      input.requiredArtifacts.filter(artifact => !input.artifacts.includes(artifact))
    );
  }));
});
