'use strict';

const fs = require('node:fs');
const path = require('node:path');
const G3 = require('./g3_contract.js');

const PRIVATE_CHILD_EXECUTION_CAPABILITY = Object.freeze({
  protocol: 'the-red-den/g3-private-child-test-capability-v1'
});

const HASH_FIELDS = Object.freeze([
  'nonceSha256',
  'qualificationSha256',
  'parentRunnerSha256',
  'childRunnerSha256',
  'fixtureAuditRunnerSha256',
  'g3PolicySha256',
  'g3InventorySha256',
  'dependencyInventorySha256',
  'dependencyPolicySha256',
  'sourceTreeSha256',
  'scannedFilesDigest',
  'commandsDigest',
  'environmentSha256',
  'storeSha256',
  'g2Sha256',
  'toolchainSha256'
]);

function identityProjection(identity) {
  return Object.fromEntries([
    'protocol', 'runId', ...HASH_FIELDS, 'storeRevision'
  ].map(field => [field, identity[field]]));
}

function validateIdentityShape(identity, protocol) {
  return G3.isPlainObject(identity) && identity.protocol === protocol &&
    /^[a-f0-9]{32}$/u.test(identity.runId || '') &&
    HASH_FIELDS.every(field => G3.validHash(identity[field])) &&
    Number.isInteger(identity.storeRevision) && identity.storeRevision >= 0;
}

function validateExecutionIdentity(context, options = {}) {
  const root = path.resolve(options.root || G3.GAME_ROOT);
  const contract = options.contract || G3.loadContract(root);
  const identity = context && context.executionIdentity;
  if (!G3.isPlainObject(context) || context.protocol !== contract.policy.protocol ||
      !/^[a-f0-9]{64}$/u.test(context.nonce || '') ||
      !validateIdentityShape(identity, contract.policy.protocol) ||
      G3.sha256Bytes(Buffer.from(context.nonce, 'utf8')) !== identity.nonceSha256) {
    throw new Error('encounter_gate_runner execution capability is invalid');
  }
  const layout = G3.assertSafeRunRoot(root, context.runDir, identity.runId);
  const sourcePaths = {
    parentRunnerSha256: path.join(root, G3.PARENT_FILE),
    childRunnerSha256: options.runnerPath || path.join(root, G3.CHILD_FILE),
    fixtureAuditRunnerSha256: path.join(root, G3.FIXTURE_AUDIT_FILE),
    g3PolicySha256: contract.policyPath,
    g3InventorySha256: contract.inventoryPath
  };
  for (const [field, filePath] of Object.entries(sourcePaths)) {
    G3.assertNoLinks(root, filePath, { label: field });
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile() ||
        G3.sha256File(filePath) !== identity[field]) {
      throw new Error(`encounter_gate_runner ${field} identity drift`);
    }
  }
  const definitions = G3.commandDefinitions(root, layout, contract);
  const commands = G3.commandManifest(definitions, contract.inventory.requiredChecks);
  if (G3.sha256Canonical(commands) !== identity.commandsDigest) {
    throw new Error('encounter_gate_runner command identity drift');
  }
  const environment = options.environment || G3.minimalEnvironment({}, contract.policy);
  if (G3.sha256Canonical(environment) !== identity.environmentSha256) {
    throw new Error('encounter_gate_runner environment identity drift');
  }
  const captureAttestation = options.captureAttestation || G3.captureDependencyAttestation;
  const attestation = captureAttestation(root, environment, options.attestationOptions || {});
  for (const [attestationField, identityField] of [
    ['inventorySha256', 'dependencyInventorySha256'],
    ['policySha256', 'dependencyPolicySha256'],
    ['sourceTreeSha256', 'sourceTreeSha256'],
    ['scannedFilesDigest', 'scannedFilesDigest']
  ]) {
    if (attestation[attestationField] !== identity[identityField]) {
      throw new Error(`encounter_gate_runner ${identityField} identity drift`);
    }
  }
  const captureToolchain = options.captureToolchain || G3.captureToolchain;
  const toolchain = captureToolchain(root, environment, options.toolchainOptions || {});
  if (G3.sha256Canonical(toolchain) !== identity.toolchainSha256) {
    throw new Error('encounter_gate_runner toolchain identity drift');
  }
  const attempt = G3.readJson(layout.attemptPath, 'G3 attempt');
  const qualification = G3.isPlainObject(attempt.qualification)
    ? { ...attempt.qualification } : null;
  const qualificationSha256 = qualification && qualification.qualificationSha256;
  if (qualification) delete qualification.qualificationSha256;
  if (attempt.schema !== contract.policy.schemas.attempt || attempt.protocol !== contract.policy.protocol ||
      attempt.runId !== identity.runId || typeof attempt.startedAt !== 'string' ||
      attempt.startedAt.length === 0 ||
      G3.canonicalJson(attempt.executionIdentity) !== G3.canonicalJson(identity) ||
      Object.prototype.hasOwnProperty.call(attempt, 'nonce') ||
      G3.sha256Canonical(attempt.commandManifest) !== identity.commandsDigest ||
      !qualification || qualificationSha256 !== identity.qualificationSha256 ||
      G3.sha256Canonical(qualification) !== qualificationSha256 ||
      !G3.isPlainObject(attempt.policy) ||
      attempt.policy.path !== G3.relativeToRoot(contract.policyPath, root) ||
      attempt.policy.sha256 !== contract.policySha256 ||
      !G3.isPlainObject(attempt.inventory) ||
      attempt.inventory.path !== G3.relativeToRoot(contract.inventoryPath, root) ||
      attempt.inventory.sha256 !== contract.inventorySha256 ||
      !G3.isPlainObject(attempt.initialStore) ||
      attempt.initialStore.sha256 !== identity.storeSha256 ||
      attempt.initialStore.revision !== identity.storeRevision ||
      !G3.isPlainObject(attempt.predecessor) || attempt.predecessor.gate !== 'G2' ||
      attempt.predecessor.decision !== 'PASS' || attempt.predecessor.sha256 !== identity.g2Sha256) {
    throw new Error('encounter_gate_runner attempt identity is invalid');
  }
  return { contract, identity: identityProjection(identity), layout, commands, definitions, toolchain, attestation };
}

