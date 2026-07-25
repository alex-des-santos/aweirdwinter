'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const G3 = require('../tools/g3_contract.js');
const Quality = require('../tools/quality_gate_runner.js');
const { runFixtureAudit } = require('../tools/g3_fixture_audit.js');

const GAME_ROOT = path.resolve(__dirname, '..');
const RUNTIME_FIELDS = [
  'consoleErrors', 'pageErrors', 'requestFailures', 'httpErrors', 'externalRequests'
];

function loadPrivateEncounterRunner() {
  const filename = path.join(GAME_ROOT, 'tools', 'encounter_gate_runner.js');
  const source = fs.readFileSync(filename, 'utf8') +
    '\nmodule.exports.__runEncounterGateForTest = options => ' +
    'runEncounterGateWithCapability(PRIVATE_CHILD_EXECUTION_CAPABILITY, options);\n';
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(source, filename);
  return loaded.exports.__runEncounterGateForTest;
}

const runEncounterGateForTest = loadPrivateEncounterRunner();

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const SYNTHETIC_G2_REQUIREMENTS = [
  '2.3', '2.4', '2.5',
  '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '4.10',
  '5.1', '5.2', '5.3', '5.4', '5.5', '5.7', '5.8', '5.9',
  '12.1', '12.6', '12.10', '12.11', '12.12', '12.13', '12.14'
];
const SYNTHETIC_G2_CHECKS = [
  'node', 'javascript-properties', 'python-properties', 'gate-evaluator',
  'python-tooling', 'browser', 'package-inputs', 'active-reference-audit'
];
const SYNTHETIC_G2_ARTIFACTS = [
  'worldRun', 'nodeLog', 'javascriptPropertiesLog', 'pythonPropertiesLog',
  'gateEvaluatorLog', 'pythonToolingLog', 'browserLog', 'packageInputsLog',
  'activeReferenceAuditLog', 'g2BrowserReport', 'worldMobileViewport',
  'worldTabletViewport', 'worldDesktopViewport'
];
const SYNTHETIC_G2_CAPABILITIES = [
  'loadoutAndEmbarkation', 'recoverableMapAndRoute',
  'movementVisibilityAndRejectedConsumption', 'persistenceAndReload',
  'landmarkReturnAndDefeat', 'migrationAndRecovery', 'worldViewports',
  'saveMetrics', 'consoleAndRuntimeErrors'
];

