/* Content and location registries used by runtime startup and the Node runner. */
var ContentRegistry = (function () {
  'use strict';

  var eventsById = {};
  var registeredEvents = [];
  var itemsById = {};
  var registeredItems = [];
  var jobsById = {};
  var registeredJobs = [];
  var landmarksById = {};
  var registeredLandmarks = [];
  var allowedScopes = {
    global: true, den: true, parlour: true, district: true,
    world: true, final: true
  };
  var sharedResources = { wine: true, coin: true, charm: true, cloth: true };
  var portraits = {
    lamplighter: 'img/woman_1_the_lamplighter.png',
    silversmith: 'img/woman_2_the_silversmith.png',
    apothecary: 'img/woman_3_the_apothecary.png',
    widow: 'img/woman_4_the_widow.png',
    patron: 'img/woman_5_the_patron.png',
    stranger: 'img/woman_6_the_stranger.png',
    hostess: 'img/woman_7_the_hostess.png'
  };

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function validId(value) {
    return typeof value === 'string' && /^[a-z][a-z0-9-]*$/.test(value);
  }

  function addError(errors, path, message) {
    errors.push(path + ': ' + message);
  }

  function validateAmounts(value, path, errors, knownOnly) {
    if (!isObject(value)) {
      addError(errors, path, 'must be an object');
      return;
    }
    Object.keys(value).forEach(function (resource) {
      if (knownOnly && !sharedResources[resource]) {
        addError(errors, path + '.' + resource, 'unknown shared resource');
      }
      if (typeof value[resource] !== 'number' || !isFinite(value[resource]) || value[resource] <= 0) {
        addError(errors, path + '.' + resource, 'must be a positive finite number');
      }
    });
  }

  function transitionTargets(nextScene, path, errors) {
    if (typeof nextScene === 'string') return [nextScene];
    if (!isObject(nextScene)) {
      addError(errors, path, 'must be a scene id, "end", or probability map');
      return [];
    }
    var entries = Object.keys(nextScene).map(function (key) {
      return { key: key, threshold: Number(key), target: nextScene[key] };
    }).sort(function (a, b) { return a.threshold - b.threshold; });
    if (entries.length === 0) addError(errors, path, 'probability map cannot be empty');
    var previous = 0;
    entries.forEach(function (entry) {
      if (!isFinite(entry.threshold) || entry.threshold <= 0 || entry.threshold > 1) {
        addError(errors, path + '.' + entry.key, 'threshold must be in (0, 1]');
      }
      if (entry.threshold <= previous) addError(errors, path + '.' + entry.key, 'thresholds must be strictly increasing');
      if (typeof entry.target !== 'string') addError(errors, path + '.' + entry.key, 'target must be a string');
      previous = entry.threshold;
    });
    if (entries.length > 0 && entries[entries.length - 1].threshold !== 1) {
      addError(errors, path, 'probability map must cover [0,1) with a final threshold of 1');
    }
    return entries.map(function (entry) { return entry.target; });
  }

  function validateImage(image, path, errors, options) {
    if (typeof image !== 'string' || image.indexOf('img/') !== 0 || image.indexOf('..') !== -1) {
      addError(errors, path, 'must be a local img/ path');
      return;
    }
    var knownPortrait = Object.keys(portraits).some(function (character) { return portraits[character] === image; });
    if (!knownPortrait) addError(errors, path, 'is not in the established portrait set');
    if (options && typeof options.assetExists === 'function' && !options.assetExists(image)) {
      addError(errors, path, 'asset does not exist');
    }
  }

  function validateEvent(event, options) {
    var errors = [];
    var base = event && event.id ? 'event.' + event.id : 'event';
    if (!isObject(event)) return ['event: must be an object'];
    if (!validId(event.id)) addError(errors, base + '.id', 'must be a kebab-case id');
    if (!allowedScopes[event.scope]) addError(errors, base + '.scope', 'is not a registered scope');
    if (typeof event.title !== 'string' || event.title.trim() === '') addError(errors, base + '.title', 'must be non-empty');
    if (typeof event.isAvailable !== 'function') addError(errors, base + '.isAvailable', 'must be a function');
    if (!isObject(event.scenes) || !isObject(event.scenes.start)) {
      addError(errors, base + '.scenes.start', 'must exist');
      return errors;
    }
    var sceneIds = Object.keys(event.scenes);
    sceneIds.forEach(function (sceneId) {
      var scene = event.scenes[sceneId];
      var scenePath = base + '.scenes.' + sceneId;
      if (!validId(sceneId.replace(/_/g, '-'))) addError(errors, scenePath, 'scene id is invalid');
      if (!isObject(scene)) {
        addError(errors, scenePath, 'must be an object');
        return;
      }
      if (scene.image !== undefined) validateImage(scene.image, scenePath + '.image', errors, options);
      if (scene.reward !== undefined) validateAmounts(scene.reward, scenePath + '.reward', errors, false);
      if (scene.buttons === undefined && !scene.combat) addError(errors, scenePath + '.buttons', 'must define a terminal or transitional choice');
      if (scene.buttons !== undefined && !isObject(scene.buttons)) addError(errors, scenePath + '.buttons', 'must be an object');
      Object.keys(scene.buttons || {}).forEach(function (buttonId) {
        var button = scene.buttons[buttonId];
        var buttonPath = scenePath + '.buttons.' + buttonId;
        if (!validId(buttonId.replace(/_/g, '-'))) addError(errors, buttonPath, 'button id is invalid');
        if (!isObject(button)) {
          addError(errors, buttonPath, 'must be an object');
          return;
        }
        if (button.cost !== undefined) validateAmounts(button.cost, buttonPath + '.cost', errors, true);
        if (!Object.prototype.hasOwnProperty.call(button, 'nextScene')) {
          addError(errors, buttonPath + '.nextScene', 'must resolve to a scene or end');
          return;
        }
        transitionTargets(button.nextScene, buttonPath + '.nextScene', errors).forEach(function (target) {
          if (target !== 'end' && sceneIds.indexOf(target) === -1) {
            addError(errors, buttonPath + '.nextScene', 'unknown target "' + target + '"');
          }
        });
      });
    });
    return errors;
  }

  function registerEvent(event) {
    if (registeredEvents.indexOf(event) !== -1) return event;
    registeredEvents.push(event);
    if (event && validId(event.id) && !eventsById[event.id]) eventsById[event.id] = event;
    return event;
  }

  function registerDefinition(definition, byId, ordered, kind) {
    if (!definition || !validId(definition.id)) throw new Error(kind + ' id must be kebab-case');
    if (byId[definition.id] && byId[definition.id] !== definition) {
      throw new Error('duplicate ' + kind + ' id: ' + definition.id);
    }
    if (!byId[definition.id]) {
      byId[definition.id] = definition;
      ordered.push(definition);
    }
    return definition;
  }

  function validateItem(item) {
    var errors = [];
    var base = item && item.id ? 'item.' + item.id : 'item';
    if (!isObject(item)) return ['item: must be an object'];
    if (!validId(item.id)) addError(errors, base + '.id', 'must be a kebab-case id');
    if (typeof item.name !== 'string' || !item.name.trim()) addError(errors, base + '.name', 'must be non-empty');
    if (['building', 'capability', 'upgrade'].indexOf(item.kind) === -1) addError(errors, base + '.kind', 'is not registered');
    var cost = typeof item.cost === 'function' ? item.cost(0) : item.cost;
    if (cost !== undefined) validateAmounts(cost, base + '.cost', errors, true);
    if (item.maximum !== undefined && (!Number.isInteger(item.maximum) || item.maximum <= 0)) {
      addError(errors, base + '.maximum', 'must be a positive integer');
    }
    return errors;
  }

  function validateJob(job) {
    var errors = [];
    var base = job && job.id ? 'job.' + job.id : 'job';
    if (!isObject(job)) return ['job: must be an object'];
    if (!validId(job.id)) addError(errors, base + '.id', 'must be a kebab-case id');
    if (typeof job.name !== 'string' || !job.name.trim()) addError(errors, base + '.name', 'must be non-empty');
    if (!Number.isInteger(job.intervalMs) || job.intervalMs <= 0) addError(errors, base + '.intervalMs', 'must be a positive integer');
    validateAmounts(job.output, base + '.output', errors, true);
    return errors;
  }

  function validateLandmark(landmark) {
    var errors = [];
    var base = landmark && landmark.id ? 'landmark.' + landmark.id : 'landmark';
    if (!isObject(landmark)) return ['landmark: must be an object'];
    if (!validId(landmark.id)) addError(errors, base + '.id', 'must be a kebab-case id');
    if (typeof landmark.name !== 'string' || !landmark.name.trim()) addError(errors, base + '.name', 'must be non-empty');
    if (['safe-refuge', 'resource', 'hostile', 'social', 'lore', 'final-gate'].indexOf(landmark.type) === -1) {
      addError(errors, base + '.type', 'is not registered');
    }
    if (!validId(landmark.setpieceId)) addError(errors, base + '.setpieceId', 'must be a kebab-case id');
    if (!Array.isArray(landmark.requires) || landmark.requires.some(function (id) { return !validId(id); })) {
      addError(errors, base + '.requires', 'must contain kebab-case landmark ids');
    }
    if (typeof landmark.oneShot !== 'boolean') addError(errors, base + '.oneShot', 'must be boolean');
    return errors;
  }

  function discoverEvents(namespace) {
    Object.keys(namespace || {}).forEach(function (key) {
      if (!/^[A-Z]/.test(key) || key === 'EventPool' || !Array.isArray(namespace[key])) return;
      namespace[key].forEach(registerEvent);
    });
    return allEvents();
  }

  function allEvents() { return registeredEvents.slice(); }
  function eventsForScope(scope) { return allEvents().filter(function (event) { return event.scope === scope; }); }
  function eligibleEvents(scope) { return eventsForScope(scope).filter(function (event) { return event.isAvailable(); }); }

  function validateAll(options) {
    var errors = [];
    var seen = {};
    allEvents().forEach(function (event) {
      if (event && event.id) {
        if (seen[event.id]) addError(errors, 'event.' + event.id, 'duplicate id');
        seen[event.id] = true;
      }
      errors = errors.concat(validateEvent(event, options));
    });
    registeredItems.forEach(function (item) { errors = errors.concat(validateItem(item)); });
    registeredJobs.forEach(function (job) { errors = errors.concat(validateJob(job)); });
    registeredLandmarks.forEach(function (landmark) { errors = errors.concat(validateLandmark(landmark)); });
    registeredLandmarks.forEach(function (landmark) {
      landmark.requires.forEach(function (required) {
        if (!landmarksById[required]) addError(errors, 'landmark.' + landmark.id + '.requires', 'unknown landmark "' + required + '"');
      });
    });
    return errors;
  }

  function resolveNextScene(nextScene, randomValue) {
    if (typeof nextScene === 'string') return nextScene;
    if (!isObject(nextScene)) throw new Error('invalid nextScene definition');
    if (typeof randomValue !== 'number' || randomValue < 0 || randomValue >= 1) {
      throw new Error('randomValue must be in [0,1)');
    }
    var entries = Object.keys(nextScene).map(function (key) {
      return { threshold: Number(key), target: nextScene[key] };
    }).sort(function (a, b) { return a.threshold - b.threshold; });
    for (var i = 0; i < entries.length; i++) if (randomValue < entries[i].threshold) return entries[i].target;
    throw new Error('nextScene probability map does not cover randomValue');
  }

  return {
    SharedResources: sharedResources,
    Portraits: portraits,
    registerEvent: registerEvent,
    discoverEvents: discoverEvents,
    allEvents: allEvents,
    eventsForScope: eventsForScope,
    eligibleEvents: eligibleEvents,
    validateEvent: validateEvent,
    registerItem: function (item) { return registerDefinition(item, itemsById, registeredItems, 'item'); },
    registerJob: function (job) { return registerDefinition(job, jobsById, registeredJobs, 'job'); },
    registerLandmark: function (landmark) { return registerDefinition(landmark, landmarksById, registeredLandmarks, 'landmark'); },
    getItem: function (id) { return itemsById[id] || null; },
    getJob: function (id) { return jobsById[id] || null; },
    getLandmark: function (id) { return landmarksById[id] || null; },
    allItems: function () { return registeredItems.slice(); },
    allJobs: function () { return registeredJobs.slice(); },
    allLandmarks: function () { return registeredLandmarks.slice(); },
    validateItem: validateItem,
    validateJob: validateJob,
    validateLandmark: validateLandmark,
    validateAll: validateAll,
    resolveNextScene: resolveNextScene
  };
}());

