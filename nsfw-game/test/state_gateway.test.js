'use strict';

const fs = require('fs');
const path = require('path');
const StateGateway = require(process.cwd() + '/script/state_gateway.js');
const ExpeditionService = require(process.cwd() + '/script/expedition_service.js');
const WorldService = require(process.cwd() + '/script/world_service.js');
const EncounterService = require(process.cwd() + '/script/events/encounters.js');
const CombatService = require(process.cwd() + '/script/combat_service.js');
const SetpieceService = require(process.cwd() + '/script/events/setpieces.js');

function fixture(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', 'saves', name), 'utf8');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function completeLandmarkFixture(world, id, now) {
  const next = clone(world);
  const landmark = next.landmarks[id];
  landmark.status = 'cleared';
  landmark.completedAt = now;
  if (!next.visitedLandmarks.includes(id)) next.visitedLandmarks.push(id);
  if (!next.clearedLandmarks.includes(id)) next.clearedLandmarks.push(id);
  return { ok: true, world: next, landmark: clone(landmark) };
}

function same(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function base64Encode(value) {
  return Buffer.from(value, 'utf8').toString('base64');
}

function base64Decode(value) {
  return Buffer.from(value, 'base64').toString('utf8');
}

function service(storage, notices) {
  return StateGateway.createSaveService({
    storage,
    encode: base64Encode,
    decode: base64Decode,
    notify: message => notices.push(message)
  });
}

function runStateGatewayTests({ ok, section }) {
  section('StateGateway — safe paths and documented defaults');

  const state = {};
  StateGateway.set(state, 'stores["wine"]', 7);
  StateGateway.set(state, 'game.parlour.companion.level', 3);
  ok('quoted and dotted state paths are read without dynamic evaluation',
    StateGateway.get(state, 'stores.wine') === 7 &&
    StateGateway.get(state, 'game["parlour"].companion.level') === 3);
  StateGateway.remove(state, 'stores["wine"]');
  ok('safe path removal deletes only the selected key',
    StateGateway.get(state, 'stores.wine') === undefined && state.game.parlour.companion.level === 3);

  let unsafeRejected = 0;
  ['__proto__.polluted', 'game.constructor.prototype', 'stores[unquoted]'].forEach(candidate => {
    try { StateGateway.set(state, candidate, true); } catch (error) { unsafeRejected++; }
  });
  ok('unsafe prototype and executable-style paths are rejected',
    unsafeRejected === 3 && {}.polluted === undefined);

  const managerSource = fs.readFileSync(path.join(__dirname, '..', 'script', 'state_manager.js'), 'utf8');
  const gatewaySource = fs.readFileSync(path.join(__dirname, '..', 'script', 'state_gateway.js'), 'utf8');
  ok('active state access contains no dynamic code evaluation',
    !/\beval\s*\(|new\s+Function\s*\(/.test(managerSource + gatewaySource));

  const emptyPrepared = new StateGateway.Migrator({
    currentVersion: StateGateway.CURRENT_SCHEMA_VERSION,
    migrations: StateGateway.migrations
  }).prepare(fixture('empty.json'));
  ok('empty object save receives schema metadata and optional defaults',
    emptyPrepared.ok && emptyPrepared.state.meta.schemaVersion === 3 &&
    StateGateway.OPTIONAL_BRANCHES.every(branch =>
      emptyPrepared.state[branch] && typeof emptyPrepared.state[branch] === 'object'));
  ok('documented metadata defaults are deterministic',
    emptyPrepared.state.meta.gameVersion === '1.0' &&
    emptyPrepared.state.meta.savedAt === 0 &&
    same(emptyPrepared.state.meta.migrationHistory, ['0-to-1', '1-to-2', '2-to-3']));

  section('StateGateway — contiguous migrations and fixtures');

  const migrationOrder = [];
  const orderedMigrator = new StateGateway.Migrator({
    currentVersion: 3,
    migrations: {
      0: value => { migrationOrder.push(0); value.meta = { schemaVersion: 1 }; return value; },
      1: value => { migrationOrder.push(1); value.meta.schemaVersion = 2; return value; },
      2: value => { migrationOrder.push(2); value.meta.schemaVersion = 3; return value; }
    }
  });
  const ordered = orderedMigrator.prepare({ game: { marker: 'kept' } });
  ok('older saves apply every migration in increasing version order',
    ordered.ok && same(migrationOrder, [0, 1, 2]) && ordered.state.game.marker === 'kept');

  let gapRejected = false;
  try {
    new StateGateway.Migrator({ currentVersion: 2, migrations: { 0: value => value } });
  } catch (error) { gapRejected = /missing contiguous migration/.test(error.message); }
  ok('migration registries reject version gaps at construction', gapRejected);

  const currentStorage = StateGateway.createMemoryStorage({ redDenState: fixture('current-v1.json') });
  const currentNotices = [];
  const currentLoad = service(currentStorage, currentNotices).load();
  ok('current fixture loads without losing progression',
    currentLoad.ok && currentLoad.state.features.location.parlour === true &&
    currentLoad.state.game.buildings.parlour === 1 && currentLoad.state.stores.wine === 44);
  ok('current-v1 fixture migrates to schema 3 with World, expedition, and Task 9 defaults',
    currentLoad.ok && currentLoad.state.meta.schemaVersion === 3 &&
      same(currentLoad.state.expedition, {}) && same(currentLoad.state.world, {}) &&
      same(currentLoad.state.encounter, {}) && same(currentLoad.state.combat, {}) &&
      same(currentLoad.state.setpieces, {}) &&
      currentLoad.state.meta.migrationHistory.includes('1-to-2') &&
      currentLoad.state.meta.migrationHistory.includes('2-to-3'));
  ok('current save missing optional branches receives defaults',
    currentLoad.ok && same(currentLoad.state.cooldown, {}) && same(currentLoad.state.timers, {}));

  const legacyRaw = fixture('legacy-v0.json');
  const legacyStorage = StateGateway.createMemoryStorage({ warmRoomState: legacyRaw });
  const legacyNotices = [];
  const legacyLoad = service(legacyStorage, legacyNotices).load();
  ok('legacy fixture migrates to redDenState through every contiguous schema through version 3',
    legacyLoad.ok && legacyLoad.migratedLegacy &&
    JSON.parse(legacyStorage.getItem('redDenState')).meta.schemaVersion === 3);
  ok('legacy source is removed only after validated migration commit',
    legacyStorage.getItem('warmRoomState') === null &&
    legacyNotices.some(message => /migrated successfully/.test(message)));
  ok('legacy migration preserves established Den, Parlour, stores, perks, buildings, and config',
    legacyLoad.state.game.candles.value === 3 &&
    legacyLoad.state.game.parlour.companion.level === 2 &&
    legacyLoad.state.stores.charm === 12 &&
    legacyLoad.state.character.perks['silver tongue'] === true &&
    legacyLoad.state.game.buildings.parlour === 1 &&
    legacyLoad.state.config.asciiMode === true);

  const malformedStorage = StateGateway.createMemoryStorage({ redDenState: fixture('malformed.json') });
  const malformedOriginal = malformedStorage.getItem('redDenState');
  const malformedNotices = [];
  const malformedService = service(malformedStorage, malformedNotices);
  const malformedLoad = malformedService.load();
  ok('malformed saves fail recoverably without overwriting source bytes',
    !malformedLoad.ok && same(malformedLoad.recovery, ['import', 'reset', 'compatible-backup']) &&
    malformedStorage.getItem('redDenState') === malformedOriginal);
  ok('malformed load blocks incidental saves and notifies recovery choices',
    !malformedService.commit(StateGateway.createDefaultState()).ok &&
    malformedStorage.getItem('redDenState') === malformedOriginal &&
    malformedNotices.some(message => /source preserved/.test(message)));
  const recoveryExport = malformedService.exportSave(StateGateway.createDefaultState());
  ok('recovery export returns an exact compatible backup of preserved source',
    recoveryExport.ok && recoveryExport.recoveryBackup &&
    base64Decode(recoveryExport.encoded) === malformedOriginal);
  ok('reset explicitly clears recovery data and re-enables commits',
    malformedService.reset().ok && malformedService.commit(StateGateway.createDefaultState()).ok);

  section('StateGateway — deep schema-v3 Expedition, World, and Task 9 validation');

  const idleV2 = new StateGateway.Migrator({
    currentVersion: StateGateway.CURRENT_SCHEMA_VERSION,
    migrations: StateGateway.migrations
  }).prepare(fixture('current-v2-idle.json'));
  ok('schema-v2 idle Expedition fixture migrates to schema 3 with an uninitialized World',
    idleV2.ok && idleV2.state.meta.schemaVersion === 3 &&
      idleV2.state.meta.migrationHistory.includes('2-to-3') &&
      StateGateway.validate(idleV2.state).length === 0);

  const generatedWorld = WorldService.loadOrGenerate(null, 'gateway-v2-fixture', 1, WorldService.Rules).world;
  const activeExpedition = ExpeditionService.embark(
    { wine: 12, cloth: 2, coin: 1, charm: 0 }, {},
    { inventory: { wine: 10, cloth: 1, coin: 1, charm: 0 } },
    { capacity: 40, safeReturnPoint: generatedWorld.home, now: 1234 }
  ).expedition;
  const validV2 = StateGateway.createDefaultState();
  validV2.world = generatedWorld;
  validV2.expedition = activeExpedition;
  ok('complete schema-v3 Expedition and World state passes deep validation',
    StateGateway.validate(validV2).length === 0);

  const encounterContext = {
    seed: generatedWorld.seed, scope: 'world', tier: 1, biome: 'outskirts', counter: 0,
    trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: true },
    expedition: {
      status: 'active', health: activeExpedition.health,
      inventory: clone(activeExpedition.inventory), statusEffects: []
    }
  };
  const encounterSelection = EncounterService.select(encounterContext);
  const canonicalActiveEncounter = Object.assign(clone(encounterSelection.encounter), {
    counter: encounterSelection.counter,
    selectionKey: encounterSelection.selectionKey,
    status: 'offered'
  });
  const combatDefinition = EncounterService.combatDefinition(
    canonicalActiveEncounter,
    activeExpedition
  );
  const combatState = CombatService.createState(combatDefinition);
  const setpieceState = SetpieceService.createInitialState({ wine: 2, coin: 1, charm: 0, cloth: 3 });
  const validTask9 = clone(validV2);
  validTask9.stores = clone(setpieceState.stores);
  validTask9.encounter = Object.assign(clone(encounterSelection), {
    resolution: null,
    futureMetadata: { preserved: true }
  });
  validTask9.combat = combatState;
  validTask9.setpieces = clone(setpieceState.setpieces);
  validTask9.futureRoot = { preserved: ['unknown', 3] };
  ok('filled encounter, CombatState, and SetpieceState branches accept service-produced shapes and unknown fields',
    StateGateway.validate(validTask9).length === 0);

  const validNestedTask9 = clone(validV2);
  validNestedTask9.world.activeEncounter = clone(canonicalActiveEncounter);
  validNestedTask9.world.encounterCounter = encounterSelection.nextCounter;
  validNestedTask9.world.activeCombat = clone(combatState);
  validNestedTask9.world.combatResolution = {
    encounterId: combatState.encounterId,
    rewardStatus: 'unresolved'
  };
  validNestedTask9.world.setpieces = clone(setpieceState.setpieces);
  ok('runtime Task 9 state nested under world passes the schema consumed by World',
    StateGateway.validate(validNestedTask9).length === 0);

  const canonicalMigrator = new StateGateway.Migrator({
    currentVersion: StateGateway.CURRENT_SCHEMA_VERSION,
    migrations: StateGateway.migrations
  });
  const canonicalEncounterState = clone(validV2);
  canonicalEncounterState.world.activeEncounter = clone(validNestedTask9.world.activeEncounter);
  canonicalEncounterState.world.encounterCounter = encounterSelection.nextCounter;
  ok('canonical encounter selection is accepted by StateGateway and Migrator',
    StateGateway.validate(canonicalEncounterState).length === 0 &&
    canonicalMigrator.prepare(canonicalEncounterState).ok);

  const missingActiveEncounterCounter = clone(canonicalEncounterState);
  delete missingActiveEncounterCounter.world.activeEncounter.counter;
  let missingCounterGatewayRejected = false;
  let missingCounterThrew = false;
  let missingCounterMigration;
  try {
    missingCounterGatewayRejected = StateGateway.validate(missingActiveEncounterCounter).length > 0;
    missingCounterMigration = canonicalMigrator.prepare(missingActiveEncounterCounter);
  } catch (error) { missingCounterThrew = true; }
  ok('active encounter missing only its persisted counter is rejected recoverably',
    missingActiveEncounterCounter.world.encounterCounter === encounterSelection.nextCounter &&
    missingActiveEncounterCounter.world.activeEncounter.selectionKey === encounterSelection.selectionKey &&
    !missingCounterThrew && missingCounterGatewayRejected && !missingCounterMigration.ok &&
    same(missingCounterMigration.recovery, ['import', 'reset', 'compatible-backup']));

  let collidingSeedSelection = null;
  for (let seedIndex = 0; seedIndex < 1000 && !collidingSeedSelection; seedIndex++) {
    const candidate = EncounterService.select(Object.assign({}, encounterContext, {
      seed: `gateway-forged-seed-${seedIndex}`
    }));
    if (candidate.ok && candidate.encounter.id === encounterSelection.encounter.id) {
      collidingSeedSelection = candidate;
    }
  }
  const forgedSelectionSeedState = clone(canonicalEncounterState);
  forgedSelectionSeedState.world.activeEncounter.selectionKey = collidingSeedSelection.selectionKey;
  const forgedSelectionSeedMigration = canonicalMigrator.prepare(forgedSelectionSeedState);
  ok('self-consistent colliding selectionKey seed is rejected against authoritative world.seed with recovery',
    collidingSeedSelection &&
    collidingSeedSelection.selectionKey !== encounterSelection.selectionKey &&
    StateGateway.validate(forgedSelectionSeedState).length > 0 &&
    !forgedSelectionSeedMigration.ok &&
    same(forgedSelectionSeedMigration.recovery, ['import', 'reset', 'compatible-backup']));

  const pipeSeedWorld = WorldService.loadOrGenerate(null, 'gateway|pipe|seed', 1, WorldService.Rules).world;
  const pipeSeedSelection = EncounterService.select(Object.assign({}, encounterContext, {
    seed: pipeSeedWorld.seed
  }));
  const pipeSeedState = clone(canonicalEncounterState);
  pipeSeedState.world = pipeSeedWorld;
  pipeSeedState.world.activeEncounter = Object.assign(clone(pipeSeedSelection.encounter), {
    counter: pipeSeedSelection.counter,
    selectionKey: pipeSeedSelection.selectionKey,
    status: 'offered'
  });
  pipeSeedState.world.encounterCounter = pipeSeedSelection.nextCounter;
  ok('authoritative world seeds containing pipes retain valid canonical encounter selections',
    pipeSeedSelection.ok && pipeSeedWorld.seed === 'gateway|pipe|seed' &&
    StateGateway.validate(pipeSeedState).length === 0 &&
    canonicalMigrator.prepare(pipeSeedState).ok);

  const runtimeMutableEncounterState = clone(canonicalEncounterState);
  runtimeMutableEncounterState.world.activeEncounter.status = 'engaged';
  runtimeMutableEncounterState.world.activeEncounter.resolutions.forEach(resolution => {
    resolution.eligible = !resolution.eligible;
    resolution.blockedReasons = ['runtime-state-changed'];
  });
  ok('canonical validation preserves mutable encounter runtime fields',
    StateGateway.validate(runtimeMutableEncounterState).length === 0 &&
    canonicalMigrator.prepare(runtimeMutableEncounterState).ok);

  const alternateEncounterId = EncounterService.eligibleEncounters(encounterContext)
    .map(encounter => encounter.id)
    .find(id => id !== encounterSelection.encounter.id);
  const canonicalSelectionCorruptions = [
    {
      label: 'swapped encounter id with unchanged selection context',
      mutate: value => { value.world.activeEncounter.id = alternateEncounterId; }
    },
    {
      label: 'selectionKey incompatible with persisted encounter context',
      mutate: value => {
        value.world.activeEncounter.selectionKey = 'gateway-task-9|world|2|outskirts|0';
      }
    },
    {
      label: 'shape-valid canonical rewardRange tampering',
      mutate: value => { value.world.activeEncounter.rewardRange.min += 1; }
    },
    {
      label: 'shape-valid canonical combat tampering',
      mutate: value => { value.world.activeEncounter.combat.enemy.maxHealth += 1; }
    }
  ];
  canonicalSelectionCorruptions.forEach(corruption => {
    const candidate = clone(canonicalEncounterState);
    corruption.mutate(candidate);
    let gatewayRejected = false;
    let gatewayThrew = false;
    try { gatewayRejected = StateGateway.validate(candidate).length > 0; }
    catch (error) { gatewayThrew = true; }
    const migrated = canonicalMigrator.prepare(candidate);
    ok(corruption.label + ' is rejected recoverably by StateGateway and Migrator',
      alternateEncounterId && !gatewayThrew && gatewayRejected && !migrated.ok &&
      same(migrated.recovery, ['import', 'reset', 'compatible-backup']));
  });

  const validActiveSetpieceTask9 = clone(validV2);
  const activeSetpieceLandmark = validActiveSetpieceTask9.world.landmarks['abandoned-loom'];
  const setpiecePrerequisite = validActiveSetpieceTask9.world.landmarks['lantern-house'];
  setpiecePrerequisite.status = 'cleared';
  if (!validActiveSetpieceTask9.world.visitedLandmarks.includes('lantern-house')) {
    validActiveSetpieceTask9.world.visitedLandmarks.push('lantern-house');
  }
  if (!validActiveSetpieceTask9.world.clearedLandmarks.includes('lantern-house')) {
    validActiveSetpieceTask9.world.clearedLandmarks.push('lantern-house');
  }
  activeSetpieceLandmark.status = 'in-progress';
  validActiveSetpieceTask9.world.position = clone(activeSetpieceLandmark.coordinate);
  validActiveSetpieceTask9.world.setpieces = clone(setpieceState.setpieces);
  validActiveSetpieceTask9.world.setpieces.active = {
    setpieceId: activeSetpieceLandmark.setpieceId,
    landmarkId: activeSetpieceLandmark.id,
    sceneId: 'weaving-room'
  };
  ok('active setpiece is accepted at its in-progress landmark after prerequisites are cleared',
    StateGateway.validate(validActiveSetpieceTask9).length === 0);

  const activeSetpieceCorruptions = [
    value => { value.world.position = clone(value.world.home); },
    value => { value.world.landmarks['abandoned-loom'].status = 'available'; },
    value => {
      value.world.landmarks['lantern-house'].status = 'available';
      value.world.clearedLandmarks = value.world.clearedLandmarks.filter(id => id !== 'lantern-house');
    },
    value => { value.world.setpieces.active.setpieceId = 'red-gate'; }
  ];
  let activeSetpieceRejected = 0;
  activeSetpieceCorruptions.forEach(mutate => {
    const candidate = clone(validActiveSetpieceTask9);
    mutate(candidate);
    if (StateGateway.validate(candidate).length > 0) activeSetpieceRejected++;
  });
  ok('active setpiece rejects wrong position, status, prerequisites, and setpiece/landmark identity',
    activeSetpieceRejected === activeSetpieceCorruptions.length);

  const validActiveRepeatableReplay = clone(validActiveSetpieceTask9);
  validActiveRepeatableReplay.world.visitedLandmarks.push('abandoned-loom');
  validActiveRepeatableReplay.world.clearedLandmarks.push('abandoned-loom');
  validActiveRepeatableReplay.world.setpieces.completions['abandoned-loom'] = {
    count: 1,
    lastCompletedAt: 20
  };
  validActiveRepeatableReplay.world.setpieces.completedAt['abandoned-loom'] = 20;
  ok('active repeatable replay without a cooldown remains valid',
    StateGateway.validate(validActiveRepeatableReplay).length === 0 &&
      canonicalMigrator.prepare(validActiveRepeatableReplay).ok);

  const activeReplayWithCooldown = clone(validActiveRepeatableReplay);
  activeReplayWithCooldown.world.setpieces.cooldowns['abandoned-loom'] = 300020;
  const activeReplayWithCooldownPrepared = canonicalMigrator.prepare(activeReplayWithCooldown);
  ok('active repeatable replay with a persisted cooldown is rejected recoverably',
    StateGateway.validate(activeReplayWithCooldown).length > 0 &&
      !activeReplayWithCooldownPrepared.ok &&
      same(activeReplayWithCooldownPrepared.recovery, ['import', 'reset', 'compatible-backup']));

  function addCompletionEvidence(candidate, field, id, timestamp) {
    if (field === 'completed') candidate.world.setpieces.completed[id] = true;
    if (field === 'completions') {
      candidate.world.setpieces.completions[id] = { count: 1, lastCompletedAt: timestamp };
    }
    if (field === 'completedAt') candidate.world.setpieces.completedAt[id] = timestamp;
  }

  const completionEvidenceFields = ['completed', 'completions', 'completedAt'];
  const forgedCompletionCases = [];
  completionEvidenceFields.forEach((field, index) => {
    const unclearedLandmark = clone(validV2);
    unclearedLandmark.world.setpieces = clone(setpieceState.setpieces);
    unclearedLandmark.world.landmarks['lantern-house'].status = 'cleared';
    unclearedLandmark.world.visitedLandmarks.push('lantern-house');
    unclearedLandmark.world.clearedLandmarks.push('lantern-house');
    addCompletionEvidence(unclearedLandmark, field, 'abandoned-loom', 3000 + index);
    forgedCompletionCases.push({
      label: field + ' evidence without matching cleared landmark/status',
      candidate: unclearedLandmark
    });

    const missingPrerequisite = clone(validV2);
    missingPrerequisite.world.setpieces = clone(setpieceState.setpieces);
    missingPrerequisite.world.landmarks['abandoned-loom'].status = 'cleared';
    missingPrerequisite.world.visitedLandmarks.push('abandoned-loom');
    missingPrerequisite.world.clearedLandmarks.push('abandoned-loom');
    addCompletionEvidence(missingPrerequisite, field, 'abandoned-loom', 4000 + index);
    forgedCompletionCases.push({
      label: field + ' evidence with an uncleared landmark prerequisite',
      candidate: missingPrerequisite
    });

    const unknownSetpiece = clone(validV2);
    unknownSetpiece.world.setpieces = clone(setpieceState.setpieces);
    addCompletionEvidence(unknownSetpiece, field, 'forged-landmark', 5000 + index);
    forgedCompletionCases.push({
      label: field + ' evidence for an unregistered setpiece/landmark id',
      candidate: unknownSetpiece
    });
  });
  let forgedCompletionsRejected = 0;
  let forgedCompletionsRecoverable = 0;
  let forgedCompletionsThrew = false;
  forgedCompletionCases.forEach(testCase => {
    try {
      if (StateGateway.validate(testCase.candidate).length > 0) forgedCompletionsRejected++;
      const prepared = canonicalMigrator.prepare(testCase.candidate);
      if (!prepared.ok && same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
        forgedCompletionsRecoverable++;
      }
    } catch (error) { forgedCompletionsThrew = true; }
  });
  ok('every real completion evidence map rejects uncleared, prerequisite-forged, and unknown landmark completion recoverably',
    !forgedCompletionsThrew &&
      forgedCompletionsRejected === forgedCompletionCases.length &&
      forgedCompletionsRecoverable === forgedCompletionCases.length);

  const oneShotSetpieceEntry = SetpieceService.enter(clone(setpieceState), 'lantern-house', 6000);
  const completedOneShotSetpiece = SetpieceService.complete(
    oneShotSetpieceEntry.state, 'lantern-house', 6100);
  const legitimateOneShotCompletion = clone(validV2);
  legitimateOneShotCompletion.world = completeLandmarkFixture(
    legitimateOneShotCompletion.world, 'lantern-house', 6200).world;
  legitimateOneShotCompletion.world.setpieces = clone(completedOneShotSetpiece.state.setpieces);
  ok('legitimate one-shot completion remains accepted without requiring universal timestamp equality',
    oneShotSetpieceEntry.ok && completedOneShotSetpiece.ok &&
      legitimateOneShotCompletion.world.landmarks['lantern-house'].completedAt !==
        legitimateOneShotCompletion.world.setpieces.completedAt['lantern-house'] &&
      StateGateway.validate(legitimateOneShotCompletion).length === 0 &&
      canonicalMigrator.prepare(legitimateOneShotCompletion).ok);

  const repeatableSetpieceEntry = SetpieceService.enter(
    completedOneShotSetpiece.state, 'abandoned-loom', 7000);
  const completedRepeatableSetpiece = SetpieceService.complete(
    repeatableSetpieceEntry.state, 'abandoned-loom', 7100);
  const legitimateRepeatableCompletion = clone(legitimateOneShotCompletion);
  legitimateRepeatableCompletion.world = completeLandmarkFixture(
    legitimateRepeatableCompletion.world, 'abandoned-loom', 7200).world;
  legitimateRepeatableCompletion.world.setpieces = clone(completedRepeatableSetpiece.state.setpieces);
  ok('legitimate repeatable Abandoned Loom completion with cooldown remains accepted',
    repeatableSetpieceEntry.ok && completedRepeatableSetpiece.ok &&
      completedRepeatableSetpiece.outcome === 'cooldown' &&
      legitimateRepeatableCompletion.world.setpieces.cooldowns['abandoned-loom'] > 7100 &&
      StateGateway.validate(legitimateRepeatableCompletion).length === 0 &&
      canonicalMigrator.prepare(legitimateRepeatableCompletion).ok);

  const clearedLoomWithoutCompletion = clone(legitimateOneShotCompletion);
  clearedLoomWithoutCompletion.world = completeLandmarkFixture(
    clearedLoomWithoutCompletion.world, 'abandoned-loom', 7200).world;
  clearedLoomWithoutCompletion.world.setpieces = clone(completedOneShotSetpiece.state.setpieces);
  const clearedLoomWithoutCompletionPrepared = canonicalMigrator.prepare(clearedLoomWithoutCompletion);
  const clearedLoomWithoutSetpieces = clone(clearedLoomWithoutCompletion);
  delete clearedLoomWithoutSetpieces.world.setpieces;
  const clearedLoomWithoutSetpiecesPrepared = canonicalMigrator.prepare(clearedLoomWithoutSetpieces);
  ok('cleared Abandoned Loom requires coherent completion evidence while legacy failures stay recoverable',
    StateGateway.CURRENT_SCHEMA_VERSION === 3 &&
      StateGateway.validate(clearedLoomWithoutCompletion).length > 0 &&
      !clearedLoomWithoutCompletionPrepared.ok &&
      same(clearedLoomWithoutCompletionPrepared.recovery, ['import', 'reset', 'compatible-backup']) &&
      StateGateway.validate(clearedLoomWithoutSetpieces).length > 0 &&
      !clearedLoomWithoutSetpiecesPrepared.ok &&
      same(clearedLoomWithoutSetpiecesPrepared.recovery, ['import', 'reset', 'compatible-backup']));

  const exactInactiveRepeatableCooldown = clone(legitimateRepeatableCompletion);
  exactInactiveRepeatableCooldown.world.setpieces.completions['abandoned-loom'] = {
    count: 1,
    lastCompletedAt: 1000
  };
  exactInactiveRepeatableCooldown.world.setpieces.completedAt['abandoned-loom'] = 1000;
  exactInactiveRepeatableCooldown.world.setpieces.cooldowns['abandoned-loom'] = 301000;
  ok('inactive repeatable completion accepts the exact lastCompletedAt plus definition cooldown',
    StateGateway.validate(exactInactiveRepeatableCooldown).length === 0 &&
      canonicalMigrator.prepare(exactInactiveRepeatableCooldown).ok);

  const invalidInactiveRepeatableCooldowns = [
    clone(exactInactiveRepeatableCooldown),
    clone(exactInactiveRepeatableCooldown)
  ];
  invalidInactiveRepeatableCooldowns[0].world.setpieces.cooldowns['abandoned-loom'] = 0;
  delete invalidInactiveRepeatableCooldowns[1].world.setpieces.cooldowns['abandoned-loom'];
  let invalidInactiveCooldownsRejected = 0;
  let invalidInactiveCooldownsRecoverable = 0;
  invalidInactiveRepeatableCooldowns.forEach(candidate => {
    if (StateGateway.validate(candidate).length > 0) invalidInactiveCooldownsRejected++;
    const prepared = canonicalMigrator.prepare(candidate);
    if (!prepared.ok && same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
      invalidInactiveCooldownsRecoverable++;
    }
  });
  ok('inactive modern repeatable completion rejects zero or absent cooldown recoverably',
    invalidInactiveCooldownsRejected === invalidInactiveRepeatableCooldowns.length &&
      invalidInactiveCooldownsRecoverable === invalidInactiveRepeatableCooldowns.length);

  const completedAtOnlyRepeatableCases = [
    clone(exactInactiveRepeatableCooldown),
    clone(exactInactiveRepeatableCooldown)
  ];
  completedAtOnlyRepeatableCases.forEach(candidate => {
    delete candidate.world.setpieces.completions['abandoned-loom'];
  });
  delete completedAtOnlyRepeatableCases[0].world.setpieces.cooldowns['abandoned-loom'];
  completedAtOnlyRepeatableCases[1].world.setpieces.cooldowns['abandoned-loom'] = 999999;
  let completedAtOnlyRejected = 0;
  let completedAtOnlyRecoverable = 0;
  completedAtOnlyRepeatableCases.forEach(candidate => {
    if (StateGateway.validate(candidate).length > 0) completedAtOnlyRejected++;
    const prepared = canonicalMigrator.prepare(candidate);
    if (!prepared.ok && same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
      completedAtOnlyRecoverable++;
    }
  });
  ok('inactive modern repeatable completedAt-only evidence rejects absent or arbitrary cooldown recoverably',
    completedAtOnlyRejected === completedAtOnlyRepeatableCases.length &&
      completedAtOnlyRecoverable === completedAtOnlyRepeatableCases.length);

  const replayWithoutCompletionMaps = [0, 300020].map(cooldownUntil => {
    const candidate = clone(validActiveSetpieceTask9);
    candidate.world.visitedLandmarks.push('abandoned-loom');
    candidate.world.clearedLandmarks.push('abandoned-loom');
    candidate.world.setpieces.cooldowns['abandoned-loom'] = cooldownUntil;
    return candidate;
  });
  let inferredReplayCooldownsRejected = 0;
  let inferredReplayCooldownsRecoverable = 0;
  replayWithoutCompletionMaps.forEach(candidate => {
    if (StateGateway.validate(candidate).length > 0) inferredReplayCooldownsRejected++;
    const prepared = canonicalMigrator.prepare(candidate);
    if (!prepared.ok && same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
      inferredReplayCooldownsRecoverable++;
    }
  });
  ok('active repeatable replay inferred without completion maps rejects every persisted cooldown recoverably',
    inferredReplayCooldownsRejected === replayWithoutCompletionMaps.length &&
      inferredReplayCooldownsRecoverable === replayWithoutCompletionMaps.length);

  const fractionalRepeatableCooldown = clone(validTask9);
  fractionalRepeatableCooldown.setpieces.cooldowns['abandoned-loom'] = 300000.5;
  const fractionalRepeatableCooldownPrepared = canonicalMigrator.prepare(fractionalRepeatableCooldown);
  ok('persisted setpiece cooldowns must be non-negative integers',
    StateGateway.validateSetpieces(
      fractionalRepeatableCooldown.setpieces,
      fractionalRepeatableCooldown.stores
    ).length > 0 &&
      StateGateway.validate(fractionalRepeatableCooldown).length > 0 &&
      !fractionalRepeatableCooldownPrepared.ok &&
      same(fractionalRepeatableCooldownPrepared.recovery, ['import', 'reset', 'compatible-backup']));

  const modernRepeatableCompletedFlag = clone(exactInactiveRepeatableCooldown);
  modernRepeatableCompletedFlag.world.setpieces.completed['abandoned-loom'] = true;
  const modernRepeatableCompletedFlagPrepared = canonicalMigrator.prepare(modernRepeatableCompletedFlag);
  ok('modern repeatable completion rejects the one-shot completed flag recoverably',
    StateGateway.validate(modernRepeatableCompletedFlag).length > 0 &&
      !modernRepeatableCompletedFlagPrepared.ok &&
      same(modernRepeatableCompletedFlagPrepared.recovery, ['import', 'reset', 'compatible-backup']));

  const synthesizedLegacyRepeatableCompletion = clone(legitimateRepeatableCompletion);
  synthesizedLegacyRepeatableCompletion.world.setpieces.completions['abandoned-loom'] = {
    count: 1,
    lastCompletedAt: 0
  };
  delete synthesizedLegacyRepeatableCompletion.world.setpieces.completedAt['abandoned-loom'];
  delete synthesizedLegacyRepeatableCompletion.world.setpieces.cooldowns['abandoned-loom'];
  ok('legacy synthesized zero-time completion without timestamps remains compatible',
    StateGateway.validate(synthesizedLegacyRepeatableCompletion).length === 0 &&
      canonicalMigrator.prepare(synthesizedLegacyRepeatableCompletion).ok);

  const inexactLegacyRepeatableCompletions = [
    clone(synthesizedLegacyRepeatableCompletion),
    clone(synthesizedLegacyRepeatableCompletion),
    clone(synthesizedLegacyRepeatableCompletion),
    clone(synthesizedLegacyRepeatableCompletion)
  ];
  inexactLegacyRepeatableCompletions[0].world.setpieces.completions['abandoned-loom'].count = 999;
  inexactLegacyRepeatableCompletions[1].world.setpieces.completedAt['abandoned-loom'] = 0;
  inexactLegacyRepeatableCompletions[2].world.setpieces.completed['abandoned-loom'] = true;
  inexactLegacyRepeatableCompletions[3].world.setpieces.cooldowns['abandoned-loom'] = 300000;
  let inexactLegacyRejected = 0;
  let inexactLegacyRecoverable = 0;
  inexactLegacyRepeatableCompletions.forEach(candidate => {
    if (StateGateway.validate(candidate).length > 0) inexactLegacyRejected++;
    const prepared = canonicalMigrator.prepare(candidate);
    if (!prepared.ok && same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
      inexactLegacyRecoverable++;
    }
  });
  ok('legacy repeatable exception accepts only count one at zero without modern evidence or cooldown',
    inexactLegacyRejected === inexactLegacyRepeatableCompletions.length &&
      inexactLegacyRecoverable === inexactLegacyRepeatableCompletions.length);

  const asymmetricLegacyCompletion = clone(validV2);
  asymmetricLegacyCompletion.world = completeLandmarkFixture(
    asymmetricLegacyCompletion.world, 'lantern-house', 8000).world;
  asymmetricLegacyCompletion.world.setpieces = clone(setpieceState.setpieces);
  const nonEvidenceFalseFlag = clone(validV2);
  nonEvidenceFalseFlag.world.setpieces = clone(setpieceState.setpieces);
  nonEvidenceFalseFlag.world.setpieces.completed['abandoned-loom'] = false;
  ok('legacy cleared landmarks without completion maps and false completion flags remain accepted asymmetrically',
    StateGateway.validate(asymmetricLegacyCompletion).length === 0 &&
      canonicalMigrator.prepare(asymmetricLegacyCompletion).ok &&
      StateGateway.validate(nonEvidenceFalseFlag).length === 0);

  const hostileEncounterSelection = EncounterService.select({
    seed: generatedWorld.seed, scope: 'landmark', tier: 2, biome: 'ruins', counter: 0,
    trigger: {
      id: 'accepted-hostile-landmark', event: 'landmark-entered', accepted: true,
      landmarkType: 'hostile'
    },
    expedition: {
      status: 'active', health: activeExpedition.health,
      inventory: clone(activeExpedition.inventory), statusEffects: []
    }
  });
  const validHostilePendingTask9 = clone(validV2);
  const hostileLandmark = validHostilePendingTask9.world.landmarks['old-checkpoint'];
  hostileLandmark.status = 'in-progress';
  validHostilePendingTask9.world.position = clone(hostileLandmark.coordinate);
  validHostilePendingTask9.world.pendingLandmarkId = 'old-checkpoint';
  validHostilePendingTask9.world.activeEncounter = Object.assign(
    clone(hostileEncounterSelection.encounter), {
      counter: hostileEncounterSelection.counter,
      selectionKey: hostileEncounterSelection.selectionKey,
      status: 'offered'
    }
  );
  validHostilePendingTask9.world.encounterCounter = hostileEncounterSelection.nextCounter;
  ok('pending hostile landmark accepts a real hostile-landmark encounter with matching provenance',
    hostileEncounterSelection.ok && StateGateway.validate(validHostilePendingTask9).length === 0);
  let dualOriginHazardSelection = null;
  for (let counter = 0; counter < 100 && !dualOriginHazardSelection; counter++) {
    const candidate = EncounterService.select({
      seed: generatedWorld.seed,
      scope: 'world', tier: 2, biome: 'ruins', counter: counter,
      trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: true },
      expedition: {
        status: 'active', health: activeExpedition.health,
        inventory: clone(activeExpedition.inventory), statusEffects: []
      }
    });
    if (candidate.ok && candidate.encounter.scopes.includes('landmark') &&
        candidate.encounter.triggers.includes('accepted-hostile-landmark')) {
      dualOriginHazardSelection = candidate;
    }
  }
  const forgedHazardPendingTask9 = clone(validHostilePendingTask9);
  forgedHazardPendingTask9.world.activeEncounter = Object.assign(
    clone(dualOriginHazardSelection.encounter), {
      counter: dualOriginHazardSelection.counter,
      selectionKey: dualOriginHazardSelection.selectionKey,
      status: 'offered'
    }
  );
  forgedHazardPendingTask9.world.encounterCounter = dualOriginHazardSelection.nextCounter;
  ok('pending hostile landmark rejects a dual-origin encounter actually selected by accepted-hazard-move',
    dualOriginHazardSelection &&
      dualOriginHazardSelection.encounter.scope === 'world' &&
      dualOriginHazardSelection.encounter.triggerId === 'accepted-hazard-move' &&
      StateGateway.validate(forgedHazardPendingTask9).length > 0);

  const capacityBoundExpedition = clone(activeExpedition);
  capacityBoundExpedition.inventory.coin += 3;
  capacityBoundExpedition.currentWeight = ExpeditionService.calculateWeight(
    capacityBoundExpedition.inventory,
    capacityBoundExpedition.equipment
  );
  capacityBoundExpedition.capacity = capacityBoundExpedition.currentWeight;
  let victoryCombat = CombatService.createState(EncounterService.combatDefinition(
    canonicalActiveEncounter,
    capacityBoundExpedition
  ));
  let victoryNonce = 1;
  let victoryNow = 0;
  while (victoryCombat.phase === 'ACTIVE') {
    const operation = CombatService.playerAction(victoryCombat, 'strike', victoryNow, victoryNonce);
    victoryCombat = operation.state;
    victoryNonce += 1;
    victoryNow += 1000;
  }
  const validPendingTask9 = clone(validV2);
  validPendingTask9.world.activeEncounter = clone(canonicalActiveEncounter);
  validPendingTask9.world.encounterCounter = encounterSelection.nextCounter;
  validPendingTask9.world.activeCombat = clone(victoryCombat);
  validPendingTask9.world.pendingLoot = clone(victoryCombat.awardedReward);
  validPendingTask9.world.combatResolution = {
    encounterId: victoryCombat.encounterId,
    rewardStatus: 'capacity-exceeded'
  };
  validPendingTask9.expedition = clone(capacityBoundExpedition);
  validPendingTask9.expedition.inventory = clone(victoryCombat.supplies);
  validPendingTask9.expedition.health = victoryCombat.playerHp;
  validPendingTask9.expedition.currentWeight = ExpeditionService.calculateWeight(
    validPendingTask9.expedition.inventory,
    validPendingTask9.expedition.equipment
  );
  const pendingCapacityPreview = ExpeditionService.previewLoot(
    validPendingTask9.expedition,
    validPendingTask9.world.pendingLoot,
    {}
  );
  ok('pending loot is accepted only for a canonical reward that truly exceeds capacity',
    !pendingCapacityPreview.ok && pendingCapacityPreview.reason === 'capacity-exceeded' &&
      same(validPendingTask9.world.pendingLoot, victoryCombat.reward) &&
      same(validPendingTask9.world.pendingLoot, victoryCombat.awardedReward) &&
      StateGateway.validate(validPendingTask9).length === 0);
  const forgedPendingTask9 = clone(validPendingTask9);
  forgedPendingTask9.world.pendingLoot.coin += 1;
  ok('pending loot that diverges from awardedReward is rejected',
    StateGateway.validate(forgedPendingTask9).length > 0);

  const forgedCanonicalRewardTask9 = clone(validPendingTask9);
  forgedCanonicalRewardTask9.world.activeCombat.reward.coin += 1;
  forgedCanonicalRewardTask9.world.activeCombat.awardedReward.coin += 1;
  forgedCanonicalRewardTask9.world.pendingLoot.coin += 1;
  ok('matching pendingLoot, awardedReward, and reward still reject a non-canonical encounter reward',
    StateGateway.validate(forgedCanonicalRewardTask9).length > 0 &&
      !canonicalMigrator.prepare(forgedCanonicalRewardTask9).ok);

  const falseCapacityExceededTask9 = clone(validPendingTask9);
  falseCapacityExceededTask9.expedition.capacity = 40;
  ok('capacity-exceeded provenance is rejected when the canonical reward actually fits',
    ExpeditionService.previewLoot(
      falseCapacityExceededTask9.expedition,
      falseCapacityExceededTask9.world.pendingLoot,
      {}
    ).ok && StateGateway.validate(falseCapacityExceededTask9).length > 0);

  const nestedTask9Corruptions = [
    value => { value.world.activeEncounter.id = ''; },
    value => { delete value.world.activeEncounter; },
    value => { value.world.activeCombat.phase = 'RESTARTED'; },
    value => { value.world.activeCombat.encounterId = 'different-encounter'; },
    value => { value.world.activeCombat.supplies.coin += 1; },
    value => { value.world.activeCombat.playerHp -= 1; },
    value => {
      value.world.combatResolution = { encounterId: 'different-encounter', rewardStatus: 'unresolved' };
    },
    value => { value.world.pendingLoot = { coin: 2 }; },
    value => { value.world.setpieces.flags = []; },
    value => {
      value.world.setpieces.active = {
        setpieceId: 'abandoned-loom', landmarkId: 'abandoned-loom', sceneId: 'start'
      };
    },
    value => { value.expedition.status = 'returned'; },
    value => {
      const social = value.world.activeEncounter.resolutions.find(item => item.type === 'social');
      social.costs.push(clone(social.costs[0]));
    },
    value => {
      const social = value.world.activeEncounter.resolutions.find(item => item.type === 'social');
      social.eligibility.rules = social.eligibility.rules.map(rule =>
        rule.kind === 'inventory-at-least'
          ? {
            kind: 'inventory-at-least',
            resource: rule.resource === 'charm' ? 'coin' : 'charm',
            quantity: rule.quantity
          }
          : rule);
    }
  ];
  let nestedTask9Rejected = 0;
  let nestedTask9Threw = false;
  nestedTask9Corruptions.forEach(mutate => {
    const candidate = clone(validNestedTask9);
    mutate(candidate);
    try {
      if (StateGateway.validate(candidate).length > 0) nestedTask9Rejected++;
    } catch (error) { nestedTask9Threw = true; }
  });
  ok('cross-invalid interaction overlap/status, encounter/combat ids, supplies, health, pendingLoot, eligibility, and setpieces reject safely',
    !nestedTask9Threw && nestedTask9Rejected === nestedTask9Corruptions.length);

  const rootCompatibleTask9 = new StateGateway.Migrator({
    currentVersion: StateGateway.CURRENT_SCHEMA_VERSION,
    migrations: StateGateway.migrations
  }).prepare(clone(validTask9));
  ok('compatible root Task 9 branches canonicalize into complete runtime world branches',
    rootCompatibleTask9.ok &&
      rootCompatibleTask9.state.world.activeEncounter.id === validNestedTask9.world.activeEncounter.id &&
      rootCompatibleTask9.state.world.activeEncounter.counter === encounterSelection.counter &&
      rootCompatibleTask9.state.world.activeEncounter.selectionKey === encounterSelection.selectionKey &&
      same(rootCompatibleTask9.state.world.activeCombat, combatState) &&
      same(rootCompatibleTask9.state.world.setpieces, setpieceState.setpieces) &&
      rootCompatibleTask9.state.world.encounterCounter === encounterSelection.nextCounter &&
      StateGateway.validate(rootCompatibleTask9.state).length === 0);

  const rootAliasOnlyTask9 = clone(validTask9);
  rootAliasOnlyTask9.combat.futureCombatExtension = { preserved: ['combat', 9] };
  rootAliasOnlyTask9.setpieces.futureSetpieceExtension = { preserved: true };
  const rootAliasOnlySource = JSON.stringify(rootAliasOnlyTask9);
  const collapsedRootAliases = canonicalMigrator.prepare(rootAliasOnlyTask9);
  const collapsedRootAliasesAgain = collapsedRootAliases.ok
    ? canonicalMigrator.prepare(collapsedRootAliases.state) : { ok: false };
  ok('a single root alias is promoted, extensions are preserved, and alias origins collapse',
    collapsedRootAliases.ok && JSON.stringify(rootAliasOnlyTask9) === rootAliasOnlySource &&
      same(collapsedRootAliases.state.encounter, {}) &&
      same(collapsedRootAliases.state.combat, {}) &&
      same(collapsedRootAliases.state.setpieces, {}) &&
      collapsedRootAliases.state.world.activeEncounter.futureMetadata.preserved === true &&
      collapsedRootAliases.state.world.activeCombat.futureCombatExtension.preserved[1] === 9 &&
      collapsedRootAliases.state.world.setpieces.futureSetpieceExtension.preserved === true);
  ok('Task 9 alias canonicalization is data-only and idempotent',
    collapsedRootAliasesAgain.ok &&
      same(collapsedRootAliasesAgain.state, collapsedRootAliases.state));

  const equivalentAliasesTask9 = clone(validNestedTask9);
  equivalentAliasesTask9.encounter = {
    counter: equivalentAliasesTask9.world.activeEncounter.counter,
    nextCounter: equivalentAliasesTask9.world.encounterCounter,
    selectionKey: equivalentAliasesTask9.world.activeEncounter.selectionKey,
    encounter: clone(equivalentAliasesTask9.world.activeEncounter)
  };
  equivalentAliasesTask9.combat = {
    activeCombat: clone(equivalentAliasesTask9.world.activeCombat),
    combatResolution: clone(equivalentAliasesTask9.world.combatResolution)
  };
  equivalentAliasesTask9.setpieces = clone(equivalentAliasesTask9.world.setpieces);
  const collapsedEquivalentAliases = canonicalMigrator.prepare(equivalentAliasesTask9);
  ok('equivalent root and world aliases collapse to one canonical world representation',
    collapsedEquivalentAliases.ok &&
      same(collapsedEquivalentAliases.state.encounter, {}) &&
      same(collapsedEquivalentAliases.state.combat, {}) &&
      same(collapsedEquivalentAliases.state.setpieces, {}) &&
      same(collapsedEquivalentAliases.state.world.activeCombat, validNestedTask9.world.activeCombat));

  const extensionUnionAliases = clone(equivalentAliasesTask9);
  extensionUnionAliases.encounter.encounter.rootEncounterExtension = { route: ['root', 9] };
  extensionUnionAliases.world.activeEncounter.worldEncounterExtension = { route: ['world', 9] };
  extensionUnionAliases.combat.activeCombat.rootCombatExtension = { preserved: true };
  extensionUnionAliases.world.activeCombat.worldCombatExtension = { preserved: true };
  extensionUnionAliases.setpieces.rootSetpieceExtension = { preserved: ['root'] };
  extensionUnionAliases.world.setpieces.worldSetpieceExtension = { preserved: ['world'] };
  const extensionUnionSource = JSON.stringify(extensionUnionAliases);
  const mergedExtensionAliases = canonicalMigrator.prepare(extensionUnionAliases);
  ok('equivalent aliases merge safe unilateral extensions into the canonical world branches',
    mergedExtensionAliases.ok && JSON.stringify(extensionUnionAliases) === extensionUnionSource &&
      mergedExtensionAliases.state.world.activeEncounter.rootEncounterExtension.route[0] === 'root' &&
      mergedExtensionAliases.state.world.activeEncounter.worldEncounterExtension.route[0] === 'world' &&
      mergedExtensionAliases.state.world.activeCombat.rootCombatExtension.preserved === true &&
      mergedExtensionAliases.state.world.activeCombat.worldCombatExtension.preserved === true &&
      mergedExtensionAliases.state.world.setpieces.rootSetpieceExtension.preserved[0] === 'root' &&
      mergedExtensionAliases.state.world.setpieces.worldSetpieceExtension.preserved[0] === 'world');

  const conflictingExtensionCases = [
    value => {
      value.encounter.encounter.sharedFutureExtension = { source: 'root' };
      value.world.activeEncounter.sharedFutureExtension = { source: 'world' };
    },
    value => {
      value.combat.activeCombat.sharedFutureExtension = { source: 'root' };
      value.world.activeCombat.sharedFutureExtension = { source: 'world' };
    },
    value => {
      value.setpieces.sharedFutureExtension = { source: 'root' };
      value.world.setpieces.sharedFutureExtension = { source: 'world' };
    }
  ];
  let conflictingExtensionsRecovered = 0;
  let conflictingExtensionSourcesPreserved = 0;
  conflictingExtensionCases.forEach(mutate => {
    const candidate = clone(equivalentAliasesTask9);
    mutate(candidate);
    const sourceBytes = JSON.stringify(candidate);
    const prepared = canonicalMigrator.prepare(candidate);
    if (!prepared.ok && same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
      conflictingExtensionsRecovered++;
    }
    if (JSON.stringify(candidate) === sourceBytes) conflictingExtensionSourcesPreserved++;
  });
  ok('the same alias extension key with divergent values fails recoverably without source mutation',
    conflictingExtensionsRecovered === conflictingExtensionCases.length &&
      conflictingExtensionSourcesPreserved === conflictingExtensionCases.length);

  const componentizedCombatAliases = clone(validNestedTask9);
  componentizedCombatAliases.combat = Object.assign(
    clone(componentizedCombatAliases.world.activeCombat), {
      activeCombat: clone(componentizedCombatAliases.world.activeCombat),
      combatResolution: clone(componentizedCombatAliases.world.combatResolution),
      futureCombatExtension: { preserved: ['component', 9] }
    }
  );
  delete componentizedCombatAliases.world.activeCombat;
  delete componentizedCombatAliases.world.combatResolution;
  const componentizedCombatPrepared = canonicalMigrator.prepare(componentizedCombatAliases);
  ok('mixed direct and wrapped combat aliases normalize by component without nesting wrappers',
    componentizedCombatPrepared.ok &&
      same(componentizedCombatPrepared.state.combat, {}) &&
      componentizedCombatPrepared.state.world.activeCombat.futureCombatExtension.preserved[1] === 9 &&
      !Object.prototype.hasOwnProperty.call(
        componentizedCombatPrepared.state.world.activeCombat, 'activeCombat') &&
      !Object.prototype.hasOwnProperty.call(
        componentizedCombatPrepared.state.world.activeCombat, 'combatResolution'));

  const splitBrainCombatAlias = clone(componentizedCombatAliases);
  splitBrainCombatAlias.combat.activeCombat.playerHp -= 1;
  const splitBrainSource = JSON.stringify(splitBrainCombatAlias);
  const splitBrainCombatPrepared = canonicalMigrator.prepare(splitBrainCombatAlias);
  ok('component-level split-brain combat aliases reject recoverably without mutating the source',
    !splitBrainCombatPrepared.ok &&
      same(splitBrainCombatPrepared.recovery, ['import', 'reset', 'compatible-backup']) &&
      JSON.stringify(splitBrainCombatAlias) === splitBrainSource);

  const danglingEncounterAlias = clone(validV2);
  danglingEncounterAlias.encounter = {
    counter: encounterSelection.counter,
    nextCounter: encounterSelection.nextCounter,
    selectionKey: encounterSelection.selectionKey
  };
  const danglingEncounterPrepared = canonicalMigrator.prepare(danglingEncounterAlias);
  ok('dangling Task 9 encounter metadata without an encounter rejects recoverably',
    !danglingEncounterPrepared.ok &&
      same(danglingEncounterPrepared.recovery, ['import', 'reset', 'compatible-backup']));

  const divergentAliasCases = [
    {
      label: 'encounter aliases',
      mutate: value => { value.encounter.encounter.id = 'forged-alias'; }
    },
    {
      label: 'combat aliases',
      mutate: value => { value.combat.activeCombat.actions.strike.damage += 1; }
    },
    {
      label: 'setpiece aliases',
      mutate: value => { value.setpieces.flags['forged-alias'] = true; }
    }
  ];
  let divergentAliasesRejected = 0;
  let divergentAliasSourcesPreserved = 0;
  divergentAliasCases.forEach(testCase => {
    const candidate = clone(equivalentAliasesTask9);
    testCase.mutate(candidate);
    const sourceBytes = JSON.stringify(candidate);
    const prepared = canonicalMigrator.prepare(candidate);
    if (!prepared.ok && same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
      divergentAliasesRejected++;
    }
    if (JSON.stringify(candidate) === sourceBytes) divergentAliasSourcesPreserved++;
  });
  ok('divergent root/world aliases are rejected recoverably without mutating their source',
    divergentAliasesRejected === divergentAliasCases.length &&
      divergentAliasSourcesPreserved === divergentAliasCases.length);

  const canonicalCombatCorruptions = [
    value => { value.world.activeCombat.actions.strike.damage += 1; },
    value => { value.world.activeCombat.enemyAttack.damage += 1; },
    value => { value.world.activeCombat.enemyAttack.cooldownMs += 1; },
    value => { value.world.activeCombat.reward.coin += 1; },
    value => { value.world.activeCombat.playerMaxHp += 1; },
    value => { value.world.activeCombat.enemyMaxHp += 1; }
  ];
  let canonicalCombatCorruptionsRejected = 0;
  canonicalCombatCorruptions.forEach(mutate => {
    const candidate = clone(validNestedTask9);
    mutate(candidate);
    const prepared = canonicalMigrator.prepare(candidate);
    if (StateGateway.validate(candidate).length > 0 && !prepared.ok &&
        same(prepared.recovery, ['import', 'reset', 'compatible-backup'])) {
      canonicalCombatCorruptionsRejected++;
    }
  });
  ok('canonical combat actions, damage, enemy attack, reward, and maximum HP reject shape-valid tampering',
    canonicalCombatCorruptionsRejected === canonicalCombatCorruptions.length);

  function redGateEntryCandidate(withProvenance) {
    const candidate = clone(validV2);
    const prerequisiteIds = [
      'lantern-house', 'abandoned-loom', 'old-checkpoint', 'night-market', 'quiet-hospital'
    ];
    prerequisiteIds.forEach((id, index) => {
      candidate.world.landmarks[id].status = 'cleared';
      candidate.world.landmarks[id].completedAt = 9000 + index;
    });
    candidate.world.visitedLandmarks = prerequisiteIds.slice();
    candidate.world.clearedLandmarks = prerequisiteIds.slice();
    candidate.world.landmarks['red-gate'].status = 'in-progress';
    candidate.world.position = clone(candidate.world.landmarks['red-gate'].coordinate);
    candidate.world.setpieces = clone(setpieceState.setpieces);
    candidate.world.setpieces.completions['abandoned-loom'] = {
      count: 1,
      lastCompletedAt: 9001
    };
    candidate.world.setpieces.completedAt['abandoned-loom'] = 9001;
    candidate.world.setpieces.cooldowns['abandoned-loom'] = 309001;
    candidate.world.setpieces.completed['quiet-hospital'] = true;
    candidate.world.setpieces.completions['quiet-hospital'] = {
      count: 1,
      lastCompletedAt: 9004
    };
    candidate.world.setpieces.completedAt['quiet-hospital'] = 9004;
    if (withProvenance) {
      candidate.world.setpieces.flags['sickness-revealed'] = true;
      candidate.world.setpieces.unlocks['red-gate'] = true;
    }
    candidate.world.setpieces.active = {
      setpieceId: 'red-gate', landmarkId: 'red-gate', sceneId: 'start'
    };
    return candidate;
  }

  const forgedSicknessProvenance = clone(setpieceState.setpieces);
  forgedSicknessProvenance.flags['sickness-revealed'] = true;
  const forgedFinalArcProvenance = clone(setpieceState.setpieces);
  forgedFinalArcProvenance.unlocks['final-arc-introduction'] = true;
  const forgedRedGateEntry = redGateEntryCandidate(false);
  const validRedGateEntry = redGateEntryCandidate(true);
  ok('Quiet Hospital flags and final-arc unlocks require their canonical completion provenance',
    StateGateway.validateSetpieces(forgedSicknessProvenance, {}).length > 0 &&
      StateGateway.validateSetpieces(forgedFinalArcProvenance, {}).length > 0);
  ok('persisted Red Gate entry requires Quiet Hospital completion, sickness reveal, and red-gate unlock',
    StateGateway.validate(forgedRedGateEntry).length > 0 &&
      !canonicalMigrator.prepare(forgedRedGateEntry).ok &&
      StateGateway.validate(validRedGateEntry).length === 0);

  const clearedRedGateWithoutCompletion = clone(validRedGateEntry);
  clearedRedGateWithoutCompletion.world.setpieces.active = null;
  clearedRedGateWithoutCompletion.world.landmarks['red-gate'].status = 'cleared';
  clearedRedGateWithoutCompletion.world.landmarks['red-gate'].completedAt = 9100;
  clearedRedGateWithoutCompletion.world.visitedLandmarks.push('red-gate');
  clearedRedGateWithoutCompletion.world.clearedLandmarks.push('red-gate');
  const clearedRedGateWithoutCompletionPrepared = canonicalMigrator.prepare(
    clearedRedGateWithoutCompletion);
  ok('cleared Red Gate without completion and final-arc provenance rejects recoverably',
    StateGateway.CURRENT_SCHEMA_VERSION === 3 &&
      StateGateway.validate(clearedRedGateWithoutCompletion).length > 0 &&
      !clearedRedGateWithoutCompletionPrepared.ok &&
      same(clearedRedGateWithoutCompletionPrepared.recovery,
        ['import', 'reset', 'compatible-backup']));

  const forgedRedGateCompletion = clone(validRedGateEntry);
  forgedRedGateCompletion.world.setpieces.active = null;
  forgedRedGateCompletion.world.setpieces.completed['red-gate'] = true;
  forgedRedGateCompletion.world.setpieces.completions['red-gate'] = {
    count: 1,
    lastCompletedAt: 9100
  };
  forgedRedGateCompletion.world.setpieces.completedAt['red-gate'] = 9100;
  forgedRedGateCompletion.world.landmarks['red-gate'].status = 'cleared';
  forgedRedGateCompletion.world.landmarks['red-gate'].completedAt = 9100;
  forgedRedGateCompletion.world.visitedLandmarks.push('red-gate');
  forgedRedGateCompletion.world.clearedLandmarks.push('red-gate');
  const validRedGateCompletion = clone(forgedRedGateCompletion);
  validRedGateCompletion.world.setpieces.flags['red-gate-reached'] = true;
  validRedGateCompletion.world.setpieces.unlocks['final-arc-introduction'] = true;
  ok('Red Gate completion requires and accepts the persisted final-arc introduction effects',
    StateGateway.validate(forgedRedGateCompletion).length > 0 &&
      !canonicalMigrator.prepare(forgedRedGateCompletion).ok &&
      StateGateway.validate(validRedGateCompletion).length === 0 &&
      canonicalMigrator.prepare(validRedGateCompletion).ok);

  const authenticV2WorldFixture = clone(validV2);
  authenticV2WorldFixture.meta.schemaVersion = 2;
  authenticV2WorldFixture.meta.migrationHistory = ['1-to-2'];
  delete authenticV2WorldFixture.encounter;
  delete authenticV2WorldFixture.combat;
  delete authenticV2WorldFixture.setpieces;
  authenticV2WorldFixture.world.landmarks['abandoned-loom'].oneShot = true;
  const expectedMigratedWorld = clone(authenticV2WorldFixture.world);
  expectedMigratedWorld.landmarks['abandoned-loom'].oneShot = false;
  const migratedV2World = new StateGateway.Migrator({
    currentVersion: StateGateway.CURRENT_SCHEMA_VERSION,
    migrations: StateGateway.migrations
  }).prepare(authenticV2WorldFixture);
  ok('authentic schema-v2 World metadata migrates to the repeatable Loom without losing map or progression',
    migratedV2World.ok && migratedV2World.state.meta.schemaVersion === 3 &&
      same(migratedV2World.state.world, expectedMigratedWorld) &&
      same(migratedV2World.state.encounter, {}) && same(migratedV2World.state.combat, {}) &&
      same(migratedV2World.state.setpieces, {}));

  const v2Task9Fixture = clone(validTask9);
  v2Task9Fixture.meta.schemaVersion = 2;
  v2Task9Fixture.meta.migrationHistory = ['1-to-2'];
  const preservedTask9FutureRoot = clone(v2Task9Fixture.futureRoot);
  const migratedTask9 = new StateGateway.Migrator({
    currentVersion: StateGateway.CURRENT_SCHEMA_VERSION,
    migrations: StateGateway.migrations
  }).prepare(JSON.stringify(v2Task9Fixture));
  ok('schema-v2 Task 9 fixture migrates contiguously, collapses aliases, and preserves unknown data',
    migratedTask9.ok && same(migratedTask9.migrations, ['2-to-3']) &&
      migratedTask9.state.meta.schemaVersion === 3 &&
      migratedTask9.state.meta.migrationHistory.includes('2-to-3') &&
      same(migratedTask9.state.encounter, {}) &&
      same(migratedTask9.state.combat, {}) &&
      same(migratedTask9.state.setpieces, {}) &&
      migratedTask9.state.world.activeEncounter.futureMetadata.preserved === true &&
      same(migratedTask9.state.futureRoot, preservedTask9FutureRoot));

  const task9Corruptions = [
    value => { value.encounter.counter = -1; },
    value => { value.encounter.encounter.id = ''; },
    value => { delete value.encounter.encounter.tier; },
    value => { value.encounter.encounter.resolutions = {}; },
    value => { value.encounter.resolution = { applied: 'yes' }; },
    value => { value.combat.phase = 'RESTARTED'; },
    value => { value.combat.playerHp = -1; },
    value => { value.combat.cooldownUntil.strike = -1; },
    value => { value.combat.resolvedNonces = [4, 4]; },
    value => { value.combat.resolvedNonces = [4]; value.combat.commandNonce = 3; },
    value => { value.combat.actions.strike.cost = { wine: -1 }; },
    value => { value.combat.rewardResolved = false; value.combat.awardedReward = { coin: 2 }; },
    value => { value.combat.rewardResolved = true; value.combat.awardedReward = { coin: 2 }; },
    value => { value.setpieces.flags = []; },
    value => { value.setpieces.active = { setpieceId: 'red-gate', landmarkId: 'other', sceneId: 'start' }; },
    value => { value.setpieces.active = { setpieceId: 'made-up', landmarkId: 'made-up', sceneId: 'made-up' }; },
    value => { value.setpieces.completions['abandoned-loom'] = { count: -1, lastCompletedAt: 10 }; },
    value => { value.setpieces.cooldowns['abandoned-loom'] = -1; },
    value => { value.stores.cloth = -1; }
  ];
  let task9Rejected = 0;
  let task9Threw = false;
  task9Corruptions.forEach(mutate => {
    const candidate = clone(validTask9);
    mutate(candidate);
    try {
      if (StateGateway.validate(candidate).length > 0) task9Rejected++;
    } catch (error) { task9Threw = true; }
  });
  ok('corrupted encounter, combat, nonce, cooldown, reward, setpiece map, active, completion, and resource shapes reject safely',
    !task9Threw && task9Rejected === task9Corruptions.length);

  const gatewayBoundaryId = 'i'.repeat(128);
  const gatewayOversizedId = 'i'.repeat(129);
  const gatewayBoundaryExpedition = clone(activeExpedition);
  gatewayBoundaryExpedition.inventory[gatewayBoundaryId] = 1;
  gatewayBoundaryExpedition.currentWeight += 1;
  const gatewayOversizedExpedition = clone(gatewayBoundaryExpedition);
  gatewayOversizedExpedition.inventory[gatewayOversizedId] =
    gatewayOversizedExpedition.inventory[gatewayBoundaryId];
  delete gatewayOversizedExpedition.inventory[gatewayBoundaryId];
  ok('StateGateway shares the exact 128-character inventory ID boundary with ExpeditionService',
    StateGateway.validateExpedition(gatewayBoundaryExpedition, generatedWorld).length === 0 &&
      StateGateway.validateExpedition(gatewayOversizedExpedition, generatedWorld)
        .some(error => /expedition\.inventory\./.test(error)));

  const invalidDomainMutations = [
    value => { value.expedition.status = 'lost'; },
    value => { value.expedition.inventory = []; },
    value => { value.expedition.inventory.wine = -1; },
    value => { value.expedition.equipment = {}; },
    value => { value.expedition.equipment = ['perfume', 'perfume']; },
    value => { value.expedition.safeReturnPoint = { x: 41, y: 20 }; },
    value => { value.world.seed = []; },
    value => { value.world.generatorVersion = 2; },
    value => { value.world.width = 40; },
    value => { value.world.rows = {}; },
    value => { value.world.landmarks = []; },
    value => { value.world.visitedLandmarks = {}; },
    value => { value.world.clearedLandmarks = ['unknown']; },
    value => { value.world.revealed = ['20,20', '20,20']; },
    value => { value.world.position = { x: -1, y: 20 }; },
    value => {
      const row = value.world.rows[value.world.home.y];
      value.world.rows[value.world.home.y] = row.slice(0, value.world.home.x) + '#' + row.slice(value.world.home.x + 1);
    },
    value => { value.world.landmarks['red-gate'].status = 'teleported'; },
    value => { value.world.landmarks['red-gate'].coordinate = { x: 41, y: 20 }; }
  ];
  let negativeSchemasRejected = 0;
  let negativeSchemasThrew = false;
  invalidDomainMutations.forEach(mutate => {
    const candidate = JSON.parse(JSON.stringify(validV2));
    mutate(candidate);
    try {
      if (StateGateway.validate(candidate).length > 0) negativeSchemasRejected++;
    } catch (error) { negativeSchemasThrew = true; }
  });
  ok('all untrusted arrays, maps, statuses, inventory, equipment, coordinates, seed, version, rows, landmarks, visited, cleared, and revealed cases reject without throwing',
    !negativeSchemasThrew && negativeSchemasRejected === invalidDomainMutations.length);

  ['current-v2-malformed-expedition.json', 'current-v2-malformed-world.json'].forEach(name => {
    const raw = fixture(name);
    const storage = StateGateway.createMemoryStorage({ redDenState: raw });
    const invalidService = service(storage, []);
    const result = invalidService.load();
    ok(name + ' preserves exact source bytes and enters recoverable write-blocked mode',
      !result.ok && storage.getItem('redDenState') === raw &&
      same(result.recovery, ['import', 'reset', 'compatible-backup']) &&
      !invalidService.commit(StateGateway.createDefaultState()).ok);
  });

  section('StateGateway — transactional commit, import, and export');

  const previousCurrent = fixture('current-v1.json');
  const legacyForFailure = fixture('legacy-v0.json');
  let values = { redDenState: previousCurrent, warmRoomState: legacyForFailure };
  let corruptReadBack = false;
  const readBackStorage = {
    getItem(key) {
      if (key === 'redDenState' && corruptReadBack) {
        corruptReadBack = false;
        return '{"meta":{"schemaVersion":1},"stores":[]}';
      }
      return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null;
    },
    setItem(key, value) { values[key] = String(value); corruptReadBack = key === 'redDenState'; },
    removeItem(key) { delete values[key]; }
  };
  const failedCommit = service(readBackStorage, []).commit(StateGateway.createDefaultState());
  ok('read-back validation failure rolls current save back byte-for-byte',
    !failedCommit.ok && values.redDenState === previousCurrent);
  ok('read-back validation failure never alters a legacy source',
    values.warmRoomState === legacyForFailure);

  values = { warmRoomState: legacyForFailure };
  const writeFailureStorage = {
    getItem(key) { return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null; },
    setItem() { throw new Error('quota denied'); },
    removeItem(key) { delete values[key]; }
  };
  const writeFailureNotices = [];
  const failedLegacy = service(writeFailureStorage, writeFailureNotices).load();
  ok('legacy commit failure preserves source and reports migration failure',
    !failedLegacy.ok && values.warmRoomState === legacyForFailure && values.redDenState === undefined &&
    writeFailureNotices.some(message => /migration failed/.test(message)));

  const removalValues = { warmRoomState: legacyForFailure };
  let removalAttempted = false;
  const removalFailureStorage = {
    getItem(key) { return Object.prototype.hasOwnProperty.call(removalValues, key) ? removalValues[key] : null; },
    setItem(key, value) { removalValues[key] = String(value); },
    removeItem(key) {
      if (key === 'warmRoomState' && !removalAttempted) {
        removalAttempted = true;
        delete removalValues[key];
        throw new Error('removal interrupted');
      }
      delete removalValues[key];
    }
  };
  const removalFailure = service(removalFailureStorage, []).load();
  ok('legacy removal failure restores the exact source bytes',
    !removalFailure.ok && removalValues.warmRoomState === legacyForFailure);

  const roundTripStorage = StateGateway.createMemoryStorage({});
  const roundTripService = service(roundTripStorage, []);
  const original = JSON.parse(fixture('current-v1.json'));
  const exported = roundTripService.exportSave(original);
  const importedStorage = StateGateway.createMemoryStorage({});
  const imported = service(importedStorage, []).importSave(exported.encoded);
  ok('export/import round-trip preserves schema and unlocked progression',
    exported.ok && imported.ok && imported.state.meta.schemaVersion === 3 &&
    imported.state.features.location.parlour === true && imported.state.game.buildings.parlour === 1);
  ok('export/import round-trip is semantically identical after defaults',
    same(imported.state, exported.state));

  const unicodeSaveText = 'last autumn — café — 女';
  const legacyCompatibleBase64 = base64Encode(unicodeSaveText);
  ok('native save codec preserves the established UTF-8 Base64 wire format',
    StateGateway.encodeBase64(unicodeSaveText) === legacyCompatibleBase64 &&
    StateGateway.decodeBase64(legacyCompatibleBase64) === unicodeSaveText);
  let malformedBase64Rejected = false;
  try { StateGateway.decodeBase64('%%%not-base64%%%'); } catch (error) {
    malformedBase64Rejected = true;
  }
  ok('native save codec rejects malformed Base64 instead of returning corrupt text',
    malformedBase64Rejected);

  const protectedStorage = StateGateway.createMemoryStorage({ redDenState: fixture('current-v1.json') });
  const protectedBefore = protectedStorage.getItem('redDenState');
  const importNotices = [];
  const invalidImport = service(protectedStorage, importNotices)
    .importSave(base64Encode(fixture('malformed.json')));
  ok('invalid import preserves the previously committed current save',
    !invalidImport.ok && protectedStorage.getItem('redDenState') === protectedBefore);
  ok('invalid import reports failure without claiming success',
    importNotices.some(message => /import failed/.test(message)) &&
    !importNotices.some(message => /imported successfully/.test(message)));
}

module.exports = runStateGatewayTests;

if (require.main === module) {
  let passed = 0;
  let failed = 0;
  runStateGatewayTests({
    section: title => console.log('\n── ' + title),
    ok: (label, condition, detail) => {
      if (condition) { console.log('  ✓ ' + label); passed++; }
      else { console.error('  ✗ ' + label + (detail ? ' — ' + detail : '')); failed++; }
    }
  });
  console.log(`\n  Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
