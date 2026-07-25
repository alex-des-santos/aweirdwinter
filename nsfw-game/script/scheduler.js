(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RuntimeScheduler = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var MAX_DELAY = 2147483647;

  function systemClock() {
    return {
      now: function () { return Date.now(); },
      setTimeout: function (callback, delay) { return root.setTimeout(callback, delay); },
      clearTimeout: function (handle) { root.clearTimeout(handle); }
    };
  }

  function manualClock(startAt) {
    var current = startAt == null ? 0 : startAt;
    if (typeof current !== 'number' || !isFinite(current)) {
      throw new TypeError('manual clock startAt must be a finite timestamp');
    }
    var nextId = 0;
    var pending = Object.create(null);

    function nextDueAtOrBefore(target) {
      var selected = null;
      var ids = Object.keys(pending);
      for (var i = 0; i < ids.length; i++) {
        var candidate = pending[ids[i]];
        if (candidate.dueAt <= target && (!selected ||
            candidate.dueAt < selected.dueAt ||
            (candidate.dueAt === selected.dueAt && candidate.id < selected.id))) {
          selected = candidate;
        }
      }
      return selected;
    }

    function advanceTo(target) {
      if (typeof target !== 'number' || !isFinite(target) || target < current) {
        throw new RangeError('manual clock cannot move backwards');
      }
      var executions = 0;
      var timer;
      while ((timer = nextDueAtOrBefore(target))) {
        delete pending[timer.id];
        current = Math.max(current, timer.dueAt);
        timer.callback();
        executions++;
        if (executions > 100000) throw new Error('manual clock callback limit exceeded');
      }
      current = target;
      return executions;
    }

    return {
      now: function () { return current; },
      setTimeout: function (callback, delay) {
        if (typeof callback !== 'function') throw new TypeError('callback must be a function');
        if (typeof delay !== 'number' || !isFinite(delay)) {
          throw new TypeError('delay must be finite');
        }
        var id = ++nextId;
        pending[id] = { id: id, dueAt: current + Math.max(0, delay), callback: callback };
        return id;
      },
      clearTimeout: function (handle) { delete pending[handle]; },
      advanceBy: function (elapsed) {
        if (typeof elapsed !== 'number' || !isFinite(elapsed) || elapsed < 0) {
          throw new RangeError('elapsed must be a non-negative finite number');
        }
        return advanceTo(current + elapsed);
      },
      advanceTo: advanceTo,
      pendingCount: function () { return Object.keys(pending).length; }
    };
  }

  function systemRng() {
    return { next: function () { return Math.random(); } };
  }

  function hashSeed(seed) {
    if (typeof seed === 'number' && isFinite(seed)) return seed >>> 0;
    var text = String(seed);
    var hash = 2166136261;
    for (var i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }

  function seededRng(seed) {
    var state = hashSeed(seed);
    return {
      next: function () {
        state = (state + 0x6D2B79F5) >>> 0;
        var value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
      }
    };
  }

  function assertAdapter(adapter, methods, name) {
    if (!adapter) throw new TypeError(name + ' adapter is required');
    for (var i = 0; i < methods.length; i++) {
      if (typeof adapter[methods[i]] !== 'function') {
        throw new TypeError(name + ' adapter must implement ' + methods[i] + '()');
      }
    }
  }

  function Scheduler(options) {
    options = options || {};
    this.clock = options.clock || systemClock();
    this.rng = options.rng || systemRng();
    assertAdapter(this.clock, ['now', 'setTimeout', 'clearTimeout'], 'clock');
    assertAdapter(this.rng, ['next'], 'rng');
    this.entries = Object.create(null);
    this.generation = 0;
  }

  Scheduler.prototype.now = function () {
    return this.clock.now();
  };

  Scheduler.prototype.random = function () {
    var value = this.rng.next();
    if (typeof value !== 'number' || !isFinite(value) || value < 0 || value >= 1) {
      throw new RangeError('rng.next() must return a finite number in [0,1)');
    }
    return value;
  };

  Scheduler.prototype._validateKey = function (key) {
    if (typeof key !== 'string' || key.length === 0) {
      throw new TypeError('timer key must be a non-empty string');
    }
  };

  Scheduler.prototype._arm = function (entry) {
    var scheduler = this;
    var remaining = Math.max(0, entry.dueAt - scheduler.now());
    entry.handle = scheduler.clock.setTimeout(function () {
      if (scheduler.entries[entry.key] !== entry) return;
      if (scheduler.now() < entry.dueAt) {
        scheduler._arm(entry);
        return;
      }

      if (entry.intervalMs == null) {
        delete scheduler.entries[entry.key];
        entry.callback({
          key: entry.key,
          dueAt: entry.dueAt,
          now: scheduler.now(),
          ticks: 1
        });
        return;
      }

      var now = scheduler.now();
      var ticks = Math.max(1, Math.floor((now - entry.lastRunAt) / entry.intervalMs));
      entry.lastRunAt += ticks * entry.intervalMs;
      entry.dueAt = entry.lastRunAt + entry.intervalMs;
      entry.callback({
        key: entry.key,
        dueAt: entry.lastRunAt,
        now: now,
        ticks: ticks
      });
      if (scheduler.entries[entry.key] === entry) scheduler._arm(entry);
    }, Math.min(remaining, MAX_DELAY));
  };

  Scheduler.prototype.schedule = function (key, dueAt, callback, options) {
    this._validateKey(key);
    if (typeof dueAt !== 'number' || !isFinite(dueAt)) {
      throw new TypeError('dueAt must be a finite timestamp');
    }
    if (typeof callback !== 'function') throw new TypeError('callback must be a function');
    this.cancel(key);
    var entry = {
      key: key,
      dueAt: dueAt,
      callback: callback,
      scope: options && options.scope || null,
      intervalMs: null,
      generation: ++this.generation,
      handle: null
    };
    this.entries[key] = entry;
    this._arm(entry);
    return key;
  };

  Scheduler.prototype.repeat = function (key, intervalMs, callback, options) {
    this._validateKey(key);
    if (typeof intervalMs !== 'number' || !isFinite(intervalMs) || intervalMs <= 0) {
      throw new TypeError('intervalMs must be a positive finite number');
    }
    if (typeof callback !== 'function') throw new TypeError('callback must be a function');
    options = options || {};
    var lastRunAt = options.lastRunAt;
    if (typeof lastRunAt !== 'number' || !isFinite(lastRunAt)) lastRunAt = this.now();
    this.cancel(key);
    var entry = {
      key: key,
      dueAt: lastRunAt + intervalMs,
      lastRunAt: lastRunAt,
      intervalMs: intervalMs,
      callback: callback,
      scope: options.scope || null,
      generation: ++this.generation,
      handle: null
    };
    this.entries[key] = entry;
    this._arm(entry);
    return key;
  };

  Scheduler.prototype.cancel = function (key) {
    var entry = this.entries[key];
    if (!entry) return false;
    delete this.entries[key];
    if (entry.handle != null) this.clock.clearTimeout(entry.handle);
    return true;
  };

  Scheduler.prototype.isScheduled = function (key) {
    return !!this.entries[key];
  };

  Scheduler.prototype.scheduledAt = function (key) {
    return this.entries[key] ? this.entries[key].dueAt : null;
  };

  Scheduler.prototype.disposeScope = function (scope) {
    var keys = Object.keys(this.entries);
    var disposed = 0;
    for (var i = 0; i < keys.length; i++) {
      if (this.entries[keys[i]] && this.entries[keys[i]].scope === scope) {
        if (this.cancel(keys[i])) disposed++;
      }
    }
    return disposed;
  };

  Scheduler.prototype.dispose = function () {
    var keys = Object.keys(this.entries);
    for (var i = 0; i < keys.length; i++) this.cancel(keys[i]);
  };

  return {
    Scheduler: Scheduler,
    systemClock: systemClock,
    manualClock: manualClock,
    systemRng: systemRng,
    seededRng: seededRng
  };
}));
