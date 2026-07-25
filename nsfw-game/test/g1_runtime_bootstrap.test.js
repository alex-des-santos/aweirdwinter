'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { generateBootstrap } = require('../tools/g1_runtime_bootstrap.js');

function cleanGate(decision = 'PASS') {
  const passed = decision === 'PASS';
  return {
    gate: 'G1',
    milestone: 'District',
    decision,
    recordedAt: '2026-07-21T16:37:52.550Z',
    assertionCounts: { passed: passed ? 3 : 0, failed: passed ? 0 : 1 },
    resultCounts: {
      checksPassed: passed ? 2 : 1,
      checksFailed: passed ? 0 : 1,
      assertionsPassed: passed ? 3 : 1,
      assertionsFailed: passed ? 0 : 1
    },
    testResults: passed ? [
      { name: 'node', status: 'PASS', assertionsPassed: 2, assertionsFailed: 0 },
      { name: 'browser', status: 'PASS', assertionsPassed: 1, assertionsFailed: 0 }
    ] : [{ name: 'browser', status: 'FAIL', assertionsPassed: 0, assertionsFailed: 1 }],
    blockerDefects: passed ? [] : [{ id: 'district-regression', severity: 'BLOCKER' }],
    requiredArtifacts: ['districtRun', 'browserLog'],
    artifacts: passed ? ['districtRun', 'browserLog'] : ['districtRun'],
    missingArtifacts: passed ? [] : ['browserLog'],
    nextMilestoneLock: { milestone: 'World Exploration', locked: !passed }
  };
}

function loadArtifact(filePath) {
  const context = {};
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(filePath, 'utf8'), context);
  return context.G1Bootstrap;
}

test('generated G1 bootstrap exposes hash-bound deeply frozen PASS evidence', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red-den-g1-bootstrap-'));
  const output = path.join(root, 'script', 'g1_bootstrap.js');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  generateBootstrap(cleanGate(), output);
  const bootstrap = loadArtifact(output);
  const evidence = bootstrap.getEvidence();

  assert.equal(bootstrap.isValid(), true);
  assert.equal(Object.isFrozen(bootstrap), true);
  assert.equal(Object.isFrozen(bootstrap.source), true);
  assert.match(bootstrap.payloadSha256, /^[a-f0-9]{64}$/);
  assert.match(bootstrap.source.sha256, /^[a-f0-9]{64}$/);
  assert.equal(evidence.sourceEvidenceSha256, bootstrap.source.sha256);
  assert.equal(Object.isFrozen(evidence), true);
  assert.equal(Object.isFrozen(evidence.testResults), true);
  assert.equal(evidence.decision, 'PASS');
  assert.equal(evidence.nextMilestoneLock.locked, false);
});

test('absent, FAIL, and reopened G1 evidence generate a locked bootstrap', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red-den-g1-locked-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const variants = [null, cleanGate('FAIL'), { ...cleanGate('FAIL'), reopenedAt: '2026-07-22T00:00:00Z' }];

  variants.forEach((gate, index) => {
    const output = path.join(root, String(index), 'g1_bootstrap.js');
    generateBootstrap(gate, output);
    const evidence = loadArtifact(output).getEvidence();
    assert.equal(evidence.decision, 'FAIL');
    assert.equal(evidence.nextMilestoneLock.locked, true);
  });
});

test('payload hash mismatch makes the distributed API return no evidence', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red-den-g1-tamper-'));
  const output = path.join(root, 'g1_bootstrap.js');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  generateBootstrap(cleanGate(), output);
  const original = fs.readFileSync(output, 'utf8');
  fs.writeFileSync(output, original.replace(
    /var expectedPayloadSha256 = '[a-f0-9]{64}';/,
    `var expectedPayloadSha256 = '${'0'.repeat(64)}';`
  ), 'utf8');

  const bootstrap = loadArtifact(output);
  assert.equal(bootstrap.isValid(), false);
  assert.equal(bootstrap.getEvidence(), null);
});
