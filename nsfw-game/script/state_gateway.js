/*
 * StateGateway and transactional save persistence.
 *
 * Persisted schema defaults (schema version 3):
 *   meta.schemaVersion = 3
 *   meta.gameVersion = "1.0"
 *   meta.savedAt = 0
 *   meta.migrationHistory = []
 *   features, stores, character, income, timers, game, district, expedition,
 *   world, encounter, combat, setpieces, config, cooldown = {}
 *
 * Missing optional branches receive these defaults. Existing branches and
 * unknown progression fields are preserved. Save paths are parsed as data;
 * this module never evaluates path strings as code.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.StateGateway = api;
})(typeof window !== 'undefined' ? window : this, function (root) {
  'use strict';

  var CURRENT_SCHEMA_VERSION = 3;
  var CURRENT_KEY = 'redDenState';
  var LEGACY_KEY = 'warmRoomState';
  var MAX_IMPORT_BYTES = 1024 * 1024;
  var OPTIONAL_BRANCHES = [
    'features', 'stores', 'character', 'income', 'timers',
    'game', 'district', 'expedition', 'world', 'encounter', 'combat',
    'setpieces', 'config', 'cooldown'
  ];
  var FORBIDDEN_PATH_PARTS = {
    '__proto__': true,
    'prototype': true,
    'constructor': true
  };
  var WORLD_SIZE = 41;
  var WORLD_HOME = { x: 20, y: 20 };
  var WORLD_GENERATOR_VERSION = 1;
  var EXPEDITION_STATUSES = ['idle', 'active', 'returned', 'defeated'];
  var EQUIPMENT_WEIGHTS = {
    perfume: 1,
    bribe: 1,
    'evening wear': 3,
    'masquerade mask': 2,
    'formal attire': 5,
    'silk robe': 4
  };
  var SUPPLY_WEIGHTS = { wine: 1, cloth: 1, coin: 0.25, charm: 0.5 };
  var LANDMARK_DEFINITIONS = [
    { id: 'lantern-house', type: 'safe-refuge', setpieceId: 'lantern-house', requires: [], oneShot: true },
    { id: 'abandoned-loom', type: 'resource', setpieceId: 'abandoned-loom', requires: ['lantern-house'], oneShot: false, cooldownMs: 300000 },
    { id: 'old-checkpoint', type: 'hostile', setpieceId: 'old-checkpoint', requires: ['abandoned-loom'], oneShot: true },
    { id: 'night-market', type: 'social', setpieceId: 'night-market', requires: ['old-checkpoint'], oneShot: true },
    { id: 'quiet-hospital', type: 'lore', setpieceId: 'quiet-hospital', requires: ['night-market'], oneShot: true },
    { id: 'red-gate', type: 'final-gate', setpieceId: 'red-gate', requires: ['quiet-hospital'], oneShot: true }
  ];
  var ENCOUNTER_RESOLUTION_TYPES = ['fight', 'flight', 'social'];
  var SETPIECE_MAP_FIELDS = ['completed', 'completedAt', 'completions', 'flags', 'unlocks', 'cooldowns'];
  var SETPIECE_RESOURCES = ['wine', 'coin', 'charm', 'cloth'];
  var SETPIECE_SCENES = {
    'lantern-house': { start: true, hearth: true },
    'abandoned-loom': { start: true, 'weaving-room': true, 'last-shuttle': true },
    'old-checkpoint': { start: true, barricade: true, 'open-road': true },
    'night-market': { start: true, 'patrons-stall': true, 'closing-bells': true },
    'quiet-hospital': { start: true, 'sealed-ward': true, 'cold-archive': true },
    'red-gate': { start: true, 'three-locks': true, threshold: true }
  };

  function isRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.prototype.toString.call(value) !== '[object Object]') return false;
    var prototype = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) return true;
    return Object.prototype.hasOwnProperty.call(prototype, 'constructor') &&
      prototype.constructor && prototype.constructor.name === 'Object';
  }

  function deepClone(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
  }

  function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (isRecord(value)) return '{' + Object.keys(value).sort().map(function (key) {
      return JSON.stringify(key) + ':' + canonicalJson(value[key]);
    }).join(',') + '}';
    return JSON.stringify(value);
  }

  function sameData(left, right) {
    return canonicalJson(left) === canonicalJson(right);
  }

  function own(value, key) {
    return isRecord(value) && Object.prototype.hasOwnProperty.call(value, key);
  }

  function equivalentAlias(candidates, label, mergeExtensions) {
    if (!candidates.length) return undefined;
    var canonical = deepClone(candidates[0]);
    for (var index = 1; index < candidates.length; index++) {
      if (mergeExtensions) {
        copyAliasExtensions(canonical, candidates[index], {});
      } else if (!sameData(canonical, candidates[index])) {
        throw new Error('divergent Task 9 aliases: ' + label);
      }
    }
    return canonical;
  }

  function copyAliasExtensions(target, source, excluded) {
    if (!isRecord(target) || !isRecord(source)) return target;
    Object.keys(source).forEach(function (key) {
      if (excluded[key]) return;
      if (FORBIDDEN_PATH_PARTS[key]) throw new Error('unsafe Task 9 alias extension');
      if (!own(target, key)) target[key] = deepClone(source[key]);
      else if (!sameData(target[key], source[key])) {
        throw new Error('divergent Task 9 alias extension: ' + key);
      }
    });
    return target;
  }

  function runtimeService(globalName, modulePath) {
    if (root && root[globalName]) return root[globalName];
    if (typeof globalThis !== 'undefined' && globalThis[globalName]) {
      return globalThis[globalName];
    }
    if (typeof require === 'function') {
      try { return require(modulePath); }
      catch (error) { return null; }
    }
    return null;
  }

  function encounterService() {
    return runtimeService('EncounterService', './events/encounters.js');
  }

  function combatService() {
    return runtimeService('CombatService', './combat_service.js');
  }

  function expeditionService() {
    return runtimeService('ExpeditionService', './expedition_service.js');
  }

  function setpieceService() {
    return runtimeService('SetpieceService', './events/setpieces.js');
  }

  function validateCanonicalEncounterSelection(selection, expedition, authoritativeSeed) {
    try {
      var service = encounterService();
      if (!service || typeof service.validatePersistedSelection !== 'function') {
        return ['canonical encounter validation is unavailable'];
      }
      return service.validatePersistedSelection(selection, expedition, authoritativeSeed);
    } catch (error) {
      return ['canonical encounter validation failed safely'];
    }
  }

  function validateCanonicalCombat(combat, encounter, expedition) {
    try {
      var encounters = encounterService();
      var combats = combatService();
      if (!encounters || typeof encounters.combatDefinition !== 'function' ||
          !combats || typeof combats.canonicalizePersisted !== 'function') {
        return ['canonical combat validation is unavailable'];
      }
      var definition = encounters.combatDefinition(encounter, expedition);
      if (!definition) return ['canonical combat definition is unavailable'];
      var result = combats.canonicalizePersisted(combat, definition);
      return result && Array.isArray(result.errors) ? result.errors.slice()
        : ['canonical combat validation failed safely'];
    } catch (error) {
      return ['canonical combat validation failed safely'];
    }
  }

  function canonicalEncounterReward(encounter) {
    try {
      var service = encounterService();
      if (!service || typeof service.canonicalReward !== 'function') return null;
      return service.canonicalReward(encounter);
    } catch (error) {
      return null;
    }
  }

  function previewCanonicalLoot(expedition, reward) {
    try {
      var service = expeditionService();
      if (!service || typeof service.previewLoot !== 'function') {
        return { ok: false, reason: 'capacity-validation-unavailable' };
      }
      return service.previewLoot(expedition, reward, {});
    } catch (error) {
      return { ok: false, reason: 'capacity-validation-failed-safely' };
    }
  }

  function validateSetpieceProvenance(setpieces) {
    try {
      var service = setpieceService();
      if (!service || typeof service.validateProgressionProvenance !== 'function') {
        return ['setpiece progression provenance validation is unavailable'];
      }
      return service.validateProgressionProvenance(setpieces);
    } catch (error) {
      return ['setpiece progression provenance validation failed safely'];
    }
  }

  function runtimeGlobal() {
    if (typeof globalThis !== 'undefined') return globalThis;
    if (typeof window !== 'undefined') return window;
    throw new Error('browser text codec APIs are unavailable');
  }

  function encodeBase64(value) {
    if (typeof value !== 'string') throw new TypeError('save export must be text');
    var scope = runtimeGlobal();
    if (typeof scope.TextEncoder !== 'function' || typeof scope.btoa !== 'function') {
      throw new Error('browser Base64 encoder APIs are unavailable');
    }
    var bytes = new scope.TextEncoder().encode(value);
    var binary = '';
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return scope.btoa(binary);
  }

  function decodeBase64(value) {
    if (typeof value !== 'string') throw new TypeError('save import must be text');
    var scope = runtimeGlobal();
    if (typeof scope.TextDecoder !== 'function' || typeof scope.atob !== 'function') {
      throw new Error('browser Base64 decoder APIs are unavailable');
    }
    var binary = scope.atob(value);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new scope.TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }

  function parsePath(path) {
    if (typeof path !== 'string' || path.length === 0) {
      throw new TypeError('state path must be a non-empty string');
    }
    var parts = [];
    var index = 0;
    var expectPart = true;

    function addPart(part) {
      if (!part || FORBIDDEN_PATH_PARTS[part]) {
        throw new Error('unsafe or empty state path segment');
      }
      parts.push(part);
      expectPart = false;
    }

    while (index < path.length) {
      var character = path.charAt(index);
      if (character === '.') {
        if (expectPart) throw new Error('invalid state path');
        expectPart = true;
        index++;
        continue;
      }
      if (character === '[') {
        if (expectPart && parts.length === 0) throw new Error('invalid state path');
        index++;
        var quote = path.charAt(index);
        if (quote !== '"' && quote !== "'") throw new Error('bracket paths must use quoted keys');
        index++;
        var part = '';
        var closed = false;
        while (index < path.length) {
          character = path.charAt(index++);
          if (character === '\\') {
            if (index >= path.length) throw new Error('invalid state path escape');
            part += path.charAt(index++);
          } else if (character === quote) {
            closed = true;
            break;
          } else {
            part += character;
          }
        }
        if (!closed || path.charAt(index) !== ']') throw new Error('unterminated state path key');
        index++;
        addPart(part);
        continue;
      }
      if (!expectPart) throw new Error('state path separator is missing');
      var start = index;
      while (index < path.length && path.charAt(index) !== '.' && path.charAt(index) !== '[') index++;
      addPart(path.slice(start, index));
    }
    if (expectPart || parts.length === 0) throw new Error('invalid state path');
    return parts;
  }

  function get(state, path, defaultValue) {
    var parts = parsePath(path);
    var cursor = state;
    for (var i = 0; i < parts.length; i++) {
      if (cursor === null || typeof cursor !== 'object' ||
          !Object.prototype.hasOwnProperty.call(cursor, parts[i])) return defaultValue;
      cursor = cursor[parts[i]];
    }
    return cursor;
  }

  function set(state, path, value) {
    if (!isRecord(state)) throw new TypeError('state root must be an object');
    var parts = parsePath(path);
    var cursor = state;
    for (var i = 0; i < parts.length - 1; i++) {
      var key = parts[i];
      if (!isRecord(cursor[key])) cursor[key] = {};
      cursor = cursor[key];
    }
    cursor[parts[parts.length - 1]] = value;
    return value;
  }

  function remove(state, path) {
    if (!isRecord(state)) return false;
    var parts = parsePath(path);
    var cursor = state;
    for (var i = 0; i < parts.length - 1; i++) {
      if (!isRecord(cursor[parts[i]])) return false;
      cursor = cursor[parts[i]];
    }
    var key = parts[parts.length - 1];
    if (!Object.prototype.hasOwnProperty.call(cursor, key)) return false;
    delete cursor[key];
    return true;
  }

  function update(state, path, reducer) {
    if (typeof reducer !== 'function') throw new TypeError('state reducer must be a function');
    var next = reducer(get(state, path));
    set(state, path, next);
    return next;
  }

  function createDefaultState(version) {
    var state = {
      meta: {
        schemaVersion: version || CURRENT_SCHEMA_VERSION,
        gameVersion: '1.0',
        savedAt: 0,
        migrationHistory: []
      }
    };
    for (var i = 0; i < OPTIONAL_BRANCHES.length; i++) state[OPTIONAL_BRANCHES[i]] = {};
    return state;
  }

  function canonicalizeTask9Branches(state) {
    if (!isRecord(state.world)) return state;
    var hasRootAliases = [state.encounter, state.combat, state.setpieces].some(function (branch) {
      return isRecord(branch) && !isEmptyRecord(branch);
    });
    if (isEmptyRecord(state.world)) {
      if (hasRootAliases) throw new Error('dangling Task 9 aliases: world is unavailable');
      return state;
    }

    function aliasRecord(source, key, label) {
      if (!own(source, key) || source[key] === null || source[key] === undefined) return undefined;
      if (!isRecord(source[key])) throw new Error('divergent Task 9 aliases: ' + label + ' type');
      return deepClone(source[key]);
    }

    function nullAliasesOnly(source, aliases) {
      return Object.keys(source).every(function (key) {
        return aliases[key] && (source[key] === null || source[key] === undefined);
      });
    }

    function rejectNestedAliases(candidate, aliases, label) {
      if (!isRecord(candidate)) return;
      Object.keys(aliases).forEach(function (key) {
        if (own(candidate, key)) {
          throw new Error('nested Task 9 alias in ' + label + ': ' + key);
        }
      });
    }

    var encounter = isRecord(state.encounter) ? state.encounter : {};
    var encounterAliasKeys = {
      activeEncounter: true, active: true, encounter: true,
      counter: true, nextCounter: true, selectionKey: true,
      resolution: true, resolutionMetadata: true, selectedResolution: true
    };
    var encounterWrapperKeys = { activeEncounter: true, active: true, encounter: true };
    function completeEncounterComponent(candidate) {
      rejectNestedAliases(candidate, encounterWrapperKeys, 'active encounter');
      if (own(encounter, 'counter')) {
        if (own(candidate, 'counter') && candidate.counter !== encounter.counter) {
          throw new Error('divergent Task 9 aliases: encounter counter');
        }
        candidate.counter = encounter.counter;
      }
      if (own(encounter, 'selectionKey')) {
        if (own(candidate, 'selectionKey') && candidate.selectionKey !== encounter.selectionKey) {
          throw new Error('divergent Task 9 aliases: encounter selectionKey');
        }
        candidate.selectionKey = encounter.selectionKey;
      }
      copyAliasExtensions(candidate, encounter, encounterAliasKeys);
      return candidate;
    }

    var rootEncounterCandidates = [];
    ['activeEncounter', 'active', 'encounter'].forEach(function (key) {
      var candidate = aliasRecord(encounter, key, 'active encounter');
      if (candidate !== undefined) rootEncounterCandidates.push(completeEncounterComponent(candidate));
    });
    var worldEncounter;
    if (own(state.world, 'activeEncounter')) {
      if (!isRecord(state.world.activeEncounter)) {
        throw new Error('divergent Task 9 aliases: active encounter type');
      }
      worldEncounter = deepClone(state.world.activeEncounter);
      rejectNestedAliases(worldEncounter, encounterWrapperKeys, 'active encounter');
    }
    var rootHasEncounterMetadata = own(encounter, 'counter') || own(encounter, 'nextCounter') ||
      own(encounter, 'selectionKey') || Object.keys(encounter).some(function (key) {
        return !encounterAliasKeys[key];
      });
    if (rootEncounterCandidates.length === 0 && worldEncounter !== undefined && rootHasEncounterMetadata) {
      rootEncounterCandidates.push(completeEncounterComponent(deepClone(worldEncounter)));
    }
    var rootEncounter = equivalentAlias(rootEncounterCandidates, 'active encounter', true);
    if (rootEncounter !== undefined) {
      state.world.activeEncounter = worldEncounter === undefined ? rootEncounter
        : equivalentAlias([worldEncounter, rootEncounter], 'active encounter', true);
      var rootNextCounter;
      if (own(encounter, 'nextCounter')) rootNextCounter = encounter.nextCounter;
      else if (Number.isInteger(rootEncounter.counter)) rootNextCounter = rootEncounter.counter + 1;
      if (rootNextCounter !== undefined) {
        if (worldEncounter !== undefined && own(state.world, 'encounterCounter') &&
            state.world.encounterCounter !== rootNextCounter) {
          throw new Error('divergent Task 9 aliases: encounter counter');
        }
        state.world.encounterCounter = rootNextCounter;
      }
    }

    var rootEncounterOutcomes = [];
    ['resolution', 'resolutionMetadata', 'selectedResolution'].forEach(function (key) {
      var candidate = aliasRecord(encounter, key, 'encounter outcome');
      if (candidate !== undefined) rootEncounterOutcomes.push(candidate);
    });
    var rootEncounterOutcome = equivalentAlias(rootEncounterOutcomes, 'encounter outcome', true);
    if (rootEncounterOutcome !== undefined && rootEncounter === undefined) {
      copyAliasExtensions(rootEncounterOutcome, encounter, encounterAliasKeys);
    }
    if (rootEncounterOutcome !== undefined) {
      if (own(state.world, 'lastEncounterOutcome') && !isRecord(state.world.lastEncounterOutcome)) {
        throw new Error('divergent Task 9 aliases: encounter outcome type');
      }
      state.world.lastEncounterOutcome = isRecord(state.world.lastEncounterOutcome)
        ? equivalentAlias([state.world.lastEncounterOutcome, rootEncounterOutcome], 'encounter outcome', true)
        : rootEncounterOutcome;
    }
    if (!isEmptyRecord(encounter)) {
      if (rootEncounter === undefined &&
          (own(encounter, 'counter') || own(encounter, 'nextCounter') || own(encounter, 'selectionKey'))) {
        throw new Error('dangling Task 9 aliases: encounter metadata');
      }
      if (rootEncounter === undefined && rootEncounterOutcome === undefined &&
          !nullAliasesOnly(encounter, encounterAliasKeys)) {
        throw new Error('dangling Task 9 aliases: encounter');
      }
      state.encounter = {};
    }

    var combat = isRecord(state.combat) ? state.combat : {};
    var combatAliasKeys = {
      activeCombat: true, active: true, pendingLoot: true,
      combatResolution: true, resolutionMetadata: true
    };
    var rootCombatCandidates = [];
    ['activeCombat', 'active'].forEach(function (key) {
      var candidate = aliasRecord(combat, key, 'active combat');
      if (candidate === undefined) return;
      rejectNestedAliases(candidate, combatAliasKeys, 'active combat');
      copyAliasExtensions(candidate, combat, combatAliasKeys);
      rootCombatCandidates.push(candidate);
    });
    if (own(combat, 'phase')) {
      var directCombat = {};
      Object.keys(combat).forEach(function (key) {
        if (!combatAliasKeys[key]) directCombat[key] = deepClone(combat[key]);
      });
      rootCombatCandidates.push(directCombat);
    }
    var worldCombat;
    if (own(state.world, 'activeCombat')) {
      if (!isRecord(state.world.activeCombat)) {
        throw new Error('divergent Task 9 aliases: active combat type');
      }
      worldCombat = deepClone(state.world.activeCombat);
      rejectNestedAliases(worldCombat, combatAliasKeys, 'active combat');
    }
    var rootHasCombatComponentData = Object.keys(combat).some(function (key) {
      return !combatAliasKeys[key];
    });
    if (rootCombatCandidates.length === 0 && worldCombat !== undefined && rootHasCombatComponentData) {
      var extendedWorldCombat = deepClone(worldCombat);
      copyAliasExtensions(extendedWorldCombat, combat, combatAliasKeys);
      rootCombatCandidates.push(extendedWorldCombat);
    }
    var rootCombat = equivalentAlias(rootCombatCandidates, 'active combat', true);
    if (rootCombat !== undefined) {
      state.world.activeCombat = worldCombat === undefined ? rootCombat
        : equivalentAlias([worldCombat, rootCombat], 'active combat', true);
    }

    var rootPendingLoot = aliasRecord(combat, 'pendingLoot', 'pending loot');
    if (rootPendingLoot !== undefined) {
      if (own(state.world, 'pendingLoot') && !isRecord(state.world.pendingLoot)) {
        throw new Error('divergent Task 9 aliases: pending loot type');
      }
      state.world.pendingLoot = isRecord(state.world.pendingLoot)
        ? equivalentAlias([state.world.pendingLoot, rootPendingLoot], 'pending loot')
        : rootPendingLoot;
    }

    var rootCombatResolutions = [];
    ['combatResolution', 'resolutionMetadata'].forEach(function (key) {
      var candidate = aliasRecord(combat, key, 'combat resolution');
      if (candidate !== undefined) rootCombatResolutions.push(candidate);
    });
    var rootCombatResolution = equivalentAlias(rootCombatResolutions, 'combat resolution', true);
    if (rootCombatResolution !== undefined && rootCombat === undefined && rootHasCombatComponentData) {
      copyAliasExtensions(rootCombatResolution, combat, combatAliasKeys);
    }
    if (rootCombatResolution !== undefined) {
      if (own(state.world, 'combatResolution') && !isRecord(state.world.combatResolution)) {
        throw new Error('divergent Task 9 aliases: combat resolution type');
      }
      state.world.combatResolution = isRecord(state.world.combatResolution)
        ? equivalentAlias([state.world.combatResolution, rootCombatResolution], 'combat resolution', true)
        : rootCombatResolution;
    }
    if (state.world.combatResolution === undefined && isRecord(state.world.activeCombat)) {
      state.world.combatResolution = {
        encounterId: state.world.activeCombat.encounterId,
        rewardStatus: state.world.activeCombat.phase === 'VICTORY' && isRecord(state.world.pendingLoot)
          ? 'capacity-exceeded' : 'unresolved'
      };
    }
    if (!isEmptyRecord(combat)) {
      if (rootCombat === undefined && rootPendingLoot === undefined && rootCombatResolution === undefined &&
          !nullAliasesOnly(combat, combatAliasKeys)) {
        throw new Error('dangling Task 9 aliases: combat');
      }
      state.combat = {};
    }

    if (isRecord(state.setpieces) && !isEmptyRecord(state.setpieces)) {
      if (own(state.world, 'setpieces') && !isRecord(state.world.setpieces)) {
        throw new Error('divergent Task 9 aliases: setpieces type');
      }
      if (isRecord(state.world.setpieces) && !isEmptyRecord(state.world.setpieces)) {
        state.world.setpieces = equivalentAlias(
          [state.world.setpieces, state.setpieces], 'setpieces', true
        );
      } else state.world.setpieces = deepClone(state.setpieces);
      state.setpieces = {};
    }
    return state;
  }

  function applyDefaults(state, version) {
    if (!isRecord(state)) throw new TypeError('save state must be an object');
    var targetVersion = version || CURRENT_SCHEMA_VERSION;
    var defaults = createDefaultState(targetVersion);
    if (!isRecord(state.meta)) state.meta = {};
    var metaKeys = Object.keys(defaults.meta);
    for (var i = 0; i < metaKeys.length; i++) {
      var metaKey = metaKeys[i];
      if (state.meta[metaKey] === undefined) state.meta[metaKey] = deepClone(defaults.meta[metaKey]);
    }
    for (var j = 0; j < OPTIONAL_BRANCHES.length; j++) {
      var branch = OPTIONAL_BRANCHES[j];
      if (state[branch] === undefined) state[branch] = {};
    }
    if (targetVersion >= 3) canonicalizeTask9Branches(state);
    return state;
  }

  function isEmptyRecord(value) {
    return isRecord(value) && Object.keys(value).length === 0;
  }

  function coordinateKey(point) {
    return point.x + ',' + point.y;
  }

  function validCoordinate(point) {
    return isRecord(point) && Number.isInteger(point.x) && Number.isInteger(point.y) &&
      point.x >= 0 && point.y >= 0 && point.x < WORLD_SIZE && point.y < WORLD_SIZE;
  }

  function passable(world, point) {
    return validCoordinate(point) && Array.isArray(world.rows) && typeof world.rows[point.y] === 'string' &&
      world.rows[point.y].charAt(point.x) !== '#';
  }

  function finiteNonNegative(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  }

  function nonEmptyText(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 256;
  }

  function validStateId(value) {
    return typeof value === 'string' && /^[a-z][a-z0-9-]*$/.test(value);
  }

  function validItemId(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 128 &&
      !FORBIDDEN_PATH_PARTS[value];
  }

  function validateNonNegativeIntegerMap(value, path, errors) {
    if (!isRecord(value)) {
      errors.push(path + ' must be an object map');
      return;
    }
    Object.keys(value).forEach(function (id) {
      if (!id || !Number.isInteger(value[id]) || value[id] < 0) {
        errors.push(path + '.' + id + ' must be a non-negative integer');
      }
    });
  }

  function integerMapsEqual(left, right) {
    if (!isRecord(left) || !isRecord(right)) return false;
    var leftKeys = Object.keys(left).sort();
    var rightKeys = Object.keys(right).sort();
    if (leftKeys.length !== rightKeys.length) return false;
    for (var index = 0; index < leftKeys.length; index++) {
      var key = leftKeys[index];
      if (key !== rightKeys[index] || left[key] !== right[key]) return false;
    }
    return true;
  }

  function validateEncounter(encounter) {
    var errors = [];
    if (!isRecord(encounter)) return ['encounter must be an object'];
    if (isEmptyRecord(encounter)) return errors;

    ['counter', 'nextCounter'].forEach(function (field) {
      if (encounter[field] !== undefined && (!Number.isInteger(encounter[field]) || encounter[field] < 0)) {
        errors.push('encounter.' + field + ' must be a non-negative integer');
      }
    });
    var hasCounter = encounter.counter !== undefined || encounter.nextCounter !== undefined;
    var activeField = Object.prototype.hasOwnProperty.call(encounter, 'encounter') ? 'encounter'
      : Object.prototype.hasOwnProperty.call(encounter, 'active') ? 'active'
        : Object.prototype.hasOwnProperty.call(encounter, 'activeEncounter') ? 'activeEncounter' : null;
    var active = activeField ? encounter[activeField] : null;
    if (activeField && active !== null && !isRecord(active)) {
      errors.push('encounter.' + activeField + ' must be null or an object');
    } else if (isRecord(active)) {
      if (!nonEmptyText(active.id || active.encounterId)) {
        errors.push('encounter.' + activeField + ' requires an encounter id');
      }
      if ([1, 2, 3].indexOf(active.tier) < 0) {
        errors.push('encounter.' + activeField + '.tier must be 1, 2, or 3');
      }
      ['scopes', 'biomes', 'triggers'].forEach(function (field) {
        if (!Array.isArray(active[field]) || active[field].length === 0 ||
            active[field].some(function (value) { return !nonEmptyText(value); })) {
          errors.push('encounter.' + activeField + '.' + field + ' must be a non-empty text array');
        }
      });
      ['scope', 'biome', 'selectionKey', 'triggerId'].forEach(function (field) {
        if (active[field] !== undefined && !nonEmptyText(active[field])) {
          errors.push('encounter.' + activeField + '.' + field + ' must be non-empty text');
        }
      });
      if (nonEmptyText(active.scope) && Array.isArray(active.scopes) && active.scopes.indexOf(active.scope) < 0) {
        errors.push('encounter.' + activeField + '.scope must be supported by the encounter definition');
      }
      if (nonEmptyText(active.biome) && Array.isArray(active.biomes) && active.biomes.indexOf(active.biome) < 0) {
        errors.push('encounter.' + activeField + '.biome must be supported by the encounter definition');
      }
      if (nonEmptyText(active.triggerId) && Array.isArray(active.triggers) &&
          active.triggers.indexOf(active.triggerId) < 0) {
        errors.push('encounter.' + activeField + '.triggerId must be supported by the encounter definition');
      }
      if (!Array.isArray(active.resolutions) || active.resolutions.length !== 3) {
        errors.push('encounter.' + activeField + '.resolutions must contain fight, flight, and social');
      } else {
        var resolutionTypes = {};
        active.resolutions.forEach(function (resolution, index) {
          if (!isRecord(resolution) || !nonEmptyText(resolution.id) ||
              ENCOUNTER_RESOLUTION_TYPES.indexOf(resolution.type) < 0) {
            errors.push('encounter.' + activeField + '.resolutions.' + index + ' is invalid');
            return;
          }
          resolutionTypes[resolution.type] = (resolutionTypes[resolution.type] || 0) + 1;
          if (!isRecord(resolution.eligibility) || !nonEmptyText(resolution.eligibility.description) ||
              !Array.isArray(resolution.eligibility.rules) || resolution.eligibility.rules.length === 0) {
            errors.push('encounter.' + activeField + '.resolutions.' + index + '.eligibility is invalid');
          } else resolution.eligibility.rules.forEach(function (rule, ruleIndex) {
            var label = 'encounter.' + activeField + '.resolutions.' + index + '.eligibility.rules.' + ruleIndex;
            if (!isRecord(rule) || ['expedition-status', 'health-at-least', 'status-absent', 'inventory-at-least'].indexOf(rule.kind) < 0) {
              errors.push(label + ' is invalid');
            } else if (rule.kind === 'expedition-status' && rule.equals !== 'active') {
              errors.push(label + ' must require an active expedition');
            } else if (rule.kind === 'health-at-least' && (!Number.isInteger(rule.value) || rule.value <= 0)) {
              errors.push(label + ' must require positive health');
            } else if (rule.kind === 'status-absent' && !nonEmptyText(rule.value)) {
              errors.push(label + ' must name a status');
            } else if (rule.kind === 'inventory-at-least' &&
                (SETPIECE_RESOURCES.indexOf(rule.resource) < 0 || !Number.isInteger(rule.quantity) || rule.quantity <= 0)) {
              errors.push(label + ' must require a known positive resource quantity');
            }
          });
          var costsValid = Array.isArray(resolution.costs) && !resolution.costs.some(function (cost) {
            return !isRecord(cost) || SETPIECE_RESOURCES.indexOf(cost.resource) < 0 ||
              !Number.isInteger(cost.quantity) || cost.quantity <= 0;
          });
          if (!costsValid || !isRecord(resolution.consequence)) {
            errors.push('encounter.' + activeField + '.resolutions.' + index + ' metadata is invalid');
          } else {
            var rules = isRecord(resolution.eligibility) && Array.isArray(resolution.eligibility.rules)
              ? resolution.eligibility.rules : [];
            var seenCostResources = {};
            resolution.costs.forEach(function (cost) {
              if (seenCostResources[cost.resource]) {
                errors.push('encounter.' + activeField + '.resolutions.' + index +
                  ' costs must contain each resource at most once');
              }
              seenCostResources[cost.resource] = true;
              var matchesAffordabilityRule = rules.some(function (rule) {
                return isRecord(rule) && rule.kind === 'inventory-at-least' &&
                  rule.resource === cost.resource && rule.quantity === cost.quantity;
              });
              if (!matchesAffordabilityRule) {
                errors.push('encounter.' + activeField + '.resolutions.' + index +
                  ' cost requires an exact inventory eligibility rule');
              }
            });
          }
          if (resolution.eligible !== undefined && typeof resolution.eligible !== 'boolean') {
            errors.push('encounter.' + activeField + '.resolutions.' + index + '.eligible must be boolean');
          }
        });
        ENCOUNTER_RESOLUTION_TYPES.forEach(function (type) {
          if (resolutionTypes[type] !== 1) errors.push('encounter active resolutions require exactly one ' + type);
        });
      }
      if (!hasCounter) errors.push('encounter counter metadata is required while an encounter is active');
      if (encounter.counter !== undefined && encounter.nextCounter !== undefined &&
          encounter.nextCounter !== encounter.counter + 1) {
        errors.push('encounter.nextCounter must advance counter exactly once');
      }
      if (encounter.selectionKey !== undefined && !nonEmptyText(encounter.selectionKey)) {
        errors.push('encounter.selectionKey must be non-empty text');
      }
    }

    ['resolution', 'resolutionMetadata', 'selectedResolution'].forEach(function (field) {
      if (encounter[field] === undefined || encounter[field] === null) return;
      var resolution = encounter[field];
      if (!isRecord(resolution)) {
        errors.push('encounter.' + field + ' must be null or an object');
        return;
      }
      var hasIdentity = nonEmptyText(resolution.id) || nonEmptyText(resolution.resolutionId) ||
        ENCOUNTER_RESOLUTION_TYPES.indexOf(resolution.type) >= 0 || nonEmptyText(resolution.status) ||
        nonEmptyText(resolution.outcome);
      if (!hasIdentity) errors.push('encounter.' + field + ' requires resolution metadata');
      if (resolution.type !== undefined && ENCOUNTER_RESOLUTION_TYPES.indexOf(resolution.type) < 0) {
        errors.push('encounter.' + field + '.type is invalid');
      }
      if (resolution.resolvedAt !== undefined && resolution.resolvedAt !== null &&
          !finiteNonNegative(resolution.resolvedAt)) {
        errors.push('encounter.' + field + '.resolvedAt must be null or a non-negative timestamp');
      }
      if (resolution.applied !== undefined && typeof resolution.applied !== 'boolean') {
        errors.push('encounter.' + field + '.applied must be boolean');
      }
    });
    return errors;
  }

  function validateCombat(combat) {
    try {
      if (!isRecord(combat)) return ['combat must be an object'];
      if (isEmptyRecord(combat)) return [];
      var service = combatService();
      if (!service || typeof service.validate !== 'function') {
        return ['combat intrinsic validation is unavailable'];
      }
      return service.validate(combat);
    } catch (error) {
      return ['combat intrinsic validation failed safely'];
    }
  }



  function validateSetpieces(setpieces, stores) {
    var errors = [];
    if (!isRecord(setpieces)) return ['setpieces must be an object'];
    if (isEmptyRecord(setpieces)) return errors;
    errors = errors.concat(validateSetpieceProvenance(setpieces));
    SETPIECE_MAP_FIELDS.forEach(function (field) {
      if (!isRecord(setpieces[field])) errors.push('setpieces.' + field + ' must be an object map');
    });
    if (isRecord(setpieces.completed)) Object.keys(setpieces.completed).forEach(function (id) {
      if (!validStateId(id) || typeof setpieces.completed[id] !== 'boolean') {
        errors.push('setpieces.completed.' + id + ' must be boolean');
      }
    });
    ['flags', 'unlocks'].forEach(function (field) {
      if (isRecord(setpieces[field])) Object.keys(setpieces[field]).forEach(function (id) {
        if (!validStateId(id) || typeof setpieces[field][id] !== 'boolean') {
          errors.push('setpieces.' + field + '.' + id + ' must be boolean');
        }
      });
    });
    if (isRecord(setpieces.completedAt)) Object.keys(setpieces.completedAt).forEach(function (id) {
      if (!validStateId(id) || !finiteNonNegative(setpieces.completedAt[id])) {
        errors.push('setpieces.completedAt.' + id + ' must be a non-negative timestamp');
      }
    });
    if (isRecord(setpieces.completions)) Object.keys(setpieces.completions).forEach(function (id) {
      var completion = setpieces.completions[id];
      if (!validStateId(id) || !isRecord(completion) || !Number.isInteger(completion.count) || completion.count <= 0 ||
          !finiteNonNegative(completion.lastCompletedAt)) {
        errors.push('setpieces.completions.' + id + ' is invalid');
      }
    });
    if (isRecord(setpieces.cooldowns)) Object.keys(setpieces.cooldowns).forEach(function (id) {
      if (!validStateId(id) || !Number.isInteger(setpieces.cooldowns[id]) || setpieces.cooldowns[id] < 0) {
        errors.push('setpieces.cooldowns.' + id + ' must be a non-negative integer timestamp');
      }
    });
    if (setpieces.safeReturnPoint !== null && !validStateId(setpieces.safeReturnPoint)) {
      errors.push('setpieces.safeReturnPoint must be null or a landmark id');
    }
    if (setpieces.active !== null) {
      if (!isRecord(setpieces.active) || !validStateId(setpieces.active.setpieceId) ||
          !validStateId(setpieces.active.landmarkId) || !validStateId(setpieces.active.sceneId) ||
          setpieces.active.landmarkId !== setpieces.active.setpieceId ||
          !SETPIECE_SCENES[setpieces.active.setpieceId] ||
          !SETPIECE_SCENES[setpieces.active.setpieceId][setpieces.active.sceneId]) {
        errors.push('setpieces.active must identify one registered setpiece scene');
      }
    }
    if (isRecord(stores)) SETPIECE_RESOURCES.forEach(function (resource) {
      if (stores[resource] !== undefined && (!Number.isInteger(stores[resource]) || stores[resource] < 0)) {
        errors.push('stores.' + resource + ' must be a non-negative integer');
      }
    });
    return errors;
  }

  function validateTask9World(world, expedition) {
    var errors = [];
    if (!isRecord(world) || isEmptyRecord(world)) return errors;
    if (world.activeEncounter !== undefined) {
      var encounterCounter = isRecord(world.activeEncounter)
        ? world.activeEncounter.counter : undefined;
      if (isRecord(world.activeEncounter) &&
          (!Number.isInteger(encounterCounter) || encounterCounter < 0)) {
        errors.push('world.activeEncounter.counter must be a non-negative integer');
      }
      var persistedSelection = {
        counter: encounterCounter,
        nextCounter: world.encounterCounter,
        activeEncounter: world.activeEncounter
      };
      errors = errors.concat(validateEncounter(persistedSelection)
        .map(function (error) { return 'world.' + error; }));
      if (isRecord(world.activeEncounter)) {
        errors = errors.concat(validateCanonicalEncounterSelection(
          persistedSelection, expedition, world.seed
        ).map(function (error) { return 'world.activeEncounter ' + error; }));
      }
    }
    if (world.lastEncounterOutcome !== undefined) {
      errors = errors.concat(validateEncounter({ resolution: world.lastEncounterOutcome })
        .map(function (error) { return 'world.lastEncounterOutcome ' + error; }));
    }
    if (world.activeCombat !== undefined) {
      errors = errors.concat(validateCombat(world.activeCombat).map(function (error) { return 'world.' + error; }));
      if (isRecord(world.activeCombat)) {
        var combatEncounter = isRecord(world.activeEncounter) ? world.activeEncounter : null;
        var encounterId = combatEncounter && (combatEncounter.id || combatEncounter.encounterId);
        if (!combatEncounter) {
          errors.push('world.activeCombat requires an active encounter');
        } else if (world.activeCombat.encounterId !== encounterId) {
          errors.push('world.activeCombat.encounterId must match world.activeEncounter');
        } else {
          errors = errors.concat(validateCanonicalCombat(
            world.activeCombat, combatEncounter, expedition
          ).map(function (error) { return 'world.activeCombat ' + error; }));
        }
        if (['ACTIVE', 'VICTORY'].indexOf(world.activeCombat.phase) < 0) {
          errors.push('world.activeCombat may persist only ACTIVE or pending-loot VICTORY phases');
        }
        if (!isRecord(expedition) || !isRecord(expedition.inventory)) {
          errors.push('world.activeCombat requires a valid expedition');
        } else {
          if (!integerMapsEqual(world.activeCombat.supplies, expedition.inventory)) {
            errors.push('world.activeCombat.supplies must match expedition.inventory');
          }
          if (world.activeCombat.playerHp !== expedition.health ||
              world.activeCombat.playerMaxHp !== expedition.maxHealth) {
            errors.push('world.activeCombat health must match expedition health');
          }
        }
        if (isRecord(world.combatResolution) &&
            world.combatResolution.encounterId !== world.activeCombat.encounterId) {
          errors.push('world.combatResolution.encounterId must match world.activeCombat');
        }
        if (world.activeCombat.phase === 'ACTIVE') {
          if (world.pendingLoot !== undefined) errors.push('world.pendingLoot is invalid during ACTIVE combat');
          if (!isRecord(world.combatResolution) || world.combatResolution.rewardStatus !== 'unresolved') {
            errors.push('world ACTIVE combat requires unresolved reward metadata');
          }
        }
        if (world.activeCombat.phase === 'VICTORY') {
          if (!isRecord(world.pendingLoot)) errors.push('world VICTORY combat requires pending loot');
          if (!isRecord(world.combatResolution) || world.combatResolution.rewardStatus !== 'capacity-exceeded') {
            errors.push('world VICTORY combat requires capacity-exceeded reward metadata');
          }
        }
      }
    }
    if (world.pendingLoot !== undefined) {
      validateNonNegativeIntegerMap(world.pendingLoot, 'world.pendingLoot', errors);
      if (!isRecord(world.activeEncounter) || !isRecord(world.activeCombat) ||
          world.activeCombat.phase !== 'VICTORY') {
        errors.push('world.pendingLoot requires an encounter and VICTORY combat state');
      }
      if (!isRecord(world.combatResolution) || world.combatResolution.rewardStatus !== 'capacity-exceeded') {
        errors.push('world.pendingLoot requires capacity-exceeded reward metadata');
      }
      if (!isRecord(world.activeCombat) ||
          !integerMapsEqual(world.pendingLoot, world.activeCombat.awardedReward)) {
        errors.push('world.pendingLoot must match the awarded combat reward exactly');
      }
      var canonicalReward = canonicalEncounterReward(world.activeEncounter);
      if (!isRecord(canonicalReward)) {
        errors.push('world.pendingLoot requires an available canonical encounter reward');
      } else {
        if (!integerMapsEqual(world.pendingLoot, canonicalReward) ||
            !isRecord(world.activeCombat) ||
            !integerMapsEqual(world.activeCombat.reward, canonicalReward) ||
            !integerMapsEqual(world.activeCombat.awardedReward, canonicalReward)) {
          errors.push('world.pendingLoot, combat reward, and awarded reward must equal the canonical encounter reward');
        }
        var capacityPreview = previewCanonicalLoot(expedition, canonicalReward);
        if (!capacityPreview || capacityPreview.ok || capacityPreview.reason !== 'capacity-exceeded' ||
            !(capacityPreview.requiredFreeWeight > 0)) {
          errors.push('world.pendingLoot requires a canonical reward that truly exceeds expedition capacity');
        }
      }
    }
    if (world.combatResolution !== undefined) {
      if (!isRecord(world.combatResolution) || !nonEmptyText(world.combatResolution.encounterId) ||
          ['unresolved', 'capacity-exceeded', 'applied', 'abandoned', 'defeat'].indexOf(world.combatResolution.rewardStatus) < 0) {
        errors.push('world.combatResolution is invalid');
      }
    }
    if (world.setpieces !== undefined) {
      errors = errors.concat(validateSetpieces(
        world.setpieces,
        isRecord(expedition) && isRecord(expedition.inventory) ? expedition.inventory : {}
      ).map(function (error) { return 'world.' + error; }));
      if (isRecord(world.setpieces) && isRecord(world.setpieces.active)) {
        var activeSetpiece = world.setpieces.active;
        var setpieceLandmark = isRecord(world.landmarks) ? world.landmarks[activeSetpiece.landmarkId] : null;
        var prerequisitesCleared = setpieceLandmark && Array.isArray(setpieceLandmark.requires) &&
          Array.isArray(world.clearedLandmarks) && setpieceLandmark.requires.every(function (id) {
            return world.clearedLandmarks.indexOf(id) >= 0;
          });
        if (!setpieceLandmark || activeSetpiece.setpieceId !== setpieceLandmark.setpieceId ||
            setpieceLandmark.status !== 'in-progress' || !isRecord(world.position) ||
            !isRecord(setpieceLandmark.coordinate) ||
            world.position.x !== setpieceLandmark.coordinate.x ||
            world.position.y !== setpieceLandmark.coordinate.y || !prerequisitesCleared) {
          errors.push('world.setpieces.active must match an in-progress landmark at the current position with cleared prerequisites');
        }
        if (activeSetpiece.setpieceId === 'red-gate') {
          var quietHospitalCompletion = isRecord(world.setpieces.completed) &&
            world.setpieces.completed['quiet-hospital'] === true;
          var quietHospitalCount = isRecord(world.setpieces.completions) &&
            isRecord(world.setpieces.completions['quiet-hospital'])
            ? world.setpieces.completions['quiet-hospital'].count : 0;
          if (!quietHospitalCompletion && !(quietHospitalCount > 0) ||
              !isRecord(world.setpieces.flags) ||
              world.setpieces.flags['sickness-revealed'] !== true ||
              !isRecord(world.setpieces.unlocks) ||
              world.setpieces.unlocks['red-gate'] !== true) {
            errors.push('world Red Gate entry requires Quiet Hospital completion, sickness-revealed, and red-gate unlock provenance');
          }
        }
      }
      if (isRecord(world.setpieces)) {
        var completionEvidenceIds = [];
        function addCompletionEvidenceId(id) {
          if (completionEvidenceIds.indexOf(id) < 0) completionEvidenceIds.push(id);
        }
        if (isRecord(world.setpieces.completed)) {
          Object.keys(world.setpieces.completed).forEach(function (id) {
            if (world.setpieces.completed[id] === true) addCompletionEvidenceId(id);
          });
        }
        if (isRecord(world.setpieces.completions)) {
          Object.keys(world.setpieces.completions).forEach(addCompletionEvidenceId);
        }
        if (isRecord(world.setpieces.completedAt)) {
          Object.keys(world.setpieces.completedAt).forEach(addCompletionEvidenceId);
        }
        LANDMARK_DEFINITIONS.forEach(function (definition) {
          if (definition.oneShot) return;
          var setpieceId = definition.setpieceId;
          var landmark = isRecord(world.landmarks) ? world.landmarks[definition.id] : null;
          var cleared = Array.isArray(world.clearedLandmarks) ? world.clearedLandmarks : [];
          var completionMap = world.setpieces.completions;
          var completedAtMap = world.setpieces.completedAt;
          var completedMap = world.setpieces.completed;
          var cooldownMap = world.setpieces.cooldowns;
          var hasCompletion = isRecord(completionMap) &&
            Object.prototype.hasOwnProperty.call(completionMap, setpieceId);
          var hasCompletedAt = isRecord(completedAtMap) &&
            Object.prototype.hasOwnProperty.call(completedAtMap, setpieceId);
          var hasCooldown = isRecord(cooldownMap) &&
            Object.prototype.hasOwnProperty.call(cooldownMap, setpieceId);
          var hasCompletedFlag = isRecord(completedMap) && completedMap[setpieceId] === true;
          var activeReplay = cleared.indexOf(definition.id) >= 0 &&
            isRecord(landmark) && landmark.status === 'in-progress' &&
            isRecord(world.setpieces.active) &&
            world.setpieces.active.landmarkId === definition.id &&
            world.setpieces.active.setpieceId === setpieceId;
          var completion = hasCompletion ? completionMap[setpieceId] : null;
          var legacyKeys = isRecord(completion) ? Object.keys(completion).sort() : [];
          var exactLegacyCompletion = hasCompletion && isRecord(completion) &&
            legacyKeys.length === 2 && legacyKeys[0] === 'count' &&
            legacyKeys[1] === 'lastCompletedAt' && completion.count === 1 &&
            completion.lastCompletedAt === 0 && !hasCompletedAt &&
            !hasCompletedFlag && !hasCooldown;

          if (hasCompletedFlag) {
            errors.push('world.setpieces repeatable completion must not use the one-shot completed flag: ' + setpieceId);
          }
          if (activeReplay) {
            if (hasCooldown) {
              errors.push('world.setpieces active repeatable replay must not retain a cooldown: ' + setpieceId);
            }
            if ((hasCompletion || hasCompletedAt || hasCooldown || hasCompletedFlag) &&
                !exactLegacyCompletion) {
              if (!hasCompletion || !hasCompletedAt || !isRecord(completion)) {
                errors.push('world.setpieces active repeatable replay completion evidence is incomplete: ' + setpieceId);
              } else if (completedAtMap[setpieceId] !== completion.lastCompletedAt) {
                errors.push('world.setpieces active repeatable replay completion evidence is inconsistent: ' + setpieceId);
              }
            }
            return;
          }
          if ((hasCompletion || hasCompletedAt || hasCooldown || hasCompletedFlag) &&
              !exactLegacyCompletion) {
            if (!hasCompletion || !hasCompletedAt || !hasCooldown || !isRecord(completion)) {
              errors.push('world.setpieces modern repeatable completion evidence is incomplete: ' + setpieceId);
            } else if (completedAtMap[setpieceId] !== completion.lastCompletedAt ||
                cooldownMap[setpieceId] !== completion.lastCompletedAt + definition.cooldownMs) {
              errors.push('world.setpieces repeatable completion cooldown is inconsistent: ' + setpieceId);
            }
          }
        });
        completionEvidenceIds.forEach(function (setpieceId) {
          var definition = null;
          for (var index = 0; index < LANDMARK_DEFINITIONS.length; index++) {
            if (LANDMARK_DEFINITIONS[index].setpieceId === setpieceId) {
              definition = LANDMARK_DEFINITIONS[index];
              break;
            }
          }
          if (!definition) {
            errors.push('world.setpieces completion evidence must identify a registered setpiece and landmark: ' + setpieceId);
            return;
          }
          var landmark = isRecord(world.landmarks) ? world.landmarks[definition.id] : null;
          if (!isRecord(landmark) || landmark.id !== definition.id || landmark.setpieceId !== definition.setpieceId) {
            errors.push('world.setpieces completion evidence must match its registered landmark: ' + setpieceId);
            return;
          }
          var cleared = Array.isArray(world.clearedLandmarks) ? world.clearedLandmarks : [];
          var activeReplay = !definition.oneShot && landmark.status === 'in-progress' &&
            isRecord(world.setpieces.active) &&
            world.setpieces.active.landmarkId === definition.id &&
            world.setpieces.active.setpieceId === definition.setpieceId;
          if (cleared.indexOf(definition.id) < 0 ||
              (landmark.status !== 'cleared' && !activeReplay)) {
            errors.push('world.setpieces completion evidence requires a compatible cleared landmark: ' + setpieceId);
          }
          if (!Array.isArray(landmark.requires) || !landmark.requires.every(function (requiredId) {
            return cleared.indexOf(requiredId) >= 0;
          })) {
            errors.push('world.setpieces completion evidence requires cleared landmark prerequisites: ' + setpieceId);
          }
        });
      }
    }
    var clearedForTask9 = Array.isArray(world.clearedLandmarks) ? world.clearedLandmarks : [];
    if (clearedForTask9.indexOf('abandoned-loom') >= 0) {
      var loomSetpieces = isRecord(world.setpieces) ? world.setpieces : null;
      var loomCompletion = loomSetpieces && isRecord(loomSetpieces.completions)
        ? loomSetpieces.completions['abandoned-loom'] : null;
      if (!isRecord(loomCompletion) || !Number.isInteger(loomCompletion.count) ||
          loomCompletion.count <= 0 || !finiteNonNegative(loomCompletion.lastCompletedAt)) {
        errors.push('world cleared Abandoned Loom requires recoverable completion evidence');
      }
    }
    if (clearedForTask9.indexOf('red-gate') >= 0) {
      var redGateSetpieces = isRecord(world.setpieces) ? world.setpieces : null;
      var redGateCompletion = redGateSetpieces && isRecord(redGateSetpieces.completions)
        ? redGateSetpieces.completions['red-gate'] : null;
      var redGateCompletedAt = redGateSetpieces && isRecord(redGateSetpieces.completedAt)
        ? redGateSetpieces.completedAt['red-gate'] : undefined;
      var redGateCompletionCoherent = isRecord(redGateCompletion) &&
        Number.isInteger(redGateCompletion.count) && redGateCompletion.count > 0 &&
        finiteNonNegative(redGateCompletion.lastCompletedAt) &&
        finiteNonNegative(redGateCompletedAt) &&
        redGateCompletedAt === redGateCompletion.lastCompletedAt &&
        isRecord(redGateSetpieces.completed) && redGateSetpieces.completed['red-gate'] === true;
      var redGateProvenanceCoherent = redGateSetpieces &&
        isRecord(redGateSetpieces.flags) &&
        redGateSetpieces.flags['sickness-revealed'] === true &&
        redGateSetpieces.flags['red-gate-reached'] === true &&
        isRecord(redGateSetpieces.unlocks) &&
        redGateSetpieces.unlocks['red-gate'] === true &&
        redGateSetpieces.unlocks['final-arc-introduction'] === true;
      if (!redGateCompletionCoherent || !redGateProvenanceCoherent) {
        errors.push('world cleared Red Gate requires coherent completion and final-arc provenance');
      }
    }

    if (world.pendingLandmarkId !== undefined && world.pendingLandmarkId !== null &&
        world.pendingLandmarkId !== 'old-checkpoint') {
      errors.push('world.pendingLandmarkId must identify the hostile landmark');
    }
    if (world.pendingLandmarkId && !isRecord(world.activeEncounter)) {
      errors.push('world.pendingLandmarkId requires an active encounter');
    }
    if (world.pendingLandmarkId && isRecord(world.activeEncounter)) {
      var pendingLandmark = isRecord(world.landmarks) ? world.landmarks[world.pendingLandmarkId] : null;
      if (!pendingLandmark || pendingLandmark.type !== 'hostile' || pendingLandmark.status !== 'in-progress' ||
          world.activeEncounter.scope !== 'landmark' ||
          world.activeEncounter.triggerId !== 'accepted-hostile-landmark' ||
          !Array.isArray(world.activeEncounter.triggers) ||
          world.activeEncounter.triggers.indexOf('accepted-hostile-landmark') < 0 ||
          !Array.isArray(world.activeEncounter.scopes) || world.activeEncounter.scopes.indexOf('landmark') < 0 ||
          !isRecord(world.position) || !isRecord(pendingLandmark.coordinate) ||
          world.position.x !== pendingLandmark.coordinate.x || world.position.y !== pendingLandmark.coordinate.y) {
        errors.push('world.pendingLandmarkId must retain hostile landmark encounter provenance');
      }
    }
    if (world.hostileLandmarkEncounters !== undefined) {
      if (!isRecord(world.hostileLandmarkEncounters)) {
        errors.push('world.hostileLandmarkEncounters must be an object map');
      } else Object.keys(world.hostileLandmarkEncounters).forEach(function (id) {
        if (id !== 'old-checkpoint' || typeof world.hostileLandmarkEncounters[id] !== 'boolean') {
          errors.push('world.hostileLandmarkEncounters contains an invalid entry');
        }
      });
    }

    var hasEncounter = isRecord(world.activeEncounter);
    var hasCombat = isRecord(world.activeCombat);
    var hasPendingLoot = isRecord(world.pendingLoot);
    var hasActiveSetpiece = isRecord(world.setpieces) && isRecord(world.setpieces.active);
    if ((hasEncounter || hasCombat || hasPendingLoot || hasActiveSetpiece) &&
        (!isRecord(expedition) || expedition.status !== 'active')) {
      errors.push('world interactions require an active expedition');
    }
    if (hasActiveSetpiece && (hasEncounter || hasCombat || hasPendingLoot || world.pendingLandmarkId)) {
      errors.push('world setpiece interaction must be exclusive');
    }
    if (isRecord(world.combatResolution)) {
      var rewardStatus = world.combatResolution.rewardStatus;
      if (rewardStatus === 'unresolved' && (!hasCombat || world.activeCombat.phase !== 'ACTIVE')) {
        errors.push('world unresolved reward metadata requires ACTIVE combat');
      }
      if (rewardStatus === 'capacity-exceeded' && !hasPendingLoot) {
        errors.push('world capacity-exceeded reward metadata requires pending loot');
      }
      if (['applied', 'abandoned', 'defeat'].indexOf(rewardStatus) >= 0 &&
          (hasEncounter || hasCombat || hasPendingLoot || hasActiveSetpiece)) {
        errors.push('world terminal reward metadata cannot coexist with an active interaction');
      }
    }
    return errors;
  }

  function validateExpedition(expedition, world) {
    var errors = [];
    if (!isRecord(expedition)) return ['expedition must be an object'];
    if (isEmptyRecord(expedition)) return errors;
    if (EXPEDITION_STATUSES.indexOf(expedition.status) < 0) errors.push('expedition.status is invalid');
    if (!isRecord(expedition.inventory)) errors.push('expedition.inventory must be an object map');
    else Object.keys(expedition.inventory).forEach(function (id) {
      if (!validItemId(id) || !Number.isInteger(expedition.inventory[id]) || expedition.inventory[id] < 0) {
        errors.push('expedition.inventory.' + id + ' must be a non-negative integer');
      }
    });
    if (!Array.isArray(expedition.equipment)) errors.push('expedition.equipment must be an array');
    else {
      var equipmentSeen = {};
      expedition.equipment.forEach(function (id) {
        if (typeof id !== 'string' || EQUIPMENT_WEIGHTS[id] === undefined) {
          errors.push('expedition.equipment contains an unknown item');
        } else if (equipmentSeen[id]) errors.push('expedition.equipment must not contain duplicates');
        equipmentSeen[id] = true;
      });
    }
    if (!Number.isInteger(expedition.capacity) || expedition.capacity <= 0) {
      errors.push('expedition.capacity must be a positive integer');
    }
    if (typeof expedition.currentWeight !== 'number' || !Number.isFinite(expedition.currentWeight) ||
        expedition.currentWeight < 0 || expedition.currentWeight > expedition.capacity) {
      errors.push('expedition.currentWeight must be within capacity');
    }
    if (isRecord(expedition.inventory) && Array.isArray(expedition.equipment)) {
      var calculated = Object.keys(expedition.inventory).reduce(function (sum, id) {
        var weight = SUPPLY_WEIGHTS[id] === undefined ? 1 : SUPPLY_WEIGHTS[id];
        return sum + expedition.inventory[id] * weight;
      }, 0);
      calculated = expedition.equipment.reduce(function (sum, id) {
        return sum + (EQUIPMENT_WEIGHTS[id] === undefined ? 1 : EQUIPMENT_WEIGHTS[id]);
      }, calculated);
      if (!Number.isFinite(calculated) || calculated !== expedition.currentWeight) {
        errors.push('expedition.currentWeight must equal inventory and equipment weight');
      }
    }
    if (!Number.isInteger(expedition.maxHealth) || expedition.maxHealth <= 0 ||
        !Number.isInteger(expedition.health) || expedition.health < 0 || expedition.health > expedition.maxHealth) {
      errors.push('expedition.health must be within maxHealth');
    }
    if (!validCoordinate(expedition.safeReturnPoint)) {
      errors.push('expedition.safeReturnPoint must be inside 41x41');
    } else if (!isEmptyRecord(world) && !passable(world, expedition.safeReturnPoint)) {
      errors.push('expedition.safeReturnPoint must be passable');
    }
    if (expedition.startedAt !== null &&
        (typeof expedition.startedAt !== 'number' || !Number.isFinite(expedition.startedAt) || expedition.startedAt < 0)) {
      errors.push('expedition.startedAt must be null or a non-negative timestamp');
    }
    if (expedition.returnReason !== null && typeof expedition.returnReason !== 'string') {
      errors.push('expedition.returnReason must be null or text');
    }
    if (expedition.defeat !== null && !isRecord(expedition.defeat)) errors.push('expedition.defeat must be null or an object');
    if (expedition.status === 'active') {
      if (expedition.startedAt === null) errors.push('active expedition must have startedAt');
      if (isEmptyRecord(world)) errors.push('active expedition requires a valid world');
    }
    if (expedition.status === 'defeated') {
      if (expedition.health !== 0) errors.push('defeated expedition health must be zero');
      if (!isRecord(expedition.defeat) || !validCoordinate(expedition.defeat.returnedTo)) {
        errors.push('defeated expedition requires valid defeat coordinates');
      }
    }
    return errors;
  }

  function routeExists(world, from, to) {
    var queue = [from];
    var seen = {};
    seen[coordinateKey(from)] = true;
    while (queue.length) {
      var current = queue.shift();
      if (current.x === to.x && current.y === to.y) return true;
      [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(function (delta) {
        var next = { x: current.x + delta[0], y: current.y + delta[1] };
        var nextKey = coordinateKey(next);
        if (validCoordinate(next) && !seen[nextKey] && passable(world, next)) {
          seen[nextKey] = true;
          queue.push(next);
        }
      });
    }
    return false;
  }

  function validateWorld(world) {
    var errors = [];
    if (!isRecord(world)) return ['world must be an object'];
    if (isEmptyRecord(world)) return errors;
    if (typeof world.seed !== 'string' || world.seed.length < 1 || world.seed.length > 256) {
      errors.push('world.seed must be non-empty text no longer than 256 characters');
    }
    if (world.generatorVersion !== WORLD_GENERATOR_VERSION) {
      errors.push('world.generatorVersion is unsupported or incompatible');
    }
    if (world.width !== WORLD_SIZE || world.height !== WORLD_SIZE) {
      errors.push('world dimensions must equal exactly 41x41');
    }
    var validRows = Array.isArray(world.rows) && world.rows.length === WORLD_SIZE &&
      world.rows.every(function (row) { return typeof row === 'string' && row.length === WORLD_SIZE && !/[^.#!]/.test(row); });
    if (!validRows) errors.push('world.rows must contain exactly 41 valid 41-cell strings');
    if (!validCoordinate(world.home) || world.home.x !== WORLD_HOME.x || world.home.y !== WORLD_HOME.y) {
      errors.push('world.home must equal 20,20');
    }
    if (!validCoordinate(world.position)) errors.push('world.position must be inside 41x41');
    if (validRows && validCoordinate(world.home) && !passable(world, world.home)) errors.push('world.home must be passable');
    if (validRows && validCoordinate(world.position) && !passable(world, world.position)) errors.push('world.position must be passable');

    var landmarkMapValid = isRecord(world.landmarks);
    if (!landmarkMapValid) errors.push('world.landmarks must be an object map');
    else if (Object.keys(world.landmarks).length !== LANDMARK_DEFINITIONS.length ||
        LANDMARK_DEFINITIONS.some(function (definition) {
          return !Object.prototype.hasOwnProperty.call(world.landmarks, definition.id);
        })) errors.push('world.landmarks must contain exactly the required ids');

    function validateLandmarkArray(name, values) {
      if (!Array.isArray(values)) {
        errors.push('world.' + name + ' must be an array');
        return [];
      }
      var seen = {};
      values.forEach(function (id) {
        if (typeof id !== 'string' || !landmarkMapValid || !Object.prototype.hasOwnProperty.call(world.landmarks, id)) {
          errors.push('world.' + name + ' contains an unknown landmark');
        } else if (seen[id]) errors.push('world.' + name + ' must not contain duplicates');
        seen[id] = true;
      });
      return values;
    }

    var visited = validateLandmarkArray('visitedLandmarks', world.visitedLandmarks);
    var cleared = validateLandmarkArray('clearedLandmarks', world.clearedLandmarks);
    if (!Array.isArray(world.revealed)) errors.push('world.revealed must be an array');
    else {
      var revealedSeen = {};
      world.revealed.forEach(function (value) {
        var match = typeof value === 'string' && /^(0|[1-9][0-9]*),(0|[1-9][0-9]*)$/.exec(value);
        var point = match ? { x: Number(match[1]), y: Number(match[2]) } : null;
        if (!validCoordinate(point) || coordinateKey(point) !== value) errors.push('world.revealed contains an invalid coordinate');
        else if (revealedSeen[value]) errors.push('world.revealed must not contain duplicates');
        revealedSeen[value] = true;
      });
    }
    if (landmarkMapValid) {
      var occupied = {};
      LANDMARK_DEFINITIONS.forEach(function (definition) {
        var landmark = world.landmarks[definition.id];
        if (!isRecord(landmark)) {
          errors.push('world landmark must be an object: ' + definition.id);
          return;
        }
        if (landmark.id !== definition.id || landmark.type !== definition.type ||
            landmark.setpieceId !== definition.setpieceId || landmark.oneShot !== definition.oneShot) {
          errors.push('world landmark definition is incompatible: ' + definition.id);
        }
        if (!Array.isArray(landmark.requires) || landmark.requires.length !== definition.requires.length ||
            landmark.requires.some(function (id, index) { return id !== definition.requires[index]; })) {
          errors.push('world landmark prerequisites are incompatible: ' + definition.id);
        }
        if (!validCoordinate(landmark.coordinate)) errors.push('world landmark coordinate is invalid: ' + definition.id);
        else {
          var landmarkKey = coordinateKey(landmark.coordinate);
          if (occupied[landmarkKey]) errors.push('world landmark coordinates must be unique');
          occupied[landmarkKey] = true;
          if (validRows && !passable(world, landmark.coordinate)) errors.push('world landmark must be passable: ' + definition.id);
        }
        if (['available', 'in-progress', 'cleared'].indexOf(landmark.status) < 0) {
          errors.push('world landmark status is invalid: ' + definition.id);
        }
        if (landmark.completedAt !== null &&
            (typeof landmark.completedAt !== 'number' || !Number.isFinite(landmark.completedAt) || landmark.completedAt < 0)) {
          errors.push('world landmark completedAt is invalid: ' + definition.id);
        }
        var isCleared = cleared.indexOf(definition.id) >= 0;
        if (definition.oneShot && (landmark.status === 'cleared') !== isCleared) {
          errors.push('world cleared landmark status is inconsistent: ' + definition.id);
        }
        if (!definition.oneShot && landmark.status === 'cleared' && !isCleared) {
          errors.push('world repeatable landmark completion is inconsistent: ' + definition.id);
        }
        if (isCleared && visited.indexOf(definition.id) < 0) errors.push('world cleared landmark must also be visited: ' + definition.id);
      });
    }
    if (!Number.isInteger(world.encounterCounter) || world.encounterCounter < 0) {
      errors.push('world.encounterCounter must be a non-negative integer');
    }
    if (typeof world.generatedByFallback !== 'boolean') errors.push('world.generatedByFallback must be boolean');
    if (errors.length === 0) {
      var cursor = world.home;
      for (var index = 0; index < LANDMARK_DEFINITIONS.length; index++) {
        var target = world.landmarks[LANDMARK_DEFINITIONS[index].id].coordinate;
        if (!routeExists(world, cursor, target)) {
          errors.push('world recoverable progression route is missing');
          break;
        }
        cursor = target;
      }
    }
    return errors;
  }

  function validateStructure(state, expectedVersion) {
    try {
      var errors = [];
      if (!isRecord(state)) return ['save root must be an object'];
      if (!isRecord(state.meta)) errors.push('meta must be an object');
      else if (!Number.isInteger(state.meta.schemaVersion) || state.meta.schemaVersion !== expectedVersion) {
        errors.push('meta.schemaVersion must equal ' + expectedVersion);
      }
      for (var i = 0; i < OPTIONAL_BRANCHES.length; i++) {
        var branch = OPTIONAL_BRANCHES[i];
        if (!isRecord(state[branch])) errors.push(branch + ' must be an object');
      }
      if (isRecord(state.stores)) SETPIECE_RESOURCES.forEach(function (resource) {
        if (state.stores[resource] !== undefined &&
            (!Number.isInteger(state.stores[resource]) || state.stores[resource] < 0)) {
          errors.push('stores.' + resource + ' must be a non-negative integer');
        }
      });
      if (isRecord(state.meta) && (!Array.isArray(state.meta.migrationHistory) ||
          state.meta.migrationHistory.some(function (entry) { return typeof entry !== 'string'; }))) {
        errors.push('meta.migrationHistory must be an array of strings');
      }
      if (isRecord(state.world)) {
        errors = errors.concat(validateWorld(state.world));
        errors = errors.concat(validateTask9World(state.world, state.expedition));
      }
      if (isRecord(state.expedition)) errors = errors.concat(validateExpedition(state.expedition, state.world));
      if (isRecord(state.encounter)) {
        errors = errors.concat(validateEncounter(state.encounter));
        var rootEncounter = isRecord(state.encounter.encounter) ? state.encounter.encounter
          : isRecord(state.encounter.activeEncounter) ? state.encounter.activeEncounter
            : isRecord(state.encounter.active) ? state.encounter.active : null;
        if (rootEncounter) {
          errors = errors.concat(validateCanonicalEncounterSelection(
            state.encounter, state.expedition, state.world.seed
          ).map(function (error) { return 'encounter ' + error; }));
        }
      }
      if (isRecord(state.combat)) errors = errors.concat(validateCombat(state.combat));
      if (isRecord(state.setpieces)) errors = errors.concat(validateSetpieces(state.setpieces, state.stores));
      return errors;
    } catch (error) {
      return ['save structure validation failed safely'];
    }
  }

  function checkComplexity(value, depth, budget) {
    if (depth > 64) throw new Error('save nesting exceeds 64 levels');
    budget.count++;
    if (budget.count > 100000) throw new Error('save contains too many values');
    if (value && typeof value === 'object') {
      var keys = Object.keys(value);
      for (var i = 0; i < keys.length; i++) checkComplexity(value[keys[i]], depth + 1, budget);
    }
  }

  function Migrator(options) {
    options = options || {};
    this.currentVersion = options.currentVersion || CURRENT_SCHEMA_VERSION;
    this.migrations = options.migrations || {};
    for (var version = 0; version < this.currentVersion; version++) {
      if (typeof this.migrations[version] !== 'function') {
        throw new Error('missing contiguous migration from schema version ' + version);
      }
    }
  }

  Migrator.prototype.prepare = function (candidate) {
    var state;
    try {
      if (typeof candidate === 'string') {
        if (candidate.length > MAX_IMPORT_BYTES) throw new Error('save exceeds 1 MiB import limit');
        state = JSON.parse(candidate);
      } else {
        state = deepClone(candidate);
      }
      checkComplexity(state, 0, { count: 0 });
      if (!isRecord(state)) throw new Error('save root must be an object');
      if (state.meta !== undefined && !isRecord(state.meta)) throw new Error('meta must be an object');

      var version = state.meta && state.meta.schemaVersion !== undefined
        ? state.meta.schemaVersion
        : 0;
      if (!Number.isInteger(version) || version < 0 || version > this.currentVersion) {
        throw new Error('unsupported schema version: ' + version);
      }

      var applied = [];
      while (version < this.currentVersion) {
        var migration = this.migrations[version];
        if (typeof migration !== 'function') throw new Error('missing migration from version ' + version);
        var next = migration(deepClone(state));
        if (!isRecord(next)) throw new Error('migration ' + version + ' returned invalid state');
        var nextVersion = next.meta && next.meta.schemaVersion;
        if (nextVersion !== version + 1) {
          throw new Error('migration ' + version + ' must advance exactly one version');
        }
        state = next;
        applied.push(version + '-to-' + nextVersion);
        version = nextVersion;
      }

      applyDefaults(state, this.currentVersion);
      var errors = validateStructure(state, this.currentVersion);
      if (errors.length) throw new Error(errors.join('; '));
      return { ok: true, state: state, migrations: applied };
    } catch (error) {
      return { ok: false, error: error.message, recovery: ['import', 'reset', 'compatible-backup'] };
    }
  };

  var productionMigrations = {
    0: function (state) {
      if (!isRecord(state.meta)) state.meta = {};
      state.meta.schemaVersion = 1;
      if (state.meta.gameVersion === undefined) state.meta.gameVersion = '1.0';
      if (state.meta.savedAt === undefined) state.meta.savedAt = 0;
      if (!Array.isArray(state.meta.migrationHistory)) state.meta.migrationHistory = [];
      state.meta.migrationHistory.push('0-to-1');
      return applyDefaults(state, 1);
    },
    1: function (state) {
      if (!isRecord(state.meta)) state.meta = {};
      state.meta.schemaVersion = 2;
      if (!Array.isArray(state.meta.migrationHistory)) state.meta.migrationHistory = [];
      state.meta.migrationHistory.push('1-to-2');
      if (!isRecord(state.expedition)) state.expedition = {};
      if (!isRecord(state.world)) state.world = {};
      return applyDefaults(state, 2);
    },
    2: function (state) {
      if (!isRecord(state.meta)) state.meta = {};
      state.meta.schemaVersion = 3;
      if (!Array.isArray(state.meta.migrationHistory)) state.meta.migrationHistory = [];
      state.meta.migrationHistory.push('2-to-3');
      if (state.encounter === undefined) state.encounter = {};
      if (state.combat === undefined) state.combat = {};
      if (state.setpieces === undefined) state.setpieces = {};
      if (isRecord(state.world) && isRecord(state.world.landmarks) &&
          isRecord(state.world.landmarks['abandoned-loom']) &&
          state.world.landmarks['abandoned-loom'].oneShot === true) {
        state.world.landmarks['abandoned-loom'].oneShot = false;
      }
      return applyDefaults(state, 3);
    }
  };

  function createMemoryStorage(initial) {
    var values = {};
    var source = initial || {};
    Object.keys(source).forEach(function (key) { values[key] = String(source[key]); });
    return {
      getItem: function (key) { return Object.prototype.hasOwnProperty.call(values, key) ? values[key] : null; },
      setItem: function (key, value) { values[key] = String(value); },
      removeItem: function (key) { delete values[key]; },
      snapshot: function () { return deepClone(values); }
    };
  }

  function SaveService(options) {
    options = options || {};
    this.storage = options.storage || null;
    this.encode = options.encode || function (value) { return value; };
    this.decode = options.decode || function (value) { return value; };
    this.notify = options.notify || function () {};
    this.currentKey = options.currentKey || CURRENT_KEY;
    this.legacyKey = options.legacyKey || LEGACY_KEY;
    this.migrator = options.migrator || new Migrator({
      currentVersion: CURRENT_SCHEMA_VERSION,
      migrations: productionMigrations
    });
    this.writeBlocked = false;
    this.recoverySource = null;
  }

  SaveService.prototype.prepare = function (candidate) {
    return this.migrator.prepare(candidate);
  };

  SaveService.prototype._failure = function (message, raw, blockWrites) {
    if (blockWrites) {
      this.writeBlocked = true;
      this.recoverySource = raw;
    }
    return {
      ok: false,
      error: message,
      source: raw,
      recovery: ['import', 'reset', 'compatible-backup']
    };
  };

  SaveService.prototype.commit = function (candidate, options) {
    options = options || {};
    if (!this.storage) return this._failure('storage is unavailable', null, true);
    if (this.writeBlocked && !options.allowRecovery) {
      return this._failure('saving is blocked until recovery completes', this.recoverySource, false);
    }
    var prepared = this.prepare(candidate);
    if (!prepared.ok) return this._failure(prepared.error, options.sourceRaw || null, false);

    var previous = null;
    var serialized = JSON.stringify(prepared.state);
    try {
      previous = this.storage.getItem(this.currentKey);
      this.storage.setItem(this.currentKey, serialized);
      var readBackRaw = this.storage.getItem(this.currentKey);
      var readBack = this.prepare(readBackRaw);
      if (!readBack.ok || JSON.stringify(readBack.state) !== serialized) {
        throw new Error('committed save failed read-back validation');
      }
      return { ok: true, state: readBack.state, raw: readBackRaw, migrations: prepared.migrations };
    } catch (error) {
      try {
        if (previous === null) this.storage.removeItem(this.currentKey);
        else this.storage.setItem(this.currentKey, previous);
      } catch (restoreError) {
        return this._failure(error.message + '; rollback failed: ' + restoreError.message,
          options.sourceRaw || previous, true);
      }
      return this._failure(error.message, options.sourceRaw || previous, false);
    }
  };

  SaveService.prototype.load = function () {
    if (!this.storage) return this._failure('storage is unavailable', null, true);
    var currentRaw;
    var legacyRaw;
    try {
      currentRaw = this.storage.getItem(this.currentKey);
      legacyRaw = this.storage.getItem(this.legacyKey);
    } catch (error) {
      this.notify('save load failed; source preserved. import, reset, or restore a compatible backup');
      return this._failure(error.message, null, true);
    }

    if (currentRaw !== null) {
      var currentPrepared = this.prepare(currentRaw);
      if (!currentPrepared.ok) {
        this.notify('save load failed; source preserved. import, reset, or restore a compatible backup');
        var currentFailure = this._failure(currentPrepared.error, currentRaw, true);
        currentFailure.state = createDefaultState();
        return currentFailure;
      }
      var currentCommit = this.commit(currentPrepared.state, { sourceRaw: currentRaw });
      if (!currentCommit.ok) {
        this.notify('save migration failed; source preserved. import, reset, or restore a compatible backup');
        currentCommit.state = currentPrepared.state;
        this.writeBlocked = true;
        this.recoverySource = currentRaw;
        return currentCommit;
      }
      if (currentPrepared.migrations.length) this.notify('save updated to the current schema');
      return currentCommit;
    }

    if (legacyRaw !== null) {
      var legacyPrepared = this.prepare(legacyRaw);
      if (!legacyPrepared.ok) {
        this.notify('old save migration failed; source preserved. import, reset, or restore a compatible backup');
        var legacyFailure = this._failure(legacyPrepared.error, legacyRaw, true);
        legacyFailure.state = createDefaultState();
        return legacyFailure;
      }
      var legacyCommit = this.commit(legacyPrepared.state, {
        sourceRaw: legacyRaw,
        allowRecovery: true
      });
      if (!legacyCommit.ok) {
        this.notify('old save migration failed; source preserved. import, reset, or restore a compatible backup');
        legacyCommit.state = legacyPrepared.state;
        this.writeBlocked = true;
        this.recoverySource = legacyRaw;
        return legacyCommit;
      }
      try {
        this.storage.removeItem(this.legacyKey);
        if (this.storage.getItem(this.legacyKey) !== null) throw new Error('legacy save removal was not confirmed');
      } catch (error) {
        try {
          this.storage.setItem(this.legacyKey, legacyRaw);
        } catch (restoreError) {
          error = new Error(error.message + '; legacy restore failed: ' + restoreError.message);
        }
        this.notify('old save migration failed; source preserved. import, reset, or restore a compatible backup');
        var removeFailure = this._failure(error.message, legacyRaw, true);
        removeFailure.state = legacyCommit.state;
        return removeFailure;
      }
      this.writeBlocked = false;
      this.recoverySource = null;
      this.notify('old save migrated successfully');
      legacyCommit.migratedLegacy = true;
      return legacyCommit;
    }

    return { ok: true, state: createDefaultState(), fresh: true, migrations: [] };
  };

  SaveService.prototype.exportSave = function (candidate) {
    if (this.writeBlocked && this.recoverySource !== null) {
      return { ok: true, encoded: this.encode(this.recoverySource), recoveryBackup: true };
    }
    var committed = this.commit(candidate);
    if (!committed.ok) return committed;
    committed.encoded = this.encode(committed.raw);
    return committed;
  };

  SaveService.prototype.importSave = function (encoded) {
    var decoded;
    try {
      if (typeof encoded !== 'string') throw new Error('import must be text');
      decoded = this.decode(encoded.replace(/[\s.\n]/g, ''));
    } catch (error) {
      this.notify('save import failed; existing data was preserved');
      return this._failure(error.message, encoded, false);
    }
    var prepared = this.prepare(decoded);
    if (!prepared.ok) {
      this.notify('save import failed; existing data was preserved');
      return this._failure(prepared.error, decoded, false);
    }
    var committed = this.commit(prepared.state, { allowRecovery: true, sourceRaw: decoded });
    if (!committed.ok) {
      this.notify('save import failed; existing data was preserved');
      return committed;
    }
    this.writeBlocked = false;
    this.recoverySource = null;
    this.notify('save imported successfully');
    return committed;
  };

  SaveService.prototype.reset = function () {
    try {
      this.storage.removeItem(this.currentKey);
      this.storage.removeItem(this.legacyKey);
      this.writeBlocked = false;
      this.recoverySource = null;
      return { ok: true };
    } catch (error) {
      return this._failure(error.message, this.recoverySource, true);
    }
  };

  SaveService.prototype.snapshot = function (state) {
    return deepClone(state);
  };

  SaveService.prototype.transaction = function (state, command) {
    if (typeof command !== 'function') return this._failure('transaction command must be a function', null, false);
    var working = deepClone(state);
    try {
      command(working);
    } catch (error) {
      return this._failure(error.message, null, false);
    }
    return this.commit(working);
  };

  return {
    CURRENT_SCHEMA_VERSION: CURRENT_SCHEMA_VERSION,
    CURRENT_KEY: CURRENT_KEY,
    LEGACY_KEY: LEGACY_KEY,
    OPTIONAL_BRANCHES: OPTIONAL_BRANCHES.slice(),
    parsePath: parsePath,
    get: get,
    set: set,
    remove: remove,
    update: update,
    snapshot: deepClone,
    encodeBase64: encodeBase64,
    decodeBase64: decodeBase64,
    createDefaultState: createDefaultState,
    applyDefaults: applyDefaults,
    validate: function (state) {
      try {
        var candidate = deepClone(state);
        applyDefaults(candidate, CURRENT_SCHEMA_VERSION);
        return validateStructure(candidate, CURRENT_SCHEMA_VERSION);
      } catch (error) {
        return [error && error.message ? error.message : 'save structure validation failed safely'];
      }
    },
    validateExpedition: function (expedition, world) {
      try { return validateExpedition(expedition, world || {}); }
      catch (error) { return ['expedition validation failed safely']; }
    },
    validateWorld: function (world) {
      try { return validateWorld(world); }
      catch (error) { return ['world validation failed safely']; }
    },
    validateEncounter: function (encounter) {
      try { return validateEncounter(encounter); }
      catch (error) { return ['encounter validation failed safely']; }
    },
    validateCombat: function (combat) {
      try { return validateCombat(combat); }
      catch (error) { return ['combat validation failed safely']; }
    },
    validateSetpieces: function (setpieces, stores) {
      try { return validateSetpieces(setpieces, stores || {}); }
      catch (error) { return ['setpieces validation failed safely']; }
    },
    Migrator: Migrator,
    migrations: productionMigrations,
    SaveService: SaveService,
    createSaveService: function (options) { return new SaveService(options); },
    createMemoryStorage: createMemoryStorage
  };
});
