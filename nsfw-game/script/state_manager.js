/**
 * StateManager ($SM)
 * Adapted from A Dark Room (doublespeakgames).
 *
 * All game state is read/written through $SM.get / $SM.set.
 * The full State object is serialised to localStorage on every write.
 *
 * State categories:
 *   features   — unlocked locations, capabilities, progression flags
 *   stores     — items, resources, consumables (never negative)
 *   character  — player perks & stats
 *   income     — passive resource generation rates
 *   timers     — recurring interval metadata
 *   game       — candle level, atmosphere, companion state, population, workers
 *   config     — user preferences (lights, speed)
 *   cooldown   — residual cooldown values persisted across reloads
 */

var StateManager = {

  MAX_STORE: 99999999999999,
  options: {},

  init: function (options) {
    this.options = $.extend(this.options, options);
    StateGateway.applyDefaults(State);

    var cats = [
      'features',
      'stores',
      'character',
      'income',
      'timers',
      'game',
      'config',
      'cooldown'
    ];

    for (var i in cats) {
      if (!$SM.get(cats[i])) $SM.set(cats[i], {});
    }

    $.Dispatch('stateUpdate').subscribe($SM.handleStateUpdates);
  },

  // ── Safe state paths ──────────────────────────────────────────────────────

  buildPath: function (stateName) {
    return StateGateway.parsePath(stateName);
  },

  createState: function (stateName, value) {
    StateGateway.set(State, stateName, value);
    return State;
  },

  // ── Get ───────────────────────────────────────────────────────────────────
  // noDefault: if true, return 0 instead of undefined when missing

  get: function (stateName, noDefault) {
    var val;
    try { val = StateGateway.get(State, stateName); } catch (e) { val = undefined; }
    if (noDefault && val === undefined) return 0;
    return val;
  },

  // ── Set ───────────────────────────────────────────────────────────────────

  set: function (stateName, value, noEvent) {
    if (typeof value === 'number' && value > $SM.MAX_STORE) value = $SM.MAX_STORE;
    StateGateway.set(State, stateName, value);

    // stores can never be negative
    if (stateName.indexOf('stores') === 0 && $SM.get(stateName, true) < 0) {
      StateGateway.set(State, stateName, 0);
      Engine.log('WARNING: ' + stateName + ' clamped to 0');
    }

    if (!noEvent) {
      Engine.saveGame();
      $SM.fireUpdate(stateName);
    }
  },

  // ── SetM (bulk set under a parent key) ───────────────────────────────────

  setM: function (parentName, list, noEvent) {
    $SM.buildPath(parentName);
    if ($SM.get(parentName) === undefined) $SM.set(parentName, {}, true);
    for (var k in list) {
      $SM.set(parentName + '["' + k + '"]', list[k], true);
    }
    if (!noEvent) {
      Engine.saveGame();
      $SM.fireUpdate(parentName);
    }
  },

  // ── Add (increment a numeric state) ──────────────────────────────────────

  add: function (stateName, value, noEvent) {
    var old = $SM.get(stateName, true);
    if (old !== old) { // NaN check
      Engine.log('WARNING: ' + stateName + ' was NaN, resetting');
      old = 0;
    }
    if (typeof old !== 'number' || typeof value !== 'number') {
      Engine.log('WARNING: cannot add non-numbers for ' + stateName);
      return 1;
    }
    $SM.set(stateName, old + value, noEvent);
    return 0;
  },

  // ── AddM (bulk add) ───────────────────────────────────────────────────────

  addM: function (parentName, list, noEvent) {
    if ($SM.get(parentName) === undefined) $SM.set(parentName, {}, true);
    for (var k in list) {
      $SM.add(parentName + '["' + k + '"]', list[k], true);
    }
    if (!noEvent) {
      Engine.saveGame();
      $SM.fireUpdate(parentName);
    }
  },

  // ── Setget (set and return value) ─────────────────────────────────────────

  setget: function (stateName, value) {
    $SM.set(stateName, value);
    return $SM.get(stateName);
  },

  // ── Remove ───────────────────────────────────────────────────────────────

  remove: function (stateName) {
    try { StateGateway.remove(State, stateName); } catch (e) {}
    Engine.saveGame();
    $SM.fireUpdate(stateName);
  },

  removeBranch: function (stateName) {
    $SM.remove(stateName);
  },

  // ── Numeric max helper ────────────────────────────────────────────────────
  // Returns the current count for a craftable (handles buildings vs stores)

  num: function (thingName, craftable) {
    if (!craftable) return 0;
    if (craftable.type === 'building') {
      return $SM.get('game.buildings["' + thingName + '"]', true);
    }
    return $SM.get('stores["' + thingName + '"]', true);
  },

  // ── Perks ─────────────────────────────────────────────────────────────────

  addPerk: function (perk) {
    $SM.set('character.perks["' + perk + '"]', true);
    var perkData = Engine.Perks[perk];
    if (perkData) Notifications.notify(null, perkData.notify);
  },

  hasPerk: function (perk) {
    return !!$SM.get('character.perks["' + perk + '"]');
  },

  // ── Income (passive resource ticks) ───────────────────────────────────────

  setIncome: function (source, data) {
    var current = $SM.get('income["' + source + '"]');
    var normalized = {
      delay: data.delay,
      stores: data.stores,
      lastCollectedAt: current && typeof current.lastCollectedAt === 'number'
        ? current.lastCollectedAt
        : Engine.now()
    };
    $SM.set('income["' + source + '"]', normalized);
    $SM.scheduleIncome(source, normalized);
  },

  scheduleIncome: function (source, data) {
    if (!data || typeof data.delay !== 'number' || data.delay <= 0 || !data.stores) return;
    var intervalMs = data.delay * 1000;
    var lastCollectedAt = typeof data.lastCollectedAt === 'number'
      ? data.lastCollectedAt
      : Engine.now();
    if (lastCollectedAt > Engine.now()) lastCollectedAt = Engine.now();
    if (data.lastCollectedAt !== lastCollectedAt) {
      $SM.set('income["' + source + '"].lastCollectedAt', lastCollectedAt, true);
    }

    Engine.repeat('income.' + source, intervalMs, function (tick) {
      var live = $SM.get('income["' + source + '"]');
      if (!live || !live.stores) {
        Engine.cancelTimer('income.' + source);
        return;
      }
      var stores = {};
      for (var res in live.stores) stores[res] = live.stores[res] * tick.ticks;
      $SM.set('income["' + source + '"].lastCollectedAt', tick.dueAt, true);
      $SM.addM('stores', stores);
    }, {
      scope: 'income',
      lastRunAt: lastCollectedAt
    });
  },

  collectIncome: function () {
    var income = $SM.get('income');
    if (!income) return;
    for (var source in income) $SM.scheduleIncome(source, income[source]);
  },

  // ── Pub/sub helper ────────────────────────────────────────────────────────

  fireUpdate: function (stateName) {
    var cat = stateName.split(/[.\["]/)[0];
    $.Dispatch('stateUpdate').publish({ category: cat, stateName: stateName });
  },

  handleStateUpdates: function (e) { /* modules subscribe individually */ }
};

// Alias
var $SM = window.$SM = StateManager;
