'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const GAME_ROOT = path.resolve(__dirname, '..');
const G2_EXECUTION_PROTOCOL = 'the-red-den/g2-parent-execution-v3';
const G2_PARENT_CONTEXT_ENV = 'RED_DEN_G2_PARENT_CONTEXT';
const G2_REQUIRED_CHECKS = Object.freeze([
  'node', 'javascript-properties', 'python-properties', 'gate-evaluator',
  'python-tooling', 'browser', 'package-inputs', 'active-reference-audit'
]);
const PYTHON = process.platform === 'win32'
  ? path.join(GAME_ROOT, '.venv', 'Scripts', 'python.exe')
  : path.join(GAME_ROOT, '.venv', 'bin', 'python');
const HASH_FIELDS = Object.freeze([
  'nonceSha256', 'parentRunnerSha256', 'childRunnerSha256', 'inventorySha256',
  'policySha256', 'sourceTreeSha256', 'scannedFilesDigest', 'commandsDigest',
  'storeSha256', 'g1Sha256'
]);

function sha256Bytes(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function sha256File(filePath) { return sha256Bytes(fs.readFileSync(filePath)); }
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key =>
    `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function sha256Canonical(value) { return sha256Bytes(Buffer.from(canonicalJson(value), 'utf8')); }
function readJson(filePath) { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }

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

function pythonToolingFiles(root = GAME_ROOT) {
  return fs.readdirSync(path.join(root, 'tools'))
    .filter(name => /^test_.*\.py$/u.test(name) && !/^test_property_.*\.py$/u.test(name))
    .sort().map(name => `tools/${name}`);
}

function runLayout(root, runId) {
  if (!/^[a-f0-9]{32}$/u.test(runId || '')) throw new Error('invalid G2 runId');
  const runDir = path.join(root, 'gate-evidence', '.g2-runs', runId);
  const logDir = path.join(runDir, 'logs');
  const screenshotsDir = path.join(runDir, 'screenshots');
  return {
    runId, runDir, logDir, screenshotsDir,
    evidencePath: path.join(runDir, 'run.json'),
    manifestPath: path.join(runDir, 'manifest.json'),
    browserReportPath: path.join(runDir, 'browser-report.json')
  };
}

function artifactPathsForRun(root, runId) {
  const layout = runLayout(root, runId);
  return {
    nodeLog: path.join(layout.logDir, 'world-node.log'),
    javascriptPropertiesLog: path.join(layout.logDir, 'world-javascript-properties.log'),
    pythonPropertiesLog: path.join(layout.logDir, 'world-python-properties.log'),
    gateEvaluatorLog: path.join(layout.logDir, 'world-gate-evaluator.log'),
    pythonToolingLog: path.join(layout.logDir, 'world-python-tooling.log'),
    browserLog: path.join(layout.logDir, 'world-browser.log'),
    packageInputsLog: path.join(layout.logDir, 'world-package-inputs.log'),
    activeReferenceAuditLog: path.join(layout.logDir, 'world-active-reference-audit.log'),
    g2BrowserReport: layout.browserReportPath,
    worldMobileViewport: path.join(layout.screenshotsDir, 'world-360x640.png'),
    worldTabletViewport: path.join(layout.screenshotsDir, 'world-768x1024.png'),
    worldDesktopViewport: path.join(layout.screenshotsDir, 'world-1366x768.png')
  };
}

function commandDefinitions(root = GAME_ROOT, python = PYTHON, layout = null) {
  const pythonToolingModules = pythonToolingFiles(root).map(fileName => path.basename(fileName, '.py'));
  const pythonToolingRunner = [
    'import sys, unittest', 'sys.path.insert(0, "tools")',
    `suite = unittest.defaultTestLoader.loadTestsFromNames(${JSON.stringify(pythonToolingModules)})`,
    'result = unittest.TextTestRunner().run(suite)',
    'raise SystemExit(0 if result.wasSuccessful() else 1)'
  ].join('; ');
  const browserG2 = [python, 'test/verify_g2_browser.py'];
  if (layout) browserG2.push('--report', layout.browserReportPath, '--screenshots', layout.screenshotsDir);
  return {
    node: [process.execPath, 'test/run.js'],
    'javascript-properties': [process.execPath, '--test', 'test/toolchain.test.js'],
    'python-properties': [python, '-m', 'unittest', 'discover', '-s', 'tools', '-p', 'test_property_*.py'],
    'gate-evaluator': [process.execPath, '--test', 'test/gate_evaluator.test.js',
      'test/quality_gate_runner.test.js', 'test/g1_runtime_bootstrap.test.js',
      'test/world_gate_runner.test.js'],
    'python-tooling': [python, '-c', pythonToolingRunner],
    browser: [[python, 'test/verify_browser.py'], browserG2],
    'package-inputs': [python, 'tools/package_builder.py', '--check'],
    'active-reference-audit': [python, 'tools/active_reference_audit.py']
  };
}

function asCommands(definition) { return Array.isArray(definition[0]) ? definition : [definition]; }
function commandText(command) {
  return command.map(part => /[\s"]/u.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part).join(' ');
}
function definitionText(definition) { return asCommands(definition).map(commandText).join(' && '); }
function commandManifest(definitions) {
  return Object.fromEntries(G2_REQUIRED_CHECKS.map(name => [name, definitionText(definitions[name])]));
}

function parseCounts(name, output, exitCode) {
  if (exitCode === undefined) { exitCode = output; output = name; name = null; }
  const rawOutput = String(output || '');
  const canonicalLine = rawOutput.endsWith('\r\n') ? rawOutput.slice(0, -2)
    : rawOutput.endsWith('\n') ? rawOutput.slice(0, -1) : rawOutput;
  if (name === 'package-inputs') {
    const match = canonicalLine.match(/^PASS: ([1-9]\d*) standalone package inputs are local$/u);
    return match ? { passed: 1, failed: 0, metadata: { packageInputs: Number(match[1]) } }
      : { passed: 0, failed: 1 };
  }
  if (name === 'active-reference-audit') return canonicalLine ===
    'PASS: no active parent-project or legacy references' ? { passed: 1, failed: 0 }
    : { passed: 0, failed: 1 };
  const normalized = rawOutput.trim();
  const explicit = [...normalized.matchAll(/Results:\s*(\d+) passed,\s*(\d+) failed/giu)];
  if (explicit.length) {
    const counts = explicit.reduce((totals, match) => ({
      passed: totals.passed + Number(match[1]), failed: totals.failed + Number(match[2])
    }), { passed: 0, failed: 0 });
    return counts.passed > 0 || counts.failed > 0 ? counts : { passed: 0, failed: 1 };
  }
  const jsonCounts = normalized.match(
    /"counts"\s*:\s*\{[\s\S]*?"assertions"\s*:\s*(\d+)[\s\S]*?"passed"\s*:\s*(\d+)[\s\S]*?"failed"\s*:\s*(\d+)/iu);
  if (jsonCounts) {
    const assertions = Number(jsonCounts[1]); const passed = Number(jsonCounts[2]);
    const failed = Number(jsonCounts[3]);
    return assertions > 0 && assertions === passed + failed
      ? { passed, failed } : { passed: 0, failed: Math.max(1, failed) };
  }
  const tests = normalized.match(/^# tests\s+(\d+)\s*$/imu);
  const pass = normalized.match(/^# pass\s+(\d+)\s*$/imu);
  const fail = normalized.match(/^# fail\s+(\d+)\s*$/imu);
  if (tests && pass && fail) {
    const total = Number(tests[1]); const passed = Number(pass[1]); const failed = Number(fail[1]);
    return total > 0 && total === passed + failed
      ? { passed, failed } : { passed: 0, failed: Math.max(1, failed) };
  }
  const unittest = normalized.match(/Ran\s+(\d+)\s+tests?/iu);
  if (unittest) {
    const total = Number(unittest[1]);
    if (total === 0) return { passed: 0, failed: 1 };
    if (exitCode === 0) return { passed: total, failed: 0 };
    const failures = Number((normalized.match(/failures=(\d+)/iu) || [0, 0])[1]);
    const errors = Number((normalized.match(/errors=(\d+)/iu) || [0, 0])[1]);
    const failed = Math.max(1, failures + errors);
    return { passed: Math.max(0, total - failed), failed };
  }
  return { passed: 0, failed: 1 };
}

function relativeToGame(filePath, root = GAME_ROOT) {
  return path.relative(root, filePath).replaceAll('\\', '/');
}
function runCheck(name, definition, options = {}) {
  const root = options.root || GAME_ROOT;
  const logDir = options.logDir || path.join(root, 'gate-evidence', 'logs');
  const spawn = options.spawnSync || spawnSync;
  const environment = options.environment || minimalEnvironment(process.env);
  let exitCode = 0; let passed = 0; let failed = 0;
  const metadata = {}; const sections = [];
  for (const command of asCommands(definition)) {
    const completed = spawn(command[0], command.slice(1), {
      cwd: root, encoding: 'utf8', errors: 'replace', windowsHide: true, env: environment
    });
    const stepExitCode = Number.isInteger(completed && completed.status) ? completed.status : 1;
    let output = completed && completed.stdout || '';
    if (completed && completed.stderr) output += `${output ? '\n' : ''}[stderr]\n${completed.stderr}`;
    if (completed && completed.error) output += `${output ? '\n' : ''}[spawn-error]\n${completed.error.stack || completed.error.message}`;
    const counts = parseCounts(name, output, stepExitCode);
    passed += counts.passed;
    failed += counts.passed > 0 || counts.failed > 0 ? counts.failed : 1;
    if (counts.metadata) Object.assign(metadata, counts.metadata);
    if (stepExitCode !== 0 && exitCode === 0) exitCode = stepExitCode;
    sections.push(`$ ${commandText(command)}\n[exitCode=${stepExitCode}]\n${output}`);
  }
  fs.mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, `world-${name}.log`);
  fs.writeFileSync(logPath, `${sections.join('\n\n')}\n`, { encoding: 'utf8', flag: 'wx' });
  const check = { name, status: exitCode === 0 && passed > 0 && failed === 0 ? 'PASS' : 'FAIL',
    command: definitionText(definition), workingDirectory: 'nsfw-game', exitCode, passed, failed,
    log: relativeToGame(logPath, root) };
  if (Object.keys(metadata).length) check.metadata = metadata;
  console.log(`${check.status}: ${name} (${passed} passed, ${failed} failed)`);
  return check;
}

function writeJsonAtomic(filePath, value, options = {}) {
  const io = options.io || fs;
  io.mkdirSync(path.dirname(filePath), { recursive: true });
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  const expectedDigest = sha256Bytes(Buffer.from(serialized, 'utf8'));
  const temporary = path.join(path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  const targetDigest = () => {
    try {
      return io.statSync(filePath).isFile() ? sha256Bytes(io.readFileSync(filePath)) : null;
    } catch (_) { return null; }
  };
  let descriptor;
  try {
    descriptor = io.openSync(temporary, 'wx');
    io.writeFileSync(descriptor, serialized, 'utf8'); io.fsyncSync(descriptor);
    io.closeSync(descriptor); descriptor = undefined;
    if (options.exclusive) {
      if (io.existsSync(filePath)) throw new Error(`refusing to reuse ${filePath}`);
      (options.linkSync || io.linkSync.bind(io))(temporary, filePath);
      try { io.rmSync(temporary, { force: true }); } catch (_) { /* best effort */ }
    } else {
      try {
        (options.replaceSync || options.renameSync || io.renameSync.bind(io))(temporary, filePath);
      } catch (error) {
        if (targetDigest() !== expectedDigest) throw error;
      }
    }
    if (targetDigest() !== expectedDigest) throw new Error(`atomic JSON verification failed for ${filePath}`);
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

function minimalEnvironment(source = process.env, additions = {}) {
  const allowed = new Set([
    'PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'HOME',
    'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'LOCALAPPDATA', 'APPDATA', 'PROGRAMDATA',
    'LANG', 'LC_ALL', 'TZ', 'CI', 'PLAYWRIGHT_BROWSERS_PATH'
  ]);
  const selected = {};
  for (const [name, value] of Object.entries(source || {})) {
    const upper = name.toUpperCase();
    if (allowed.has(upper) && !Object.keys(selected).some(key => key.toUpperCase() === upper)) selected[name] = value;
  }
  Object.assign(selected, {
    PYTHONNOUSERSITE: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1'
  }, additions);
  return selected;
}

function captureAttestation(root, environment, spawn = spawnSync, python = PYTHON) {
  const completed = spawn(python, ['tools/dependency_inventory.py', '--attestation'], {
    cwd: root, encoding: 'utf8', errors: 'replace', windowsHide: true, env: environment
  });
  if (!completed || completed.status !== 0) throw new Error('dependency inventory attestation did not PASS');
  let attestation;
  try { attestation = JSON.parse(String(completed.stdout || '').trim()); }
  catch (error) { throw new Error(`dependency inventory attestation is invalid JSON: ${error.message}`); }
  const valid = attestation && attestation.schemaVersion === 1 && attestation.status === 'PASS' &&
    Array.isArray(attestation.errors) && attestation.errors.length === 0 &&
    ['inventorySha256', 'policySha256', 'sourceTreeSha256', 'scannedFilesDigest']
      .every(field => /^[a-f0-9]{64}$/u.test(attestation[field] || ''));
  if (!valid) throw new Error('dependency inventory attestation did not PASS');
  return attestation;
}

function identityProjection(identity) {
  return Object.fromEntries(['protocol', 'runId', ...HASH_FIELDS, 'storeRevision'].map(key => [key, identity[key]]));
}
function validateIdentityShape(identity) {
  return identity && identity.protocol === G2_EXECUTION_PROTOCOL && /^[a-f0-9]{32}$/u.test(identity.runId || '') &&
    HASH_FIELDS.every(field => /^[a-f0-9]{64}$/u.test(identity[field] || '')) &&
    Number.isInteger(identity.storeRevision) && identity.storeRevision >= 0;
}

function validateExecutionIdentity(context, options = {}) {
  const root = options.root || GAME_ROOT;
  const runnerPath = options.runnerPath || __filename;
  const parentPath = options.parentPath || path.join(root, 'tools', 'quality_gate_runner.js');
  const storePath = options.storePath || path.join(root, 'gate-evidence', 'quality-gates.json');
  const python = options.python || (process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe') : path.join(root, '.venv', 'bin', 'python'));
  const spawn = options.spawnSync || spawnSync;
  const environment = options.environment || minimalEnvironment(process.env);
  const identity = context && context.executionIdentity;
  if (!context || !/^[a-f0-9]{64}$/u.test(context.nonce || '') || !validateIdentityShape(identity) ||
      sha256Bytes(Buffer.from(context.nonce, 'utf8')) !== identity.nonceSha256 ||
      sha256File(parentPath) !== identity.parentRunnerSha256 || sha256File(runnerPath) !== identity.childRunnerSha256) {
    throw new Error('world_gate_runner execution identity is invalid');
  }
  const layout = runLayout(root, identity.runId);
  if (path.resolve(context.runDir || '') !== path.resolve(layout.runDir)) throw new Error('world_gate_runner run directory is invalid');
  const manifest = commandManifest(commandDefinitions(root, python, layout));
  if (sha256Canonical(manifest) !== identity.commandsDigest) throw new Error('world_gate_runner command identity drift');
  const storeBytes = fs.existsSync(storePath) ? fs.readFileSync(storePath) : Buffer.alloc(0);
  const store = storeBytes.length ? JSON.parse(storeBytes.toString('utf8')) : { revision: 0, gates: {} };
  if (sha256Bytes(storeBytes) !== identity.storeSha256 || Number(store.revision || 0) !== identity.storeRevision ||
      sha256Canonical(store.gates && store.gates.G1 || null) !== identity.g1Sha256) {
    throw new Error('world_gate_runner store or G1 identity drift');
  }
  const attestation = (options.captureAttestation || captureAttestation)(root, environment, spawn, python);
  for (const field of ['inventorySha256', 'policySha256', 'sourceTreeSha256', 'scannedFilesDigest']) {
    if (attestation[field] !== identity[field]) throw new Error(`world_gate_runner ${field} identity drift`);
  }
  return { identity: identityProjection(identity), layout, manifest, attestation };
}

function parentExecutionFromEnvironment(environment = process.env, runnerPath = __filename, options = {}) {
  const key = Object.keys(environment).find(name => name.toUpperCase() === G2_PARENT_CONTEXT_ENV);
  const serialized = key && environment[key];
  if (key) delete environment[key];
  if (!serialized) throw new Error('world_gate_runner requires canonical execute-g2 parent context');
  let context;
  try { context = JSON.parse(serialized); } catch (error) { throw new Error(`world_gate_runner parent context is invalid JSON: ${error.message}`); }
  const cleanEnvironment = minimalEnvironment(environment);
  const validated = validateExecutionIdentity(context, { ...options, environment: cleanEnvironment, runnerPath });
  return { ...validated.identity, identitySha256: sha256Canonical(validated.identity) };
}

function version(command, environment, spawn = spawnSync, root = GAME_ROOT) {
  const result = spawn(command[0], command.slice(1), { cwd: root, encoding: 'utf8', windowsHide: true, env: environment });
  return String(result && (result.stdout || result.stderr) || '').trim();
}
function browserDiagnostics(reportPath) {
  const result = { blockers: [], runtimeErrors: [], defects: [] };
  if (!fs.existsSync(reportPath)) return result;
  let report;
  try { report = readJson(reportPath); } catch (error) {
    result.defects.push({ id: 'world-g2-browser-report-json', severity: 'BLOCKER', summary: error.message });
    return result;
  }
  if (Array.isArray(report.blockers)) result.blockers.push(...report.blockers);
  if (report.runtime && typeof report.runtime === 'object') for (const [bucket, fields] of Object.entries(report.runtime)) {
    if (!fields || typeof fields !== 'object') continue;
    for (const [field, entries] of Object.entries(fields)) if (Array.isArray(entries)) {
      result.runtimeErrors.push(...entries.map(entry => `${bucket}.${field}: ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`));
    }
  }
  return result;
}

function successfulCheck(check) {
  return Boolean(check) && check.status === 'PASS' && check.exitCode === 0 &&
    Number.isInteger(check.passed) && check.passed > 0 &&
    Number.isInteger(check.failed) && check.failed === 0;
}

function buildEvidence({ checks, parentExecution, artifactPaths = {}, commandManifest: commands,
  executedAt = new Date().toISOString(), environment = {}, extraDefects = [] }) {
  const diagnostics = browserDiagnostics(artifactPaths.g2BrowserReport);
  const missingPaths = Object.values(artifactPaths).filter(filePath =>
    !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()).map(filePath => relativeToGame(filePath));
  const defects = [...extraDefects, ...diagnostics.defects];
  for (const check of checks.filter(item => !successfulCheck(item))) defects.push({
    id: `world-g2-${check.name}`, severity: 'BLOCKER', summary: `${check.name} failed.`
  });
  if (missingPaths.length) defects.push({ id: 'world-g2-missing-paths', severity: 'BLOCKER', summary: missingPaths.join(', ') });
  if (diagnostics.blockers.length) defects.push({ id: 'world-g2-browser-blockers', severity: 'BLOCKER', summary: 'browser blockers' });
  if (diagnostics.runtimeErrors.length) defects.push({ id: 'world-g2-runtime-errors', severity: 'BLOCKER', summary: 'runtime errors' });
  const resultCounts = {
    checksPassed: checks.filter(successfulCheck).length,
    checksFailed: checks.filter(check => !successfulCheck(check)).length,
    assertionsPassed: checks.reduce((total, check) => total + check.passed, 0),
    assertionsFailed: checks.reduce((total, check) => total + check.failed, 0)
  };
  const artifactBindings = Object.fromEntries(Object.entries(artifactPaths)
    .filter(([, filePath]) => fs.existsSync(filePath) && fs.statSync(filePath).isFile())
    .map(([id, filePath]) => [id, { path: relativeToGame(filePath), sha256: sha256File(filePath), bytes: fs.statSync(filePath).size }]));
  const decision = defects.length === 0 && resultCounts.checksPassed === G2_REQUIRED_CHECKS.length &&
    resultCounts.checksFailed === 0 && resultCounts.assertionsFailed === 0 ? 'PASS' : 'FAIL';
  return { schemaVersion: 2, gate: 'World/G2 run', executedAt, environment, parentExecution,
    executionIdentity: parentExecution, commandManifest: commands, checks, resultCounts, missingPaths,
    blockers: diagnostics.blockers, runtimeErrors: diagnostics.runtimeErrors, defects, artifactBindings, decision };
}

function buildManifest(runId, artifactPaths, evidencePath) {
  const entries = { ...artifactPaths, worldRun: evidencePath };
  return { schemaVersion: 1, runId, files: Object.fromEntries(Object.entries(entries).map(([id, filePath]) => {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) throw new Error(`manifest artifact missing: ${id}`);
    return [id, { path: relativeToGame(filePath), bytes: fs.statSync(filePath).size, sha256: sha256File(filePath) }];
  })) };
}

function runWorldGate(options = {}) {
  const root = options.root || GAME_ROOT;
  if (path.resolve(process.cwd()) !== root && !options.allowDifferentCwd) throw new Error('run from the nsfw-game directory');
  const sourceEnvironment = options.environment || process.env;
  let environment;
  let validated = null;
  let consumedContext = null;
  let parentExecution = options.parentExecution;
  if (!parentExecution) {
    const key = Object.keys(sourceEnvironment).find(name => name.toUpperCase() === G2_PARENT_CONTEXT_ENV);
    const serialized = key && sourceEnvironment[key];
    if (key) delete sourceEnvironment[key];
    if (!serialized) throw new Error('world_gate_runner requires canonical execute-g2 parent context');
    let context;
    try { context = JSON.parse(serialized); } catch (error) { throw new Error(`world_gate_runner parent context is invalid JSON: ${error.message}`); }
    consumedContext = context;
    environment = minimalEnvironment(sourceEnvironment);
    validated = validateExecutionIdentity(context, { ...options, root, environment });
    parentExecution = { ...validated.identity, identitySha256: sha256Canonical(validated.identity) };
  } else {
    environment = minimalEnvironment(sourceEnvironment);
  }
  const layout = options.layout || (validated && validated.layout) || runLayout(root, parentExecution.runId);
  const artifactPaths = options.artifactPaths || artifactPathsForRun(root, parentExecution.runId);
  const python = options.python || (process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe') : path.join(root, '.venv', 'bin', 'python'));
  const definitions = options.definitions || commandDefinitions(root, python, layout);
  const commands = commandManifest(definitions);
  if (parentExecution.commandsDigest && sha256Canonical(commands) !== parentExecution.commandsDigest) throw new Error('command manifest drift');
  fs.mkdirSync(layout.logDir, { recursive: true }); fs.mkdirSync(layout.screenshotsDir, { recursive: true });
  const checks = G2_REQUIRED_CHECKS.map(name => runCheck(name, definitions[name], {
    root, logDir: layout.logDir, spawnSync: options.spawnSync || spawnSync, environment
  }));
  if (validated) validateExecutionIdentity(consumedContext, { ...options, root, environment });
  const evidence = (options.evidenceBuilder || buildEvidence)({ checks, parentExecution,
    artifactPaths, commandManifest: commands, environment: {
      platform: `${process.platform}-${process.arch}`, node: process.version,
      python: version([python, '--version'], environment, options.spawnSync || spawnSync, root)
    } });
  writeJsonAtomic(options.evidencePath || layout.evidencePath, evidence, { exclusive: true });
  if (options.writeManifest !== false) writeJsonAtomic(options.manifestPath || layout.manifestPath,
    buildManifest(parentExecution.runId, artifactPaths, options.evidencePath || layout.evidencePath), { exclusive: true });
  console.log(`${evidence.decision}: World G2 evidence; ${evidence.resultCounts.assertionsPassed} passed, ${evidence.resultCounts.assertionsFailed} failed`);
  return evidence.decision === 'PASS' ? 0 : 1;
}

if (require.main === module) {
  try { process.exitCode = runWorldGate(); }
  catch (error) { console.error(`FAIL: ${error.stack || error.message}`); process.exitCode = 1; }
}

module.exports = {
  G2_EXECUTION_PROTOCOL, G2_REQUIRED_CHECKS, artifactPathsForRun, buildEvidence, buildManifest,
  captureAttestation, commandDefinitions, commandManifest, minimalEnvironment,
  parentExecutionFromEnvironment, parseCounts, runCheck, runLayout, runWorldGate,
  sha256Canonical, validateExecutionIdentity, writeJsonAtomic
};