function syntheticG2Evidence(root = null) {
  const artifactPaths = {};
  const artifactBindings = {};
  for (const [index, id] of SYNTHETIC_G2_ARTIFACTS.entries()) {
    const extension = id.includes('Viewport') ? 'png' : id.includes('Log') ? 'log' : 'json';
    const relative = `gate-evidence/g2-synthetic/${id}.${extension}`;
    const bytes = extension === 'png'
      ? fixturePng(id.includes('Mobile') ? 360 : id.includes('Tablet') ? 768 : 1366,
        id.includes('Mobile') ? 640 : id.includes('Tablet') ? 1024 : 768)
      : Buffer.from(`${id}: synthetic physical G2 predecessor ${index + 1}\n`, 'utf8');
    artifactPaths[id] = relative;
    if (root) {
      const filePath = path.join(root, relative);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, bytes);
    }
    artifactBindings[id] = {
      path: relative,
      sha256: G3.sha256Bytes(bytes)
    };
  }
  const persistedRelative = 'gate-evidence/g2-synthetic/g2-persisted-payload.json';
  const persistedBytes = Buffer.from('{"synthetic":"g2-persisted-payload"}\n', 'utf8');
  if (root) fs.writeFileSync(path.join(root, persistedRelative), persistedBytes);
  artifactBindings.g2PersistedPayload = {
    path: persistedRelative,
    sha256: G3.sha256Bytes(persistedBytes)
  };

  const commandByCheck = Object.fromEntries(
    SYNTHETIC_G2_CHECKS.map(name => [name, `synthetic-g2-check ${name}`]));
  const commands = SYNTHETIC_G2_CHECKS.map(name => ({
    command: commandByCheck[name], workingDirectory: 'nsfw-game', exitCode: 0
  }));
  commands.push({
    command: 'node tools/quality_gate_runner.js execute-g2',
    workingDirectory: 'nsfw-game',
    exitCode: 0
  });
  const testResults = SYNTHETIC_G2_CHECKS.map(name => ({
    name,
    status: 'PASS',
    command: commandByCheck[name],
    assertionsPassed: 1,
    assertionsFailed: 0,
    log: artifactPaths[name === 'node' ? 'nodeLog' :
      name === 'javascript-properties' ? 'javascriptPropertiesLog' :
        name === 'python-properties' ? 'pythonPropertiesLog' :
          name === 'gate-evaluator' ? 'gateEvaluatorLog' :
            name === 'python-tooling' ? 'pythonToolingLog' :
              name === 'browser' ? 'browserLog' :
                name === 'package-inputs' ? 'packageInputsLog' : 'activeReferenceAuditLog']
  }));
  return {
    schemaVersion: 1,
    gate: 'G2',
    milestone: 'World Exploration',
    decision: 'PASS',
    recordedAt: '2026-07-19T12:00:00.000Z',
    requirements: [...SYNTHETIC_G2_REQUIREMENTS],
    commands,
    testResults,
    assertionCounts: { passed: testResults.length, failed: 0 },
    resultCounts: {
      checksPassed: testResults.length,
      checksFailed: 0,
      assertionsPassed: testResults.length,
      assertionsFailed: 0
    },
    pbt: [
      { property: 'Property 5: synthetic predecessor', seed: 50512004, counterexample: null },
      { property: 'Property 7: synthetic predecessor', seed: 70512006, counterexample: null },
      { property: 'Property 8: synthetic predecessor', seed: 80512005, counterexample: null },
      { property: 'Property 9: synthetic predecessor', seed: 90512009, counterexample: null }
    ],
    defects: [],
    blockerDefects: [],
    missingArtifacts: [],
    missingPaths: [],
    requiredArtifacts: [...SYNTHETIC_G2_ARTIFACTS],
    artifacts: [...SYNTHETIC_G2_ARTIFACTS],
    artifactPaths,
    artifactBindings,
    capabilityCoverage: Object.fromEntries(SYNTHETIC_G2_CAPABILITIES.map(id => [id, {
      status: 'PASS', evidence: [{ found: true, source: 'synthetic-physical-g2' }]
    }])),
    sourceEvidence: {
      g1Sha256: '6'.repeat(64),
      parentExecution: { protocol: 'the-red-den/g2-parent-execution-v3' }
    },
    nextMilestoneLock: { milestone: 'Encounters and Setpieces', locked: false }
  };
}

function fixedAttestation() {
  return {
    schemaVersion: 1,
    status: 'PASS',
    errors: [],
    inventorySha256: '1'.repeat(64),
    policySha256: '2'.repeat(64),
    sourceTreeSha256: '3'.repeat(64),
    scannedFilesDigest: '4'.repeat(64)
  };
}

function fixedToolchain(root) {
  return {
    schema: 'the-red-den/g3-toolchain-v1',
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    nodeExecutable: path.resolve(process.execPath),
    python: 'Python 3.13.9',
    pythonExecutable: path.resolve(process.platform === 'win32'
      ? path.join(root, '.venv', 'Scripts', 'python.exe')
      : path.join(root, '.venv', 'bin', 'python'))
  };
}

function fixtureHarnessSource() {
  return [
    'SETUP_POLICY = {',
    '    "directDomainMutationAllowlist": ["setup_world", "expire_loom_cooldown_fixture"],',
    '    "directDomainMutationAfterFixture": "forbidden outside the declared allowlist",',
    '}',
    '',
    'def setup_world():',
    '    script = """() => {',
    '        $SM.set(\'world\', {}, true);',
    '        $SM.setM(\'stores\', { wine: 100 }, true);',
    '        return Engine.saveGame();',
    '    }"""',
    '    return script',
    '',
    'def expire_loom_cooldown_fixture():',
    '    script = """() => {',
    '        $SM.set(\'world\', {}, true);',
    '        return Engine.saveGame();',
    '    }"""',
    '    return script',
    ''
  ].join('\n');
}

