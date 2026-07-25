'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  G0_CAPABILITIES,
  aggregateG0Evidence,
  extractPbtEvidence,
  loadStore,
  recordGate,
  reopenGateForBlocker,
  routeCriticalDebt
} = require('../tools/quality_gate_runner.js');

function tempWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'red-den-gate-'));
  return { root, store: path.join(root, 'quality-gates.json') };
}

function writeStoredZip(filePath, files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    localParts.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += local.length + nameBytes.length + data.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  fs.writeFileSync(filePath, Buffer.concat([...localParts, centralDirectory, eocd]));
}

function completeInput(decision = 'PASS') {
  return {
    gate: 'G0',
    milestone: 'Foundation',
    executedAt: '2026-01-01T00:00:00.000Z',
    commands: [{ command: 'node test/run.js', workingDirectory: 'nsfw-game', exitCode: 0 }],
    environment: { node: 'v22.20.0', platform: 'test' },
    testResults: [{
      name: 'node', status: decision, assertionsPassed: 384,
      assertionsFailed: decision === 'PASS' ? 0 : 1
    }],
    pbt: [{ property: 'Property 18', seed: 18009209, counterexample: null }],
    defects: [],
    requiredArtifacts: ['nodeLog'],
    artifacts: ['nodeLog'],
    artifactPaths: { nodeLog: 'gate-evidence/logs/foundation-node.log' },
    capabilityCoverage: { sample: { status: 'PASS', evidence: [] } }
  };
}

function passingBaselineFixture() {
  const gameRoot = path.resolve(__dirname, '..');
  const baselinePath = path.join(gameRoot, 'gate-evidence', 'foundation-baseline.json');
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  baseline.decision = 'PASS';
  baseline.defects = [];
  baseline.checks = (baseline.checks || []).map(check => ({
    ...check,
    status: 'PASS',
    exitCode: 0,
    passed: check.name === 'node'
      ? Math.max(291, Number(check.passed || 0))
      : check.name === 'browser'
        ? Math.max(46, Number(check.passed || 0))
        : Math.max(1, Number(check.passed || 0)),
    failed: 0
  }));
  const resultFields = {
    node: 'node',
    browser: 'browser',
    'python-tooling': 'pythonTooling',
    'javascript-properties': 'javascriptProperties',
    'python-properties': 'pythonProperties',
    'gate-evaluator': 'gateEvaluator',
    'npm-dependency-consistency': 'npmDependencyConsistency',
    'python-dependency-consistency': 'pythonDependencyConsistency'
  };
  baseline.resultCounts = {};
  for (const check of baseline.checks) {
    const prefix = resultFields[check.name];
    if (prefix) {
      baseline.resultCounts[`${prefix}Passed`] = check.passed;
      baseline.resultCounts[`${prefix}Failed`] = check.failed;
    }
  }
  return { baselinePath, baseline };
}

test('PASS and FAIL decisions persist complete evidence and next-milestone lock state', t => {
  const { root, store } = tempWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const pass = recordGate(completeInput(), store, () => '2026-01-02T00:00:00.000Z');
  assert.equal(pass.decision, 'PASS');
  assert.equal(pass.nextMilestoneLock.locked, false);
  assert.deepEqual(pass.assertionCounts, { passed: 384, failed: 0 });
  assert.equal(pass.pbt[0].seed, 18009209);
  assert.equal(loadStore(store).gates.G0.environment.node, 'v22.20.0');

  const failedInput = completeInput('FAIL');
  failedInput.gate = 'G1';
  failedInput.milestone = 'District';
  failedInput.pbt[0].counterexample = '[0, -1]';
  const fail = recordGate(failedInput, store, () => '2026-01-03T00:00:00.000Z');
  assert.equal(fail.decision, 'FAIL');
  assert.equal(fail.nextMilestoneLock.locked, true);
  assert.equal(fail.pbt[0].counterexample, '[0, -1]');
  assert.equal(loadStore(store).gates.G1.assertionCounts.failed, 1);
});

test('a later blocker reopens an affected previous PASS and restores the lock', t => {
  const { root, store } = tempWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  recordGate(completeInput(), store, () => '2026-01-02T00:00:00.000Z');

  const reopened = reopenGateForBlocker(store, 'G0', {
    id: 'save-corruption-after-pass',
    summary: 'A later reload corrupts the current save.'
  }, () => '2026-01-04T00:00:00.000Z');

  assert.equal(reopened.decision, 'FAIL');
  assert.equal(reopened.nextMilestoneLock.locked, true);
  assert.equal(reopened.blockerDefects[0].id, 'save-corruption-after-pass');
  assert.equal(reopened.reopenedAt, '2026-01-04T00:00:00.000Z');
  assert.equal(loadStore(store).history.at(-1).type, 'GATE_REOPENED');
});

test('critical technical debt routes to the next unpassed applicable gate', t => {
  const { root, store } = tempWorkspace();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  recordGate(completeInput(), store, () => '2026-01-02T00:00:00.000Z');

  const route = routeCriticalDebt(store, {
    id: 'debt-import-size-limit',
    area: 'persistence',
    summary: 'Bound imported save size.',
    discoveredAtGate: 'G0'
  }, () => '2026-01-05T00:00:00.000Z');

  assert.equal(route.routedGate, 'G1');
  assert.equal(route.status, 'OPEN');
  assert.equal(loadStore(store).debtRoutes[0].id, 'debt-import-size-limit');
});

test('G0 aggregation requires every capability assertion and required artifact', t => {
  const originalCwd = process.cwd();
  const gameRoot = path.resolve(__dirname, '..');
  process.chdir(gameRoot);
  t.after(() => process.chdir(originalCwd));

  const { baselinePath, baseline } = passingBaselineFixture();
  const evidence = aggregateG0Evidence(baseline, { baselinePath });

  assert.deepEqual(Object.keys(evidence.capabilityCoverage).sort(), Object.keys(G0_CAPABILITIES).sort());
  assert.ok(evidence.requiredArtifacts.length >= 6);
  assert.ok(evidence.commands.length >= 4);
  assert.ok(evidence.testResults.length >= 4);
  assert.ok(Object.values(evidence.capabilityCoverage).every(result => result.status === 'PASS'));
  assert.equal(evidence.defects.length, 0);
});

test('PBT metadata parser retains JavaScript and Python property evidence', () => {
  const parsed = extractPbtEvidence(
    '# Subtest: Property 18: milestone blocking (seed=18009209, cases=500)\n' +
    'Property 18 failed (seed=18009209, path="1:0", numRuns=500, counterexample=[{"failed":1}]).\n' +
    'Property 19 PBT seed=19001413 cases=128\n' +
    'Property 20 PBT seed=20014678 cases=128\n' +
    'Property 21 PBT seed=21014101112 cases=128'
  );
  assert.equal(parsed.length, 5);
  assert.equal(parsed[0].property, 'Property 18: milestone blocking');
  assert.equal(parsed[0].seed, 18009209);
  assert.equal(parsed[1].counterexample, '[{"failed":1}]');
  assert.deepEqual(
    parsed.slice(2).map(entry => entry.property),
    ['Property 19', 'Property 20', 'Property 21']
  );
  assert.ok(parsed.every(entry => entry.property !== null));
});


const crypto = require('node:crypto');
const {
  G0_POST_ARCHIVE_CHECKS,
  G0_REQUIRED_PROPERTIES,
  aggregateFinalG0Evidence
} = require('../tools/quality_gate_runner.js');

function finalG0Fixture() {
  const gameRoot = path.resolve(__dirname, '..');
  const { baselinePath, baseline } = passingBaselineFixture();
  const { root, store } = tempWorkspace();
  const postArchivePath = path.join(root, 'post-archive-standalone.json');
  const rollbackPath = path.join(root, 'archive-rollback.json');
  const inventoryPath = path.join(gameRoot, 'tools', 'dependency-inventory.json');
  const postArtifactPaths = {
    standaloneArchive: path.join(root, 'standalone.zip'),
    extractedPackage: path.join(root, 'extracted'),
    sourceAssetReport: path.join(root, 'source-assets.json'),
    packageAssetReport: path.join(root, 'package-assets.json'),
    sourceBrowserReport: path.join(root, 'source-browser.json'),
    packageBrowserReport: path.join(root, 'package-browser.json')
  };
  const extractedFiles = {
    'index.html': '<!doctype html>',
    'script/startup_audit.js': '"use strict";',
    'vendor/jquery.min.js': 'jquery',
    'vendor/jquery.color-2.1.2.min.js': 'color'
  };
  for (const [relativePath, content] of Object.entries(extractedFiles)) {
    const filePath = path.join(postArtifactPaths.extractedPackage, ...relativePath.split('/'));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  }
  writeStoredZip(postArtifactPaths.standaloneArchive, extractedFiles);
  const assetReport = {
    status: 'PASS',
    counts: { scannedFiles: 4, referencedAssets: 1, missingPaths: 0, unsafeReferences: 0 },
    scannedFiles: Object.keys(extractedFiles),
    references: [{ path: 'script/startup_audit.js', kind: 'html-script-src', consumer: 'index.html' }],
    missingPaths: [],
    unsafeReferences: []
  };
  const browserReport = {
    status: 'PASS',
    counts: {
      assertionsPassed: 1, assertionsFailed: 0, requestsCaptured: 1,
      responsesCaptured: 1, networkRequestsBlocked: 1, missingPaths: 0,
      outsideRootPaths: 0, javascriptErrors: 0
    },
    assertions: [{ name: 'fixture assertion', passed: true, detail: '' }],
    requests: ['http://127.0.0.1/index.html'],
    responses: [{ url: 'http://127.0.0.1/index.html', status: 200 }]
  };
  fs.writeFileSync(postArtifactPaths.sourceAssetReport, JSON.stringify(assetReport), 'utf8');
  fs.writeFileSync(postArtifactPaths.packageAssetReport, JSON.stringify(assetReport), 'utf8');
  fs.writeFileSync(postArtifactPaths.sourceBrowserReport, JSON.stringify(browserReport), 'utf8');
  fs.writeFileSync(postArtifactPaths.packageBrowserReport, JSON.stringify(browserReport), 'utf8');
  const postArchive = {
    phase: 'post-archive',
    decision: 'PASS',
    archiveAllowed: false,
    executedAt: '2026-07-20T20:56:00.000Z',
    environment: { python: '3.13.9', node: 'v22.20.0' },
    checks: G0_POST_ARCHIVE_CHECKS.map(name => ({
      name, status: 'PASS', command: `fixture ${name}`, exitCode: 0, passed: 1, failed: 0,
      ...(name === 'package-content' ? { archiveEntries: 4 } : {})
    })),
    resultCounts: {
      checksPassed: G0_POST_ARCHIVE_CHECKS.length,
      checksFailed: 0,
      assertionsPassed: G0_POST_ARCHIVE_CHECKS.length,
      assertionsFailed: 0,
      sourceAssetsReferenced: 1,
      packageAssetsReferenced: 1,
      sourceRequestsCaptured: 1,
      packageRequestsCaptured: 1,
      networkRequestsBlocked: 2,
      packageFiles: 4
    },
    missingPaths: [],
    defects: [],
    legacyState: {
      before: { exists: true, entries: 218, digest: 'fixture-digest' },
      after: { exists: true, entries: 218, digest: 'fixture-digest' }
    },
    archiveApproval: { moveListSha256: 'fixture-move-list' }
  };
  fs.writeFileSync(postArchivePath, JSON.stringify(postArchive), 'utf8');
  const digest = filePath => crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  const rollback = {
    decision: 'ARCHIVED',
    archiveResult: 'PASS',
    rollbackResult: 'VERIFIED_NOT_EXECUTED',
    gateDecisions: { preArchive: 'PASS', postArchive: 'PASS' },
    rollbackVerification: { status: 'PASS' },
    errors: [],
    moves: Array.from({ length: 16 }, () => ({ archiveResult: 'MOVED' })),
    postArchiveEvidence: { sha256: digest(postArchivePath) },
    manifest: { sha256: 'historical-pre-archive-manifest-sha256' },
    archiveManifest: { sha256: 'historical-pre-archive-manifest-sha256' },
    currentManifest: { sha256: digest(inventoryPath), validationStatus: 'PASS' },
    approvedMoveListSha256: 'fixture-move-list'
  };
  fs.writeFileSync(rollbackPath, JSON.stringify(rollback), 'utf8');
  const options = {
    baselinePath, postArchivePath, rollbackPath, inventoryPath, postArtifactPaths
  };
  return { root, store, baseline, postArchive, rollback, options };
}

