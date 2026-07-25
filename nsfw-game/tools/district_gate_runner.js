'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DEFAULT_STORE, G1_REQUIRED_CHECKS, loadStore } = require('./quality_gate_runner.js');
const {
  DEFAULT_OUTPUT: G1_BOOTSTRAP_PATH,
  generateBootstrap
} = require('./g1_runtime_bootstrap.js');

const GAME_ROOT = path.resolve(__dirname, '..');
const EVIDENCE_PATH = path.join(GAME_ROOT, 'gate-evidence', 'district-g1-run.json');
const LOG_DIR = path.join(GAME_ROOT, 'gate-evidence', 'logs');
const PYTHON = process.platform === 'win32'
  ? path.join(GAME_ROOT, '.venv', 'Scripts', 'python.exe')
  : path.join(GAME_ROOT, '.venv', 'bin', 'python');

function commandDefinitions() {
  return {
    node: [process.execPath, 'test/run.js'],
    'javascript-properties': [process.execPath, '--test', 'test/toolchain.test.js'],
    'python-properties': [PYTHON, '-m', 'unittest', 'discover', '-s', 'tools', '-p', 'test_property_*.py'],
    'gate-evaluator': [
      process.execPath, '--test', 'test/gate_evaluator.test.js', 'test/quality_gate_runner.test.js',
      'test/g1_runtime_bootstrap.test.js'
    ],
    'python-tooling': [PYTHON, '-m', 'unittest', 'discover', '-s', 'tools', '-p', 'test_*.py'],
    browser: [PYTHON, 'test/verify_browser.py'],
    'package-inputs': [PYTHON, 'tools/package_builder.py', '--check'],
    'active-reference-audit': [PYTHON, 'tools/active_reference_audit.py']
  };
}