function copyCanonicalSources(root) {
  const canonicalInventory = JSON.parse(fs.readFileSync(
    path.join(GAME_ROOT, G3.INVENTORY_FILE), 'utf8'));
  const files = [...new Set([
    ...canonicalInventory.authoritativeSources,
    G3.PARENT_FILE,
    G3.CHILD_FILE,
    'tools/g3_contract.js',
    G3.FIXTURE_AUDIT_FILE,
    G3.POLICY_FILE,
    G3.INVENTORY_FILE
  ])];
  for (const relativePath of files) {
    const target = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(GAME_ROOT, relativePath), target);
  }
  const harness = path.join(root, G3.HARNESS_FILE);
  fs.writeFileSync(harness, fixtureHarnessSource(), 'utf8');
}

function tempRoot(t, prefix = 'red-den-g3-') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  copyCanonicalSources(root);
  fs.mkdirSync(path.join(root, 'gate-evidence'), { recursive: true });
  if (t) t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeStore(root, g2Evidence, overrides = {}) {
  const generatedG2Evidence = syntheticG2Evidence(root);
  const physicalG2Evidence = g2Evidence === undefined ? generatedG2Evidence : g2Evidence;
  const storePath = path.join(root, 'gate-evidence', 'quality-gates.json');
  const store = {
    schemaVersion: 1,
    revision: 4,
    gates: physicalG2Evidence ? { G2: clone(physicalG2Evidence) } : {},
    debtRoutes: [],
    history: [],
    ...clone(overrides)
  };
  fs.writeFileSync(storePath, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
  return { storePath, store };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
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

function fixturePng(width, height, options = {}) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 0;
  const stride = width + 1;
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const row = y * stride;
    pixels[row] = 0;
    for (let x = 0; x < width; x++) {
      pixels[row + 1 + x] = options.blank ? 32 : (x * 5 + y * 7) & 0xff;
    }
  }
  const padding = Buffer.alloc(5000);
  for (let index = 0; index < padding.length; index++) padding[index] = (index * 37 + 11) & 0xff;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('tEXt', padding),
    pngChunk('IDAT', zlib.deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

function fixtureValidation(helper) {
  if (helper === 'expire_loom_cooldown_fixture') {
    return { saveOk: true, stateErrors: [] };
  }
  return {
    generatedOk: true,
    generatedByFallback: false,
    saveOk: true,
    travelOk: true,
    active: 'world',
    worldErrors: [],
    expeditionErrors: [],
    stateErrors: [],
    services: { CombatService: true, EncounterService: true, SetpieceService: true }
  };
}

function fixtureValueForType(type) {
  if (type === 'object') return { fixture: true };
  if (type === 'array') return [{ fixture: true }];
  if (type === 'string') return 'contract-backed fixture value';
  if (type === 'integer' || type === 'number') return 1;
  if (type === 'boolean') return true;
  throw new Error(`unsupported fixture detail type: ${type}`);
}

function fixtureDetail(schema) {
  return Object.fromEntries(Object.entries(schema.requiredFields)
    .map(([field, type]) => [field, fixtureValueForType(type)]));
}

function writeBrowserArtifacts(root, layout, contract, mutate) {
  const screenshots = [];
  const viewports = {};
  for (const [key, viewport] of Object.entries(contract.inventory.browser.viewports)) {
    const filePath = path.join(layout.screenshots, viewport.file);
    fs.writeFileSync(filePath, fixturePng(viewport.width, viewport.minHeight));
    const inspected = G3.inspectPng(filePath, viewport.width, viewport.minHeight);
    const binding = {
      viewport: key,
      path: G3.relativeToRoot(filePath, root),
      bytes: inspected.bytes,
      width: inspected.width,
      height: inspected.height,
      sha256: inspected.sha256,
      uniqueColors: inspected.uniqueColors
    };
    screenshots.push(binding);
    viewports[key] = {
      isolatedContext: true,
      interaction: 'Playwright DOM clicks',
      noHorizontalOverflow: true,
      controlsAtLeast44px: true,
      imageProportional: true,
      screenshot: clone(binding)
    };
  }

  const required = contract.policy.browser.requiredAssertions;
  const assertions = required.map(item => ({
    id: item.id,
    section: item.section,
    name: item.name,
    passed: true,
    requirements: [...item.requirements],
    journeys: [...item.journeys],
    detailType: item.detail.type,
    detail: fixtureDetail(item.detail)
  }));
  let supportingIndex = 0;
  while (assertions.length < contract.policy.browser.expectedCounts.assertions) {
    const journey = contract.policy.browser.journeyContracts[
      supportingIndex % contract.policy.browser.journeyContracts.length];
    const ordinal = Math.floor(supportingIndex / contract.policy.browser.journeyContracts.length) + 1;
    assertions.push({
      id: `browser.evidence.${journey.id}.observation-${String(ordinal).padStart(3, '0')}`,
      section: 'evidence',
      name: `${journey.id} contract observation ${ordinal}`,
      passed: true,
      requirements: [...journey.requirements],
      journeys: [journey.id],
      detailType: 'object',
      detail: { observation: ordinal, source: 'contract-backed fixture' }
    });
    supportingIndex += 1;
  }
  const fixtures = contract.inventory.browser.fixtures.map(item => ({
    label: item.label,
    helper: item.helper,
    directDomainMutation: 'allowlisted fixture setup',
    validation: fixtureValidation(item.helper)
  }));
  const cleanBucket = () => Object.fromEntries(RUNTIME_FIELDS.map(field => [field, []]));
  const browserDefinition = G3.commandDefinitions(root, layout, contract)[
    contract.policy.browser.reportCheck];
  const report = {
    schema: contract.policy.schemas.browserReport,
    status: 'PASS',
    scope: contract.policy.browser.scope,
    argv: [...browserDefinition.command],
    command: G3.commandText(browserDefinition.command),
    gateRecorded: false,
    g3Recorded: false,
    counts: clone(contract.policy.browser.expectedCounts),
    reconciliation: {
      assertions: true,
      blockers: true,
      viewports: true,
      screenshots: true,
      screenshotDigests: true,
      runtimeClean: true
    },
    blockers: [],
    assertions,
    runtime: {
      totals: Object.fromEntries(RUNTIME_FIELDS.map(field => [field, 0])),
      journeys: Object.fromEntries(
        contract.inventory.browser.journeys.map(id => [id, cleanBucket()]))
    },
    journeys: contract.policy.browser.journeyContracts.map(item => ({
      id: item.id,
      requirements: [...item.requirements],
      detailType: item.detail.type,
      detail: fixtureDetail(item.detail)
    })),
    seeds: clone(contract.inventory.browser.seeds),
    viewports,
    screenshots,
    evidence: {
      viewports: clone(viewports),
      screenshots: clone(screenshots),
      setupPolicy: {
        directDomainMutationAllowlist: [...contract.policy.browser.mutationAllowlist],
        directDomainMutationAfterFixture: 'forbidden outside the declared allowlist',
        evaluateAllowedFor: ['read-only observation']
      },
      fixtures
    }
  };
  if (mutate) mutate(report, { screenshots, viewports });
  G3.writeJsonAtomic(layout.browserReportPath, report, { exclusive: true });
  return report;
}

function propertyTap(contract) {
  const task9Check = contract.policy.checks.find(check => check.id === 'task9-node');
  const titles = contract.policy.properties.map(property =>
    `${property.title} (seed=${property.seed}, cases=${property.cases})`);
  for (const subtest of task9Check.requiredSubtests || []) {
    if (!titles.includes(subtest.title)) titles.push(subtest.title);
  }
  const lines = ['TAP version 13'];
  for (const [index, title] of titles.entries()) {
    lines.push(`# Subtest: ${title}`);
    lines.push(`ok ${index + 1} - ${title}`);
  }
  lines.push('#   Results: 84 passed, 0 failed');
  lines.push(`1..${titles.length}`);
  lines.push(`# tests ${titles.length}`);
  lines.push('# suites 0');
  lines.push(`# pass ${titles.length}`);
  lines.push('# fail 0');
  lines.push('# cancelled 0');
  lines.push('# skipped 0');
  lines.push('# todo 0');
  return `${lines.join('\n')}\n`;
}

function checkSpawn(root, layout, contract, observations = {}) {
  observations.environments = observations.environments || [];
  observations.commands = observations.commands || [];
  return (command, args, options) => {
    observations.environments.push(clone(options.env || {}));
    observations.commands.push([command, ...args]);
    const joined = [command, ...args].join(' ');
    if (joined.includes('tools/g3_fixture_audit.js')) {
      const audit = runFixtureAudit({
        root,
        runRoot: layout.runDir,
        policyPath: contract.policyPath,
        inventoryPath: contract.inventoryPath,
        harnessPath: path.join(root, G3.HARNESS_FILE),
        browserReportPath: layout.browserReportPath,
        outputPath: layout.fixtureAuditPath,
        now: () => '2026-07-20T12:05:00.000Z'
      });
      return {
        status: audit.status === 'PASS' ? 0 : 1,
        signal: null,
        stdout: `${JSON.stringify({ status: audit.status, counts: audit.counts })}\n`,
        stderr: ''
      };
    }
    if (joined.includes('verify_task9_browser.py')) {
      writeBrowserArtifacts(root, layout, contract, observations.mutateBrowserReport);
      return { status: 0, signal: null, stdout: 'browser fixture complete\n', stderr: '' };
    }
    if (joined.includes('tools/package_builder.py')) {
      return { status: 0, signal: null,
        stdout: 'PASS: 43 standalone package inputs are local\n', stderr: '' };
    }
    if (joined.includes('tools/active_reference_audit.py')) {
      return { status: 0, signal: null,
        stdout: 'PASS: no active parent-project or legacy references\n', stderr: '' };
    }
    if (joined.includes('test/task9_properties.test.js')) {
      return { status: 0, signal: null, stdout: propertyTap(contract), stderr: '' };
    }
    if (args.includes('--test')) {
      return { status: 0, signal: null, stdout: [
        'TAP version 13', '# Subtest: contract-backed child fixture',
        'ok 1 - contract-backed child fixture', '1..1', '# tests 1', '# suites 0',
        '# pass 1', '# fail 0', '# cancelled 0', '# skipped 0', '# todo 0', ''
      ].join('\n'), stderr: '' };
    }
    if (args.includes('-m') && args.includes('unittest')) {
      return { status: 0, signal: null, stdout: 'Ran 1 test in 0.001s\n\nOK\n', stderr: '' };
    }
    return { status: 0, signal: null, stdout: 'Results: 1 passed, 0 failed\n', stderr: '' };
  };
}

function prepareChildExecution(root, options = {}) {
  const contract = G3.loadContract(root);
  const runId = options.runId || 'a'.repeat(32);
  const nonce = options.nonce || 'b'.repeat(64);
  const layout = G3.g3Layout(root, runId);
  fs.mkdirSync(layout.runsRoot, { recursive: true });
  fs.mkdirSync(layout.runDir);
  fs.mkdirSync(layout.logs);
  fs.mkdirSync(layout.screenshots);
  const generatedG2Evidence = syntheticG2Evidence(root);
  const g2Evidence = clone(options.g2Evidence === undefined
    ? generatedG2Evidence : options.g2Evidence);
  const baseline = options.baseline || {
    storeSha256: '5'.repeat(64),
    revision: 4,
    g1Sha256: '6'.repeat(64),
    g2Sha256: Quality.sha256CanonicalJson(g2Evidence)
  };
  const attestation = options.attestation || fixedAttestation();
  const toolchain = options.toolchain || fixedToolchain(root);
  const sourceEnvironment = options.environment || {
    PATH: process.env.PATH || '',
    SYSTEMROOT: process.env.SYSTEMROOT || process.env.SystemRoot || ''
  };
  const cleanEnvironment = G3.minimalEnvironment(sourceEnvironment, contract.policy);
  const qualification = Quality.createG3Qualification({
    root, contract, attestation, toolchain, g2Evidence, environment: cleanEnvironment
  });
  const identity = Quality.createG3ExecutionIdentity({
    root, runId, nonce, layout, baseline, attestation, toolchain, contract, qualification
  });
  const commandManifest = G3.commandManifest(
    G3.commandDefinitions(root, layout, contract), contract.inventory.requiredChecks);
  const attempt = {
    schema: contract.policy.schemas.attempt,
    protocol: contract.policy.protocol,
    runId,
    startedAt: '2026-07-20T12:00:00.000Z',
    executionIdentity: identity,
    qualification,
    commandManifest,
    policy: { path: G3.relativeToRoot(contract.policyPath, root), sha256: contract.policySha256 },
    inventory: { path: G3.relativeToRoot(contract.inventoryPath, root), sha256: contract.inventorySha256 },
    initialStore: { sha256: baseline.storeSha256, revision: baseline.revision },
    predecessor: { gate: 'G2', decision: 'PASS', sha256: baseline.g2Sha256 }
  };
  G3.writeJsonAtomic(layout.attemptPath, attempt, { exclusive: true });
  const context = {
    protocol: contract.policy.protocol,
    nonce,
    runDir: layout.runDir,
    executionIdentity: identity
  };
  const environment = {
    ...sourceEnvironment,
    [G3.PARENT_CONTEXT_ENV]: JSON.stringify(context)
  };
  return {
    root,
    contract,
    runId,
    nonce,
    layout,
    g2Evidence,
    baseline,
    attestation,
    toolchain,
    cleanEnvironment,
    qualification,
    identity,
    attempt,
    context,
    environment
  };
}

function runPreparedChild(fixture, options = {}) {
  const observations = options.observations || {};
  const environment = { ...fixture.environment };
  const status = runEncounterGateForTest({
    root: fixture.root,
    allowDifferentCwd: true,
    environment,
    captureAttestation: () => clone(fixture.attestation),
    captureToolchain: () => clone(fixture.toolchain),
    spawnSync: options.spawnSync || checkSpawn(
      fixture.root, fixture.layout, fixture.contract, observations),
    now: () => '2026-07-20T12:10:00.000Z'
  });
  return { status, observations, environment };
}

function loadPrivateQualityRunner() {
  const filename = path.join(GAME_ROOT, 'tools', 'quality_gate_runner.js');
  const source = fs.readFileSync(filename, 'utf8') +
    '\nmodule.exports.__executeCanonicalG3ForTest = executeCanonicalG3;\n';
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(source, filename);
  return loaded.exports;
}

function deterministicRandomBytes() {
  let call = 0;
  return size => {
    call += 1;
    return Buffer.alloc(size, call);
  };
}

function parentSpawn(root, attestation, toolchain, observations = {}) {
  return (command, args, options) => {
    observations.parentSpawnCalls = (observations.parentSpawnCalls || 0) + 1;
    observations.childEnvironment = clone(options.env || {});
    const serialized = Object.entries(options.env || {}).find(
      ([name]) => name.toUpperCase() === G3.PARENT_CONTEXT_ENV);
    if (!serialized) return { status: 1, signal: null, stdout: '', stderr: 'missing context' };
    const context = JSON.parse(serialized[1]);
    const layout = G3.g3Layout(root, context.executionIdentity.runId);
    const contract = G3.loadContract(root);
    const childObservations = observations.child || {};
    observations.child = childObservations;
    const status = runEncounterGateForTest({
      root,
      allowDifferentCwd: true,
      environment: { ...options.env },
      captureAttestation: () => clone(attestation),
      captureToolchain: () => clone(toolchain),
      spawnSync: checkSpawn(root, layout, contract, childObservations),
      now: () => '2026-07-20T12:10:00.000Z'
    });
    return { status, signal: null, stdout: '', stderr: '' };
  };
}

module.exports = {
  GAME_ROOT,
  G3,
  Quality,
  checkSpawn,
  clone,
  deterministicRandomBytes,
  fixedAttestation,
  fixedToolchain,
  fixtureHarnessSource,
  fixturePng,
  loadPrivateQualityRunner,
  parentSpawn,
  prepareChildExecution,
  propertyTap,
  runEncounterGateForTest,
  runPreparedChild,
  syntheticG2Evidence,
  tempRoot,
  writeBrowserArtifacts,
  writeStore
};