test('final G0 aggregation binds baseline, post-archive, rollback, properties, and District lock', t => {
  const originalCwd = process.cwd();
  const gameRoot = path.resolve(__dirname, '..');
  process.chdir(gameRoot);
  t.after(() => process.chdir(originalCwd));
  const fixture = finalG0Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const input = aggregateFinalG0Evidence(
    fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);

  const evidence = recordGate(input, fixture.store, () => '2026-07-20T21:00:00.000Z');

  assert.equal(evidence.gate, 'G0');
  assert.equal(evidence.decision, 'PASS');
  assert.deepEqual(input.pbt.map(property => Number(property.property.match(/\d+/)[0])), G0_REQUIRED_PROPERTIES);
  assert.ok(G0_POST_ARCHIVE_CHECKS.every(name =>
    evidence.testResults.some(result => result.name === `post-archive:${name}`)));
  assert.equal(evidence.blockerDefects.length, 0);
  assert.equal(evidence.missingArtifacts.length, 0);
  assert.equal(evidence.sourceEvidence.archiveManifestSha256, fixture.rollback.archiveManifest.sha256);
  assert.equal(evidence.sourceEvidence.currentManifestSha256, fixture.rollback.currentManifest.sha256);
  assert.deepEqual(
    {
      checksPassed: evidence.resultCounts.checksPassed,
      checksFailed: evidence.resultCounts.checksFailed,
      assertionsPassed: evidence.resultCounts.assertionsPassed,
      assertionsFailed: evidence.resultCounts.assertionsFailed
    },
    {
      checksPassed: evidence.testResults.length,
      checksFailed: 0,
      assertionsPassed: evidence.testResults.reduce(
        (total, result) => total + result.assertionsPassed, 0),
      assertionsFailed: 0
    }
  );
  assert.deepEqual(evidence.assertionCounts, {
    passed: evidence.resultCounts.assertionsPassed,
    failed: evidence.resultCounts.assertionsFailed
  });
  assert.equal(evidence.nextMilestoneLock.milestone, 'District');
  assert.equal(evidence.nextMilestoneLock.locked, false);
});

test('final G0 aggregation fails closed when a required post-archive check is absent', t => {
  const originalCwd = process.cwd();
  const gameRoot = path.resolve(__dirname, '..');
  process.chdir(gameRoot);
  t.after(() => process.chdir(originalCwd));
  const fixture = finalG0Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  fixture.postArchive.checks = fixture.postArchive.checks.filter(
    check => check.name !== 'package-offline-browser');
  const input = aggregateFinalG0Evidence(
    fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);

  const evidence = recordGate(input, fixture.store, () => '2026-07-20T21:00:00.000Z');

  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneLock.locked, true);
  assert.ok(evidence.blockerDefects.some(defect =>
    defect.id === 'g0-missing-check-package-offline-browser'));
});

test('final G0 aggregation fails closed when post-archive resultCounts do not reconcile', t => {
  const originalCwd = process.cwd();
  const gameRoot = path.resolve(__dirname, '..');
  process.chdir(gameRoot);
  t.after(() => process.chdir(originalCwd));
  const fixture = finalG0Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  fixture.postArchive.resultCounts.assertionsPassed += 1;

  const input = aggregateFinalG0Evidence(
    fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);
  const evidence = recordGate(input, fixture.store, () => '2026-07-20T21:00:00.000Z');

  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneLock.locked, true);
  assert.ok(evidence.blockerDefects.some(defect =>
    defect.id === 'g0-post-archive-result-counts-mismatch'));
});
test('final G0 requires literal PASS and typed zero-success counts for every baseline and post-archive check', t => {
  const variants = [
    { name: 'baseline missing status', target: 'baseline', mutate: check => { delete check.status; } },
    { name: 'baseline SKIP', target: 'baseline', mutate: check => { check.status = 'SKIP'; } },
    { name: 'baseline ERROR', target: 'baseline', mutate: check => { check.status = 'ERROR'; } },
    { name: 'post-archive missing status', target: 'post', mutate: check => { delete check.status; } },
    { name: 'post-archive SKIP', target: 'post', mutate: check => { check.status = 'SKIP'; } },
    { name: 'post-archive ERROR', target: 'post', mutate: check => { check.status = 'ERROR'; } },
    { name: 'baseline zero passed', target: 'baseline', mutate: check => { check.passed = 0; } },
    { name: 'post-archive zero passed', target: 'post', mutate: check => { check.passed = 0; } },
    { name: 'non-integer exit code', target: 'post', mutate: check => { check.exitCode = '0'; } },
    { name: 'negative passed', target: 'post', mutate: check => { check.passed = -1; } },
    { name: 'fractional failed', target: 'post', mutate: check => { check.failed = 0.5; } }
  ];

  for (const variant of variants) {
    const fixture = finalG0Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const checks = variant.target === 'baseline' ? fixture.baseline.checks : fixture.postArchive.checks;
    variant.mutate(checks[0]);
    const input = aggregateFinalG0Evidence(
      fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);
    const evidence = recordGate(input, fixture.store, () => '2026-07-20T21:01:00.000Z');

    assert.equal(evidence.decision, 'FAIL', variant.name);
    assert.equal(evidence.nextMilestoneLock.locked, true, variant.name);
  }
});

test('final G0 requires complete reconciled baseline and post-archive counts', t => {
  const variants = [
    {
      name: 'baseline resultCounts absent',
      mutate: fixture => { delete fixture.baseline.resultCounts; },
      defect: 'g0-baseline-result-counts-missing'
    },
    {
      name: 'baseline resultCounts incomplete',
      mutate: fixture => { delete fixture.baseline.resultCounts.nodeFailed; },
      defect: 'g0-baseline-result-counts-incomplete'
    },
    {
      name: 'baseline dependency resultCounts incomplete',
      mutate: fixture => { delete fixture.baseline.resultCounts.npmDependencyConsistencyPassed; },
      defect: 'g0-baseline-result-counts-incomplete'
    },
    {
      name: 'baseline resultCounts inconsistent',
      mutate: fixture => { fixture.baseline.resultCounts.nodePassed += 1; },
      defect: 'g0-baseline-result-counts-mismatch'
    },
    {
      name: 'post-archive extended count absent',
      mutate: fixture => { delete fixture.postArchive.resultCounts.packageFiles; },
      defect: 'g0-post-archive-result-counts-incomplete'
    },
    {
      name: 'post-archive extended count has wrong type',
      mutate: fixture => { fixture.postArchive.resultCounts.sourceAssetsReferenced = '1'; },
      defect: 'g0-post-archive-result-counts-invalid'
    },
    {
      name: 'post-archive report count inconsistent',
      mutate: fixture => { fixture.postArchive.resultCounts.packageRequestsCaptured += 1; },
      defect: 'g0-post-archive-result-counts-mismatch'
    }
  ];

  for (const variant of variants) {
    const fixture = finalG0Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    variant.mutate(fixture);
    const input = aggregateFinalG0Evidence(
      fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);
    const evidence = recordGate(input, fixture.store, () => '2026-07-20T21:02:00.000Z');

    assert.equal(evidence.decision, 'FAIL', variant.name);
    assert.ok(evidence.blockerDefects.some(defect => defect.id === variant.defect), variant.name);
  }
});

test('final G0 preserves separate historical and current archive manifest bindings', t => {
  const variants = [
    {
      name: 'historical binding absent',
      mutate: rollback => { delete rollback.archiveManifest; },
      defect: 'g0-archive-manifest-binding'
    },
    {
      name: 'historical binding changed',
      mutate: rollback => { rollback.archiveManifest.sha256 = 'altered'; },
      defect: 'g0-archive-manifest-binding'
    },
    {
      name: 'current binding absent',
      mutate: rollback => { delete rollback.currentManifest; },
      defect: 'g0-manifest-binding'
    }
  ];
  for (const variant of variants) {
    const fixture = finalG0Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    variant.mutate(fixture.rollback);
    const input = aggregateFinalG0Evidence(
      fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);
    const evidence = recordGate(input, fixture.store, () => '2026-07-20T21:03:00.000Z');
    assert.equal(evidence.decision, 'FAIL', variant.name);
    assert.ok(evidence.blockerDefects.some(defect => defect.id === variant.defect), variant.name);
  }
});

test('final G0 hash-binds and validates package and report artifact contents', t => {
  const fixture = finalG0Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const input = aggregateFinalG0Evidence(
    fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);
  const evidence = recordGate(input, fixture.store, () => '2026-07-20T21:03:00.000Z');

  assert.equal(evidence.decision, 'PASS');
  assert.match(evidence.artifactBindings.standaloneArchive.sha256, /^[a-f0-9]{64}$/);
  assert.match(evidence.artifactBindings.extractedPackage.treeSha256, /^[a-f0-9]{64}$/);
  for (const id of [
    'sourceAssetReport', 'packageAssetReport', 'sourceBrowserReport', 'packageBrowserReport'
  ]) {
    assert.match(evidence.artifactBindings[id].sha256, /^[a-f0-9]{64}$/, id);
  }

  fs.writeFileSync(fixture.options.postArtifactPaths.packageAssetReport, '{"status":"PASS"}', 'utf8');
  const alteredInput = aggregateFinalG0Evidence(
    fixture.baseline, fixture.postArchive, fixture.rollback, fixture.options);
  const altered = recordGate(alteredInput, fixture.store, () => '2026-07-20T21:04:00.000Z');
  assert.equal(altered.decision, 'FAIL');
  assert.ok(altered.blockerDefects.some(defect => defect.id === 'g0-artifact-packageAssetReport-invalid'));
});