function commandText(command) {
  return command.map(part => /[\s"]/u.test(part)
    ? `"${part.replaceAll('"', '\\"')}"`
    : part).join(' ');
}

function parseCounts(output, exitCode) {
  const explicit = output.match(/Results:\s*(\d+) passed,\s*(\d+) failed/i);
  if (explicit) return { passed: Number(explicit[1]), failed: Number(explicit[2]) };

  const tapTests = output.match(/^# tests\s+(\d+)\s*$/im);
  const tapPass = output.match(/^# pass\s+(\d+)\s*$/im);
  const tapFail = output.match(/^# fail\s+(\d+)\s*$/im);
  if (tapTests && tapPass && tapFail) {
    return { passed: Number(tapPass[1]), failed: Number(tapFail[1]) };
  }

  const unittest = output.match(/Ran\s+(\d+)\s+tests?/i);
  if (unittest) {
    const total = Number(unittest[1]);
    if (exitCode === 0) return { passed: total, failed: 0 };
    const failures = Number((output.match(/failures=(\d+)/i) || [0, 0])[1]);
    const errors = Number((output.match(/errors=(\d+)/i) || [0, 0])[1]);
    const failed = Math.max(1, failures + errors);
    return { passed: Math.max(0, total - failed), failed };
  }

  return exitCode === 0 ? { passed: 1, failed: 0 } : { passed: 0, failed: 1 };
}

function runCheck(name, command) {
  const completed = spawnSync(command[0], command.slice(1), {
    cwd: GAME_ROOT,
    encoding: 'utf8',
    errors: 'replace',
    windowsHide: true
  });
  const exitCode = Number.isInteger(completed.status) ? completed.status : 1;
  let output = completed.stdout || '';
  if (completed.stderr) output += `${output ? '\n' : ''}[stderr]\n${completed.stderr}`;
  if (completed.error) output += `${output ? '\n' : ''}[spawn-error]\n${completed.error.stack || completed.error.message}`;

  fs.mkdirSync(LOG_DIR, { recursive: true });
  const logPath = path.join(LOG_DIR, `district-${name}.log`);
  fs.writeFileSync(logPath, output, 'utf8');
  const counts = parseCounts(output, exitCode);
  const check = {
    name,
    status: exitCode === 0 && counts.failed === 0 ? 'PASS' : 'FAIL',
    command: commandText(command),
    workingDirectory: 'nsfw-game',
    exitCode,
    passed: counts.passed,
    failed: counts.failed,
    log: path.relative(GAME_ROOT, logPath).replaceAll('\\', '/')
  };
  console.log(`${check.status}: ${name} (${check.passed} passed, ${check.failed} failed)`);
  return check;
}

function version(command) {
  const result = spawnSync(command[0], command.slice(1), {
    cwd: GAME_ROOT,
    encoding: 'utf8',
    windowsHide: true
  });
  return String(result.stdout || result.stderr || '').trim();
}

function g0Snapshot(store) {
  const gate = store.gates && store.gates.G0;
  if (!gate) return null;
  return {
    decision: gate.decision,
    recordedAt: gate.recordedAt,
    assertionCounts: gate.assertionCounts,
    blockerDefects: gate.blockerDefects,
    missingArtifacts: gate.missingArtifacts,
    nextMilestoneLock: gate.nextMilestoneLock
  };
}

function runDistrictGate() {
  if (path.resolve(process.cwd()) !== GAME_ROOT) {
    throw new Error('run from the nsfw-game directory');
  }
  const definitions = commandDefinitions();
  const checks = G1_REQUIRED_CHECKS.map(name => runCheck(name, definitions[name]));
  const store = loadStore(DEFAULT_STORE);
  const g0 = g0Snapshot(store);
  const requiredScreenshots = [
    'test/screenshots/district_360x640.png',
    'test/screenshots/district_768x1024.png',
    'test/screenshots/district_1366x768.png'
  ];
  const missingPaths = requiredScreenshots.filter(relativePath =>
    !fs.existsSync(path.join(GAME_ROOT, relativePath)));
  const defects = checks.filter(check => check.status !== 'PASS').map(check => ({
    id: `district-g1-${check.name}`,
    severity: 'BLOCKER',
    summary: `${check.name} returned ${check.exitCode} with ${check.failed} failed assertion(s).`
  }));
  const g0Pass = g0 && g0.decision === 'PASS' &&
    Number(g0.assertionCounts && g0.assertionCounts.failed || 0) === 0 &&
    Array.isArray(g0.blockerDefects) && g0.blockerDefects.length === 0 &&
    Array.isArray(g0.missingArtifacts) && g0.missingArtifacts.length === 0 &&
    g0.nextMilestoneLock && g0.nextMilestoneLock.locked === false;
  if (!g0Pass) {
    defects.push({
      id: 'district-g1-g0-prerequisite',
      severity: 'BLOCKER',
      summary: 'G0 is not an auditable PASS with District unlocked.'
    });
  }
  if (missingPaths.length > 0) {
    defects.push({
      id: 'district-g1-missing-paths',
      severity: 'BLOCKER',
      summary: `Missing required District viewport artifacts: ${missingPaths.join(', ')}`
    });
  }

  const checksPassed = checks.filter(check => check.status === 'PASS').length;
  const checksFailed = checks.length - checksPassed;
  const assertionsPassed = checks.reduce((total, check) => total + check.passed, 0);
  const assertionsFailed = checks.reduce((total, check) => total + check.failed, 0);
  const evidence = {
    schemaVersion: 1,
    gate: 'District/G1 run',
    executedAt: new Date().toISOString(),
    environment: {
      platform: `${process.platform}-${process.arch}`,
      node: process.version,
      python: version([PYTHON, '--version'])
    },
    prerequisiteGates: { G0: g0 },
    checks,
    resultCounts: { checksPassed, checksFailed, assertionsPassed, assertionsFailed },
    missingPaths,
    defects,
    decision: defects.length === 0 && checksFailed === 0 && assertionsFailed === 0 ? 'PASS' : 'FAIL'
  };
  fs.mkdirSync(path.dirname(EVIDENCE_PATH), { recursive: true });
  fs.writeFileSync(EVIDENCE_PATH, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  console.log(`${evidence.decision}: District G1 run; ${assertionsPassed} passed, ${assertionsFailed} failed`);
  console.log(`Evidence: ${path.relative(GAME_ROOT, EVIDENCE_PATH).replaceAll('\\', '/')}`);

  // Remove any stale PASS before recording. A crash or recording failure must leave
  // either an explicit locked artifact or no artifact, never a previous unlock.
  try {
    generateBootstrap(null, G1_BOOTSTRAP_PATH);
  } catch (error) {
    fs.rmSync(G1_BOOTSTRAP_PATH, { force: true });
    console.error(`FAIL: could not prime locked G1 bootstrap: ${error.message}`);
  }

  const recorded = spawnSync(process.execPath, [
    'tools/quality_gate_runner.js', 'record-g1', '--run', EVIDENCE_PATH
  ], { cwd: GAME_ROOT, stdio: 'inherit', windowsHide: true });
  const recordStatus = Number.isInteger(recorded.status) ? recorded.status : 1;
  let bootstrapStatus = 0;
  try {
    const recordedG1 = loadStore(DEFAULT_STORE).gates.G1;
    const currentG1 = recordedG1 && recordedG1.executedAt === evidence.executedAt
      ? recordedG1
      : null;
    const generated = generateBootstrap(currentG1, G1_BOOTSTRAP_PATH);
    console.log(`${generated.decision}: runtime G1 bootstrap generated at ${
      path.relative(GAME_ROOT, generated.outputPath).replaceAll('\\', '/')}`);
  } catch (error) {
    fs.rmSync(G1_BOOTSTRAP_PATH, { force: true });
    console.error(`FAIL: could not generate runtime G1 bootstrap: ${error.stack || error.message}`);
    bootstrapStatus = 1;
  }
  return recordStatus === 0 && bootstrapStatus === 0 ? 0 : 1;
}

if (require.main === module) {
  try {
    process.exitCode = runDistrictGate();
  } catch (error) {
    console.error(`FAIL: ${error.stack || error.message}`);
    process.exitCode = 1;
  }
}

module.exports = { commandDefinitions, parseCounts, runDistrictGate };
