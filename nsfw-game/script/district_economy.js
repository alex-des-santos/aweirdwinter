/* Pure District population and production domain. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.DistrictEconomy = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var Rules = {
    INITIAL_CAPACITY: 4,
    INITIAL_POPULATION: 4,
    CAPACITY_PER_TENEMENT: 4,
    DEFENSE_PER_WATCH_POST: 2,
    WORKROOM_WORKERS_PER_BONUS: 4,
    COLLECTION_PULSE_MS: 5000,
    MAX_CATCH_UP_MS: 24 * 60 * 60 * 1000
  };
  var JobDefinitions = {
    host: { id: 'host', name: 'host', intervalMs: 10000, output: { wine: 1 } },
    runner: { id: 'runner', name: 'runner', intervalMs: 12000, output: { coin: 1 } },
    confidante: { id: 'confidante', name: 'confidante', intervalMs: 15000, output: { charm: 1 } },
    seamstress: { id: 'seamstress', name: 'seamstress', intervalMs: 20000, output: { cloth: 1 } }
  };
  var JobOrder = ['host', 'runner', 'confidante', 'seamstress'];
  var LossOrder = ['seamstress', 'confidante', 'runner', 'host'];
  var BuildingDefinitions = {
    tenement: {
      id: 'tenement', name: 'tenement', kind: 'building', maximum: 5,
      capacity: Rules.CAPACITY_PER_TENEMENT,
      cost: function (level) { return { coin: 100 + level * 75, cloth: 80 + level * 40 }; }
    },
    workroom: {
      id: 'workroom', name: 'workroom', kind: 'building', maximum: 3,
      cost: function (level) { return { coin: 140 + level * 100, cloth: 120 + level * 60 }; }
    },
    'watch-post': {
      id: 'watch-post', name: 'watch post', kind: 'building', maximum: 3,
      defense: Rules.DEFENSE_PER_WATCH_POST,
      cost: function (level) { return { coin: 180 + level * 120, cloth: 100 + level * 50, charm: 40 }; }
    },
    'road-office': {
      id: 'road-office', name: 'road office', kind: 'building', maximum: 1,
      cost: function () { return { coin: 500, cloth: 300, charm: 150 }; }
    }
  };
  var Thresholds = [
    { id: 'production', population: 0 },
    { id: 'trade', population: 4 },
    { id: 'defense', population: 8 },
    { id: 'expedition', population: 12 }
  ];

  function clone(value) { return JSON.parse(JSON.stringify(value)); }
  function integer(value, fallback) {
    return Number.isInteger(value) && value >= 0 ? value : fallback;
  }
  function timestamp(value, fallback) {
    return typeof value === 'number' && isFinite(value) && value >= 0 ? value : fallback;
  }
  function emptyAssignments() {
    var assignments = {};
    JobOrder.forEach(function (id) { assignments[id] = 0; });
    return assignments;
  }
  function emptyBuildings() {
    var buildings = {};
    Object.keys(BuildingDefinitions).forEach(function (id) { buildings[id] = 0; });
    return buildings;
  }
  function emptyTimestamps(now) {
    var timestamps = {};
    JobOrder.forEach(function (id) { timestamps[id] = now; });
    return timestamps;
  }

  function createState(now) {
    now = timestamp(now, 0);
    return {
      unlocked: false,
      population: 0,
      capacity: 0,
      assignments: emptyAssignments(),
      buildings: emptyBuildings(),
      productionTimestamps: emptyTimestamps(now),
      lastCollectedAt: now,
      defenses: 0,
      unlocks: {}
    };
  }

  function assignedPopulation(state) {
    return JobOrder.reduce(function (total, id) {
      return total + integer(state.assignments && state.assignments[id], 0);
    }, 0);
  }

  function availablePopulation(state) {
    return Math.max(0, integer(state.population, 0) - assignedPopulation(state));
  }

  function evaluateThresholds(state) {
    var next = clone(state);
    if (!next.unlocks || typeof next.unlocks !== 'object') next.unlocks = {};
    var newlyUnlocked = [];
    Thresholds.forEach(function (threshold) {
      if (next.population >= threshold.population && next.unlocks[threshold.id] !== true) {
        next.unlocks[threshold.id] = true;
        newlyUnlocked.push(threshold.id);
      }
    });
    return { state: next, newlyUnlocked: newlyUnlocked };
  }

  function normalize(candidate, now) {
    now = timestamp(now, 0);
    var source = candidate && typeof candidate === 'object' ? clone(candidate) : createState(now);
    var normalized = createState(now);
    normalized.unlocked = source.unlocked === true;
    normalized.capacity = integer(source.capacity, normalized.unlocked ? Rules.INITIAL_CAPACITY : 0);
    normalized.population = Math.min(integer(source.population, normalized.unlocked ? Rules.INITIAL_POPULATION : 0), normalized.capacity);
    JobOrder.forEach(function (id) {
      normalized.assignments[id] = integer(source.assignments && source.assignments[id], 0);
      normalized.productionTimestamps[id] = timestamp(
        source.productionTimestamps && source.productionTimestamps[id],
        timestamp(source.lastCollectedAt, now)
      );
    });
    Object.keys(BuildingDefinitions).forEach(function (id) {
      var definition = BuildingDefinitions[id];
      normalized.buildings[id] = Math.min(
        integer(source.buildings && source.buildings[id], 0), definition.maximum);
    });
    normalized.capacity = Math.max(
      normalized.capacity,
      (normalized.unlocked ? Rules.INITIAL_CAPACITY : 0) +
        normalized.buildings.tenement * Rules.CAPACITY_PER_TENEMENT
    );
    normalized.population = Math.min(normalized.population, normalized.capacity);
    normalized.defenses = normalized.buildings['watch-post'] * Rules.DEFENSE_PER_WATCH_POST;
    normalized.lastCollectedAt = timestamp(source.lastCollectedAt, now);
    normalized.unlocks = source.unlocks && typeof source.unlocks === 'object' ? clone(source.unlocks) : {};

    var overflow = Math.max(0, assignedPopulation(normalized) - normalized.population);
    LossOrder.forEach(function (id) {
      if (overflow <= 0) return;
      var reduction = Math.min(overflow, normalized.assignments[id]);
      normalized.assignments[id] -= reduction;
      overflow -= reduction;
    });
    return normalized.unlocked ? evaluateThresholds(normalized).state : normalized;
  }

  function accepted(state, extra) {
    return Object.assign({ ok: true, state: state }, extra || {});
  }
  function rejected(reason, state, stores) {
    var result = { ok: false, reason: reason, state: clone(state) };
    if (stores) result.stores = clone(stores);
    return result;
  }

  function unlock(state, now) {
    var next = normalize(state, now);
    if (next.unlocked) return accepted(next, { changed: false, newlyUnlocked: [] });
    next.unlocked = true;
    next.capacity = Math.max(next.capacity, Rules.INITIAL_CAPACITY);
    next.population = Math.max(next.population, Rules.INITIAL_POPULATION);
    next.lastCollectedAt = timestamp(now, next.lastCollectedAt);
    next.productionTimestamps = emptyTimestamps(next.lastCollectedAt);
    var evaluated = evaluateThresholds(next);
    return accepted(evaluated.state, { changed: true, newlyUnlocked: evaluated.newlyUnlocked });
  }

  function admit(state, count, now) {
    var next = normalize(state, now);
    if (!Number.isInteger(count) || count < 0) return rejected('count-must-be-non-negative-integer', next);
    if (next.population + count > next.capacity) return rejected('capacity-exceeded', next);
    next.population += count;
    var evaluated = evaluateThresholds(next);
    return accepted(evaluated.state, { admitted: count, newlyUnlocked: evaluated.newlyUnlocked });
  }

  function assign(state, jobId, count, now) {
    var next = normalize(state, now);
    if (!JobDefinitions[jobId]) return rejected('unknown-job', next);
    if (!Number.isInteger(count) || count < 0) return rejected('count-must-be-non-negative-integer', next);
    if (count > availablePopulation(next)) return rejected('population-insufficient', next);
    if (next.assignments[jobId] === 0 && count > 0) next.productionTimestamps[jobId] = timestamp(now, next.lastCollectedAt);
    next.assignments[jobId] += count;
    return accepted(next, { assigned: count, jobId: jobId });
  }

  function unassign(state, jobId, count, now) {
    var next = normalize(state, now);
    if (!JobDefinitions[jobId]) return rejected('unknown-job', next);
    if (!Number.isInteger(count) || count < 0) return rejected('count-must-be-non-negative-integer', next);
    if (count > next.assignments[jobId]) return rejected('assignment-insufficient', next);
    next.assignments[jobId] -= count;
    if (next.assignments[jobId] === 0) next.productionTimestamps[jobId] = timestamp(now, next.lastCollectedAt);
    return accepted(next, { unassigned: count, jobId: jobId });
  }

  function buildingCost(buildingId, level) {
    var definition = BuildingDefinitions[buildingId];
    return definition ? clone(definition.cost(integer(level, 0))) : null;
  }

  function increaseCapacity(state, stores, buildingId, now) {
    var next = normalize(state, now);
    var nextStores = clone(stores || {});
    var definition = BuildingDefinitions[buildingId];
    if (!definition) return rejected('unknown-building', next, nextStores);
    var level = next.buildings[buildingId];
    if (level >= definition.maximum) return rejected('building-at-maximum', next, nextStores);
    var cost = buildingCost(buildingId, level);
    var resources = Object.keys(cost);
    for (var i = 0; i < resources.length; i++) {
      var resource = resources[i];
      if (integer(nextStores[resource], 0) < cost[resource]) return rejected('resource-insufficient:' + resource, next, nextStores);
    }
    resources.forEach(function (resource) { nextStores[resource] = integer(nextStores[resource], 0) - cost[resource]; });
    next.buildings[buildingId]++;
    if (definition.capacity) next.capacity += definition.capacity;
    if (definition.defense) next.defenses += definition.defense;
    return accepted(next, { stores: nextStores, buildingId: buildingId, cost: cost });
  }

  function outputPerTick(state, jobId) {
    var workers = state.assignments[jobId];
    var workrooms = state.buildings.workroom;
    return workers + Math.floor((workers * workrooms) / Rules.WORKROOM_WORKERS_PER_BONUS);
  }

  function collect(state, stores, now) {
    var next = normalize(state, now);
    var nextStores = clone(stores || {});
    now = timestamp(now, next.lastCollectedAt);
    if (now < next.lastCollectedAt) return rejected('time-cannot-move-backwards', next, nextStores);
    var delta = { wine: 0, coin: 0, charm: 0, cloth: 0 };
    JobOrder.forEach(function (jobId) {
      var job = JobDefinitions[jobId];
      var last = Math.min(next.productionTimestamps[jobId], now);
      if (next.assignments[jobId] <= 0) {
        next.productionTimestamps[jobId] = now;
        return;
      }
      var effectiveStart = Math.max(last, now - Rules.MAX_CATCH_UP_MS);
      var ticks = Math.floor((now - effectiveStart) / job.intervalMs);
      if (ticks <= 0) {
        next.productionTimestamps[jobId] = effectiveStart;
        return;
      }
      var amount = ticks * outputPerTick(next, jobId);
      Object.keys(job.output).forEach(function (resource) {
        delta[resource] += amount * job.output[resource];
      });
      next.productionTimestamps[jobId] = effectiveStart + ticks * job.intervalMs;
    });
    Object.keys(delta).forEach(function (resource) {
      nextStores[resource] = integer(nextStores[resource], 0) + delta[resource];
    });
    next.lastCollectedAt = now;
    return accepted(next, { stores: nextStores, delta: delta });
  }

  function applyPopulationLoss(state, count, now) {
    var next = normalize(state, now);
    if (!Number.isInteger(count) || count < 0) return rejected('count-must-be-non-negative-integer', next);
    var oldPopulation = next.population;
    var requested = Math.min(count, oldPopulation);
    var mitigated = Math.min(requested, next.defenses);
    var effectiveLoss = requested - mitigated;
    next.population = Math.max(0, next.population - effectiveLoss);
    var removedAssignments = {};
    var overflow = Math.max(0, assignedPopulation(next) - next.population);
    LossOrder.forEach(function (jobId) {
      if (overflow <= 0) return;
      var reduction = Math.min(overflow, next.assignments[jobId]);
      next.assignments[jobId] -= reduction;
      removedAssignments[jobId] = reduction;
      overflow -= reduction;
      if (next.assignments[jobId] === 0) next.productionTimestamps[jobId] = timestamp(now, next.lastCollectedAt);
    });
    return accepted(next, {
      requested: requested,
      mitigated: mitigated,
      lost: oldPopulation - next.population,
      removedAssignments: removedAssignments,
      reductionOrder: LossOrder.slice()
    });
  }

  function productionRates(state) {
    var normalized = normalize(state, state && state.lastCollectedAt);
    var rates = {};
    JobOrder.forEach(function (jobId) {
      rates[jobId] = {
        intervalMs: JobDefinitions[jobId].intervalMs,
        output: clone(JobDefinitions[jobId].output),
        workers: normalized.assignments[jobId],
        amountPerInterval: outputPerTick(normalized, jobId)
      };
    });
    return rates;
  }

  function validate(state) {
    var errors = [];
    if (!state || typeof state !== 'object') return ['district state must be an object'];
    if (!Number.isInteger(state.population) || state.population < 0) errors.push('population must be a non-negative integer');
    if (!Number.isInteger(state.capacity) || state.capacity < 0) errors.push('capacity must be a non-negative integer');
    if (state.population > state.capacity) errors.push('population cannot exceed capacity');
    JobOrder.forEach(function (id) {
      if (!state.assignments || !Number.isInteger(state.assignments[id]) || state.assignments[id] < 0) {
        errors.push('assignment ' + id + ' must be a non-negative integer');
      }
    });
    if (assignedPopulation(state) > state.population) errors.push('assignments cannot exceed population');
    return errors;
  }

  return {
    Rules: Rules,
    JobDefinitions: JobDefinitions,
    JobOrder: JobOrder,
    LossOrder: LossOrder,
    BuildingDefinitions: BuildingDefinitions,
    Thresholds: Thresholds,
    createState: createState,
    normalize: normalize,
    unlock: unlock,
    admit: admit,
    assign: assign,
    unassign: unassign,
    increaseCapacity: increaseCapacity,
    buildingCost: buildingCost,
    collect: collect,
    applyPopulationLoss: applyPopulationLoss,
    assignedPopulation: assignedPopulation,
    availablePopulation: availablePopulation,
    evaluateThresholds: evaluateThresholds,
    productionRates: productionRates,
    validate: validate
  };
}));