test('final G0 rejects a package tree that diverges from the ZIP and empty PASS reports', t => {
  const changedTree = finalG0Fixture();
  t.after(() => fs.rmSync(changedTree.root, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(changedTree.options.postArtifactPaths.extractedPackage, 'index.html'),
    '<!doctype altered>', 'utf8');
  let input = aggregateFinalG0Evidence(
    changedTree.baseline, changedTree.postArchive, changedTree.rollback, changedTree.options);
  let evidence = recordGate(input, changedTree.store, () => '2026-07-20T21:05:00.000Z');
  assert.equal(evidence.decision, 'FAIL');
  assert.ok(evidence.blockerDefects.some(defect => defect.id === 'g0-artifact-package-content-mismatch'));

  const emptyReport = finalG0Fixture();
  t.after(() => fs.rmSync(emptyReport.root, { recursive: true, force: true }));
  fs.writeFileSync(emptyReport.options.postArtifactPaths.sourceAssetReport, JSON.stringify({
    status: 'PASS',
    counts: { scannedFiles: 0, referencedAssets: 0, missingPaths: 0, unsafeReferences: 0 },
    scannedFiles: [], references: [], missingPaths: [], unsafeReferences: []
  }), 'utf8');
  emptyReport.postArchive.resultCounts.sourceAssetsReferenced = 0;
  input = aggregateFinalG0Evidence(
    emptyReport.baseline, emptyReport.postArchive, emptyReport.rollback, emptyReport.options);
  evidence = recordGate(input, emptyReport.store, () => '2026-07-20T21:06:00.000Z');
  assert.equal(evidence.decision, 'FAIL');
  assert.ok(evidence.blockerDefects.some(defect => defect.id === 'g0-artifact-sourceAssetReport-invalid'));
});


const {
  G1_CAPABILITIES,
  G1_REQUIRED_CHECKS,
  G1_REQUIRED_PROPERTIES,
  G1_REQUIREMENTS,
  aggregateG1Evidence
} = require('../tools/quality_gate_runner.js');

function g1Fixture() {
  const gameRoot = path.resolve(__dirname, '..');
  const { root, store } = tempWorkspace();
  const runPath = path.join(root, 'district-g1-run.json');
  const artifactPaths = {
    districtRun: runPath,
    districtMobileViewport: path.join(root, 'district_360x640.png'),
    districtTabletViewport: path.join(root, 'district_768x1024.png'),
    districtDesktopViewport: path.join(root, 'district_1366x768.png')
  };
  Object.values(artifactPaths).slice(1).forEach(filePath => fs.writeFileSync(filePath, 'fixture', 'utf8'));

  const assertionsByCheck = new Map(G1_REQUIRED_CHECKS.map(name => [name, []]));
  for (const assertions of Object.values(G1_CAPABILITIES)) {
    for (const [checkName, assertion] of assertions) assertionsByCheck.get(checkName).push(assertion);
  }
  const checks = G1_REQUIRED_CHECKS.map(name => {
    const logPath = path.join(root, `${name}.log`);
    let output = assertionsByCheck.get(name).map(assertion => `  ✓ ${assertion}`).join('\n');
    if (name === 'javascript-properties') {
      output += '\n# Subtest: Property 1: population conservation (seed=10306007, cases=400)';
      output += '\n# Subtest: Property 3: income idempotence (seed=30512005, cases=400)';
      output += '\n# Subtest: Property 4: temporal chunking independence (seed=40512007, cases=400)';
    }
    fs.writeFileSync(logPath, `${output}\n`, 'utf8');
    return {
      name,
      status: 'PASS',
      command: `fixture ${name}`,
      workingDirectory: 'nsfw-game',
      exitCode: 0,
      passed: 1,
      failed: 0,
      log: path.relative(gameRoot, logPath).replaceAll('\\', '/')
    };
  });
  const g0Evidence = {
    decision: 'PASS',
    recordedAt: '2026-07-20T21:55:35.571Z',
    assertionCounts: { passed: 1426, failed: 0 },
    blockerDefects: [],
    missingArtifacts: [],
    nextMilestoneLock: { milestone: 'District', locked: false }
  };
  const run = {
    schemaVersion: 1,
    gate: 'District/G1 run',
    executedAt: '2026-07-20T22:00:00.000Z',
    environment: { node: 'v22.20.0', python: '3.13.9' },
    prerequisiteGates: { G0: g0Evidence },
    checks,
    resultCounts: {
      checksPassed: checks.length,
      checksFailed: 0,
      assertionsPassed: checks.length,
      assertionsFailed: 0
    },
    missingPaths: [],
    defects: [],
    decision: 'PASS'
  };
  fs.writeFileSync(runPath, JSON.stringify(run), 'utf8');
  return { root, store, runPath, artifactPaths, g0Evidence, run };
}

test('G1 aggregation records complete District evidence and unlocks World', t => {
  const fixture = g1Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const input = aggregateG1Evidence(fixture.run, {
    runPath: fixture.runPath,
    g0Evidence: fixture.g0Evidence,
    artifactPaths: fixture.artifactPaths
  });
  const evidence = recordGate(input, fixture.store, () => '2026-07-20T22:01:00.000Z');

  assert.equal(evidence.decision, 'PASS');
  assert.equal(evidence.nextMilestoneLock.milestone, 'World Exploration');
  assert.equal(evidence.nextMilestoneLock.locked, false);
  assert.deepEqual(evidence.pbt.map(property => propertyNumberForTest(property)), G1_REQUIRED_PROPERTIES);
  assert.ok(evidence.pbt.every(property => property.seed && property.counterexample === null));
  assert.ok(Object.values(evidence.capabilityCoverage).every(result => result.status === 'PASS'));
  assert.equal(evidence.blockerDefects.length, 0);
  assert.equal(evidence.missingArtifacts.length, 0);
});

function propertyNumberForTest(entry) {
  return Number(entry.property.match(/Property\s+(\d+)/i)[1]);
}

test('G1 aggregation fails closed for incomplete checks, properties, capabilities, or viewports', t => {
  const variants = [
    {
      name: 'missing check',
      mutate: fixture => { fixture.run.checks = fixture.run.checks.filter(check => check.name !== 'package-inputs'); },
      defect: 'g1-missing-check-package-inputs'
    },
    {
      name: 'failed check',
      mutate: fixture => {
        const check = fixture.run.checks.find(candidate => candidate.name === 'node');
        Object.assign(check, { status: 'FAIL', exitCode: 1, passed: 0, failed: 1 });
      },
      defect: 'g1-failed-check-node'
    },
    {
      name: 'missing property',
      mutate: fixture => {
        const check = fixture.run.checks.find(candidate => candidate.name === 'javascript-properties');
        const logPath = path.resolve(path.resolve(__dirname, '..'), check.log);
        fs.writeFileSync(logPath, fs.readFileSync(logPath, 'utf8').replace(/^.*Property 4.*\r?\n?/m, ''), 'utf8');
      },
      defect: 'g1-missing-property-4'
    },
    {
      name: 'missing capability assertion',
      mutate: fixture => {
        const check = fixture.run.checks.find(candidate => candidate.name === 'browser');
        const logPath = path.resolve(path.resolve(__dirname, '..'), check.log);
        fs.writeFileSync(logPath, fs.readFileSync(logPath, 'utf8').replace(
          '  ✓ no console or runtime errors across unlock, production, loss, reload, and viewports\n', ''), 'utf8');
      },
      defect: 'g1-evidence-consoleAndRuntimeErrors'
    },
    {
      name: 'missing viewport artifact',
      mutate: fixture => fs.rmSync(fixture.artifactPaths.districtMobileViewport),
      missingArtifact: 'districtMobileViewport'
    }
  ];

  for (const variant of variants) {
    const fixture = g1Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    variant.mutate(fixture);
    const input = aggregateG1Evidence(fixture.run, {
      runPath: fixture.runPath,
      g0Evidence: fixture.g0Evidence,
      artifactPaths: fixture.artifactPaths
    });
    const evidence = recordGate(input, fixture.store, () => '2026-07-20T22:02:00.000Z');
    assert.equal(evidence.decision, 'FAIL', variant.name);
    assert.equal(evidence.nextMilestoneLock.locked, true, variant.name);
    if (variant.defect) {
      assert.ok(evidence.blockerDefects.some(defect => defect.id === variant.defect), variant.name);
    }
    if (variant.missingArtifact) {
      assert.ok(evidence.missingArtifacts.includes(variant.missingArtifact), variant.name);
    }
  }
});


test('G1 accepts only literal PASS with exitCode zero and zero failed assertions', t => {
  const variants = [
    { name: 'missing status', mutate: check => { delete check.status; } },
    { name: 'SKIP status', mutate: check => { check.status = 'SKIP'; } },
    { name: 'ERROR status', mutate: check => { check.status = 'ERROR'; } },
    { name: 'unknown status', mutate: check => { check.status = 'COMPLETE'; } },
    { name: 'nonzero exitCode', mutate: check => { check.exitCode = 2; } },
    { name: 'zero passed count', mutate: (check, run) => {
      check.passed = 0;
      run.resultCounts.assertionsPassed -= 1;
    } },
    { name: 'positive failed count', mutate: check => { check.failed = 1; } }
  ];

  for (const variant of variants) {
    const fixture = g1Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    variant.mutate(fixture.run.checks.find(check => check.name === 'node'), fixture.run);
    const input = aggregateG1Evidence(fixture.run, {
      runPath: fixture.runPath,
      g0Evidence: fixture.g0Evidence,
      artifactPaths: fixture.artifactPaths
    });
    const evidence = recordGate(input, fixture.store, () => '2026-07-20T22:03:00.000Z');

    assert.equal(evidence.decision, 'FAIL', variant.name);
    assert.equal(evidence.nextMilestoneLock.locked, true, variant.name);
    assert.ok(evidence.blockerDefects.some(defect => defect.id === 'g1-failed-check-node'), variant.name);
  }
});

test('G1 resultCounts is mandatory, complete, non-negative, and reconciled', t => {
  const variants = [
    {
      name: 'missing resultCounts',
      mutate: run => { delete run.resultCounts; },
      defect: 'g1-result-counts-missing'
    },
    {
      name: 'missing resultCounts field',
      mutate: run => { delete run.resultCounts.assertionsFailed; },
      defect: 'g1-result-counts-incomplete'
    },
    {
      name: 'negative resultCounts field',
      mutate: run => { run.resultCounts.checksFailed = -1; },
      defect: 'g1-result-counts-invalid'
    },
    {
      name: 'check totals do not reconcile',
      mutate: run => { run.resultCounts.checksPassed -= 1; },
      defect: 'g1-result-counts-mismatch'
    },
    {
      name: 'assertion totals do not reconcile',
      mutate: run => { run.resultCounts.assertionsPassed += 1; },
      defect: 'g1-result-counts-mismatch'
    },
    {
      name: 'reconciled totals still report failures',
      mutate: run => {
        Object.assign(run.checks[0], { status: 'FAIL', exitCode: 1, passed: 0, failed: 1 });
        Object.assign(run.resultCounts, {
          checksPassed: G1_REQUIRED_CHECKS.length - 1,
          checksFailed: 1,
          assertionsPassed: G1_REQUIRED_CHECKS.length - 1,
          assertionsFailed: 1
        });
      },
      defect: 'g1-reported-failures'
    }
  ];

  for (const variant of variants) {
    const fixture = g1Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    variant.mutate(fixture.run);
    const input = aggregateG1Evidence(fixture.run, {
      runPath: fixture.runPath,
      g0Evidence: fixture.g0Evidence,
      artifactPaths: fixture.artifactPaths
    });
    const evidence = recordGate(input, fixture.store, () => '2026-07-20T22:04:00.000Z');

    assert.equal(evidence.decision, 'FAIL', variant.name);
    assert.equal(evidence.nextMilestoneLock.locked, true, variant.name);
    assert.ok(evidence.blockerDefects.some(defect => defect.id === variant.defect), variant.name);
  }
});



{
const {
  G2_BROWSER_SEED,
  G2_CANONICAL_COMMANDS,
  G2_CAPABILITIES,
  G2_GENERATOR_VERSION,
  G2_PROPERTY_SEEDS,
  G2_REQUIRED_CHECKS,
  G2_REQUIRED_PROPERTIES,
  G2_REQUIREMENTS,
  acquireDirectoryLock,
  aggregateG2Evidence,
  commitStoreCas,
  createExecutionIdentity,
  defaultG2ArtifactPaths,
  g2Layout,
  minimalG2Environment,
  publishLegacyAliasesBestEffort,
  releaseDirectoryLock,
  sha256CanonicalJson,
  storeSnapshot,
  verifyExecutionIdentity,
  writeJsonAtomic
} = require('../tools/quality_gate_runner.js');

function recordGate(input) {
  const blockerDefects = (input.defects || []).filter(defect => defect && defect.severity === 'BLOCKER');
  const missingArtifacts = (input.requiredArtifacts || []).filter(
    artifact => !(input.artifacts || []).includes(artifact));
  const failedResult = (input.testResults || []).some(result =>
    !result || result.status !== 'PASS' || result.assertionsFailed !== 0);
  const decision = blockerDefects.length === 0 && missingArtifacts.length === 0 && !failedResult
    ? 'PASS' : 'FAIL';
  return {
    ...input,
    blockerDefects,
    missingArtifacts,
    decision,
    nextMilestoneLock: {
      milestone: 'Encounters and Setpieces',
      locked: decision !== 'PASS'
    }
  };
}

const G2_ARTIFACT_FOR_CHECK = {
  node: 'nodeLog',
  'javascript-properties': 'javascriptPropertiesLog',
  'python-properties': 'pythonPropertiesLog',
  'gate-evaluator': 'gateEvaluatorLog',
  'python-tooling': 'pythonToolingLog',
  browser: 'browserLog',
  'package-inputs': 'packageInputsLog',
  'active-reference-audit': 'activeReferenceAuditLog'
};

function sha256ForTest(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function g2Fixture() {
  const gameRoot = path.resolve(__dirname, '..');
  const { root, store } = tempWorkspace();
  const artifactPaths = {
    worldRun: path.join(root, 'world-g2-run.json'),
    nodeLog: path.join(root, 'world-node.log'),
    javascriptPropertiesLog: path.join(root, 'world-javascript-properties.log'),
    pythonPropertiesLog: path.join(root, 'world-python-properties.log'),
    gateEvaluatorLog: path.join(root, 'world-gate-evaluator.log'),
    pythonToolingLog: path.join(root, 'world-python-tooling.log'),
    browserLog: path.join(root, 'world-browser.log'),
    packageInputsLog: path.join(root, 'world-package-inputs.log'),
    activeReferenceAuditLog: path.join(root, 'world-active-reference-audit.log'),
    g2BrowserReport: path.join(root, 'g2-browser-report.json'),
    worldMobileViewport: path.join(root, 'world-360x640.png'),
    worldTabletViewport: path.join(root, 'world-768x1024.png'),
    worldDesktopViewport: path.join(root, 'world-1366x768.png')
  };

  function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }
  function pngChunk(type, data) {
    const name = Buffer.from(type, 'ascii');
    const chunk = Buffer.alloc(data.length + 12);
    chunk.writeUInt32BE(data.length, 0);
    name.copy(chunk, 4);
    data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(Buffer.concat([name, data])), data.length + 8);
    return chunk;
  }
  function fixturePng(width, height, blank = false) {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; ihdr[9] = 6;
    const rowBytes = width * 4 + 1;
    const pixels = Buffer.alloc(rowBytes * height);
    for (let y = 0; y < height; y++) {
      const row = y * rowBytes;
      pixels[row] = 0;
      for (let x = 0; x < width; x++) {
        const offset = row + 1 + x * 4;
        pixels[offset] = blank ? 32 : (x * 17 + y * 3) & 0xff;
        pixels[offset + 1] = blank ? 32 : (x * 5 + y * 11) & 0xff;
        pixels[offset + 2] = blank ? 32 : (x * 13 + y * 7) & 0xff;
        pixels[offset + 3] = 255;
      }
    }
    return Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', require('node:zlib').deflateSync(pixels)),
      pngChunk('IEND', Buffer.alloc(0))
    ]);
  }
  for (const [id, width, height] of [
    ['worldMobileViewport', 360, 640],
    ['worldTabletViewport', 768, 1024],
    ['worldDesktopViewport', 1366, 768]
  ]) fs.writeFileSync(artifactPaths[id], fixturePng(width, height));

  const assertionsByCheck = new Map(G2_REQUIRED_CHECKS.map(name => [name, []]));
  for (const assertions of Object.values(G2_CAPABILITIES)) {
    for (const [checkName, assertion] of assertions) assertionsByCheck.get(checkName).push(assertion);
  }
  const checks = G2_REQUIRED_CHECKS.map(name => {
    const artifactId = G2_ARTIFACT_FOR_CHECK[name];
    const command = G2_CANONICAL_COMMANDS[name];
    let output = command.split(' && ')
      .map(stage => `$ ${stage}\n[exitCode=0]\ncanonical fixture output`)
      .join('\n\n');
    output += `\n${assertionsByCheck.get(name).map(assertion => `  ✓ ${assertion}`).join('\n')}`;
    if (name === 'javascript-properties') {
      let testNumber = 11;
      for (const number of G2_REQUIRED_PROPERTIES) {
        const title = `Property ${number}: G2 fixture (seed=${G2_PROPERTY_SEEDS[number]}, cases=400)`;
        output += `\n# Subtest: ${title}`;
        output += `\nok ${testNumber++} - ${title}`;
      }
    }
    fs.writeFileSync(artifactPaths[artifactId], `${output}\n`, 'utf8');
    return {
      name,
      status: 'PASS',
      command,
      workingDirectory: 'nsfw-game',
      exitCode: 0,
      passed: 1,
      failed: 0,
      log: path.relative(gameRoot, artifactPaths[artifactId]).replaceAll('\\', '/')
    };
  });

  const browserAssertions = [...new Set(Object.values(G2_CAPABILITIES).flat()
    .filter(([check]) => check === 'browser').map(([, assertion]) => assertion))]
    .map(name => ({ section: 'fixture', name, passed: true, detail: '{}' }));
  const viewportEvidence = {};
  const panelFor = (width, height) => ({
    clientWidth: width, clientHeight: height, scrollWidth: width,
    scrollHeight: height, scrollLeft: 0, scrollTop: 0
  });
  const reachabilityFor = (selector, width, height, panel) => ({
    selector, exists: true, scrollIntoViewIfNeeded: true,
    rect: { left: 1, top: 1, right: 11, bottom: 11, width: 10, height: 10 },
    panelRect: { left: 0, top: 0, right: width, bottom: height, width, height },
    viewportIntersection: {
      horizontalPixels: 10, verticalPixels: 10, horizontal: true, vertical: true
    },
    panelIntersection: {
      horizontalPixels: 10, verticalPixels: 10, horizontal: true, vertical: true
    },
    display: 'block', visibility: 'visible', pointerEvents: 'auto',
    disabled: false, disabledClass: false, ariaDisabled: null,
    viewport: { width, height }, panel: { ...panel }
  });
  for (const [key, id, width, height] of [
    ['360x640', 'worldMobileViewport', 360, 640],
    ['768x1024', 'worldTabletViewport', 768, 1024],
    ['1366x768', 'worldDesktopViewport', 1366, 768]
  ]) {
    const panel = panelFor(width, height);
    viewportEvidence[key] = {
      height,
      isolatedContext: true,
      interaction: 'playwright-dom-click',
      actionObserved: true,
      reachabilityObserved: true,
      encounters: false,
      viewport: { width, height },
      panel,
      controls: {
        worldEmbark: reachabilityFor('#worldEmbark', width, height, panel),
        passableMovement: reachabilityFor('#world_move_east', width, height, panel),
        worldLandmark: reachabilityFor('#worldLandmark', width, height, panel),
        worldReturn: reachabilityFor('#worldReturn', width, height, panel)
      },
      movement: {
        selector: '#world_move_east', passable: true, statusBefore: 'active',
        statusAfter: 'active', actionObserved: true, manhattanDelta: 1, wineDelta: 1
      },
      screenshot: path.relative(gameRoot, artifactPaths[id]).replaceAll('\\', '/'),
      sha256: sha256ForTest(artifactPaths[id]), bytes: fs.statSync(artifactPaths[id]).size
    };
  }
  const expedition = { status: 'active', inventory: { wine: 27 }, equipment: ['perfume'] };
  const world = {
    position: { x: 23, y: 20 }, revealed: ['20,20', '23,20'],
    visitedLandmarks: ['lantern-house'], clearedLandmarks: ['lantern-house'],
    seed: G2_BROWSER_SEED, rows: ['.........................................']
  };
  const capabilityNames = [
    'public-dom-embark', 'public-dom-movement', 'public-dom-safe-landmark',
    'public-dom-safe-return', 'wine-insufficient-public-byte-exact',
    'vertical-reachability-and-action-360x640',
    'vertical-reachability-and-action-768x1024',
    'vertical-reachability-and-action-1366x768'
  ];
  const journeysExecuted = ['migration-current', 'migration-legacy', 'main', 'wine-insufficient-dom'];
  const browserReport = {
    schema: 'the-red-den/g2-browser-audit-v2', status: 'PASS',
    scope: 'Expedition and World only', encounters: false,
    excludedClaims: { defeat: false, loot: false, setpiece: false }, gateRecorded: false,
    counts: {
      assertions: browserAssertions.length, passed: browserAssertions.length, failed: 0,
      blockers: 0, screenshots: 3, seeds: 1,
      journeysExecuted: journeysExecuted.length, capabilities: capabilityNames.length,
      capabilitiesPassed: capabilityNames.length, capabilitiesFailed: 0,
      consoleErrors: 0, runtimeErrors: 0, externalRequests: 0
    },
    reconciliation: {
      assertions: true, capabilities: true, blockers: true, screenshots: true,
      capabilityNamesUnique: true, capabilityInventoryComplete: true
    },
    capabilities: capabilityNames.map(name => {
      const viewportKey = name.startsWith('vertical-reachability-and-action-')
        ? name.slice('vertical-reachability-and-action-'.length) : null;
      const evidence = {
        'public-dom-embark': { action: 'DOM #worldEmbark click', status: 'active' },
        'public-dom-movement': {
          action: 'DOM #world_move_east click', manhattanDelta: 1, wineBefore: 30, wineAfter: 29
        },
        'public-dom-safe-landmark': {
          action: 'DOM #worldLandmark click', landmarkStatus: 'cleared',
          reachability: reachabilityFor('#worldLandmark', 1366, 768, panelFor(700, 738))
        },
        'public-dom-safe-return': {
          action: 'DOM #worldReturn click', status: 'returned',
          reachability: reachabilityFor('#worldReturn', 1366, 768, panelFor(700, 738))
        },
        'wine-insufficient-public-byte-exact': {
          actions: [
            'DOM #worldEmbark click with 1 wine',
            'DOM #world_move_east click',
            'DOM #world_move_east click'
          ],
          stateByteExact: true, saveByteExact: true,
          notificationObserved: 'the last measure of wine is gone.'
        }
      }[name] || viewportEvidence[viewportKey];
      return { name, interaction: 'playwright-dom-click', actionObserved: true, evidence };
    }),
    blockers: [], journeysExecuted, assertions: browserAssertions,
    runtime: Object.fromEntries([
      'current-v1 migration', 'legacy-v0 migration',
      'malformed-world recovery', 'main G2 journey'
    ].map(bucket => [bucket, {
      consoleErrors: [], pageErrors: [], requestFailures: [], httpErrors: [], externalRequests: []
    }])),
    evidence: {
      seed: {
        value: G2_BROWSER_SEED, expectedValue: G2_BROWSER_SEED,
        generatorVersion: G2_GENERATOR_VERSION,
        expectedGeneratorVersion: G2_GENERATOR_VERSION,
        generatedByFallback: false
      },
      route: {
        exists: true, length: 25, first: { x: 20, y: 20 }, last: { x: 38, y: 20 },
        expectedLast: { x: 38, y: 20 }, landmarkIndexes: [3, 7, 11, 15, 20, 24],
        orthogonal: true, passable: true
      },
      metrics: {
        saveBytes: JSON.stringify({ expedition, world }).length, importLimitBytes: 1024 * 1024,
        serialize: { samples: 200, totalMs: 2, averageMs: 0.01, p95Ms: 0.02, maxMs: 0.1 },
        parse: { samples: 200, totalMs: 3, averageMs: 0.015, p95Ms: 0.03, maxMs: 0.2 },
        stateErrors: []
      },
      viewports: viewportEvidence,
      wineInsufficient: {
        stateByteExact: true, saveByteExact: true,
        stateSha256Before: 'a'.repeat(64), stateSha256After: 'a'.repeat(64),
        saveSha256Before: 'b'.repeat(64), saveSha256After: 'b'.repeat(64),
        notificationObserved: 'the last measure of wine is gone.',
        notificationExpected: 'the last measure of wine is gone.'
      },
      journey: {
        landmark: { landmarkStatus: 'cleared', replay: false },
        reload: { expedition, world }
      }
    }
  };
  fs.writeFileSync(artifactPaths.g2BrowserReport, JSON.stringify(browserReport), 'utf8');

  const g1Results = G1_REQUIRED_CHECKS.map(name => ({
    name, status: 'PASS', command: `fixture ${name}`,
    assertionsPassed: 1, assertionsFailed: 0, log: `${name}.log`
  }));
  const g1Commands = G1_REQUIRED_CHECKS.map(name => ({
    command: `fixture ${name}`, workingDirectory: 'nsfw-game', exitCode: 0
  })).concat({
    command: 'node tools/quality_gate_runner.js record-g1 --run gate-evidence/district-g1-run.json',
    workingDirectory: 'nsfw-game', exitCode: 0
  });
  const g1Artifacts = [
    'districtRun', 'nodeLog', 'javascriptPropertiesLog', 'pythonPropertiesLog',
    'gateEvaluatorLog', 'pythonToolingLog', 'browserLog', 'packageInputsLog',
    'activeReferenceAuditLog', 'districtMobileViewport', 'districtTabletViewport',
    'districtDesktopViewport'
  ];
  const g1Evidence = {
    schemaVersion: 1, gate: 'G1', milestone: 'District', requirements: [...G1_REQUIREMENTS],
    executedAt: '2026-07-20T22:00:00.000Z', recordedAt: '2026-07-20T22:01:00.000Z',
    commands: g1Commands,
    testResults: g1Results,
    assertionCounts: { passed: g1Results.length, failed: 0 },
    resultCounts: {
      checksPassed: g1Results.length, checksFailed: 0,
      assertionsPassed: g1Results.length, assertionsFailed: 0
    },
    pbt: G1_REQUIRED_PROPERTIES.map(number => ({
      property: `Property ${number}`,
      seed: ({ 1: 10306007, 3: 30512005, 4: 40512007 })[number],
      counterexample: null
    })),
    defects: [], blockerDefects: [], missingArtifacts: [], missingPaths: [],
    requiredArtifacts: [...g1Artifacts], artifacts: [...g1Artifacts],
    artifactPaths: Object.fromEntries(g1Artifacts.map(id => [id, `fixture/${id}`])),
    capabilityCoverage: Object.fromEntries(
      Object.entries(G1_CAPABILITIES).map(([name, definitions]) => [name, {
        status: 'PASS',
        evidence: definitions.map(([check, assertion]) => ({ check, assertion, found: true }))
      }])),
    decision: 'PASS',
    nextMilestoneLock: { milestone: 'World Exploration', locked: false }
  };
  const run = {
    schemaVersion: 1,
    gate: 'World/G2 run',
    executedAt: '2026-07-21T00:00:00.000Z',
    environment: { node: 'v22.20.0', python: '3.13.9' },
    prerequisiteGates: { G1: g1Evidence },
    checks,
    resultCounts: {
      checksPassed: checks.length,
      checksFailed: 0,
      assertionsPassed: checks.reduce((total, check) => total + check.passed, 0),
      assertionsFailed: 0
    },
    missingPaths: [],
    blockers: [],
    runtimeErrors: [],
    defects: [],
    artifactBindings: {},
    decision: 'PASS'
  };
  for (const [id, artifactPath] of Object.entries(artifactPaths)) {
    if (id !== 'worldRun') run.artifactBindings[id] = { sha256: sha256ForTest(artifactPath) };
  }
  fs.writeFileSync(artifactPaths.worldRun, JSON.stringify(run), 'utf8');
  return {
    root, store, runPath: artifactPaths.worldRun, artifactPaths, g1Evidence, run,
    makePng: fixturePng
  };
}