var LocationRegistry = (function () {
  'use strict';
  var locationsById = {};

  function registerLocation(location) {
    if (!location || !location.id) throw new Error('location id is required');
    if (locationsById[location.id] && locationsById[location.id] !== location) throw new Error('duplicate location id: ' + location.id);
    locationsById[location.id] = location;
    return location;
  }

  function allLocations() { return Object.keys(locationsById).map(function (id) { return locationsById[id]; }); }

  function validateLocation(location) {
    var errors = [];
    var base = location && location.id ? 'location.' + location.id : 'location';
    if (!location || typeof location !== 'object') return ['location: must be an object'];
    if (typeof location.id !== 'string' || !/^[a-z][a-z0-9-]*$/.test(location.id)) errors.push(base + '.id: must be a kebab-case id');
    if (typeof location.name !== 'string' || location.name.trim() === '') errors.push(base + '.name: must be non-empty');
    ['init', 'onArrival', 'dispose'].forEach(function (method) {
      if (typeof location[method] !== 'function') errors.push(base + '.' + method + ': must be a function');
    });
    if (typeof location.isUnlocked !== 'function') errors.push(base + '.isUnlocked: must be a function');
    return errors;
  }

  function validateAll() {
    var errors = [];
    allLocations().forEach(function (location) { errors = errors.concat(validateLocation(location)); });
    return errors;
  }

  return {
    registerLocation: registerLocation,
    get: function (id) { return locationsById[id] || null; },
    allLocations: allLocations,
    unlockedLocations: function () { return allLocations().filter(function (location) { return location.isUnlocked(); }); },
    validateLocation: validateLocation,
    validateAll: validateAll
  };
}());
