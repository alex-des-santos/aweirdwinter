'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  GAME_ROOT,
  G3,
  Quality,
  clone,
  deterministicRandomBytes,
  fixedAttestation,
  fixedToolchain,
  loadPrivateQualityRunner,
  parentSpawn,
  prepareChildExecution,
  syntheticG2Evidence,
  runPreparedChild,
  tempRoot,
  writeStore
} = require('./g3_fixture_helpers.js');

const PrivateQuality = loadPrivateQualityRunner();
const executeCanonicalG3 = PrivateQuality.__executeCanonicalG3ForTest;

function bytes(filePath) {
  return fs.readFileSync(filePath);
}

function rewriteJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function materializeG2Artifacts(root, g2Evidence) {
  if (!g2Evidence || !g2Evidence.artifactPaths) return;
  const materialize = (id, relativePath, binding) => {
    const target = path.resolve(root, relativePath);
    assert.ok(target === root || target.startsWith(`${root}${path.sep}`),
      `fixture G2 path escaped root: ${relativePath}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, `synthetic path-bound G2 artifact: ${id}\n`, 'utf8');
    }
    if (binding && /^[a-f0-9]{64}$/u.test(binding.sha256 || '')) {
      binding.path = relativePath;
      binding.sha256 = G3.sha256File(target);
      if (Object.prototype.hasOwnProperty.call(binding, 'bytes')) {
        binding.bytes = fs.statSync(target).size;
      }
    }
  };
  for (const [id, relativePath] of Object.entries(g2Evidence.artifactPaths)) {
    materialize(id, relativePath, g2Evidence.artifactBindings && g2Evidence.artifactBindings[id]);
  }
  for (const [id, binding] of Object.entries(g2Evidence.artifactBindings || {})) {
    if (!binding || typeof binding.path !== 'string' ||
        Object.values(g2Evidence.artifactPaths).includes(binding.path)) continue;
    materialize(id, binding.path, binding);
  }
  if (g2Evidence.sourceEvidence && g2Evidence.artifactBindings.g2BrowserReport &&
      /^[a-f0-9]{64}$/u.test(g2Evidence.sourceEvidence.g2BrowserReportSha256 || '')) {
    g2Evidence.sourceEvidence.g2BrowserReportSha256 =
      g2Evidence.artifactBindings.g2BrowserReport.sha256;
  }
}

function writeFixtureStore(root, g2Evidence, overrides = {}) {
  const evidence = arguments.length >= 2 ? g2Evidence : syntheticG2Evidence(root);
  materializeG2Artifacts(root, evidence);
  return writeStore(root, evidence, overrides);
}

function createDirectoryLink(target, linkPath) {
  fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
}

function executeFixture(root, storePath, overrides = {}) {
  const attestation = overrides.attestation || fixedAttestation();
  const toolchain = overrides.toolchain || fixedToolchain(root);
  const observations = overrides.observations || {};
  const environment = overrides.environment || {
    Path: process.env.PATH || 'fixture-path',
    SystemRoot: process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows',
    NODE_OPTIONS: '--require poison',
    NODE_PATH: 'poison',
    PYTHONPATH: 'poison',
    AWS_SECRET_ACCESS_KEY: 'secret',
    RED_DEN_G3_PARENT_CONTEXT: 'forged-parent-context'
  };
  const captureAttestation = overrides.captureAttestation || ((_gameRoot, cleanEnvironment) => {
    observations.probeEnvironments = observations.probeEnvironments || [];
    observations.probeEnvironments.push(clone(cleanEnvironment));
    return clone(attestation);
  });
  const captureToolchain = overrides.captureToolchain || ((_gameRoot, cleanEnvironment) => {
    observations.probeEnvironments = observations.probeEnvironments || [];
    observations.probeEnvironments.push(clone(cleanEnvironment));
    return clone(toolchain);
  });
  const options = {
    root,
    storePath,
    allowDifferentCwd: true,
    environment,
    captureAttestation,
    captureToolchain,
    randomBytes: overrides.randomBytes || deterministicRandomBytes(),
    spawnSync: overrides.spawnSync || parentSpawn(root, attestation, toolchain, observations),
    publishAlias: Object.prototype.hasOwnProperty.call(overrides, 'publishAlias')
      ? overrides.publishAlias : () => { observations.aliases = (observations.aliases || 0) + 1; },
    stdio: 'pipe',
    ...overrides.options
  };
  return { status: executeCanonicalG3(options), observations, attestation, toolchain, options };
}

function defectIds(input) {
  return new Set((input.defects || []).map(defect => defect.id));
}

test('G3 scripts and public API expose only canonical execute-g3, never a public recorder', t => {
  const workspacePackage = JSON.parse(fs.readFileSync(path.join(GAME_ROOT, 'package.json'), 'utf8'));
  const rootPackage = JSON.parse(fs.readFileSync(path.join(GAME_ROOT, '..', 'package.json'), 'utf8'));
  assert.equal(workspacePackage.scripts['test:g3'],
    'node tools/quality_gate_runner.js execute-g3');
  assert.equal(rootPackage.scripts['test:g3'],
    'npm run test:g3 --workspace=the-red-den');
  assert.match(workspacePackage.scripts['test:gate'], /test\/g3_gate_runner\.test\.js/u);
  assert.match(workspacePackage.scripts['test:gate'], /test\/g3_quality_gate_runner\.test\.js/u);

  const source = fs.readFileSync(path.join(GAME_ROOT, 'tools', 'quality_gate_runner.js'), 'utf8');
  assert.match(source, /execute-g3 accepts no runner path, evidence path, store path, or other arguments/u);
  assert.match(source, /record-g3 is not supported/u);
  const api = require('../tools/quality_gate_runner.js');
  assert.equal(Object.prototype.hasOwnProperty.call(api, 'executeCanonicalG3'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(api, 'PRIVATE_G3_RECORD_CAPABILITY'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(api, 'PRIVATE_STORE_WRITE_CAPABILITY'), false);

  const root = tempRoot(t, 'g3-direct-record-');
  const { storePath: sentinelStore } = writeFixtureStore(root);
  const sentinelBytes = bytes(sentinelStore);
  assert.throws(() => api.recordGate(
    { gate: 'G3', milestone: 'Encounters and Setpieces' }, sentinelStore),
  /private execute-g3 capability/u);
  assert.deepEqual(bytes(sentinelStore), sentinelBytes);

  const uncreatedStore = path.join(root, 'gate-evidence', 'uncreated-g3-store.json');
  assert.throws(() => api.recordGate(
    { gate: 'G3', milestone: 'Encounters and Setpieces' }, uncreatedStore),
  /private execute-g3 capability/u);
  assert.equal(fs.existsSync(uncreatedStore), false);
  assert.equal(Quality.auditableG2Pass(syntheticG2Evidence()), true);
});

test('private parent happy path commits one auditable G3 from temporary evidence only', t => {
  const root = tempRoot(t, 'g3-parent-pass-');
  const { storePath } = writeFixtureStore(root);
  const result = executeFixture(root, storePath);
  assert.equal(result.status, 0);
  const snapshot = Quality.storeSnapshot(storePath);
  assert.equal(snapshot.revision, 5);
  assert.equal(snapshot.store.gates.G3.decision, 'PASS');
  assert.equal(snapshot.store.gates.G3.nextMilestoneLock.milestone, 'Final Arc');
  assert.equal(snapshot.store.gates.G3.nextMilestoneLock.locked, false);
  assert.equal(snapshot.store.history.filter(item => item.gate === 'G3').length, 1);
  const evidence = snapshot.store.gates.G3;
  assert.equal(Quality.auditableG3Pass(
    evidence,
    evidence.sourceEvidence.qualificationSha256,
    snapshot.g2Sha256,
    { root, contract: G3.loadContract(root) }
  ), true);
  assert.ok(result.observations.parentSpawnCalls === 1);
  assert.ok(result.observations.aliases > 0);
  for (const environment of result.observations.probeEnvironments) {
    assert.equal(environment.NODE_OPTIONS, undefined);
    assert.equal(environment.NODE_PATH, undefined);
    assert.equal(environment.PYTHONPATH, undefined);
    assert.equal(environment.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(environment.RED_DEN_G3_PARENT_CONTEXT, undefined);
    assert.equal(environment.PYTHONNOUSERSITE, '1');
  }
  assert.equal(result.observations.childEnvironment.NODE_OPTIONS, undefined);
  assert.equal(result.observations.childEnvironment.AWS_SECRET_ACCESS_KEY, undefined);
  assert.ok(Object.keys(result.observations.childEnvironment).some(
    name => name.toUpperCase() === G3.PARENT_CONTEXT_ENV));
});

test('missing or adulterated G2 blocks before spawn and preserves the temporary store byte-for-byte', t => {
  const variants = [
    ['missing', null],
    ['decision', evidence => { evidence.decision = 'FAIL'; }],
    ['parent protocol', evidence => { evidence.sourceEvidence.parentExecution.protocol = 'forged'; }],
    ['binding', evidence => { evidence.artifactBindings.worldRun.sha256 = 'invalid'; }],
    ['result count', evidence => { evidence.resultCounts.assertionsPassed += 1; }]
  ];
  for (const [name, mutate] of variants) {
    const root = tempRoot(t, `g3-g2-${name.replaceAll(' ', '-')}-`);
    let g2 = name === 'missing' ? null : syntheticG2Evidence();
    if (mutate) mutate(g2);
    const { storePath } = writeFixtureStore(root, g2);
    const before = bytes(storePath);
    let spawnCalls = 0;
    assert.throws(() => executeFixture(root, storePath, {
      spawnSync: () => { spawnCalls += 1; return { status: 0 }; }
    }), /G2 must be an intact auditable PASS/u, name);
    assert.equal(spawnCalls, 0, name);
    assert.deepEqual(bytes(storePath), before, name);
    assert.equal(fs.existsSync(path.join(root, 'gate-evidence', '.g3-runs')), false, name);
  }
});

test('path-bound G2 artifacts are required before spawn and rechecked before CAS', t => {
  const variants = [
    ['missing', 'nodeLog', filePath => fs.rmSync(filePath)],
    ['tampered', 'nodeLog', filePath => fs.appendFileSync(filePath, 'tampered G2 bytes\n', 'utf8')],
    ['extra-binding-tampered', 'g2PersistedPayload', filePath =>
      fs.appendFileSync(filePath, 'tampered persisted payload\n', 'utf8')]
  ];
  for (const [mode, id, mutate] of variants) {
    const root = tempRoot(t, `g3-g2-physical-${mode}-`);
    const { storePath, store } = writeFixtureStore(root);
    const evidence = store.gates.G2;
    const relativePath = evidence.artifactPaths[id] || evidence.artifactBindings[id].path;
    const artifactPath = path.join(root, relativePath);
    mutate(artifactPath);
    const before = bytes(storePath);
    let spawnCalls = 0;
    assert.throws(() => executeFixture(root, storePath, {
      spawnSync: () => { spawnCalls += 1; return { status: 0 }; }
    }), /G2 (?:physical )?artifact/u, mode);
    assert.equal(spawnCalls, 0, mode);
    assert.deepEqual(bytes(storePath), before, mode);
  }

  const root = tempRoot(t, 'g3-g2-pre-cas-mutation-');
  const { storePath, store } = writeFixtureStore(root);
  const before = bytes(storePath);
  const observations = {};
  const artifactPath = path.join(root, store.gates.G2.artifactPaths.browserLog);
  assert.throws(() => executeFixture(root, storePath, {
    observations,
    options: {
      commitOptions: {
        beforeCommit: () => fs.appendFileSync(artifactPath, 'pre-CAS tamper\n', 'utf8')
      }
    }
  }), /G2 physical artifact hash or type differs/u);
  assert.equal(observations.parentSpawnCalls, 1);
  assert.deepEqual(bytes(storePath), before);
  assert.equal(JSON.parse(bytes(storePath)).revision, 4);
});

test('linked gate-evidence ancestry is rejected before lock or run-directory creation', t => {
  const external = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-junction-target-'));
  t.after(() => fs.rmSync(external, { recursive: true, force: true }));
  const root = tempRoot(t, 'g3-linked-evidence-');
  const { storePath } = writeFixtureStore(root);
  const before = bytes(storePath);
  const evidencePath = path.join(root, 'gate-evidence');
  const physicalEvidence = path.join(external, 'gate-evidence');
  fs.renameSync(evidencePath, physicalEvidence);
  createDirectoryLink(physicalEvidence, evidencePath);
  try {
    assert.throws(() => executeFixture(root, storePath), /symlink, junction, or reparse point/u);
    assert.deepEqual(bytes(path.join(physicalEvidence, 'quality-gates.json')), before);
    assert.equal(fs.existsSync(path.join(physicalEvidence, '.g3-execution.lock')), false);
    assert.equal(fs.existsSync(path.join(physicalEvidence, '.g3-runs')), false);
  } finally {
    fs.rmSync(evidencePath, { recursive: true, force: true });
  }
});

test('parent aggregation accepts the complete run and rejects run/report/property/manifest drift', t => {
  const root = tempRoot(t, 'g3-parent-aggregate-');
  const fixture = prepareChildExecution(root);
  assert.equal(runPreparedChild(fixture).status, 0);
  const baselineRun = G3.readJson(fixture.layout.runPath, 'G3 run');
  const aggregate = run => Quality.aggregateG3Evidence(run, {
    root,
    runPath: fixture.layout.runPath,
    contract: fixture.contract,
    g2Evidence: fixture.g2Evidence,
    executionIdentity: fixture.identity
  });
  let input = aggregate(baselineRun);
  assert.deepEqual(input.defects, []);
  assert.equal(input.requiredArtifacts.length, input.artifacts.length);
  assert.ok(Object.values(input.capabilityCoverage).every(result => result.status === 'PASS'));

  const duplicate = clone(baselineRun);
  duplicate.checks.push(clone(duplicate.checks[0]));
  input = aggregate(duplicate);
  assert.ok(defectIds(input).has(`g3-check-cardinality-${duplicate.checks[0].name}`));
  assert.ok(defectIds(input).has('g3-check-set'));

  const commandDrift = clone(baselineRun);
  commandDrift.commandManifest['canonical-node'] = 'node forged.js';
  input = aggregate(commandDrift);
  assert.ok(defectIds(input).has('g3-command-manifest'));

  const browserBytes = bytes(fixture.layout.browserReportPath);
  const browser = JSON.parse(browserBytes.toString('utf8'));
  browser.seeds.encounter = 'forged';
  rewriteJson(fixture.layout.browserReportPath, browser);
  input = aggregate(baselineRun);
  assert.ok(defectIds(input).has('g3-browser-seeds-invalid'));
  assert.equal(input.capabilityCoverage['browser-schema'].status, 'FAIL');
  assert.equal(input.capabilityCoverage['property-evidence'].status, 'PASS');
  fs.writeFileSync(fixture.layout.browserReportPath, browserBytes);

  const propertyPath = G3.artifactPathsForRun(root, fixture.runId, fixture.contract).task9NodeLog;
  const propertyBytes = bytes(propertyPath);
  fs.writeFileSync(propertyPath, propertyBytes.toString('utf8').replace(/^ok 1 .*$/mu, 'not ok 1 - failed'));
  input = aggregate(baselineRun);
  assert.ok([...defectIds(input)].some(id => id.startsWith('g3-property-evidence-')));
  assert.equal(input.capabilityCoverage['property-evidence'].status, 'FAIL');
  assert.equal(input.capabilityCoverage['browser-schema'].status, 'PASS');
  fs.writeFileSync(propertyPath, propertyBytes);

  const manifestBytes = bytes(fixture.layout.manifestPath);
  fs.writeFileSync(fixture.layout.manifestPath, '{"truncated":', 'utf8');
  input = aggregate(baselineRun);
  assert.ok(defectIds(input).has('g3-manifest-invalid'));
  assert.equal(input.capabilityCoverage['artifact-manifest'].status, 'FAIL');
  assert.equal(input.capabilityCoverage['property-evidence'].status, 'PASS');
  fs.writeFileSync(fixture.layout.manifestPath, manifestBytes);

  const screenshotPath = path.join(fixture.layout.screenshots,
    fixture.contract.inventory.browser.viewports['360x640'].file);
  const screenshotBytes = bytes(screenshotPath);
  fs.rmSync(screenshotPath);
  input = aggregate(baselineRun);
  assert.ok(defectIds(input).has('g3-screenshot-invalid-360x640'));
  fs.writeFileSync(screenshotPath, screenshotBytes);

  const extra = path.join(fixture.layout.runDir, 'unexpected.txt');
  fs.writeFileSync(extra, 'extra', 'utf8');
  input = aggregate(baselineRun);
  assert.ok(defectIds(input).has('g3-manifest-invalid'));
});

test('parent timeout, signal, and spawn error preserve the store and release the execution lock', t => {
  const failures = [
    ['timeout', { status: null, signal: 'SIGTERM',
      error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) }, /timeout/u],
    ['signal', { status: null, signal: 'SIGKILL' }, /signal SIGKILL/u],
    ['spawn', { status: 0, signal: null,
      error: Object.assign(new Error('spawn unavailable'), { code: 'ENOENT' }) }, /spawn error/u]
  ];
  for (const [name, completion, expected] of failures) {
    const root = tempRoot(t, `g3-parent-${name}-`);
    const { storePath } = writeFixtureStore(root);
    const before = bytes(storePath);
    assert.throws(() => executeFixture(root, storePath, {
      spawnSync: () => completion
    }), expected, name);
    assert.deepEqual(bytes(storePath), before, name);
    assert.equal(fs.existsSync(path.join(root, 'gate-evidence', '.g3-execution.lock')), false, name);
    const runsRoot = path.join(root, 'gate-evidence', '.g3-runs');
    assert.equal(fs.readdirSync(runsRoot).length, 1, name);
    const runDir = path.join(runsRoot, fs.readdirSync(runsRoot)[0]);
    assert.deepEqual(G3.listLeaves(runDir).map(filePath => path.basename(filePath)), ['attempt.json'], name);
  }
});

test('execution and run locks, orphaned run IDs, and post-child source drift fail closed', t => {
  const lockedRoot = tempRoot(t, 'g3-parent-lock-');
  const { storePath: lockedStore } = writeFixtureStore(lockedRoot);
  const lockPath = path.join(lockedRoot, 'gate-evidence', '.g3-execution.lock');
  fs.mkdirSync(lockPath);
  const lockedBefore = bytes(lockedStore);
  assert.throws(() => executeFixture(lockedRoot, lockedStore), /already held or orphaned/u);
  assert.deepEqual(bytes(lockedStore), lockedBefore);

  const reusedRoot = tempRoot(t, 'g3-parent-reused-');
  const { storePath: reusedStore } = writeFixtureStore(reusedRoot);
  const reusedRunId = '01'.repeat(16);
  const reusedLayout = G3.g3Layout(reusedRoot, reusedRunId);
  fs.mkdirSync(reusedLayout.runDir, { recursive: true });
  const reusedBefore = bytes(reusedStore);
  assert.throws(() => executeFixture(reusedRoot, reusedStore), error =>
    error && (error.code === 'EEXIST' || /exist/u.test(error.message)));
  assert.deepEqual(bytes(reusedStore), reusedBefore);

  const driftRoot = tempRoot(t, 'g3-parent-source-drift-');
  const { storePath: driftStore } = writeFixtureStore(driftRoot);
  const driftBefore = bytes(driftStore);
  const attestation = fixedAttestation();
  const toolchain = fixedToolchain(driftRoot);
  const normalSpawn = parentSpawn(driftRoot, attestation, toolchain, {});
  assert.throws(() => executeFixture(driftRoot, driftStore, {
    attestation,
    toolchain,
    spawnSync: (...args) => {
      const completed = normalSpawn(...args);
      fs.appendFileSync(path.join(driftRoot, G3.PARENT_FILE), '\n// post-child drift\n');
      return completed;
    }
  }), /qualification identity drift/u);
  assert.deepEqual(bytes(driftStore), driftBefore);
});

test('CAS rechecks after pre-commit validation and never overwrites a concurrent writer', t => {
  const root = tempRoot(t, 'g3-parent-cas-');
  const { storePath } = writeFixtureStore(root);
  assert.throws(() => executeFixture(root, storePath, {
    options: {
      commitOptions: {
        beforeCommit: () => {
          const concurrent = JSON.parse(fs.readFileSync(storePath, 'utf8'));
          concurrent.revision += 1;
          concurrent.history.push({ type: 'CONCURRENT_WRITER', at: '2026-07-20T12:11:00.000Z' });
          rewriteJson(storePath, concurrent);
        }
      }
    }
  }), /CAS conflict/u);
  const stored = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  assert.equal(stored.history.at(-1).type, 'CONCURRENT_WRITER');
  assert.equal(stored.gates.G3, undefined);
  assert.equal(fs.existsSync(`${storePath}.lock`), false);
});

test('pre-commit hooks cannot mutate G3 run, manifest, or bound artifact bytes', t => {
  const variants = [
    ['beforeCommit artifact', 'beforeCommit', (root, layout, contract) => {
      const artifact = G3.artifactPathsForRun(root, layout.runId, contract).task9NodeLog;
      fs.appendFileSync(artifact, 'mutated after parent validation\n', 'utf8');
    }],
    ['beforeCommit manifest', 'beforeCommit', (_root, layout) => {
      const manifest = G3.readJson(layout.manifestPath, 'G3 manifest');
      manifest.files.attempt.sha256 = '0'.repeat(64);
      rewriteJson(layout.manifestPath, manifest);
    }],
    ['beforeCas run', 'beforeCas', (_root, layout) => {
      fs.appendFileSync(layout.runPath, ' \n', 'utf8');
    }],
    ['beforePublish artifact', 'beforePublish', (root, layout, contract) => {
      const artifact = G3.artifactPathsForRun(root, layout.runId, contract).browserReport;
      fs.appendFileSync(artifact, ' \n', 'utf8');
    }]
  ];
  for (const [name, hook, mutate] of variants) {
    const root = tempRoot(t, `g3-precommit-${name.replaceAll(' ', '-')}-`);
    const { storePath } = writeFixtureStore(root);
    const before = bytes(storePath);
    const layout = G3.g3Layout(root, '01'.repeat(16));
    const contract = G3.loadContract(root);
    const observations = {};
    assert.throws(() => executeFixture(root, storePath, {
      observations,
      options: { commitOptions: { [hook]: () => mutate(root, layout, contract) } }
    }), /physical evidence, inventory, bindings, or provenance drifted/u, name);
    assert.equal(observations.parentSpawnCalls, 1, name);
    assert.deepEqual(bytes(storePath), before, name);
    assert.equal(JSON.parse(fs.readFileSync(storePath, 'utf8')).revision, 4, name);
  }
});

test('identical qualification is byte-idempotent and does not spawn or create another run', t => {
  const root = tempRoot(t, 'g3-parent-idempotent-');
  const { storePath } = writeFixtureStore(root);
  const observations = {};
  const options = { observations };
  assert.equal(executeFixture(root, storePath, options).status, 0);
  const committed = bytes(storePath);
  const spawnCalls = observations.parentSpawnCalls;
  const runsRoot = path.join(root, 'gate-evidence', '.g3-runs');
  const runs = fs.readdirSync(runsRoot);
  assert.equal(runs.length, 1);
  assert.equal(executeFixture(root, storePath, options).status, 0);
  assert.deepEqual(bytes(storePath), committed);
  assert.equal(observations.parentSpawnCalls, spawnCalls);
  assert.deepEqual(fs.readdirSync(runsRoot), runs);

  const snapshot = Quality.storeSnapshot(storePath);
  const runId = snapshot.store.gates.G3.sourceEvidence.runId;
  const paths = G3.artifactPathsForRun(root, runId, G3.loadContract(root));
  fs.appendFileSync(paths.canonicalNodeLog, 'tampered after commit\n', 'utf8');
  const tamperedStore = bytes(storePath);
  assert.throws(() => executeFixture(root, storePath, options), /different identity|requalification/u);
  assert.deepEqual(bytes(storePath), tamperedStore);
});

test('idempotent no-op rejects store-only provenance that diverges from run identity', t => {
  const variants = [
    ['environmentSha256', store => {
      store.gates.G3.sourceEvidence.environmentSha256 = '0'.repeat(64);
    }],
    ['storeSha256', store => { store.gates.G3.sourceEvidence.storeSha256 = '0'.repeat(64); }],
    ['storeRevision', store => { store.gates.G3.sourceEvidence.storeRevision += 1; }],
    ['executionIdentitySha256', store => {
      store.gates.G3.sourceEvidence.executionIdentitySha256 = '0'.repeat(64);
    }],
    ['recordedAt', store => { store.gates.G3.recordedAt = '2030-01-01T00:00:00.000Z'; }],
    ['history', store => { store.history.find(item => item.gate === 'G3').runId = 'f'.repeat(32); }]
  ];
  for (const [name, tamper] of variants) {
    const root = tempRoot(t, `g3-noop-provenance-${name}-`);
    const { storePath } = writeFixtureStore(root);
    const observations = {};
    assert.equal(executeFixture(root, storePath, { observations }).status, 0, name);
    const stored = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    tamper(stored);
    rewriteJson(storePath, stored);
    const tampered = bytes(storePath);
    const spawnCalls = observations.parentSpawnCalls;
    assert.throws(() => executeFixture(root, storePath, { observations }),
      /different identity|requalification/u, name);
    assert.equal(observations.parentSpawnCalls, spawnCalls, name);
    assert.deepEqual(bytes(storePath), tampered, name);
    assert.equal(fs.readdirSync(path.join(root, 'gate-evidence', '.g3-runs')).length, 1, name);
  }
});

test('a different allowed environment requires requalification without spawning', t => {
  const root = tempRoot(t, 'g3-parent-env-drift-');
  const { storePath } = writeFixtureStore(root);
  const observations = {};
  const initialEnvironment = { PATH: 'first-path', SYSTEMROOT: 'fixture-root' };
  assert.equal(executeFixture(root, storePath, {
    observations,
    environment: initialEnvironment
  }).status, 0);
  const committed = bytes(storePath);
  const spawnCalls = observations.parentSpawnCalls;
  assert.throws(() => executeFixture(root, storePath, {
    observations,
    environment: { PATH: 'second-path', SYSTEMROOT: 'fixture-root' }
  }), /different identity|requalification/u);
  assert.equal(observations.parentSpawnCalls, spawnCalls);
  assert.deepEqual(bytes(storePath), committed);
});

test('compatibility alias failure is post-commit best effort', t => {
  const root = tempRoot(t, 'g3-parent-alias-');
  const { storePath } = writeFixtureStore(root);
  const result = executeFixture(root, storePath, {
    publishAlias: () => { throw new Error('alias unavailable'); }
  });
  assert.equal(result.status, 0);
  const snapshot = Quality.storeSnapshot(storePath);
  assert.equal(snapshot.store.gates.G3.decision, 'PASS');
  assert.equal(snapshot.revision, 5);
});

test('post-commit aliases never traverse a linked target ancestor', t => {
  const external = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-alias-junction-target-'));
  t.after(() => fs.rmSync(external, { recursive: true, force: true }));
  const root = tempRoot(t, 'g3-parent-alias-junction-');
  const { storePath } = writeFixtureStore(root);
  const linkedParent = path.join(root, 'test', 'artifacts');
  createDirectoryLink(external, linkedParent);
  try {
    const result = executeFixture(root, storePath, { publishAlias: undefined });
    assert.equal(result.status, 0);
    assert.deepEqual(fs.readdirSync(external), []);
    const snapshot = Quality.storeSnapshot(storePath);
    assert.equal(snapshot.revision, 5);
    assert.equal(snapshot.store.gates.G3.decision, 'PASS');
  } finally {
    fs.rmSync(linkedParent, { recursive: true, force: true });
  }
});

test('G3 qualification and execution identity bind G2, environment, command, source, and toolchain', t => {
  const root = tempRoot(t, 'g3-parent-identity-');
  const fixture = prepareChildExecution(root, { environment: { PATH: 'fixture-path' } });
  assert.match(fixture.qualification.qualificationSha256, /^[a-f0-9]{64}$/u);
  assert.equal(fixture.identity.environmentSha256, fixture.qualification.environmentSha256);
  for (const field of [
    'qualificationSha256', 'parentRunnerSha256', 'childRunnerSha256',
    'fixtureAuditRunnerSha256', 'g3PolicySha256', 'g3InventorySha256',
    'dependencyInventorySha256', 'dependencyPolicySha256', 'sourceTreeSha256',
    'scannedFilesDigest', 'commandsDigest', 'environmentSha256', 'storeSha256',
    'g2Sha256', 'toolchainSha256'
  ]) {
    const drifted = { ...fixture.identity, [field]: '0'.repeat(64) };
    assert.throws(() => Quality.verifyG3ExecutionIdentity(drifted, fixture.identity),
      /execution identity drift/u, field);
  }
});