function aggregateG2Fixture(fixture) {
  return aggregateG2Evidence(fixture.run, {
    runPath: fixture.runPath,
    g1Evidence: fixture.g1Evidence,
    artifactPaths: fixture.artifactPaths
  });
}

function rewriteBoundG2Artifact(fixture, artifactId, content) {
  fs.writeFileSync(fixture.artifactPaths[artifactId], content, 'utf8');
  fixture.run.artifactBindings[artifactId] = {
    sha256: sha256ForTest(fixture.artifactPaths[artifactId])
  };
}

test('G2 exports the canonical scope and aggregates a fully hash-bound PASS for Encounters', t => {
  const fixture = g2Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  assert.deepEqual(G2_REQUIRED_CHECKS, G1_REQUIRED_CHECKS);
  assert.deepEqual(G2_REQUIRED_PROPERTIES, [5, 7, 8, 9]);
  assert.deepEqual(G2_PROPERTY_SEEDS, {
    5: 50512004, 7: 70512006, 8: 80512005, 9: 90512009
  });
  assert.deepEqual(G2_REQUIREMENTS, [
    '2.3', '2.4', '2.5',
    '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '4.10',
    '5.1', '5.2', '5.3', '5.4', '5.5', '5.7', '5.8', '5.9',
    '12.1', '12.6', '12.10', '12.11', '12.12', '12.13', '12.14'
  ]);
  assert.equal(G2_REQUIREMENTS.includes('5.6'), false);
  assert.equal(G2_REQUIREMENTS.includes('5.8'), true);
  const browserClaims = Object.values(G2_CAPABILITIES).flat()
    .filter(([check]) => check === 'browser').map(([, assertion]) => assertion);
  assert.ok(browserClaims.every(assertion => !/\b(defeat|loot)\b/iu.test(assertion)));
  assert.ok(G2_CAPABILITIES.landmarkReturnAndDefeat.some(([check, assertion]) =>
    check === 'node' &&
    assertion === 'defeat never enters successful return processing and loses only expedition cargo'));

  const input = aggregateG2Fixture(fixture);
  const evidence = recordGate(input, fixture.store, () => '2026-07-21T00:01:00.000Z');
  assert.equal(evidence.decision, 'PASS');
  assert.deepEqual(evidence.pbt.map(propertyNumberForTest), G2_REQUIRED_PROPERTIES);
  assert.ok(evidence.pbt.every(entry =>
    entry.seed === G2_PROPERTY_SEEDS[propertyNumberForTest(entry)] && entry.counterexample === null));
  assert.deepEqual(Object.keys(evidence.capabilityCoverage).sort(), Object.keys(G2_CAPABILITIES).sort());
  assert.ok(Object.values(evidence.capabilityCoverage).every(result => result.status === 'PASS'));
  assert.deepEqual(
    Object.keys(evidence.artifactBindings).filter(id => id !== 'g2PersistedPayload').sort(),
    Object.keys(fixture.artifactPaths).sort());
  assert.match(evidence.artifactBindings.g2PersistedPayload.sha256, /^[a-f0-9]{64}$/);
  assert.equal(evidence.sourceEvidence.persistedPayloadSha256,
    evidence.artifactBindings.g2PersistedPayload.sha256);
  assert.match(evidence.sourceEvidence.g1Sha256, /^[a-f0-9]{64}$/);
  assert.match(evidence.artifactBindings.worldRun.sha256, /^[a-f0-9]{64}$/);
  assert.equal(evidence.nextMilestoneLock.milestone, 'Encounters and Setpieces');
  assert.equal(evidence.nextMilestoneLock.locked, false);
});

