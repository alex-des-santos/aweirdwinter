'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  buildEvidence,
  commandDefinitions,
  commandManifest,
  minimalEnvironment,
  parentExecutionFromEnvironment,
  parseCounts,
  runCheck,
  runLayout,
  runWorldGate,
  sha256Canonical,
  validateExecutionIdentity,
  writeJsonAtomic
} = require('../tools/world_gate_runner.js');
const { G2_REQUIRED_CHECKS } = require('../tools/quality_gate_runner.js');

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function parentExecution(overrides = {}) {
  const identity = {
    protocol: 'the-red-den/g2-parent-execution-v3',
    runId: '1'.repeat(32),
    nonceSha256: '2'.repeat(64),
    parentRunnerSha256: '3'.repeat(64),
    childRunnerSha256: '4'.repeat(64),
    inventorySha256: '5'.repeat(64),
    policySha256: '6'.repeat(64),
    sourceTreeSha256: '7'.repeat(64),
    scannedFilesDigest: '8'.repeat(64),
    commandsDigest: '9'.repeat(64),
    storeSha256: 'a'.repeat(64),
    storeRevision: 4,
    g1Sha256: 'b'.repeat(64),
    ...overrides
  };
  return { ...identity, identitySha256: crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex') };
}

test('World runner is evidence-only and never imports or mutates the quality store', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'world_gate_runner.js'), 'utf8');
  assert.doesNotMatch(source, /require\(['"]\.\/quality_gate_runner/u);
  assert.doesNotMatch(source, /recordGate|record-g2|reopenGate|writeJsonAtomic\([^\n]*quality-gates/u);
  const api = require('../tools/world_gate_runner.js');
  for (const name of [
    'createG2RunAuthorization', 'attachG2RunProvenance', 'recordAuthorizedG2',
    'prepareGateForRun', 'commitStagedRecording'
  ]) assert.equal(Object.prototype.hasOwnProperty.call(api, name), false, name);
});

test('G2 runner defines each canonical check exactly once without Python property duplication', () => {
  const definitions = commandDefinitions();
  assert.deepEqual(Object.keys(definitions), G2_REQUIRED_CHECKS);
  assert.equal(definitions.browser.length, 2);
  assert.match(definitions.browser[0].join(' '), /verify_browser\.py/u);
  assert.match(definitions.browser[1].join(' '), /verify_g2_browser\.py/u);
  assert.match(definitions['python-properties'].join(' '), /test_property_\*\.py/u);
  assert.equal(definitions['python-tooling'][1], '-c');
  assert.match(definitions['python-tooling'][2], /test_dependency_inventory/u);
  assert.doesNotMatch(definitions['python-tooling'][2], /test_property_/u);
  assert.ok(definitions['gate-evaluator'].includes('test/world_gate_runner.test.js'));
});

test('G2 runner parses known formats and rejects unknown, empty, or zero-assertion output', () => {
  assert.deepEqual(parseCounts('Results: 109 passed, 0 failed', 0), { passed: 109, failed: 0 });
  assert.deepEqual(parseCounts('# tests 12\n# pass 11\n# fail 1\n', 1), { passed: 11, failed: 1 });
  assert.deepEqual(parseCounts('# tests 12\n# pass 11\n# fail 0\n', 0), { passed: 0, failed: 1 });
  assert.deepEqual(parseCounts('Ran 7 tests in 0.1s\nOK', 0), { passed: 7, failed: 0 });
  assert.deepEqual(parseCounts(JSON.stringify({
    counts: { assertions: 57, passed: 57, failed: 0, blockers: 0 }
  }, null, 2), 0), { passed: 57, failed: 0 });
  for (const output of [
    'Results: 0 passed, 0 failed',
    '# tests 0\n# pass 0\n# fail 0\n',
    'Ran 0 tests in 0.000s\n\nOK',
    JSON.stringify({ counts: { assertions: 0, passed: 0, failed: 0, blockers: 0 } })
  ]) {
    assert.deepEqual(parseCounts(output, 0), { passed: 0, failed: 1 }, output);
  }
  assert.deepEqual(parseCounts('', 0), { passed: 0, failed: 1 });
  assert.deepEqual(parseCounts('completed without a recognized assertion summary', 0),
    { passed: 0, failed: 1 });
});

test('G2 runner retains strict check-specific parsers', () => {
  assert.deepEqual(
    parseCounts('package-inputs', 'PASS: 43 standalone package inputs are local\n', 0),
    { passed: 1, failed: 0, metadata: { packageInputs: 43 } }
  );
  assert.deepEqual(
    parseCounts('active-reference-audit', 'PASS: no active parent-project or legacy references\n', 0),
    { passed: 1, failed: 0 }
  );
  assert.deepEqual(
    parseCounts('package-inputs', 'PASS: 43 standalone package inputs are local (cached)', 0),
    { passed: 0, failed: 1 }
  );
  assert.deepEqual(
    parseCounts('package-inputs', ' PASS: 43 standalone package inputs are local\n', 0),
    { passed: 0, failed: 1 }
  );
  assert.deepEqual(
    parseCounts('active-reference-audit', 'PASS: no active parent-project or legacy reference', 0),
    { passed: 0, failed: 1 }
  );
  assert.deepEqual(
    parseCounts('node', 'PASS: 43 standalone package inputs are local', 0),
    { passed: 0, failed: 1 }
  );
});

test('G2 check records canonical invocation provenance and reconciled counts', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-runner-check-'));
  const logDir = path.join(root, 'logs');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outputs = [
    { status: 0, stdout: 'Results: 109 passed, 0 failed', stderr: '' },
    { status: 0, stdout: JSON.stringify({ counts: { assertions: 57, passed: 57, failed: 0 } }), stderr: '' }
  ];
  const check = runCheck('browser', [['python', 'canonical.py'], ['python', 'g2.py']], {
    root, logDir, spawnSync: () => outputs.shift()
  });
  assert.equal(check.status, 'PASS');
  assert.equal(check.passed, 166);
  const log = fs.readFileSync(path.join(logDir, 'world-browser.log'), 'utf8');
  assert.match(log, /\$ python canonical\.py\n\[exitCode=0\]/u);
  assert.match(log, /\$ python g2\.py\n\[exitCode=0\]/u);
  assert.equal((log.match(/\[exitCode=0\]/gu) || []).length, 2);
});

test('G2 composite check fails closed when any subcommand has zero assertions', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-runner-zero-stage-'));
  const logDir = path.join(root, 'logs');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const outputs = [
    { status: 0, stdout: 'Results: 3 passed, 0 failed', stderr: '' },
    { status: 0, stdout: 'Results: 0 passed, 0 failed', stderr: '' }
  ];
  const check = runCheck('browser', [['python', 'canonical.py'], ['python', 'g2.py']], {
    root, logDir, spawnSync: () => outputs.shift()
  });
  assert.equal(check.status, 'FAIL');
  assert.equal(check.passed, 3);
  assert.equal(check.failed, 1);
});

