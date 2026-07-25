'use strict';

const childProcess = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { evaluateQualityGate } = require('../script/gate_evaluator.js');
const G3 = require('./g3_contract.js');

const GAME_ROOT = path.resolve(__dirname, '..');
const REPOSITORY_ROOT = path.resolve(GAME_ROOT, '..');
const DEFAULT_STORE = path.join(GAME_ROOT, 'gate-evidence', 'quality-gates.json');
const PRIVATE_STORE_WRITE_CAPABILITY = Object.freeze({ store: DEFAULT_STORE });
const GATE_ORDER = ['G0', 'G1', 'G2', 'G3', 'G4', 'G5'];
const RECORDABLE_GATES = new Set([...GATE_ORDER, 'G0-coverage']);
const NEXT_MILESTONE = {
  'G0-coverage': 'G0 final evaluation',
  G0: 'District',
  G1: 'World Exploration',
  G2: 'Encounters and Setpieces',
  G3: 'Final Arc',
  G4: 'Release Readiness',
  G5: 'Release Candidate'
};
const CRITICAL_DEBT_AREAS = new Set([
  'persistence', 'progression', 'packaging', 'accessibility', 'test-reliability'
]);
const G0_REQUIREMENTS = [
  '2.3', '2.4', '2.5', '12.1', '12.2', '12.9',
  '12.12', '12.13', '12.14', '14.10', '14.11', '14.12', '14.13', '14.14'
];
const G0_REQUIRED_PROPERTIES = [10, 15, 16, 17, 18, 19, 20, 21];
const G0_BASELINE_CHECKS = [
  'node',
  'browser',
  'python-tooling',
  'javascript-properties',
  'python-properties',
  'gate-evaluator',
  'npm-dependency-consistency',
  'python-dependency-consistency'
];
const G0_BASELINE_RESULT_FIELDS = {
  node: ['nodePassed', 'nodeFailed'],
  browser: ['browserPassed', 'browserFailed'],
  'python-tooling': ['pythonToolingPassed', 'pythonToolingFailed'],
  'javascript-properties': ['javascriptPropertiesPassed', 'javascriptPropertiesFailed'],
  'python-properties': ['pythonPropertiesPassed', 'pythonPropertiesFailed'],
  'gate-evaluator': ['gateEvaluatorPassed', 'gateEvaluatorFailed'],
  'npm-dependency-consistency': [
    'npmDependencyConsistencyPassed', 'npmDependencyConsistencyFailed'
  ],
  'python-dependency-consistency': [
    'pythonDependencyConsistencyPassed', 'pythonDependencyConsistencyFailed'
  ]
};
const G0_POST_RESULT_FIELDS = [
  'checksPassed', 'checksFailed', 'assertionsPassed', 'assertionsFailed',
  'sourceAssetsReferenced', 'packageAssetsReferenced',
  'sourceRequestsCaptured', 'packageRequestsCaptured',
  'networkRequestsBlocked', 'packageFiles'
];
const G0_POST_ARCHIVE_CHECKS = [
  'workspace-canonical',
  'logical-runner',
  'javascript-properties',
  'python-properties',
  'gate-evaluator',
  'startup-audit-unit',
  'python-tooling-unit',
  'active-reference-audit',
  'source-asset-crawl',
  'package-build',
  'browser-regression',
  'source-standalone-browser',
  'archive-manifest-approval',
  'package-content',
  'package-asset-crawl',
  'package-offline-browser',
  'legacy-invariant'
];

const G0_CAPABILITIES = {
  freshSaveToParlourViaBuildingGate: [
    ['browser', 'candles start at 0 (Dead)'],
    ['browser', 'Parlour remains locked before its building exists'],
    ['browser', 'building Parlour unlocks it exactly once']
  ],
  reloadWithoutDuplicateIncome: [
    ['node', 'restoring the same income key replaces rather than fans out'],
    ['node', 'a replaced income timer still applies one tick only']
  ],
  invalidImportPreservation: [
    ['node', 'invalid import preserves the previously committed current save'],
    ['node', 'invalid import reports failure without claiming success']
  ],
  legacyMigration: [
    ['node', 'legacy fixture migrates to redDenState with schema version 1'],
    ['node', 'legacy source is removed only after validated migration commit']
  ],
  sceneTransitions: [
    ['node', 'all registered content passes ids/scopes/costs/images/transitions validation'],
    ['node', 'probability map covers values immediately below one'],
    ['browser', 'event panel closes after button click']
  ],
  browserViewports: [
    ['browser', '360x640 keeps required controls reachable without horizontal overflow'],
    ['browser', '768x1024 has no horizontally clipped interactive controls'],
    ['browser', '1366x768 scene image does not overlap interactive controls']
  ],
  consoleAndRuntimeErrors: [
    ['browser', 'no console or runtime errors across the complete G0 journey']
  ]
};

const G1_REQUIREMENTS = [
  '2.3', '2.4', '2.5',
  '3.1', '3.2', '3.3', '3.4', '3.5', '3.6', '3.7', '3.8', '3.9', '3.10',
  '11.7', '12.1', '12.3', '12.4', '12.5', '12.10', '12.12', '12.13', '12.14'
];
const G1_REQUIRED_PROPERTIES = [1, 3, 4];
const G1_REQUIRED_CHECKS = [
  'node',
  'javascript-properties',
  'python-properties',
  'gate-evaluator',
  'python-tooling',
  'browser',
  'package-inputs',
  'active-reference-audit'
];
const G1_CAPABILITIES = {
  unlockAndLifecycle: [
    ['node', 'Parlour District gate unlocks the feature one-shot'],
    ['browser', 'Parlour building gate unlocks District one-shot'],
    ['browser', 'repeated unlock/init keeps one District panel, tab, handler, and timer']
  ],
  populationAssignmentsAndBounds: [
    ['node', 'unlock creates the documented initial population and capacity'],
    ['node', 'assign decreases available population without changing total population'],
    ['browser', 'assignment bounds reject over-allocation without changing population']
  ],
  buildingsAndThresholds: [
    ['node', 'tenement pays documented costs and increases capacity by four'],
    ['node', 'population twelve unlocks expedition once without relocking earlier capabilities'],
    ['browser', 'population twelve unlocks expedition and road preparation']
  ],
  productionCatchUpAndIdempotence: [
    ['node', 'assigned jobs produce corresponding Shared Resources at documented intervals'],
    ['node', 'collecting twice at the same timestamp is idempotent'],
    ['node', 'offline production is arithmetically capped at the documented 24 hours'],
    ['browser', 'four hosts produce eight wine over two documented intervals']
  ],
  defenseAndDeterministicLoss: [
    ['node', 'watch-post defense mitigates population loss by its documented rating'],
    ['node', 'loss reduces assignments deterministically in documented reverse order'],
    ['browser', 'watch-post defense mitigates loss and removes assignments deterministically']
  ],
  persistenceAndReload: [
    ['node', 'production timestamps and District branches remain persistable data'],
    ['browser', 'reload restores District gate, feature, population, assignments, buildings, and unlocks'],
    ['browser', 'reload preserves production timestamps'],
    ['browser', 'reload keeps one panel, tab, scheduler key, and no duplicate DOM ids']
  ],
  scopesAndPortraits: [
    ['node', 'T-002 gives the remaining silversmith and widow portraits standalone Den events'],
    ['node', 'runtime event selection admits only Global and active-location scopes'],
    ['browser', 'runtime scope filter excludes Den and Parlour events while in District']
  ],
  denAndParlourRegressions: [
    ['browser', 'adjacent keyboard navigation reaches Parlour and returns to District'],
    ['browser', 'Den and Parlour remain initialized once after District reload']
  ],
  districtViewports: [
    ['browser', '360x640 keeps all District controls reachable without horizontal overflow'],
    ['browser', '768x1024 keeps District controls unclipped'],
    ['browser', '1366x768 keeps District controls unclipped and active']
  ],
  consoleAndRuntimeErrors: [
    ['browser', 'no console or runtime errors across unlock, production, loss, reload, and viewports']
  ]
};

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function serializeJson(value) { return `${JSON.stringify(value, null, 2)}\n`; }

function physicalPathKey(value) {
  let normalized = path.normalize(path.resolve(value));
  if (process.platform === 'win32') {
    if (normalized.startsWith('\\\\?\\')) {
      normalized = normalized.slice(4);
      if (normalized.toUpperCase().startsWith('UNC\\')) normalized = `\\\\${normalized.slice(4)}`;
    }
    normalized = normalized.toLowerCase();
  }
  return normalized.replace(/[\\/]+$/u, '') || path.parse(normalized).root;
}

function pathIsContained(parent, target) {
  const relative = path.relative(path.resolve(parent), path.resolve(target));
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' &&
    !relative.startsWith(`..${path.sep}`));
}

function assertNoLinkedPathComponents(target, options = {}) {
  const resolved = path.resolve(target);
  const parsed = path.parse(resolved);
  const parts = path.relative(parsed.root, resolved).split(path.sep).filter(Boolean);
  const candidates = [parsed.root];
  let current = parsed.root;
  for (const part of parts) {
    current = path.join(current, part);
    candidates.push(current);
  }
  let finalStats = null;
  for (let index = 0; index < candidates.length; index++) {
    const candidate = candidates[index];
    let stats;
    try { stats = fs.lstatSync(candidate); }
    catch (error) {
      if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
        if (!options.allowMissing) {
          throw new Error(`${options.label || 'path'} has a missing physical component: ${candidate}`);
        }
        continue;
      }
      throw error;
    }
    if (stats.isSymbolicLink()) {
      throw new Error(`${options.label || 'path'} contains a symlink, junction, or reparse point: ${candidate}`);
    }
    if (index < candidates.length - 1 && !stats.isDirectory()) {
      throw new Error(`${options.label || 'path'} has a non-directory ancestor: ${candidate}`);
    }
    const realpath = (fs.realpathSync.native || fs.realpathSync)(candidate);
    if (physicalPathKey(realpath) !== physicalPathKey(candidate)) {
      throw new Error(`${options.label || 'path'} resolves through a symlink, junction, or reparse point: ${candidate}`);
    }
    if (index === candidates.length - 1) finalStats = stats;
  }
  if (finalStats && options.type === 'directory' && !finalStats.isDirectory()) {
    throw new Error(`${options.label || 'path'} is not a physical directory`);
  }
  if (finalStats && options.type === 'file' && !finalStats.isFile()) {
    throw new Error(`${options.label || 'path'} is not a physical file`);
  }
  return resolved;
}

function assertContainedPhysicalFile(root, relativePath, label) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || path.isAbsolute(relativePath)) {
    throw new Error(`${label} must be a non-empty relative path`);
  }
  const resolved = path.resolve(root, relativePath);
  if (!pathIsContained(root, resolved)) throw new Error(`${label} escapes the game root`);
  assertNoLinkedPathComponents(resolved, { label, type: 'file' });
  return resolved;
}

function assertG3StoreTopology(root, storePath) {
  const resolvedRoot = assertNoLinkedPathComponents(root, { label: 'game root', type: 'directory' });
  const evidenceRoot = path.join(resolvedRoot, 'gate-evidence');
  assertNoLinkedPathComponents(evidenceRoot, { label: 'gate evidence root', type: 'directory' });
  if (!pathIsContained(evidenceRoot, storePath)) {
    throw new Error('G3 quality store must remain beneath the physical gate-evidence root');
  }
  assertNoLinkedPathComponents(storePath, { label: 'G3 quality store', type: 'file' });
  return { root: resolvedRoot, evidenceRoot, storePath: path.resolve(storePath) };
}

function samePhysicalTarget(left, right) {
  if (physicalPathKey(left) === physicalPathKey(right)) return true;
  try {
    const realpath = fs.realpathSync.native || fs.realpathSync;
    return physicalPathKey(realpath(left)) === physicalPathKey(realpath(right));
  } catch (_) { return false; }
}

function requireAuthoritativeStoreCapability(filePath, capability) {
  if (samePhysicalTarget(filePath, DEFAULT_STORE) && capability !== PRIVATE_STORE_WRITE_CAPABILITY) {
    throw new Error('the authoritative quality store requires a private write capability');
  }
}

const WINDOWS_UNSUPPORTED_DIRECTORY_FSYNC = new Set([
  'EISDIR', 'EINVAL', 'ENOTSUP', 'ENOSYS', 'EPERM'
]);

function syncParentDirectory(filePath, options = {}) {
  const directory = path.dirname(filePath);
  if (options.directorySync) {
    options.directorySync(directory);
    return;
  }
  const io = options.io || fs;
  let descriptor;
  let failure = null;
  try {
    descriptor = io.openSync(directory, 'r');
    io.fsyncSync(descriptor);
  } catch (error) {
    const unsupportedOnWindows = (options.platform || process.platform) === 'win32' &&
      error && WINDOWS_UNSUPPORTED_DIRECTORY_FSYNC.has(error.code);
    if (!unsupportedOnWindows) failure = error;
  }
  if (descriptor !== undefined) {
    try { io.closeSync(descriptor); } catch (error) { if (!failure) failure = error; }
  }
  if (failure) throw failure;
}