test('record-g2 CLI is retired without invoking it', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'tools', 'quality_gate_runner.js'), 'utf8');
  assert.match(source, /record-g2 is retired; use the canonical execute-g2 command/u);
  assert.doesNotMatch(source, /RED_DEN_G2_AUTH_FILE|RED_DEN_G2_AUTH_TOKEN/u);
});

test('G2 authorization and recorder factories are absent from the public API', () => {
  const api = require('../tools/quality_gate_runner.js');
  for (const name of [
    'createG2RunAuthorization', 'attachG2RunProvenance', 'recordAuthorizedG2',
    'consumeG2RunAuthorization', 'executeCanonicalG2'
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(api, name), false, name);
  }
});

test('exported recordGate rejects direct G2 evidence without writing a store', t => {
  const fixture = g2Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const input = aggregateG2Fixture(fixture);
  assert.throws(
    () => require('../tools/quality_gate_runner.js').recordGate(input, fixture.store),
    /private execute-g2 capability/u);
  assert.equal(fs.existsSync(fixture.store), false);
});

test('G2 capability browser assertions are names from the real structured browser report', () => {
  const report = JSON.parse(fs.readFileSync(
    path.join(__dirname, 'artifacts', 'g2-browser-report.json'), 'utf8'));
  const passed = new Set(report.assertions.filter(assertion => assertion.passed).map(assertion => assertion.name));
  for (const [check, assertion] of Object.values(G2_CAPABILITIES).flat()) {
    if (check === 'browser') assert.ok(passed.has(assertion), assertion);
  }
});