test('G2 evidence hash-binds artifacts and carries only hashed parent provenance', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-runner-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const artifactPaths = Object.fromEntries(['nodeLog', 'javascriptPropertiesLog'].map(id => {
    const filePath = path.join(root, `${id}.log`);
    fs.writeFileSync(filePath, `${id}\n`, 'utf8');
    return [id, filePath];
  }));
  const checks = G2_REQUIRED_CHECKS.map(name => ({
    name, status: 'PASS', command: `fixture ${name}`, workingDirectory: 'nsfw-game',
    exitCode: 0, passed: 2, failed: 0, log: `logs/world-${name}.log`
  }));
  const evidence = buildEvidence({ checks, parentExecution: parentExecution(), artifactPaths });
  assert.equal(evidence.decision, 'PASS');
  assert.deepEqual(evidence.resultCounts, {
    checksPassed: 8, checksFailed: 0, assertionsPassed: 16, assertionsFailed: 0
  });
  assert.deepEqual(evidence.parentExecution, parentExecution());
  assert.doesNotMatch(JSON.stringify(evidence), /nonce(?:"|')?\s*:/iu);
  assert.ok(Object.values(evidence.artifactBindings).every(binding => /^[a-f0-9]{64}$/u.test(binding.sha256)));
});

test('G2 evidence aggregation rejects a forged PASS check with zero assertions', () => {
  const checks = G2_REQUIRED_CHECKS.map(name => ({
    name, status: 'PASS', command: `fixture ${name}`, workingDirectory: 'nsfw-game',
    exitCode: 0, passed: 1, failed: 0, log: `logs/world-${name}.log`
  }));
  checks[0].passed = 0;
  const evidence = buildEvidence({ checks, parentExecution: parentExecution(), artifactPaths: {} });
  assert.equal(evidence.decision, 'FAIL');
  assert.equal(evidence.resultCounts.checksPassed, G2_REQUIRED_CHECKS.length - 1);
  assert.equal(evidence.resultCounts.checksFailed, 1);
  assert.ok(evidence.defects.some(defect => defect.id === `world-g2-${checks[0].name}`));
});

test('G2 source evidence is durably replaced atomically without temporary residue', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-runner-atomic-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const target = path.join(root, 'gate-evidence', 'world-g2-run.json');
  writeJsonAtomic(target, { decision: 'FAIL', sequence: 1 });
  writeJsonAtomic(target, { decision: 'PASS', sequence: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(target, 'utf8')), { decision: 'PASS', sequence: 2 });
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ['world-g2-run.json']);

  const beforeReplace = path.join(root, 'gate-evidence', 'before-replace.json');
  assert.throws(() => writeJsonAtomic(beforeReplace, { decision: 'PASS' }, {
    replaceSync: () => { throw new Error('replace before commit'); }
  }), /replace before commit/u);
  assert.equal(fs.existsSync(beforeReplace), false);

  const afterReplace = path.join(root, 'gate-evidence', 'after-replace.json');
  assert.doesNotThrow(() => writeJsonAtomic(afterReplace, { decision: 'PASS' }, {
    replaceSync: (source, destination) => {
      fs.renameSync(source, destination);
      throw new Error('replace after commit');
    }
  }));
  assert.deepEqual(JSON.parse(fs.readFileSync(afterReplace, 'utf8')), { decision: 'PASS' });

  const cleanupAfterCommit = path.join(root, 'gate-evidence', 'cleanup-after-commit.json');
  const cleanupIo = { ...fs, rmSync: () => { throw new Error('cleanup failed'); } };
  assert.doesNotThrow(() => writeJsonAtomic(cleanupAfterCommit, { decision: 'PASS' }, {
    io: cleanupIo
  }));
  assert.deepEqual(JSON.parse(fs.readFileSync(cleanupAfterCommit, 'utf8')), { decision: 'PASS' });

  const orderedTarget = path.join(root, 'gate-evidence', 'ordered-durable.json');
  const order = [];
  const orderedIo = {
    ...fs,
    fsyncSync: descriptor => { order.push('file fsync'); fs.fsyncSync(descriptor); },
    readFileSync: (filePath, ...args) => {
      if (filePath === orderedTarget) order.push('digest verification');
      return fs.readFileSync(filePath, ...args);
    }
  };
  writeJsonAtomic(orderedTarget, { decision: 'PASS' }, {
    io: orderedIo,
    replaceSync: (source, destination) => {
      order.push('replace');
      fs.renameSync(source, destination);
    },
    directorySync: directory => {
      assert.equal(directory, path.dirname(orderedTarget));
      order.push('directory fsync');
    }
  });
  assert.deepEqual(order, [
    'file fsync', 'replace', 'digest verification', 'directory fsync'
  ]);

  const directoryFailure = path.join(root, 'gate-evidence', 'directory-fsync-failure.json');
  assert.throws(() => writeJsonAtomic(directoryFailure, { decision: 'PASS' }, {
    directorySync: () => { throw new Error('supported directory fsync failed'); }
  }), /supported directory fsync failed/u);
  assert.deepEqual(JSON.parse(fs.readFileSync(directoryFailure, 'utf8')), { decision: 'PASS' });

  const exclusiveTarget = path.join(root, 'gate-evidence', 'exclusive-run.json');
  assert.throws(() => writeJsonAtomic(exclusiveTarget, { decision: 'PASS' }, {
    exclusive: true,
    linkSync: (source, destination) => {
      fs.writeFileSync(destination, '{\n  "decision": "PASS"\n}\n', 'utf8');
      fs.linkSync(source, destination);
    }
  }), /EEXIST|already exists/u);
  assert.equal(JSON.parse(fs.readFileSync(exclusiveTarget, 'utf8')).decision, 'PASS');
});