function parentExecutionFromEnvironment(environment = process.env, options = {}) {
  const key = Object.keys(environment).find(name => name.toUpperCase() === G3.PARENT_CONTEXT_ENV);
  const serialized = key && environment[key];
  if (key) delete environment[key];
  if (!serialized) throw new Error('encounter_gate_runner requires canonical execute-g3 parent context');
  let context;
  try { context = JSON.parse(serialized); }
  catch (error) { throw new Error(`encounter_gate_runner parent context is invalid JSON: ${error.message}`); }
  const root = path.resolve(options.root || G3.GAME_ROOT);
  const contract = options.contract || G3.loadContract(root);
  const cleanEnvironment = G3.minimalEnvironment(environment, contract.policy);
  const validated = validateExecutionIdentity(context, {
    ...options, root, contract, environment: cleanEnvironment
  });
  return {
    context,
    cleanEnvironment,
    ...validated,
    parentExecution: {
      ...validated.identity,
      identitySha256: G3.sha256Canonical(validated.identity)
    }
  };
}

function initialRunDirectoryIsExclusive(layout) {
  const leaves = G3.listLeaves(layout.runDir);
  return leaves.length === 1 && path.resolve(leaves[0]) === path.resolve(layout.attemptPath) &&
    fs.readdirSync(layout.logs).length === 0 && fs.readdirSync(layout.screenshots).length === 0;
}

function resultCounts(checks) {
  return {
    checksPassed: checks.filter(G3.successfulCheck).length,
    checksFailed: checks.filter(check => !G3.successfulCheck(check)).length,
    assertionsPassed: checks.reduce((total, check) => total +
      (Number.isInteger(check.passed) ? check.passed : 0), 0),
    assertionsFailed: checks.reduce((total, check) => total +
      (Number.isInteger(check.failed) ? check.failed : 1), 0)
  };
}