test('G2 requires an auditable G1 PASS with World Exploration unlocked', t => {
  const variants = [
    evidence => { evidence.decision = 'FAIL'; },
    evidence => { evidence.assertionCounts.failed = 1; },
    evidence => { evidence.blockerDefects.push({ id: 'late-blocker' }); },
    evidence => { evidence.missingArtifacts.push('browserLog'); },
    evidence => { evidence.nextMilestoneLock.locked = true; },
    evidence => { evidence.nextMilestoneLock.milestone = 'District'; },
    evidence => { delete evidence.recordedAt; },
    evidence => { evidence.requirements.pop(); },
    evidence => { evidence.testResults[0].assertionsPassed += 1; },
    evidence => { evidence.resultCounts.assertionsPassed += 1; },
    evidence => { evidence.pbt[0].counterexample = '[minimal]'; },
    evidence => { evidence.pbt[0].seed += 1; },
    evidence => { delete evidence.capabilityCoverage.unlockAndLifecycle; },
    evidence => { evidence.capabilityCoverage.unlockAndLifecycle.evidence[0].found = false; },
    evidence => { evidence.artifacts.pop(); },
    evidence => { evidence.requiredArtifacts.splice(0, 2); evidence.artifacts.splice(0, 2); }
  ];
  for (const [variantIndex, mutate] of variants.entries()) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    mutate(fixture.g1Evidence);
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(defect => defect.id === 'g2-g1-prerequisite'),
      `G1 mutation ${variantIndex}`);
    const evidence = recordGate(input, fixture.store);
    assert.equal(evidence.decision, 'FAIL');
    assert.equal(evidence.nextMilestoneLock.locked, true);
  }
});

test('G2 rejects missing, extra, duplicated, and non-successful canonical checks', t => {
  const variants = [
    {
      name: 'missing', mutate: run => run.checks.pop(), defect: 'g2-missing-check-active-reference-audit'
    },
    {
      name: 'extra', mutate: run => run.checks.push({
        name: 'extra-suite', status: 'PASS', exitCode: 0, passed: 1, failed: 0
      }), defect: 'g2-extra-check-extra-suite'
    },
    {
      name: 'duplicate', mutate: run => run.checks.push({ ...run.checks[0] }),
      defect: 'g2-duplicate-check-node'
    },
    {
      name: 'status', mutate: run => { run.checks[0].status = 'SKIP'; },
      defect: 'g2-failed-check-node'
    },
    {
      name: 'exitCode', mutate: run => { run.checks[0].exitCode = '0'; },
      defect: 'g2-failed-check-node'
    },
    {
      name: 'passed count', mutate: run => { run.checks[0].passed = -1; },
      defect: 'g2-check-counts-invalid'
    },
    {
      name: 'zero passed count', mutate: run => {
        run.checks[0].passed = 0;
        run.resultCounts.assertionsPassed -= 1;
      },
      defect: 'g2-failed-check-node'
    },
    {
      name: 'failed count', mutate: run => { run.checks[0].failed = 0.5; },
      defect: 'g2-check-counts-invalid'
    },
    {
      name: 'command', mutate: run => { run.checks[0].command = 'node fake-g2.js'; },
      defect: 'g2-command-mismatch-node'
    },
    {
      name: 'working directory', mutate: run => { run.checks[0].workingDirectory = '.'; },
      defect: 'g2-command-mismatch-node'
    }
  ];
  for (const variant of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    variant.mutate(fixture.run);
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(defect => defect.id === variant.defect), variant.name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', variant.name);
  }
});

test('G2 resultCounts is mandatory, complete, typed, zero-failure, and reconciled', t => {
  const variants = [
    { name: 'missing', mutate: run => { delete run.resultCounts; }, defect: 'g2-result-counts-missing' },
    { name: 'incomplete', mutate: run => { delete run.resultCounts.assertionsFailed; }, defect: 'g2-result-counts-incomplete' },
    { name: 'invalid', mutate: run => { run.resultCounts.checksPassed = '8'; }, defect: 'g2-result-counts-invalid' },
    { name: 'negative', mutate: run => { run.resultCounts.checksFailed = -1; }, defect: 'g2-result-counts-invalid' },
    { name: 'check mismatch', mutate: run => { run.resultCounts.checksPassed = 7; }, defect: 'g2-result-counts-mismatch' },
    { name: 'assertion mismatch', mutate: run => { run.resultCounts.assertionsPassed += 1; }, defect: 'g2-result-counts-mismatch' },
    {
      name: 'reported failures',
      mutate: run => {
        Object.assign(run.checks[0], { status: 'FAIL', exitCode: 1, passed: 0, failed: 1 });
        Object.assign(run.resultCounts, {
          checksPassed: 7, checksFailed: 1, assertionsPassed: 7, assertionsFailed: 1
        });
      },
      defect: 'g2-reported-failures'
    }
  ];
  for (const variant of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    variant.mutate(fixture.run);
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(defect => defect.id === variant.defect), variant.name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', variant.name);
  }
});

test('G2 requires fixed property seeds, null counterexamples, and all required properties', t => {
  const variants = [
    {
      name: 'wrong seed',
      transform: text => text.replace('seed=50512004', 'seed=50512003'),
      defect: 'g2-seed-property-5'
    },
    {
      name: 'counterexample',
      transform: text => text.replace(
        /^.*Property 7.*$/m,
        'Property 7 failed (seed=70512006, path="0", numRuns=1, counterexample=[0]).'),
      defect: 'g2-counterexample-property-7'
    },
    {
      name: 'missing',
      transform: text => text.replace(/^.*Property 9.*\r?\n?/m, ''),
      defect: 'g2-missing-property-9'
    }
  ];
  for (const variant of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const id = 'javascriptPropertiesLog';
    rewriteBoundG2Artifact(
      fixture, id, variant.transform(fs.readFileSync(fixture.artifactPaths[id], 'utf8')));
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(defect => defect.id === variant.defect), variant.name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', variant.name);
  }
});

test('G2 derives browser capability coverage only from passed structured report assertions', t => {
  const fixture = g2Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const capability = 'persistenceAndReload';
  const assertionName = G2_CAPABILITIES[capability].find(([check]) => check === 'browser')[1];
  const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
  report.assertions.find(assertion => assertion.name === assertionName).passed = false;
  report.counts.passed -= 1;
  report.counts.failed += 1;
  rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
  fs.appendFileSync(fixture.artifactPaths.browserLog, `  ✓ ${assertionName}\n`, 'utf8');
  fixture.run.artifactBindings.browserLog.sha256 = sha256ForTest(fixture.artifactPaths.browserLog);
  const input = aggregateG2Fixture(fixture);
  assert.ok(input.defects.some(defect => defect.id === `g2-evidence-${capability}`));
  assert.equal(recordGate(input, fixture.store).decision, 'FAIL');
});

test('G2 requires zero missing paths, blockers, and runtime errors', t => {
  const variants = [
    ['missingPaths', 'missing/world.js', 'g2-missing-paths'],
    ['blockers', { id: 'world-blocker' }, 'g2-blockers'],
    ['runtimeErrors', 'TypeError: fixture', 'g2-runtime-errors']
  ];
  for (const [field, value, defectId] of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    fixture.run[field].push(value);
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(defect => defect.id === defectId));
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL');
  }
});

test('G2 requires every log, browser report, and real World viewport artifact', t => {
  for (const artifactId of ['nodeLog', 'worldMobileViewport', 'g2BrowserReport']) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    fs.rmSync(fixture.artifactPaths[artifactId]);
    const evidence = recordGate(aggregateG2Fixture(fixture), fixture.store);
    assert.equal(evidence.decision, 'FAIL', artifactId);
    assert.ok(evidence.missingArtifacts.includes(artifactId), artifactId);
  }
});

test('G2 rejects absent or wrong bindings and post-binding artifact tampering', t => {
  const absent = g2Fixture();
  t.after(() => fs.rmSync(absent.root, { recursive: true, force: true }));
  delete absent.run.artifactBindings.browserLog;
  let input = aggregateG2Fixture(absent);
  assert.ok(input.defects.some(defect => defect.id === 'g2-artifact-binding-missing-browserLog'));

  const wrong = g2Fixture();
  t.after(() => fs.rmSync(wrong.root, { recursive: true, force: true }));
  wrong.run.artifactBindings.worldDesktopViewport.sha256 = '0'.repeat(64);
  input = aggregateG2Fixture(wrong);
  assert.ok(input.defects.some(defect =>
    defect.id === 'g2-artifact-binding-mismatch-worldDesktopViewport'));

  const tampered = g2Fixture();
  t.after(() => fs.rmSync(tampered.root, { recursive: true, force: true }));
  fs.appendFileSync(tampered.artifactPaths.nodeLog, 'tampered after binding\n', 'utf8');
  input = aggregateG2Fixture(tampered);
  assert.ok(input.defects.some(defect => defect.id === 'g2-artifact-binding-mismatch-nodeLog'));
  assert.equal(recordGate(input, tampered.store).decision, 'FAIL');
});

