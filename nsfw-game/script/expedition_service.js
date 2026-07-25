(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.ExpeditionService = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Task 7 balance defaults. They are data so later balancing does not alter save shape.
  var Rules = {
    BASE_CAPACITY: 40,
    MAX_HEALTH: 10,
    REQUIRED_SUPPLIES: { wine: 1 },
    SUPPLY_WEIGHTS: { wine: 1, cloth: 1, coin: 0.25, charm: 0.5 },
    EQUIPMENT_WEIGHTS: {
      perfume: 1,
      bribe: 1,
      'evening wear': 3,
      'masquerade mask': 2,
      'formal attire': 5,
      'silk robe': 4
    }
  };

  var EXPEDITION_FIELDS = {
    status: true,
    inventory: true,
    equipment: true,
    capacity: true,
    currentWeight: true,
    health: true,
    maxHealth: true,
    safeReturnPoint: true,
    startedAt: true,
    returnReason: true,
    defeat: true
  };
  var COORDINATE_FIELDS = { x: true, y: true };
  var FORBIDDEN_EXTENSION_KEYS = {
    '__proto__': true,
    prototype: true,
    constructor: true
  };

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }
  function isRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.prototype.toString.call(value) !== '[object Object]') return false;
    var prototype = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) return true;
    return Object.prototype.hasOwnProperty.call(prototype, 'constructor') &&
      prototype.constructor && prototype.constructor.name === 'Object';
  }
  function safeExtensionKey(key) {
    return !!key && !FORBIDDEN_EXTENSION_KEYS[key];
  }
  function validItemId(id) {
    return typeof id === 'string' && id.length > 0 && id.length <= 128 &&
      safeExtensionKey(id);
  }
  function safeExtensionValue(value) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
    if (typeof value === 'number') return Number.isFinite(value);
    if (Array.isArray(value)) return value.every(safeExtensionValue);
    if (!isRecord(value)) return false;
    return Object.keys(value).every(function (key) {
      return safeExtensionKey(key) && safeExtensionValue(value[key]);
    });
  }
  function copySafeExtensions(target, source, excluded) {
    if (!isRecord(source)) return target;
    Object.keys(source).forEach(function (key) {
      if (excluded[key] || !safeExtensionKey(key) || !safeExtensionValue(source[key])) return;
      target[key] = clone(source[key]);
    });
    return target;
  }
  function snapshot(value, fallback) {
    return clone(value === undefined ? fallback : value);
  }
  function nonNegativeInteger(value, fallback) {
    return Number.isInteger(value) && value >= 0 ? value : fallback;
  }
  function coordinate(value, fallback) {
    var fallbackSource = isRecord(fallback) ? fallback : { x: 20, y: 20 };
    var hasValidValue = isRecord(value) && Number.isInteger(value.x) && Number.isInteger(value.y);
    var source = hasValidValue ? value : fallbackSource;
    var result = {
      x: Number.isInteger(source.x) ? source.x : 20,
      y: Number.isInteger(source.y) ? source.y : 20
    };
    copySafeExtensions(result, fallbackSource, COORDINATE_FIELDS);
    if (hasValidValue) copySafeExtensions(result, value, COORDINATE_FIELDS);
    return result;
  }
  function emptyInventory() {
    return { wine: 0, cloth: 0, coin: 0, charm: 0 };
  }
  function normalizeInventory(candidate) {
    var source = isRecord(candidate) ? candidate : {};
    var result = {};
    Object.keys(source).forEach(function (id) {
      if (validItemId(id)) result[id] = nonNegativeInteger(source[id], 0);
    });
    Object.keys(Rules.SUPPLY_WEIGHTS).forEach(function (id) {
      if (result[id] === undefined) result[id] = 0;
    });
    return result;
  }
  function itemWeight(id) {
    if (Rules.SUPPLY_WEIGHTS[id] !== undefined) return Rules.SUPPLY_WEIGHTS[id];
    if (Rules.EQUIPMENT_WEIGHTS[id] !== undefined) return Rules.EQUIPMENT_WEIGHTS[id];
    return 1;
  }
  function calculateWeight(inventory, equipment) {
    var total = Object.keys(inventory || {}).reduce(function (sum, id) {
      return sum + nonNegativeInteger(inventory[id], 0) * itemWeight(id);
    }, 0);
    return (equipment || []).reduce(function (sum, id) { return sum + itemWeight(id); }, total);
  }
  function createState(options) {
    options = options || {};
    return {
      status: 'idle',
      inventory: emptyInventory(),
      equipment: [],
      capacity: nonNegativeInteger(options.capacity, Rules.BASE_CAPACITY) || Rules.BASE_CAPACITY,
      currentWeight: 0,
      health: Rules.MAX_HEALTH,
      maxHealth: Rules.MAX_HEALTH,
      safeReturnPoint: coordinate(options.safeReturnPoint, { x: 20, y: 20 }),
      startedAt: null,
      returnReason: null,
      defeat: null
    };
  }
  function normalize(candidate) {
    var source = isRecord(candidate) ? candidate : {};
    var next = createState({ capacity: source.capacity, safeReturnPoint: source.safeReturnPoint });
    copySafeExtensions(next, source, EXPEDITION_FIELDS);
    next.status = ['idle', 'active', 'returned', 'defeated'].indexOf(source.status) >= 0
      ? source.status : 'idle';
    next.inventory = normalizeInventory(source.inventory);
    next.equipment = Array.isArray(source.equipment)
      ? source.equipment.filter(function (id, index, all) {
        return typeof id === 'string' && Rules.EQUIPMENT_WEIGHTS[id] !== undefined && all.indexOf(id) === index;
      })
      : [];
    next.capacity = nonNegativeInteger(source.capacity, Rules.BASE_CAPACITY) || Rules.BASE_CAPACITY;
    next.currentWeight = calculateWeight(next.inventory, next.equipment);
    next.maxHealth = nonNegativeInteger(source.maxHealth, Rules.MAX_HEALTH) || Rules.MAX_HEALTH;
    next.health = Math.min(nonNegativeInteger(source.health, next.maxHealth), next.maxHealth);
    next.safeReturnPoint = coordinate(source.safeReturnPoint, { x: 20, y: 20 });
    next.startedAt = typeof source.startedAt === 'number' && isFinite(source.startedAt) && source.startedAt >= 0
      ? source.startedAt : null;
    next.returnReason = typeof source.returnReason === 'string' ? source.returnReason : null;
    next.defeat = isRecord(source.defeat) && safeExtensionValue(source.defeat) ? clone(source.defeat) : null;
    return next;
  }
  function selectedInventory(selection) {
    return selection && (selection.inventory || selection.supplies) || {};
  }
  function selectedEquipment(selection) {
    return selection && Array.isArray(selection.equipment) ? selection.equipment.slice() : [];
  }
  function validateLoadout(selection, stores, capacity) {
    selection = selection || {};
    stores = stores && typeof stores === 'object' ? stores : {};
    capacity = nonNegativeInteger(capacity, Rules.BASE_CAPACITY) || Rules.BASE_CAPACITY;
    var rawInventory = selectedInventory(selection);
    var inventory = {};
    var equipment = selectedEquipment(selection);
    var missingResources = {};
    var invalidQuantities = [];
    var unknownItems = [];
    var duplicateEquipment = [];
    var reasons = [];

    if (!rawInventory || typeof rawInventory !== 'object' || Array.isArray(rawInventory)) {
      rawInventory = {};
      invalidQuantities.push('inventory');
    }
    Object.keys(rawInventory).forEach(function (id) {
      var quantity = rawInventory[id];
      if (Rules.SUPPLY_WEIGHTS[id] === undefined) unknownItems.push(id);
      if (!Number.isInteger(quantity) || quantity < 0) invalidQuantities.push(id);
      inventory[id] = nonNegativeInteger(quantity, 0);
    });
    Object.keys(Rules.SUPPLY_WEIGHTS).forEach(function (id) {
      if (inventory[id] === undefined) inventory[id] = 0;
    });
    equipment.forEach(function (id, index) {
      if (typeof id !== 'string' || Rules.EQUIPMENT_WEIGHTS[id] === undefined) unknownItems.push(String(id));
      if (equipment.indexOf(id) !== index) duplicateEquipment.push(id);
    });
    equipment = equipment.filter(function (id, index, all) {
      return Rules.EQUIPMENT_WEIGHTS[id] !== undefined && all.indexOf(id) === index;
    });

    Object.keys(inventory).forEach(function (id) {
      var available = nonNegativeInteger(stores[id], 0);
      if (inventory[id] > available) missingResources[id] = inventory[id] - available;
    });
    equipment.forEach(function (id) {
      var selectedCount = 1;
      if (nonNegativeInteger(stores[id], 0) < selectedCount) {
        missingResources[id] = selectedCount - nonNegativeInteger(stores[id], 0);
      }
    });
    Object.keys(Rules.REQUIRED_SUPPLIES).forEach(function (id) {
      var required = Rules.REQUIRED_SUPPLIES[id];
      if (nonNegativeInteger(inventory[id], 0) < required) {
        missingResources[id] = Math.max(missingResources[id] || 0, required - nonNegativeInteger(inventory[id], 0));
      }
    });

    var weight = calculateWeight(inventory, equipment);
    var excessWeight = Math.max(0, weight - capacity);
    if (invalidQuantities.length) reasons.push('invalid-quantity:' + invalidQuantities.join(','));
    if (unknownItems.length) reasons.push('unknown-item:' + unknownItems.join(','));
    if (duplicateEquipment.length) reasons.push('duplicate-equipment:' + duplicateEquipment.join(','));
    if (Object.keys(missingResources).length) reasons.push('missing-resources');
    if (excessWeight > 0) reasons.push('capacity-exceeded');

    return {
      valid: reasons.length === 0,
      inventory: clone(inventory),
      equipment: equipment.slice(),
      capacity: capacity,
      weight: weight,
      excessWeight: excessWeight,
      missingResources: missingResources,
      invalidQuantities: invalidQuantities,
      unknownItems: unknownItems,
      reasons: reasons
    };
  }
  function rejected(reason, stores, expedition, validation) {
    return {
      ok: false,
      reason: reason,
      stores: snapshot(stores, {}),
      expedition: snapshot(expedition, {}),
      validation: validation || null
    };
  }
  function embark(stores, currentExpedition, selection, options) {
    options = options || {};
    var current = normalize(currentExpedition);
    var sourceStores = snapshot(stores, {});
    var rejectionSource = isRecord(currentExpedition) && Object.keys(currentExpedition).length > 0
      ? currentExpedition : current;
    if (current.status === 'active') {
      return rejected('expedition-already-active', stores, rejectionSource);
    }
    var capacity = nonNegativeInteger(options.capacity, current.capacity) || Rules.BASE_CAPACITY;
    var validation = validateLoadout(selection, sourceStores, capacity);
    if (!validation.valid) {
      return rejected(validation.reasons[0] || 'invalid-loadout', stores, rejectionSource, validation);
    }

    var nextStores = clone(sourceStores);
    Object.keys(validation.inventory).forEach(function (id) {
      nextStores[id] = nonNegativeInteger(nextStores[id], 0) - validation.inventory[id];
    });
    validation.equipment.forEach(function (id) { nextStores[id] = nonNegativeInteger(nextStores[id], 0) - 1; });
    var expedition = createState({
      capacity: capacity,
      safeReturnPoint: coordinate(options.safeReturnPoint, current.safeReturnPoint)
    });
    copySafeExtensions(expedition, current, EXPEDITION_FIELDS);
    expedition.status = 'active';
    expedition.inventory = clone(validation.inventory);
    expedition.equipment = validation.equipment.slice();
    expedition.currentWeight = validation.weight;
    expedition.startedAt = typeof options.now === 'number' && options.now >= 0 ? options.now : 0;
    return { ok: true, stores: nextStores, expedition: expedition, validation: validation };
  }
  function rejectedExpedition(reason, expedition, details) {
    var result = {
      ok: false,
      reason: reason,
      expedition: snapshot(expedition, {})
    };
    Object.keys(details || {}).forEach(function (key) {
      result[key] = clone(details[key]);
    });
    return result;
  }
  function addLoot(expedition, loot) {
    var current = normalize(expedition);
    if (current.status !== 'active') {
      return rejectedExpedition('expedition-not-active', expedition);
    }
    if (!isRecord(loot)) {
      return rejectedExpedition('loot-must-be-an-object', expedition);
    }
    var next = clone(current);
    var invalid = Object.keys(loot).find(function (id) {
      return !validItemId(id) || !Number.isInteger(loot[id]) || loot[id] < 0;
    });
    if (invalid) return rejectedExpedition('invalid-loot:' + invalid, expedition);
    Object.keys(loot).forEach(function (id) {
      next.inventory[id] = nonNegativeInteger(next.inventory[id], 0) + loot[id];
    });
    next.currentWeight = calculateWeight(next.inventory, next.equipment);
    if (next.currentWeight > next.capacity) {
      return rejectedExpedition('capacity-exceeded', expedition, {
        excessWeight: next.currentWeight - next.capacity
      });
    }
    return { ok: true, expedition: next, added: clone(loot) };
  }
  function returnSafely(stores, expedition, reason) {
    var current = normalize(expedition);
    var nextStores = snapshot(stores, {});
    if (current.status !== 'active') return rejected('expedition-not-active', stores, expedition);
    var transferred = {};
    Object.keys(current.inventory).forEach(function (id) {
      var quantity = nonNegativeInteger(current.inventory[id], 0);
      if (quantity <= 0) return;
      nextStores[id] = nonNegativeInteger(nextStores[id], 0) + quantity;
      transferred[id] = (transferred[id] || 0) + quantity;
    });
    current.equipment.forEach(function (id) {
      nextStores[id] = nonNegativeInteger(nextStores[id], 0) + 1;
      transferred[id] = (transferred[id] || 0) + 1;
    });
    var next = normalize(current);
    next.status = 'returned';
    next.inventory = emptyInventory();
    next.equipment = [];
    next.currentWeight = 0;
    next.returnReason = typeof reason === 'string' ? reason : 'safe-return';
    return { ok: true, stores: nextStores, expedition: next, transferred: transferred };
  }
  function defeat(stores, expedition, cause) {
    var current = normalize(expedition);
    var nextStores = snapshot(stores, {});
    if (current.status !== 'active') return rejected('expedition-not-active', stores, expedition);
    var lostCargo = { inventory: clone(current.inventory), equipment: current.equipment.slice() };
    var next = normalize(current);
    next.status = 'defeated';
    next.inventory = emptyInventory();
    next.equipment = [];
    next.currentWeight = 0;
    next.health = 0;
    next.returnReason = 'defeat';
    next.defeat = {
      cause: typeof cause === 'string' && cause ? cause : 'unknown',
      consequence: 'expedition-cargo-lost',
      returnedTo: clone(next.safeReturnPoint)
    };
    return { ok: true, stores: nextStores, expedition: next, lostCargo: lostCargo, successfulReturn: false };
  }
  function setSafeReturnPoint(expedition, point) {
    var next = normalize(expedition);
    if (next.status !== 'active') {
      return rejectedExpedition('expedition-not-active', expedition);
    }
    next.safeReturnPoint = coordinate(point, next.safeReturnPoint);
    return { ok: true, expedition: next, safeReturnPoint: clone(next.safeReturnPoint) };
  }
  function validate(expedition) {
    try {
      var errors = [];
      if (!isRecord(expedition)) return ['expedition must be an object'];
      if (['idle', 'active', 'returned', 'defeated'].indexOf(expedition.status) < 0) {
        errors.push('status is invalid');
      }
      if (!isRecord(expedition.inventory)) errors.push('inventory must be an object map');
      else Object.keys(expedition.inventory).forEach(function (id) {
        if (!validItemId(id) || !Number.isInteger(expedition.inventory[id]) || expedition.inventory[id] < 0) {
          errors.push('inventory.' + id + ' must be a non-negative integer');
        }
      });
      if (!Array.isArray(expedition.equipment)) errors.push('equipment must be an array');
      else {
        var equipmentSeen = {};
        expedition.equipment.forEach(function (id) {
          if (typeof id !== 'string' || Rules.EQUIPMENT_WEIGHTS[id] === undefined) {
            errors.push('equipment contains an unknown item');
          } else if (equipmentSeen[id]) errors.push('equipment must not contain duplicates');
          equipmentSeen[id] = true;
        });
      }
      if (!Number.isInteger(expedition.capacity) || expedition.capacity <= 0) {
        errors.push('capacity must be a positive integer');
      }
      if (typeof expedition.currentWeight !== 'number' || !Number.isFinite(expedition.currentWeight) ||
          expedition.currentWeight < 0 || expedition.currentWeight > expedition.capacity) {
        errors.push('currentWeight must be within capacity');
      }
      if (isRecord(expedition.inventory) && Array.isArray(expedition.equipment) &&
          expedition.equipment.every(function (id) { return typeof id === 'string'; })) {
        var calculated = calculateWeight(expedition.inventory, expedition.equipment);
        if (!Number.isFinite(calculated) || expedition.currentWeight !== calculated) {
          errors.push('currentWeight must equal calculated inventory and equipment weight');
        }
      }
      if (!Number.isInteger(expedition.maxHealth) || expedition.maxHealth <= 0 ||
          !Number.isInteger(expedition.health) || expedition.health < 0 || expedition.health > expedition.maxHealth) {
        errors.push('health must be within maxHealth');
      }
      if (!isRecord(expedition.safeReturnPoint) || !Number.isInteger(expedition.safeReturnPoint.x) ||
          !Number.isInteger(expedition.safeReturnPoint.y) || expedition.safeReturnPoint.x < 0 ||
          expedition.safeReturnPoint.x >= 41 || expedition.safeReturnPoint.y < 0 || expedition.safeReturnPoint.y >= 41) {
        errors.push('safeReturnPoint must be a coordinate inside 41x41');
      }
      if (expedition.startedAt !== null &&
          (typeof expedition.startedAt !== 'number' || !Number.isFinite(expedition.startedAt) || expedition.startedAt < 0)) {
        errors.push('startedAt must be null or a non-negative timestamp');
      }
      if (expedition.returnReason !== null && typeof expedition.returnReason !== 'string') {
        errors.push('returnReason must be null or text');
      }
      if (expedition.defeat !== null && !isRecord(expedition.defeat)) errors.push('defeat must be null or an object');
      if (expedition.status === 'active' && expedition.startedAt === null) errors.push('active expedition must have startedAt');
      if (expedition.status === 'defeated' && expedition.health !== 0) errors.push('defeated expedition health must be zero');
      return errors;
    } catch (error) {
      return ['expedition validation failed safely'];
    }
  }

  function validateTransferMap(value, label, requirePositive) {
    if (!isRecord(value)) return { ok: false, reason: label + '-must-be-an-object' };
    var keys = Object.keys(value);
    var invalid = keys.find(function (id) {
      return !validItemId(id) || !Number.isInteger(value[id]) || value[id] < 0;
    });
    if (invalid) return { ok: false, reason: 'invalid-' + label + ':' + invalid };
    if (requirePositive && !keys.some(function (id) { return value[id] > 0; })) {
      return { ok: false, reason: label + '-empty' };
    }
    return { ok: true };
  }
  function transferMetrics(current, loot, discard, next) {
    var lootWeight = calculateWeight(loot, []);
    var discardedWeight = calculateWeight(discard, []);
    var candidateWeight = calculateWeight(next.inventory, next.equipment);
    return {
      currentWeight: current.currentWeight,
      candidateWeight: candidateWeight,
      capacity: current.capacity,
      lootWeight: lootWeight,
      discardedWeight: discardedWeight,
      requiredFreeWeight: Math.max(0, current.currentWeight + lootWeight - current.capacity),
      excessWeight: Math.max(0, candidateWeight - current.capacity)
    };
  }
  function lootPreview(expedition, loot, discard) {
    var current = normalize(expedition);
    if (current.status !== 'active') {
      return rejectedExpedition('expedition-not-active', expedition);
    }
    var lootValidation = validateTransferMap(loot, 'loot', true);
    if (!lootValidation.ok) {
      return rejectedExpedition(lootValidation.reason, expedition);
    }
    discard = discard === undefined ? {} : discard;
    var discardValidation = validateTransferMap(discard, 'discard', false);
    if (!discardValidation.ok) {
      return rejectedExpedition(discardValidation.reason, expedition);
    }
    var overdrawn = Object.keys(discard).find(function (id) {
      return discard[id] > nonNegativeInteger(current.inventory[id], 0);
    });
    if (overdrawn) {
      return rejectedExpedition('discard-exceeds-inventory', expedition, {
        itemId: overdrawn
      });
    }
    var next = clone(current);
    Object.keys(discard).forEach(function (id) {
      next.inventory[id] = nonNegativeInteger(next.inventory[id], 0) - discard[id];
    });
    Object.keys(loot).forEach(function (id) {
      next.inventory[id] = nonNegativeInteger(next.inventory[id], 0) + loot[id];
    });
    var metrics = transferMetrics(current, loot, discard, next);
    next.currentWeight = metrics.candidateWeight;
    var result = {
      ok: metrics.excessWeight === 0,
      reason: metrics.excessWeight === 0 ? null : 'capacity-exceeded',
      expedition: metrics.excessWeight === 0 ? next : snapshot(expedition, {}),
      candidate: next,
      loot: clone(loot),
      discard: clone(discard)
    };
    Object.keys(metrics).forEach(function (key) { result[key] = metrics[key]; });
    return result;
  }
  function requiredFreeWeight(expedition, loot) {
    var preview = lootPreview(expedition, loot, {});
    return typeof preview.requiredFreeWeight === 'number' ? preview.requiredFreeWeight : null;
  }
  function claimLoot(expedition, loot, discard) {
    var preview = lootPreview(expedition, loot, discard);
    if (!preview.ok) {
      delete preview.candidate;
      return preview;
    }
    return {
      ok: true,
      expedition: preview.expedition,
      added: clone(loot),
      discarded: clone(discard || {}),
      currentWeight: preview.currentWeight,
      candidateWeight: preview.candidateWeight,
      capacity: preview.capacity,
      lootWeight: preview.lootWeight,
      discardedWeight: preview.discardedWeight,
      requiredFreeWeight: preview.requiredFreeWeight,
      excessWeight: 0
    };
  }
  function addLootAtomically(expedition, loot) {
    return claimLoot(expedition, loot, {});
  }

  return {
    Rules: Rules,
    createState: createState,
    normalize: normalize,
    calculateWeight: calculateWeight,
    validateLoadout: validateLoadout,
    embark: embark,
    previewLoot: lootPreview,
    requiredFreeWeight: requiredFreeWeight,
    claimLoot: claimLoot,
    addLoot: addLootAtomically,
    returnSafely: returnSafely,
    defeat: defeat,
    setSafeReturnPoint: setSafeReturnPoint,
    validate: validate
  };
}));
