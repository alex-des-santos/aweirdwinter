'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const GAME_ROOT = path.resolve(__dirname, '..');
const POLICY_FILE = 'tools/g3-policy.json';
const INVENTORY_FILE = 'tools/g3-inventory.json';
const HARNESS_FILE = 'test/verify_task9_browser.py';
const PARENT_FILE = 'tools/quality_gate_runner.js';
const CHILD_FILE = 'tools/encounter_gate_runner.js';
const FIXTURE_AUDIT_FILE = 'tools/g3_fixture_audit.js';
const PARENT_CONTEXT_ENV = 'RED_DEN_G3_PARENT_CONTEXT';
const FIXTURE_AUDIT_CHECKS = Object.freeze([
  'source-mutation-boundaries',
  'declared-mutation-allowlist',
  'runtime-fixture-inventory',
  'runtime-fixture-validation'
]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(key =>
      `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function sha256Bytes(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sha256Canonical(value) {
  return sha256Bytes(Buffer.from(canonicalJson(value), 'utf8'));
}

function sha256File(filePath) {
  return sha256Bytes(fs.readFileSync(filePath));
}

function readJson(filePath, label = path.basename(filePath)) {
  let value;
  try {
    value = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    throw new Error(`${label} is not valid JSON: ${error.message}`);
  }
  if (!isPlainObject(value)) throw new Error(`${label} must contain a JSON object`);
  return value;
}

function sameUniqueSet(actual, expected) {
  return Array.isArray(actual) && Array.isArray(expected) &&
    actual.length === expected.length && new Set(actual).size === actual.length &&
    new Set(expected).size === expected.length && expected.every(value => actual.includes(value));
}

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function validHash(value) {
  return typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
}

function defect(id, summary) {
  return { id, severity: 'BLOCKER', summary };
}

const DETAIL_TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean']);

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

const CANONICAL_G3_CONTRACT = deepFreeze({
  canonicalCommand: 'node tools/quality_gate_runner.js execute-g3',
  authoritativeSources: [
    'tools/quality_gate_runner.js',
    'tools/encounter_gate_runner.js',
    'tools/g3_contract.js',
    'tools/g3_fixture_audit.js',
    'tools/g3-policy.json',
    'tools/g3-inventory.json',
    'test/verify_task9_browser.py',
    'test/combat_service.test.js',
    'test/encounter_service.test.js',
    'test/setpiece_service.test.js',
    'test/state_gateway.test.js',
    'test/task9_properties.test.js',
    'test/task9_world_integration.test.js'
  ],
  checks: [
    ['canonical-node', ['$NODE', 'test/run.js']],
    ['javascript-properties', ['$NODE', '--test', 'test/toolchain.test.js']],
    ['python-properties', ['$PYTHON', '-m', 'unittest', 'discover', '-s', 'tools', '-p',
      'test_property_*.py']],
    ['gate-tooling', ['$NODE', '--test', 'test/gate_evaluator.test.js',
      'test/quality_gate_runner.test.js', 'test/g1_runtime_bootstrap.test.js',
      'test/world_gate_runner.test.js', 'test/g3_gate_runner.test.js',
      'test/g3_quality_gate_runner.test.js']],
    ['python-tooling', ['$PYTHON', '-m', 'unittest', 'discover', '-s', 'tools', '-p', 'test_*.py']],
    ['baseline-browser', ['$PYTHON', 'test/verify_browser.py']],
    ['package-inputs', ['$PYTHON', 'tools/package_builder.py', '--check']],
    ['active-reference-audit', ['$PYTHON', 'tools/active_reference_audit.py']],
    ['task9-node', ['$NODE', '--test', 'test/combat_service.test.js',
      'test/encounter_service.test.js', 'test/setpiece_service.test.js',
      'test/state_gateway.test.js', 'test/task9_properties.test.js',
      'test/task9_world_integration.test.js']],
    ['task9-browser', ['$PYTHON', 'test/verify_task9_browser.py', '--report',
      '$BROWSER_REPORT', '--screenshots', '$SCREENSHOTS']],
    ['fixture-audit', ['$NODE', 'tools/g3_fixture_audit.js', '--run-root', '$RUN_ROOT',
      '--policy', '$POLICY', '--inventory', '$INVENTORY', '--harness', '$HARNESS',
      '--browser-report', '$BROWSER_REPORT', '--output', '$FIXTURE_AUDIT']]
  ],
  requirementMatrix: {
    '2.3': ['canonical-node', 'task9-node'],
    '2.4': ['baseline-browser', 'task9-browser'],
    '2.5': ['gate-tooling', 'python-tooling', 'active-reference-audit'],
    '4.10': ['task9-node', 'task9-browser'],
    '4.11': ['task9-node', 'task9-browser'],
    '4.12': ['task9-node', 'task9-browser'],
    '5.6': ['task9-node', 'task9-browser'],
    '5.8': ['task9-node', 'task9-browser'],
    '5.9': ['task9-node', 'task9-browser'],
    '6.1': ['task9-node', 'task9-browser'],
    '6.2': ['task9-node', 'task9-browser'],
    '6.3': ['task9-node', 'task9-browser'],
    '6.4': ['task9-node', 'task9-browser', 'property-evidence'],
    '6.5': ['task9-node', 'task9-browser'],
    '6.6': ['task9-node', 'task9-browser', 'property-evidence'],
    '6.7': ['task9-node', 'task9-browser', 'property-evidence'],
    '6.8': ['task9-node', 'task9-browser', 'property-evidence'],
    '6.9': ['task9-node', 'task9-browser'],
    '6.10': ['task9-node', 'task9-browser'],
    '6.11': ['task9-node', 'task9-browser'],
    '6.12': ['task9-node', 'task9-browser', 'property-evidence'],
    '6.13': ['task9-node', 'task9-browser'],
    '6.14': ['task9-node', 'task9-browser'],
    '6.15': ['task9-node', 'task9-browser'],
    '6.16': ['task9-node', 'task9-browser'],
    '6.17': ['task9-node', 'task9-browser', 'property-evidence'],
    '7.1': ['task9-node', 'task9-browser'],
    '7.2': ['task9-node', 'task9-browser'],
    '7.3': ['task9-node', 'task9-browser'],
    '7.4': ['task9-node', 'task9-browser'],
    '7.5': ['task9-node', 'task9-browser', 'property-evidence'],
    '7.6': ['task9-node', 'task9-browser'],
    '7.7': ['task9-node', 'task9-browser'],
    '7.8': ['task9-node', 'task9-browser'],
    '7.9': ['task9-node', 'task9-browser'],
    '7.10': ['task9-node', 'task9-browser'],
    '7.11': ['task9-node', 'task9-browser'],
    '7.12': ['task9-node', 'task9-browser'],
    '7.13': ['task9-node', 'task9-browser', 'fixture-boundary'],
    '9.6': ['canonical-node', 'task9-node'],
    '9.7': ['canonical-node', 'task9-node'],
    '9.8': ['canonical-node', 'task9-node'],
    '9.9': ['canonical-node', 'task9-node', 'task9-browser'],
    '9.10': ['canonical-node', 'task9-node', 'task9-browser'],
    '9.11': ['canonical-node', 'task9-node', 'task9-browser'],
    '9.12': ['canonical-node', 'task9-node', 'task9-browser'],
    '12.1': ['canonical-node', 'javascript-properties', 'python-properties', 'gate-tooling',
      'python-tooling', 'baseline-browser', 'package-inputs', 'active-reference-audit',
      'task9-node', 'task9-browser', 'fixture-audit'],
    '12.3': ['canonical-node', 'task9-node'],
    '12.7': ['task9-node', 'task9-browser', 'property-evidence'],
    '12.8': ['canonical-node', 'task9-node'],
    '12.10': ['task9-browser', 'browser-schema'],
    '12.11': ['task9-browser', 'browser-schema'],
    '12.12': ['g2-predecessor', 'store-cas'],
    '12.13': ['store-cas', 'commit-readback'],
    '12.14': ['g2-predecessor', 'store-cas'],
    '12.15': ['run-root-containment', 'artifact-manifest'],
    '12.16': ['execution-identity', 'artifact-manifest'],
    '12.17': ['g2-predecessor', 'execution-identity', 'browser-schema',
      'fixture-boundary', 'store-cas'],
    '12.18': ['store-cas', 'commit-readback', 'idempotency']
  },
  requiredSubtests: [
    ['task9-node', 'combat-active-phase',
      '9.2.1 creates, normalizes and validates one ACTIVE phase with positive HP', ['6.3', '6.5']],
    ['task9-node', 'combat-rejected-actions-preserve-snapshots',
      '9.2.3 unavailable action, costs, full-health heal and malformed input preserve snapshots',
      ['6.6', '6.8']],
    ['task9-node', 'combat-terminal-phases',
      '9.2.4 victory, defeat and escaped states are terminal and irreversible', ['6.17']],
    ['task9-node', 'combat-nonce-idempotency',
      '9.2.5 duplicate nonce is ignored and victory reward resolves exactly once', ['6.12']],
    ['task9-node', 'encounter-catalog-contract',
      'catalog is valid and documents increasing threat/reward tiers, scopes, biomes, and triggers',
      ['6.1', '6.9']],
    ['task9-node', 'encounter-registry-authority',
      '9.11.1 encounter registry is the sole source of canonical combat and reward definitions',
      ['6.1', '6.9']],
    ['task9-node', 'encounter-deterministic-selection',
      'selection is deterministic by seed/scope/tier/biome/counter and does not consume global RNG',
      ['6.1', '12.7']],
    ['task9-node', 'setpiece-six-landmark-contracts',
      '9.4 registry defines and validates exactly the six landmark contracts', ['7.1', '7.2']],
    ['task9-node', 'setpiece-cost-transparent-scenes',
      '9.4 scenes are connected, deterministic, cost-transparent, and use mapped local portraits',
      ['7.3', '7.4']],
    ['task9-node', 'setpiece-one-shot-persistence',
      '9.5 one-shot completion persists before map return and revisits are cleared', ['7.5', '7.7']],
    ['task9-node', 'setpiece-repeatable-cooldown',
      '9.5 repeatable setpiece applies cooldown and resets deterministically', ['7.5', '7.8']],
    ['task9-node', 'red-gate-provenance',
      '9.11.4 Red Gate entry and persisted effects require explicit Quiet Hospital provenance',
      ['7.10', '7.11', '7.12']],
    ['task9-node', 'world-automatic-enemy-cadence',
      'enemy cadence is private, persists a full interval, keeps one logical timer, and attacks automatically once per deadline',
      ['6.7', '6.13', '6.14']],
    ['task9-node', 'world-reload-combat-once',
      'reload applies at most one overdue enemy attack and legacy combat receives a persisted full interval first',
      ['6.15', '6.16']],
    ['task9-node', 'world-pending-loot-atomic',
      'public pending loot preview exposes exact weight and discard plus claim commits atomically once',
      ['4.10', '4.11', '5.6', '5.8']],
    ['task9-node', 'world-save-failure-rollback',
      'save failure rolls back defeat, claim, abandon, refuge, and hostile offer boundaries',
      ['5.9', '6.6', '7.13']],
    ['task9-node', 'property-economic-bounds',
      'Property 2: District, expedition, combat, and choice costs/losses stay bounded (seed=92612067, cases=250)',
      ['4.10', '6.4', '6.5', '7.5']],
    ['task9-node', 'property-rejected-actions',
      'Property 6: rejected embark, movement, choice, and combat action preserve snapshots (seed=92612067, cases=250)',
      ['6.6', '7.5']],
    ['task9-node', 'property-combat-nonces',
      'Property 11: repeated nonces do not change combat resolution (seed=9061212, cases=250)',
      ['6.12']],
    ['task9-node', 'property-terminal-phases',
      'Property 12: phases are exclusive and terminal phases never reactivate (seed=9061212, cases=250)',
      ['6.17']]
  ],
  browserAssertions: [
    ['browser.encounter.visible-encounter-offers-fight-flee-and-social',
      { resolutions: 'array', encounter: 'object' }],
    ['browser.encounter.every-visible-resolution-publishes-eligibility-cost-and-consequence',
      { resolutions: 'array', encounter: 'object' }],
    ['browser.combat.fight-starts-with-visible-hp-and-one-persisted-automatic-enemy-deadline',
      { action: 'string', hpText: 'string', cadence: 'string', manualAttackButtons: 'integer',
        combat: 'object' }],
    ['browser.combat.scheduled-enemy-attack-lowers-hp-and-public-heal-consumes-one-cloth',
      { attackAction: 'string', healAction: 'string', beforeHp: 'number', attackedHp: 'number',
        healedHp: 'number', healLabel: 'string' }],
    ['browser.combat.public-strike-applies-damage-and-exposes-a-visible-disabled-cooldown',
      { action: 'string', label: 'string', disabled: 'boolean' }]
  ],
  browserJourneys: [
    ['encounter-visible-resolutions', { interaction: 'string', types: 'array' }],
    ['social-resolution', { interaction: 'string', costs: 'array' }],
    ['flight-resolution', { interaction: 'string', found: 'boolean', counter: 'integer',
      id: 'string', selectionKey: 'string' }],
    ['fight-victory-automatic-cadence-loot-once',
      { interaction: 'string', automaticEnemyActionsObserved: 'integer', strikeClicks: 'integer' }],
    ['automatic-defeat-no-safe-return',
      { interaction: 'string', automaticEnemyActions: 'integer' }],
    ['full-loot-public-preview-discard-claim',
      { interaction: 'string', strikeClicks: 'integer', discard: 'object' }],
    ['three-visible-encounter-tiers', { tiers: 'array' }],
    ['six-public-landmark-types', { landmarks: 'array' }],
    ['one-shot-setpiece-paid-reload-complete-revisit',
      { interaction: 'string', landmark: 'string', reload: 'boolean', replay: 'boolean' }],
    ['repeatable-full-loom-narrative-reload-complete-cooldown-revisit',
      { interaction: 'string', reload: 'boolean', cooldownFixture: 'string',
        completionCount: 'integer' }],
    ['quiet-hospital-to-red-gate-public-provenance',
      { interaction: 'string', routeLength: 'integer', reload: 'boolean', finalUnlock: 'string' }],
    ['responsive-setpiece-360x640',
      { interaction: 'string', noHorizontalOverflow: 'boolean', controlsAtLeast44px: 'boolean',
        imageProportional: 'boolean' }],
    ['responsive-setpiece-768x1024',
      { interaction: 'string', noHorizontalOverflow: 'boolean', controlsAtLeast44px: 'boolean',
        imageProportional: 'boolean' }],
    ['responsive-setpiece-1366x768',
      { interaction: 'string', noHorizontalOverflow: 'boolean', controlsAtLeast44px: 'boolean',
        imageProportional: 'boolean' }]
  ]
});

function canonicalContractProjection(policy, inventory) {
  const checks = Array.isArray(policy && policy.checks) ? policy.checks : [];
  const browser = isPlainObject(policy && policy.browser) ? policy.browser : {};
  const inventoryBrowser = isPlainObject(inventory && inventory.browser) ? inventory.browser : {};
  return {
    canonicalCommand: policy && policy.canonicalCommand,
    authoritativeSources: policy && policy.authoritativeSources,
    inventoryAuthoritativeSources: inventory && inventory.authoritativeSources,
    checks: checks.map(check => [check && check.id, check && check.argv]),
    inventoryRequiredChecks: inventory && inventory.requiredChecks,
    requirementMatrix: policy && policy.requirementMatrix,
    requiredSubtests: checks.flatMap(check => Array.isArray(check && check.requiredSubtests)
      ? check.requiredSubtests.map(item => [
        check.id, item && item.id, item && item.title, item && item.requirements
      ]) : []),
    browserAssertions: (Array.isArray(browser.requiredAssertions) ? browser.requiredAssertions : [])
      .map(item => [item && item.id,
        item && item.detail && item.detail.type === 'object' ? item.detail.requiredFields : null]),
    browserJourneys: (Array.isArray(browser.journeyContracts) ? browser.journeyContracts : [])
      .map(item => [item && item.id,
        item && item.detail && item.detail.type === 'object' ? item.detail.requiredFields : null]),
    inventoryJourneys: inventoryBrowser.journeys
  };
}

function validateCanonicalContract(policy, inventory) {
  const observed = canonicalContractProjection(policy, inventory);
  const expected = {
    ...CANONICAL_G3_CONTRACT,
    inventoryAuthoritativeSources: CANONICAL_G3_CONTRACT.authoritativeSources,
    inventoryRequiredChecks: CANONICAL_G3_CONTRACT.checks.map(item => item[0]),
    inventoryJourneys: CANONICAL_G3_CONTRACT.browserJourneys.map(item => item[0])
  };
  if (canonicalJson(observed) !== canonicalJson(expected)) {
    throw new Error('G3 policy or inventory diverges from the independent canonical contract');
  }
  return true;
}

function semanticId(value) {
  return typeof value === 'string' && value.length >= 4 &&
    /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/u.test(value) &&
    !/(?:synthetic|placeholder|dummy|todo)/iu.test(value);
}

function uniqueStrings(value, options = {}) {
  return Array.isArray(value) && value.length >= (options.minimum || 0) &&
    value.every(item => typeof item === 'string' && item.trim() === item && item.length > 0) &&
    new Set(value).size === value.length;
}

function valueHasType(value, type, requireContent = true) {
  if (type === 'object') return isPlainObject(value) && (!requireContent || Object.keys(value).length > 0);
  if (type === 'array') return Array.isArray(value) && (!requireContent || value.length > 0);
  if (type === 'string') return typeof value === 'string' && (!requireContent || value.trim().length > 0);
  if (type === 'integer') return Number.isInteger(value);
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (type === 'boolean') return typeof value === 'boolean';
  return false;
}

function validDetailSchema(schema) {
  return isPlainObject(schema) && schema.type === 'object' &&
    isPlainObject(schema.requiredFields) && Object.keys(schema.requiredFields).length > 0 &&
    Object.entries(schema.requiredFields).every(([field, type]) =>
      /^[A-Za-z][A-Za-z0-9]*$/u.test(field) && DETAIL_TYPES.has(type));
}

function validateTypedDetail(value, schema) {
  if (!validDetailSchema(schema) || !valueHasType(value, schema.type)) return false;
  return Object.entries(schema.requiredFields).every(([field, type]) =>
    Object.prototype.hasOwnProperty.call(value, field) && valueHasType(value[field], type));
}

function validateContract(policy, inventory) {
  if (!isPlainObject(policy) || policy.schema !== 'the-red-den/g3-policy-v1' ||
      policy.version !== 1 || policy.gate !== 'G3' ||
      policy.protocol !== 'the-red-den/g3-parent-execution-v1') {
    throw new Error('G3 policy schema or protocol is invalid');
  }
  if (!isPlainObject(inventory) || inventory.schema !== policy.schemas.inventory ||
      inventory.version !== 1 || inventory.gate !== 'G3' ||
      inventory.policySchema !== policy.schema) {
    throw new Error('G3 inventory schema or policy binding is invalid');
  }
  validateCanonicalContract(policy, inventory);
  const validSource = source => typeof source === 'string' && source.length > 0 &&
    source === source.replaceAll('\\', '/') && !path.posix.isAbsolute(source) &&
    path.posix.normalize(source) === source && source !== '..' && !source.startsWith('../');
  if (!uniqueStrings(policy.authoritativeSources, { minimum: 1 }) ||
      !uniqueStrings(inventory.authoritativeSources, { minimum: 1 }) ||
      !sameUniqueSet(policy.authoritativeSources, inventory.authoritativeSources) ||
      !policy.authoritativeSources.every(validSource) ||
      ![PARENT_FILE, CHILD_FILE, FIXTURE_AUDIT_FILE, POLICY_FILE, INVENTORY_FILE, HARNESS_FILE]
        .every(source => policy.authoritativeSources.includes(source))) {
    throw new Error('G3 authoritative source inventory is invalid or divergent');
  }

  const parsers = new Set([
    'results', 'tap', 'unittest', 'package-inputs', 'active-reference-audit',
    'task9-browser-report', 'fixture-audit-report'
  ]);
  if (!Array.isArray(policy.checks) || policy.checks.length === 0 ||
      !policy.checks.every(check => isPlainObject(check) && semanticId(check.id) &&
        uniqueStrings(check.argv, { minimum: 1 }) &&
        Number.isInteger(check.timeoutMs) && check.timeoutMs > 0 && parsers.has(check.parser))) {
    throw new Error('G3 policy checks are invalid');
  }
  const checkIds = policy.checks.map(check => check.id);
  if (!sameUniqueSet(checkIds, inventory.requiredChecks)) {
    throw new Error('G3 policy and inventory check sets diverge');
  }
  if (!isPlainObject(inventory.checkLogs) ||
      !sameUniqueSet(Object.keys(inventory.checkLogs), checkIds) ||
      !Object.values(inventory.checkLogs).every(entry => isPlainObject(entry) &&
        /^[A-Za-z][A-Za-z0-9]*$/u.test(entry.id || '') &&
        /^g3-[a-z0-9-]+\.log$/u.test(entry.file || ''))) {
    throw new Error('G3 check log inventory is invalid');
  }
  const logIds = Object.values(inventory.checkLogs).map(entry => entry.id);
  const logFiles = Object.values(inventory.checkLogs).map(entry => entry.file);
  if (new Set(logIds).size !== logIds.length || new Set(logFiles).size !== logFiles.length) {
    throw new Error('G3 check log inventory contains duplicates');
  }

  if (!uniqueStrings(policy.validators, { minimum: 1 }) ||
      !policy.validators.every(semanticId) || !uniqueStrings(policy.requirements, { minimum: 1 }) ||
      !isPlainObject(policy.requirementMatrix) ||
      !sameUniqueSet(Object.keys(policy.requirementMatrix), policy.requirements)) {
    throw new Error('G3 Requirement-to-check matrix is incomplete or contains extra requirements');
  }
  const knownEvidence = new Set([...checkIds, ...policy.validators]);
  if (!Object.entries(policy.requirementMatrix).every(([, evidenceIds]) =>
    uniqueStrings(evidenceIds, { minimum: 1 }) && evidenceIds.every(id => knownEvidence.has(id))) ||
      [...knownEvidence].some(id => !Object.values(policy.requirementMatrix).some(row => row.includes(id)))) {
    throw new Error('G3 Requirement-to-check matrix references unknown, duplicate, or unused evidence');
  }

  const requiredSubtestIds = new Set();
  const requiredSubtestTitles = new Set();
  for (const check of policy.checks) {
    if (check.requiredSubtests === undefined) continue;
    if (check.parser !== 'tap' || !Array.isArray(check.requiredSubtests) ||
        check.requiredSubtests.length === 0) {
      throw new Error(`G3 semantic subtest contract is invalid: ${check.id}`);
    }
    for (const subtest of check.requiredSubtests) {
      if (!isPlainObject(subtest) || !semanticId(subtest.id) ||
          typeof subtest.title !== 'string' || subtest.title.trim() !== subtest.title ||
          subtest.title.length < 12 || /(?:synthetic|placeholder|dummy|todo)/iu.test(subtest.title) ||
          !uniqueStrings(subtest.requirements, { minimum: 1 }) ||
          subtest.requirements.some(requirement => !policy.requirements.includes(requirement) ||
            !policy.requirementMatrix[requirement].includes(check.id)) ||
          requiredSubtestIds.has(subtest.id) || requiredSubtestTitles.has(subtest.title)) {
        throw new Error(`G3 semantic subtest contract is invalid: ${check.id}`);
      }
      requiredSubtestIds.add(subtest.id);
      requiredSubtestTitles.add(subtest.title);
    }
  }
  if (requiredSubtestIds.size === 0) throw new Error('G3 policy has no semantic Node subtests');

  if (!Array.isArray(policy.properties) || !Array.isArray(inventory.properties) ||
      policy.properties.length !== 4 || inventory.properties.length !== 4) {
    throw new Error('G3 property inventory is invalid');
  }
  for (const property of policy.properties) {
    const copy = inventory.properties.find(candidate => candidate.id === property.id);
    if (!copy || !semanticId(property.id) || copy.number !== property.number ||
        copy.seed !== property.seed || copy.cases !== property.cases ||
        copy.check !== property.check || typeof property.title !== 'string' ||
        !checkIds.includes(property.check)) {
      throw new Error(`G3 property contract diverges: ${property.id}`);
    }
  }

  if (!isPlainObject(policy.browser) || !isPlainObject(inventory.browser) ||
      !uniqueStrings(policy.browser.mutationAllowlist, { minimum: 1 }) ||
      !sameUniqueSet(policy.browser.mutationAllowlist,
        [...new Set(inventory.browser.fixtures.map(item => item.helper))]) ||
      !uniqueStrings(policy.browser.sourceMutationApis, { minimum: 1 }) ||
      !sameUniqueSet(Object.keys(inventory.browser.seeds), [
        'encounter', 'defeat', 'loot', 'setpiece', 'landmarks', 'provenance', 'responsive'
      ]) || !sameUniqueSet(Object.keys(inventory.browser.viewports), [
        '360x640', '768x1024', '1366x768'
      ])) {
    throw new Error('G3 browser policy and inventory diverge');
  }
  if (!uniqueStrings(inventory.browser.journeys, { minimum: 1 }) ||
      inventory.browser.journeys.length !== 14 ||
      !Array.isArray(inventory.browser.fixtures) || inventory.browser.fixtures.length !== 24 ||
      new Set(inventory.browser.fixtures.map(item => item.label)).size !== 24 ||
      inventory.browser.fixtures.some(item => !isPlainObject(item) ||
        typeof item.label !== 'string' || !policy.browser.mutationAllowlist.includes(item.helper))) {
    throw new Error('G3 browser journey or fixture inventory is invalid');
  }
  const viewportIds = Object.values(inventory.browser.viewports).map(item => item.id);
  const viewportFiles = Object.values(inventory.browser.viewports).map(item => item.file);
  if (new Set(viewportIds).size !== 3 || new Set(viewportFiles).size !== 3 ||
      !Object.values(inventory.browser.viewports).every(item =>
        Number.isInteger(item.width) && item.width > 0 &&
        Number.isInteger(item.minHeight) && item.minHeight > 0 &&
        /^setpiece-\d+x\d+\.png$/u.test(item.file || ''))) {
    throw new Error('G3 viewport inventory is invalid');
  }

  const browserCheck = policy.checks.find(check => check.id === policy.browser.reportCheck);
  const canonicalBrowserArgv = [
    '$PYTHON', HARNESS_FILE, '--report', '$BROWSER_REPORT', '--screenshots', '$SCREENSHOTS'
  ];
  if (!browserCheck || browserCheck.parser !== 'task9-browser-report' ||
      canonicalJson(browserCheck.argv) !== canonicalJson(canonicalBrowserArgv)) {
    throw new Error('G3 browser report command is not the canonical run-scoped argv');
  }
  const metadata = policy.browser.assertionMetadata;
  let idPattern;
  try { idPattern = isPlainObject(metadata) ? new RegExp(metadata.idPattern, 'u') : null; }
  catch (_) { idPattern = null; }
  if (!idPattern || !sameUniqueSet(metadata.allowedDetailTypes, [...DETAIL_TYPES]) ||
      !uniqueStrings(metadata.rejectTerms, { minimum: 1 })) {
    throw new Error('G3 browser assertion metadata policy is invalid');
  }
  const requiredAssertions = policy.browser.requiredAssertions;
  if (!Array.isArray(requiredAssertions) || requiredAssertions.length === 0 ||
      new Set(requiredAssertions.map(item => item && item.id)).size !== requiredAssertions.length ||
      new Set(requiredAssertions.map(item => item && `${item.section}:${item.name}`)).size !==
        requiredAssertions.length || requiredAssertions.some(item => !isPlainObject(item) ||
        !semanticId(item.id) || !idPattern.test(item.id) || typeof item.section !== 'string' ||
        typeof item.name !== 'string' || !uniqueStrings(item.requirements, { minimum: 1 }) ||
        item.requirements.some(requirement => !policy.requirements.includes(requirement) ||
          !policy.requirementMatrix[requirement].includes(browserCheck.id)) ||
        !uniqueStrings(item.journeys, { minimum: 1 }) ||
        item.journeys.some(id => !inventory.browser.journeys.includes(id)) ||
        !validDetailSchema(item.detail))) {
    throw new Error('G3 required browser assertion contract is invalid');
  }
  const journeyContracts = policy.browser.journeyContracts;
  if (!Array.isArray(journeyContracts) ||
      !sameUniqueSet(journeyContracts.map(item => item && item.id), inventory.browser.journeys) ||
      journeyContracts.some(item => !isPlainObject(item) || !semanticId(item.id) ||
        !uniqueStrings(item.requirements, { minimum: 1 }) ||
        item.requirements.some(requirement => !policy.requirements.includes(requirement) ||
          !policy.requirementMatrix[requirement].includes(browserCheck.id)) ||
        !validDetailSchema(item.detail))) {
    throw new Error('G3 browser journey contracts are invalid');
  }
  const browserRequirementCoverage = new Set([
    ...requiredAssertions.flatMap(item => item.requirements),
    ...journeyContracts.flatMap(item => item.requirements)
  ]);
  if (policy.requirements.some(requirement =>
    policy.requirementMatrix[requirement].includes(browserCheck.id) &&
      !browserRequirementCoverage.has(requirement))) {
    throw new Error('G3 browser requirement matrix lacks assertion or journey coverage');
  }
  if (!isPlainObject(policy.browser.expectedCounts) ||
      policy.browser.expectedCounts.journeys !== journeyContracts.length ||
      policy.browser.expectedCounts.assertions < requiredAssertions.length) {
    throw new Error('G3 browser expected counts are invalid');
  }

  if (!uniqueStrings(policy.environmentAllowlist, { minimum: 1 }) ||
      new Set(policy.environmentAllowlist.map(name => name.toUpperCase())).size !==
        policy.environmentAllowlist.length) {
    throw new Error('G3 environment allowlist is invalid');
  }
  const checkBudgetMs = policy.checks.reduce((total, check) => total + check.timeoutMs, 0);
  if (!isPlainObject(policy.timeouts) || !Number.isInteger(policy.timeouts.childOverheadMs) ||
      policy.timeouts.childOverheadMs <= 0 || !Number.isInteger(policy.timeouts.parentChildMs) ||
      policy.timeouts.parentChildMs < checkBudgetMs + policy.timeouts.childOverheadMs ||
      policy.timeouts.lockAcquisition !== 'single-attempt-fail-closed') {
    throw new Error('G3 parent/child timeout does not cover the sequential check budget');
  }
  return true;
}

function loadContract(root = GAME_ROOT) {
  const policyPath = path.join(root, POLICY_FILE);
  const inventoryPath = path.join(root, INVENTORY_FILE);
  const policy = readJson(policyPath, 'G3 policy');
  const inventory = readJson(inventoryPath, 'G3 inventory');
  validateContract(policy, inventory);
  for (const source of policy.authoritativeSources) {
    const sourcePath = requireContained(root, path.join(root, source), `G3 authoritative source ${source}`);
    assertNoLinks(root, sourcePath, { label: `G3 authoritative source ${source}` });
    if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) {
      throw new Error(`G3 authoritative source is missing or not a file: ${source}`);
    }
  }
  return {
    policy,
    inventory,
    policyPath,
    inventoryPath,
    policySha256: sha256File(policyPath),
    inventorySha256: sha256File(inventoryPath)
  };
}

function containedRelative(parent, target) {
  const relative = path.relative(path.resolve(parent), path.resolve(target));
  return relative === '' || (!path.isAbsolute(relative) && relative !== '..' &&
    !relative.startsWith(`..${path.sep}`));
}

function requireContained(parent, target, label) {
  if (!containedRelative(parent, target)) throw new Error(`${label} escapes its authorized root`);
  return path.resolve(target);
}

function relativeToRoot(filePath, root = GAME_ROOT) {
  requireContained(root, filePath, 'artifact path');
  return path.relative(root, filePath).replaceAll('\\', '/');
}

function assertNoLinks(root, target, options = {}) {
  const rootPath = path.resolve(root);
  const targetPath = requireContained(rootPath, target, options.label || 'path');
  const relative = path.relative(rootPath, targetPath);
  const components = relative ? relative.split(path.sep) : [];
  let current = rootPath;
  const inspect = candidate => {
    if (!fs.existsSync(candidate)) return false;
    const stats = fs.lstatSync(candidate);
    if (stats.isSymbolicLink()) throw new Error(`${options.label || 'path'} contains a symlink or reparse point`);
    return true;
  };
  inspect(rootPath);
  for (let index = 0; index < components.length; index++) {
    current = path.join(current, components[index]);
    const exists = inspect(current);
    if (!exists && index < components.length - 1 && !options.allowMissing) {
      throw new Error(`${options.label || 'path'} has a missing ancestor`);
    }
  }
  return targetPath;
}

function g3Layout(root, runId) {
  if (!/^[a-f0-9]{32}$/u.test(runId || '')) throw new Error('invalid G3 runId');
  const runsRoot = path.join(root, 'gate-evidence', '.g3-runs');
  const runDir = path.join(runsRoot, runId);
  return {
    runId,
    runsRoot,
    runDir,
    logs: path.join(runDir, 'logs'),
    screenshots: path.join(runDir, 'screenshots'),
    attemptPath: path.join(runDir, 'attempt.json'),
    browserReportPath: path.join(runDir, 'browser-report.json'),
    fixtureAuditPath: path.join(runDir, 'fixture-audit.json'),
    runPath: path.join(runDir, 'run.json'),
    manifestPath: path.join(runDir, 'manifest.json')
  };
}

function assertSafeRunRoot(root, runDir, runId) {
  const layout = g3Layout(root, runId);
  if (path.resolve(runDir) !== path.resolve(layout.runDir)) {
    throw new Error('G3 run root is not the canonical .g3-runs/<runId> path');
  }
  for (const [label, candidate] of [
    ['game root', root], ['gate evidence root', path.join(root, 'gate-evidence')],
    ['G3 runs root', layout.runsRoot], ['G3 run root', layout.runDir],
    ['G3 logs root', layout.logs], ['G3 screenshots root', layout.screenshots]
  ]) {
    assertNoLinks(root, candidate, { label });
    if (!fs.existsSync(candidate) || !fs.statSync(candidate).isDirectory()) {
      throw new Error(`${label} is not a real directory`);
    }
  }
  const realRoot = fs.realpathSync(root);
  const realRuns = fs.realpathSync(layout.runsRoot);
  const realRun = fs.realpathSync(layout.runDir);
  if (!containedRelative(realRoot, realRuns) || !containedRelative(realRuns, realRun) ||
      path.resolve(realRun) !== path.resolve(path.join(realRuns, runId))) {
    throw new Error('G3 run root real path escapes .g3-runs/<runId>');
  }
  return layout;
}

function artifactPathsForRun(root, runId, contract = loadContract(root)) {
  const layout = g3Layout(root, runId);
  const paths = {
    attempt: layout.attemptPath,
    browserReport: layout.browserReportPath,
    fixtureAudit: layout.fixtureAuditPath
  };
  for (const checkId of contract.inventory.requiredChecks) {
    const entry = contract.inventory.checkLogs[checkId];
    paths[entry.id] = path.join(layout.logs, entry.file);
  }
  for (const viewport of Object.values(contract.inventory.browser.viewports)) {
    paths[viewport.id] = path.join(layout.screenshots, viewport.file);
  }
  paths.run = layout.runPath;
  return paths;
}

function listLeaves(root) {
  const leaves = [];
  function visit(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      const stats = fs.lstatSync(candidate);
      if (stats.isSymbolicLink()) throw new Error(`G3 run contains a symlink or reparse point: ${candidate}`);
      if (stats.isDirectory()) visit(candidate);
      else if (stats.isFile()) leaves.push(candidate);
      else throw new Error(`G3 run contains a non-file leaf: ${candidate}`);
    }
  }
  visit(root);
  return leaves.sort();
}

function exactLeafSet(layout, expectedPaths) {
  const actual = listLeaves(layout.runDir).map(filePath => relativeToRoot(filePath, layout.runDir));
  const expected = expectedPaths.map(filePath => {
    requireContained(layout.runDir, filePath, 'G3 artifact');
    return relativeToRoot(filePath, layout.runDir);
  }).sort();
  return sameUniqueSet(actual, expected);
}

function pythonExecutable(root = GAME_ROOT) {
  return process.platform === 'win32'
    ? path.join(root, '.venv', 'Scripts', 'python.exe')
    : path.join(root, '.venv', 'bin', 'python');
}

function commandDefinitions(root, layout, contract = loadContract(root)) {
  const tokens = {
    '$NODE': process.execPath,
    '$PYTHON': pythonExecutable(root),
    '$RUN_ROOT': layout.runDir,
    '$BROWSER_REPORT': layout.browserReportPath,
    '$SCREENSHOTS': layout.screenshots,
    '$FIXTURE_AUDIT': layout.fixtureAuditPath,
    '$POLICY': contract.policyPath,
    '$INVENTORY': contract.inventoryPath,
    '$HARNESS': path.join(root, HARNESS_FILE)
  };
  return Object.fromEntries(contract.policy.checks.map(check => [check.id, {
    id: check.id,
    parser: check.parser,
    timeoutMs: check.timeoutMs,
    command: check.argv.map(part => Object.prototype.hasOwnProperty.call(tokens, part) ? tokens[part] : part),
    requiredSubtests: Array.isArray(check.requiredSubtests)
      ? check.requiredSubtests.map(item => ({ ...item, requirements: [...item.requirements] })) : [],
    logId: contract.inventory.checkLogs[check.id].id,
    logPath: path.join(layout.logs, contract.inventory.checkLogs[check.id].file)
  }]));
}

function quoteCommandPart(part) {
  return /[\s"]/u.test(part) ? `"${part.replaceAll('"', '\\"')}"` : part;
}

function commandText(command) {
  return command.map(quoteCommandPart).join(' ');
}

function commandManifest(definitions, requiredChecks = Object.keys(definitions)) {
  return Object.fromEntries(requiredChecks.map(id => [id, commandText(definitions[id].command)]));
}

function minimalEnvironment(source, policy, additions = {}) {
  const allowed = new Set(policy.environmentAllowlist.map(name => name.toUpperCase()));
  const selected = {};
  for (const [name, value] of Object.entries(source || {})) {
    const upper = name.toUpperCase();
    if (allowed.has(upper) && !Object.keys(selected).some(key => key.toUpperCase() === upper)) {
      selected[name] = value;
    }
  }
  return {
    ...selected,
    PYTHONNOUSERSITE: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUTF8: '1',
    ...additions
  };
}

function captureDependencyAttestation(root, environment, options = {}) {
  const completed = (options.spawnSync || spawnSync)(
    options.python || pythonExecutable(root),
    ['tools/dependency_inventory.py', '--attestation'],
    { cwd: root, encoding: 'utf8', errors: 'replace', windowsHide: true, env: environment,
      timeout: options.timeoutMs || 120000, killSignal: 'SIGTERM' }
  );
  if (!completed || completed.status !== 0 || completed.signal || completed.error) {
    throw new Error('dependency inventory attestation did not PASS');
  }
  let value;
  try { value = JSON.parse(String(completed.stdout || '').trim()); }
  catch (error) { throw new Error(`dependency inventory attestation is invalid JSON: ${error.message}`); }
  if (!isPlainObject(value) || value.schemaVersion !== 1 || value.status !== 'PASS' ||
      !Array.isArray(value.errors) || value.errors.length !== 0 ||
      !['inventorySha256', 'policySha256', 'sourceTreeSha256', 'scannedFilesDigest']
        .every(field => validHash(value[field]))) {
    throw new Error('dependency inventory attestation did not PASS');
  }
  return value;
}

function captureToolchain(root, environment, options = {}) {
  if (options.value) return JSON.parse(JSON.stringify(options.value));
  const python = options.python || pythonExecutable(root);
  const completed = (options.spawnSync || spawnSync)(python, ['--version'], {
    cwd: root, encoding: 'utf8', errors: 'replace', windowsHide: true, env: environment,
    timeout: options.timeoutMs || 120000, killSignal: 'SIGTERM'
  });
  if (!completed || completed.status !== 0 || completed.signal || completed.error) {
    throw new Error('Python toolchain version probe failed');
  }
  const pythonVersion = String(completed.stdout || completed.stderr || '').trim();
  if (!/^Python\s+\d+\.\d+\.\d+/u.test(pythonVersion)) {
    throw new Error('Python toolchain version probe returned an invalid version');
  }
  return {
    schema: 'the-red-den/g3-toolchain-v1',
    platform: `${process.platform}-${process.arch}`,
    node: process.version,
    nodeExecutable: path.resolve(process.execPath),
    python: pythonVersion,
    pythonExecutable: path.resolve(python)
  };
}

function parseGenericCounts(output, exitCode) {
  const normalized = String(output || '').trim();
  const explicit = [...normalized.matchAll(/Results:\s*(\d+) passed,\s*(\d+) failed/giu)];
  if (explicit.length) {
    const totals = explicit.reduce((value, match) => ({
      passed: value.passed + Number(match[1]), failed: value.failed + Number(match[2])
    }), { passed: 0, failed: 0 });
    return totals.passed > 0 || totals.failed > 0 ? totals : { passed: 0, failed: 1 };
  }
  const tests = normalized.match(/^# tests\s+(\d+)\s*$/imu);
  const pass = normalized.match(/^# pass\s+(\d+)\s*$/imu);
  const fail = normalized.match(/^# fail\s+(\d+)\s*$/imu);
  if (tests && pass && fail) {
    const total = Number(tests[1]);
    const passed = Number(pass[1]);
    const failed = Number(fail[1]);
    return total > 0 && total === passed + failed
      ? { passed, failed } : { passed: 0, failed: Math.max(1, failed) };
  }
  const unittest = normalized.match(/Ran\s+(\d+)\s+tests?/iu);
  if (unittest) {
    const total = Number(unittest[1]);
    if (total === 0) return { passed: 0, failed: 1 };
    if (exitCode === 0 && /\bOK\b/u.test(normalized)) return { passed: total, failed: 0 };
    const failures = Number((normalized.match(/failures=(\d+)/iu) || [0, 0])[1]);
    const errors = Number((normalized.match(/errors=(\d+)/iu) || [0, 0])[1]);
    const failed = Math.max(1, failures + errors);
    return { passed: Math.max(0, total - failed), failed };
  }
  const jsonCounts = normalized.match(
    /"assertions"\s*:\s*(\d+)[\s\S]*?"passed"\s*:\s*(\d+)[\s\S]*?"failed"\s*:\s*(\d+)/iu);
  if (jsonCounts) {
    const assertions = Number(jsonCounts[1]);
    const passed = Number(jsonCounts[2]);
    const failed = Number(jsonCounts[3]);
    return assertions > 0 && assertions === passed + failed
      ? { passed, failed } : { passed: 0, failed: Math.max(1, failed) };
  }
  return { passed: 0, failed: 1 };
}

function parseTapCounts(output, exitCode, requiredSubtests = []) {
  const normalized = String(output || '').replace(/\r\n/gu, '\n');
  const lines = normalized.split('\n');
  const rootMatches = pattern => lines.map((line, index) => {
    const match = line.match(pattern);
    return match ? { index, match } : null;
  }).filter(Boolean);
  const summary = label => rootMatches(new RegExp(`^# ${label} (\\d+)\\s*$`, 'u'));
  const plans = rootMatches(/^1\.\.(\d+)(?:\s+#.*)?\s*$/u);
  const summaries = Object.fromEntries([
    'tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'
  ].map(label => [label, summary(label)]));
  const fallbackFailure = reason => ({
    passed: 0,
    failed: 1,
    metadata: { tapReconciliation: reason }
  });
  if (plans.length !== 1 || Object.values(summaries).some(matches => matches.length !== 1)) {
    return fallbackFailure('global TAP plan and summary fields must each occur exactly once');
  }

  const plan = Number(plans[0].match[1]);
  const tests = Number(summaries.tests[0].match[1]);
  const passed = Number(summaries.pass[0].match[1]);
  const failed = Number(summaries.fail[0].match[1]);
  const cancelled = Number(summaries.cancelled[0].match[1]);
  const skipped = Number(summaries.skipped[0].match[1]);
  const todo = Number(summaries.todo[0].match[1]);
  const counts = [plan, tests, passed, failed, cancelled, skipped, todo];
  if (!counts.every(nonNegativeInteger) || tests === 0 || plan !== tests ||
      tests !== passed + failed + cancelled + skipped + todo) {
    return fallbackFailure('global TAP plan and summary counts do not reconcile');
  }

  const markers = rootMatches(/^# Subtest: (.+?)\s*$/u)
    .map(item => ({ index: item.index, title: item.match[1] }));
  const outcomes = [];
  for (let index = 0; index < lines.length; index++) {
    const match = lines[index].match(/^(not ok|ok)\s+(\d+)(?:\s+-\s+(.*))?\s*$/u);
    if (!match) continue;
    let title = String(match[3] || '').trim();
    let directive = null;
    const directiveMatch = title.match(/\s+#\s*(SKIP|TODO|cancelledByParent)\b.*$/iu);
    if (directiveMatch) {
      directive = directiveMatch[1].toLowerCase();
      title = title.slice(0, directiveMatch.index).trim();
    }
    outcomes.push({
      index,
      status: match[1],
      number: Number(match[2]),
      title,
      directive
    });
  }
  const numbers = outcomes.map(item => item.number);
  const titles = outcomes.map(item => item.title);
  const markerTitles = markers.map(item => item.title);
  const missingRequired = (requiredSubtests || []).find(subtest => {
    const title = subtest && subtest.title;
    const matchingMarkers = markers.filter(item => item.title === title);
    const matchingOutcomes = outcomes.filter(item => item.title === title);
    return typeof title !== 'string' || matchingMarkers.length !== 1 ||
      matchingOutcomes.length !== 1 || matchingOutcomes[0].status !== 'ok' ||
      matchingOutcomes[0].directive !== null;
  });
  if (missingRequired) {
    return {
      passed: 0,
      failed: 1,
      metadata: {
        globalTests: tests,
        tapReconciliation: 'required semantic TAP subtest is missing, duplicated, or non-passing',
        missingSemanticSubtest: missingRequired.id || null
      }
    };
  }
  const expectedNumbers = Array.from({ length: tests }, (_value, index) => index + 1);
  if (outcomes.length !== tests || markers.length !== tests ||
      new Set(numbers).size !== tests ||
      canonicalJson([...numbers].sort((left, right) => left - right)) !== canonicalJson(expectedNumbers) ||
      titles.some(title => !title) || new Set(titles).size !== tests ||
      new Set(markerTitles).size !== tests || !sameUniqueSet(markerTitles, titles)) {
    return fallbackFailure('top-level TAP markers and unique outcomes do not match the global plan');
  }

  const observed = {
    pass: outcomes.filter(item => item.status === 'ok' && !item.directive).length,
    fail: outcomes.filter(item => item.status === 'not ok' && !item.directive).length,
    cancelled: outcomes.filter(item => item.directive === 'cancelledbyparent').length,
    skipped: outcomes.filter(item => item.directive === 'skip').length,
    todo: outcomes.filter(item => item.directive === 'todo').length
  };
  if (observed.pass !== passed || observed.fail !== failed ||
      observed.cancelled !== cancelled || observed.skipped !== skipped || observed.todo !== todo) {
    return fallbackFailure('top-level TAP outcomes do not reconcile with pass/fail summary counts');
  }

  const observedIds = [];
  for (const subtest of requiredSubtests || []) {
    const title = subtest && subtest.title;
    const matchingMarkers = markers.filter(item => item.title === title);
    const matchingOutcomes = outcomes.filter(item => item.title === title);
    if (typeof title !== 'string' || matchingMarkers.length !== 1 ||
        matchingOutcomes.length !== 1 || matchingOutcomes[0].status !== 'ok' ||
        matchingOutcomes[0].directive !== null) {
      return {
        passed: 0,
        failed: 1,
        metadata: {
          globalTests: tests,
          tapReconciliation: 'required semantic TAP subtest is missing, duplicated, or non-passing',
          missingSemanticSubtest: subtest && subtest.id || null
        }
      };
    }
    observedIds.push(subtest.id);
  }
  return {
    passed,
    failed: failed + cancelled + skipped + todo,
    metadata: {
      globalPlan: plan,
      globalTests: tests,
      semanticSubtests: observedIds,
      topLevelOutcomes: outcomes.length
    }
  };
}

function parseCheckCounts(definition, output, exitCode, layout) {
  if (definition.parser === 'tap') {
    return parseTapCounts(output, exitCode, definition.requiredSubtests || []);
  }
  if (definition.parser === 'package-inputs') {
    const canonical = String(output || '').replace(/\r?\n$/u, '');
    const match = canonical.match(/^PASS: ([1-9]\d*) standalone package inputs are local$/u);
    return match ? { passed: 1, failed: 0, metadata: { packageInputs: Number(match[1]) } }
      : { passed: 0, failed: 1 };
  }
  if (definition.parser === 'active-reference-audit') {
    return String(output || '').replace(/\r?\n$/u, '') ===
      'PASS: no active parent-project or legacy references'
      ? { passed: 1, failed: 0 } : { passed: 0, failed: 1 };
  }
  if (definition.parser === 'task9-browser-report') {
    try {
      const report = readJson(layout.browserReportPath, 'Task 9 browser report');
      const counts = report.counts;
      return counts && nonNegativeInteger(counts.assertions) && counts.assertions > 0 &&
        nonNegativeInteger(counts.passed) && nonNegativeInteger(counts.failed) &&
        counts.assertions === counts.passed + counts.failed
        ? { passed: counts.passed, failed: counts.failed }
        : { passed: 0, failed: 1 };
    } catch (_) { return { passed: 0, failed: 1 }; }
  }
  if (definition.parser === 'fixture-audit-report') {
    try {
      const report = readJson(layout.fixtureAuditPath, 'G3 fixture audit');
      const counts = report.counts;
      return counts && nonNegativeInteger(counts.checks) && counts.checks > 0 &&
        nonNegativeInteger(counts.passed) && nonNegativeInteger(counts.failed) &&
        counts.checks === counts.passed + counts.failed
        ? { passed: counts.passed, failed: counts.failed }
        : { passed: 0, failed: 1 };
    } catch (_) { return { passed: 0, failed: 1 }; }
  }
  return parseGenericCounts(output, exitCode);
}

function runCheck(definition, options = {}) {
  const root = options.root || GAME_ROOT;
  const layout = options.layout;
  const environment = options.environment || {};
  const spawn = options.spawnSync || spawnSync;
  const completed = spawn(definition.command[0], definition.command.slice(1), {
    cwd: root,
    encoding: 'utf8',
    errors: 'replace',
    windowsHide: true,
    env: environment,
    timeout: definition.timeoutMs,
    killSignal: 'SIGTERM',
    maxBuffer: 32 * 1024 * 1024
  });
  const status = completed && Number.isInteger(completed.status) ? completed.status : 1;
  let output = String(completed && completed.stdout || '');
  if (completed && completed.stderr) output += `${output ? '\n' : ''}[stderr]\n${completed.stderr}`;
  if (completed && completed.error) {
    output += `${output ? '\n' : ''}[spawn-error]\n${completed.error.stack || completed.error.message}`;
  }
  const counts = parseCheckCounts(definition, output, status, layout);
  const command = commandText(definition.command);
  const signal = completed && completed.signal || null;
  const timedOut = Boolean(completed && completed.error && completed.error.code === 'ETIMEDOUT');
  const spawnError = completed && completed.error
    ? String(completed.error.message || completed.error.code || 'spawn failed') : null;
  const log = [
    `$ ${command}`,
    `[exitCode=${status}]`,
    `[signal=${signal || 'none'}]`,
    `[timedOut=${timedOut}]`,
    `[spawnError=${spawnError || 'none'}]`,
    output
  ].join('\n') + '\n';
  fs.writeFileSync(definition.logPath, log, { encoding: 'utf8', flag: 'wx' });
  const check = {
    name: definition.id,
    status: status === 0 && !signal && !timedOut && !spawnError &&
        counts.passed > 0 && counts.failed === 0
      ? 'PASS' : 'FAIL',
    command,
    workingDirectory: 'nsfw-game',
    exitCode: status,
    signal,
    timedOut,
    spawnError,
    passed: counts.passed,
    failed: counts.failed,
    log: relativeToRoot(definition.logPath, root)
  };
  if (counts.metadata) check.metadata = counts.metadata;
  return check;
}

function successfulCheck(check) {
  return isPlainObject(check) && check.status === 'PASS' && check.exitCode === 0 &&
    check.signal === null && check.timedOut === false && check.spawnError === null &&
    Number.isInteger(check.passed) && check.passed > 0 &&
    Number.isInteger(check.failed) && check.failed === 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const paDistance = Math.abs(p - a);
  const pbDistance = Math.abs(p - b);
  const pcDistance = Math.abs(p - c);
  return paDistance <= pbDistance && paDistance <= pcDistance ? a
    : pbDistance <= pcDistance ? b : c;
}

function inspectPng(filePath, expectedWidth, minimumHeight) {
  const bytes = fs.readFileSync(filePath);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (bytes.length < 64 || !bytes.subarray(0, 8).equals(signature)) {
    throw new Error('PNG signature is invalid');
  }
  let offset = 8;
  let ihdr = null;
  const idat = [];
  let ended = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.subarray(offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > bytes.length) throw new Error('PNG chunk is truncated');
    const data = bytes.subarray(dataStart, dataEnd);
    const expectedCrc = bytes.readUInt32BE(dataEnd);
    if (crc32(Buffer.concat([type, data])) !== expectedCrc) throw new Error('PNG chunk CRC is invalid');
    const name = type.toString('ascii');
    if (name === 'IHDR') ihdr = Buffer.from(data);
    if (name === 'IDAT') idat.push(Buffer.from(data));
    if (name === 'IEND') { ended = true; offset = dataEnd + 4; break; }
    offset = dataEnd + 4;
  }
  if (!ihdr || ihdr.length !== 13 || !ended || offset !== bytes.length || idat.length === 0) {
    throw new Error('PNG structure is incomplete');
  }
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const colorType = ihdr[9];
  const interlace = ihdr[12];
  if (width !== expectedWidth || height < minimumHeight || bitDepth !== 8 || interlace !== 0) {
    throw new Error('PNG dimensions or encoding are invalid');
  }
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 })[colorType];
  if (!channels) throw new Error('PNG color type is unsupported');
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (inflated.length !== (stride + 1) * height) throw new Error('PNG pixel payload length is invalid');
  const previous = Buffer.alloc(stride);
  const colors = new Set();
  let cursor = 0;
  for (let rowIndex = 0; rowIndex < height; rowIndex++) {
    const filter = inflated[cursor++];
    const row = Buffer.alloc(stride);
    for (let index = 0; index < stride; index++) {
      const raw = inflated[cursor++];
      const left = index >= channels ? row[index - channels] : 0;
      const up = previous[index];
      const upperLeft = index >= channels ? previous[index - channels] : 0;
      let reconstructed;
      if (filter === 0) reconstructed = raw;
      else if (filter === 1) reconstructed = (raw + left) & 0xff;
      else if (filter === 2) reconstructed = (raw + up) & 0xff;
      else if (filter === 3) reconstructed = (raw + Math.floor((left + up) / 2)) & 0xff;
      else if (filter === 4) reconstructed = (raw + paeth(left, up, upperLeft)) & 0xff;
      else throw new Error('PNG row filter is invalid');
      row[index] = reconstructed;
    }
    if (colors.size < 17) {
      const step = Math.max(channels, Math.floor(stride / 256 / channels) * channels);
      for (let index = 0; index < stride && colors.size < 17; index += step) {
        colors.add(row.subarray(index, Math.min(index + channels, stride)).toString('hex'));
      }
    }
    row.copy(previous);
  }
  if (bytes.length < 4096 || colors.size < 16) throw new Error('PNG is trivial or visually blank');
  return {
    bytes: bytes.length,
    width,
    height,
    bitDepth,
    colorType,
    interlace,
    uniqueColors: colors.size,
    sha256: sha256Bytes(bytes)
  };
}

function validateFixtureDeclarations(report, contract) {
  const defects = [];
  const policy = report && report.evidence && report.evidence.setupPolicy;
  const fixtures = report && report.evidence && report.evidence.fixtures;
  if (!isPlainObject(policy) ||
      !sameUniqueSet(policy.directDomainMutationAllowlist, contract.policy.browser.mutationAllowlist) ||
      policy.directDomainMutationAfterFixture !== 'forbidden outside the declared allowlist' ||
      !Array.isArray(policy.evaluateAllowedFor) || policy.evaluateAllowedFor.length === 0) {
    defects.push(defect('g3-fixture-policy-invalid', 'Browser fixture policy does not match the frozen allowlist.'));
  }
  const expected = contract.inventory.browser.fixtures;
  if (!Array.isArray(fixtures) || fixtures.length !== expected.length ||
      new Set((fixtures || []).map(item => item && item.label)).size !== expected.length) {
    defects.push(defect('g3-fixture-inventory-invalid', 'Browser fixture inventory is missing, duplicated, or extra.'));
    return defects;
  }
  const byLabel = new Map(fixtures.map(item => [item && item.label, item]));
  for (const required of expected) {
    const item = byLabel.get(required.label);
    if (!isPlainObject(item) || item.helper !== required.helper ||
        item.directDomainMutation !== 'allowlisted fixture setup') {
      defects.push(defect('g3-fixture-inventory-invalid', `Browser fixture diverges: ${required.label}`));
      continue;
    }
    const validation = item.validation;
    const valid = required.helper === 'setup_world'
      ? isPlainObject(validation) && validation.generatedOk === true &&
        validation.generatedByFallback === false && validation.saveOk === true &&
        validation.travelOk === true && validation.active === 'world' &&
        Array.isArray(validation.worldErrors) && validation.worldErrors.length === 0 &&
        Array.isArray(validation.expeditionErrors) && validation.expeditionErrors.length === 0 &&
        Array.isArray(validation.stateErrors) && validation.stateErrors.length === 0 &&
        isPlainObject(validation.services) && Object.values(validation.services).length === 3 &&
        Object.values(validation.services).every(value => value === true)
      : isPlainObject(validation) && validation.saveOk === true &&
        Array.isArray(validation.stateErrors) && validation.stateErrors.length === 0;
    if (!valid) defects.push(defect('g3-fixture-validation-invalid',
      `Browser fixture validation did not PASS: ${required.label}`));
  }
  return defects;
}

function validateBrowserReport(reportPath, layout, contract) {
  const defects = [];
  let report;
  try { report = readJson(reportPath, 'Task 9 browser report'); }
  catch (error) {
    return { report: null, defects: [defect('g3-browser-report-json', error.message)] };
  }
  const expectedCounts = contract.policy.browser.expectedCounts;
  const root = path.resolve(path.dirname(contract.policyPath), '..');
  const browserDefinition = commandDefinitions(root, layout, contract)[contract.policy.browser.reportCheck];
  const expectedArgv = browserDefinition && browserDefinition.command;
  const expectedCommand = expectedArgv && commandText(expectedArgv);
  if (report.schema !== contract.policy.schemas.browserReport || report.status !== 'PASS' ||
      report.scope !== contract.policy.browser.scope || report.gateRecorded !== false ||
      report.g3Recorded !== false || !Array.isArray(report.argv) ||
      canonicalJson(report.argv) !== canonicalJson(expectedArgv) ||
      report.command !== expectedCommand || report.command !== commandText(report.argv)) {
    defects.push(defect('g3-browser-report-schema', 'Task 9 browser report header or canonical argv is invalid.'));
  }
  if (!isPlainObject(report.counts) ||
      Object.entries(expectedCounts).some(([field, value]) => report.counts[field] !== value) ||
      report.counts.assertions !== report.counts.passed + report.counts.failed) {
    defects.push(defect('g3-browser-report-counts', 'Task 9 browser report counts diverge from policy.'));
  }
  if (!isPlainObject(report.reconciliation) ||
      !['assertions', 'blockers', 'viewports', 'screenshots', 'screenshotDigests', 'runtimeClean']
        .every(field => report.reconciliation[field] === true) ||
      !Array.isArray(report.blockers) || report.blockers.length !== 0) {
    defects.push(defect('g3-browser-report-reconciliation', 'Task 9 browser reconciliation did not PASS.'));
  }
  const assertions = Array.isArray(report.assertions) ? report.assertions : [];
  const assertionPolicy = contract.policy.browser.assertionMetadata;
  let assertionIdPattern = null;
  try { assertionIdPattern = new RegExp(assertionPolicy.idPattern, 'u'); } catch (_) { /* validated policy */ }
  const forbiddenAssertion = new RegExp(assertionPolicy.rejectTerms
    .map(term => term.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('|'), 'iu');
  const invalidAssertion = assertions.some(item => !isPlainObject(item) || item.passed !== true ||
    !semanticId(item.id) || !assertionIdPattern || !assertionIdPattern.test(item.id) ||
    typeof item.section !== 'string' || item.section.trim().length === 0 ||
    typeof item.name !== 'string' || item.name.trim().length === 0 ||
    forbiddenAssertion.test(`${item.id} ${item.name}`) ||
    !uniqueStrings(item.requirements, { minimum: 1 }) ||
    item.requirements.some(requirement => !contract.policy.requirements.includes(requirement) ||
      !contract.policy.requirementMatrix[requirement].includes(contract.policy.browser.reportCheck)) ||
    !uniqueStrings(item.journeys, { minimum: 1 }) ||
    item.journeys.some(id => !contract.inventory.browser.journeys.includes(id)) ||
    !assertionPolicy.allowedDetailTypes.includes(item.detailType) ||
    !valueHasType(item.detail, item.detailType));
  if (assertions.length !== expectedCounts.assertions || invalidAssertion ||
      new Set(assertions.map(item => item && item.id)).size !== expectedCounts.assertions ||
      new Set(assertions.map(item => item && `${item.section}:${item.name}`)).size !==
        expectedCounts.assertions) {
    defects.push(defect('g3-browser-assertions-invalid',
      'Task 9 browser assertions lack unique semantic IDs, requirement/journey links, typed detail, or PASS.'));
  } else {
    for (const required of contract.policy.browser.requiredAssertions) {
      const item = assertions.find(candidate => candidate.id === required.id);
      if (!item || item.section !== required.section || item.name !== required.name ||
          !required.requirements.every(requirement => item.requirements.includes(requirement)) ||
          !required.journeys.every(id => item.journeys.includes(id)) ||
          item.detailType !== required.detail.type || !validateTypedDetail(item.detail, required.detail)) {
        defects.push(defect('g3-browser-assertion-missing',
          `Required Task 9 browser assertion is missing or untyped: ${required.id}`));
      }
    }
    for (const journeyId of contract.inventory.browser.journeys) {
      if (!assertions.some(item => item.journeys.includes(journeyId))) {
        defects.push(defect('g3-browser-assertion-journey-gap',
          `No browser assertion is bound to required journey: ${journeyId}`));
      }
    }
  }
  const runtimeTotals = report.runtime && report.runtime.totals;
  const runtimeJourneys = report.runtime && report.runtime.journeys;
  const runtimeFields = ['consoleErrors', 'pageErrors', 'requestFailures', 'httpErrors', 'externalRequests'];
  if (!isPlainObject(runtimeTotals) || runtimeFields.some(field => runtimeTotals[field] !== 0) ||
      !isPlainObject(runtimeJourneys) ||
      !sameUniqueSet(Object.keys(runtimeJourneys), contract.inventory.browser.journeys) ||
      Object.values(runtimeJourneys).some(bucket =>
        !isPlainObject(bucket) || runtimeFields.some(field => !Array.isArray(bucket[field]) || bucket[field].length))) {
    defects.push(defect('g3-browser-runtime-invalid', 'Task 9 browser runtime telemetry is not clean.'));
  }
  const journeys = Array.isArray(report.journeys) ? report.journeys : [];
  const journeyContracts = new Map(
    contract.policy.browser.journeyContracts.map(item => [item.id, item]));
  if (!sameUniqueSet(journeys.map(item => item && item.id), contract.inventory.browser.journeys) ||
      journeys.some(item => {
        const expected = item && journeyContracts.get(item.id);
        return !isPlainObject(item) || !expected || item.detailType !== expected.detail.type ||
          !sameUniqueSet(item.requirements, expected.requirements) ||
          !validateTypedDetail(item.detail, expected.detail);
      })) {
    defects.push(defect('g3-browser-journeys-invalid',
      'Task 9 browser journeys are missing, synthetic, empty, untyped, or not requirement-bound.'));
  }
  if (canonicalJson(report.seeds) !== canonicalJson(contract.inventory.browser.seeds)) {
    defects.push(defect('g3-browser-seeds-invalid', 'Task 9 browser seeds diverge from policy.'));
  }
  const viewportInventory = contract.inventory.browser.viewports;
  const viewports = report.viewports;
  const screenshots = report.screenshots;
  if (!isPlainObject(viewports) || !sameUniqueSet(Object.keys(viewports), Object.keys(viewportInventory)) ||
      !Array.isArray(screenshots) || screenshots.length !== Object.keys(viewportInventory).length ||
      new Set(screenshots.map(item => item && item.viewport)).size !== screenshots.length) {
    defects.push(defect('g3-browser-viewports-invalid', 'Task 9 browser viewport inventory diverges.'));
  } else {
    for (const [key, expected] of Object.entries(viewportInventory)) {
      const viewport = viewports[key];
      const listed = screenshots.find(item => item.viewport === key);
      const expectedPath = path.join(layout.screenshots, expected.file);
      const expectedRelative = relativeToRoot(expectedPath, path.resolve(layout.runDir, '..', '..', '..'));
      let actual = null;
      try {
        assertNoLinks(layout.runDir, expectedPath, { label: `G3 screenshot ${key}` });
        if (!fs.statSync(expectedPath).isFile()) throw new Error('not a file');
        actual = inspectPng(expectedPath, expected.width, expected.minHeight);
      } catch (error) {
        defects.push(defect(`g3-screenshot-invalid-${key}`, `Task 9 screenshot ${key} is invalid: ${error.message}`));
      }
      const reportScreenshot = viewport && viewport.screenshot;
      const validEntry = isPlainObject(viewport) && viewport.isolatedContext === true &&
        viewport.interaction === 'Playwright DOM clicks' && viewport.noHorizontalOverflow === true &&
        viewport.controlsAtLeast44px === true && viewport.imageProportional === true &&
        isPlainObject(reportScreenshot) && isPlainObject(listed) &&
        canonicalJson(reportScreenshot) === canonicalJson(listed) &&
        listed.path === expectedRelative && listed.viewport === key && actual &&
        listed.bytes === actual.bytes && listed.width === actual.width && listed.height === actual.height &&
        listed.sha256 === actual.sha256 && listed.uniqueColors >= 16;
      if (!validEntry) defects.push(defect(`g3-screenshot-binding-${key}`,
        `Task 9 screenshot ${key} does not match its report binding.`));
    }
  }
  if (!report.evidence || canonicalJson(report.evidence.viewports) !== canonicalJson(report.viewports) ||
      canonicalJson(report.evidence.screenshots) !== canonicalJson(report.screenshots)) {
    defects.push(defect('g3-browser-evidence-divergence', 'Task 9 browser top-level and evidence viewports diverge.'));
  }
  defects.push(...validateFixtureDeclarations(report, contract));
  return { report, defects };
}

function validateFixtureAuditReport(auditPath, browserReportPath, runId, contract, harnessPath) {
  const defects = [];
  let audit;
  try { audit = readJson(auditPath, 'G3 fixture audit'); }
  catch (error) { return { audit: null, defects: [defect('g3-fixture-audit-json', error.message)] }; }
  const root = path.resolve(path.dirname(contract.policyPath), '..');
  if (audit.schema !== contract.policy.schemas.fixtureAudit || audit.status !== 'PASS' ||
      audit.runId !== runId || audit.policySha256 !== contract.policySha256 ||
      audit.inventorySha256 !== contract.inventorySha256 ||
      audit.harness !== relativeToRoot(harnessPath, root) ||
      audit.browserReport !== relativeToRoot(browserReportPath, root) ||
      audit.harnessSha256 !== sha256File(harnessPath) ||
      audit.browserReportSha256 !== sha256File(browserReportPath)) {
    defects.push(defect('g3-fixture-audit-bindings', 'G3 fixture audit bindings are invalid.'));
  }
  if (!Array.isArray(audit.checks) || !sameUniqueSet(
    audit.checks.map(check => check && check.id), [...FIXTURE_AUDIT_CHECKS]) ||
      audit.checks.some(check => check.status !== 'PASS' || !Array.isArray(check.defects) || check.defects.length) ||
      !isPlainObject(audit.counts) || audit.counts.checks !== FIXTURE_AUDIT_CHECKS.length ||
      audit.counts.passed !== FIXTURE_AUDIT_CHECKS.length || audit.counts.failed !== 0 ||
      !Array.isArray(audit.defects) || audit.defects.length !== 0) {
    defects.push(defect('g3-fixture-audit-checks', 'G3 fixture audit checks did not reconcile.'));
  }
  if (!sameUniqueSet(audit.declaredMutationAllowlist, contract.policy.browser.mutationAllowlist) ||
      !sameUniqueSet(audit.runtimeMutationHelpers, contract.policy.browser.mutationAllowlist) ||
      !sameUniqueSet(audit.mutationFunctions, contract.policy.browser.mutationAllowlist) ||
      !isPlainObject(audit.mutationBindings) ||
      !sameUniqueSet(Object.keys(audit.mutationBindings), contract.policy.browser.mutationAllowlist) ||
      Object.values(audit.mutationBindings).some(binding => !isPlainObject(binding) ||
        !Number.isInteger(binding.sourceSites) || binding.sourceSites < 1 ||
        !Number.isInteger(binding.runtimeFixtures) || binding.runtimeFixtures < 1) ||
      !sameUniqueSet(audit.fixtureLabels,
        contract.inventory.browser.fixtures.map(item => item.label))) {
    defects.push(defect('g3-fixture-audit-inventory',
      'G3 fixture audit static allowlist, runtime bindings, or fixture inventory diverges.'));
  }
  return { audit, defects };
}

function parsePropertyEvidence(logPath, contract) {
  const defects = [];
  const pbt = [];
  if (!fs.existsSync(logPath) || !fs.statSync(logPath).isFile()) {
    return { pbt, defects: [defect('g3-property-log-missing', 'Task 9 Node property log is missing.')] };
  }
  const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/u);
  const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  for (const property of contract.policy.properties) {
    const marker = `${property.title} (seed=${property.seed}, cases=${property.cases})`;
    const markerIndexes = lines.map((line, index) =>
      line.trim() === `# Subtest: ${marker}` ? index : -1).filter(index => index >= 0);
    const outcomePattern = new RegExp(`^ok\\s+\\d+\\s+-\\s+${escapeRegExp(marker)}(?:\\s+#.*)?$`, 'u');
    const outcomes = lines.filter(line => outcomePattern.test(line.trim()));
    if (markerIndexes.length !== 1 || outcomes.length !== 1) {
      defects.push(defect(`g3-property-evidence-${property.id}`,
        `Property evidence must contain exactly one passing TAP subtest: ${property.id}`));
    }
    if (markerIndexes.length === 1) {
      const start = markerIndexes[0];
      const next = lines.findIndex((line, index) => index > start &&
        line.trim().startsWith('# Subtest:'));
      const section = lines.slice(start, next >= 0 ? next : lines.length).join('\n');
      if (/counterexample\s*[:=]\s*(?!null\b|none\b)/iu.test(section)) {
        defects.push(defect(`g3-property-counterexample-${property.id}`,
          `Property reports a counterexample: ${property.id}`));
      }
    }
    pbt.push({
      id: property.id,
      property: property.title,
      seed: property.seed,
      cases: property.cases,
      counterexample: null,
      check: property.check
    });
  }
  return { pbt, defects };
}

const WINDOWS_UNSUPPORTED_DIRECTORY_FSYNC = new Set([
  'EISDIR', 'EINVAL', 'ENOTSUP', 'ENOSYS', 'EPERM'
]);

function syncParentDirectory(filePath, options = {}) {
  const io = options.io || fs;
  if (options.directorySync) return options.directorySync(path.dirname(filePath));
  let descriptor;
  let failure = null;
  try {
    descriptor = io.openSync(path.dirname(filePath), 'r');
    io.fsyncSync(descriptor);
  } catch (error) {
    const unsupported = (options.platform || process.platform) === 'win32' &&
      error && WINDOWS_UNSUPPORTED_DIRECTORY_FSYNC.has(error.code);
    if (!unsupported) failure = error;
  }
  if (descriptor !== undefined) try { io.closeSync(descriptor); } catch (error) { if (!failure) failure = error; }
  if (failure) throw failure;
}

function writeJsonAtomic(filePath, value, options = {}) {
  const io = options.io || fs;
  io.mkdirSync(path.dirname(filePath), { recursive: true });
  const serialized = `${JSON.stringify(value, null, 2)}\n`;
  const expectedDigest = sha256Bytes(Buffer.from(serialized, 'utf8'));
  const temporary = path.join(path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`);
  let descriptor;
  try {
    descriptor = io.openSync(temporary, 'wx');
    io.writeFileSync(descriptor, serialized, 'utf8');
    io.fsyncSync(descriptor);
    io.closeSync(descriptor);
    descriptor = undefined;
    if (options.exclusive) {
      if (io.existsSync(filePath)) throw new Error(`refusing to reuse ${filePath}`);
      (options.linkSync || io.linkSync.bind(io))(temporary, filePath);
      try { io.rmSync(temporary, { force: true }); } catch (_) { /* best effort */ }
    } else {
      (options.renameSync || io.renameSync.bind(io))(temporary, filePath);
    }
    if (!io.existsSync(filePath) || sha256Bytes(io.readFileSync(filePath)) !== expectedDigest) {
      throw new Error(`atomic JSON verification failed for ${filePath}`);
    }
    syncParentDirectory(filePath, options);
    return expectedDigest;
  } finally {
    if (descriptor !== undefined) try { io.closeSync(descriptor); } catch (_) { /* best effort */ }
    try { io.rmSync(temporary, { force: true }); } catch (_) { /* best effort */ }
  }
}

function mediaType(filePath) {
  if (filePath.endsWith('.json')) return 'application/json';
  if (filePath.endsWith('.log')) return 'text/plain; charset=utf-8';
  if (filePath.endsWith('.png')) return 'image/png';
  return 'application/octet-stream';
}

function bindingFor(filePath, root = GAME_ROOT) {
  const stats = fs.statSync(filePath);
  if (!stats.isFile()) throw new Error(`manifest artifact is not a file: ${filePath}`);
  return {
    path: relativeToRoot(filePath, root),
    bytes: stats.size,
    mediaType: mediaType(filePath),
    sha256: sha256File(filePath)
  };
}

function bindingsFor(paths, root = GAME_ROOT) {
  return Object.fromEntries(Object.entries(paths).map(([id, filePath]) => [id, bindingFor(filePath, root)]));
}

function buildManifest(runId, paths, root, policy, artifactInventorySha256) {
  return {
    schema: policy.schemas.manifest,
    runId,
    artifactInventorySha256,
    files: bindingsFor(paths, root)
  };
}

function verifyManifest(manifestPath, expectedPaths, root, layout, contract) {
  const manifest = readJson(manifestPath, 'G3 manifest');
  if (manifest.schema !== contract.policy.schemas.manifest || manifest.runId !== layout.runId ||
      !validHash(manifest.artifactInventorySha256) ||
      !isPlainObject(manifest.files) ||
      !sameUniqueSet(Object.keys(manifest.files), Object.keys(expectedPaths))) {
    throw new Error('G3 manifest schema or file inventory is invalid');
  }
  for (const [id, filePath] of Object.entries(expectedPaths)) {
    assertNoLinks(layout.runDir, filePath, { label: `G3 artifact ${id}` });
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      throw new Error(`G3 manifest artifact is missing: ${id}`);
    }
    if (canonicalJson(manifest.files[id]) !== canonicalJson(bindingFor(filePath, root))) {
      throw new Error(`G3 manifest binding is invalid: ${id}`);
    }
  }
  const preRunPaths = Object.fromEntries(
    Object.entries(expectedPaths).filter(([id]) => id !== 'run'));
  if (manifest.artifactInventorySha256 !== sha256Canonical(bindingsFor(preRunPaths, root))) {
    throw new Error('G3 manifest artifact inventory digest is invalid');
  }
  if (!exactLeafSet(layout, [...Object.values(expectedPaths), manifestPath])) {
    throw new Error('G3 run contains a missing or extra leaf');
  }
  return manifest;
}

module.exports = {
  CANONICAL_G3_CONTRACT,
  CHILD_FILE,
  FIXTURE_AUDIT_CHECKS,
  FIXTURE_AUDIT_FILE,
  GAME_ROOT,
  HARNESS_FILE,
  INVENTORY_FILE,
  PARENT_CONTEXT_ENV,
  PARENT_FILE,
  POLICY_FILE,
  artifactPathsForRun,
  assertNoLinks,
  assertSafeRunRoot,
  bindingFor,
  bindingsFor,
  buildManifest,
  canonicalJson,
  captureDependencyAttestation,
  captureToolchain,
  commandDefinitions,
  commandManifest,
  commandText,
  containedRelative,
  defect,
  exactLeafSet,
  g3Layout,
  inspectPng,
  isPlainObject,
  listLeaves,
  loadContract,
  mediaType,
  minimalEnvironment,
  nonNegativeInteger,
  parseCheckCounts,
  parsePropertyEvidence,
  parseTapCounts,
  readJson,
  relativeToRoot,
  requireContained,
  runCheck,
  sameUniqueSet,
  sha256Bytes,
  sha256Canonical,
  sha256File,
  successfulCheck,
  validHash,
  validateBrowserReport,
  validateContract,
  validateFixtureAuditReport,
  validateFixtureDeclarations,
  validateTypedDetail,
  verifyManifest,
  writeJsonAtomic
};