function writeJsonAtomic(filePath, value, options = {}) {
  requireAuthoritativeStoreCapability(filePath, options.storeCapability);
  const io = options.io || fs;
  if (io === fs) {
    assertNoLinkedPathComponents(path.dirname(filePath), {
      label: `atomic JSON parent for ${filePath}`, allowMissing: true
    });
    assertNoLinkedPathComponents(filePath, {
      label: `atomic JSON target ${filePath}`, allowMissing: true, type: 'file'
    });
  }
  io.mkdirSync(path.dirname(filePath), { recursive: true });
  if (io === fs) {
    assertNoLinkedPathComponents(path.dirname(filePath), {
      label: `atomic JSON parent for ${filePath}`, type: 'directory'
    });
    assertNoLinkedPathComponents(filePath, {
      label: `atomic JSON target ${filePath}`, allowMissing: true, type: 'file'
    });
  }
  const serialized = serializeJson(value);
  const expectedDigest = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
  const temporary = path.join(path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`);
  const targetDigest = () => {
    try {
      return io.statSync(filePath).isFile() ? bytesSha256(io.readFileSync(filePath)) : null;
    } catch (_) { return null; }
  };
  let descriptor;
  try {
    descriptor = io.openSync(temporary, 'wx');
    io.writeFileSync(descriptor, serialized, 'utf8');
    io.fsyncSync(descriptor);
    io.closeSync(descriptor);
    descriptor = undefined;
    if (io === fs) {
      assertNoLinkedPathComponents(path.dirname(filePath), {
        label: `atomic JSON parent for ${filePath}`, type: 'directory'
      });
      assertNoLinkedPathComponents(filePath, {
        label: `atomic JSON target ${filePath}`, allowMissing: true, type: 'file'
      });
    }
    if (options.beforePublish) options.beforePublish();
    if (io === fs) {
      assertNoLinkedPathComponents(path.dirname(filePath), {
        label: `atomic JSON parent for ${filePath}`, type: 'directory'
      });
      assertNoLinkedPathComponents(filePath, {
        label: `atomic JSON target ${filePath}`, allowMissing: true, type: 'file'
      });
    }
    if (options.exclusive) {
      if (io.existsSync(filePath)) throw new Error(`refusing to reuse ${filePath}`);
      (options.linkSync || io.linkSync.bind(io))(temporary, filePath);
      try { io.rmSync(temporary, { force: true }); } catch (_) { /* post-publish cleanup is best effort */ }
    } else {
      try {
        (options.renameSync || io.renameSync.bind(io))(temporary, filePath);
      } catch (error) {
        if (targetDigest() !== expectedDigest) throw error;
      }
    }
    if (targetDigest() !== expectedDigest) {
      throw new Error(`atomic JSON verification failed for ${filePath}`);
    }
    if (io === fs) {
      assertNoLinkedPathComponents(filePath, {
        label: `atomic JSON target ${filePath}`, type: 'file'
      });
    }
    try {
      syncParentDirectory(filePath, options);
    } catch (error) {
      error.atomicJsonDirectorySyncFailed = true;
      throw error;
    }
    return expectedDigest;
  } finally {
    if (descriptor !== undefined) try { io.closeSync(descriptor); } catch (_) { /* best effort */ }
    try { io.rmSync(temporary, { force: true }); } catch (_) { /* post-commit cleanup is best effort */ }
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function emptyStore() {
  return { schemaVersion: 1, revision: 0, gates: {}, debtRoutes: [], history: [] };
}

function loadStore(filePath = DEFAULT_STORE) {
  if (!fs.existsSync(filePath)) return emptyStore();
  const store = readJson(filePath);
  store.revision = nonNegativeInteger(store.revision) ? store.revision : 0;
  store.gates = store.gates || {};
  store.debtRoutes = store.debtRoutes || [];
  store.history = store.history || [];
  return store;
}

function relativeArtifact(filePath) {
  return path.relative(GAME_ROOT, filePath).replaceAll('\\', '/');
}

function resolveArtifact(relativePath) {
  return path.resolve(GAME_ROOT, relativePath);
}

function resolveG0ArtifactReference(reference, fallback, defects, id) {
  if (typeof reference !== 'string' || reference.length === 0) {
    blocker(defects, `g0-artifact-${id}-reference`, `${id} has no artifact path.`);
    return resolveArtifact(fallback);
  }
  const resolved = resolveArtifact(reference);
  const relative = path.relative(GAME_ROOT, resolved);
  if (path.isAbsolute(reference) || relative === '..' || relative.startsWith(`..${path.sep}`)) {
    blocker(defects, `g0-artifact-${id}-reference`,
      `${id} artifact path must remain beneath the game root.`);
    return resolveArtifact(fallback);
  }
  return resolved;
}

function successfulCheck(check) {
  return Boolean(check) && check.status === 'PASS' &&
    Number.isInteger(check.exitCode) && check.exitCode === 0 &&
    Number.isInteger(check.passed) && check.passed > 0 &&
    nonNegativeInteger(check.failed) && check.failed === 0;
}

function successfulG1Check(check) {
  return Boolean(check) && check.status === 'PASS' &&
    Number.isInteger(check.exitCode) && check.exitCode === 0 &&
    Number.isInteger(check.passed) && check.passed > 0 &&
    nonNegativeInteger(check.failed) && check.failed === 0;
}

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function validateG1ResultCounts(run, checks, defects) {
  const fields = ['checksPassed', 'checksFailed', 'assertionsPassed', 'assertionsFailed'];
  const counts = run.resultCounts;
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
    blocker(defects, 'g1-result-counts-missing', 'District G1 resultCounts is required.');
    return;
  }
  const missing = fields.filter(field => !Object.prototype.hasOwnProperty.call(counts, field));
  if (missing.length > 0) {
    blocker(defects, 'g1-result-counts-incomplete',
      `District G1 resultCounts is missing: ${missing.join(', ')}`);
    return;
  }
  const invalid = fields.filter(field => !nonNegativeInteger(counts[field]));
  if (invalid.length > 0) {
    blocker(defects, 'g1-result-counts-invalid',
      `District G1 resultCounts must contain non-negative integers: ${invalid.join(', ')}`);
    return;
  }

  const invalidCheckCounts = checks.filter(check =>
    !check || !nonNegativeInteger(check.passed) || !nonNegativeInteger(check.failed));
  if (invalidCheckCounts.length > 0) {
    blocker(defects, 'g1-check-counts-invalid',
      'Every District G1 check must contain non-negative integer passed/failed counts.');
    return;
  }

  const reconciled = {
    checksPassed: checks.filter(successfulG1Check).length,
    checksFailed: checks.filter(check => !successfulG1Check(check)).length,
    assertionsPassed: checks.reduce((total, check) => total + check.passed, 0),
    assertionsFailed: checks.reduce((total, check) => total + check.failed, 0)
  };
  const mismatched = fields.filter(field => counts[field] !== reconciled[field]);
  if (counts.checksFailed !== 0 || counts.assertionsFailed !== 0) {
    blocker(defects, 'g1-reported-failures',
      'District G1 resultCounts reports failed checks or assertions.');
  }
  if (mismatched.length > 0 || counts.checksPassed !== G1_REQUIRED_CHECKS.length) {
    blocker(defects, 'g1-result-counts-mismatch',
      'District G1 resultCounts does not reconcile with the required checks and assertions.');
  }
}

function extractPbtEvidence(logText) {
  const entries = [];
  const lines = String(logText || '').split(/\r?\n/);
  for (const line of lines) {
    const seed = line.match(/seed=(\d+)/i);
    const propertyMatch = line.match(/Property\s+(\d+)(?::\s*([^\n(]+))?/i);
    if (!seed || !propertyMatch) continue;
    const title = propertyMatch[2] && propertyMatch[2].trim();
    const property = `Property ${propertyMatch[1]}${title ? `: ${title}` : ''}`;
    const counterexample = line.match(/counterexample=([^\n]+?)(?:\)\.|\.\s|$)/i);
    entries.push({
      property,
      seed: Number(seed[1]),
      counterexample: counterexample ? counterexample[1].trim() : null
    });
  }
  return entries.filter((entry, index, all) =>
    all.findIndex(candidate => JSON.stringify(candidate) === JSON.stringify(entry)) === index);
}

function inspectCapabilities(checks, definitions = G0_CAPABILITIES) {
  const byName = new Map(checks.map(check => [check.name, check]));
  const logs = new Map();
  for (const [name, check] of byName) {
    const logPath = check.log && resolveArtifact(check.log);
    logs.set(name, logPath && fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '');
  }
  const coverage = {};
  for (const [capability, assertions] of Object.entries(definitions)) {
    const evidence = assertions.map(([checkName, assertion]) => ({
      check: checkName,
      assertion,
      found: successfulCheck(byName.get(checkName)) && logs.get(checkName).includes(`✓ ${assertion}`)
    }));
    coverage[capability] = {
      status: evidence.every(item => item.found) ? 'PASS' : 'FAIL',
      evidence
    };
  }
  return coverage;
}

function baselineTestResults(baseline) {
  return (baseline.checks || []).map(check => ({
    name: check.name,
    status: successfulCheck(check) ? 'PASS' : 'FAIL',
    command: check.command,
    assertionsPassed: Number(check.passed || 0),
    assertionsFailed: Number(check.failed || 0),
    log: check.log || null
  }));
}

function aggregateG0Evidence(baseline, options = {}) {
  const baselinePath = path.resolve(options.baselinePath || path.join(
    GAME_ROOT, 'gate-evidence', 'foundation-baseline.json'));
  const checks = baseline.checks || [];
  const coverage = inspectCapabilities(checks, options.capabilityDefinitions || G0_CAPABILITIES);
  const defects = Array.isArray(baseline.defects) ? baseline.defects.slice() : [];
  validateG0Baseline(baseline, checks, defects);
  for (const [capability, result] of Object.entries(coverage)) {
    if (result.status === 'FAIL') {
      defects.push({
        id: `g0-evidence-${capability}`,
        severity: 'BLOCKER',
        summary: `G0 capability evidence is incomplete: ${capability}`
      });
    }
  }

  const requiredArtifactPaths = {
    baseline: baselinePath,
    nodeLog: resolveArtifact('gate-evidence/logs/foundation-node.log'),
    browserLog: resolveArtifact('gate-evidence/logs/foundation-browser.log'),
    mobileViewport: resolveArtifact('test/screenshots/viewport_360x640.png'),
    tabletViewport: resolveArtifact('test/screenshots/viewport_768x1024.png'),
    desktopViewport: resolveArtifact('test/screenshots/viewport_1366x768.png')
  };
  const requiredArtifacts = Object.keys(requiredArtifactPaths);
  const artifacts = requiredArtifacts.filter(id => fs.existsSync(requiredArtifactPaths[id]));
  const pbtEvidence = checks.flatMap(check => {
    const logPath = check.log && resolveArtifact(check.log);
    return logPath && fs.existsSync(logPath)
      ? extractPbtEvidence(fs.readFileSync(logPath, 'utf8'))
      : [];
  });

  return {
    gate: 'G0-coverage',
    milestone: 'Foundation',
    executedAt: baseline.executedAt,
    commands: checks.map(check => ({
      command: check.command,
      workingDirectory: check.workingDirectory || 'nsfw-game',
      exitCode: check.exitCode
    })),
    environment: baseline.environment || {},
    testResults: baselineTestResults(baseline),
    pbt: pbtEvidence,
    defects,
    requiredArtifacts,
    artifacts,
    artifactPaths: Object.fromEntries(Object.entries(requiredArtifactPaths).map(
      ([id, artifactPath]) => [id, relativeArtifact(artifactPath)])),
    capabilityCoverage: coverage
  };
}

function blocker(defects, id, summary) {
  defects.push({ id, severity: 'BLOCKER', summary });
}

function validateG0Baseline(baseline, checks, defects) {
  if (baseline.decision !== 'PASS') {
    blocker(defects, 'g0-baseline-decision', 'Foundation baseline evidence is not PASS.');
  }
  const checksByName = new Map();
  for (const check of checks) {
    if (!check || typeof check.name !== 'string' || checksByName.has(check.name)) {
      blocker(defects, 'g0-baseline-check-set-invalid',
        'Foundation baseline checks must be uniquely named objects.');
      continue;
    }
    checksByName.set(check.name, check);
    if (!successfulCheck(check)) {
      blocker(defects, `g0-baseline-failed-check-${check.name}`,
        `Foundation baseline check did not report a typed literal PASS: ${check.name}`);
    }
  }
  for (const name of G0_BASELINE_CHECKS) {
    if (!checksByName.has(name)) {
      blocker(defects, `g0-baseline-missing-check-${name}`,
        `Required Foundation baseline check is missing: ${name}`);
    }
  }

  const counts = baseline.resultCounts;
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
    blocker(defects, 'g0-baseline-result-counts-missing',
      'Foundation baseline resultCounts is required.');
    return;
  }
  const fields = Object.values(G0_BASELINE_RESULT_FIELDS).flat();
  const missing = fields.filter(field => !Object.prototype.hasOwnProperty.call(counts, field));
  if (missing.length > 0) {
    blocker(defects, 'g0-baseline-result-counts-incomplete',
      `Foundation baseline resultCounts is missing: ${missing.join(', ')}`);
    return;
  }
  const invalid = fields.filter(field => !nonNegativeInteger(counts[field]));
  if (invalid.length > 0) {
    blocker(defects, 'g0-baseline-result-counts-invalid',
      `Foundation baseline resultCounts must contain non-negative integers: ${invalid.join(', ')}`);
    return;
  }
  const mismatched = [];
  for (const [name, [passedField, failedField]] of Object.entries(G0_BASELINE_RESULT_FIELDS)) {
    const check = checksByName.get(name);
    if (!check || counts[passedField] !== check.passed || counts[failedField] !== check.failed) {
      mismatched.push(name);
    }
  }
  if (mismatched.length > 0) {
    blocker(defects, 'g0-baseline-result-counts-mismatch',
      `Foundation baseline resultCounts does not reconcile: ${mismatched.join(', ')}`);
  }
}

function digestFileEntries(entries) {
  const digest = crypto.createHash('sha256');
  const files = [...entries.keys()].sort();
  for (const relative of files) {
    digest.update(`F\0${relative}\0`, 'utf8');
    digest.update(entries.get(relative));
    digest.update('\0', 'utf8');
  }
  return { treeSha256: digest.digest('hex'), files };
}

function deterministicTreeDigest(rootPath) {
  const entries = new Map();
  function visit(directory, prefix = '') {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      const fullPath = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) throw new Error(`symbolic link is not allowed: ${relative}`);
      if (entry.isDirectory()) {
        visit(fullPath, relative);
      } else if (entry.isFile()) {
        entries.set(relative, fs.readFileSync(fullPath));
      } else {
        throw new Error(`unsupported tree entry: ${relative}`);
      }
    }
  }
  visit(rootPath);
  return digestFileEntries(entries);
}

function zipTreeDigest(archivePath) {
  const archive = fs.readFileSync(archivePath);
  const eocdSignature = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const minimumEocd = 22;
  const searchStart = Math.max(0, archive.length - 65557);
  const eocdOffset = archive.lastIndexOf(eocdSignature);
  if (eocdOffset < searchStart || eocdOffset + minimumEocd > archive.length) {
    throw new Error('ZIP end-of-central-directory record is missing');
  }
  if (archive.readUInt16LE(eocdOffset + 4) !== 0 || archive.readUInt16LE(eocdOffset + 6) !== 0) {
    throw new Error('multi-disk ZIP archives are not supported');
  }
  const entryCount = archive.readUInt16LE(eocdOffset + 10);
  const centralSize = archive.readUInt32LE(eocdOffset + 12);
  const centralOffset = archive.readUInt32LE(eocdOffset + 16);
  if (entryCount === 0 || centralOffset + centralSize > eocdOffset) {
    throw new Error('ZIP central directory is empty or out of bounds');
  }

  const entries = new Map();
  let cursor = centralOffset;
  for (let index = 0; index < entryCount; index++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('ZIP central directory entry is invalid');
    }
    const flags = archive.readUInt16LE(cursor + 8);
    const method = archive.readUInt16LE(cursor + 10);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLength = archive.readUInt16LE(cursor + 28);
    const extraLength = archive.readUInt16LE(cursor + 30);
    const commentLength = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const entryEnd = cursor + 46 + nameLength + extraLength + commentLength;
    if (entryEnd > archive.length || flags & 0x1) throw new Error('ZIP entry is truncated or encrypted');
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLength).toString('utf8');
    cursor = entryEnd;
    if (name.endsWith('/')) continue;
    const normalized = name.replaceAll('\\', '/');
    if (!normalized || normalized.startsWith('/') || normalized.split('/').includes('..') ||
        normalized !== name || entries.has(normalized)) {
      throw new Error(`ZIP entry path is unsafe or duplicated: ${name}`);
    }
    if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`ZIP local entry is invalid: ${name}`);
    }
    const localNameLength = archive.readUInt16LE(localOffset + 26);
    const localExtraLength = archive.readUInt16LE(localOffset + 28);
    const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
    if (dataOffset + compressedSize > archive.length) throw new Error(`ZIP entry is truncated: ${name}`);
    const compressed = archive.subarray(dataOffset, dataOffset + compressedSize);
    let content;
    if (method === 0) content = Buffer.from(compressed);
    else if (method === 8) content = zlib.inflateRawSync(compressed);
    else throw new Error(`ZIP compression method is unsupported: ${method}`);
    if (content.length !== uncompressedSize) throw new Error(`ZIP entry size differs: ${name}`);
    entries.set(normalized, content);
  }
  if (cursor !== centralOffset + centralSize) throw new Error('ZIP central directory size differs');
  return digestFileEntries(entries);
}

function readArtifactReport(id, filePath, defects) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    blocker(defects, `g0-artifact-${id}-invalid`, `${id} is missing or is not a file.`);
    return null;
  }
  try {
    const report = readJson(filePath);
    if (!report || typeof report !== 'object' || Array.isArray(report)) throw new Error('not an object');
    return report;
  } catch (error) {
    blocker(defects, `g0-artifact-${id}-invalid`, `${id} is not valid JSON: ${error.message}`);
    return null;
  }
}

function validateAssetReport(id, report, contentRoot, defects) {
  if (!report) return null;
  const fields = ['scannedFiles', 'referencedAssets', 'missingPaths', 'unsafeReferences'];
  const arrays = ['scannedFiles', 'references', 'missingPaths', 'unsafeReferences'];
  const counts = report.counts;
  const validArrays = arrays.every(field => Array.isArray(report[field]));
  const validCounts = counts && typeof counts === 'object' && !Array.isArray(counts) &&
    fields.every(field => nonNegativeInteger(counts[field]));
  const safeScannedFiles = validArrays && report.scannedFiles.every(relative =>
    typeof relative === 'string' && relative.length > 0 && !path.isAbsolute(relative) &&
    !relative.replaceAll('\\', '/').split('/').includes('..'));
  const reconciled = validArrays && validCounts &&
    counts.scannedFiles === report.scannedFiles.length &&
    counts.referencedAssets === report.references.length &&
    counts.missingPaths === report.missingPaths.length &&
    counts.unsafeReferences === report.unsafeReferences.length;
  const filesExist = safeScannedFiles && report.scannedFiles.every(relative =>
    fs.existsSync(path.resolve(contentRoot, relative)) &&
    fs.statSync(path.resolve(contentRoot, relative)).isFile());
  if (report.status !== 'PASS' || !validArrays || !validCounts || !safeScannedFiles ||
      !reconciled || !filesExist || counts.scannedFiles === 0 || counts.referencedAssets === 0 ||
      counts.missingPaths !== 0 || counts.unsafeReferences !== 0) {
    blocker(defects, `g0-artifact-${id}-invalid`,
      `${id} content/status/counts do not describe a complete PASS.`);
    return null;
  }
  return { referencedAssets: counts.referencedAssets };
}

function validateBrowserReport(id, report, defects) {
  if (!report) return null;
  const fields = [
    'assertionsPassed', 'assertionsFailed', 'requestsCaptured', 'responsesCaptured',
    'networkRequestsBlocked', 'missingPaths', 'outsideRootPaths', 'javascriptErrors'
  ];
  const counts = report.counts;
  const validArrays = Array.isArray(report.assertions) && Array.isArray(report.requests) &&
    Array.isArray(report.responses);
  const validCounts = counts && typeof counts === 'object' && !Array.isArray(counts) &&
    fields.every(field => nonNegativeInteger(counts[field]));
  const passed = validArrays ? report.assertions.filter(assertion => assertion && assertion.passed === true).length : 0;
  const failed = validArrays ? report.assertions.filter(assertion => !assertion || assertion.passed !== true).length : 0;
  const reconciled = validArrays && validCounts && counts.assertionsPassed === passed &&
    counts.assertionsFailed === failed && counts.requestsCaptured === report.requests.length &&
    counts.responsesCaptured === report.responses.length;
  if (report.status !== 'PASS' || !reconciled || counts.assertionsPassed === 0 ||
      counts.requestsCaptured === 0 || counts.responsesCaptured === 0 ||
      counts.assertionsFailed !== 0 || counts.missingPaths !== 0 ||
      counts.outsideRootPaths !== 0 || counts.javascriptErrors !== 0 ||
      report.responses.some(response => !response || !Number.isInteger(response.status) || response.status >= 400)) {
    blocker(defects, `g0-artifact-${id}-invalid`,
      `${id} content/status/counts do not describe a complete PASS.`);
    return null;
  }
  return {
    requestsCaptured: counts.requestsCaptured,
    networkRequestsBlocked: counts.networkRequestsBlocked
  };
}

function validateG0Artifacts(artifactPaths, defects) {
  const bindings = {};
  const metrics = {};
  const archivePath = artifactPaths.standaloneArchive;
  let archiveTree = null;
  if (!fs.existsSync(archivePath) || !fs.statSync(archivePath).isFile()) {
    blocker(defects, 'g0-artifact-standaloneArchive-invalid',
      'Standalone ZIP is missing or is not a file.');
  } else {
    try {
      archiveTree = zipTreeDigest(archivePath);
      bindings.standaloneArchive = {
        path: relativeArtifact(archivePath),
        sha256: sha256File(archivePath),
        treeSha256: archiveTree.treeSha256,
        files: archiveTree.files.length
      };
    } catch (error) {
      blocker(defects, 'g0-artifact-standaloneArchive-invalid', error.message);
    }
  }

  const extractedPath = artifactPaths.extractedPackage;
  let extractedTree = null;
  if (!fs.existsSync(extractedPath) || !fs.statSync(extractedPath).isDirectory()) {
    blocker(defects, 'g0-artifact-extractedPackage-invalid',
      'Extracted package is missing or is not a directory.');
  } else {
    try {
      extractedTree = deterministicTreeDigest(extractedPath);
      const required = [
        'index.html', 'script/startup_audit.js',
        'vendor/jquery.min.js', 'vendor/jquery.color-2.1.2.min.js'
      ];
      if (!required.every(relative => extractedTree.files.includes(relative))) {
        blocker(defects, 'g0-artifact-extractedPackage-invalid',
          'Extracted package is missing required runtime content.');
      }
      bindings.extractedPackage = {
        path: relativeArtifact(extractedPath), treeSha256: extractedTree.treeSha256,
        files: extractedTree.files.length
      };
    } catch (error) {
      blocker(defects, 'g0-artifact-extractedPackage-invalid', error.message);
    }
  }
  if (archiveTree && extractedTree &&
      (archiveTree.treeSha256 !== extractedTree.treeSha256 ||
       archiveTree.files.length !== extractedTree.files.length)) {
    blocker(defects, 'g0-artifact-package-content-mismatch',
      'Standalone ZIP content does not match the deterministically digested extracted tree.');
  }

  const reportDefinitions = [
    ['sourceAssetReport', 'asset', GAME_ROOT],
    ['packageAssetReport', 'asset', extractedPath],
    ['sourceBrowserReport', 'browser', null],
    ['packageBrowserReport', 'browser', null]
  ];
  for (const [id, kind, contentRoot] of reportDefinitions) {
    const reportPath = artifactPaths[id];
    const report = readArtifactReport(id, reportPath, defects);
    if (fs.existsSync(reportPath) && fs.statSync(reportPath).isFile()) {
      bindings[id] = { path: relativeArtifact(reportPath), sha256: sha256File(reportPath) };
    }
    const result = kind === 'asset'
      ? validateAssetReport(id, report, contentRoot, defects)
      : validateBrowserReport(id, report, defects);
    if (result) Object.assign(metrics, { [id]: result });
  }
  return { bindings, metrics };
}

function propertyNumber(entry) {
  const match = String(entry && entry.property || '').match(/^Property\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}

function postArchiveTestResults(postArchive) {
  return (postArchive.checks || []).map(check => ({
    name: `post-archive:${check.name}`,
    status: successfulCheck(check) ? 'PASS' : 'FAIL',
    command: check.command,
    assertionsPassed: Number(check.passed || 0),
    assertionsFailed: Number(check.failed || 0),
    log: check.log || null
  }));
}

function aggregateFinalG0Evidence(baseline, postArchive, rollback, options = {}) {
  const baselinePath = path.resolve(options.baselinePath || path.join(
    GAME_ROOT, 'gate-evidence', 'foundation-baseline.json'));
  const postArchivePath = path.resolve(options.postArchivePath || path.join(
    GAME_ROOT, 'gate-evidence', 'post-archive-standalone.json'));
  const rollbackPath = path.resolve(options.rollbackPath || path.join(
    GAME_ROOT, 'gate-evidence', 'archive-rollback.json'));
  const inventoryPath = path.resolve(options.inventoryPath || path.join(
    GAME_ROOT, 'tools', 'dependency-inventory.json'));
  const coverage = aggregateG0Evidence(baseline, {
    baselinePath,
    capabilityDefinitions: options.capabilityDefinitions || G0_CAPABILITIES
  });
  const defects = coverage.defects.slice();
  const checksByName = new Map((postArchive.checks || []).map(check => [check.name, check]));
  const artifactReferences = postArchive.artifacts || {};
  const generatedArtifactPaths = options.postArtifactPaths || {
    standaloneArchive: resolveG0ArtifactReference(
      artifactReferences.archive || 'dist/pre-archive-standalone.zip',
      'dist/pre-archive-standalone.zip', defects, 'standaloneArchive'),
    extractedPackage: resolveG0ArtifactReference(
      artifactReferences.extractedPackage || 'dist/pre-archive-extracted',
      'dist/pre-archive-extracted', defects, 'extractedPackage'),
    sourceAssetReport: resolveG0ArtifactReference(
      artifactReferences.sourceAssetReport || 'gate-evidence/source-assets.json',
      'gate-evidence/source-assets.json', defects, 'sourceAssetReport'),
    packageAssetReport: resolveG0ArtifactReference(
      artifactReferences.packageAssetReport || 'gate-evidence/package-assets.json',
      'gate-evidence/package-assets.json', defects, 'packageAssetReport'),
    sourceBrowserReport: resolveG0ArtifactReference(
      artifactReferences.sourceBrowserReport || 'gate-evidence/source-browser.json',
      'gate-evidence/source-browser.json', defects, 'sourceBrowserReport'),
    packageBrowserReport: resolveG0ArtifactReference(
      artifactReferences.packageBrowserReport || 'gate-evidence/package-browser.json',
      'gate-evidence/package-browser.json', defects, 'packageBrowserReport')
  };
  const artifactValidation = validateG0Artifacts(generatedArtifactPaths, defects);

  for (const name of G0_POST_ARCHIVE_CHECKS) {
    if (!checksByName.has(name)) {
      blocker(defects, `g0-missing-check-${name}`, `Required post-archive G0 check is missing: ${name}`);
    } else if (!successfulCheck(checksByName.get(name))) {
      blocker(defects, `g0-failed-check-${name}`, `Required post-archive G0 check did not pass: ${name}`);
    }
  }
  if (postArchive.decision !== 'PASS') {
    blocker(defects, 'g0-post-archive-decision', 'Post-archive standalone evidence is not PASS.');
  }
  if (postArchive.phase !== 'post-archive' || postArchive.archiveAllowed !== false) {
    blocker(defects, 'g0-post-archive-phase', 'Post-archive evidence phase/authorization is invalid.');
  }
  if ((postArchive.missingPaths || []).length > 0) {
    blocker(defects, 'g0-post-archive-missing-paths', 'Post-archive evidence reports missing paths.');
  }
  const postCounts = postArchive.resultCounts;
  if (!postCounts || typeof postCounts !== 'object' || Array.isArray(postCounts)) {
    blocker(defects, 'g0-post-archive-result-counts-missing',
      'Post-archive resultCounts is required.');
  } else {
    const missingCountFields = G0_POST_RESULT_FIELDS.filter(
      field => !Object.prototype.hasOwnProperty.call(postCounts, field));
    const invalidCountFields = G0_POST_RESULT_FIELDS.filter(
      field => Object.prototype.hasOwnProperty.call(postCounts, field) &&
        !nonNegativeInteger(postCounts[field]));
    if (missingCountFields.length > 0) {
      blocker(defects, 'g0-post-archive-result-counts-incomplete',
        `Post-archive resultCounts is missing: ${missingCountFields.join(', ')}`);
    }
    if (invalidCountFields.length > 0) {
      blocker(defects, 'g0-post-archive-result-counts-invalid',
        `Post-archive resultCounts must contain non-negative integers: ${invalidCountFields.join(', ')}`);
    }
    if (missingCountFields.length === 0 && invalidCountFields.length === 0) {
      const postChecks = postArchive.checks || [];
      const invalidCheckCounts = postChecks.filter(check =>
        !check || !nonNegativeInteger(check.passed) || !nonNegativeInteger(check.failed));
      if (invalidCheckCounts.length > 0) {
        blocker(defects, 'g0-post-archive-check-counts-invalid',
          'Every post-archive G0 check must contain non-negative integer passed/failed counts.');
      } else {
        const packageContent = checksByName.get('package-content') || {};
        const metrics = artifactValidation.metrics;
        const reconciledPostCounts = {
          checksPassed: postChecks.filter(successfulCheck).length,
          checksFailed: postChecks.filter(check => !successfulCheck(check)).length,
          assertionsPassed: postChecks.reduce((total, check) => total + check.passed, 0),
          assertionsFailed: postChecks.reduce((total, check) => total + check.failed, 0),
          sourceAssetsReferenced: metrics.sourceAssetReport && metrics.sourceAssetReport.referencedAssets,
          packageAssetsReferenced: metrics.packageAssetReport && metrics.packageAssetReport.referencedAssets,
          sourceRequestsCaptured: metrics.sourceBrowserReport && metrics.sourceBrowserReport.requestsCaptured,
          packageRequestsCaptured: metrics.packageBrowserReport && metrics.packageBrowserReport.requestsCaptured,
          networkRequestsBlocked: metrics.sourceBrowserReport && metrics.packageBrowserReport &&
            metrics.sourceBrowserReport.networkRequestsBlocked +
              metrics.packageBrowserReport.networkRequestsBlocked,
          packageFiles: packageContent.archiveEntries
        };
        if (G0_POST_RESULT_FIELDS.some(field => postCounts[field] !== reconciledPostCounts[field]) ||
            postCounts.checksPassed !== G0_POST_ARCHIVE_CHECKS.length ||
            postChecks.length !== G0_POST_ARCHIVE_CHECKS.length) {
          blocker(defects, 'g0-post-archive-result-counts-mismatch',
            'Post-archive resultCounts does not reconcile with all required checks, assertions, and artifacts.');
        }
      }
    }
    if (postCounts.checksFailed !== 0 || postCounts.assertionsFailed !== 0) {
      blocker(defects, 'g0-post-archive-failures',
        'Post-archive evidence reports failed checks or assertions.');
    }
  }
  const legacyBefore = postArchive.legacyState && postArchive.legacyState.before;
  const legacyAfter = postArchive.legacyState && postArchive.legacyState.after;
  if (!legacyBefore || !legacyAfter || legacyBefore.exists !== true || legacyAfter.exists !== true ||
      legacyBefore.entries !== legacyAfter.entries || legacyBefore.digest !== legacyAfter.digest) {
    blocker(defects, 'g0-legacy-invariant', '_legacy is absent or changed during post-archive validation.');
  }

  const rollbackPass = rollback.decision === 'ARCHIVED' &&
    rollback.archiveResult === 'PASS' &&
    rollback.rollbackResult === 'VERIFIED_NOT_EXECUTED' &&
    rollback.gateDecisions && rollback.gateDecisions.preArchive === 'PASS' &&
    rollback.gateDecisions.postArchive === 'PASS' &&
    rollback.rollbackVerification && rollback.rollbackVerification.status === 'PASS' &&
    Array.isArray(rollback.errors) && rollback.errors.length === 0 &&
    Array.isArray(rollback.moves) && rollback.moves.length === 16 &&
    rollback.moves.every(move => move.archiveResult === 'MOVED');
  if (!rollbackPass) {
    blocker(defects, 'g0-rollback-verification', 'Archive/rollback record is not a verified, reversible PASS.');
  }

  if (!fs.existsSync(postArchivePath) || !rollback.postArchiveEvidence ||
      rollback.postArchiveEvidence.sha256 !== sha256File(postArchivePath)) {
    blocker(defects, 'g0-post-archive-binding', 'Rollback record is not hash-bound to current post-archive evidence.');
  }
  const historicalManifestBinding = rollback.archiveManifest;
  if (!rollback.manifest || !historicalManifestBinding ||
      typeof rollback.manifest.sha256 !== 'string' ||
      historicalManifestBinding.sha256 !== rollback.manifest.sha256) {
    blocker(defects, 'g0-archive-manifest-binding',
      'Rollback record did not preserve matching historical manifest bindings.');
  }
  const currentManifestBinding = rollback.currentManifest;
  if (!fs.existsSync(inventoryPath) || !currentManifestBinding ||
      currentManifestBinding.validationStatus !== 'PASS' ||
      currentManifestBinding.sha256 !== sha256File(inventoryPath)) {
    blocker(defects, 'g0-manifest-binding',
      'Rollback record is not hash-bound to the current validated dependency inventory.');
  }
  if (!postArchive.archiveApproval || !rollback.approvedMoveListSha256 ||
      postArchive.archiveApproval.moveListSha256 !== rollback.approvedMoveListSha256) {
    blocker(defects, 'g0-move-list-binding', 'Post-archive evidence and rollback record disagree on the move list.');
  }

  const pbtByProperty = new Map();
  for (const entry of coverage.pbt) {
    const number = propertyNumber(entry);
    if (number !== null && !pbtByProperty.has(number)) pbtByProperty.set(number, entry);
  }
  for (const number of G0_REQUIRED_PROPERTIES) {
    if (!pbtByProperty.has(number)) {
      blocker(defects, `g0-missing-property-${number}`, `Required Property ${number} seed evidence is missing.`);
    }
  }
  const pbt = G0_REQUIRED_PROPERTIES.filter(number => pbtByProperty.has(number)).map(
    number => pbtByProperty.get(number));

  const baselineChecks = new Map((baseline.checks || []).map(check => [check.name, check]));
  if (Number(baselineChecks.get('node') && baselineChecks.get('node').passed || 0) < 291) {
    blocker(defects, 'g0-node-floor', 'Node assertion floor of 291 was not met.');
  }
  if (Number(baselineChecks.get('browser') && baselineChecks.get('browser').passed || 0) < 46) {
    blocker(defects, 'g0-browser-floor', 'Browser assertion floor of 46 was not met.');
  }

  const postArtifactPaths = {
    postArchiveEvidence: postArchivePath,
    archiveRollback: rollbackPath,
    dependencyInventory: inventoryPath,
    ...generatedArtifactPaths
  };
  const requiredArtifacts = [...coverage.requiredArtifacts, ...Object.keys(postArtifactPaths)];
  const artifacts = [
    ...coverage.artifacts,
    ...Object.keys(postArtifactPaths).filter(id => fs.existsSync(postArtifactPaths[id]))
  ];
  const artifactPaths = {
    ...coverage.artifactPaths,
    ...Object.fromEntries(Object.entries(postArtifactPaths).map(
      ([id, artifactPath]) => [id, relativeArtifact(artifactPath)]))
  };
  const rollbackTest = {
    name: 'archive-rollback-validation',
    status: rollbackPass ? 'PASS' : 'FAIL',
    command: '.venv\\Scripts\\python.exe tools\\manifest_archiver.py validate-post-archive',
    assertionsPassed: rollbackPass ? 1 : 0,
    assertionsFailed: rollbackPass ? 0 : 1,
    log: null
  };
  const postCommands = (postArchive.checks || []).map(check => ({
    command: check.command,
    workingDirectory: 'nsfw-game',
    exitCode: check.exitCode
  }));
  const testResults = [
    ...coverage.testResults,
    ...postArchiveTestResults(postArchive),
    rollbackTest
  ];
  const reconciledResultCounts = {
    checksPassed: testResults.filter(result => result.status === 'PASS').length,
    checksFailed: testResults.filter(result => result.status !== 'PASS').length,
    assertionsPassed: testResults.reduce(
      (total, result) => total + Number(result.assertionsPassed || 0), 0),
    assertionsFailed: testResults.reduce(
      (total, result) => total + Number(result.assertionsFailed || 0), 0)
  };

  return {
    gate: 'G0',
    milestone: 'Foundation',
    requirements: G0_REQUIREMENTS,
    executedAt: postArchive.executedAt || baseline.executedAt,
    commands: [
      ...coverage.commands,
      ...postCommands,
      { command: rollbackTest.command, workingDirectory: 'nsfw-game', exitCode: rollbackPass ? 0 : 1 },
      { command: 'node tools/quality_gate_runner.js record-g0', workingDirectory: 'nsfw-game', exitCode: 0 }
    ],
    environment: {
      ...(baseline.environment || {}),
      postArchive: postArchive.environment || {},
      repositoryRoot: REPOSITORY_ROOT
    },
    testResults,
    pbt,
    defects: [...defects, ...(Array.isArray(postArchive.defects) ? postArchive.defects : [])],
    requiredArtifacts,
    artifacts,
    artifactPaths,
    artifactBindings: artifactValidation.bindings,
    capabilityCoverage: coverage.capabilityCoverage,
    missingPaths: postArchive.missingPaths || [],
    sourceEvidence: {
      foundationBaseline: relativeArtifact(baselinePath),
      postArchiveStandalone: relativeArtifact(postArchivePath),
      archiveRollback: relativeArtifact(rollbackPath),
      postArchiveDecision: postArchive.decision,
      archiveDecision: rollback.decision,
      rollbackResult: rollback.rollbackResult,
      rollbackVerification: rollback.rollbackVerification && rollback.rollbackVerification.status,
      archiveManifestSha256: historicalManifestBinding && historicalManifestBinding.sha256,
      currentManifestSha256: currentManifestBinding && currentManifestBinding.sha256
    },
    resultCounts: {
      ...reconciledResultCounts,
      baselineAssertionsPassed: coverage.testResults.reduce(
        (total, result) => total + Number(result.assertionsPassed || 0), 0),
      postArchiveChecksPassed: Number(postArchive.resultCounts && postArchive.resultCounts.checksPassed || 0),
      postArchiveChecksFailed: Number(postArchive.resultCounts && postArchive.resultCounts.checksFailed || 0),
      postArchiveAssertionsPassed: Number(postArchive.resultCounts && postArchive.resultCounts.assertionsPassed || 0),
      postArchiveAssertionsFailed: Number(postArchive.resultCounts && postArchive.resultCounts.assertionsFailed || 0)
    }
  };
}

function aggregateG1Evidence(run, options = {}) {
  const runPath = path.resolve(options.runPath || path.join(
    GAME_ROOT, 'gate-evidence', 'district-g1-run.json'));
  const checks = Array.isArray(run.checks) ? run.checks : [];
  const checksByName = new Map(checks.map(check => [check.name, check]));
  const defects = Array.isArray(run.defects) ? run.defects.slice() : [];
  const g0Evidence = options.g0Evidence || (run.prerequisiteGates && run.prerequisiteGates.G0);

  const g0Pass = g0Evidence && g0Evidence.decision === 'PASS' &&
    Number(g0Evidence.assertionCounts && g0Evidence.assertionCounts.failed || 0) === 0 &&
    Array.isArray(g0Evidence.blockerDefects) && g0Evidence.blockerDefects.length === 0 &&
    Array.isArray(g0Evidence.missingArtifacts) && g0Evidence.missingArtifacts.length === 0 &&
    g0Evidence.nextMilestoneLock && g0Evidence.nextMilestoneLock.locked === false;
  if (!g0Pass) {
    blocker(defects, 'g1-g0-prerequisite', 'G0 must be an auditable PASS with District unlocked before G1 can pass.');
  }
  if (run.decision !== 'PASS') {
    blocker(defects, 'g1-run-decision', 'District G1 run did not report PASS.');
  }

  for (const name of G1_REQUIRED_CHECKS) {
    if (!checksByName.has(name)) {
      blocker(defects, `g1-missing-check-${name}`, `Required G1 check is missing: ${name}`);
    } else if (!successfulG1Check(checksByName.get(name))) {
      blocker(defects, `g1-failed-check-${name}`, `Required G1 check did not pass: ${name}`);
    }
  }
  if ((run.missingPaths || []).length > 0) {
    blocker(defects, 'g1-missing-paths', 'District G1 run reports missing required paths.');
  }
  validateG1ResultCounts(run, checks, defects);

  const capabilityCoverage = inspectCapabilities(checks, options.capabilityDefinitions || G1_CAPABILITIES);
  for (const [capability, result] of Object.entries(capabilityCoverage)) {
    if (result.status === 'FAIL') {
      blocker(defects, `g1-evidence-${capability}`, `G1 capability evidence is incomplete: ${capability}`);
    }
  }

  const pbtByProperty = new Map();
  for (const check of checks) {
    const logPath = check.log && resolveArtifact(check.log);
    if (!logPath || !fs.existsSync(logPath)) continue;
    for (const entry of extractPbtEvidence(fs.readFileSync(logPath, 'utf8'))) {
      const number = propertyNumber(entry);
      if (number !== null && !pbtByProperty.has(number)) pbtByProperty.set(number, entry);
    }
  }
  for (const number of G1_REQUIRED_PROPERTIES) {
    const evidence = pbtByProperty.get(number);
    if (!evidence) {
      blocker(defects, `g1-missing-property-${number}`, `Required Property ${number} seed evidence is missing.`);
    } else if (evidence.counterexample !== null) {
      blocker(defects, `g1-counterexample-property-${number}`, `Required Property ${number} reports a counterexample.`);
    }
  }
  const pbt = G1_REQUIRED_PROPERTIES.filter(number => pbtByProperty.has(number)).map(
    number => pbtByProperty.get(number));

  const checkArtifactIds = {
    node: 'nodeLog',
    'javascript-properties': 'javascriptPropertiesLog',
    'python-properties': 'pythonPropertiesLog',
    'gate-evaluator': 'gateEvaluatorLog',
    'python-tooling': 'pythonToolingLog',
    browser: 'browserLog',
    'package-inputs': 'packageInputsLog',
    'active-reference-audit': 'activeReferenceAuditLog'
  };
  const requiredArtifactPaths = {
    districtRun: runPath,
    ...Object.fromEntries(Object.entries(checkArtifactIds).map(([checkName, artifactId]) => {
      const check = checksByName.get(checkName);
      const defaultPath = `gate-evidence/logs/district-${checkName}.log`;
      return [artifactId, resolveArtifact(check && check.log || defaultPath)];
    })),
    districtMobileViewport: resolveArtifact('test/screenshots/district_360x640.png'),
    districtTabletViewport: resolveArtifact('test/screenshots/district_768x1024.png'),
    districtDesktopViewport: resolveArtifact('test/screenshots/district_1366x768.png'),
    ...(options.artifactPaths || {})
  };
  const requiredArtifacts = Object.keys(requiredArtifactPaths);
  const artifacts = requiredArtifacts.filter(id => fs.existsSync(requiredArtifactPaths[id]));
  const artifactPaths = Object.fromEntries(Object.entries(requiredArtifactPaths).map(
    ([id, artifactPath]) => [id, relativeArtifact(artifactPath)]));

  const testResults = G1_REQUIRED_CHECKS.map(name => {
    const check = checksByName.get(name);
    return {
      name,
      status: successfulG1Check(check) ? 'PASS' : 'FAIL',
      command: check && check.command || null,
      assertionsPassed: Number(check && check.passed || 0),
      assertionsFailed: check ? Number(check.failed || 0) : 1,
      log: check && check.log || null
    };
  });

  return {
    gate: 'G1',
    milestone: 'District',
    requirements: G1_REQUIREMENTS,
    executedAt: run.executedAt,
    commands: checks.map(check => ({
      command: check.command,
      workingDirectory: check.workingDirectory || 'nsfw-game',
      exitCode: check.exitCode
    })).concat({
      command: 'node tools/quality_gate_runner.js record-g1 --run gate-evidence/district-g1-run.json',
      workingDirectory: 'nsfw-game',
      exitCode: 0
    }),
    environment: run.environment || {},
    testResults,
    pbt,
    defects,
    requiredArtifacts,
    artifacts,
    artifactPaths,
    capabilityCoverage,
    missingPaths: run.missingPaths || [],
    sourceEvidence: {
      districtRun: relativeArtifact(runPath),
      g0Decision: g0Evidence && g0Evidence.decision || null,
      g0RecordedAt: g0Evidence && g0Evidence.recordedAt || null
    },
    resultCounts: run.resultCounts || {}
  };
}

const G2_REQUIREMENTS = [
  '2.3', '2.4', '2.5',
  '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '4.10',
  '5.1', '5.2', '5.3', '5.4', '5.5', '5.7', '5.8', '5.9',
  '12.1', '12.6', '12.10', '12.11', '12.12', '12.13', '12.14'
];
const G2_REQUIRED_CHECKS = [...G1_REQUIRED_CHECKS];
const G2_REQUIRED_PROPERTIES = [5, 7, 8, 9];
const G2_PROPERTY_SEEDS = {
  5: 50512004,
  7: 70512006,
  8: 80512005,
  9: 90512009
};
const G2_CAPABILITIES = {
  loadoutAndEmbarkation: [
    ['node', 'valid loadout reports exact weight, capacity, and no missing resources without mutation'],
    ['browser', 'public embark conserves every selected store item atomically'],
    ['browser', 'public embark receives the exact DOM loadout and deterministic World']
  ],
  recoverableMapAndRoute: [
    ['node', 'generated map has all six landmarks and a recoverable ordered progression route'],
    ['browser', 'seeded World has a passable orthogonal progression route'],
    ['browser', 'all prerequisite landmarks occur in progression order']
  ],
  movementVisibilityAndRejectedConsumption: [
    ['node', 'accepted orthogonal move consumes one wine, moves one cell, and reveals radius two'],
    ['browser', 'public movement advances exactly one orthogonal passable cell'],
    ['browser', 'movement reveals exactly the prior cells plus the Manhattan radius-2 neighborhood'],
    ['browser', 'rejected movement preserves State and save byte-for-byte']
  ],
  persistenceAndReload: [
    ['browser', 'reload exactly restores expedition and persistent World state'],
    ['browser', 'reload initializes exactly one World panel and tab']
  ],
  landmarkReturnAndDefeat: [
    ['node', 'safe refuge persists a return point and a cleared one-shot revisit outcome'],
    ['node', 'defeat never enters successful return processing and loses only expedition cargo'],
    ['browser', 'public movement reaches and #worldLandmark clears the safe refuge'],
    ['browser', 'cleared landmark DOM revisit reports no replay'],
    ['browser', 'public safe return transfers surviving carried items exactly once']
  ],
  migrationAndRecovery: [
    ['browser', 'current-v1 migrates through the runtime to schema 3'],
    ['browser', 'legacy-v0 migrates contiguously to schema 3'],
    ['browser', 'malformed World blocks writes with documented recovery choices']
  ],
  worldViewports: [
    ['browser', '360x640 measures panel dimensions and both-axis intersections for all public controls'],
    ['browser', '768x1024 measures panel dimensions and both-axis intersections for all public controls'],
    ['browser', '1366x768 measures panel dimensions and both-axis intersections for all public controls']
  ],
  saveMetrics: [
    ['browser', 'save remains below the 1 MiB import limit'],
    ['browser', 'serialize and parse timings contain 200 finite samples each']
  ],
  consoleAndRuntimeErrors: [
    ['browser', 'main G2 journey has zero console errors'],
    ['browser', 'main G2 journey has zero page errors'],
    ['browser', 'main G2 journey has zero failed requests'],
    ['browser', 'main G2 journey has zero HTTP errors'],
    ['browser', 'main G2 journey has zero external requests']
  ]
};

const G2_CHECK_ARTIFACT_IDS = {
  node: 'nodeLog',
  'javascript-properties': 'javascriptPropertiesLog',
  'python-properties': 'pythonPropertiesLog',
  'gate-evaluator': 'gateEvaluatorLog',
  'python-tooling': 'pythonToolingLog',
  browser: 'browserLog',
  'package-inputs': 'packageInputsLog',
  'active-reference-audit': 'activeReferenceAuditLog'
};

const G2_BROWSER_SEED = 'g2-browser-audit-v1';
const G2_GENERATOR_VERSION = 1;
const G2_EXECUTION_PROTOCOL = 'the-red-den/g2-parent-execution-v3';
const G2_PARENT_CONTEXT_ENV = 'RED_DEN_G2_PARENT_CONTEXT';
const G2_RUN_PATH = path.join(GAME_ROOT, 'gate-evidence', 'world-g2-run.json');
const PRIVATE_G2_RECORD_CAPABILITY = Object.freeze({ gate: 'G2' });

function quoteCommandPart(part) {
  return /[\s"]/u.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part;
}

function commandLine(command) {
  return command.map(quoteCommandPart).join(' ');
}

function canonicalG2Commands(root = GAME_ROOT) {
  const python = process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
  const toolingModules = fs.readdirSync(path.join(root, 'tools'))
    .filter(name => /^test_.*\.py$/u.test(name) && !/^test_property_.*\.py$/u.test(name))
    .sort()
    .map(name => path.basename(name, '.py'));
  const toolingRunner = [
    'import sys, unittest',
    'sys.path.insert(0, "tools")',
    `suite = unittest.defaultTestLoader.loadTestsFromNames(${JSON.stringify(toolingModules)})`,
    'result = unittest.TextTestRunner().run(suite)',
    'raise SystemExit(0 if result.wasSuccessful() else 1)'
  ].join('; ');
  const definitions = {
    node: [process.execPath, 'test/run.js'],
    'javascript-properties': [process.execPath, '--test', 'test/toolchain.test.js'],
    'python-properties': [python, '-m', 'unittest', 'discover', '-s', 'tools', '-p', 'test_property_*.py'],
    'gate-evaluator': [
      process.execPath, '--test', 'test/gate_evaluator.test.js', 'test/quality_gate_runner.test.js',
      'test/g1_runtime_bootstrap.test.js', 'test/world_gate_runner.test.js'
    ],
    'python-tooling': [python, '-c', toolingRunner],
    browser: [
      [python, 'test/verify_browser.py'],
      [python, 'test/verify_g2_browser.py']
    ],
    'package-inputs': [python, 'tools/package_builder.py', '--check'],
    'active-reference-audit': [python, 'tools/active_reference_audit.py']
  };
  return Object.fromEntries(Object.entries(definitions).map(([name, definition]) => [
    name,
    (Array.isArray(definition[0]) ? definition : [definition]).map(commandLine).join(' && ')
  ]));
}

const G2_CANONICAL_COMMANDS = Object.freeze(canonicalG2Commands());

function validateG2ResultCounts(run, checks, defects) {
  const fields = ['checksPassed', 'checksFailed', 'assertionsPassed', 'assertionsFailed'];
  const counts = run.resultCounts;
  if (!counts || typeof counts !== 'object' || Array.isArray(counts)) {
    blocker(defects, 'g2-result-counts-missing', 'World G2 resultCounts is required.');
    return;
  }
  const missing = fields.filter(field => !Object.prototype.hasOwnProperty.call(counts, field));
  if (missing.length > 0) {
    blocker(defects, 'g2-result-counts-incomplete',
      `World G2 resultCounts is missing: ${missing.join(', ')}`);
    return;
  }
  const invalid = fields.filter(field => !nonNegativeInteger(counts[field]));
  if (invalid.length > 0) {
    blocker(defects, 'g2-result-counts-invalid',
      `World G2 resultCounts must contain non-negative integers: ${invalid.join(', ')}`);
    return;
  }
  if (checks.some(check => !check || !nonNegativeInteger(check.passed) ||
      !nonNegativeInteger(check.failed))) {
    blocker(defects, 'g2-check-counts-invalid',
      'Every World G2 check must contain non-negative integer passed/failed counts.');
    return;
  }
  const reconciled = {
    checksPassed: checks.filter(successfulCheck).length,
    checksFailed: checks.filter(check => !successfulCheck(check)).length,
    assertionsPassed: checks.reduce((total, check) => total + check.passed, 0),
    assertionsFailed: checks.reduce((total, check) => total + check.failed, 0)
  };
  if (counts.checksFailed !== 0 || counts.assertionsFailed !== 0) {
    blocker(defects, 'g2-reported-failures',
      'World G2 resultCounts reports failed checks or assertions.');
  }
  if (fields.some(field => counts[field] !== reconciled[field]) ||
      counts.checksPassed !== G2_REQUIRED_CHECKS.length) {
    blocker(defects, 'g2-result-counts-mismatch',
      'World G2 resultCounts does not reconcile with the exact required checks and assertions.');
  }
}

function sameUniqueSet(actual, expected) {
  return Array.isArray(actual) && Array.isArray(expected) && actual.length === expected.length &&
    new Set(actual).size === actual.length && new Set(expected).size === expected.length &&
    expected.every(value => actual.includes(value));
}

function sha256Json(value) {
  return crypto.createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex');
}

const G1_PROPERTY_SEEDS = { 1: 10306007, 3: 30512005, 4: 40512007 };
const G1_REQUIRED_ARTIFACTS = [
  'districtRun',
  'nodeLog',
  'javascriptPropertiesLog',
  'pythonPropertiesLog',
  'gateEvaluatorLog',
  'pythonToolingLog',
  'browserLog',
  'packageInputsLog',
  'activeReferenceAuditLog',
  'districtMobileViewport',
  'districtTabletViewport',
  'districtDesktopViewport'
];

function auditableG1Pass(g1Evidence) {
  if (!g1Evidence || typeof g1Evidence !== 'object' || Array.isArray(g1Evidence)) return false;
  const results = g1Evidence.testResults;
  const commands = g1Evidence.commands;
  const counts = g1Evidence.resultCounts;
  const assertions = g1Evidence.assertionCounts;
  const pbt = g1Evidence.pbt;
  if (g1Evidence.schemaVersion !== 1 || g1Evidence.gate !== 'G1' ||
      g1Evidence.milestone !== 'District' || g1Evidence.decision !== 'PASS' ||
      typeof g1Evidence.recordedAt !== 'string' || g1Evidence.recordedAt.length === 0 ||
      !sameUniqueSet(g1Evidence.requirements, G1_REQUIREMENTS) ||
      !Array.isArray(commands) || commands.length !== G1_REQUIRED_CHECKS.length + 1 ||
      !commands.every(command => command && typeof command.command === 'string' &&
        Number.isInteger(command.exitCode) && command.exitCode === 0) ||
      !commands.some(command => /quality_gate_runner\.js\s+record-g1\b/.test(command.command)) ||
      !Array.isArray(results) || results.length !== G1_REQUIRED_CHECKS.length ||
      !sameUniqueSet(results.map(result => result && result.name), G1_REQUIRED_CHECKS) ||
      !results.every(result => result && result.status === 'PASS' &&
        nonNegativeInteger(result.assertionsPassed) && result.assertionsPassed > 0 &&
        nonNegativeInteger(result.assertionsFailed) && result.assertionsFailed === 0 &&
        commands.some(command => command.command === result.command))) return false;
  const passed = results.reduce((total, result) => total + result.assertionsPassed, 0);
  const failed = results.reduce((total, result) => total + result.assertionsFailed, 0);
  if (!assertions || !nonNegativeInteger(assertions.passed) || !nonNegativeInteger(assertions.failed) ||
      assertions.passed !== passed || assertions.failed !== failed || failed !== 0 ||
      !counts || !['checksPassed', 'checksFailed', 'assertionsPassed', 'assertionsFailed']
        .every(field => nonNegativeInteger(counts[field])) ||
      counts.checksPassed !== results.length || counts.checksFailed !== 0 ||
      counts.assertionsPassed !== passed || counts.assertionsFailed !== 0) return false;
  if (!Array.isArray(pbt) || pbt.length !== G1_REQUIRED_PROPERTIES.length ||
      !sameUniqueSet(pbt.map(propertyNumber), G1_REQUIRED_PROPERTIES) ||
      !pbt.every(entry => entry && entry.counterexample === null &&
        entry.seed === G1_PROPERTY_SEEDS[propertyNumber(entry)])) return false;
  for (const field of ['defects', 'blockerDefects', 'missingArtifacts', 'missingPaths']) {
    if (!Array.isArray(g1Evidence[field]) || g1Evidence[field].length !== 0) return false;
  }
  if (!sameUniqueSet(g1Evidence.requiredArtifacts, G1_REQUIRED_ARTIFACTS) ||
      !sameUniqueSet(g1Evidence.artifacts, G1_REQUIRED_ARTIFACTS) ||
      !g1Evidence.artifactPaths || G1_REQUIRED_ARTIFACTS.some(id =>
        typeof g1Evidence.artifactPaths[id] !== 'string' || g1Evidence.artifactPaths[id].length === 0)) return false;
  const coverage = g1Evidence.capabilityCoverage;
  if (!coverage || !sameUniqueSet(Object.keys(coverage), Object.keys(G1_CAPABILITIES))) return false;
  for (const [capability, expected] of Object.entries(G1_CAPABILITIES)) {
    const result = coverage[capability];
    if (!result || result.status !== 'PASS' || !Array.isArray(result.evidence) ||
        result.evidence.length !== expected.length || expected.some(([check, assertion]) =>
          !result.evidence.some(item => item && item.check === check &&
            item.assertion === assertion && item.found === true))) return false;
  }
  return Boolean(g1Evidence.nextMilestoneLock &&
    g1Evidence.nextMilestoneLock.milestone === 'World Exploration' &&
    g1Evidence.nextMilestoneLock.locked === false);
}

function inspectG2Capabilities(checksByName, artifactPaths, definitions, browserReport) {
  const logs = new Map();
  for (const [checkName, artifactId] of Object.entries(G2_CHECK_ARTIFACT_IDS)) {
    const logPath = artifactPaths[artifactId];
    logs.set(checkName, logPath && fs.existsSync(logPath) && fs.statSync(logPath).isFile()
      ? fs.readFileSync(logPath, 'utf8') : '');
  }
  const browserAssertions = new Set(Array.isArray(browserReport && browserReport.assertions)
    ? browserReport.assertions.filter(assertion => assertion && assertion.passed === true)
      .map(assertion => assertion.name) : []);
  const coverage = {};
  for (const [capability, assertions] of Object.entries(definitions)) {
    const evidence = assertions.map(([checkName, assertion]) => ({
      check: checkName,
      assertion,
      found: successfulCheck(checksByName.get(checkName)) && (checkName === 'browser'
        ? browserAssertions.has(assertion)
        : String(logs.get(checkName) || '').includes(`✓ ${assertion}`))
    }));
    coverage[capability] = {
      status: evidence.every(item => item.found) ? 'PASS' : 'FAIL',
      evidence
    };
  }
  return coverage;
}

const G2_RUNTIME_BUCKETS = [
  'current-v1 migration', 'legacy-v0 migration',
  'malformed-world recovery', 'main G2 journey'
];
const G2_RUNTIME_FIELDS = [
  'consoleErrors', 'pageErrors', 'requestFailures', 'httpErrors', 'externalRequests'
];
const G2_VIEWPORTS = {
  '360x640': ['worldMobileViewport', 360, 640, 'test/screenshots/g2/world-360x640.png'],
  '768x1024': ['worldTabletViewport', 768, 1024, 'test/screenshots/g2/world-768x1024.png'],
  '1366x768': ['worldDesktopViewport', 1366, 768, 'test/screenshots/g2/world-1366x768.png']
};

function validateTimingMetrics(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Number.isInteger(value.samples) && value.samples > 0 &&
    ['totalMs', 'averageMs', 'p95Ms', 'maxMs'].every(field =>
      typeof value[field] === 'number' && Number.isFinite(value[field]) && value[field] >= 0);
}

function pngCrc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function paethPredictor(left, above, upperLeft) {
  const prediction = left + above - upperLeft;
  const leftDistance = Math.abs(prediction - left);
  const aboveDistance = Math.abs(prediction - above);
  const upperLeftDistance = Math.abs(prediction - upperLeft);
  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) return left;
  return aboveDistance <= upperLeftDistance ? above : upperLeft;
}

function inspectG2Png(data, width, height) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (data.length < 4096 || !data.subarray(0, 8).equals(signature)) return false;
  let cursor = 8;
  let ihdr = null;
  let iend = false;
  const idat = [];
  while (cursor < data.length) {
    if (cursor + 12 > data.length) return false;
    const length = data.readUInt32BE(cursor);
    const typeBytes = data.subarray(cursor + 4, cursor + 8);
    const type = typeBytes.toString('ascii');
    const contentStart = cursor + 8;
    const contentEnd = contentStart + length;
    const chunkEnd = contentEnd + 4;
    if (chunkEnd > data.length ||
        pngCrc32(Buffer.concat([typeBytes, data.subarray(contentStart, contentEnd)])) !==
          data.readUInt32BE(contentEnd)) return false;
    if (cursor === 8 && (type !== 'IHDR' || length !== 13)) return false;
    if (type === 'IHDR') {
      if (ihdr) return false;
      ihdr = data.subarray(contentStart, contentEnd);
    } else if (type === 'IDAT') idat.push(data.subarray(contentStart, contentEnd));
    else if (type === 'IEND') {
      if (length !== 0 || chunkEnd !== data.length) return false;
      iend = true;
    }
    cursor = chunkEnd;
  }
  if (!ihdr || !iend || idat.length === 0 || ihdr.readUInt32BE(0) !== width ||
      ihdr.readUInt32BE(4) !== height || ihdr[8] !== 8 || ![2, 6].includes(ihdr[9]) ||
      ihdr[10] !== 0 || ihdr[11] !== 0 || ihdr[12] !== 0) return false;
  const bytesPerPixel = ihdr[9] === 6 ? 4 : 3;
  const rowBytes = width * bytesPerPixel;
  let inflated;
  try { inflated = zlib.inflateSync(Buffer.concat(idat)); } catch (error) { return false; }
  if (inflated.length !== height * (rowBytes + 1)) return false;
  const decoded = Buffer.alloc(rowBytes * height);
  let source = 0;
  for (let y = 0; y < height; y++) {
    const filter = inflated[source++];
    if (filter > 4) return false;
    const rowOffset = y * rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const raw = inflated[source++];
      const left = x >= bytesPerPixel ? decoded[rowOffset + x - bytesPerPixel] : 0;
      const above = y > 0 ? decoded[rowOffset - rowBytes + x] : 0;
      const upperLeft = y > 0 && x >= bytesPerPixel
        ? decoded[rowOffset - rowBytes + x - bytesPerPixel] : 0;
      let value = raw;
      if (filter === 1) value += left;
      else if (filter === 2) value += above;
      else if (filter === 3) value += Math.floor((left + above) / 2);
      else if (filter === 4) value += paethPredictor(left, above, upperLeft);
      decoded[rowOffset + x] = value & 0xff;
    }
  }
  const colors = new Set();
  let visiblePixels = 0;
  const pixelCount = width * height;
  const stride = Math.max(1, Math.floor(pixelCount / 20000));
  for (let pixel = 0; pixel < pixelCount; pixel += stride) {
    const offset = pixel * bytesPerPixel;
    if (bytesPerPixel === 3 || decoded[offset + 3] > 0) visiblePixels++;
    colors.add(`${decoded[offset]},${decoded[offset + 1]},${decoded[offset + 2]}`);
    if (colors.size >= 32 && visiblePixels >= 32) break;
  }
  return colors.size >= 16 && visiblePixels >= 16;
}

function defaultG2ArtifactPaths(runPath = G2_RUN_PATH) {
  const resolvedRun = path.resolve(runPath);
  const runDir = path.dirname(resolvedRun);
  const runScoped = path.basename(runDir).match(/^[a-f0-9]{32}$/u) &&
    path.basename(path.dirname(runDir)) === '.g2-runs';
  const logs = runScoped ? path.join(runDir, 'logs') : resolveArtifact('gate-evidence/logs');
  const screenshots = runScoped ? path.join(runDir, 'screenshots') : resolveArtifact('test/screenshots/g2');
  return {
    worldRun: resolvedRun,
    nodeLog: path.join(logs, 'world-node.log'),
    javascriptPropertiesLog: path.join(logs, 'world-javascript-properties.log'),
    pythonPropertiesLog: path.join(logs, 'world-python-properties.log'),
    gateEvaluatorLog: path.join(logs, 'world-gate-evaluator.log'),
    pythonToolingLog: path.join(logs, 'world-python-tooling.log'),
    browserLog: path.join(logs, 'world-browser.log'),
    packageInputsLog: path.join(logs, 'world-package-inputs.log'),
    activeReferenceAuditLog: path.join(logs, 'world-active-reference-audit.log'),
    g2BrowserReport: runScoped ? path.join(runDir, 'browser-report.json')
      : resolveArtifact('test/artifacts/g2-browser-report.json'),
    worldMobileViewport: path.join(screenshots, 'world-360x640.png'),
    worldTabletViewport: path.join(screenshots, 'world-768x1024.png'),
    worldDesktopViewport: path.join(screenshots, 'world-1366x768.png')
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function finiteNonNegative(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validMeasuredRect(value) {
  return isPlainObject(value) &&
    ['left', 'top', 'right', 'bottom', 'width', 'height'].every(field =>
      typeof value[field] === 'number' && Number.isFinite(value[field])) &&
    value.width > 0 && value.height > 0 && value.right > value.left && value.bottom > value.top;
}

function validPanelMetrics(value) {
  return isPlainObject(value) &&
    ['clientWidth', 'clientHeight', 'scrollWidth', 'scrollHeight', 'scrollLeft', 'scrollTop']
      .every(field => finiteNonNegative(value[field])) &&
    value.clientWidth > 0 && value.clientHeight > 0 &&
    value.scrollWidth >= value.clientWidth && value.scrollHeight >= value.clientHeight;
}

function validIntersection(value) {
  return isPlainObject(value) && value.horizontal === true && value.vertical === true &&
    typeof value.horizontalPixels === 'number' && Number.isFinite(value.horizontalPixels) &&
    value.horizontalPixels > 0 && typeof value.verticalPixels === 'number' &&
    Number.isFinite(value.verticalPixels) && value.verticalPixels > 0;
}

function validViewportDimensions(value, width, height) {
  return isPlainObject(value) && value.width === width && value.height === height;
}

function validReachability(value, selector, width, height) {
  return isPlainObject(value) && value.selector === selector && value.exists === true &&
    value.scrollIntoViewIfNeeded === true && validMeasuredRect(value.rect) &&
    validMeasuredRect(value.panelRect) && validIntersection(value.viewportIntersection) &&
    validIntersection(value.panelIntersection) && typeof value.display === 'string' &&
    value.display.length > 0 && value.visibility === 'visible' && value.pointerEvents === 'auto' &&
    value.disabled === false && typeof value.disabledClass === 'boolean' &&
    Object.prototype.hasOwnProperty.call(value, 'ariaDisabled') &&
    validViewportDimensions(value.viewport, width, height) && validPanelMetrics(value.panel);
}

const G2_CONTROL_SELECTORS = Object.freeze({
  worldEmbark: '#worldEmbark',
  passableMovement: '#world_move_east',
  worldLandmark: '#worldLandmark',
  worldReturn: '#worldReturn'
});
const G2_WINE_NOTIFICATION = 'the last measure of wine is gone.';

function validViewportCapabilityEvidence(value, width, height) {
  const controls = value && value.controls;
  const movement = value && value.movement;
  return isPlainObject(value) && value.isolatedContext === true &&
    validViewportDimensions(value.viewport, width, height) && validPanelMetrics(value.panel) &&
    isPlainObject(controls) && sameUniqueSet(Object.keys(controls), Object.keys(G2_CONTROL_SELECTORS)) &&
    Object.entries(G2_CONTROL_SELECTORS).every(([name, selector]) =>
      validReachability(controls[name], selector, width, height)) &&
    isPlainObject(movement) && /^#world_move_(?:north|south|east|west)$/u.test(movement.selector || '') &&
    movement.passable === true && movement.statusBefore === 'active' &&
    movement.statusAfter === 'active' && movement.actionObserved === true &&
    movement.manhattanDelta === 1 && movement.wineDelta === 1;
}

function validG2CapabilityEvidence(capability) {
  if (!isPlainObject(capability) || !isPlainObject(capability.evidence)) return false;
  const evidence = capability.evidence;
  if (capability.name === 'public-dom-embark') {
    return evidence.action === 'DOM #worldEmbark click' && evidence.status === 'active';
  }
  if (capability.name === 'public-dom-movement') {
    return /^DOM #world_move_(?:north|south|east|west) click$/u.test(evidence.action || '') &&
      evidence.manhattanDelta === 1 && finiteNonNegative(evidence.wineBefore) &&
      finiteNonNegative(evidence.wineAfter) && evidence.wineBefore - evidence.wineAfter === 1;
  }
  if (capability.name === 'public-dom-safe-landmark') {
    return evidence.action === 'DOM #worldLandmark click' && evidence.landmarkStatus === 'cleared' &&
      validReachability(evidence.reachability, '#worldLandmark', 1366, 768);
  }
  if (capability.name === 'public-dom-safe-return') {
    return evidence.action === 'DOM #worldReturn click' && evidence.status === 'returned' &&
      validReachability(evidence.reachability, '#worldReturn', 1366, 768);
  }
  if (capability.name === 'wine-insufficient-public-byte-exact') {
    return Array.isArray(evidence.actions) && evidence.actions.length >= 3 &&
      evidence.actions.every(action => typeof action === 'string' &&
        /^DOM #(?:worldEmbark|world_move_(?:north|south|east|west)) click(?: with 1 wine)?$/u.test(action)) &&
      evidence.actions.some(action => action.startsWith('DOM #worldEmbark click')) &&
      evidence.actions.filter(action => action.startsWith('DOM #world_move_')).length >= 2 &&
      evidence.stateByteExact === true && evidence.saveByteExact === true &&
      evidence.notificationObserved === G2_WINE_NOTIFICATION;
  }
  const viewportMatch = capability.name.match(
    /^vertical-reachability-and-action-(360x640|768x1024|1366x768)$/u);
  if (!viewportMatch) return false;
  const [, width, height] = viewportMatch[1].match(/^(\d+)x(\d+)$/u).map(Number);
  return validViewportCapabilityEvidence(evidence, width, height);
}

function validateG2BrowserReportV2(filePath, defects) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return null;
  let report;
  try { report = readJson(filePath); } catch (error) {
    blocker(defects, 'g2-browser-report-invalid', `G2 browser report is invalid JSON: ${error.message}`);
    return null;
  }
  const expectedCapabilities = [
    'public-dom-embark', 'public-dom-movement', 'public-dom-safe-landmark',
    'public-dom-safe-return', 'wine-insufficient-public-byte-exact',
    'vertical-reachability-and-action-360x640',
    'vertical-reachability-and-action-768x1024',
    'vertical-reachability-and-action-1366x768'
  ];
  const expectedViewportNames = Object.keys(G2_VIEWPORTS);
  const assertions = Array.isArray(report.assertions) ? report.assertions : [];
  const blockers = Array.isArray(report.blockers) ? report.blockers : null;
  const capabilities = Array.isArray(report.capabilities) ? report.capabilities : [];
  const journeys = Array.isArray(report.journeysExecuted) ? report.journeysExecuted : [];
  const viewports = report.evidence && report.evidence.viewports;
  const viewportNames = isPlainObject(viewports) ? Object.keys(viewports) : [];
  const counts = report.counts;
  const countFields = [
    'assertions', 'passed', 'failed', 'blockers', 'screenshots', 'seeds',
    'journeysExecuted', 'capabilities', 'capabilitiesPassed', 'capabilitiesFailed',
    'consoleErrors', 'runtimeErrors', 'externalRequests'
  ];
  const passed = assertions.filter(assertion => assertion && assertion.passed === true).length;
  const capabilityNames = capabilities.map(capability => capability && capability.name);
  const reconciliation = report.reconciliation;
  const reconciliationFields = [
    'assertions', 'capabilities', 'blockers', 'screenshots',
    'capabilityNamesUnique', 'capabilityInventoryComplete'
  ];
  const reportValid = report.schema === 'the-red-den/g2-browser-audit-v2' && report.status === 'PASS' &&
    report.scope === 'Expedition and World only' && report.encounters === false &&
    report.excludedClaims && report.excludedClaims.defeat === false &&
    report.excludedClaims.loot === false && report.excludedClaims.setpiece === false &&
    report.gateRecorded === false && blockers && blockers.length === 0 &&
    counts && countFields.every(field => nonNegativeInteger(counts[field])) &&
    assertions.length > 0 && assertions.every(assertion => assertion &&
      typeof assertion.name === 'string' && assertion.passed === true) &&
    counts.assertions === assertions.length && counts.passed === passed && counts.failed === 0 &&
    counts.blockers === blockers.length && isPlainObject(viewports) &&
    sameUniqueSet(viewportNames, expectedViewportNames) &&
    counts.screenshots === viewportNames.length && counts.screenshots === expectedViewportNames.length &&
    counts.seeds === 1 && counts.journeysExecuted === journeys.length &&
    counts.capabilities === capabilities.length && counts.capabilitiesPassed === capabilities.length &&
    counts.capabilitiesFailed === 0 && counts.consoleErrors === 0 && counts.runtimeErrors === 0 &&
    counts.externalRequests === 0 && sameUniqueSet(capabilityNames, expectedCapabilities) &&
    capabilities.every(capability => capability && capability.interaction === 'playwright-dom-click' &&
      capability.actionObserved === true && validG2CapabilityEvidence(capability)) &&
    reconciliation && !Array.isArray(reconciliation) &&
    sameUniqueSet(Object.keys(reconciliation), reconciliationFields) &&
    reconciliationFields.every(field => reconciliation[field] === true);
  if (!reportValid) blocker(defects, 'g2-browser-report-invalid',
    'G2 browser report v2 schema/scope/capabilities/counts are not an exact reconciled PASS.');

  const seed = report.evidence && report.evidence.seed;
  if (!seed || seed.value !== G2_BROWSER_SEED || seed.expectedValue !== G2_BROWSER_SEED ||
      seed.generatorVersion !== G2_GENERATOR_VERSION ||
      seed.expectedGeneratorVersion !== G2_GENERATOR_VERSION || seed.generatedByFallback !== false) {
    blocker(defects, 'g2-browser-seed-invalid', 'G2 browser seed evidence is invalid.');
  }
  const runtime = report.runtime;
  if (!runtime || typeof runtime !== 'object' || !G2_RUNTIME_BUCKETS.every(bucket => runtime[bucket]) ||
      Object.values(runtime).some(bucket => !bucket || G2_RUNTIME_FIELDS.some(field =>
        !Array.isArray(bucket[field]) || bucket[field].length !== 0))) {
    blocker(defects, 'g2-browser-runtime-invalid', 'G2 browser runtime evidence is incomplete or nonzero.');
  }
  const route = report.evidence && report.evidence.route;
  const point = value => value && Number.isInteger(value.x) && Number.isInteger(value.y);
  if (!route || route.exists !== true || !Number.isInteger(route.length) || route.length <= 0 ||
      !point(route.first) || !point(route.last) || !point(route.expectedLast) ||
      route.last.x !== route.expectedLast.x || route.last.y !== route.expectedLast.y ||
      !Array.isArray(route.landmarkIndexes) || route.landmarkIndexes.length === 0 ||
      !route.landmarkIndexes.every(nonNegativeInteger) || route.orthogonal !== true || route.passable !== true) {
    blocker(defects, 'g2-browser-route-invalid', 'G2 route evidence is invalid.');
  }
  const metrics = report.evidence && report.evidence.metrics;
  if (!metrics || !Number.isInteger(metrics.saveBytes) || metrics.saveBytes <= 0 ||
      !Number.isInteger(metrics.importLimitBytes) || metrics.importLimitBytes !== 1024 * 1024 ||
      metrics.saveBytes >= metrics.importLimitBytes || !validateTimingMetrics(metrics.serialize) ||
      !validateTimingMetrics(metrics.parse) || metrics.serialize.samples !== 200 || metrics.parse.samples !== 200 ||
      !Array.isArray(metrics.stateErrors) || metrics.stateErrors.length !== 0) {
    blocker(defects, 'g2-browser-metrics-invalid', 'G2 browser metrics are invalid.');
  }
  const journey = report.evidence && report.evidence.journey;
  const landmark = journey && journey.landmark;
  const wine = report.evidence && report.evidence.wineInsufficient;
  const noReplayProven = Boolean(landmark && landmark.replay === false);
  if (!landmark || landmark.landmarkStatus !== 'cleared' || !noReplayProven) {
    blocker(defects, 'g2-browser-landmark-invalid', 'Safe refuge must be cleared and prove replay:false.');
  }
  if (!wine || wine.stateByteExact !== true || wine.saveByteExact !== true ||
      !/^[a-f0-9]{64}$/u.test(wine.stateSha256Before || '') ||
      !/^[a-f0-9]{64}$/u.test(wine.saveSha256Before || '') ||
      wine.stateSha256Before !== wine.stateSha256After || wine.saveSha256Before !== wine.saveSha256After ||
      wine.notificationExpected !== G2_WINE_NOTIFICATION ||
      wine.notificationObserved !== G2_WINE_NOTIFICATION) {
    blocker(defects, 'g2-browser-wine-invalid', 'Wine-insufficient rejection is not byte-exact.');
  }
  let payloadHash = null;
  try {
    const reload = journey && journey.reload;
    const payload = reload && reload.world ? { expedition: reload.expedition, world: reload.world } : null;
    if (!payload || !payload.expedition || !payload.world || !point(payload.world.position) ||
        !Array.isArray(payload.world.revealed) || !Array.isArray(payload.world.visitedLandmarks) ||
        !Array.isArray(payload.world.clearedLandmarks) || !Array.isArray(payload.world.rows)) {
      throw new Error('reload payload shape is incomplete');
    }
    const serialized = JSON.stringify(payload);
    if (JSON.stringify(JSON.parse(serialized)) !== serialized) throw new Error('round trip differs');
    payloadHash = crypto.createHash('sha256').update(serialized).digest('hex');
  } catch (error) {
    blocker(defects, 'g2-browser-payload-invalid', `G2 reload payload is invalid: ${error.message}`);
  }
  return { report, payloadHash };
}

function validateG2PngV2(filePath, width, height, expectedRelativePath, viewportEvidence, defects, id) {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) return;
  const data = fs.readFileSync(filePath);
  const actualHeight = viewportEvidence && viewportEvidence.height;
  if (actualHeight !== height || !inspectG2Png(data, width, height) ||
      !validViewportCapabilityEvidence(viewportEvidence, width, height) ||
      viewportEvidence.interaction !== 'playwright-dom-click' || viewportEvidence.actionObserved !== true ||
      viewportEvidence.reachabilityObserved !== true || viewportEvidence.encounters !== false ||
      viewportEvidence.screenshot !== expectedRelativePath || viewportEvidence.bytes !== data.length ||
      viewportEvidence.sha256 !== sha256File(filePath)) {
    blocker(defects, `g2-screenshot-invalid-${id}`, `${id} is not isolated, reachable, actionable, and hash-bound.`);
  }
}

function aggregateG2Evidence(run, options = {}) {
  run = run && typeof run === 'object' && !Array.isArray(run) ? run : {};
  const runPath = path.resolve(options.runPath || path.join(
    GAME_ROOT, 'gate-evidence', 'world-g2-run.json'));
  const checks = Array.isArray(run.checks) ? run.checks : [];
  const defects = Array.isArray(run.defects) ? run.defects.slice() : [];
  if (!Array.isArray(run.defects)) {
    blocker(defects, 'g2-defects-invalid', 'World G2 defects must be an array.');
  }
  const g1Evidence = options.g1Evidence || (run.prerequisiteGates && run.prerequisiteGates.G1);

  if (!auditableG1Pass(g1Evidence)) {
    blocker(defects, 'g2-g1-prerequisite',
      'G1 must be an auditable PASS with World Exploration unlocked before G2 can pass.');
  }
  if (run.decision !== 'PASS') {
    blocker(defects, 'g2-run-decision', 'World G2 run did not report literal PASS.');
  }
  if (!Array.isArray(run.checks)) {
    blocker(defects, 'g2-check-set-invalid', 'World G2 checks must be an array.');
  }

  const occurrences = new Map();
  for (const check of checks) {
    const name = check && typeof check.name === 'string' ? check.name : null;
    if (!name) {
      blocker(defects, 'g2-check-set-invalid', 'Every World G2 check must have a string name.');
      continue;
    }
    if (!occurrences.has(name)) occurrences.set(name, []);
    occurrences.get(name).push(check);
  }
  const checksByName = new Map([...occurrences].map(([name, entries]) => [name, entries[0]]));
  const expectedCommands = run.commandManifest && typeof run.commandManifest === 'object'
    ? run.commandManifest : G2_CANONICAL_COMMANDS;
  const expectedCommandsDigest = sha256CanonicalJson(expectedCommands);
  if (run.executionIdentity && run.executionIdentity.commandsDigest !== expectedCommandsDigest) {
    blocker(defects, 'g2-commands-identity-drift', 'G2 command manifest differs from execution identity.');
  }
  for (const name of G2_REQUIRED_CHECKS) {
    const entries = occurrences.get(name) || [];
    if (entries.length === 0) {
      blocker(defects, `g2-missing-check-${name}`, `Required G2 check is missing: ${name}`);
    } else if (entries.length > 1) {
      blocker(defects, `g2-duplicate-check-${name}`, `Required G2 check is duplicated: ${name}`);
    }
    if (entries.length > 0 && !successfulCheck(entries[0])) {
      blocker(defects, `g2-failed-check-${name}`,
        `Required G2 check did not report a typed literal PASS: ${name}`);
    }
    if (entries.length > 0 && (entries[0].command !== expectedCommands[name] ||
        entries[0].workingDirectory !== 'nsfw-game')) {
      blocker(defects, `g2-command-mismatch-${name}`,
        `Required G2 check did not use the exact canonical command and working directory: ${name}`);
    }
  }
  for (const name of occurrences.keys()) {
    if (!G2_REQUIRED_CHECKS.includes(name)) {
      blocker(defects, `g2-extra-check-${name}`, `Unexpected G2 check is present: ${name}`);
    }
  }
  if (checks.length !== G2_REQUIRED_CHECKS.length) {
    blocker(defects, 'g2-check-set-cardinality',
      'World G2 must contain exactly the eight canonical checks.');
  }
  validateG2ResultCounts(run, checks, defects);

  for (const [field, defectId, summary] of [
    ['missingPaths', 'g2-missing-paths', 'World G2 run reports missing required paths.'],
    ['blockers', 'g2-blockers', 'World G2 run reports unresolved blockers.'],
    ['runtimeErrors', 'g2-runtime-errors', 'World G2 run reports console or runtime errors.']
  ]) {
    if (!Array.isArray(run[field]) || run[field].length > 0) blocker(defects, defectId, summary);
  }
  if (Array.isArray(run.defects) && run.defects.some(defect => defect && defect.severity === 'BLOCKER')) {
    blocker(defects, 'g2-blockers', 'World G2 defects include an unresolved blocker.');
  }

  const defaultArtifactPaths = defaultG2ArtifactPaths(runPath);
  const requiredArtifactPaths = { ...defaultArtifactPaths, ...(options.artifactPaths || {}) };
  const requiredArtifacts = Object.keys(requiredArtifactPaths);
  const artifacts = requiredArtifacts.filter(id => {
    const artifactPath = requiredArtifactPaths[id];
    return fs.existsSync(artifactPath) && fs.statSync(artifactPath).isFile();
  });
  const artifactPaths = Object.fromEntries(Object.entries(requiredArtifactPaths).map(
    ([id, artifactPath]) => [id, relativeArtifact(artifactPath)]));

  if (artifacts.includes('worldRun')) {
    try {
      const storedRun = readJson(requiredArtifactPaths.worldRun);
      if (!storedRun || typeof storedRun !== 'object' || Array.isArray(storedRun)) {
        throw new Error('run JSON must contain an object');
      }
      if (JSON.stringify(storedRun) !== JSON.stringify(run)) {
        blocker(defects, 'g2-run-content-mismatch',
          'The evaluated World G2 run differs from the current run JSON artifact.');
      }
    } catch (error) {
      blocker(defects, 'g2-run-json-invalid', `World G2 run JSON is invalid: ${error.message}`);
    }
  }

  for (const [checkName, artifactId] of Object.entries(G2_CHECK_ARTIFACT_IDS)) {
    const check = checksByName.get(checkName);
    const expected = path.resolve(requiredArtifactPaths[artifactId]);
    const reference = check && check.log;
    const resolved = typeof reference === 'string' && reference.length > 0
      ? path.resolve(GAME_ROOT, reference) : null;
    const relative = resolved && path.relative(GAME_ROOT, resolved);
    const underRoot = resolved && relative !== '..' && !relative.startsWith(`..${path.sep}`);
    const externallyAuthorized = Boolean(options.artifactPaths &&
      options.artifactPaths[artifactId] && resolved === expected);
    if (!resolved || resolved !== expected || (!underRoot && !externallyAuthorized) ||
        (path.isAbsolute(reference || '') && !externallyAuthorized)) {
      blocker(defects, `g2-check-log-mismatch-${checkName}`,
        `G2 check ${checkName} does not reference its safely resolved hash-bound log artifact.`);
    }
    if (fs.existsSync(expected) && fs.statSync(expected).isFile()) {
      const logText = fs.readFileSync(expected, 'utf8');
      const stages = expectedCommands[checkName].split(' && ');
      const exitMarkers = logText.match(/^\[exitCode=0\]$/gmu) || [];
      if (exitMarkers.length !== stages.length ||
          stages.some(stage => !logText.includes(`$ ${stage}\n[exitCode=0]\n`))) {
        blocker(defects, `g2-check-log-provenance-${checkName}`,
          `G2 check ${checkName} log does not contain every exact canonical invocation and exit marker.`);
      }
    }
  }

  const browserValidation = validateG2BrowserReportV2(requiredArtifactPaths.g2BrowserReport, defects);
  const browserReport = browserValidation && browserValidation.report;
  for (const [key, [id, width, height]] of Object.entries(G2_VIEWPORTS)) {
    validateG2PngV2(requiredArtifactPaths[id], width, height,
      relativeArtifact(requiredArtifactPaths[id]),
      browserReport && browserReport.evidence && browserReport.evidence.viewports &&
        browserReport.evidence.viewports[key], defects, id);
  }

  const artifactBindings = {};
  const declaredBindings = run.artifactBindings;
  if (!declaredBindings || typeof declaredBindings !== 'object' || Array.isArray(declaredBindings)) {
    blocker(defects, 'g2-artifact-bindings-missing',
      'World G2 run must declare SHA-256 artifact bindings.');
  }
  for (const [id, artifactPath] of Object.entries(requiredArtifactPaths)) {
    if (!artifacts.includes(id)) continue;
    const currentSha256 = sha256File(artifactPath);
    artifactBindings[id] = { path: artifactPaths[id], sha256: currentSha256 };
    if (id === 'worldRun') continue;
    const binding = declaredBindings && declaredBindings[id];
    const declaredSha256 = typeof binding === 'string' ? binding : binding && binding.sha256;
    if (typeof declaredSha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(declaredSha256)) {
      blocker(defects, `g2-artifact-binding-missing-${id}`,
        `World G2 run has no valid SHA-256 binding for ${id}.`);
    } else if (declaredSha256.toLowerCase() !== currentSha256) {
      blocker(defects, `g2-artifact-binding-mismatch-${id}`,
        `World G2 artifact content differs from its declared binding: ${id}.`);
    }
  }

  if (browserValidation && browserValidation.payloadHash) {
    artifactBindings.g2PersistedPayload = { sha256: browserValidation.payloadHash };
  }

  const capabilityCoverage = inspectG2Capabilities(
    checksByName, requiredArtifactPaths, options.capabilityDefinitions || G2_CAPABILITIES,
    browserReport);
  for (const [capability, result] of Object.entries(capabilityCoverage)) {
    if (result.status === 'FAIL') {
      blocker(defects, `g2-evidence-${capability}`,
        `G2 capability or journey evidence is incomplete: ${capability}`);
    }
  }

  const parsedProperties = [];
  for (const artifactId of Object.values(G2_CHECK_ARTIFACT_IDS)) {
    const logPath = requiredArtifactPaths[artifactId];
    if (fs.existsSync(logPath) && fs.statSync(logPath).isFile()) {
      const logText = fs.readFileSync(logPath, 'utf8');
      if (/counterexample\s*=\s*(?!null\b|none\b)/i.test(logText)) {
        blocker(defects, 'g2-counterexample-in-log',
          `G2 log ${artifactId} contains counterexample evidence.`);
      }
      for (const line of logText.split(/\r?\n/)) {
        // Node's TAP reporter emits each successful subtest twice: once as
        // "# Subtest: ..." and once as "ok N - ...". The latter is a result
        // marker for the same execution, not a second property evidence record.
        // Failed "not ok" lines remain parseable and fail closed through the
        // check status/counterexample validation above.
        if (/^ok\s+\d+\s+-\s+Property\s+\d+\b/iu.test(line.trim())) continue;
        parsedProperties.push(...extractPbtEvidence(line));
      }
    }
  }
  for (const evidence of parsedProperties) {
    if (evidence.counterexample !== null) {
      blocker(defects, `g2-counterexample-property-${propertyNumber(evidence) || 'unknown'}`,
        'A G2 log reports a property counterexample.');
    }
  }
  const pbt = [];
  for (const number of G2_REQUIRED_PROPERTIES) {
    const entries = parsedProperties.filter(entry => propertyNumber(entry) === number);
    if (entries.length === 0) {
      blocker(defects, `g2-missing-property-${number}`,
        `Required Property ${number} seed evidence is missing.`);
      continue;
    }
    if (entries.length !== 1) {
      blocker(defects, `g2-duplicate-property-${number}`,
        `Required Property ${number} must have exactly one evidence record.`);
    }
    const evidence = entries[0];
    if (evidence.seed !== G2_PROPERTY_SEEDS[number]) {
      blocker(defects, `g2-seed-property-${number}`,
        `Required Property ${number} did not use its fixed G2 seed.`);
    }
    if (evidence.counterexample !== null) {
      blocker(defects, `g2-counterexample-property-${number}`,
        `Required Property ${number} reports a counterexample.`);
    }
    pbt.push(evidence);
  }

  const testResults = G2_REQUIRED_CHECKS.map(name => {
    const check = checksByName.get(name);
    return {
      name,
      status: successfulCheck(check) ? 'PASS' : 'FAIL',
      command: check && check.command || null,
      assertionsPassed: check && nonNegativeInteger(check.passed) ? check.passed : 0,
      assertionsFailed: check && nonNegativeInteger(check.failed) ? check.failed : 1,
      log: check && check.log || null
    };
  });

  const parentExecution = run.parentExecution &&
    run.parentExecution.protocol === G2_EXECUTION_PROTOCOL
    ? run.parentExecution : null;

  return {
    gate: 'G2',
    milestone: 'World Exploration',
    requirements: G2_REQUIREMENTS,
    executedAt: run.executedAt,
    commands: checks.map(check => ({
      command: check && check.command,
      workingDirectory: check && check.workingDirectory || 'nsfw-game',
      exitCode: check && check.exitCode
    })).concat({
      command: 'node tools/quality_gate_runner.js execute-g2',
      workingDirectory: 'nsfw-game',
      exitCode: 0
    }),
    environment: run.environment || {},
    testResults,
    pbt,
    defects,
    requiredArtifacts,
    artifacts,
    artifactPaths,
    artifactBindings,
    capabilityCoverage,
    missingPaths: Array.isArray(run.missingPaths) ? run.missingPaths : [],
    sourceEvidence: {
      worldRun: artifactPaths.worldRun,
      g1Decision: g1Evidence && g1Evidence.decision || null,
      g1RecordedAt: g1Evidence && g1Evidence.recordedAt || null,
      g1Sha256: g1Evidence ? sha256Json(g1Evidence) : null,
      g2BrowserReportSha256: artifacts.includes('g2BrowserReport')
        ? sha256File(requiredArtifactPaths.g2BrowserReport) : null,
      persistedPayloadSha256: browserValidation && browserValidation.payloadHash || null,
      browserSeed: browserReport && browserReport.evidence && browserReport.evidence.seed
        ? browserReport.evidence.seed.value : null,
      browserGeneratorVersion: browserReport && browserReport.evidence && browserReport.evidence.seed
        ? browserReport.evidence.seed.generatorVersion : null,
      browserGeneratedByFallback: browserReport && browserReport.evidence && browserReport.evidence.seed
        ? browserReport.evidence.seed.generatedByFallback : null,
      parentExecution: parentExecution ? { ...parentExecution } : null
    },
    resultCounts: run.resultCounts || {}
  };
}

const G3_CONTRACT = G3.loadContract(GAME_ROOT);
const G3_REQUIREMENTS = Object.freeze([...G3_CONTRACT.policy.requirements]);
const G3_REQUIRED_CHECKS = Object.freeze([...G3_CONTRACT.inventory.requiredChecks]);
const G3_REQUIRED_PROPERTIES = Object.freeze(
  G3_CONTRACT.policy.properties.map(property => property.number));
const G3_PROPERTY_SEEDS = Object.freeze(Object.fromEntries(
  G3_CONTRACT.policy.properties.map(property => [property.number, property.seed])));
const G3_EXECUTION_PROTOCOL = G3_CONTRACT.policy.protocol;
const G3_PARENT_CONTEXT_ENV = G3.PARENT_CONTEXT_ENV;
const PRIVATE_G3_RECORD_CAPABILITY = Object.freeze({ gate: 'G3' });
const G2_RECORDED_ARTIFACTS = Object.freeze([
  'worldRun', 'nodeLog', 'javascriptPropertiesLog', 'pythonPropertiesLog',
  'gateEvaluatorLog', 'pythonToolingLog', 'browserLog', 'packageInputsLog',
  'activeReferenceAuditLog', 'g2BrowserReport', 'worldMobileViewport',
  'worldTabletViewport', 'worldDesktopViewport'
]);

function auditableG2Pass(evidence) {
  if (!isPlainObject(evidence) || evidence.schemaVersion !== 1 || evidence.gate !== 'G2' ||
      evidence.milestone !== 'World Exploration' || evidence.decision !== 'PASS' ||
      typeof evidence.recordedAt !== 'string' || evidence.recordedAt.length === 0 ||
      !sameUniqueSet(evidence.requirements, G2_REQUIREMENTS) ||
      !Array.isArray(evidence.commands) || evidence.commands.length !== G2_REQUIRED_CHECKS.length + 1 ||
      !evidence.commands.every(command => isPlainObject(command) &&
        typeof command.command === 'string' && command.workingDirectory === 'nsfw-game' &&
        command.exitCode === 0) ||
      !evidence.commands.some(command => command.command ===
        'node tools/quality_gate_runner.js execute-g2')) return false;
  const results = evidence.testResults;
  if (!Array.isArray(results) || results.length !== G2_REQUIRED_CHECKS.length ||
      !sameUniqueSet(results.map(result => result && result.name), G2_REQUIRED_CHECKS) ||
      !results.every(result => isPlainObject(result) && result.status === 'PASS' &&
        nonNegativeInteger(result.assertionsPassed) && result.assertionsPassed > 0 &&
        result.assertionsFailed === 0 && typeof result.log === 'string' &&
        evidence.commands.some(command => command.command === result.command))) return false;
  const passed = results.reduce((total, result) => total + result.assertionsPassed, 0);
  if (!isPlainObject(evidence.assertionCounts) || evidence.assertionCounts.passed !== passed ||
      evidence.assertionCounts.failed !== 0 || !isPlainObject(evidence.resultCounts) ||
      evidence.resultCounts.checksPassed !== G2_REQUIRED_CHECKS.length ||
      evidence.resultCounts.checksFailed !== 0 ||
      evidence.resultCounts.assertionsPassed !== passed ||
      evidence.resultCounts.assertionsFailed !== 0) return false;
  if (!Array.isArray(evidence.pbt) || evidence.pbt.length !== G2_REQUIRED_PROPERTIES.length ||
      !sameUniqueSet(evidence.pbt.map(propertyNumber), G2_REQUIRED_PROPERTIES) ||
      !evidence.pbt.every(entry => entry && entry.counterexample === null &&
        entry.seed === G2_PROPERTY_SEEDS[propertyNumber(entry)])) return false;
  for (const field of ['defects', 'blockerDefects', 'missingArtifacts', 'missingPaths']) {
    if (!Array.isArray(evidence[field]) || evidence[field].length !== 0) return false;
  }
  if (!sameUniqueSet(evidence.requiredArtifacts, G2_RECORDED_ARTIFACTS) ||
      !sameUniqueSet(evidence.artifacts, G2_RECORDED_ARTIFACTS) ||
      !isPlainObject(evidence.artifactPaths) || !isPlainObject(evidence.artifactBindings) ||
      G2_RECORDED_ARTIFACTS.some(id => typeof evidence.artifactPaths[id] !== 'string' ||
        !isPlainObject(evidence.artifactBindings[id]) ||
        !validHashForGate(evidence.artifactBindings[id].sha256))) return false;
  if (!isPlainObject(evidence.artifactBindings.g2PersistedPayload) ||
      !validHashForGate(evidence.artifactBindings.g2PersistedPayload.sha256) ||
      !isPlainObject(evidence.capabilityCoverage) ||
      !sameUniqueSet(Object.keys(evidence.capabilityCoverage), Object.keys(G2_CAPABILITIES)) ||
      Object.values(evidence.capabilityCoverage).some(result => !isPlainObject(result) ||
        result.status !== 'PASS' || !Array.isArray(result.evidence) ||
        result.evidence.some(item => !item || item.found !== true)) ||
      !isPlainObject(evidence.sourceEvidence) ||
      !validHashForGate(evidence.sourceEvidence.g1Sha256) ||
      !isPlainObject(evidence.sourceEvidence.parentExecution) ||
      evidence.sourceEvidence.parentExecution.protocol !== G2_EXECUTION_PROTOCOL ||
      !isPlainObject(evidence.nextMilestoneLock) ||
      evidence.nextMilestoneLock.milestone !== 'Encounters and Setpieces' ||
      evidence.nextMilestoneLock.locked !== false) return false;
  return true;
}

function validateG2PhysicalArtifacts(root, evidence) {
  if (!auditableG2Pass(evidence)) {
    throw new Error('G2 physical artifact validation requires an intact auditable PASS');
  }
  assertNoLinkedPathComponents(root, { label: 'game root', type: 'directory' });
  if (!sameUniqueSet(Object.keys(evidence.artifactPaths), G2_RECORDED_ARTIFACTS)) {
    throw new Error('G2 physical artifact paths do not match the recorded inventory');
  }
  const currentBindings = {};
  for (const id of G2_RECORDED_ARTIFACTS) {
    const relativePath = evidence.artifactPaths[id];
    const binding = evidence.artifactBindings[id];
    if (!isPlainObject(binding) || binding.path !== relativePath || !validHashForGate(binding.sha256)) {
      throw new Error(`G2 physical artifact binding is invalid: ${id}`);
    }
    const filePath = assertContainedPhysicalFile(root, relativePath, `G2 artifact ${id}`);
    const current = G3.bindingFor(filePath, root);
    if (current.path !== relativePath || current.sha256 !== binding.sha256 ||
        (Object.prototype.hasOwnProperty.call(binding, 'bytes') && binding.bytes !== current.bytes) ||
        (Object.prototype.hasOwnProperty.call(binding, 'mediaType') &&
          binding.mediaType !== current.mediaType)) {
      throw new Error(`G2 physical artifact hash or type differs from its binding: ${id}`);
    }
    currentBindings[id] = current;
  }
  for (const [id, binding] of Object.entries(evidence.artifactBindings)) {
    if (G2_RECORDED_ARTIFACTS.includes(id) || !isPlainObject(binding) ||
        !Object.prototype.hasOwnProperty.call(binding, 'path')) continue;
    if (typeof binding.path !== 'string' || !validHashForGate(binding.sha256)) {
      throw new Error(`G2 additional path-bound artifact binding is invalid: ${id}`);
    }
    const filePath = assertContainedPhysicalFile(root, binding.path, `G2 artifact ${id}`);
    const current = G3.bindingFor(filePath, root);
    if (current.path !== binding.path || current.sha256 !== binding.sha256 ||
        (Object.prototype.hasOwnProperty.call(binding, 'bytes') && binding.bytes !== current.bytes) ||
        (Object.prototype.hasOwnProperty.call(binding, 'mediaType') &&
          binding.mediaType !== current.mediaType)) {
      throw new Error(`G2 physical artifact hash or type differs from its binding: ${id}`);
    }
    currentBindings[id] = current;
  }
  for (const [checkName, artifactId] of Object.entries(G2_CHECK_ARTIFACT_IDS)) {
    const result = evidence.testResults.find(candidate => candidate && candidate.name === checkName);
    if (!result || result.log !== evidence.artifactPaths[artifactId]) {
      throw new Error(`G2 physical check provenance differs: ${checkName}`);
    }
  }
  const sourceEvidence = evidence.sourceEvidence;
  if (!isPlainObject(sourceEvidence) ||
      (Object.prototype.hasOwnProperty.call(sourceEvidence, 'worldRun') &&
       sourceEvidence.worldRun !== evidence.artifactPaths.worldRun) ||
      (Object.prototype.hasOwnProperty.call(sourceEvidence, 'g2BrowserReportSha256') &&
       sourceEvidence.g2BrowserReportSha256 !== null &&
       sourceEvidence.g2BrowserReportSha256 !== currentBindings.g2BrowserReport.sha256)) {
    throw new Error('G2 physical source evidence differs from its path-bound artifacts');
  }
  return currentBindings;
}

function validHashForGate(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
}

function createG3Qualification({ root, contract, attestation, toolchain, g2Evidence,
  environment = {} }) {
  const value = {
    protocol: G3_EXECUTION_PROTOCOL,
    parentRunnerSha256: sha256File(path.join(root, G3.PARENT_FILE)),
    childRunnerSha256: sha256File(path.join(root, G3.CHILD_FILE)),
    fixtureAuditRunnerSha256: sha256File(path.join(root, G3.FIXTURE_AUDIT_FILE)),
    g3PolicySha256: contract.policySha256,
    g3InventorySha256: contract.inventorySha256,
    dependencyInventorySha256: attestation.inventorySha256,
    dependencyPolicySha256: attestation.policySha256,
    sourceTreeSha256: attestation.sourceTreeSha256,
    scannedFilesDigest: attestation.scannedFilesDigest,
    commandPolicySha256: sha256CanonicalJson(contract.policy.checks),
    environmentSha256: sha256CanonicalJson(environment),
    g2Sha256: sha256CanonicalJson(g2Evidence),
    toolchainSha256: sha256CanonicalJson(toolchain)
  };
  return { ...value, qualificationSha256: sha256CanonicalJson(value) };
}

function createG3ExecutionIdentity({ root, runId, nonce, layout, baseline,
  attestation, toolchain, contract, qualification }) {
  const definitions = G3.commandDefinitions(root, layout, contract);
  const commands = G3.commandManifest(definitions, contract.inventory.requiredChecks);
  return {
    protocol: G3_EXECUTION_PROTOCOL,
    runId,
    nonceSha256: bytesSha256(Buffer.from(nonce, 'utf8')),
    qualificationSha256: qualification.qualificationSha256,
    parentRunnerSha256: qualification.parentRunnerSha256,
    childRunnerSha256: qualification.childRunnerSha256,
    fixtureAuditRunnerSha256: qualification.fixtureAuditRunnerSha256,
    g3PolicySha256: qualification.g3PolicySha256,
    g3InventorySha256: qualification.g3InventorySha256,
    dependencyInventorySha256: attestation.inventorySha256,
    dependencyPolicySha256: attestation.policySha256,
    sourceTreeSha256: attestation.sourceTreeSha256,
    scannedFilesDigest: attestation.scannedFilesDigest,
    commandsDigest: sha256CanonicalJson(commands),
    environmentSha256: qualification.environmentSha256,
    storeSha256: baseline.storeSha256,
    storeRevision: baseline.revision,
    g2Sha256: baseline.g2Sha256,
    toolchainSha256: sha256CanonicalJson(toolchain)
  };
}

function verifyG3ExecutionIdentity(current, expected) {
  if (canonicalJson(current) !== canonicalJson(expected)) {
    throw new Error('G3 execution identity drift');
  }
}

function auditableG3Pass(evidence, qualificationSha256, g2Sha256, options = {}) {
  const contract = options.contract || G3_CONTRACT;
  const expectedArtifacts = [
    'attempt', 'browserReport', 'fixtureAudit',
    ...Object.values(contract.inventory.checkLogs).map(entry => entry.id),
    ...Object.values(contract.inventory.browser.viewports).map(entry => entry.id),
    'run', 'manifest'
  ];
  if (!isPlainObject(evidence) || evidence.schemaVersion !== 1 ||
      evidence.gate !== 'G3' || evidence.milestone !== contract.policy.milestone ||
      evidence.decision !== 'PASS' || typeof evidence.recordedAt !== 'string' ||
      evidence.recordedAt.length === 0 || !sameUniqueSet(evidence.requirements, contract.policy.requirements) ||
      !isPlainObject(evidence.nextMilestoneLock) ||
      evidence.nextMilestoneLock.milestone !== contract.policy.nextMilestone ||
      evidence.nextMilestoneLock.locked !== false || !isPlainObject(evidence.sourceEvidence) ||
      evidence.sourceEvidence.qualificationSha256 !== qualificationSha256 ||
      evidence.sourceEvidence.g2Sha256 !== g2Sha256 ||
      !validHashForGate(evidence.sourceEvidence.executionIdentitySha256) ||
      !validHashForGate(evidence.sourceEvidence.policySha256) ||
      !validHashForGate(evidence.sourceEvidence.inventorySha256) ||
      !validHashForGate(evidence.sourceEvidence.sourceTreeSha256) ||
      !validHashForGate(evidence.sourceEvidence.commandsDigest) ||
      !validHashForGate(evidence.sourceEvidence.environmentSha256) ||
      !validHashForGate(evidence.sourceEvidence.toolchainSha256)) return false;
  for (const field of ['defects', 'blockerDefects', 'missingArtifacts', 'missingPaths']) {
    if (!Array.isArray(evidence[field]) || evidence[field].length !== 0) return false;
  }
  if (!Array.isArray(evidence.testResults) ||
      !sameUniqueSet(evidence.testResults.map(result => result && result.name),
        contract.inventory.requiredChecks) ||
      evidence.testResults.length !== contract.inventory.requiredChecks.length ||
      evidence.testResults.some(result => !isPlainObject(result) || result.status !== 'PASS' ||
        !nonNegativeInteger(result.assertionsPassed) || result.assertionsPassed === 0 ||
        result.assertionsFailed !== 0 || typeof result.command !== 'string' ||
        typeof result.log !== 'string')) return false;
  const assertionsPassed = evidence.testResults.reduce(
    (total, result) => total + result.assertionsPassed, 0);
  if (!isPlainObject(evidence.assertionCounts) ||
      evidence.assertionCounts.passed !== assertionsPassed || evidence.assertionCounts.failed !== 0 ||
      !isPlainObject(evidence.resultCounts) ||
      evidence.resultCounts.checksPassed !== contract.inventory.requiredChecks.length ||
      evidence.resultCounts.checksFailed !== 0 ||
      evidence.resultCounts.assertionsPassed !== assertionsPassed ||
      evidence.resultCounts.assertionsFailed !== 0) return false;
  if (!Array.isArray(evidence.commands) || evidence.commands.length !==
      contract.inventory.requiredChecks.length + 1 ||
      evidence.commands.some(command => !isPlainObject(command) ||
        typeof command.command !== 'string' || command.workingDirectory !== 'nsfw-game' ||
        command.exitCode !== 0) || !evidence.commands.some(command =>
        command.command === contract.policy.canonicalCommand)) return false;
  if (!Array.isArray(evidence.pbt) || evidence.pbt.length !== contract.policy.properties.length ||
      !sameUniqueSet(evidence.pbt.map(entry => entry && entry.id),
        contract.policy.properties.map(property => property.id))) return false;
  for (const property of contract.policy.properties) {
    const entry = evidence.pbt.find(candidate => candidate && candidate.id === property.id);
    if (!entry || entry.property !== property.title || entry.seed !== property.seed ||
        entry.cases !== property.cases || entry.counterexample !== null ||
        entry.check !== property.check) return false;
  }
  if (!sameUniqueSet(evidence.requiredArtifacts, expectedArtifacts) ||
      !sameUniqueSet(evidence.artifacts, expectedArtifacts) ||
      !isPlainObject(evidence.artifactPaths) || !isPlainObject(evidence.artifactBindings) ||
      expectedArtifacts.some(id => typeof evidence.artifactPaths[id] !== 'string' ||
        !isPlainObject(evidence.artifactBindings[id]) ||
        !validHashForGate(evidence.artifactBindings[id].sha256)) ||
      !isPlainObject(evidence.capabilityCoverage) ||
      !sameUniqueSet(Object.keys(evidence.capabilityCoverage), contract.policy.validators) ||
      Object.values(evidence.capabilityCoverage).some(result => !isPlainObject(result) ||
        result.status !== 'PASS' || !Array.isArray(result.evidence) ||
        result.evidence.some(item => !item || item.found !== true))) return false;

  if (options.root) {
    const root = path.resolve(options.root);
    const runId = evidence.sourceEvidence.runId;
    if (!/^[a-f0-9]{32}$/u.test(runId || '')) return false;
    try {
      const layout = G3.assertSafeRunRoot(root, G3.g3Layout(root, runId).runDir, runId);
      const artifactPaths = G3.artifactPathsForRun(root, runId, contract);
      const allPaths = { ...artifactPaths, manifest: layout.manifestPath };
      if (expectedArtifacts.some(id => !fs.existsSync(allPaths[id]) ||
          !fs.statSync(allPaths[id]).isFile() ||
          evidence.artifactPaths[id] !== G3.relativeToRoot(allPaths[id], root) ||
          canonicalJson(evidence.artifactBindings[id]) !==
            canonicalJson(G3.bindingFor(allPaths[id], root)))) return false;
      G3.verifyManifest(layout.manifestPath, artifactPaths, root, layout, contract);
      const run = readJson(layout.runPath);
      if (!isPlainObject(run) || run.runId !== runId || !isPlainObject(run.parentExecution) ||
          !isPlainObject(run.initialStore) || !isPlainObject(run.predecessor) ||
          !isPlainObject(run.policy) || !isPlainObject(run.inventory)) return false;
      const executionIdentity = { ...run.parentExecution };
      const identitySha256 = executionIdentity.identitySha256;
      delete executionIdentity.identitySha256;
      if (identitySha256 !== sha256CanonicalJson(executionIdentity) ||
          run.parentExecution.qualificationSha256 !== qualificationSha256 ||
          run.parentExecution.storeSha256 !== run.initialStore.sha256 ||
          run.parentExecution.storeRevision !== run.initialStore.revision ||
          run.parentExecution.g2Sha256 !== g2Sha256 || run.predecessor.sha256 !== g2Sha256 ||
          run.predecessor.gate !== 'G2' || run.predecessor.decision !== 'PASS') return false;
      const expectedSourceEvidence = {
        runId,
        run: G3.relativeToRoot(layout.runPath, root),
        manifest: G3.relativeToRoot(layout.manifestPath, root),
        qualificationSha256: run.parentExecution.qualificationSha256,
        executionIdentitySha256: run.parentExecution.identitySha256,
        g2Sha256: run.predecessor.sha256,
        storeSha256: run.initialStore.sha256,
        storeRevision: run.initialStore.revision,
        policySha256: run.policy.sha256,
        inventorySha256: run.inventory.sha256,
        sourceTreeSha256: run.parentExecution.sourceTreeSha256,
        commandsDigest: run.parentExecution.commandsDigest,
        environmentSha256: run.parentExecution.environmentSha256,
        toolchainSha256: run.parentExecution.toolchainSha256
      };
      if (canonicalJson(evidence.sourceEvidence) !== canonicalJson(expectedSourceEvidence) ||
          run.policy.sha256 !== contract.policySha256 ||
          run.inventory.sha256 !== contract.inventorySha256) return false;
      if (options.qualification) {
        const qualification = options.qualification;
        const sharedFields = [
          'qualificationSha256', 'parentRunnerSha256', 'childRunnerSha256',
          'fixtureAuditRunnerSha256', 'g3PolicySha256', 'g3InventorySha256',
          'dependencyInventorySha256', 'dependencyPolicySha256', 'sourceTreeSha256',
          'scannedFilesDigest', 'environmentSha256', 'g2Sha256', 'toolchainSha256'
        ];
        if (!isPlainObject(qualification) || sharedFields.some(field =>
          run.parentExecution[field] !== qualification[field])) return false;
      }
    } catch (_) { return false; }
  }
  return true;
}

function validateG3ResultCounts(run, checks, defects) {
  const fields = ['checksPassed', 'checksFailed', 'assertionsPassed', 'assertionsFailed'];
  const counts = run.resultCounts;
  if (!isPlainObject(counts) || !fields.every(field => nonNegativeInteger(counts[field]))) {
    blocker(defects, 'g3-result-counts-invalid', 'G3 resultCounts is missing, incomplete, or invalid.');
    return;
  }
  if (checks.some(check => !check || !nonNegativeInteger(check.passed) ||
      !nonNegativeInteger(check.failed))) {
    blocker(defects, 'g3-check-counts-invalid', 'Every G3 check must have typed non-negative counts.');
    return;
  }
  const reconciled = {
    checksPassed: checks.filter(G3.successfulCheck).length,
    checksFailed: checks.filter(check => !G3.successfulCheck(check)).length,
    assertionsPassed: checks.reduce((total, check) => total + check.passed, 0),
    assertionsFailed: checks.reduce((total, check) => total + check.failed, 0)
  };
  if (fields.some(field => counts[field] !== reconciled[field]) ||
      counts.checksPassed !== G3_REQUIRED_CHECKS.length || counts.checksFailed !== 0 ||
      counts.assertionsFailed !== 0) {
    blocker(defects, 'g3-result-counts-mismatch', 'G3 resultCounts does not reconcile to the exact PASS check set.');
  }
}

function aggregateG3Evidence(run, options = {}) {
  const root = path.resolve(options.root || GAME_ROOT);
  const contract = options.contract || G3.loadContract(root);
  const runPath = path.resolve(options.runPath || '');
  const runId = run && run.runId;
  let layout;
  let layoutError = null;
  try { layout = G3.assertSafeRunRoot(root, path.dirname(runPath), runId); }
  catch (error) {
    layoutError = error;
    layout = G3.g3Layout(root, /^[a-f0-9]{32}$/u.test(runId || '') ? runId : '0'.repeat(32));
  }
  run = isPlainObject(run) ? run : {};
  const defects = Array.isArray(run.defects) ? run.defects.slice() : [];
  if (layoutError) blocker(defects, 'g3-run-root-containment', layoutError.message);
  if (!Array.isArray(run.defects)) blocker(defects, 'g3-defects-invalid', 'G3 defects must be an array.');
  const g2Evidence = options.g2Evidence;
  if (!auditableG2Pass(g2Evidence)) {
    blocker(defects, 'g3-g2-prerequisite', 'G2 must be an intact auditable PASS before G3 can pass.');
  }
  if (run.schema !== contract.policy.schemas.run || run.gate !== 'G3' ||
      run.milestone !== contract.policy.milestone || run.decision !== 'PASS' ||
      run.runId !== layout.runId || typeof run.executedAt !== 'string') {
    blocker(defects, 'g3-run-schema', 'G3 run schema or literal PASS header is invalid.');
  }
  const expectedIdentity = options.executionIdentity;
  const expectedParent = expectedIdentity ? {
    ...expectedIdentity, identitySha256: sha256CanonicalJson(expectedIdentity)
  } : null;
  if (expectedParent && canonicalJson(run.parentExecution) !== canonicalJson(expectedParent)) {
    blocker(defects, 'g3-execution-identity', 'G3 run parent execution identity diverges.');
  }
  if (!isPlainObject(run.policy) || run.policy.sha256 !== contract.policySha256 ||
      run.policy.schema !== contract.policy.schema ||
      run.policy.path !== G3.relativeToRoot(contract.policyPath, root) ||
      !isPlainObject(run.inventory) || run.inventory.sha256 !== contract.inventorySha256 ||
      run.inventory.schema !== contract.inventory.schema ||
      run.inventory.path !== G3.relativeToRoot(contract.inventoryPath, root)) {
    blocker(defects, 'g3-policy-inventory-binding', 'G3 run policy or inventory binding is invalid.');
  }
  const g2Sha256 = g2Evidence ? sha256CanonicalJson(g2Evidence) : null;
  if (!isPlainObject(run.predecessor) || run.predecessor.gate !== 'G2' ||
      run.predecessor.decision !== 'PASS' || run.predecessor.sha256 !== g2Sha256 ||
      !isPlainObject(run.initialStore) || (expectedIdentity &&
        (run.initialStore.sha256 !== expectedIdentity.storeSha256 ||
         run.initialStore.revision !== expectedIdentity.storeRevision))) {
    blocker(defects, 'g3-predecessor-store-binding', 'G3 predecessor or initial store binding is invalid.');
  }

  const checks = Array.isArray(run.checks) ? run.checks : [];
  const occurrences = new Map();
  for (const check of checks) {
    const name = check && typeof check.name === 'string' ? check.name : null;
    if (!name) continue;
    if (!occurrences.has(name)) occurrences.set(name, []);
    occurrences.get(name).push(check);
  }
  const definitions = G3.commandDefinitions(root, layout, contract);
  const expectedCommands = G3.commandManifest(definitions, contract.inventory.requiredChecks);
  if (canonicalJson(run.commandManifest) !== canonicalJson(expectedCommands) ||
      (expectedIdentity && sha256CanonicalJson(expectedCommands) !== expectedIdentity.commandsDigest)) {
    blocker(defects, 'g3-command-manifest', 'G3 command manifest diverges from policy or identity.');
  }
  const artifactPaths = G3.artifactPathsForRun(root, layout.runId, contract);
  for (const checkId of contract.inventory.requiredChecks) {
    const entries = occurrences.get(checkId) || [];
    if (entries.length !== 1) {
      blocker(defects, `g3-check-cardinality-${checkId}`,
        `G3 check must occur exactly once: ${checkId}`);
      continue;
    }
    const check = entries[0];
    if (!G3.successfulCheck(check)) blocker(defects, `g3-check-failed-${checkId}`,
      `G3 check did not report typed PASS: ${checkId}`);
    const logId = contract.inventory.checkLogs[checkId].id;
    if (check.command !== expectedCommands[checkId] || check.workingDirectory !== 'nsfw-game' ||
        check.log !== G3.relativeToRoot(artifactPaths[logId], root)) {
      blocker(defects, `g3-check-provenance-${checkId}`,
        `G3 check command or log provenance diverges: ${checkId}`);
    }
    if (fs.existsSync(artifactPaths[logId]) && fs.statSync(artifactPaths[logId]).isFile()) {
      const text = fs.readFileSync(artifactPaths[logId], 'utf8');
      if (!text.includes(`$ ${expectedCommands[checkId]}\n[exitCode=0]\n`)) {
        blocker(defects, `g3-check-log-${checkId}`,
          `G3 check log omits its exact invocation: ${checkId}`);
      }
    }
  }
  for (const name of occurrences.keys()) if (!contract.inventory.requiredChecks.includes(name)) {
    blocker(defects, `g3-extra-check-${name}`, `Unexpected G3 check is present: ${name}`);
  }
  if (checks.length !== contract.inventory.requiredChecks.length) {
    blocker(defects, 'g3-check-set', 'G3 must contain the exact frozen check set.');
  }
  validateG3ResultCounts(run, checks, defects);
  for (const field of ['missingPaths', 'runtimeErrors', 'blockers']) {
    if (!Array.isArray(run[field]) || run[field].length !== 0) {
      blocker(defects, `g3-${field}`, `G3 run reports non-empty ${field}.`);
    }
  }
  if (Array.isArray(run.defects) && run.defects.length !== 0) {
    blocker(defects, 'g3-run-defects', 'G3 run contains defects.');
  }

  const browserValidation = G3.validateBrowserReport(layout.browserReportPath, layout, contract);
  defects.push(...browserValidation.defects);
  const fixtureValidation = fs.existsSync(layout.fixtureAuditPath) && fs.existsSync(layout.browserReportPath)
    ? G3.validateFixtureAuditReport(layout.fixtureAuditPath, layout.browserReportPath,
      layout.runId, contract, path.join(root, G3.HARNESS_FILE))
    : { audit: null, defects: [G3.defect('g3-fixture-audit-missing', 'G3 fixture audit is missing.')] };
  defects.push(...fixtureValidation.defects);
  const propertyLogId = contract.inventory.checkLogs['task9-node'].id;
  const propertyEvidence = G3.parsePropertyEvidence(artifactPaths[propertyLogId], contract);
  defects.push(...propertyEvidence.defects);
  if (canonicalJson(run.properties) !== canonicalJson(propertyEvidence.pbt)) {
    blocker(defects, 'g3-property-run-binding', 'G3 run property evidence diverges from its bound log.');
  }

  let manifest = null;
  try {
    manifest = G3.verifyManifest(layout.manifestPath, artifactPaths, root, layout, contract);
  } catch (error) {
    blocker(defects, 'g3-manifest-invalid', error.message);
  }
  const expectedPreRun = Object.fromEntries(Object.entries(artifactPaths).filter(([id]) => id !== 'run'));
  let currentPreRunBindings = {};
  try { currentPreRunBindings = G3.bindingsFor(expectedPreRun, root); }
  catch (error) { blocker(defects, 'g3-artifact-bindings-invalid', error.message); }
  const inventorySha256 = sha256CanonicalJson(currentPreRunBindings);
  if (!isPlainObject(run.artifactBindings) ||
      canonicalJson(run.artifactBindings) !== canonicalJson(currentPreRunBindings) ||
      run.artifactInventorySha256 !== inventorySha256 || !isPlainObject(run.manifest) ||
      run.manifest.path !== G3.relativeToRoot(layout.manifestPath, root) ||
      run.manifest.schema !== contract.policy.schemas.manifest ||
      run.manifest.artifactInventorySha256 !== inventorySha256 ||
      (manifest && manifest.artifactInventorySha256 !== inventorySha256)) {
    blocker(defects, 'g3-artifact-inventory-binding', 'G3 run artifact inventory binding is invalid.');
  }

  const requiredArtifacts = [...Object.keys(artifactPaths), 'manifest'];
  const allArtifactPaths = { ...artifactPaths, manifest: layout.manifestPath };
  const artifacts = requiredArtifacts.filter(id => fs.existsSync(allArtifactPaths[id]) &&
    fs.statSync(allArtifactPaths[id]).isFile());
  const relativePaths = Object.fromEntries(Object.entries(allArtifactPaths)
    .map(([id, filePath]) => [id, G3.relativeToRoot(filePath, root)]));
  const artifactBindings = {};
  if (manifest) Object.assign(artifactBindings, manifest.files);
  if (fs.existsSync(layout.manifestPath)) artifactBindings.manifest = G3.bindingFor(layout.manifestPath, root);

  const testResults = contract.inventory.requiredChecks.map(name => {
    const check = (occurrences.get(name) || [])[0];
    return {
      name,
      status: G3.successfulCheck(check) ? 'PASS' : 'FAIL',
      command: check && check.command || null,
      assertionsPassed: check && nonNegativeInteger(check.passed) ? check.passed : 0,
      assertionsFailed: check && nonNegativeInteger(check.failed) ? check.failed : 1,
      log: check && check.log || null
    };
  });
  const qualificationSha256 = expectedIdentity && expectedIdentity.qualificationSha256 ||
    run.parentExecution && run.parentExecution.qualificationSha256 || null;
  const defectIds = new Set(defects.map(defect => defect && defect.id).filter(Boolean));
  const checkEvidencePasses = checkId => {
    const entries = occurrences.get(checkId) || [];
    return entries.length === 1 && G3.successfulCheck(entries[0]) &&
      !['cardinality', 'failed', 'provenance', 'log'].some(kind =>
        defectIds.has(`g3-check-${kind}-${checkId}`));
  };
  const parentIdentityMatches = Boolean(expectedParent) &&
    canonicalJson(run.parentExecution) === canonicalJson(expectedParent) &&
    !defectIds.has('g3-execution-identity');
  const predecessorMatches = auditableG2Pass(g2Evidence) &&
    !defectIds.has('g3-g2-prerequisite') &&
    !defectIds.has('g3-predecessor-store-binding');
  const manifestMatches = Boolean(manifest) && !defectIds.has('g3-manifest-invalid');
  const inventoryMatches = manifestMatches &&
    !defectIds.has('g3-artifact-bindings-invalid') &&
    !defectIds.has('g3-artifact-inventory-binding');
  const coverageEvidence = {
    'g2-predecessor': [
      { check: 'recorded G2 PASS', found: auditableG2Pass(g2Evidence) },
      { check: 'run.predecessor', found: predecessorMatches }
    ],
    'execution-identity': [
      { check: 'run.parentExecution', found: parentIdentityMatches },
      { check: 'policy and inventory identity', found: !defectIds.has('g3-policy-inventory-binding') },
      { check: 'canonical command manifest', found: !defectIds.has('g3-command-manifest') }
    ],
    'run-root-containment': [
      { check: 'physical .g3-runs/<runId> root', found: !layoutError }
    ],
    'artifact-manifest': [
      { check: 'manifest files and hashes', found: manifestMatches },
      { check: 'artifact inventory and bindings', found: inventoryMatches }
    ],
    'browser-schema': [
      { check: 'task9-browser', found: checkEvidencePasses('task9-browser') },
      { check: 'browser report and screenshots', found: browserValidation.defects.length === 0 }
    ],
    'property-evidence': [
      { check: 'task9-node', found: checkEvidencePasses('task9-node') },
      { check: 'fixed-seed property log', found: propertyEvidence.defects.length === 0 &&
        !defectIds.has('g3-property-run-binding') }
    ],
    'fixture-boundary': [
      { check: 'fixture-audit', found: checkEvidencePasses('fixture-audit') },
      { check: 'fixture audit report', found: fixtureValidation.defects.length === 0 }
    ],
    'store-cas': [
      { check: 'gate-tooling', found: checkEvidencePasses('gate-tooling') },
      { check: 'run.initialStore', found: !defectIds.has('g3-predecessor-store-binding') }
    ],
    'commit-readback': [
      { check: 'gate-tooling', found: checkEvidencePasses('gate-tooling') },
      { check: 'hash-bound run inventory', found: inventoryMatches },
      { check: 'parent execution identity', found: parentIdentityMatches }
    ],
    idempotency: [
      { check: 'gate-tooling', found: checkEvidencePasses('gate-tooling') },
      { check: 'qualification identity', found: parentIdentityMatches && predecessorMatches &&
        validHashForGate(qualificationSha256) }
    ]
  };
  const capabilityCoverage = Object.fromEntries(contract.policy.validators.map(id => {
    const evidence = coverageEvidence[id] || [{ check: id, found: false }];
    return [id, { status: evidence.every(item => item.found) ? 'PASS' : 'FAIL', evidence }];
  }));
  return {
    gate: 'G3',
    milestone: contract.policy.milestone,
    requirements: contract.policy.requirements,
    executedAt: run.executedAt,
    commands: checks.map(check => ({
      command: check && check.command,
      workingDirectory: check && check.workingDirectory,
      exitCode: check && check.exitCode
    })).concat({
      command: contract.policy.canonicalCommand,
      workingDirectory: 'nsfw-game',
      exitCode: 0
    }),
    environment: run.toolchain || {},
    testResults,
    resultCounts: run.resultCounts || {},
    pbt: propertyEvidence.pbt,
    defects,
    requiredArtifacts,
    artifacts,
    artifactPaths: relativePaths,
    artifactBindings,
    missingPaths: Array.isArray(run.missingPaths) ? run.missingPaths : [],
    capabilityCoverage,
    sourceEvidence: {
      runId: layout.runId,
      run: relativePaths.run,
      manifest: relativePaths.manifest,
      qualificationSha256,
      executionIdentitySha256: run.parentExecution && run.parentExecution.identitySha256 || null,
      g2Sha256,
      storeSha256: run.initialStore && run.initialStore.sha256 || null,
      storeRevision: run.initialStore && run.initialStore.revision,
      policySha256: contract.policySha256,
      inventorySha256: contract.inventorySha256,
      sourceTreeSha256: run.parentExecution && run.parentExecution.sourceTreeSha256 || null,
      commandsDigest: run.parentExecution && run.parentExecution.commandsDigest || null,
      environmentSha256: run.parentExecution && run.parentExecution.environmentSha256 || null,
      toolchainSha256: run.parentExecution && run.parentExecution.toolchainSha256 || null
    }
  };
}

function rebuildG3EvidenceFromArtifacts(evidence, options) {
  const root = path.resolve(options.root);
  const contract = options.contract || G3.loadContract(root);
  const runId = evidence && evidence.sourceEvidence && evidence.sourceEvidence.runId;
  const layout = G3.assertSafeRunRoot(root, G3.g3Layout(root, runId).runDir, runId);
  const run = readJson(layout.runPath);
  if (!isPlainObject(run.parentExecution)) throw new Error('G3 run parent execution is missing');
  const executionIdentity = { ...run.parentExecution };
  const identitySha256 = executionIdentity.identitySha256;
  delete executionIdentity.identitySha256;
  if (identitySha256 !== sha256CanonicalJson(executionIdentity)) {
    throw new Error('G3 run parent execution hash differs');
  }
  if (options.executionIdentity) {
    verifyG3ExecutionIdentity(run.parentExecution, {
      ...options.executionIdentity,
      identitySha256: sha256CanonicalJson(options.executionIdentity)
    });
  }
  const input = aggregateG3Evidence(run, {
    root,
    runPath: layout.runPath,
    contract,
    g2Evidence: options.g2Evidence,
    executionIdentity: options.executionIdentity || executionIdentity
  });
  return createGateEvidence(input, () => run.executedAt, 'G3');
}

function hasExactG3HistoryBinding(store, evidence) {
  if (!isPlainObject(store) || !Array.isArray(store.history) || !isPlainObject(evidence)) return false;
  const expected = {
    type: 'GATE_RECORDED',
    gate: 'G3',
    at: evidence.recordedAt,
    decision: 'PASS',
    runId: evidence.sourceEvidence.runId,
    executionIdentitySha256: evidence.sourceEvidence.executionIdentitySha256,
    qualificationSha256: evidence.sourceEvidence.qualificationSha256
  };
  const events = store.history.filter(item => item && item.type === 'GATE_RECORDED' && item.gate === 'G3');
  return events.length === 1 && canonicalJson(events[0]) === canonicalJson(expected);
}

function assertG3EvidenceMatchesArtifacts(evidence, options) {
  const qualificationSha256 = options.qualification.qualificationSha256;
  const g2Sha256 = sha256CanonicalJson(options.g2Evidence);
  const rebuilt = rebuildG3EvidenceFromArtifacts(evidence, options);
  if (rebuilt.decision !== 'PASS' || canonicalJson(rebuilt) !== canonicalJson(evidence) ||
      !auditableG3Pass(evidence, qualificationSha256, g2Sha256, {
        root: options.root,
        contract: options.contract,
        qualification: options.qualification
      })) {
    throw new Error('G3 physical evidence, inventory, bindings, or provenance drifted before commit');
  }
  if (options.candidate && canonicalJson(options.candidate.gates.G3) !== canonicalJson(evidence)) {
    throw new Error('G3 candidate evidence differs from the physically revalidated evidence');
  }
  if (options.store && !hasExactG3HistoryBinding(options.store, evidence)) {
    throw new Error('G3 store history differs from its immutable run provenance');
  }
  return true;
}

function publishG3AliasesBestEffort(root, runId, artifactPaths, options = {}) {
  const contract = options.contract || G3.loadContract(root);
  const aliases = {
    [artifactPaths.run]: path.join(root, 'gate-evidence', 'encounters-g3-run.json'),
    [artifactPaths.browserReport]: path.join(root, 'test', 'artifacts', 'g3-browser-report.json'),
    [artifactPaths.fixtureAudit]: path.join(root, 'test', 'artifacts', 'g3-fixture-audit.json')
  };
  for (const [key, viewport] of Object.entries(contract.inventory.browser.viewports)) {
    aliases[artifactPaths[viewport.id]] = path.join(root, 'test', 'screenshots', 'g3', viewport.file);
  }
  for (const [checkId, log] of Object.entries(contract.inventory.checkLogs)) {
    aliases[artifactPaths[log.id]] = path.join(root, 'gate-evidence', 'logs', log.file);
  }
  const failures = [];
  for (const [source, target] of Object.entries(aliases)) {
    let temporary = null;
    try {
      if (!pathIsContained(root, source) || !pathIsContained(root, target)) {
        throw new Error('G3 compatibility alias escapes the game root');
      }
      assertNoLinkedPathComponents(source, { label: 'G3 alias source', type: 'file' });
      assertNoLinkedPathComponents(target, {
        label: 'G3 alias target', allowMissing: true, type: 'file'
      });
      if (options.publishAlias) options.publishAlias(source, target, { runId });
      else {
        const parent = path.dirname(target);
        assertNoLinkedPathComponents(parent, {
          label: 'G3 alias parent', allowMissing: true
        });
        fs.mkdirSync(parent, { recursive: true });
        assertNoLinkedPathComponents(parent, { label: 'G3 alias parent', type: 'directory' });
        assertNoLinkedPathComponents(target, {
          label: 'G3 alias target', allowMissing: true, type: 'file'
        });
        temporary = path.join(parent, `.${path.basename(target)}.${runId}.tmp`);
        assertNoLinkedPathComponents(temporary, {
          label: 'G3 alias temporary', allowMissing: true, type: 'file'
        });
        fs.copyFileSync(source, temporary, fs.constants.COPYFILE_EXCL);
        assertNoLinkedPathComponents(temporary, { label: 'G3 alias temporary', type: 'file' });
        assertNoLinkedPathComponents(source, { label: 'G3 alias source', type: 'file' });
        if (sha256File(source) !== sha256File(temporary)) {
          throw new Error('G3 compatibility alias copy hash differs from its source');
        }
        assertNoLinkedPathComponents(parent, { label: 'G3 alias parent', type: 'directory' });
        assertNoLinkedPathComponents(target, {
          label: 'G3 alias target', allowMissing: true, type: 'file'
        });
        fs.renameSync(temporary, target);
        temporary = null;
        assertNoLinkedPathComponents(target, { label: 'G3 alias target', type: 'file' });
      }
    } catch (error) {
      if (temporary) {
        try {
          assertNoLinkedPathComponents(path.dirname(temporary), {
            label: 'G3 alias cleanup parent', type: 'directory'
          });
          fs.rmSync(temporary, { force: true });
        } catch (_) { /* unsafe or failed post-alias cleanup remains best effort */ }
      }
      failures.push({ target, error: error.message });
    }
  }
  return failures;
}

function executeCanonicalG3(options = {}) {
  const root = path.resolve(options.root || GAME_ROOT);
  const storePath = path.resolve(options.storePath || DEFAULT_STORE);
  if (!options.allowDifferentCwd && path.resolve(process.cwd()) !== root) {
    throw new Error('execute-g3 must run from the nsfw-game directory');
  }
  assertG3StoreTopology(root, storePath);
  const requiredFiles = [G3.PARENT_FILE, G3.CHILD_FILE, G3.FIXTURE_AUDIT_FILE,
    G3.POLICY_FILE, G3.INVENTORY_FILE, G3.HARNESS_FILE];
  for (const relativePath of requiredFiles) {
    const filePath = path.join(root, relativePath);
    if (!pathIsContained(root, filePath)) {
      throw new Error(`canonical G3 source escapes the game root: ${relativePath}`);
    }
    assertNoLinkedPathComponents(filePath, { label: relativePath, type: 'file' });
    G3.assertNoLinks(root, filePath, { label: relativePath });
  }
  const contract = G3.loadContract(root);
  const executionLock = acquireDirectoryLock(
    path.join(root, 'gate-evidence', '.g3-execution.lock'), 'execute-g3');
  let committed = false;
  try {
    const baseline = storeSnapshot(storePath);
    const g2Evidence = baseline.store.gates.G2;
    if (!auditableG2Pass(g2Evidence)) throw new Error('G2 must be an intact auditable PASS before execute-g3');
    validateG2PhysicalArtifacts(root, g2Evidence);
    const cleanEnvironment = G3.minimalEnvironment(options.environment || process.env, contract.policy);
    const captureG3Attestation = options.captureAttestation || G3.captureDependencyAttestation;
    const attestation = captureG3Attestation(root, cleanEnvironment, options);
    const captureG3Toolchain = options.captureToolchain || ((gameRoot, environment, invocationOptions) =>
      G3.captureToolchain(gameRoot, environment, invocationOptions));
    const toolchain = captureG3Toolchain(root, cleanEnvironment, options);
    const qualification = createG3Qualification({
      root, contract, attestation, toolchain, g2Evidence, environment: cleanEnvironment
    });
    if (baseline.store.gates.G3) {
      let identicalQualification = false;
      try {
        identicalQualification = auditableG3Pass(baseline.store.gates.G3,
          qualification.qualificationSha256, baseline.g2Sha256, {
            root, contract, qualification
          });
        if (identicalQualification) {
          assertG3EvidenceMatchesArtifacts(baseline.store.gates.G3, {
            root, contract, qualification, g2Evidence, store: baseline.store
          });
        }
      } catch (_) { identicalQualification = false; }
      if (identicalQualification) {
        try { console.log('PASS: G3 already recorded for the identical qualification; no-op'); } catch (_) {}
        return 0;
      }
      throw new Error('G3 is already recorded for a different identity; explicit requalification is required');
    }

    const randomBytes = options.randomBytes || crypto.randomBytes;
    const runId = randomBytes(16).toString('hex');
    const nonce = randomBytes(32).toString('hex');
    const layout = G3.g3Layout(root, runId);
    assertNoLinkedPathComponents(layout.runsRoot, {
      label: 'G3 runs root', allowMissing: true
    });
    assertNoLinkedPathComponents(layout.runDir, {
      label: 'G3 run root', allowMissing: true
    });
    fs.mkdirSync(layout.runsRoot, { recursive: true });
    assertNoLinkedPathComponents(layout.runsRoot, {
      label: 'G3 runs root', type: 'directory'
    });
    fs.mkdirSync(layout.runDir);
    fs.mkdirSync(layout.logs);
    fs.mkdirSync(layout.screenshots);
    G3.assertSafeRunRoot(root, layout.runDir, runId);
    const commands = G3.commandManifest(
      G3.commandDefinitions(root, layout, contract), contract.inventory.requiredChecks);
    const identity = createG3ExecutionIdentity({
      root, runId, nonce, layout, baseline, attestation, toolchain, contract, qualification
    });
    const attempt = {
      schema: contract.policy.schemas.attempt,
      protocol: G3_EXECUTION_PROTOCOL,
      runId,
      startedAt: new Date().toISOString(),
      executionIdentity: identity,
      qualification,
      commandManifest: commands,
      policy: { path: G3.relativeToRoot(contract.policyPath, root), sha256: contract.policySha256 },
      inventory: { path: G3.relativeToRoot(contract.inventoryPath, root), sha256: contract.inventorySha256 },
      initialStore: { sha256: baseline.storeSha256, revision: baseline.revision },
      predecessor: { gate: 'G2', decision: 'PASS', sha256: baseline.g2Sha256 }
    };
    G3.writeJsonAtomic(layout.attemptPath, attempt, { exclusive: true });
    const context = {
      protocol: G3_EXECUTION_PROTOCOL,
      nonce,
      runDir: layout.runDir,
      executionIdentity: identity
    };
    const childEnvironment = G3.minimalEnvironment(options.environment || process.env,
      contract.policy, { [G3_PARENT_CONTEXT_ENV]: JSON.stringify(context) });
    const completed = (options.spawnSync || childProcess.spawnSync)(
      process.execPath,
      [path.join(root, G3.CHILD_FILE)],
      {
        cwd: root,
        stdio: options.stdio || 'inherit',
        encoding: options.stdio ? undefined : 'utf8',
        errors: 'replace',
        windowsHide: true,
        env: childEnvironment,
        timeout: contract.policy.timeouts.parentChildMs,
        killSignal: 'SIGTERM'
      }
    );
    const childExit = completed && Number.isInteger(completed.status) ? completed.status : 1;
    if (!completed || childExit !== 0 || completed.signal || completed.error) {
      const reason = completed && completed.error && completed.error.code === 'ETIMEDOUT'
        ? 'timeout' : completed && completed.signal ? `signal ${completed.signal}`
          : completed && completed.error ? `spawn error ${completed.error.message || completed.error.code || 'unknown'}`
            : `exit ${childExit}`;
      throw new Error(`canonical encounter_gate_runner.js failed with ${reason}`);
    }

    assertG3StoreTopology(root, storePath);
    for (const relativePath of requiredFiles) {
      assertNoLinkedPathComponents(path.join(root, relativePath), {
        label: relativePath, type: 'file'
      });
    }
    const afterStore = storeSnapshot(storePath);
    validateG2PhysicalArtifacts(root, afterStore.store.gates.G2);
    const afterAttestation = captureG3Attestation(root, cleanEnvironment, options);
    const afterToolchain = captureG3Toolchain(root, cleanEnvironment, options);
    const currentQualification = createG3Qualification({
      root, contract: G3.loadContract(root), attestation: afterAttestation,
      toolchain: afterToolchain, g2Evidence: afterStore.store.gates.G2,
      environment: cleanEnvironment
    });
    if (canonicalJson(currentQualification) !== canonicalJson(qualification)) {
      throw new Error('G3 qualification identity drift');
    }
    const currentIdentity = createG3ExecutionIdentity({
      root, runId, nonce, layout, baseline: afterStore, attestation: afterAttestation,
      toolchain: afterToolchain, contract: G3.loadContract(root), qualification: currentQualification
    });
    verifyG3ExecutionIdentity(currentIdentity, identity);
    const run = readJson(layout.runPath);
    verifyG3ExecutionIdentity(run.parentExecution, {
      ...identity, identitySha256: sha256CanonicalJson(identity)
    });
    const input = aggregateG3Evidence(run, {
      root, runPath: layout.runPath, contract, g2Evidence, executionIdentity: identity
    });
    const evidence = createGateEvidence(input, () => run.executedAt, 'G3');
    if (evidence.decision !== 'PASS') {
      throw new Error('G3 evidence failed parent validation; quality store was not changed');
    }
    const candidate = JSON.parse(JSON.stringify(baseline.store));
    candidate.gates.G3 = evidence;
    candidate.history.push({
      type: 'GATE_RECORDED', gate: 'G3', at: evidence.recordedAt, decision: 'PASS',
      runId, executionIdentitySha256: sha256CanonicalJson(identity),
      qualificationSha256: qualification.qualificationSha256
    });
    candidate.revision = baseline.revision + 1;
    const commitOptions = { ...(options.commitOptions || {}) };
    const callerBeforeCommit = commitOptions.beforeCommit;
    const callerBeforeCas = commitOptions.beforeCas;
    const revalidateTransaction = transaction => {
      assertG3StoreTopology(root, storePath);
      for (const relativePath of requiredFiles) {
        assertNoLinkedPathComponents(path.join(root, relativePath), {
          label: relativePath, type: 'file'
        });
      }
      const commitContract = G3.loadContract(root);
      const commitG2Evidence = transaction.current.store.gates.G2;
      validateG2PhysicalArtifacts(root, commitG2Evidence);
      const commitAttestation = captureG3Attestation(root, cleanEnvironment, options);
      const commitToolchain = captureG3Toolchain(root, cleanEnvironment, options);
      const commitQualification = createG3Qualification({
        root, contract: commitContract, attestation: commitAttestation,
        toolchain: commitToolchain, g2Evidence: commitG2Evidence,
        environment: cleanEnvironment
      });
      if (canonicalJson(commitQualification) !== canonicalJson(qualification)) {
        throw new Error('G3 qualification identity drift during pre-commit validation');
      }
      const commitIdentity = createG3ExecutionIdentity({
        root, runId, nonce, layout, baseline: transaction.current,
        attestation: commitAttestation, toolchain: commitToolchain,
        contract: commitContract, qualification: commitQualification
      });
      verifyG3ExecutionIdentity(commitIdentity, identity);
      assertG3EvidenceMatchesArtifacts(evidence, {
        root,
        contract: commitContract,
        qualification: commitQualification,
        g2Evidence: commitG2Evidence,
        executionIdentity: identity,
        candidate,
        store: candidate
      });
    };
    commitOptions.beforeCommit = transaction => {
      if (callerBeforeCommit) callerBeforeCommit(transaction);
      revalidateTransaction(transaction);
    };
    commitOptions.beforeCas = transaction => {
      if (callerBeforeCas) callerBeforeCas(transaction);
      revalidateTransaction(transaction);
    };
    commitOptions.storeCapability = PRIVATE_STORE_WRITE_CAPABILITY;
    const committedStore = commitStoreCas(storePath, candidate, baseline, commitOptions);
    committed = true;
    const readBack = storeSnapshot(storePath);
    if (readBack.revision !== candidate.revision || readBack.storeSha256 !== committedStore.sha256 ||
        canonicalJson(readBack.store.gates.G3) !== canonicalJson(evidence) ||
        !auditableG3Pass(readBack.store.gates.G3,
          qualification.qualificationSha256, baseline.g2Sha256, {
            root, contract, qualification
          })) {
      throw new Error('G3 committed read-back validation failed');
    }
    assertG3EvidenceMatchesArtifacts(readBack.store.gates.G3, {
      root, contract, qualification, g2Evidence,
      executionIdentity: identity, candidate, store: readBack.store
    });
    const artifactPaths = G3.artifactPathsForRun(root, runId, contract);
    const aliasFailures = publishG3AliasesBestEffort(root, runId, artifactPaths, {
      ...options, contract
    });
    if (aliasFailures.length) {
      try { console.warn(`WARN: G3 committed; ${aliasFailures.length} compatibility alias(es) were not published`); }
      catch (_) { /* post-commit reporting is best effort */ }
    }
    try { console.log('PASS: G3 recorded; Final Arc UNLOCKED'); } catch (_) {}
    return 0;
  } finally {
    try { releaseDirectoryLock(executionLock); }
    catch (error) { if (!committed) throw error; }
  }
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function sha256CanonicalJson(value) {
  return crypto.createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}
function bytesSha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function storeSnapshot(filePath) {
  const bytes = fs.existsSync(filePath) ? fs.readFileSync(filePath) : Buffer.alloc(0);
  const store = bytes.length ? JSON.parse(bytes.toString('utf8')) : emptyStore();
  store.revision = nonNegativeInteger(store.revision) ? store.revision : 0;
  store.gates = store.gates || {}; store.debtRoutes = store.debtRoutes || []; store.history = store.history || [];
  return {
    bytes, store, storeSha256: bytesSha256(bytes), revision: store.revision,
    g1Sha256: sha256CanonicalJson(store.gates.G1 || null),
    g2Sha256: sha256CanonicalJson(store.gates.G2 || null)
  };
}

const ACTIVE_DIRECTORY_LOCKS = new WeakMap();

function acquireDirectoryLock(lockPath, operation, runId = null) {
  const parent = path.dirname(lockPath);
  assertNoLinkedPathComponents(parent, {
    label: `lock parent for ${operation}`, allowMissing: true
  });
  assertNoLinkedPathComponents(lockPath, {
    label: `lock path for ${operation}`, allowMissing: true
  });
  fs.mkdirSync(parent, { recursive: true });
  assertNoLinkedPathComponents(parent, {
    label: `lock parent for ${operation}`, type: 'directory'
  });
  assertNoLinkedPathComponents(lockPath, {
    label: `lock path for ${operation}`, allowMissing: true
  });
  try { fs.mkdirSync(lockPath); } catch (error) {
    if (error && error.code === 'EEXIST') throw new Error(`lock is already held or orphaned: ${lockPath}`);
    throw error;
  }
  assertNoLinkedPathComponents(lockPath, {
    label: `lock path for ${operation}`, type: 'directory'
  });
  const owner = {
    token: crypto.randomBytes(16).toString('hex'), pid: process.pid,
    machine: process.env.COMPUTERNAME || process.env.HOSTNAME || 'unknown',
    acquiredAt: new Date().toISOString(), operation, runId
  };
  try { fs.writeFileSync(path.join(lockPath, 'owner.json'), serializeJson(owner), { encoding: 'utf8', flag: 'wx' }); }
  catch (error) { try { fs.rmSync(lockPath, { recursive: true }); } catch (_) {} throw error; }
  const lock = { path: lockPath, owner };
  ACTIVE_DIRECTORY_LOCKS.set(lock, { path: lockPath, token: owner.token });
  return lock;
}
function releaseDirectoryLock(lock) {
  if (!lock) return;
  const acquired = ACTIVE_DIRECTORY_LOCKS.get(lock);
  if (!acquired) throw new Error('release requires the acquired lock handle');
  if (lock.path !== acquired.path || !lock.owner || lock.owner.token !== acquired.token) {
    throw new Error(`acquired lock handle was altered: ${acquired.path}`);
  }
  assertNoLinkedPathComponents(acquired.path, {
    label: 'acquired lock path', type: 'directory'
  });
  assertNoLinkedPathComponents(path.join(acquired.path, 'owner.json'), {
    label: 'acquired lock owner', type: 'file'
  });
  let current;
  try { current = readJson(path.join(acquired.path, 'owner.json')); }
  catch (error) { throw new Error(`lock ownership cannot be verified: ${acquired.path}`); }
  if (current.token !== acquired.token) throw new Error(`lock ownership changed: ${acquired.path}`);
  fs.rmSync(acquired.path, { recursive: true });
  ACTIVE_DIRECTORY_LOCKS.delete(lock);
}
function withStoreLock(filePath, operation, callback, options = {}) {
  const lock = acquireDirectoryLock(`${filePath}.lock`, operation);
  try {
    return callback(lock);
  } finally {
    try { (options.releaseLock || releaseDirectoryLock)(lock); }
    catch (_) { /* A failed cleanup leaves an orphan lock, which fails future writers closed. */ }
  }
}

function createGateEvidence(input, now, gateId) {
  const evaluated = evaluateQualityGate(input);
  const recordedAt = now();
  return {
    schemaVersion: 1, gate: gateId, milestone: input.milestone,
    requirements: input.requirements || [], executedAt: input.executedAt || recordedAt, recordedAt,
    commands: input.commands || [], environment: input.environment || {}, testResults: evaluated.testResults,
    assertionCounts: { passed: evaluated.assertionsPassed, failed: evaluated.assertionsFailed },
    resultCounts: input.resultCounts || {}, pbt: input.pbt || [], defects: evaluated.defects,
    blockerDefects: evaluated.blockerDefects, requiredArtifacts: evaluated.requiredArtifacts,
    artifacts: evaluated.artifacts, artifactPaths: input.artifactPaths || {},
    artifactBindings: input.artifactBindings || {}, missingArtifacts: evaluated.missingArtifacts,
    missingPaths: input.missingPaths || [], capabilityCoverage: input.capabilityCoverage || {},
    sourceEvidence: input.sourceEvidence || {}, decision: evaluated.decision,
    nextMilestoneLock: { milestone: NEXT_MILESTONE[gateId], locked: !evaluated.nextMilestoneUnlocked }
  };
}
function mutateStore(filePath, operation, mutator, capability) {
  return withStoreLock(filePath, operation, () => {
    const store = loadStore(filePath);
    const result = mutator(store);
    store.revision += 1;
    writeJsonAtomic(filePath, store, { storeCapability: capability });
    return result;
  });
}

function recordGate(input, filePath = DEFAULT_STORE, now = () => new Date().toISOString(), capability) {
  requireAuthoritativeStoreCapability(filePath, capability);
  const gateId = input.gate || input.gateId;
  if (gateId === 'G2' && capability !== PRIVATE_G2_RECORD_CAPABILITY) {
    throw new Error('G2 can only be recorded by the private execute-g2 capability');
  }
  if (gateId === 'G3' && capability !== PRIVATE_G3_RECORD_CAPABILITY) {
    throw new Error('G3 can only be recorded by the private execute-g3 capability');
  }
  if (!gateId || !RECORDABLE_GATES.has(gateId)) throw new Error(`unknown gate: ${gateId}`);
  return mutateStore(filePath, `recordGate:${gateId}`, store => {
    const evidence = createGateEvidence(input, now, gateId);
    store.gates[gateId] = evidence;
    store.history.push({ type: 'GATE_RECORDED', gate: gateId, at: evidence.recordedAt, decision: evidence.decision });
    return evidence;
  }, capability);
}

function reopenGateForBlocker(filePath, gateId, defect, now = () => new Date().toISOString(), capability) {
  requireAuthoritativeStoreCapability(filePath, capability);
  return mutateStore(filePath, `reopenGateForBlocker:${gateId}`, store => {
    const existing = store.gates[gateId];
    if (!existing) throw new Error(`cannot reopen unrecorded gate: ${gateId}`);
    if (existing.decision !== 'PASS') throw new Error(`gate ${gateId} is not a previous PASS`);
    const blockerDefect = { ...defect, severity: 'BLOCKER' }; const reopenedAt = now();
    const reevaluated = evaluateQualityGate({ milestone: existing.milestone,
      testResults: existing.testResults, defects: [...existing.defects, blockerDefect],
      requiredArtifacts: existing.requiredArtifacts, artifacts: existing.artifacts });
    const reopened = { ...existing, defects: reevaluated.defects,
      blockerDefects: reevaluated.blockerDefects, decision: reevaluated.decision,
      reopenedAt, reopenReason: blockerDefect.id || blockerDefect.summary,
      nextMilestoneLock: { ...existing.nextMilestoneLock, locked: true } };
    store.gates[gateId] = reopened;
    store.history.push({ type: 'GATE_REOPENED', gate: gateId, at: reopenedAt,
      defectId: blockerDefect.id || null, decision: reopened.decision });
    return reopened;
  }, capability);
}

function routeCriticalDebt(filePath, debt, now = () => new Date().toISOString(), capability) {
  requireAuthoritativeStoreCapability(filePath, capability);
  if (!debt || !CRITICAL_DEBT_AREAS.has(debt.area)) throw new Error(
    'critical debt area must be persistence, progression, packaging, accessibility, or test-reliability');
  return mutateStore(filePath, 'routeCriticalDebt', store => {
    const discoveredGate = debt.discoveredAtGate || 'G0';
    const discoveredIndex = GATE_ORDER.indexOf(discoveredGate);
    if (discoveredIndex < 0) throw new Error(`unknown discovery gate: ${discoveredGate}`);
    let routeIndex = discoveredIndex;
    if (store.gates[discoveredGate] && store.gates[discoveredGate].decision === 'PASS') routeIndex++;
    while (routeIndex < GATE_ORDER.length && store.gates[GATE_ORDER[routeIndex]] &&
        store.gates[GATE_ORDER[routeIndex]].decision === 'PASS') routeIndex++;
    const routedGate = GATE_ORDER[Math.min(routeIndex, GATE_ORDER.length - 1)]; const routedAt = now();
    const route = { id: debt.id, area: debt.area, severity: 'CRITICAL', summary: debt.summary,
      discoveredAtGate: discoveredGate, routedGate, routedAt, status: 'OPEN' };
    store.debtRoutes.push(route);
    store.history.push({ type: 'CRITICAL_DEBT_ROUTED', gate: routedGate, at: routedAt, debtId: debt.id });
    return route;
  }, capability);
}

function commitStoreCas(filePath, candidate, baseline, options = {}) {
  requireAuthoritativeStoreCapability(filePath, options.storeCapability);
  if (Object.prototype.hasOwnProperty.call(options, 'lockHeld')) {
    throw new Error('commitStoreCas public lock bypass lockHeld is not supported');
  }
  const baselineIdentity = {
    storeSha256: baseline.storeSha256,
    revision: baseline.revision,
    g1Sha256: baseline.g1Sha256,
    g2Sha256: baseline.g2Sha256
  };
  const candidateCanonical = canonicalJson(candidate);
  const matchesBaseline = snapshot => snapshot.storeSha256 === baselineIdentity.storeSha256 &&
    snapshot.revision === baselineIdentity.revision &&
    snapshot.g1Sha256 === baselineIdentity.g1Sha256 &&
    snapshot.g2Sha256 === baselineIdentity.g2Sha256;
  const commit = () => {
    const current = storeSnapshot(filePath);
    if (!matchesBaseline(current)) throw new Error('quality store CAS conflict');
    if (candidate.revision !== baselineIdentity.revision + 1) {
      throw new Error('quality store revision is not monotonic');
    }
    if (options.beforeCommit) options.beforeCommit({ current, candidate, baseline });
    if (canonicalJson(candidate) !== candidateCanonical) {
      throw new Error('quality store candidate changed during pre-commit validation');
    }
    const afterValidation = storeSnapshot(filePath);
    if (!matchesBaseline(afterValidation) ||
        afterValidation.storeSha256 !== current.storeSha256) {
      throw new Error('quality store CAS conflict');
    }
    const immediatelyBeforeCas = storeSnapshot(filePath);
    if (!matchesBaseline(immediatelyBeforeCas) ||
        immediatelyBeforeCas.storeSha256 !== afterValidation.storeSha256) {
      throw new Error('quality store CAS conflict');
    }
    const expectedDigest = bytesSha256(Buffer.from(serializeJson(candidate), 'utf8'));
    const callerBeforePublish = options.beforePublish;
    const writeOptions = {
      ...options,
      beforePublish: () => {
        if (callerBeforePublish) callerBeforePublish();
        const publishBoundary = storeSnapshot(filePath);
        if (!matchesBaseline(publishBoundary) ||
            publishBoundary.storeSha256 !== immediatelyBeforeCas.storeSha256) {
          throw new Error('quality store CAS conflict');
        }
        if (options.beforeCas) options.beforeCas({ current: publishBoundary, candidate, baseline });
        if (canonicalJson(candidate) !== candidateCanonical) {
          throw new Error('quality store candidate changed during final CAS validation');
        }
        const finalStore = storeSnapshot(filePath);
        if (!matchesBaseline(finalStore) || finalStore.storeSha256 !== publishBoundary.storeSha256) {
          throw new Error('quality store CAS conflict');
        }
      }
    };
    let committedDigest;
    try { committedDigest = writeJsonAtomic(filePath, candidate, writeOptions); }
    catch (error) {
      if (error && error.atomicJsonDirectorySyncFailed) throw error;
      const targetDigest = fs.existsSync(filePath) ? sha256File(filePath) : null;
      if (targetDigest !== expectedDigest) throw error;
      committedDigest = targetDigest;
    }
    return { revision: candidate.revision, sha256: committedDigest, committed: true };
  };
  return withStoreLock(filePath, 'commitStoreCas', commit, options);
}

function minimalG2Environment(source = process.env, additions = {}) {
  // Only OS/runtime discovery variables required by Node, Python and Playwright are preserved.
  const allowed = new Set(['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP',
    'HOME', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA',
    'LANG', 'LC_ALL', 'TZ', 'CI', 'PLAYWRIGHT_BROWSERS_PATH']);
  const environment = {};
  for (const [name, value] of Object.entries(source || {})) {
    const upper = name.toUpperCase();
    if (allowed.has(upper) && !Object.keys(environment).some(key => key.toUpperCase() === upper)) {
      environment[name] = value;
    }
  }
  return { ...environment, PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', ...additions };
}

function g2Layout(root, runId) {
  if (!/^[a-f0-9]{32}$/u.test(runId || '')) throw new Error('invalid G2 runId');
  const runDir = path.join(root, 'gate-evidence', '.g2-runs', runId);
  return { runId, runDir, runPath: path.join(runDir, 'run.json'),
    manifestPath: path.join(runDir, 'manifest.json'), logs: path.join(runDir, 'logs'),
    screenshots: path.join(runDir, 'screenshots'), browserReport: path.join(runDir, 'browser-report.json') };
}
function canonicalG2CommandManifest(root, layout) {
  const manifest = { ...canonicalG2Commands(root) };
  const python = process.platform === 'win32' ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
  manifest.browser = [
    [python, 'test/verify_browser.py'],
    [python, 'test/verify_g2_browser.py', '--report', layout.browserReport, '--screenshots', layout.screenshots]
  ].map(commandLine).join(' && ');
  return manifest;
}
function captureAttestation(root, environment, options = {}) {
  const python = options.python || (process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe') : path.join(root, '.venv', 'bin', 'python'));
  const completed = (options.spawnSync || childProcess.spawnSync)(
    python, ['tools/dependency_inventory.py', '--attestation'],
    { cwd: root, encoding: 'utf8', errors: 'replace', windowsHide: true, env: environment });
  if (!completed || completed.status !== 0) throw new Error('dependency inventory attestation did not PASS');
  let value;
  try { value = JSON.parse(String(completed.stdout || '').trim()); }
  catch (error) { throw new Error(`dependency inventory attestation is invalid JSON: ${error.message}`); }
  if (!value || value.schemaVersion !== 1 || value.status !== 'PASS' ||
      !Array.isArray(value.errors) || value.errors.length ||
      !['inventorySha256', 'policySha256', 'sourceTreeSha256', 'scannedFilesDigest']
        .every(field => /^[a-f0-9]{64}$/u.test(value[field] || ''))) {
    throw new Error('dependency inventory attestation did not PASS');
  }
  return value;
}
function createExecutionIdentity({ root, runId, nonce, layout, baseline, attestation }) {
  const commands = canonicalG2CommandManifest(root, layout);
  return { protocol: G2_EXECUTION_PROTOCOL, runId,
    nonceSha256: bytesSha256(Buffer.from(nonce, 'utf8')),
    parentRunnerSha256: sha256File(path.join(root, 'tools', 'quality_gate_runner.js')),
    childRunnerSha256: sha256File(path.join(root, 'tools', 'world_gate_runner.js')),
    inventorySha256: attestation.inventorySha256, policySha256: attestation.policySha256,
    sourceTreeSha256: attestation.sourceTreeSha256, scannedFilesDigest: attestation.scannedFilesDigest,
    commandsDigest: sha256CanonicalJson(commands), storeSha256: baseline.storeSha256,
    storeRevision: baseline.revision, g1Sha256: baseline.g1Sha256 };
}
function verifyExecutionIdentity(current, expected) {
  if (canonicalJson(current) !== canonicalJson(expected)) throw new Error('G2 execution identity drift');
}
function verifyRunManifest(manifestPath, artifactPaths, runPath, runId) {
  const manifest = readJson(manifestPath);
  const expected = { ...artifactPaths, worldRun: runPath };
  if (!manifest || manifest.schemaVersion !== 1 || manifest.runId !== runId ||
      !sameUniqueSet(Object.keys(manifest.files || {}), Object.keys(expected))) throw new Error('G2 manifest is invalid');
  for (const [id, filePath] of Object.entries(expected)) {
    const binding = manifest.files[id];
    if (!fs.existsSync(filePath) || !binding || binding.path !== relativeArtifact(filePath) ||
        binding.bytes !== fs.statSync(filePath).size || binding.sha256 !== sha256File(filePath)) {
      throw new Error(`G2 manifest binding is invalid: ${id}`);
    }
  }
  return manifest;
}
function publishLegacyAliasesBestEffort(root, runId, artifactPaths, runPath, options = {}) {
  const aliases = {
    [runPath]: path.join(root, 'gate-evidence', 'world-g2-run.json'),
    [artifactPaths.g2BrowserReport]: path.join(root, 'test', 'artifacts', 'g2-browser-report.json'),
    [artifactPaths.worldMobileViewport]: path.join(root, 'test', 'screenshots', 'g2', 'world-360x640.png'),
    [artifactPaths.worldTabletViewport]: path.join(root, 'test', 'screenshots', 'g2', 'world-768x1024.png'),
    [artifactPaths.worldDesktopViewport]: path.join(root, 'test', 'screenshots', 'g2', 'world-1366x768.png')
  };
  for (const [id, source] of Object.entries(artifactPaths)) if (id.endsWith('Log')) {
    aliases[source] = path.join(root, 'gate-evidence', 'logs', path.basename(source));
  }
  const failures = [];
  for (const [source, target] of Object.entries(aliases)) try {
    if (options.publishAlias) options.publishAlias(source, target);
    else {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${runId}.tmp`);
      fs.copyFileSync(source, temporary); fs.renameSync(temporary, target);
    }
  } catch (error) { failures.push({ target, error: error.message }); }
  return failures;
}

