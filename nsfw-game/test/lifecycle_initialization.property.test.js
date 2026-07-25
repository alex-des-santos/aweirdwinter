'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const fc = require('fast-check');
const RuntimeScheduler = require('../script/scheduler.js');

const PROPERTY_SEED = 17009209;
const PROPERTY_CASES = 300;
const MAX_SEQUENCE_LENGTH = 80;
const ROOT = path.resolve(__dirname, '..');

const operationArbitrary = fc.array(fc.constantFrom(
  'engineInit',
  'denInit',
  'parlourInit',
  'unlockParlour',
  'travelDen',
  'travelParlour',
  'disposeDen',
  'disposeParlour',
  'scheduleDen',
  'scheduleParlour',
  'scheduleIncome',
  'scheduleEvent',
  'advanceClock',
  'reloadRehydrate'
), { minLength: 1, maxLength: MAX_SEQUENCE_LENGTH });

function createDomHarness() {
  let nextNodeId = 0;
  const nodes = [];
  const baseNodes = new Set();

  function createNode(tag, id, isBase) {
    const node = {
      uid: ++nextNodeId,
      tag: tag || 'div',
      id: id || null,
      classes: new Set(),
      attrs: Object.create(null),
      styles: Object.create(null),
      text: '',
      parent: null,
      children: [],
      removed: false
    };
    nodes.push(node);
    if (isBase) baseNodes.add(node);
    return node;
  }

  const body = createNode('body', null, true);
  const wrapper = createNode('div', 'wrapper', true);
  const main = createNode('div', 'main', true);
  const header = createNode('div', 'header', true);
  body.children.push(wrapper, main, header);
  wrapper.parent = body;
  main.parent = body;
  header.parent = body;

  function descendants(node) {
    const result = [];
    (node.children || []).forEach(child => {
      if (!child.removed) {
        result.push(child);
        result.push(...descendants(child));
      }
    });
    return result;
  }

  function matches(node, selector) {
    if (!node || node.removed || !selector) return false;
    const token = selector.trim().split(/\s+|>/).filter(Boolean).pop() || '';
    const idMatch = token.match(/#([A-Za-z0-9_-]+)/);
    const classMatches = [...token.matchAll(/\.([A-Za-z0-9_-]+)/g)].map(match => match[1]);
    const tagMatch = token.match(/^[A-Za-z][A-Za-z0-9-]*/);
    if (idMatch && node.id !== idMatch[1]) return false;
    if (tagMatch && node.tag !== tagMatch[0].toLowerCase()) return false;
    if (classMatches.some(className => !node.classes.has(className))) return false;
    return !!(idMatch || tagMatch || classMatches.length || token === '*');
  }

  function select(selector, contextNodes) {
    if (selector === 'body') return [body];
    if (selector && selector.__fakeNode) return [selector.__fakeNode];
    const roots = contextNodes && contextNodes.length ? contextNodes : [body];
    const candidates = [];
    roots.forEach(root => {
      if (matches(root, selector)) candidates.push(root);
      candidates.push(...descendants(root).filter(node => matches(node, selector)));
    });
    return [...new Set(candidates)];
  }

  function detach(node) {
    if (node.parent) node.parent.children = node.parent.children.filter(child => child !== node);
    node.parent = null;
  }

  function attach(node, parent, prepend) {
    if (!node || !parent) return;
    detach(node);
    node.removed = false;
    node.parent = parent;
    if (prepend) parent.children.unshift(node);
    else parent.children.push(node);
  }

  function removeTree(node) {
    node.children.slice().forEach(removeTree);
    detach(node);
    node.removed = true;
  }

  class Collection {
    constructor(elements) {
      this.elements = (elements || []).filter(node => node && !node.removed);
      this.length = this.elements.length;
      this.elements.forEach((node, index) => { this[index] = node; });
    }

    attr(name, value) {
      if (typeof name === 'object') {
        Object.keys(name).forEach(key => this.attr(key, name[key]));
        return this;
      }
      if (value === undefined) {
        const node = this.elements[0];
        return node ? (name === 'id' ? node.id : node.attrs[name]) : undefined;
      }
      this.elements.forEach(node => {
        if (name === 'id') node.id = String(value);
        else node.attrs[name] = value;
      });
      return this;
    }

    addClass(classNames) {
      String(classNames || '').split(/\s+/).filter(Boolean)
        .forEach(className => this.elements.forEach(node => node.classes.add(className)));
      return this;
    }

    removeClass(classNames) {
      String(classNames || '').split(/\s+/).filter(Boolean)
        .forEach(className => this.elements.forEach(node => node.classes.delete(className)));
      return this;
    }

    hasClass(className) {
      return !!this.elements[0] && this.elements[0].classes.has(className);
    }

    text(value) {
      if (value === undefined) return this.elements[0] ? this.elements[0].text : '';
      this.elements.forEach(node => { node.text = String(value); });
      return this;
    }

    appendTo(target) {
      const parent = target instanceof Collection ? target.elements[0] : select(String(target))[0];
      this.elements.forEach(node => attach(node, parent, false));
      return this;
    }

    prependTo(target) {
      const parent = target instanceof Collection ? target.elements[0] : select(String(target))[0];
      this.elements.slice().reverse().forEach(node => attach(node, parent, true));
      return this;
    }

    insertBefore(target) {
      const reference = target instanceof Collection ? target.elements[0] : select(String(target))[0];
      if (!reference || !reference.parent) return this;
      this.elements.forEach(node => {
        detach(node);
        node.parent = reference.parent;
        const index = reference.parent.children.indexOf(reference);
        reference.parent.children.splice(index, 0, node);
      });
      return this;
    }

    children(selector) {
      const children = this.elements.flatMap(node => node.children.filter(child => !child.removed));
      return new Collection(selector ? children.filter(node => matches(node, selector)) : children);
    }

    find(selector) {
      return new Collection(this.elements.flatMap(descendants).filter(node => matches(node, selector)));
    }

    each(callback) {
      this.elements.forEach((node, index) => callback.call(node, index, node));
      return this;
    }

    index(value) {
      const node = value instanceof Collection ? value.elements[0] : value;
      return this.elements.indexOf(node);
    }

    remove() {
      this.elements.slice().forEach(removeTree);
      return this;
    }

    empty() {
      this.elements.forEach(node => node.children.slice().forEach(removeTree));
      return this;
    }

    css(name, value) {
      if (typeof name === 'object') {
        Object.keys(name).forEach(key => this.css(key, name[key]));
        return this;
      }
      if (value === undefined) return this.elements[0] ? (this.elements[0].styles[name] || '') : '';
      this.elements.forEach(node => { node.styles[name] = value; });
      return this;
    }

    width(value) {
      return value === undefined ? Number(this.css('width')) || 0 : this.css('width', value);
    }

    hide() { return this.css('display', 'none'); }
    show() { return this.css('display', 'block'); }
    toggle(show) { return show ? this.show() : this.hide(); }
    animate(styles) { return this.css(styles || {}); }
    stop() { return this; }
    click() { return this; }
    off() { return this; }
    on() { return this; }
    keydown() { return this; }
    keyup() { return this; }
    focus() { return this; }
    select() { return this; }
  }

  function $(selector, context) {
    if (selector instanceof Collection) return selector;
    if (selector && selector.uid) return new Collection([selector]);
    if (selector === windowToken) return new Collection([]);
    if (typeof selector === 'string' && /^<([A-Za-z0-9-]+)>$/.test(selector)) {
      return new Collection([createNode(selector.slice(1, -1).toLowerCase())]);
    }
    const contextNodes = context instanceof Collection ? context.elements : null;
    return new Collection(typeof selector === 'string' ? select(selector, contextNodes) : []);
  }

  const windowToken = { __windowToken: true };

  $.extend = (target, source) => {
    if (source) Object.assign(target, source);
    return target;
  };
  $.inArray = (value, array) => array.indexOf(value);
  $.countId = id => nodes.filter(node => !node.removed && node.id === id).length;
  $.createNode = (tag, id) => new Collection([createNode(tag, id)]);
  $.resetGenerated = () => {
    nodes.filter(node => !baseNodes.has(node) && !node.removed).slice().forEach(removeTree);
    baseNodes.forEach(node => {
      node.children = node.children.filter(child => baseNodes.has(child));
      node.removed = false;
    });
  };

  return { $, Collection, windowToken };
}

function createHarness() {
  const dom = createDomHarness();
  const callbackLists = [];
  const clock = RuntimeScheduler.manualClock(0);
  const callbackCounts = Object.create(null);

  function callbacks() {
    const list = [];
    const api = {
      fire(value) { list.slice().forEach(callback => callback(value)); },
      add(callback) { if (typeof callback === 'function') list.push(callback); },
      remove(callback) {
        for (let index = list.length - 1; index >= 0; index--) {
          if (list[index] === callback) list.splice(index, 1);
        }
      },
      count(callback) { return list.filter(entry => entry === callback).length; },
      clear() { list.length = 0; }
    };
    callbackLists.push(api);
    return api;
  }

  const ctx = {
    console,
    document: {
      title: '',
      styleSheets: [],
      onselectstart: null,
      onmousedown: null,
      createElement: () => ({ getContext: () => ({}) })
    },
    location: { reload() {} },
    Image: function Image() {},
    Storage: undefined,
    localStorage: null,
    Base64: { encode: value => value, decode: value => value },
    RuntimeScheduler,
    StartupAudit: {
      onComplete() {},
      inspect: () => true,
      reportMissing() {}
    },
    Notifications: { init() {}, notify() {}, printQueue() {} },
    Events: {
      handleStateUpdates() {},
      setSceneImage() {},
      init() {
        ctx.Engine.schedule('events.random.next', ctx.Engine.now() + 1000, () => {
          callbackCounts['events.random.next'] = (callbackCounts['events.random.next'] || 0) + 1;
        }, 'events');
        ctx.$.Dispatch('stateUpdate').subscribe(ctx.Events.handleStateUpdates);
      }
    },
    Button: {
      Button: function Button(options) {
        const button = dom.$.createNode('div', options && options.id).addClass('button');
        return button;
      },
      clearCooldown() {},
      cooldown() {},
      setDisabled() {}
    },
    Header: {
      addLocation(text, id) {
        return dom.$.createNode('div', 'location_' + id)
          .addClass('headerButton').text(text).appendTo('div#header');
      }
    },
    State: {},
    $: dom.$,
    jQuery: dom.$,
    setTimeout,
    clearTimeout
  };
  ctx.window = ctx;
  ctx.global = ctx;
  ctx.innerWidth = 700;
  ctx.$.Callbacks = callbacks;

  vm.createContext(ctx);
  ['script/state_gateway.js', 'script/state_manager.js', 'script/content_registry.js',
    'script/den.js', 'script/parlour.js', 'script/engine.js'].forEach(relativePath => {
    vm.runInContext(fs.readFileSync(path.join(ROOT, relativePath), 'utf8'), ctx, {
      filename: relativePath
    });
  });

  ctx.Engine.saveGame = () => ({ ok: true, state: ctx.State });
  ctx.Engine.log = () => {};
  ['updateButton', 'updateStoresView', 'updateIncomeView', 'updateBuildButtons']
    .forEach(method => { ctx.Den[method] = () => {}; });
  ['updateButton', 'updateEmptyState', 'updateStoresView', 'updateIncomeView', 'updateBuildButtons']
    .forEach(method => { ctx.Parlour[method] = () => {}; });

  function defaultState() {
    const state = ctx.StateGateway.createDefaultState();
    state.features.location = { den: true, parlour: false };
    state.stores = { wine: 20, coin: 20, charm: 20, cloth: 20 };
    state.income = {
      host: { delay: 1, stores: { coin: 1 }, lastCollectedAt: clock.now() }
    };
    state.game = {
      splashSeen: true,
      buildings: { parlour: 0 },
      companion: { level: -1 }
    };
    state.config = {};
    return state;
  }

  function countSubscriptions(callback) {
    return callbackLists.reduce((total, list) => total + list.count(callback), 0);
  }

  function assertLifecycleInvariants(trace) {
    const scheduler = ctx.Engine.scheduler;
    const entries = scheduler ? Object.values(scheduler.entries) : [];
    const keys = entries.map(entry => entry.key);
    assert.equal(new Set(keys).size, keys.length, `${trace}: duplicate logical timer key`);
    assert.equal(clock.pendingCount(), entries.length, `${trace}: orphan or duplicate clock timer`);
    assert.equal(new Set(entries.map(entry => entry.handle)).size, entries.length,
      `${trace}: timer entries must own distinct active handles`);

    for (const location of [ctx.Den, ctx.Parlour]) {
      assert.ok(dom.$.countId(location.id + 'Panel') <= 1,
        `${trace}: ${location.id} owns more than one live panel`);
      assert.ok(dom.$.countId('location_' + location.id) <= 1,
        `${trace}: ${location.id} owns more than one live tab`);
      assert.ok(countSubscriptions(location.handleStateUpdates) <= 1,
        `${trace}: ${location.id} owns more than one live state subscription`);
      if (!location._initialized) {
        assert.equal(dom.$.countId(location.id + 'Panel'), 0,
          `${trace}: disposed ${location.id} retained its panel`);
        assert.equal(dom.$.countId('location_' + location.id), 0,
          `${trace}: disposed ${location.id} retained its tab`);
        assert.equal(countSubscriptions(location.handleStateUpdates), 0,
          `${trace}: disposed ${location.id} retained its subscription`);
      }
    }
  }

  function scheduleCounted(key, scope, repeat) {
    const callback = () => {
      callbackCounts[key] = (callbackCounts[key] || 0) + 1;
    };
    if (repeat) {
      ctx.Engine.repeat(key, 1000, callback, { scope, lastRunAt: ctx.Engine.now() });
    } else {
      ctx.Engine.schedule(key, ctx.Engine.now() + 1000, callback, scope);
    }
  }

  function resetPageRuntime(snapshot) {
    if (ctx.Den._initialized) ctx.Den.dispose();
    if (ctx.Parlour._initialized) ctx.Parlour.dispose();
    if (ctx.Engine.scheduler) ctx.Engine.scheduler.dispose();
    assert.equal(clock.pendingCount(), 0, 'reload: runtime disposal must clear every timer scope');
    callbackLists.forEach(list => list.clear());
    callbackLists.length = 0;
    dom.$.resetGenerated();
    ctx.Engine.topics = {};
    ctx.Engine._initialized = false;
    ctx.Engine.activeModule = null;
    ctx.Engine.scheduler = null;
    ctx.Engine.clock = null;
    ctx.Engine.rng = null;
    ctx.Engine.init({
      state: snapshot,
      clock,
      rng: RuntimeScheduler.seededRng('property-17-runtime')
    });
  }

  ctx.State = defaultState();

  function run(operations) {
    operations.forEach((operation, index) => {
      const trace = `step ${index + 1}/${operations.length} (${operation}); sequence=${JSON.stringify(operations)}`;
      const beforeCallbacks = { ...callbackCounts };

      switch (operation) {
        case 'engineInit':
          ctx.Engine.init({
            state: ctx.State,
            clock,
            rng: RuntimeScheduler.seededRng('property-17-runtime')
          });
          break;
        case 'denInit':
          if (!ctx.Engine.scheduler) ctx.Engine.configureRuntime({ clock });
          ctx.Den.init();
          break;
        case 'parlourInit':
          if (!ctx.Engine.scheduler) ctx.Engine.configureRuntime({ clock });
          ctx.Parlour.init();
          break;
        case 'unlockParlour':
          if (!ctx.Engine.scheduler) ctx.Engine.configureRuntime({ clock });
          ctx.$SM.set('game.buildings["parlour"]', 1);
          ctx.Den.unlockParlour();
          break;
        case 'travelDen':
          if (ctx.Den._initialized) ctx.Engine.travelTo(ctx.Den);
          break;
        case 'travelParlour':
          if (ctx.Parlour._initialized) ctx.Engine.travelTo(ctx.Parlour);
          break;
        case 'disposeDen':
          ctx.Den.dispose();
          assert.ok(!Object.values(ctx.Engine.scheduler ? ctx.Engine.scheduler.entries : {})
            .some(entry => entry.scope === 'den'), `${trace}: Den scope survived disposal`);
          break;
        case 'disposeParlour':
          ctx.Parlour.dispose();
          assert.ok(!Object.values(ctx.Engine.scheduler ? ctx.Engine.scheduler.entries : {})
            .some(entry => entry.scope === 'parlour'), `${trace}: Parlour scope survived disposal`);
          break;
        case 'scheduleDen':
          if (ctx.Den._initialized) scheduleCounted('den.lifecycle.probe', 'den', false);
          break;
        case 'scheduleParlour':
          if (ctx.Parlour._initialized) scheduleCounted('parlour.lifecycle.probe', 'parlour', false);
          break;
        case 'scheduleIncome':
          if (!ctx.Engine.scheduler) ctx.Engine.configureRuntime({ clock });
          scheduleCounted('income.host', 'income', true);
          break;
        case 'scheduleEvent':
          if (!ctx.Engine.scheduler) ctx.Engine.configureRuntime({ clock });
          scheduleCounted('events.random.next', 'events', false);
          break;
        case 'advanceClock':
          clock.advanceBy(1000);
          Object.keys(callbackCounts).forEach(key => {
            const delta = callbackCounts[key] - (beforeCallbacks[key] || 0);
            assert.ok(delta <= 1, `${trace}: ${key} fired ${delta} times in one logical interval`);
          });
          break;
        case 'reloadRehydrate':
          resetPageRuntime(JSON.parse(JSON.stringify(ctx.State)));
          break;
        default:
          throw new Error(`unknown generated operation: ${operation}`);
      }

      assertLifecycleInvariants(trace);
    });

    if (ctx.Den._initialized) ctx.Den.dispose();
    if (ctx.Parlour._initialized) ctx.Parlour.dispose();
    if (ctx.Engine.scheduler) ctx.Engine.scheduler.dispose();
    assert.equal(clock.pendingCount(), 0, 'final disposal must leave no active timer instances');
  }

  return { run };
}

function assertWithReproduction(property) {
  const details = fc.check(property, {
    seed: PROPERTY_SEED,
    numRuns: PROPERTY_CASES,
    verbose: true
  });
  if (!details.failed) return;

  const failure = details.errorInstance || details.error;
  const failureStack = failure && failure.stack ? failure.stack : String(failure);
  throw new Error(
    `Property 17 failed (seed=${PROPERTY_SEED}, path=${JSON.stringify(details.counterexamplePath)}, ` +
    `numRuns=${PROPERTY_CASES}, counterexample=${JSON.stringify(details.counterexample)}). ` +
    'Reproduce with: node --test test/lifecycle_initialization.property.test.js\n' +
    failureStack
  );
}

// **Validates: Requirements 12.4**
test(`Property 17: unique initialization (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  assertWithReproduction(fc.property(operationArbitrary, operations => {
    createHarness().run(operations);
  }));
});