test('G2 rejects malformed browser status, counts, runtime, route, metrics, and payload', t => {
  const variants = [
    ['schema v1', report => { report.schema = 'the-red-den/g2-browser-audit-v1'; },
      'g2-browser-report-invalid'],
    ['status', report => { report.status = 'SKIP'; }, 'g2-browser-report-invalid'],
    ['counts', report => { report.counts.passed += 1; }, 'g2-browser-report-invalid'],
    ['capability inventory', report => { report.capabilities.pop(); }, 'g2-browser-report-invalid'],
    ['duplicate capability', report => { report.capabilities[1].name = report.capabilities[0].name; },
      'g2-browser-report-invalid'],
    ['capability interaction', report => { report.capabilities[0].interaction = 'evaluate'; },
      'g2-browser-report-invalid'],
    ['scope exclusion', report => { report.excludedClaims.loot = true; }, 'g2-browser-report-invalid'],
    ['reconciliation', report => { report.reconciliation.capabilities = false; },
      'g2-browser-report-invalid'],
    ['runtime', report => { report.runtime['main G2 journey'].consoleErrors.push('boom'); },
      'g2-browser-runtime-invalid'],
    ['route', report => { report.evidence.route.passable = false; }, 'g2-browser-route-invalid'],
    ['metrics', report => { report.evidence.metrics.parse.samples = 0; }, 'g2-browser-metrics-invalid'],
    ['landmark cleared', report => { report.evidence.journey.landmark.landmarkStatus = 'available'; },
      'g2-browser-landmark-invalid'],
    ['landmark replay proof', report => {
      report.evidence.journey.landmark.replay = true;
      report.assertions.find(assertion =>
        assertion.name === 'cleared landmark DOM revisit reports no replay').detail =
        JSON.stringify({ notifications: 2, stateErrors: [] });
    }, 'g2-browser-landmark-invalid'],
    ['wine byte exact', report => { report.evidence.wineInsufficient.saveByteExact = false; },
      'g2-browser-wine-invalid'],
    ['payload tampered', report => { report.evidence.journey.reload.world.position.x = '23'; },
      'g2-browser-payload-invalid']
  ];
  for (const [name, mutate, defect] of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
    mutate(report);
    rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(item => item.id === defect), name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', name);
  }
});

test('G2 rejects opaque, array, or incomplete evidence for all eight real browser capabilities', t => {
  const variants = [
    ['embark opaque', 'public-dom-embark', evidence => Object.assign(evidence, {})],
    ['movement array', 'public-dom-movement', null, []],
    ['landmark missing reachability', 'public-dom-safe-landmark', evidence => { delete evidence.reachability; }],
    ['return not returned', 'public-dom-safe-return', evidence => { evidence.status = 'active'; }],
    ['wine non-DOM actions', 'wine-insufficient-public-byte-exact', evidence => { evidence.actions = ['evaluate()']; }],
    ['mobile panel missing', 'vertical-reachability-and-action-360x640', evidence => { delete evidence.panel; }],
    ['tablet movement wrong', 'vertical-reachability-and-action-768x1024', evidence => { evidence.movement.wineDelta = 0; }],
    ['desktop controls opaque', 'vertical-reachability-and-action-1366x768', evidence => { evidence.controls = {}; }]
  ];
  for (const [name, capabilityName, mutate, replacement] of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
    const capability = report.capabilities.find(item => item.name === capabilityName);
    if (replacement !== undefined) capability.evidence = replacement;
    else if (name === 'embark opaque') capability.evidence = {};
    else mutate(capability.evidence);
    rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(item => item.id === 'g2-browser-report-invalid'), name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', name);
  }
});

test('G2 requires the exact viewport evidence key set reconciled with screenshot count', t => {
  const variants = [
    ['extra viewport', report => {
      report.evidence.viewports['375x667'] = report.evidence.viewports['360x640'];
    }],
    ['invalid viewport key', report => {
      report.evidence.viewports.mobile = report.evidence.viewports['360x640'];
    }]
  ];
  for (const [name, mutate] of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
    mutate(report);
    rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(item => item.id === 'g2-browser-report-invalid'), name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', name);
  }
});

test('G2 requires the exact browser seed, generator version, and no fallback', t => {
  const variants = [
    ['seed', seed => { seed.value = 'self-attested-seed'; }],
    ['generator version', seed => { seed.generatorVersion = G2_GENERATOR_VERSION + 1; }],
    ['fallback', seed => { seed.generatedByFallback = true; }]
  ];
  for (const [name, mutate] of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
    mutate(report.evidence.seed);
    rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(item => item.id === 'g2-browser-seed-invalid'), name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', name);
  }
});

test('G2 binds check.log to the authorized artifact and rejects divergence', t => {
  const fixture = g2Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  fixture.run.checks.find(check => check.name === 'node').log = fixture.run.checks
    .find(check => check.name === 'browser').log;
  const input = aggregateG2Fixture(fixture);
  assert.ok(input.defects.some(defect => defect.id === 'g2-check-log-mismatch-node'));
  assert.equal(recordGate(input, fixture.store).decision, 'FAIL');
});

test('G2 rejects logs that omit the exact canonical invocation provenance', t => {
  const fixture = g2Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  const id = 'packageInputsLog';
  rewriteBoundG2Artifact(fixture, id, 'Results: 1 passed, 0 failed\n');
  const input = aggregateG2Fixture(fixture);
  assert.ok(input.defects.some(defect =>
    defect.id === 'g2-check-log-provenance-package-inputs'));
  assert.equal(recordGate(input, fixture.store).decision, 'FAIL');
});

test('G2 validates PNG signature, exact IHDR dimensions, and report hash freshness', t => {
  const variants = [
    ['invalid PNG', fixture => fs.writeFileSync(fixture.artifactPaths.worldMobileViewport, 'not png'),
      'g2-screenshot-invalid-worldMobileViewport'],
    ['wrong dimension', fixture => {
      const data = fs.readFileSync(fixture.artifactPaths.worldMobileViewport);
      data.writeUInt32BE(361, 16);
      fs.writeFileSync(fixture.artifactPaths.worldMobileViewport, data);
    }, 'g2-screenshot-invalid-worldMobileViewport'],
    ['stale report hash', fixture => {
      const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
      report.evidence.viewports['360x640'].sha256 = '0'.repeat(64);
      rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    }, 'g2-screenshot-invalid-worldMobileViewport'],
    ['viewport not isolated or actionable', fixture => {
      const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
      Object.assign(report.evidence.viewports['360x640'], {
        isolatedContext: false, actionObserved: false, reachabilityObserved: false
      });
      rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    }, 'g2-screenshot-invalid-worldMobileViewport'],
    ['wrong report path', fixture => {
      const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
      report.evidence.viewports['360x640'].screenshot = 'test/screenshots/world_360x640.png';
      rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    }, 'g2-screenshot-invalid-worldMobileViewport'],
    ['valid but blank PNG', fixture => {
      const filePath = fixture.artifactPaths.worldMobileViewport;
      fs.writeFileSync(filePath, fixture.makePng(360, 640, true));
      const report = JSON.parse(fs.readFileSync(fixture.artifactPaths.g2BrowserReport, 'utf8'));
      report.evidence.viewports['360x640'].sha256 = sha256ForTest(filePath);
      report.evidence.viewports['360x640'].bytes = fs.statSync(filePath).size;
      rewriteBoundG2Artifact(fixture, 'g2BrowserReport', JSON.stringify(report));
    }, 'g2-screenshot-invalid-worldMobileViewport']
  ];
  for (const [name, mutate, defect] of variants) {
    const fixture = g2Fixture();
    t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
    mutate(fixture);
    if (name !== 'stale report hash') fixture.run.artifactBindings.worldMobileViewport.sha256 =
      sha256ForTest(fixture.artifactPaths.worldMobileViewport);
    const input = aggregateG2Fixture(fixture);
    assert.ok(input.defects.some(item => item.id === defect), name);
    assert.equal(recordGate(input, fixture.store).decision, 'FAIL', name);
  }
});

test('G2 rejects a counterexample in any extra property log', t => {
  const fixture = g2Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  rewriteBoundG2Artifact(fixture, 'pythonPropertiesLog',
    'Property 99 failed (seed=99001, counterexample=["extra"]).\n');
  const input = aggregateG2Fixture(fixture);
  assert.ok(input.defects.some(defect => defect.id === 'g2-counterexample-property-99'));
  assert.equal(recordGate(input, fixture.store).decision, 'FAIL');
});

test('a G2 FAIL keeps Encounters and Setpieces locked', t => {
  const fixture = g2Fixture();
  t.after(() => fs.rmSync(fixture.root, { recursive: true, force: true }));
  fixture.run.decision = 'FAIL';
  const evidence = recordGate(
    aggregateG2Fixture(fixture), fixture.store, () => '2026-07-21T00:02:00.000Z');
  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.nextMilestoneLock.milestone, 'Encounters and Setpieces');
  assert.equal(evidence.nextMilestoneLock.locked, true);
});

test('G2 environment is allowlisted and strips poisoning case-insensitively', () => {
  const clean = minimalG2Environment({
    Path: 'fixture-path', SystemRoot: 'fixture-root', RED_DEN_G2_FAKE: 'poison',
    red_den_g2_parent_context: 'poison', NODE_OPTIONS: '--require poison', node_path: 'poison',
    PYTHONPATH: 'poison', pythonhome: 'poison', PythonStartup: 'poison', PYTHONINSPECT: '1',
    pythonuserbase: 'poison', PythonWarnings: 'poison', VIRTUAL_ENV: 'poison',
    __PYVENV_LAUNCHER__: 'poison', UNRELATED_SECRET: 'poison'
  });
  assert.deepEqual(clean, {
    Path: 'fixture-path', SystemRoot: 'fixture-root', PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1'
  });
});

test('v3 execution identity fails closed for every source, inventory, command, store, and G1 drift', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g2-identity-v3-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tools', 'quality_gate_runner.js'), 'parent', 'utf8');
  fs.writeFileSync(path.join(root, 'tools', 'world_gate_runner.js'), 'child', 'utf8');
  const baseline = {
    storeSha256: 'a'.repeat(64), revision: 7, g1Sha256: 'b'.repeat(64)
  };
  const attestation = {
    inventorySha256: 'c'.repeat(64), policySha256: 'd'.repeat(64),
    sourceTreeSha256: 'e'.repeat(64), scannedFilesDigest: 'f'.repeat(64)
  };
  const runId = '1'.repeat(32);
  const identity = createExecutionIdentity({
    root, runId, nonce: '2'.repeat(64), layout: g2Layout(root, runId), baseline, attestation
  });
  assert.equal(identity.protocol, 'the-red-den/g2-parent-execution-v3');
  for (const field of [
    'parentRunnerSha256', 'childRunnerSha256', 'inventorySha256', 'policySha256',
    'sourceTreeSha256', 'scannedFilesDigest', 'commandsDigest', 'storeSha256', 'g1Sha256'
  ]) {
    const drifted = { ...identity, [field]: '0'.repeat(64) };
    assert.throws(() => verifyExecutionIdentity(drifted, identity), /execution identity drift/u, field);
  }
  assert.throws(() => verifyExecutionIdentity({ ...identity, storeRevision: 8 }, identity),
    /execution identity drift/u);
  assert.match(sha256CanonicalJson(identity), /^[a-f0-9]{64}$/u);
});

