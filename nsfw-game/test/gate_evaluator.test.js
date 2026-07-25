'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { evaluateQualityGate } = require('../script/gate_evaluator.js');

function passingInput() {
  return {
    milestone: 'Foundation',
    testResults: [
      { name: 'node', status: 'PASS', assertionsPassed: 291, assertionsFailed: 0 },
      { name: 'browser', status: 'PASS', assertionsPassed: 46, assertionsFailed: 0 }
    ],
    defects: [{ id: 'cosmetic-copy', severity: 'NON_BLOCKER' }],
    requiredArtifacts: ['node-log', 'browser-log'],
    artifacts: ['node-log', 'browser-log', 'screenshot']
  };
}

test('complete PASS unlocks the next milestone and records aggregate evidence', () => {
  const evidence = evaluateQualityGate(passingInput());

  assert.equal(evidence.decision, 'PASS');
  assert.equal(evidence.nextMilestoneUnlocked, true);
  assert.equal(evidence.assertionsPassed, 337);
  assert.equal(evidence.assertionsFailed, 0);
  assert.deepEqual(evidence.blockerDefects, []);
  assert.deepEqual(evidence.missingArtifacts, []);
});

test('a failed assertion locks the next milestone even when suite statuses say PASS', () => {
  const input = passingInput();
  input.testResults[0].assertionsFailed = 1;

  const evidence = evaluateQualityGate(input);
  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneUnlocked, false);
  assert.equal(evidence.assertionsFailed, 1);
});

test('an incomplete or failed suite locks the next milestone with zero failed assertions', () => {
  const input = passingInput();
  input.testResults[1].status = 'FAIL';

  const evidence = evaluateQualityGate(input);
  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneUnlocked, false);
});

test('a blocker locks while a non-blocker alone does not', () => {
  const input = passingInput();
  input.defects.push({ id: 'save-corruption', severity: 'BLOCKER' });

  const evidence = evaluateQualityGate(input);
  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneUnlocked, false);
  assert.deepEqual(evidence.blockerDefects.map(defect => defect.id), ['save-corruption']);
});

test('missing required artifacts are recorded and keep the milestone locked', () => {
  const input = passingInput();
  input.artifacts = ['node-log'];

  const evidence = evaluateQualityGate(input);
  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneUnlocked, false);
  assert.deepEqual(evidence.missingArtifacts, ['browser-log']);
});

test('a gate with no attempted test results is not a complete PASS', () => {
  const input = passingInput();
  input.testResults = [];

  const evidence = evaluateQualityGate(input);
  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneUnlocked, false);
});