function executeCanonicalG2(options = {}) {
  const root = options.root || GAME_ROOT; const storePath = options.storePath || DEFAULT_STORE;
  if (!options.allowDifferentCwd && path.resolve(process.cwd()) !== root) throw new Error(
    'execute-g2 must run from the nsfw-game directory');
  const parentPath = path.join(root, 'tools', 'quality_gate_runner.js');
  const childPath = path.join(root, 'tools', 'world_gate_runner.js');
  if (!fs.existsSync(childPath) || !fs.statSync(childPath).isFile()) throw new Error('canonical tools/world_gate_runner.js is missing');
  const executionLock = acquireDirectoryLock(path.join(root, 'gate-evidence', '.g2-execution.lock'), 'execute-g2');
  let committed = false;
  try {
    const baseline = storeSnapshot(storePath);
    if (!auditableG1Pass(baseline.store.gates.G1)) throw new Error('G1 must be an auditable PASS before execute-g2');
    const runId = (options.randomBytes || crypto.randomBytes)(16).toString('hex');
    const nonce = (options.randomBytes || crypto.randomBytes)(32).toString('hex');
    const layout = g2Layout(root, runId);
    fs.mkdirSync(path.dirname(layout.runDir), { recursive: true });
    fs.mkdirSync(layout.runDir);
    fs.mkdirSync(layout.logs); fs.mkdirSync(layout.screenshots);
    const cleanEnvironment = minimalG2Environment(options.environment || process.env);
    const attestation = (options.captureAttestation || captureAttestation)(root, cleanEnvironment, options);
    const identity = createExecutionIdentity({ root, runId, nonce, layout, baseline, attestation });
    const commands = canonicalG2CommandManifest(root, layout);
    const context = { protocol: G2_EXECUTION_PROTOCOL, nonce, runDir: layout.runDir, executionIdentity: identity };
    const environment = minimalG2Environment(options.environment || process.env, {
      [G2_PARENT_CONTEXT_ENV]: JSON.stringify(context)
    });
    const completed = (options.spawnSync || childProcess.spawnSync)(process.execPath, [childPath], {
      cwd: root, stdio: options.stdio || 'inherit', encoding: options.stdio ? undefined : 'utf8',
      windowsHide: true, env: environment
    });
    if (!completed || completed.status !== 0) throw new Error(`canonical world_gate_runner.js failed with exit ${
      completed && Number.isInteger(completed.status) ? completed.status : 1}`);
    const afterStore = storeSnapshot(storePath);
    const afterAttestation = (options.captureAttestation || captureAttestation)(root, cleanEnvironment, options);
    const currentIdentity = createExecutionIdentity({ root, runId, nonce, layout,
      baseline: afterStore, attestation: afterAttestation });
    verifyExecutionIdentity(currentIdentity, identity);
    if (sha256File(parentPath) !== identity.parentRunnerSha256 || sha256File(childPath) !== identity.childRunnerSha256) {
      throw new Error('G2 runner identity drift');
    }
    const run = readJson(layout.runPath);
    verifyExecutionIdentity(run.parentExecution, { ...identity, identitySha256: sha256CanonicalJson(identity) });
    const artifactPaths = defaultG2ArtifactPaths(layout.runPath);
    verifyRunManifest(layout.manifestPath, Object.fromEntries(Object.entries(artifactPaths)
      .filter(([id]) => id !== 'worldRun')), layout.runPath, runId);
    const input = aggregateG2Evidence(run, { runPath: layout.runPath,
      g1Evidence: baseline.store.gates.G1, artifactPaths });
    const candidate = JSON.parse(JSON.stringify(baseline.store));
    const evidence = createGateEvidence(input, () => new Date().toISOString(), 'G2');
    candidate.gates.G2 = evidence;
    candidate.history.push({ type: 'GATE_RECORDED', gate: 'G2', at: evidence.recordedAt,
      decision: evidence.decision, runId, executionIdentitySha256: sha256CanonicalJson(identity) });
    candidate.revision = baseline.revision + 1;
    const candidatePath = path.join(layout.runDir, 'store-candidate.json');
    writeJsonAtomic(candidatePath, candidate, { exclusive: true });
    const stagedCandidate = readJson(candidatePath);
    if (canonicalJson(stagedCandidate) !== canonicalJson(candidate) ||
        bytesSha256(fs.readFileSync(candidatePath)) !== bytesSha256(Buffer.from(serializeJson(candidate), 'utf8'))) {
      throw new Error('run-scoped G2 store candidate validation failed');
    }
    const commitOptions = { ...(options.commitOptions || {}) };
    const callerBeforeCommit = commitOptions.beforeCommit;
    commitOptions.beforeCommit = transaction => {
      if (callerBeforeCommit) callerBeforeCommit(transaction);
      const commitAttestation =
        (options.captureAttestation || captureAttestation)(root, cleanEnvironment, options);
      const commitIdentity = createExecutionIdentity({
        root, runId, nonce, layout, baseline: transaction.current, attestation: commitAttestation
      });
      verifyExecutionIdentity(commitIdentity, identity);
    };
    commitOptions.storeCapability = PRIVATE_STORE_WRITE_CAPABILITY;
    commitStoreCas(storePath, stagedCandidate, baseline, commitOptions);
    committed = true;
    try { (options.cleanup || fs.rmSync)(candidatePath, { force: true }); } catch (_) { /* post-commit best effort */ }
    publishLegacyAliasesBestEffort(root, runId, artifactPaths, layout.runPath, options);
    try {
      console.log(`${evidence.decision}: G2 recorded; Encounters ${evidence.nextMilestoneLock.locked ? 'LOCKED' : 'UNLOCKED'}`);
    } catch (_) { /* post-commit reporting is best effort */ }
    return evidence.decision === 'PASS' ? 0 : 1;
  } finally {
    try { releaseDirectoryLock(executionLock); } catch (error) { if (!committed) throw error; }
  }
}