test('parent context validates complete v3 identity and stores only the nonce hash', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-parent-context-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
  fs.mkdirSync(path.join(root, 'gate-evidence'), { recursive: true });
  const runnerPath = path.join(root, 'tools', 'world_gate_runner.js');
  const parentPath = path.join(root, 'tools', 'quality_gate_runner.js');
  const storePath = path.join(root, 'gate-evidence', 'quality-gates.json');
  fs.writeFileSync(runnerPath, 'fixture child runner', 'utf8');
  fs.writeFileSync(parentPath, 'fixture parent runner', 'utf8');
  fs.writeFileSync(storePath, JSON.stringify({ revision: 4, gates: { G1: { decision: 'PASS' } } }), 'utf8');
  const nonce = 'a'.repeat(64);
  const runId = 'b'.repeat(32);
  const layout = runLayout(root, runId);
  const python = path.join(root, 'python.exe');
  const attestation = {
    schemaVersion: 1, status: 'PASS', errors: [], inventorySha256: '5'.repeat(64),
    policySha256: '6'.repeat(64), sourceTreeSha256: '7'.repeat(64),
    scannedFilesDigest: '8'.repeat(64)
  };
  const bytesHash = value => crypto.createHash('sha256').update(value).digest('hex');
  const store = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  const identity = {
    protocol: 'the-red-den/g2-parent-execution-v3', runId,
    nonceSha256: bytesHash(nonce), parentRunnerSha256: sha256(parentPath),
    childRunnerSha256: sha256(runnerPath), inventorySha256: attestation.inventorySha256,
    policySha256: attestation.policySha256, sourceTreeSha256: attestation.sourceTreeSha256,
    scannedFilesDigest: attestation.scannedFilesDigest,
    commandsDigest: sha256Canonical(commandManifest(commandDefinitions(root, python, layout))),
    storeSha256: sha256(storePath), storeRevision: 4,
    g1Sha256: sha256Canonical(store.gates.G1)
  };
  const environment = {
    PATH: process.env.PATH || '', NODE_OPTIONS: '--inspect', PyThOnPaTh: 'poisoned',
    RED_DEN_G2_PARENT_CONTEXT: JSON.stringify({
      protocol: identity.protocol, nonce, runDir: layout.runDir, executionIdentity: identity
    })
  };
  const captureAttestation = (_root, cleanEnvironment) => {
    assert.equal(cleanEnvironment.NODE_OPTIONS, undefined);
    assert.equal(cleanEnvironment.PyThOnPaTh, undefined);
    assert.equal(cleanEnvironment.PYTHONNOUSERSITE, '1');
    return attestation;
  };
  const context = parentExecutionFromEnvironment(environment, runnerPath, {
    root, parentPath, storePath, python, captureAttestation
  });
  assert.equal(context.runId, runId);
  assert.equal(context.nonceSha256, bytesHash(nonce));
  assert.equal(environment.RED_DEN_G2_PARENT_CONTEXT, undefined);
  assert.doesNotMatch(JSON.stringify(context), new RegExp(nonce, 'u'));

  const drifted = JSON.parse(JSON.stringify({
    protocol: identity.protocol, nonce, runDir: layout.runDir, executionIdentity: identity
  }));
  drifted.executionIdentity.sourceTreeSha256 = '0'.repeat(64);
  assert.throws(() => validateExecutionIdentity(drifted, {
    root, runnerPath, parentPath, storePath, python, environment: minimalEnvironment({}), captureAttestation
  }), /sourceTreeSha256 identity drift/u);
});

