(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.WorldService = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var SUPPORTED_GENERATOR_VERSIONS = [1];
  var Rules = {
    GENERATOR_VERSION: 1,
    WIDTH: 41,
    HEIGHT: 41,
    HOME: { x: 20, y: 20 },
    VISIBILITY_RADIUS: 2,
    WINE_PER_MOVE: 1,
    MAX_GENERATION_ATTEMPTS: 4,
    BLOCKED_RATE: 0.17,
    HAZARD_RATE: 0.08,
    MIN_PASSABLE_RATIO: 0.5
  };
  var LandmarkDefinitions = [
    { id: 'lantern-house', type: 'safe-refuge', setpieceId: 'lantern-house', requires: [], oneShot: true },
    { id: 'abandoned-loom', type: 'resource', setpieceId: 'abandoned-loom', requires: ['lantern-house'], oneShot: false },
    { id: 'old-checkpoint', type: 'hostile', setpieceId: 'old-checkpoint', requires: ['abandoned-loom'], oneShot: true },
    { id: 'night-market', type: 'social', setpieceId: 'night-market', requires: ['old-checkpoint'], oneShot: true },
    { id: 'quiet-hospital', type: 'lore', setpieceId: 'quiet-hospital', requires: ['night-market'], oneShot: true },
    { id: 'red-gate', type: 'final-gate', setpieceId: 'red-gate', requires: ['quiet-hospital'], oneShot: true }
  ];
  var Directions = {
    north: { x: 0, y: -1 },
    south: { x: 0, y: 1 },
    west: { x: -1, y: 0 },
    east: { x: 1, y: 0 }
  };

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function isRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.prototype.toString.call(value) !== '[object Object]') return false;
    var prototype = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) return true;
    return Object.prototype.hasOwnProperty.call(prototype, 'constructor') &&
      prototype.constructor && prototype.constructor.name === 'Object';
  }
  function key(point) { return point.x + ',' + point.y; }
  function fromKey(value) {
    if (typeof value !== 'string') return null;
    var match = /^(0|[1-9][0-9]*),(0|[1-9][0-9]*)$/.exec(value);
    return match ? { x: Number(match[1]), y: Number(match[2]) } : null;
  }
  function samePoint(left, right) { return left && right && left.x === right.x && left.y === right.y; }
  function inside(point, world) {
    return point && world && Number.isInteger(point.x) && Number.isInteger(point.y) &&
      Number.isInteger(world.width) && Number.isInteger(world.height) &&
      point.x >= 0 && point.y >= 0 && point.x < world.width && point.y < world.height;
  }
  function canonicalSeed(seed) {
    if (seed === undefined || seed === null || seed === '') return { ok: true, value: 'red-den-world' };
    if (typeof seed !== 'string' && typeof seed !== 'number' && typeof seed !== 'bigint') {
      return { ok: false, error: 'seed must be text or an integer' };
    }
    if (typeof seed === 'number' && (!Number.isFinite(seed) || !Number.isInteger(seed))) {
      return { ok: false, error: 'seed number must be a finite integer' };
    }
    var value = String(seed);
    if (!value || value.length > 256) return { ok: false, error: 'seed length must be between 1 and 256' };
    return { ok: true, value: value };
  }
  function hashSeed(seed, version, attempt) {
    var text = String(seed) + '|' + String(version) + '|' + String(attempt || 0);
    var hash = 2166136261;
    for (var index = 0; index < text.length; index++) {
      hash ^= text.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0 || 0x9e3779b9;
  }
  function seededRng(seed, version, attempt) {
    var state = hashSeed(seed, version, attempt);
    return function () {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 4294967296;
    };
  }
  function normalizeRules(custom) {
    custom = custom || Rules;
    return {
      GENERATOR_VERSION: custom.GENERATOR_VERSION,
      WIDTH: custom.WIDTH,
      HEIGHT: custom.HEIGHT,
      HOME: clone(custom.HOME),
      VISIBILITY_RADIUS: custom.VISIBILITY_RADIUS,
      WINE_PER_MOVE: custom.WINE_PER_MOVE,
      MAX_GENERATION_ATTEMPTS: custom.MAX_GENERATION_ATTEMPTS,
      BLOCKED_RATE: custom.BLOCKED_RATE,
      HAZARD_RATE: custom.HAZARD_RATE,
      MIN_PASSABLE_RATIO: custom.MIN_PASSABLE_RATIO === undefined
        ? Rules.MIN_PASSABLE_RATIO : custom.MIN_PASSABLE_RATIO
    };
  }
  function validateRulesUnsafe(custom, generatorVersion) {
    var errors = [];
    if (!isRecord(custom)) return ['world rules must be an object'];
    if (SUPPORTED_GENERATOR_VERSIONS.indexOf(custom.GENERATOR_VERSION) < 0) {
      errors.push('rules generator version is unsupported');
    }
    if (generatorVersion !== undefined && custom.GENERATOR_VERSION !== generatorVersion) {
      errors.push('rules and generator version are incompatible');
    }
    if (custom.WIDTH !== Rules.WIDTH || custom.HEIGHT !== Rules.HEIGHT) {
      errors.push('world rules must require exactly 41x41');
    }
    if (!isRecord(custom.HOME) || custom.HOME.x !== Rules.HOME.x || custom.HOME.y !== Rules.HOME.y) {
      errors.push('world rules home must equal 20,20');
    }
    if (!Number.isInteger(custom.VISIBILITY_RADIUS) || custom.VISIBILITY_RADIUS < 0 || custom.VISIBILITY_RADIUS > 40) {
      errors.push('visibility radius must be an integer between 0 and 40');
    }
    if (!Number.isInteger(custom.WINE_PER_MOVE) || custom.WINE_PER_MOVE <= 0) {
      errors.push('wine per move must be a positive integer');
    }
    if (!Number.isInteger(custom.MAX_GENERATION_ATTEMPTS) || custom.MAX_GENERATION_ATTEMPTS <= 0 ||
        custom.MAX_GENERATION_ATTEMPTS > 100) {
      errors.push('generation attempts must be an integer between 1 and 100');
    }
    if (typeof custom.BLOCKED_RATE !== 'number' || !Number.isFinite(custom.BLOCKED_RATE) ||
        custom.BLOCKED_RATE < 0 || custom.BLOCKED_RATE > 1) {
      errors.push('blocked rate must be between 0 and 1');
    }
    if (typeof custom.HAZARD_RATE !== 'number' || !Number.isFinite(custom.HAZARD_RATE) ||
        custom.HAZARD_RATE < 0 || custom.HAZARD_RATE > 1) {
      errors.push('hazard rate must be between 0 and 1');
    }
    if (Number.isFinite(custom.BLOCKED_RATE) && Number.isFinite(custom.HAZARD_RATE) &&
        custom.BLOCKED_RATE + custom.HAZARD_RATE > 1) {
      errors.push('blocked and hazard rates must not exceed 1 together');
    }
    var minimum = custom.MIN_PASSABLE_RATIO === undefined ? Rules.MIN_PASSABLE_RATIO : custom.MIN_PASSABLE_RATIO;
    if (typeof minimum !== 'number' || !Number.isFinite(minimum) || minimum < 0 || minimum > 1) {
      errors.push('minimum passable ratio must be between 0 and 1');
    }
    return errors;
  }
  function validateRules(custom, generatorVersion) {
    try { return validateRulesUnsafe(custom, generatorVersion); }
    catch (error) { return ['world rules validation failed safely']; }
  }
  function setTile(rows, point, value) {
    var row = rows[point.y];
    rows[point.y] = row.slice(0, point.x) + value + row.slice(point.x + 1);
  }
  function tileAt(world, point) {
    return inside(point, world) ? world.rows[point.y].charAt(point.x) : null;
  }
  function carve(rows, from, to) {
    var cursor = clone(from);
    setTile(rows, cursor, '.');
    while (cursor.x !== to.x) {
      cursor.x += cursor.x < to.x ? 1 : -1;
      setTile(rows, cursor, '.');
    }
    while (cursor.y !== to.y) {
      cursor.y += cursor.y < to.y ? 1 : -1;
      setTile(rows, cursor, '.');
    }
  }
  function landmarkCoordinates(rules, rng) {
    var centerY = Math.min(rules.HEIGHT - 3, Math.max(2, rules.HOME.y));
    var startX = Math.min(rules.WIDTH - 3, Math.max(2, rules.HOME.x + 3));
    var available = Math.max(1, rules.WIDTH - 3 - startX);
    return LandmarkDefinitions.map(function (definition, index) {
      var progress = LandmarkDefinitions.length === 1 ? 0 : index / (LandmarkDefinitions.length - 1);
      var x = Math.min(rules.WIDTH - 3, startX + Math.round(available * progress));
      var jitter = index === 0 || index === LandmarkDefinitions.length - 1 ? 0 : Math.floor(rng() * 3) - 1;
      var y = Math.min(rules.HEIGHT - 3, Math.max(2, centerY + jitter));
      return { definition: definition, coordinate: { x: x, y: y } };
    });
  }
  function revealKeys(world, center, radius) {
    radius = Number.isInteger(radius) && radius >= 0 ? radius : Rules.VISIBILITY_RADIUS;
    var revealed = [];
    for (var y = center.y - radius; y <= center.y + radius; y++) {
      for (var x = center.x - radius; x <= center.x + radius; x++) {
        var point = { x: x, y: y };
        if (inside(point, world) && Math.abs(x - center.x) + Math.abs(y - center.y) <= radius) {
          revealed.push(key(point));
        }
      }
    }
    return revealed;
  }
  function uniqueValidKeys(values, world) {
    var seen = {};
    return (Array.isArray(values) ? values : []).filter(function (value) {
      var point = fromKey(value);
      if (!point || !inside(point, world) || seen[key(point)]) return false;
      seen[key(point)] = true;
      return true;
    }).map(function (value) { return key(fromKey(value)); }).sort();
  }
  function generate(seed, version, rules, attempt, fallback) {
    var rng = seededRng(seed, version, attempt);
    var rows = [];
    for (var y = 0; y < rules.HEIGHT; y++) {
      var row = '';
      for (var x = 0; x < rules.WIDTH; x++) {
        var roll = rng();
        row += fallback ? '.' : roll < rules.BLOCKED_RATE ? '#' : roll < rules.BLOCKED_RATE + rules.HAZARD_RATE ? '!' : '.';
      }
      rows.push(row);
    }
    var placements = landmarkCoordinates(rules, rng);
    var previous = rules.HOME;
    placements.forEach(function (placement) {
      carve(rows, previous, placement.coordinate);
      previous = placement.coordinate;
    });
    setTile(rows, rules.HOME, '.');
    var landmarks = {};
    placements.forEach(function (placement) {
      var definition = placement.definition;
      landmarks[definition.id] = {
        id: definition.id,
        coordinate: clone(placement.coordinate),
        type: definition.type,
        setpieceId: definition.setpieceId,
        requires: definition.requires.slice(),
        status: 'available',
        completedAt: null,
        oneShot: definition.oneShot
      };
      setTile(rows, placement.coordinate, '.');
    });
    var world = {
      seed: String(seed),
      generatorVersion: version,
      width: rules.WIDTH,
      height: rules.HEIGHT,
      home: clone(rules.HOME),
      position: clone(rules.HOME),
      rows: rows,
      revealed: [],
      visitedLandmarks: [],
      clearedLandmarks: [],
      landmarks: landmarks,
      encounterCounter: 0,
      generatedByFallback: fallback === true
    };
    world.revealed = revealKeys(world, world.home, rules.VISIBILITY_RADIUS);
    return world;
  }
  function normalize(candidate) {
    var world = clone(candidate);
    world.position = inside(world.position, world) ? clone(world.position) : clone(world.home);
    world.revealed = uniqueValidKeys(world.revealed, world);
    world.visitedLandmarks = Array.isArray(world.visitedLandmarks)
      ? world.visitedLandmarks.filter(function (id, index, all) { return world.landmarks[id] && all.indexOf(id) === index; }) : [];
    world.clearedLandmarks = Array.isArray(world.clearedLandmarks)
      ? world.clearedLandmarks.filter(function (id, index, all) { return world.landmarks[id] && all.indexOf(id) === index; }) : [];
    world.encounterCounter = Number.isInteger(world.encounterCounter) && world.encounterCounter >= 0
      ? world.encounterCounter : 0;
    Object.keys(world.landmarks || {}).forEach(function (id) {
      var landmark = world.landmarks[id];
      var completed = world.clearedLandmarks.indexOf(id) >= 0;
      landmark.status = landmark.oneShot && completed ? 'cleared'
        : ['available', 'in-progress', 'cleared'].indexOf(landmark.status) >= 0 ? landmark.status
          : completed ? 'cleared' : 'available';
      if (!Array.isArray(landmark.requires)) landmark.requires = [];
    });
    return world;
  }
  function findRecoverableRoute(world, from, to) {
    if (!world || !inside(from, world) || !inside(to, world)) return null;
    var queue = [clone(from)];
    var visited = {};
    var previous = {};
    visited[key(from)] = true;
    while (queue.length) {
      var current = queue.shift();
      if (samePoint(current, to)) {
        var route = [];
        var cursorKey = key(current);
        while (cursorKey) {
          route.push(fromKey(cursorKey));
          cursorKey = previous[cursorKey] || null;
        }
        return route.reverse();
      }
      Object.keys(Directions).forEach(function (direction) {
        var delta = Directions[direction];
        var next = { x: current.x + delta.x, y: current.y + delta.y };
        var nextKey = key(next);
        if (!inside(next, world) || tileAt(world, next) === '#' || visited[nextKey]) return;
        visited[nextKey] = true;
        previous[nextKey] = key(current);
        queue.push(next);
      });
    }
    return null;
  }
  function progressionRoute(world) {
    if (!world) return null;
    var cursor = world.home;
    var complete = [];
    for (var index = 0; index < LandmarkDefinitions.length; index++) {
      var landmark = world.landmarks[LandmarkDefinitions[index].id];
      if (!landmark) return null;
      var segment = findRecoverableRoute(world, cursor, landmark.coordinate);
      if (!segment) return null;
      complete = complete.concat(index === 0 ? segment : segment.slice(1));
      cursor = landmark.coordinate;
    }
    return complete;
  }
  function validateWorld(world, customRules) {
    var errors = [];
    var rules = customRules || Rules;
    if (!isRecord(world)) return ['world must be an object'];
    var ruleErrors = validateRules(rules, world.generatorVersion);
    if (ruleErrors.length) return ruleErrors;
    if (typeof world.seed !== 'string' || world.seed.length < 1 || world.seed.length > 256) {
      errors.push('seed must be non-empty text no longer than 256 characters');
    }
    if (SUPPORTED_GENERATOR_VERSIONS.indexOf(world.generatorVersion) < 0) {
      errors.push('generatorVersion is unsupported');
    }
    if (world.width !== Rules.WIDTH || world.height !== Rules.HEIGHT) {
      errors.push('dimensions must equal exactly 41x41');
    }
    var validRows = Array.isArray(world.rows) && world.rows.length === Rules.HEIGHT &&
      world.rows.every(function (row) {
        return typeof row === 'string' && row.length === Rules.WIDTH && !/[^.#!]/.test(row);
      });
    if (!validRows) errors.push('rows must be an array of exactly 41 valid 41-cell terrain strings');
    if (!inside(world.home, world) || !samePoint(world.home, Rules.HOME)) {
      errors.push('home must equal 20,20 and be inside bounds');
    }
    if (!inside(world.position, world)) errors.push('position must be inside bounds');
    if (validRows && inside(world.home, world) && tileAt(world, world.home) === '#') {
      errors.push('home must be passable');
    }
    if (validRows && inside(world.position, world) && tileAt(world, world.position) === '#') {
      errors.push('position must be passable');
    }

    var passableCount = 0;
    if (validRows) {
      world.rows.forEach(function (row) {
        for (var column = 0; column < row.length; column++) if (row.charAt(column) !== '#') passableCount++;
      });
      var minimum = rules.MIN_PASSABLE_RATIO === undefined ? Rules.MIN_PASSABLE_RATIO : rules.MIN_PASSABLE_RATIO;
      if (passableCount / (Rules.WIDTH * Rules.HEIGHT) < minimum) {
        errors.push('map does not satisfy the minimum passable ratio');
      }
    }

    function validateIdArray(name, values) {
      if (!Array.isArray(values)) {
        errors.push(name + ' must be an array');
        return [];
      }
      var seen = {};
      values.forEach(function (value) {
        if (typeof value !== 'string' || !Object.prototype.hasOwnProperty.call(world.landmarks || {}, value)) {
          errors.push(name + ' contains an unknown landmark');
        } else if (seen[value]) {
          errors.push(name + ' must not contain duplicates');
        }
        seen[value] = true;
      });
      return values;
    }

    if (!Array.isArray(world.revealed)) errors.push('revealed must be an array');
    else {
      var revealedSeen = {};
      world.revealed.forEach(function (value) {
        var point = fromKey(value);
        if (!point || !inside(point, world) || key(point) !== value) errors.push('revealed contains an invalid coordinate');
        else if (revealedSeen[value]) errors.push('revealed must not contain duplicates');
        revealedSeen[value] = true;
      });
    }
    var visited = validateIdArray('visitedLandmarks', world.visitedLandmarks);
    var cleared = validateIdArray('clearedLandmarks', world.clearedLandmarks);
    if (!isRecord(world.landmarks)) errors.push('landmarks must be an object map');
    else {
      var landmarkIds = Object.keys(world.landmarks);
      if (landmarkIds.length !== LandmarkDefinitions.length || LandmarkDefinitions.some(function (definition) {
        return !Object.prototype.hasOwnProperty.call(world.landmarks, definition.id);
      })) errors.push('landmarks must contain exactly the required landmark ids');
      var occupied = {};
      LandmarkDefinitions.forEach(function (definition) {
        var landmark = world.landmarks[definition.id];
        if (!isRecord(landmark)) {
          errors.push('landmark must be an object: ' + definition.id);
          return;
        }
        if (landmark.id !== definition.id || landmark.type !== definition.type ||
            landmark.setpieceId !== definition.setpieceId || landmark.oneShot !== definition.oneShot) {
          errors.push('landmark definition is incompatible: ' + definition.id);
        }
        if (!Array.isArray(landmark.requires) || landmark.requires.length !== definition.requires.length ||
            landmark.requires.some(function (required, index) { return required !== definition.requires[index]; })) {
          errors.push('landmark prerequisites are incompatible: ' + definition.id);
        }
        if (!inside(landmark.coordinate, world)) errors.push('landmark outside bounds: ' + definition.id);
        else {
          var coordinate = key(landmark.coordinate);
          if (occupied[coordinate]) errors.push('landmark coordinates must be unique');
          occupied[coordinate] = true;
          if (validRows && tileAt(world, landmark.coordinate) === '#') errors.push('landmark must be passable: ' + definition.id);
        }
        if (['available', 'in-progress', 'cleared'].indexOf(landmark.status) < 0) {
          errors.push('landmark status is invalid: ' + definition.id);
        }
        if (landmark.completedAt !== null &&
            (typeof landmark.completedAt !== 'number' || !Number.isFinite(landmark.completedAt) || landmark.completedAt < 0)) {
          errors.push('landmark completedAt is invalid: ' + definition.id);
        }
        var isCleared = cleared.indexOf(definition.id) >= 0;
        if (definition.oneShot && (landmark.status === 'cleared') !== isCleared) {
          errors.push('cleared landmark status is inconsistent: ' + definition.id);
        }
        if (!definition.oneShot && landmark.status === 'cleared' && !isCleared) {
          errors.push('repeatable landmark completion is inconsistent: ' + definition.id);
        }
        if (isCleared && visited.indexOf(definition.id) < 0) errors.push('cleared landmark must also be visited: ' + definition.id);
      });
    }
    if (!Number.isInteger(world.encounterCounter) || world.encounterCounter < 0) {
      errors.push('encounterCounter must be a non-negative integer');
    }
    if (typeof world.generatedByFallback !== 'boolean') errors.push('generatedByFallback must be boolean');
    if (errors.length === 0 && !progressionRoute(world)) errors.push('recoverable progression route is missing');
    return errors;
  }
  function validate(world, customRules) {
    try {
      return validateWorld(world, customRules || Rules);
    } catch (error) {
      return ['world validation failed safely'];
    }
  }
  function generationFailure(message, errors) {
    return { ok: false, error: message, errors: errors || [message], generated: false, recovered: false };
  }
  function loadOrGenerate(candidate, seed, generatorVersion, customRules) {
    try {
      if (candidate !== null && candidate !== undefined &&
          (typeof candidate !== 'object' || Array.isArray(candidate))) {
        customRules = generatorVersion;
        generatorVersion = seed;
        seed = candidate;
        candidate = null;
      }
      var rulesSource = customRules === undefined || customRules === null ? Rules : customRules;
      var version = generatorVersion === undefined || generatorVersion === null
        ? rulesSource && rulesSource.GENERATOR_VERSION : generatorVersion;
      var ruleErrors = validateRules(rulesSource, version);
      if (ruleErrors.length) return generationFailure('world rules are incompatible', ruleErrors);
      if (SUPPORTED_GENERATOR_VERSIONS.indexOf(version) < 0) {
        return generationFailure('unsupported generator version', ['generatorVersion is unsupported']);
      }
      var seedResult = canonicalSeed(seed);
      if (!seedResult.ok) return generationFailure(seedResult.error, [seedResult.error]);
      var normalizedSeed = seedResult.value;
      var rules = normalizeRules(rulesSource);
      var hasCandidate = candidate !== null && candidate !== undefined;
      if (isRecord(candidate) && candidate.seed === normalizedSeed && candidate.generatorVersion === version &&
          validate(candidate, rules).length === 0) {
        return { ok: true, world: normalize(candidate), generated: false, recovered: false, sourcePreserved: true };
      }
      for (var attempt = 0; attempt < rules.MAX_GENERATION_ATTEMPTS; attempt++) {
        var generated = generate(normalizedSeed, version, rules, attempt, false);
        if (validate(generated, rules).length === 0) {
          return {
            ok: true,
            world: generated,
            generated: true,
            recovered: hasCandidate,
            sourcePreserved: hasCandidate,
            attempt: attempt
          };
        }
      }
      var fallback = generate(normalizedSeed, version, rules, 0, true);
      var fallbackErrors = validate(fallback, rules);
      return {
        ok: fallbackErrors.length === 0,
        world: fallback,
        generated: true,
        recovered: hasCandidate,
        sourcePreserved: hasCandidate,
        fallback: true,
        errors: fallbackErrors
      };
    } catch (error) {
      return generationFailure('world generation failed safely', ['world generation failed safely']);
    }
  }
  function reveal(world, center, radius) {
    if (!world || !inside(center, world)) return { ok: false, reason: 'center-out-of-bounds', world: clone(world) };
    var next = normalize(world);
    var merged = next.revealed.concat(revealKeys(next, center, radius));
    next.revealed = uniqueValidKeys(merged, next);
    return { ok: true, world: next, revealed: next.revealed.slice() };
  }
  function rejectedMove(reason, world, expedition) {
    return { ok: false, reason: reason, world: clone(world), expedition: clone(expedition) };
  }
  function move(world, expedition, direction, customRules) {
    var rules = normalizeRules(customRules);
    if (!world || validate(world).length) return rejectedMove('world-invalid', world, expedition);
    if (!expedition || expedition.status !== 'active') return rejectedMove('expedition-not-active', world, expedition);
    if (!Directions[direction]) return rejectedMove('invalid-direction', world, expedition);
    var delta = Directions[direction];
    var target = { x: world.position.x + delta.x, y: world.position.y + delta.y };
    if (!inside(target, world)) return rejectedMove('world-boundary', world, expedition);
    if (tileAt(world, target) === '#') return rejectedMove('terrain-blocked', world, expedition);
    var wine = expedition.inventory && expedition.inventory.wine;
    if (!Number.isInteger(wine) || wine < rules.WINE_PER_MOVE) {
      return rejectedMove('wine-insufficient', world, expedition);
    }
    var nextWorld = normalize(world);
    var nextExpedition = clone(expedition);
    nextExpedition.inventory.wine -= rules.WINE_PER_MOVE;
    if (typeof nextExpedition.currentWeight === 'number') {
      nextExpedition.currentWeight = Math.max(0, nextExpedition.currentWeight - rules.WINE_PER_MOVE);
    }
    nextWorld.position = target;
    nextWorld = reveal(nextWorld, target, rules.VISIBILITY_RADIUS).world;
    var landmark = landmarkAt(nextWorld, target);
    return {
      ok: true,
      world: nextWorld,
      expedition: nextExpedition,
      position: clone(target),
      consumed: { wine: rules.WINE_PER_MOVE },
      hazard: tileAt(nextWorld, target) === '!',
      landmark: landmark ? landmark.id : null
    };
  }
  function landmarkAt(world, point) {
    var ids = Object.keys(world && world.landmarks || {});
    for (var index = 0; index < ids.length; index++) {
      if (samePoint(world.landmarks[ids[index]].coordinate, point)) return world.landmarks[ids[index]];
    }
    return null;
  }
  function activateLandmark(world, id) {
    if (!world || !world.landmarks || !world.landmarks[id]) {
      return { ok: false, reason: 'unknown-landmark', world: clone(world) };
    }
    var next = normalize(world);
    var landmark = next.landmarks[id];
    if (!samePoint(next.position, landmark.coordinate)) {
      return { ok: false, reason: 'landmark-not-at-position', world: clone(world) };
    }
    if (next.visitedLandmarks.indexOf(id) === -1) next.visitedLandmarks.push(id);
    if (landmark.oneShot && (next.clearedLandmarks.indexOf(id) >= 0 || landmark.status === 'cleared')) {
      return { ok: true, world: next, landmark: clone(landmark), outcome: 'cleared', replay: false };
    }
    var missing = landmark.requires.filter(function (required) {
      return next.clearedLandmarks.indexOf(required) === -1;
    });
    if (missing.length) return { ok: false, reason: 'landmark-prerequisites-missing', missing: missing, world: clone(world) };
    if (landmark.type === 'safe-refuge') {
      landmark.status = 'cleared';
      next.clearedLandmarks.push(id);
      return {
        ok: true,
        world: next,
        landmark: clone(landmark),
        outcome: 'safe-return-activated',
        safeReturnPoint: clone(landmark.coordinate),
        replay: false
      };
    }
    landmark.status = 'in-progress';
    return {
      ok: true,
      world: next,
      landmark: clone(landmark),
      outcome: 'setpiece-offered',
      setpieceId: landmark.setpieceId,
      replay: landmark.oneShot ? false : landmark.completedAt !== null
    };
  }
  return {
    Rules: Rules,
    SupportedGeneratorVersions: SUPPORTED_GENERATOR_VERSIONS.slice(),
    Directions: Directions,
    LandmarkDefinitions: clone(LandmarkDefinitions),
    seededRng: seededRng,
    coordinateKey: key,
    tileAt: tileAt,
    landmarkAt: landmarkAt,
    validateRules: validateRules,
    validate: validate,
    loadOrGenerate: loadOrGenerate,
    move: move,
    reveal: reveal,
    activateLandmark: activateLandmark,
    findRecoverableRoute: findRecoverableRoute,
    progressionRoute: progressionRoute
  };
}));