function argumentValue(args, name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
}

function main(args = process.argv.slice(2)) {
  const action = args[0];
  const storePath = path.resolve(argumentValue(args, '--store', DEFAULT_STORE));
  if (action === 'record-g0') {
    const baselinePath = path.resolve(argumentValue(
      args, '--baseline', path.join(GAME_ROOT, 'gate-evidence', 'foundation-baseline.json')));
    const postArchivePath = path.resolve(argumentValue(
      args, '--post-archive', path.join(GAME_ROOT, 'gate-evidence', 'post-archive-standalone.json')));
    const rollbackPath = path.resolve(argumentValue(
      args, '--rollback', path.join(GAME_ROOT, 'gate-evidence', 'archive-rollback.json')));
    const baseline = readJson(baselinePath);
    const postArchive = readJson(postArchivePath);
    const rollback = readJson(rollbackPath);
    recordGate(aggregateG0Evidence(baseline, { baselinePath }), storePath,
      undefined, PRIVATE_STORE_WRITE_CAPABILITY);
    const evidence = recordGate(aggregateFinalG0Evidence(baseline, postArchive, rollback, {
      baselinePath,
      postArchivePath,
      rollbackPath
    }), storePath, undefined, PRIVATE_STORE_WRITE_CAPABILITY);
    console.log(`${evidence.decision}: G0 recorded; District ${evidence.nextMilestoneLock.locked ? 'LOCKED' : 'UNLOCKED'}`);
    console.log(`Evidence: ${relativeArtifact(storePath)}`);
    return evidence.decision === 'PASS' ? 0 : 1;
  }
  if (action === 'record-g1') {
    const runPath = path.resolve(argumentValue(
      args, '--run', path.join(GAME_ROOT, 'gate-evidence', 'district-g1-run.json')));
    const run = readJson(runPath);
    const currentStore = loadStore(storePath);
    const evidence = recordGate(aggregateG1Evidence(run, {
      runPath,
      g0Evidence: currentStore.gates.G0
    }), storePath, undefined, PRIVATE_STORE_WRITE_CAPABILITY);
    console.log(`${evidence.decision}: G1 recorded; World ${evidence.nextMilestoneLock.locked ? 'LOCKED' : 'UNLOCKED'}`);
    console.log(`Evidence: ${relativeArtifact(storePath)}`);
    return evidence.decision === 'PASS' ? 0 : 1;
  }
  if (action === 'record-g2') {
    throw new Error('record-g2 is retired; use the canonical execute-g2 command');
  }
  if (action === 'record-g3') {
    throw new Error('record-g3 is not supported; use the canonical execute-g3 command');
  }
  if (action === 'execute-g2') {
    if (args.length !== 1) {
      throw new Error('execute-g2 accepts no runner path, evidence path, store path, or other arguments');
    }
    return executeCanonicalG2();
  }
  if (action === 'execute-g3') {
    if (args.length !== 1) {
      throw new Error('execute-g3 accepts no runner path, evidence path, store path, or other arguments');
    }
    return executeCanonicalG3();
  }
  throw new Error(
    'usage: node tools/quality_gate_runner.js <record-g0|record-g1|execute-g2|execute-g3>'
  );
}