function runEncounterGateWithCapability(capability, options = {}) {
  if (capability !== PRIVATE_CHILD_EXECUTION_CAPABILITY) {
    throw new Error('encounter_gate_runner injectable execution requires a private capability');
  }
  const root = path.resolve(options.root || G3.GAME_ROOT);
  if (!options.allowDifferentCwd && path.resolve(process.cwd()) !== root) {
    throw new Error('run encounter_gate_runner from the nsfw-game directory');
  }
  const sourceEnvironment = options.environment || process.env;
  const validated = parentExecutionFromEnvironment(sourceEnvironment, {
    ...options,
    root
  });
  const context = validated.context;
  const contract = validated.contract;
  const identity = validated.identity;
  const layout = validated.layout;
  const commands = validated.commands;
  const definitions = validated.definitions;
  const cleanEnvironment = validated.cleanEnvironment;
  const parentExecution = validated.parentExecution || {
    ...identity,
    identitySha256: G3.sha256Canonical(identity)
  };

  if (!initialRunDirectoryIsExclusive(layout)) {
    throw new Error('G3 run directory is reused, orphaned, or already contains evidence');
  }
  const expectedDefinitions = G3.commandDefinitions(root, layout, contract);
  const actualManifest = G3.commandManifest(definitions, contract.inventory.requiredChecks);
  if (G3.canonicalJson(actualManifest) !== G3.canonicalJson(commands) ||
      G3.canonicalJson(G3.commandManifest(expectedDefinitions, contract.inventory.requiredChecks)) !==
        G3.canonicalJson(commands)) {
    throw new Error('G3 child command definitions diverge from the parent identity');
  }

  const checks = [];
  for (const checkId of contract.inventory.requiredChecks) {
    const definition = definitions[checkId];
    checks.push(G3.runCheck(definition, {
      root,
      layout,
      environment: cleanEnvironment,
      spawnSync: options.spawnSync
    }));
  }

  const defects = [];
  for (const check of checks) {
    if (!G3.successfulCheck(check)) {
      const suffix = check.timedOut ? ' timed out' : check.signal ? ` received ${check.signal}` : ' failed';
      defects.push(G3.defect(`g3-check-${check.name}`, `G3 check ${check.name}${suffix}.`));
    }
  }
  const browserValidation = G3.validateBrowserReport(layout.browserReportPath, layout, contract);
  defects.push(...browserValidation.defects);
  let fixtureValidation = { audit: null, defects: [] };
  if (fs.existsSync(layout.fixtureAuditPath) && fs.existsSync(layout.browserReportPath)) {
    fixtureValidation = G3.validateFixtureAuditReport(
      layout.fixtureAuditPath,
      layout.browserReportPath,
      layout.runId,
      contract,
      path.join(root, G3.HARNESS_FILE)
    );
    defects.push(...fixtureValidation.defects);
  } else {
    defects.push(G3.defect('g3-fixture-audit-missing', 'G3 fixture audit is missing.'));
  }
  const paths = G3.artifactPathsForRun(root, layout.runId, contract);
  const propertyLog = paths[contract.inventory.checkLogs['task9-node'].id];
  const propertyEvidence = G3.parsePropertyEvidence(propertyLog, contract);
  defects.push(...propertyEvidence.defects);

  try {
    validateExecutionIdentity(context, {
      ...options,
      root,
      contract,
      environment: cleanEnvironment
    });
  } catch (error) {
    defects.push(G3.defect('g3-post-execution-identity', error.message));
  }

  const beforeRunPaths = Object.fromEntries(Object.entries(paths).filter(([id]) => id !== 'run'));
  const missingPaths = Object.entries(beforeRunPaths)
    .filter(([, filePath]) => !fs.existsSync(filePath) || !fs.statSync(filePath).isFile())
    .map(([id]) => id);
  if (missingPaths.length) {
    defects.push(G3.defect('g3-missing-artifacts', `Missing G3 artifacts: ${missingPaths.join(', ')}`));
  }
  const existingBeforeRun = Object.fromEntries(Object.entries(beforeRunPaths)
    .filter(([, filePath]) => fs.existsSync(filePath) && fs.statSync(filePath).isFile()));
  if (!G3.exactLeafSet(layout, Object.values(existingBeforeRun))) {
    defects.push(G3.defect('g3-extra-artifacts', 'G3 run contains an unexpected artifact before finalization.'));
  }
  const artifactBindings = G3.bindingsFor(existingBeforeRun, root);
  const artifactInventorySha256 = G3.sha256Canonical(artifactBindings);
  const counts = resultCounts(checks);
  if (counts.checksPassed !== contract.inventory.requiredChecks.length || counts.checksFailed !== 0 ||
      counts.assertionsFailed !== 0) {
    defects.push(G3.defect('g3-result-counts', 'G3 check result counts did not reconcile to zero failures.'));
  }
  const decision = defects.length === 0 ? 'PASS' : 'FAIL';
  const run = {
    schema: contract.policy.schemas.run,
    gate: 'G3',
    milestone: contract.policy.milestone,
    decision,
    runId: layout.runId,
    executedAt: (options.now || (() => new Date().toISOString()))(),
    parentExecution,
    commandManifest: commands,
    toolchain: validated.toolchain,
    policy: {
      path: G3.relativeToRoot(contract.policyPath, root),
      schema: contract.policy.schema,
      sha256: contract.policySha256
    },
    inventory: {
      path: G3.relativeToRoot(contract.inventoryPath, root),
      schema: contract.inventory.schema,
      sha256: contract.inventorySha256
    },
    predecessor: { gate: 'G2', decision: 'PASS', sha256: identity.g2Sha256 },
    initialStore: { sha256: identity.storeSha256, revision: identity.storeRevision },
    checks,
    resultCounts: counts,
    properties: propertyEvidence.pbt,
    browser: browserValidation.report ? {
      schema: browserValidation.report.schema,
      status: browserValidation.report.status,
      counts: browserValidation.report.counts,
      sha256: G3.sha256File(layout.browserReportPath)
    } : null,
    fixtureAudit: fixtureValidation.audit ? {
      schema: fixtureValidation.audit.schema,
      status: fixtureValidation.audit.status,
      counts: fixtureValidation.audit.counts,
      sha256: G3.sha256File(layout.fixtureAuditPath)
    } : null,
    artifactBindings,
    artifactInventorySha256,
    missingPaths,
    runtimeErrors: browserValidation.report && browserValidation.report.runtime
      ? Object.values(browserValidation.report.runtime.totals || {}).some(value => value !== 0)
        ? [browserValidation.report.runtime.totals] : []
      : [],
    blockers: defects.map(item => item.id),
    defects,
    manifest: {
      path: G3.relativeToRoot(layout.manifestPath, root),
      schema: contract.policy.schemas.manifest,
      artifactInventorySha256
    }
  };
  G3.writeJsonAtomic(layout.runPath, run, { exclusive: true });

  const manifestPaths = Object.fromEntries(Object.entries(paths)
    .filter(([, filePath]) => fs.existsSync(filePath) && fs.statSync(filePath).isFile()));
  const manifest = G3.buildManifest(
    layout.runId, manifestPaths, root, contract.policy, artifactInventorySha256);
  G3.writeJsonAtomic(layout.manifestPath, manifest, { exclusive: true });
  if (decision === 'PASS') {
    G3.verifyManifest(layout.manifestPath, paths, root, layout, contract);
  }
  console.log(`${decision}: Encounters G3 evidence; ${counts.assertionsPassed} passed, ${counts.assertionsFailed} failed`);
  return decision === 'PASS' ? 0 : 1;
}

function runEncounterGate() {
  if (arguments.length !== 0) {
    throw new Error('encounter_gate_runner production API rejects injected context and test seams');
  }
  return runEncounterGateWithCapability(PRIVATE_CHILD_EXECUTION_CAPABILITY, {});
}

if (require.main === module) {
  try { process.exitCode = runEncounterGate(); }
  catch (error) { console.error(`FAIL: ${error.stack || error.message}`); process.exitCode = 1; }
}

module.exports = {
  HASH_FIELDS,
  identityProjection,
  initialRunDirectoryIsExclusive,
  resultCounts,
  runEncounterGate,
  validateIdentityShape
};
