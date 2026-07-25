'use strict';

const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  G3,
  Quality,
  clone,
  fixedAttestation,
  fixedToolchain,
  fixturePng,
  prepareChildExecution,
  propertyTap,
  runEncounterGateForTest,
  runPreparedChild,
  syntheticG2Evidence,
  tempRoot,
  writeBrowserArtifacts
} = require('./g3_fixture_helpers.js');
const {
  HASH_FIELDS,
  initialRunDirectoryIsExclusive,
  runEncounterGate,
  validateIdentityShape
} = require('../tools/encounter_gate_runner.js');
const {
  runFixtureAudit,
  sourceMutationFunctions,
  sourceMutationSites
} = require('../tools/g3_fixture_audit.js');

function rewriteJson(filePath, value) {
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

function defectIds(result) {
  return new Set(result.defects.map(defect => defect.id));
}

function sha256(filePath) {
  return G3.sha256File(filePath);
}

test('G3 child is evidence-only and direct invocation cannot run checks or write a store', t => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'tools', 'encounter_gate_runner.js'), 'utf8');
  assert.doesNotMatch(source, /require\(['"]\.\/quality_gate_runner/u);
  assert.doesNotMatch(source, /recordGate|record-g3|quality-gates\.json/u);
  assert.doesNotMatch(source, /options\.validatedExecution|options\.definitions/u);
  const api = require('../tools/encounter_gate_runner.js');
  for (const name of [
    'recordGate', 'executeCanonicalG3', 'commitStoreCas',
    'parentExecutionFromEnvironment', 'validateExecutionIdentity'
  ]) {
    assert.equal(Object.prototype.hasOwnProperty.call(api, name), false, name);
  }

  const root = tempRoot(t, 'g3-direct-');
  let calls = 0;
  assert.throws(() => runEncounterGate({
    root,
    allowDifferentCwd: true,
    environment: {},
    spawnSync: () => { calls += 1; return { status: 0, stdout: '', stderr: '' }; }
  }), /production API rejects injected context and test seams/u);
  assert.equal(calls, 0);
  assert.equal(fs.existsSync(path.join(root, 'gate-evidence', 'quality-gates.json')), false);

  const environment = { ...process.env };
  for (const name of Object.keys(environment)) {
    if (name.toUpperCase() === G3.PARENT_CONTEXT_ENV) delete environment[name];
  }
  const completed = childProcess.spawnSync(process.execPath, [path.join(root, G3.CHILD_FILE)], {
    cwd: root,
    encoding: 'utf8',
    env: environment,
    windowsHide: true
  });
  assert.equal(completed.status, 1);
  assert.match(completed.stderr, /requires canonical execute-g3 parent context/u);
  assert.equal(fs.existsSync(path.join(root, 'gate-evidence', 'quality-gates.json')), false);
});

test('mocked canonical child writes one complete run and strips secrets from every check', t => {
  const root = tempRoot(t, 'g3-child-pass-');
  const fixture = prepareChildExecution(root, {
    environment: {
      Path: process.env.PATH || 'fixture-path',
      SystemRoot: process.env.SystemRoot || process.env.SYSTEMROOT || 'C:\\Windows',
      NODE_OPTIONS: '--require poison',
      NODE_PATH: 'poison',
      PYTHONPATH: 'poison',
      AWS_SECRET_ACCESS_KEY: 'secret',
      RED_DEN_G3_FAKE: 'poison'
    }
  });
  const { status, observations } = runPreparedChild(fixture);
  assert.equal(status, 0);
  const run = G3.readJson(fixture.layout.runPath, 'fixture G3 run');
  assert.equal(run.decision, 'PASS');
  assert.deepEqual(run.checks.map(check => check.name), fixture.contract.inventory.requiredChecks);
  assert.equal(run.resultCounts.checksPassed, fixture.contract.inventory.requiredChecks.length);
  assert.equal(run.resultCounts.checksFailed, 0);
  assert.equal(run.resultCounts.assertionsFailed, 0);
  assert.equal(run.properties.length, fixture.contract.policy.properties.length);
  assert.equal(run.parentExecution.environmentSha256, fixture.identity.environmentSha256);
  assert.equal(validateIdentityShape(fixture.identity, fixture.contract.policy.protocol), true);
  assert.ok(HASH_FIELDS.includes('environmentSha256'));
  assert.ok(observations.environments.length === fixture.contract.inventory.requiredChecks.length);
  for (const environment of observations.environments) {
    assert.equal(environment.NODE_OPTIONS, undefined);
    assert.equal(environment.NODE_PATH, undefined);
    assert.equal(environment.PYTHONPATH, undefined);
    assert.equal(environment.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(environment.RED_DEN_G3_FAKE, undefined);
    assert.equal(environment.PYTHONNOUSERSITE, '1');
  }
  const paths = G3.artifactPathsForRun(root, fixture.runId, fixture.contract);
  const manifest = G3.verifyManifest(
    fixture.layout.manifestPath, paths, root, fixture.layout, fixture.contract);
  assert.equal(manifest.runId, fixture.runId);
  assert.equal(fs.existsSync(path.join(root, 'gate-evidence', 'quality-gates.json')), false);
  const durable = G3.listLeaves(fixture.layout.runDir)
    .map(filePath => fs.readFileSync(filePath).toString('utf8')).join('\n');
  assert.equal(durable.includes(fixture.nonce), false);
});

test('capability, source, environment, attempt, and run-root drift fail before checks', t => {
  const variants = [
    {
      name: 'nonce',
      mutate: fixture => { fixture.context.nonce = 'c'.repeat(64); }
    },
    {
      name: 'allowed environment',
      mutate: fixture => { fixture.environment.PATH = 'drifted-path'; }
    },
    {
      name: 'source hash',
      mutate: fixture => fs.appendFileSync(path.join(fixture.root, G3.CHILD_FILE), '\n// drift\n')
    },
    {
      name: 'attempt predecessor',
      mutate: fixture => {
        const attempt = G3.readJson(fixture.layout.attemptPath, 'attempt');
        attempt.predecessor.sha256 = '0'.repeat(64);
        rewriteJson(fixture.layout.attemptPath, attempt);
      }
    },
    {
      name: 'attempt qualification',
      mutate: fixture => {
        const attempt = G3.readJson(fixture.layout.attemptPath, 'attempt');
        attempt.qualification.sourceTreeSha256 = '0'.repeat(64);
        rewriteJson(fixture.layout.attemptPath, attempt);
      }
    },
    {
      name: 'run root escape',
      mutate: fixture => { fixture.context.runDir = path.join(fixture.root, 'outside'); }
    }
  ];
  for (const variant of variants) {
    const root = tempRoot(t, `g3-drift-${variant.name.replaceAll(' ', '-')}-`);
    const fixture = prepareChildExecution(root, { environment: { PATH: 'fixture-path' } });
    variant.mutate(fixture);
    fixture.environment[G3.PARENT_CONTEXT_ENV] = JSON.stringify(fixture.context);
    let calls = 0;
    assert.throws(() => runEncounterGateForTest({
      root,
      allowDifferentCwd: true,
      environment: { ...fixture.environment },
      captureAttestation: () => clone(fixture.attestation),
      captureToolchain: () => clone(fixture.toolchain),
      spawnSync: () => { calls += 1; return { status: 0, stdout: '', stderr: '' }; }
    }), /identity drift|capability is invalid|attempt identity is invalid|canonical \.g3-runs/u,
    variant.name);
    assert.equal(calls, 0, variant.name);
    assert.equal(fs.readdirSync(fixture.layout.logs).length, 0, variant.name);
  }
});

test('runCheck records timeout, signal, and generic spawn errors as typed failures', t => {
  const root = tempRoot(t, 'g3-runcheck-');
  const runId = 'd'.repeat(32);
  const layout = G3.g3Layout(root, runId);
  fs.mkdirSync(layout.runsRoot, { recursive: true });
  fs.mkdirSync(layout.runDir);
  fs.mkdirSync(layout.logs);
  fs.mkdirSync(layout.screenshots);
  const cases = [
    {
      id: 'timeout',
      completed: { status: null, signal: 'SIGTERM', stdout: '', stderr: '',
        error: Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }) },
      verify: check => assert.equal(check.timedOut, true)
    },
    {
      id: 'signal',
      completed: { status: null, signal: 'SIGKILL', stdout: '', stderr: '' },
      verify: check => assert.equal(check.signal, 'SIGKILL')
    },
    {
      id: 'spawn-error',
      completed: { status: 0, signal: null, stdout: 'Results: 1 passed, 0 failed', stderr: '',
        error: Object.assign(new Error('spawn failed'), { code: 'ENOENT' }) },
      verify: check => assert.match(check.spawnError, /spawn failed/u)
    }
  ];
  for (const item of cases) {
    let spawnOptions;
    const definition = {
      id: item.id,
      parser: 'results',
      timeoutMs: 1234,
      command: [process.execPath, `fixture-${item.id}`],
      logId: `${item.id}Log`,
      logPath: path.join(layout.logs, `${item.id}.log`)
    };
    const check = G3.runCheck(definition, {
      root,
      layout,
      environment: {},
      spawnSync: (_command, _args, options) => {
        spawnOptions = options;
        return item.completed;
      }
    });
    assert.equal(check.status, 'FAIL', item.id);
    assert.equal(G3.successfulCheck(check), false, item.id);
    assert.equal(spawnOptions.timeout, 1234, item.id);
    assert.equal(spawnOptions.killSignal, 'SIGTERM', item.id);
    item.verify(check);
    const log = fs.readFileSync(definition.logPath, 'utf8');
    assert.match(log, /\[spawnError=|\[signal=|\[timedOut=/u, item.id);
  }
});

test('browser validator rejects count, journey, seed, runtime, fixture, and screenshot drift', t => {
  const root = tempRoot(t, 'g3-browser-validator-');
  const fixture = prepareChildExecution(root);
  const baseline = writeBrowserArtifacts(root, fixture.layout, fixture.contract);
  assert.deepEqual(G3.validateBrowserReport(
    fixture.layout.browserReportPath, fixture.layout, fixture.contract).defects, []);
  const variants = [
    ['count', report => { report.counts.passed -= 1; }, 'g3-browser-report-counts'],
    ['reported command', report => { report.command = 'python forged.py'; },
      'g3-browser-report-schema'],
    ['reported argv', report => { report.argv.pop(); }, 'g3-browser-report-schema'],
    ['journey', report => { report.journeys.pop(); }, 'g3-browser-journeys-invalid'],
    ['empty journey detail', report => { report.journeys[0].detail = {}; },
      'g3-browser-journeys-invalid'],
    ['seed', report => { report.seeds.encounter = 'drift'; }, 'g3-browser-seeds-invalid'],
    ['runtime inventory', report => {
      delete report.runtime.journeys[fixture.contract.inventory.browser.journeys[0]];
    }, 'g3-browser-runtime-invalid'],
    ['assertion duplicate', report => { report.assertions[1] = clone(report.assertions[0]); },
      'g3-browser-assertions-invalid'],
    ['synthetic assertion', report => {
      report.assertions.at(-1).id = 'browser.synthetic.placeholder';
      report.assertions.at(-1).name = 'synthetic audited assertion';
    }, 'g3-browser-assertions-invalid'],
    ['empty assertion detail', report => { report.assertions.at(-1).detail = {}; },
      'g3-browser-assertions-invalid'],
    ['fixture helper', report => { report.evidence.fixtures[0].helper = 'forged'; },
      'g3-fixture-inventory-invalid'],
    ['screenshot hash', report => { report.screenshots[0].sha256 = '0'.repeat(64); },
      'g3-screenshot-binding-360x640']
  ];
  for (const [name, mutate, expected] of variants) {
    const report = clone(baseline);
    mutate(report);
    rewriteJson(fixture.layout.browserReportPath, report);
    const validation = G3.validateBrowserReport(
      fixture.layout.browserReportPath, fixture.layout, fixture.contract);
    assert.ok(defectIds(validation).has(expected), name);
  }
  rewriteJson(fixture.layout.browserReportPath, baseline);
  const screenshotPath = path.join(fixture.layout.screenshots,
    fixture.contract.inventory.browser.viewports['360x640'].file);
  const original = fs.readFileSync(screenshotPath);
  fs.writeFileSync(screenshotPath, 'not a png', 'utf8');
  let validation = G3.validateBrowserReport(
    fixture.layout.browserReportPath, fixture.layout, fixture.contract);
  assert.ok(defectIds(validation).has('g3-screenshot-invalid-360x640'));
  fs.writeFileSync(screenshotPath, original);
  fs.writeFileSync(screenshotPath, fixturePng(360, 640, { blank: true }));
  validation = G3.validateBrowserReport(
    fixture.layout.browserReportPath, fixture.layout, fixture.contract);
  assert.ok(defectIds(validation).has('g3-screenshot-invalid-360x640'));
});

test('fixture audit enforces source allowlist, canonical paths, and exclusive output', t => {
  const root = tempRoot(t, 'g3-fixture-audit-');
  const fixture = prepareChildExecution(root);
  writeBrowserArtifacts(root, fixture.layout, fixture.contract);
  const options = {
    root,
    runRoot: fixture.layout.runDir,
    policyPath: fixture.contract.policyPath,
    inventoryPath: fixture.contract.inventoryPath,
    harnessPath: path.join(root, G3.HARNESS_FILE),
    browserReportPath: fixture.layout.browserReportPath,
    outputPath: fixture.layout.fixtureAuditPath,
    now: () => '2026-07-20T12:05:00.000Z'
  };
  const audit = runFixtureAudit(options);
  assert.equal(audit.status, 'PASS');
  assert.deepEqual(audit.mutationFunctions, fixture.contract.policy.browser.mutationAllowlist.slice().sort());
  assert.throws(() => runFixtureAudit(options), /refusing to overwrite/u);
  assert.throws(() => runFixtureAudit({ ...options, outputPath: path.join(root, 'outside.json') }),
    /canonical run-scoped path/u);

  const unauthorizedRoot = tempRoot(t, 'g3-fixture-unauthorized-');
  const unauthorized = prepareChildExecution(unauthorizedRoot);
  writeBrowserArtifacts(unauthorizedRoot, unauthorized.layout, unauthorized.contract);
  fs.appendFileSync(path.join(unauthorizedRoot, G3.HARNESS_FILE), [
    '',
    'def unauthorized_mutation():',
    '    script = """() => $SM.set(\'world\', {}, true)"""',
    '    return script',
    ''
  ].join('\n'), 'utf8');
  const source = fs.readFileSync(path.join(unauthorizedRoot, G3.HARNESS_FILE), 'utf8');
  assert.deepEqual(sourceMutationFunctions(
    source, unauthorized.contract.policy.browser.sourceMutationApis),
  ['expire_loom_cooldown_fixture', 'setup_world', 'unauthorized_mutation']);
  assert.ok(sourceMutationSites(source,
    unauthorized.contract.policy.browser.sourceMutationApis).some(
    site => site.functionName === 'unauthorized_mutation'));
  const failed = runFixtureAudit({
    root: unauthorizedRoot,
    runRoot: unauthorized.layout.runDir,
    browserReportPath: unauthorized.layout.browserReportPath,
    outputPath: unauthorized.layout.fixtureAuditPath
  });
  assert.equal(failed.status, 'FAIL');
  assert.ok(defectIds(failed).has('g3-fixture-source-mutation-boundary'));
});

test('property evidence requires one successful TAP outcome and rejects counterexamples', t => {
  const root = tempRoot(t, 'g3-property-');
  const contract = G3.loadContract(root);
  const logPath = path.join(root, 'task9-node.log');
  fs.writeFileSync(logPath, propertyTap(contract), 'utf8');
  assert.deepEqual(G3.parsePropertyEvidence(logPath, contract).defects, []);

  const property = contract.policy.properties[0];
  const marker = `${property.title} (seed=${property.seed}, cases=${property.cases})`;
  fs.writeFileSync(logPath, propertyTap(contract).replace(`ok 1 - ${marker}`, `not ok 1 - ${marker}`), 'utf8');
  let parsed = G3.parsePropertyEvidence(logPath, contract);
  assert.ok(defectIds(parsed).has(`g3-property-evidence-${property.id}`));

  fs.writeFileSync(logPath, propertyTap(contract).replace(
    `# Subtest: ${marker}`, `# Subtest: ${marker}\n# counterexample=[0]`), 'utf8');
  parsed = G3.parsePropertyEvidence(logPath, contract);
  assert.ok(defectIds(parsed).has(`g3-property-counterexample-${property.id}`));
});

test('run roots, links, reuse, manifests, and inventory digests fail closed', t => {
  const root = tempRoot(t, 'g3-paths-');
  const fixture = prepareChildExecution(root);
  assert.equal(initialRunDirectoryIsExclusive(fixture.layout), true);
  fs.writeFileSync(path.join(fixture.layout.logs, 'orphan.log'), 'orphan', 'utf8');
  assert.equal(initialRunDirectoryIsExclusive(fixture.layout), false);
  assert.throws(() => G3.requireContained(fixture.layout.runDir,
    path.join(root, 'escaped.json'), 'fixture'), /escapes its authorized root/u);
  assert.throws(() => G3.assertSafeRunRoot(root,
    path.join(root, 'gate-evidence', '.g3-runs', '..', fixture.runId), fixture.runId),
  /not the canonical/u);

  const linkRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-link-'));
  t.after(() => fs.rmSync(linkRoot, { recursive: true, force: true }));
  const target = path.join(linkRoot, 'target');
  const link = path.join(linkRoot, 'link');
  fs.mkdirSync(target);
  fs.symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => G3.assertNoLinks(linkRoot, link, { label: 'fixture link' }),
    /symlink or reparse point/u);

  const passRoot = tempRoot(t, 'g3-manifest-');
  const passing = prepareChildExecution(passRoot);
  assert.equal(runPreparedChild(passing).status, 0);
  const paths = G3.artifactPathsForRun(passRoot, passing.runId, passing.contract);
  const manifest = G3.readJson(passing.layout.manifestPath, 'manifest');
  manifest.artifactInventorySha256 = '0'.repeat(64);
  rewriteJson(passing.layout.manifestPath, manifest);
  assert.throws(() => G3.verifyManifest(
    passing.layout.manifestPath, paths, passRoot, passing.layout, passing.contract),
  /artifact inventory digest/u);
});

test('fixture audit readback binds canonical serialized paths as well as hashes', t => {
  const root = tempRoot(t, 'g3-audit-binding-');
  const fixture = prepareChildExecution(root);
  writeBrowserArtifacts(root, fixture.layout, fixture.contract);
  const audit = runFixtureAudit({ root, runRoot: fixture.layout.runDir });
  let validation = G3.validateFixtureAuditReport(
    fixture.layout.fixtureAuditPath, fixture.layout.browserReportPath, fixture.runId,
    fixture.contract, path.join(root, G3.HARNESS_FILE));
  assert.deepEqual(validation.defects, []);
  audit.browserReport = 'forged/browser-report.json';
  rewriteJson(fixture.layout.fixtureAuditPath, audit);
  validation = G3.validateFixtureAuditReport(
    fixture.layout.fixtureAuditPath, fixture.layout.browserReportPath, fixture.runId,
    fixture.contract, path.join(root, G3.HARNESS_FILE));
  assert.ok(defectIds(validation).has('g3-fixture-audit-bindings'));
});

test('dependency and toolchain probes are bounded and reject timeout or signal', t => {
  const root = tempRoot(t, 'g3-probes-');
  const contract = G3.loadContract(root);
  const environment = G3.minimalEnvironment({}, contract.policy);
  let optionsSeen;
  assert.throws(() => G3.captureDependencyAttestation(root, environment, {
    timeoutMs: 99,
    spawnSync: (_command, _args, options) => {
      optionsSeen = options;
      return { status: null, signal: 'SIGTERM', error: Object.assign(new Error('timeout'), {
        code: 'ETIMEDOUT'
      }) };
    }
  }), /did not PASS/u);
  assert.equal(optionsSeen.timeout, 99);
  assert.equal(optionsSeen.killSignal, 'SIGTERM');
  assert.throws(() => G3.captureToolchain(root, environment, {
    timeoutMs: 100,
    spawnSync: () => ({ status: 0, signal: 'SIGTERM', stdout: 'Python 3.13.9' })
  }), /version probe failed/u);
  assert.deepEqual(fixedAttestation().errors, []);
  assert.equal(fixedToolchain(root).schema, 'the-red-den/g3-toolchain-v1');
});


test('policy binds authoritative sources, semantic evidence, matrix keys, and the full timeout budget', t => {
  const root = tempRoot(t, 'g3-policy-contract-');
  const contract = G3.loadContract(root);
  assert.equal(G3.validateContract(contract.policy, contract.inventory), true);
  const budget = contract.policy.checks.reduce((total, check) => total + check.timeoutMs, 0);
  assert.ok(contract.policy.timeouts.parentChildMs >=
    budget + contract.policy.timeouts.childOverheadMs);

  const variants = [
    policy => { policy.authoritativeSources.pop(); },
    policy => { policy.requirementMatrix['forged-requirement'] = ['task9-node']; },
    policy => {
      policy.timeouts.parentChildMs = budget + policy.timeouts.childOverheadMs - 1;
    },
    policy => {
      policy.checks.find(check => check.id === 'task9-node').requiredSubtests[0].id =
        'synthetic-placeholder';
    },
    policy => { policy.browser.journeyContracts[0].detail.requiredFields = {}; },
    policy => {
      for (const journey of policy.browser.journeyContracts) {
        journey.requirements = journey.requirements.filter(requirement => requirement !== '4.12');
      }
    }
  ];
  for (const mutate of variants) {
    const policy = clone(contract.policy);
    mutate(policy);
    assert.throws(() => G3.validateContract(policy, contract.inventory));
  }

  assert.equal(Object.isFrozen(G3.CANONICAL_G3_CONTRACT), true);
  assert.equal(G3.CANONICAL_G3_CONTRACT.canonicalCommand,
    'node tools/quality_gate_runner.js execute-g3');
  const coordinatedVariants = [
    (policy, inventory) => {
      policy.authoritativeSources.pop();
      inventory.authoritativeSources.pop();
    },
    (policy, inventory) => {
      const previous = 'canonical-node';
      const replacement = 'canonical-node-forged';
      policy.checks.find(check => check.id === previous).id = replacement;
      inventory.requiredChecks[inventory.requiredChecks.indexOf(previous)] = replacement;
      inventory.checkLogs[replacement] = inventory.checkLogs[previous];
      delete inventory.checkLogs[previous];
      for (const evidence of Object.values(policy.requirementMatrix)) {
        const index = evidence.indexOf(previous);
        if (index >= 0) evidence[index] = replacement;
      }
    },
    policy => { policy.canonicalCommand = 'node tools/quality_gate_runner.js forged'; },
    policy => { policy.requirementMatrix['2.3'] = ['task9-node']; },
    policy => {
      policy.checks.find(check => check.id === 'task9-node').requiredSubtests[0].title += ' revised';
    },
    policy => {
      policy.browser.requiredAssertions[0].id =
        'browser.encounter.forged-but-structurally-valid-assertion';
    },
    (policy, inventory) => {
      const previous = policy.browser.journeyContracts[0].id;
      const replacement = 'encounter-visible-resolutions-forged';
      policy.browser.journeyContracts[0].id = replacement;
      inventory.browser.journeys[inventory.browser.journeys.indexOf(previous)] = replacement;
      for (const assertion of policy.browser.requiredAssertions) {
        assertion.journeys = assertion.journeys.map(id => id === previous ? replacement : id);
      }
    },
    policy => {
      policy.browser.journeyContracts[0].detail.requiredFields.forged = 'string';
    }
  ];
  for (const mutate of coordinatedVariants) {
    const policy = clone(contract.policy);
    const inventory = clone(contract.inventory);
    mutate(policy, inventory);
    assert.throws(() => G3.validateContract(policy, inventory),
      /independent canonical contract/u);
  }

  const missingSource = contract.policy.authoritativeSources.find(source =>
    source.startsWith('test/') && source !== G3.HARNESS_FILE);
  fs.rmSync(path.join(root, missingSource));
  assert.throws(() => G3.loadContract(root), /authoritative source is missing/u);
});

test('TAP parser uses the global summary and requires real semantic subtests', t => {
  const root = tempRoot(t, 'g3-tap-contract-');
  const contract = G3.loadContract(root);
  const layout = G3.g3Layout(root, 'e'.repeat(32));
  const definition = G3.commandDefinitions(root, layout, contract)['task9-node'];
  const output = propertyTap(contract);
  const parsed = G3.parseCheckCounts(definition, output, 0, layout);
  const globalTests = Number((output.match(/^# tests (\d+)$/mu) || [0, 0])[1]);
  assert.equal(parsed.passed, globalTests);
  assert.notEqual(parsed.passed, 84);
  assert.equal(parsed.failed, 0);
  assert.deepEqual(parsed.metadata.semanticSubtests,
    definition.requiredSubtests.map(item => item.id));

  const title = definition.requiredSubtests[0].title;
  const missing = output.replace(`# Subtest: ${title}`, '# Subtest: forged semantic gap');
  const rejected = G3.parseCheckCounts(definition, missing, 0, layout);
  assert.equal(rejected.passed, 0);
  assert.ok(rejected.failed > 0);
  assert.equal(rejected.metadata.missingSemanticSubtest, definition.requiredSubtests[0].id);

  const markers = output.match(/^# Subtest:/gmu) || [];
  assert.equal(markers.length, 20);
  const forgedGlobalPlan = output
    .replace(/^1\.\.\d+$/mu, '1..1')
    .replace(/^# tests \d+$/mu, '# tests 1')
    .replace(/^# pass \d+$/mu, '# pass 1');
  const forged = G3.parseCheckCounts(definition, forgedGlobalPlan, 0, layout);
  assert.equal(forged.passed, 0);
  assert.ok(forged.failed > 0);
  assert.match(forged.metadata.tapReconciliation, /markers and unique outcomes/u);
});

test('mutation scanner tokenizes and rejects the five alias/write bypasses', () => {
  const apis = [
    '$SM.set', '$SM.setM', 'Engine.saveGame',
    'localStorage.write', 'State.write', 'World.worldState.write'
  ];
  const bypasses = [
    {
      name: 'unauthorized_semicolonless_alias',
      api: '$SM.set',
      body: [
        'const manager = $SM',
        'manager.set("world", {}, true)'
      ]
    },
    {
      name: 'unauthorized_late_assignment',
      api: 'Engine.saveGame',
      body: [
        'let save',
        'save = Engine.saveGame',
        'save()'
      ]
    },
    {
      name: 'unauthorized_bracket_chain',
      api: 'World.worldState.write',
      body: [
        'const world = World["worldState"]()',
        'world["setpieces"]["cooldowns"]["abandoned-loom"] = 0'
      ]
    },
    {
      name: 'unauthorized_comma_call',
      api: 'localStorage.write',
      body: [
        'const put = localStorage["setItem"]',
        ';(0, put)("redDenState", "forged")'
      ]
    },
    {
      name: 'unauthorized_state_destructuring',
      api: 'State.write',
      body: [
        'const { world: stateWorld } = State',
        'Reflect["set"](stateWorld, "position", {})'
      ]
    }
  ];
  for (const bypass of bypasses) {
    const source = [
      `def ${bypass.name}():`,
      '    script = """() => {',
      ...bypass.body.map(line => `      ${line}`),
      '    }"""',
      '    return script',
      ''
    ].join('\n');
    const sites = sourceMutationSites(source, apis);
    assert.ok(sites.some(site => site.functionName === bypass.name && site.api === bypass.api),
      bypass.name);
    assert.deepEqual(sourceMutationFunctions(source, apis), [bypass.name], bypass.name);
  }

  const harness = fs.readFileSync(path.join(__dirname, 'verify_task9_browser.py'), 'utf8');
  const contract = G3.loadContract();
  assert.deepEqual(sourceMutationFunctions(harness, contract.policy.browser.sourceMutationApis),
    contract.policy.browser.mutationAllowlist.slice().sort());
});

test('G3 predecessor fixtures are physical, hash-bound, and independent of the real store', t => {
  const root = tempRoot(t, 'g3-hermetic-g2-');
  const evidence = syntheticG2Evidence(root);
  assert.equal(Quality.auditableG2Pass(evidence), true);
  for (const id of evidence.requiredArtifacts) {
    const filePath = path.join(root, evidence.artifactPaths[id]);
    assert.equal(fs.statSync(filePath).isFile(), true, id);
    assert.equal(G3.sha256File(filePath), evidence.artifactBindings[id].sha256, id);
  }
  const payload = path.join(root, evidence.artifactBindings.g2PersistedPayload.path);
  assert.equal(G3.sha256File(payload), evidence.artifactBindings.g2PersistedPayload.sha256);
  const helperSource = fs.readFileSync(path.join(__dirname, 'g3_fixture_helpers.js'), 'utf8');
  assert.doesNotMatch(helperSource, /readFileSync[\s\S]{0,160}quality-gates\.json/u);
  assert.doesNotMatch(helperSource, /sha256File[\s\S]{0,160}quality-gates\.json/u);
});