test('locks, run-scoped staging, CAS, atomic replace, and post-commit failures are fail-safe', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'g2-transaction-v3-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const lockPath = path.join(root, 'locks', 'store.lock');
  const held = acquireDirectoryLock(lockPath, 'fixture', '1'.repeat(32));
  const ownerPath = path.join(lockPath, 'owner.json');
  const ownerBytes = fs.readFileSync(ownerPath);
  assert.equal(JSON.parse(ownerBytes.toString('utf8')).operation, 'fixture');
  assert.throws(() => acquireDirectoryLock(lockPath, 'concurrent'), /already held or orphaned/u);
  assert.throws(() => releaseDirectoryLock({
    path: held.path,
    owner: { ...held.owner }
  }), /acquired lock handle/u);
  assert.throws(() => releaseDirectoryLock({
    path: held.path,
    owner: { ...held.owner, token: '0'.repeat(32) }
  }), /acquired lock handle/u);
  assert.equal(fs.existsSync(lockPath), true);
  assert.deepEqual(fs.readFileSync(ownerPath), ownerBytes);
  releaseDirectoryLock(held);
  assert.equal(fs.existsSync(lockPath), false);
  fs.mkdirSync(lockPath);
  assert.throws(() => acquireDirectoryLock(lockPath, 'orphan'), /already held or orphaned/u);
  fs.rmSync(lockPath, { recursive: true });

  const runId = '3'.repeat(32);
  const layout = g2Layout(root, runId);
  fs.mkdirSync(path.dirname(layout.runDir), { recursive: true });
  fs.mkdirSync(layout.runDir);
  assert.throws(() => fs.mkdirSync(layout.runDir), error => error && error.code === 'EEXIST');
  const staleAlias = path.join(root, 'gate-evidence', 'world-g2-run.json');
  fs.writeFileSync(staleAlias, '{"stale":true}', 'utf8');
  const authoritative = defaultG2ArtifactPaths(path.join(layout.runDir, 'run.json'));
  assert.equal(authoritative.worldRun, path.join(layout.runDir, 'run.json'));
  assert.notEqual(authoritative.worldRun, staleAlias);

  const exclusivePath = path.join(root, 'exclusive-run.json');
  assert.throws(() => writeJsonAtomic(exclusivePath, { decision: 'PASS' }, {
    exclusive: true,
    linkSync: (source, target) => {
      fs.writeFileSync(target, '{\n  "decision": "PASS"\n}\n', 'utf8');
      fs.linkSync(source, target);
    }
  }), /EEXIST|already exists/u);
  assert.equal(JSON.parse(fs.readFileSync(exclusivePath, 'utf8')).decision, 'PASS');

  const initial = { schemaVersion: 1, revision: 0, gates: { G1: { decision: 'PASS' } }, debtRoutes: [], history: [] };

  const bypassStore = path.join(root, 'lock-held-bypass.json');
  writeJsonAtomic(bypassStore, initial);
  const bypassBaseline = storeSnapshot(bypassStore);
  const bypassCandidate = JSON.parse(JSON.stringify(bypassBaseline.store));
  bypassCandidate.revision = 1;
  bypassCandidate.gates.G2 = { decision: 'PASS', writer: 'bypass' };
  const externallyHeldStoreLock = acquireDirectoryLock(`${bypassStore}.lock`, 'external-writer');
  try {
    assert.throws(() => commitStoreCas(bypassStore, bypassCandidate, bypassBaseline, {
      lockHeld: true
    }), /lockHeld.*not supported|public lock bypass/u);
  } finally {
    releaseDirectoryLock(externallyHeldStoreLock);
  }
  assert.equal(storeSnapshot(bypassStore).revision, 0);

  const writerStore = path.join(root, 'two-writers.json');
  writeJsonAtomic(writerStore, initial);
  const sharedBaseline = storeSnapshot(writerStore);
  const firstCandidate = JSON.parse(JSON.stringify(sharedBaseline.store));
  firstCandidate.revision = 1;
  firstCandidate.gates.G2 = { decision: 'PASS', writer: 'first' };
  const secondCandidate = JSON.parse(JSON.stringify(sharedBaseline.store));
  secondCandidate.revision = 1;
  secondCandidate.gates.G2 = { decision: 'FAIL', writer: 'second' };
  assert.equal(commitStoreCas(writerStore, firstCandidate, sharedBaseline).committed, true);
  assert.throws(() => commitStoreCas(writerStore, secondCandidate, sharedBaseline), /CAS conflict/u);
  assert.equal(storeSnapshot(writerStore).store.gates.G2.writer, 'first');

  const store = path.join(root, 'quality-gates.json');
  writeJsonAtomic(store, initial);
  const baseline = storeSnapshot(store);
  const candidate = JSON.parse(JSON.stringify(baseline.store));
  candidate.revision = 1; candidate.gates.G2 = { decision: 'PASS' };
  const winner = commitStoreCas(store, candidate, baseline);
  assert.equal(winner.committed, true);
  assert.equal(storeSnapshot(store).revision, 1);
  assert.throws(() => commitStoreCas(store, candidate, baseline), /CAS conflict/u);

  const identityStore = path.join(root, 'identity-drift.json');
  writeJsonAtomic(identityStore, initial);
  const identityBaseline = storeSnapshot(identityStore);
  const identityCandidate = { ...identityBaseline.store, revision: 1 };
  let identityValidations = 0;
  assert.throws(() => commitStoreCas(
    identityStore, identityCandidate, identityBaseline, {
      beforeCommit: () => { identityValidations += 1; throw new Error('execution identity drift'); }
    }), /execution identity drift/u);
  assert.equal(identityValidations, 1);
  assert.equal(storeSnapshot(identityStore).revision, 0);

  const releaseStore = path.join(root, 'release-after-commit.json');
  writeJsonAtomic(releaseStore, initial);
  const releaseBaseline = storeSnapshot(releaseStore);
  const releaseCandidate = { ...releaseBaseline.store, revision: 1 };
  let releaseAttempts = 0;
  const releaseResult = commitStoreCas(
    releaseStore, releaseCandidate, releaseBaseline, {
      releaseLock: () => { releaseAttempts += 1; throw new Error('lock cleanup failed'); }
    });
  assert.equal(releaseResult.committed, true);
  assert.equal(releaseAttempts, 1);
  assert.equal(storeSnapshot(releaseStore).revision, 1);

  const beforeStore = path.join(root, 'replace-before.json');
  writeJsonAtomic(beforeStore, initial);
  const beforeBaseline = storeSnapshot(beforeStore);
  const beforeCandidate = { ...beforeBaseline.store, revision: 1 };
  assert.throws(() => commitStoreCas(beforeStore, beforeCandidate, beforeBaseline, {
    renameSync: () => { throw new Error('replace before commit'); }
  }), /replace before commit/u);
  assert.equal(storeSnapshot(beforeStore).revision, 0);

  const afterStore = path.join(root, 'replace-after.json');
  writeJsonAtomic(afterStore, initial);
  const afterBaseline = storeSnapshot(afterStore);
  const afterCandidate = { ...afterBaseline.store, revision: 1 };
  assert.equal(commitStoreCas(afterStore, afterCandidate, afterBaseline, {
    renameSync: (source, target) => { fs.renameSync(source, target); throw new Error('replace after commit'); }
  }).committed, true);
  assert.equal(storeSnapshot(afterStore).revision, 1);

  const cleanupTarget = path.join(root, 'cleanup-after-commit.json');
  const cleanupIo = { ...fs, rmSync: () => { throw new Error('cleanup failed'); } };
  assert.doesNotThrow(() => writeJsonAtomic(cleanupTarget, { committed: true }, { io: cleanupIo }));
  assert.deepEqual(JSON.parse(fs.readFileSync(cleanupTarget, 'utf8')), { committed: true });

  const orderedTarget = path.join(root, 'ordered-durable.json');
  const order = [];
  const orderedIo = {
    ...fs,
    fsyncSync: descriptor => { order.push('file fsync'); fs.fsyncSync(descriptor); },
    readFileSync: (filePath, ...args) => {
      if (filePath === orderedTarget) order.push('digest verification');
      return fs.readFileSync(filePath, ...args);
    }
  };
  writeJsonAtomic(orderedTarget, { committed: true }, {
    io: orderedIo,
    renameSync: (source, target) => { order.push('replace'); fs.renameSync(source, target); },
    directorySync: directory => {
      assert.equal(directory, path.dirname(orderedTarget));
      order.push('directory fsync');
    }
  });
  assert.deepEqual(order, [
    'file fsync', 'replace', 'digest verification', 'directory fsync'
  ]);

  const durabilityStore = path.join(root, 'directory-fsync-failure.json');
  writeJsonAtomic(durabilityStore, initial);
  const durabilityBaseline = storeSnapshot(durabilityStore);
  const durabilityCandidate = { ...durabilityBaseline.store, revision: 1 };
  assert.throws(() => commitStoreCas(
    durabilityStore, durabilityCandidate, durabilityBaseline, {
      directorySync: () => { throw new Error('supported directory fsync failed'); }
    }), /supported directory fsync failed/u);
  assert.equal(storeSnapshot(durabilityStore).revision, 1);

  const source = path.join(root, 'alias-source');
  fs.writeFileSync(source, 'authoritative', 'utf8');
  const aliasArtifacts = {
    g2BrowserReport: source, worldMobileViewport: source,
    worldTabletViewport: source, worldDesktopViewport: source, nodeLog: source
  };
  const aliasFailures = publishLegacyAliasesBestEffort(root, runId, aliasArtifacts, source, {
    publishAlias: () => { throw new Error('alias publication failed'); }
  });
  assert.ok(aliasFailures.length > 0);
});
}

test('execute-g2 CLI rejects all path overrides by construction without invoking it', () => {
  const source = fs.readFileSync(path.resolve(__dirname, '..', 'tools', 'quality_gate_runner.js'), 'utf8');
  assert.match(source, /if \(args\.length !== 1\)/u);
  assert.match(source, /execute-g2 accepts no runner path, evidence path, store path, or other arguments/u);
});