module.exports = {
  DEFAULT_STORE,
  G0_CAPABILITIES,
  G0_POST_ARCHIVE_CHECKS,
  G0_REQUIRED_PROPERTIES,
  G1_CAPABILITIES,
  G1_REQUIRED_CHECKS,
  G1_REQUIRED_PROPERTIES,
  G1_REQUIREMENTS,
  G2_BROWSER_SEED,
  G2_EXECUTION_PROTOCOL,
  G2_CANONICAL_COMMANDS,
  G2_CAPABILITIES,
  G2_GENERATOR_VERSION,
  G2_PROPERTY_SEEDS,
  G2_REQUIRED_CHECKS,
  G2_REQUIRED_PROPERTIES,
  G2_REQUIREMENTS,
  G3_EXECUTION_PROTOCOL,
  G3_PROPERTY_SEEDS,
  G3_REQUIRED_CHECKS,
  G3_REQUIRED_PROPERTIES,
  G3_REQUIREMENTS,
  aggregateFinalG0Evidence,
  aggregateG0Evidence,
  aggregateG1Evidence,
  aggregateG2Evidence,
  aggregateG3Evidence,
  acquireDirectoryLock,
  auditableG2Pass,
  auditableG3Pass,
  canonicalG2CommandManifest,
  captureAttestation,
  commitStoreCas,
  createExecutionIdentity,
  createG3ExecutionIdentity,
  createG3Qualification,
  defaultG2ArtifactPaths,
  extractPbtEvidence,
  g2Layout,
  inspectCapabilities,
  loadStore,
  minimalG2Environment,
  publishG3AliasesBestEffort,
  publishLegacyAliasesBestEffort,
  recordGate,
  releaseDirectoryLock,
  reopenGateForBlocker,
  routeCriticalDebt,
  sha256CanonicalJson,
  storeSnapshot,
  validateG3ResultCounts,
  verifyExecutionIdentity,
  verifyG3ExecutionIdentity,
  verifyRunManifest,
  writeJsonAtomic
};

if (require.main === module) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