test('direct World runner without parent context fails before checks and cannot write a gate', t => {
  const gameRoot = path.resolve(__dirname, '..');
  const storePath = path.join(gameRoot, 'gate-evidence', 'quality-gates.json');
  const before = fs.existsSync(storePath) ? sha256(storePath) : null;
  let spawnCalls = 0;
  assert.throws(() => runWorldGate({
    root: gameRoot,
    environment: {},
    spawnSync: () => { spawnCalls++; return { status: 0, stdout: '', stderr: '' }; }
  }), /requires canonical execute-g2 parent context/u);
  assert.equal(spawnCalls, 0);
  assert.equal(fs.existsSync(storePath) ? sha256(storePath) : null, before);

  const env = { ...process.env };
  delete env.RED_DEN_G2_PARENT_CONTEXT;
  const completed = require('node:child_process').spawnSync(process.execPath, [
    path.join(gameRoot, 'tools', 'world_gate_runner.js')
  ], { cwd: gameRoot, encoding: 'utf8', env });
  assert.equal(completed.status, 1);
  assert.match(completed.stderr, /requires canonical execute-g2 parent context/u);
  assert.equal(fs.existsSync(storePath) ? sha256(storePath) : null, before);
});

test('mocked World flow writes run-scoped evidence after all checks with one clean env', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'world-evidence-only-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runId = '1'.repeat(32);
  const layout = runLayout(root, runId);
  const executable = path.resolve(process.execPath);
  const definitions = Object.fromEntries(G2_REQUIRED_CHECKS.map(name => [name, [executable, `fixture-${name}`]]));
  definitions.browser = [[executable, 'fixture-browser'], [executable, 'fixture-g2-browser',
    '--report', layout.browserReportPath, '--screenshots', layout.screenshotsDir]];
  definitions['package-inputs'] = [executable, 'tools/package_builder.py', '--check'];
  definitions['active-reference-audit'] = [executable, 'tools/active_reference_audit.py'];
  const calls = [];
  const spawn = (command, args, options) => {
    calls.push({ command, args, environment: options.env });
    assert.equal(options.env.NODE_OPTIONS, undefined);
    assert.equal(options.env.node_path, undefined);
    assert.equal(options.env.PyThOnPaTh, undefined);
    assert.equal(options.env.PYTHONNOUSERSITE, '1');
    if (args.includes('--version')) return { status: 0, stdout: 'Python 3.13.9\n', stderr: '' };
    if (args.includes('tools/package_builder.py')) {
      return { status: 0, stdout: 'PASS: 43 standalone package inputs are local\n', stderr: '' };
    }
    if (args.includes('tools/active_reference_audit.py')) {
      return { status: 0, stdout: 'PASS: no active parent-project or legacy references\n', stderr: '' };
    }
    return { status: 0, stdout: 'Results: 1 passed, 0 failed', stderr: '' };
  };
  const status = runWorldGate({
    root, allowDifferentCwd: true, layout, definitions, artifactPaths: {},
    parentExecution: parentExecution({ runId, commandsDigest: undefined }),
    environment: {
      PATH: process.env.PATH || '', NODE_OPTIONS: '--inspect', node_path: 'poisoned',
      PyThOnPaTh: 'poisoned', RED_DEN_G2_FAKE: 'poisoned'
    },
    spawnSync: spawn
  });
  assert.equal(status, 0);
  const evidence = JSON.parse(fs.readFileSync(layout.evidencePath, 'utf8'));
  assert.equal(evidence.decision, 'PASS');
  assert.deepEqual(evidence.checks.map(check => check.name), G2_REQUIRED_CHECKS);
  assert.ok(calls.length > G2_REQUIRED_CHECKS.length);
  assert.ok(fs.existsSync(layout.manifestPath));
  assert.equal(fs.existsSync(path.join(root, 'gate-evidence', 'quality-gates.json')), false);
});
