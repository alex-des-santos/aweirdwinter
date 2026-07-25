#!/usr/bin/env node
/**
 * nsfw-game/test/run.js
 * Phase 3 — Logic unit tests (no browser required)
 *
 * Runs pure-logic assertions via Node.js vm sandbox from the game root:
 *   node test/run.js
 */
'use strict';

const vm   = require('vm');
const fs   = require('fs');
const path = require('path');
const RuntimeScheduler = require(process.cwd() + '/script/scheduler.js');
const testClock = RuntimeScheduler.manualClock(0);
const testScheduler = new RuntimeScheduler.Scheduler({
  clock: testClock,
  rng: RuntimeScheduler.seededRng('node-runner')
});
let anonymousTimerId = 0;

// ── Result tracking ────────────────────────────────────────────────────────
let passed = 0, failed = 0;

function ok(label, cond, detail) {
  if (cond) {
    process.stdout.write('  \u2713 ' + label + '\n');
    passed++;
  } else {
    process.stderr.write('  \u2717 ' + label + (detail ? ' \u2014 ' + detail : '') + '\n');
    failed++;
  }
}

function section(title) {
  console.log('\n\u2500\u2500 ' + title);
}

// ── Minimal browser stubs ──────────────────────────────────────────────────
// All globals the game scripts reference at load-time or in lazy functions.
const ctx = {
  // Core browser globals
  console,
  setTimeout:   (fn) => { /* noop — timers not needed for unit tests */ return 0; },
  setInterval:  () => 0,
  clearTimeout: () => {},
  clearInterval: () => {},

  // Game state root
  State: {},

  // Engine stub — only the methods called by $SM
  Engine: {
    log:      () => {},
    saveGame: () => {},
    now:      () => testScheduler.now(),
    random:   () => testScheduler.random(),
    schedule: (key, dueAt, callback, scope) =>
      testScheduler.schedule(key, dueAt, callback, { scope }),
    repeat:   (key, intervalMs, callback, options) =>
      testScheduler.repeat(key, intervalMs, callback, options),
    cancelTimer: key => testScheduler.cancel(key),
    disposeTimerScope: scope => testScheduler.disposeScope(scope),
    setTimeout: (callback, delay, skipDouble, key, scope) =>
      testScheduler.schedule(
        key || 'test.timeout.' + (++anonymousTimerId),
        testScheduler.now() + delay,
        callback,
        { scope }
      ),
    setInterval: (callback, intervalMs, skipDouble, key, scope) =>
      testScheduler.repeat(
        key || 'test.interval.' + (++anonymousTimerId),
        intervalMs,
        callback,
        { scope, lastRunAt: testScheduler.now() }
      ),
    MAX_STORE: 99999999999999,
    options:  { doubleTime: false },
    _debug:   false,
    Perks: {
      'silver tongue': { name: 'silver tongue', notify: 'test perk' }
    }
  },

  // Notifications stub
  Notifications: { notify: () => {} },

  // jQuery stub — only the subset used at load/init time
  $: {
    extend: (a, b) => { if (b) Object.assign(a, b); return a; },
    Dispatch: () => ({
      subscribe:   () => {},
      publish:     () => {},
      unsubscribe: () => {}
    }),
    Callbacks: () => ({
      fire:   () => {},
      add:    () => {},
      remove: () => {}
    })
  },

  // Events namespace — populated by event files
  Events: { Global: [], Den: [] }
};

// window / global aliases expected by the scripts
ctx.window = ctx;
ctx.global  = ctx;

vm.createContext(ctx);

// ── File loader ────────────────────────────────────────────────────────────
const root = process.cwd();
if (path.resolve(root) !== path.resolve(__dirname, '..')) {
  console.error('run this command from the nsfw-game directory: node test/run.js');
  process.exit(2);
}

function load(relPath) {
  const full = path.join(root, relPath);
  try {
    vm.runInContext(fs.readFileSync(full, 'utf8'), ctx);
  } catch (e) {
    console.error('  \u2717 LOAD ERROR in', path.basename(full) + ':', e.message);
    failed++;
  }
}

// Load in dependency order
load('script/state_gateway.js');       // safe state paths, schemas, migrations, save transactions
load('script/state_manager.js');       // defines StateManager, $SM
load('script/content_registry.js');    // pure registries and validators
load('script/game_coordinator.js');     // application lifecycle and milestone locks
load('script/district_economy.js');     // pure population and production domain
load('script/expedition_service.js');   // pure loadout and expedition transactions
load('script/world_service.js');        // seeded persistent World domain
load('script/events.js');              // defines the event runtime
load('script/den.js');                 // defines and registers Den
load('script/parlour.js');             // defines and registers Parlour
load('script/district.js');            // defines and registers District
load('script/world.js');               // defines and registers persistent World

// Every event module is loaded and discovered automatically. Adding a file or
// pool therefore opts it into all structural and transition checks below.
fs.readdirSync(path.join(root, 'script', 'events'))
  .filter(name => name.endsWith('.js'))
  .sort()
  .forEach(name => load(path.join('script', 'events', name)));
ctx.ContentRegistry.discoverEvents(ctx.Events);

// Convenient aliases
const $SM              = ctx.$SM;
const Den              = ctx.Den;
const Parlour          = ctx.Parlour;
const District         = ctx.District;
const DistrictEconomy  = ctx.DistrictEconomy;
const ExpeditionService = ctx.ExpeditionService;
const WorldService     = ctx.WorldService;
const World            = ctx.World;
const ContentRegistry  = ctx.ContentRegistry;
const LocationRegistry = ctx.LocationRegistry;
const GlobalEvts       = ContentRegistry.eventsForScope('global');
const DenEvts          = ContentRegistry.eventsForScope('den');
const EventPools       = ['global', 'den', 'parlour', 'district', 'world', 'final']
  .map(scope => [scope, ContentRegistry.eventsForScope(scope)])
  .filter(([, pool]) => pool.length > 0);

require('./content_registry.test.js')({
  ok, section, ctx, root, fs, path, $SM, Den, Parlour,
  ContentRegistry, LocationRegistry, EventPools
});
require('./game_coordinator.test.js')({ ok, section, ctx, root, fs, path });
require('./district.test.js')({
  ok, section, ctx, $SM, District, DistrictEconomy,
  ContentRegistry, LocationRegistry, Parlour
});
require('./expedition_world.test.js')({
  ok, section, ctx, $SM, ExpeditionService, WorldService, World,
  ContentRegistry, LocationRegistry
});
require('./scheduler.test.js')({ ok, section });
require('./state_gateway.test.js')({ ok, section });
require('./foundation_ui.test.js')({
  ok, section, ctx, root, fs, path, $SM, Den, Parlour
});

// ═══════════════════════════════════════════════════════════════════════════
// 1. StateManager — set / get basics
// ═══════════════════════════════════════════════════════════════════════════
section('1. StateManager — set / get / add');
ctx.State = {};
$SM.init();

$SM.set('stores.wine', 10);
ok('set then get returns same value',  $SM.get('stores.wine') === 10);

$SM.add('stores.wine', 5);
ok('add increments correctly',         $SM.get('stores.wine') === 15);

$SM.set('stores.wine', -99);
ok('stores clamped to 0 (no negatives)', $SM.get('stores.wine') === 0);

ok('get with noDefault=true returns 0 for missing', $SM.get('stores.__missing__', true) === 0);
ok('get without noDefault returns undefined for missing', $SM.get('stores.__missing__') === undefined);

// MAX_STORE cap
$SM.set('stores.coin', ctx.Engine.MAX_STORE + 1);
ok('values capped at MAX_STORE', $SM.get('stores.coin') === ctx.Engine.MAX_STORE);

// ═══════════════════════════════════════════════════════════════════════════
// 2. StateManager — NaN guard
// ═══════════════════════════════════════════════════════════════════════════
section('2. StateManager — NaN guard');
$SM.set('stores.charm', 0);
$SM.set('stores.charm', NaN);          // corrupt it
const addErr = $SM.add('stores.charm', 1);
ok('add returns 0 on success after NaN reset', addErr === 0);
ok('value is numeric after NaN recovery', !isNaN($SM.get('stores.charm')));

// ═══════════════════════════════════════════════════════════════════════════
// 3. StateManager — addM / setM
// ═══════════════════════════════════════════════════════════════════════════
section('3. StateManager — addM / setM');
// Fresh slate so previous sections don't bleed into expected values
ctx.State = {};
$SM.init();
$SM.addM('stores', { wine: 5, charm: 3 });
ok('addM sets wine',  $SM.get('stores["wine"]',  true) === 5);
ok('addM sets charm', $SM.get('stores["charm"]', true) === 3);

$SM.setM('stores', { coin: 20 });
ok('setM sets coin', $SM.get('stores["coin"]', true) === 20);

// ═══════════════════════════════════════════════════════════════════════════
// 4. StateManager — setget / remove
// ═══════════════════════════════════════════════════════════════════════════
section('4. StateManager — setget / remove');
const val = $SM.setget('stores["temp"]', 42);
ok('setget returns the newly set value', val === 42);
ok('setget also persists the value',     $SM.get('stores["temp"]') === 42);

$SM.remove('stores["temp"]');
ok('remove erases the key', $SM.get('stores["temp"]') === undefined);

// ═══════════════════════════════════════════════════════════════════════════
// 5. StateManager — perks
// ═══════════════════════════════════════════════════════════════════════════
section('5. StateManager — perks');
$SM.addPerk('silver tongue');
ok('addPerk persists to character.perks', $SM.get('character.perks["silver tongue"]') === true);
ok('hasPerk returns true after addPerk',  $SM.hasPerk('silver tongue') === true);
ok('hasPerk returns false for unknown',   $SM.hasPerk('__no_perk__') === false);

// ═══════════════════════════════════════════════════════════════════════════
// 6. Den.CandleEnum — fromInt
// ═══════════════════════════════════════════════════════════════════════════
section('6. Den.CandleEnum — fromInt (all 5 states)');
const CE = Den.CandleEnum;
ok('Dead       value=0, text="dead"',        CE.fromInt(0)?.text === 'dead');
ok('Dim        value=1, text="dim"',         CE.fromInt(1)?.text === 'dim');
ok('Flickering value=2, text="flickering"',  CE.fromInt(2)?.text === 'flickering');
ok('Warm       value=3, text="warm"',        CE.fromInt(3)?.text === 'warm');
ok('Blazing    value=4, text="blazing"',     CE.fromInt(4)?.text === 'blazing');
ok('invalid int returns null',               CE.fromInt(99) === null);

// ═══════════════════════════════════════════════════════════════════════════
// 7. Den.AtmosEnum — fromInt
// ═══════════════════════════════════════════════════════════════════════════
section('7. Den.AtmosEnum — fromInt (all 5 states)');
const AE = Den.AtmosEnum;
ok('Cold        value=0, text="cold"',        AE.fromInt(0)?.text === 'cold');
ok('Cool        value=1, text="cool"',        AE.fromInt(1)?.text === 'cool');
ok('Comfortable value=2, text="comfortable"', AE.fromInt(2)?.text === 'comfortable');
ok('Warm        value=3, text="warm"',        AE.fromInt(3)?.text === 'warm');
ok('Intimate    value=4, text="intimate"',    AE.fromInt(4)?.text === 'intimate');
ok('invalid int returns null',                AE.fromInt(99) === null);

// ═══════════════════════════════════════════════════════════════════════════
// 8. Den.Craftables — structure
// ═══════════════════════════════════════════════════════════════════════════
section('8. Den.Craftables — structure validation');
// 'special' is a legitimate type used for unique one-off items (compass, key card, pass…)
const VALID_TYPES = new Set(['building', 'tool', 'upgrade', 'weapon', 'good', 'special']);

// Seed minimal state so cost() functions that read $SM don't crash
ctx.State = {};
$SM.init();
$SM.set('game.buildings["lounger"]', 0);
$SM.set('game.buildings["hut"]', 0);

for (const [key, c] of Object.entries(Den.Craftables)) {
  ok(`${key}: type is valid`, VALID_TYPES.has(c.type), `got "${c.type}"`);
  let costResult;
  try { costResult = c.cost(); } catch(e) { costResult = null; }
  ok(`${key}: cost() returns an object`, typeof costResult === 'object' && costResult !== null);
  ok(`${key}: cost() has ≥1 resource`,   costResult && Object.keys(costResult).length >= 1);
  if (c.maximum !== undefined) {
    ok(`${key}: maximum is a positive integer`, Number.isInteger(c.maximum) && c.maximum > 0);
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 9. Den.TradeGoods — structure
// ═══════════════════════════════════════════════════════════════════════════
section('9. Den.TradeGoods — structure validation');
for (const [key, g] of Object.entries(Den.TradeGoods)) {
  ok(`${key}: type is valid`, VALID_TYPES.has(g.type), `got "${g.type}"`);
  let costResult;
  try { costResult = g.cost(); } catch(e) { costResult = null; }
  ok(`${key}: cost() returns an object`, typeof costResult === 'object' && costResult !== null);
  ok(`${key}: cost() has ≥1 resource`,   costResult && Object.keys(costResult).length >= 1);
}

// ═══════════════════════════════════════════════════════════════════════════
// 10. Events.Global — pool structure
// ═══════════════════════════════════════════════════════════════════════════
section('10. Events.Global — pool structure');
ok('is an array',   Array.isArray(GlobalEvts));
ok('is non-empty',  GlobalEvts.length > 0, `got ${GlobalEvts.length} events`);

for (const evt of GlobalEvts) {
  const lbl = `"${evt.title}"`;
  ok(`${lbl}: title is a non-empty string`, typeof evt.title === 'string' && evt.title.length > 0);
  ok(`${lbl}: isAvailable is a function`,   typeof evt.isAvailable === 'function');
  ok(`${lbl}: has scenes.start`,            typeof evt.scenes?.start === 'object');
}

// ═══════════════════════════════════════════════════════════════════════════
// 11. Events.Den — pool structure
// ═══════════════════════════════════════════════════════════════════════════
section('11. Events.Den — pool structure');
ok('is an array',   Array.isArray(DenEvts));
ok('is non-empty',  DenEvts.length > 0, `got ${DenEvts.length} events`);

for (const evt of DenEvts) {
  const lbl = `"${evt.title}"`;
  ok(`${lbl}: title is a non-empty string`, typeof evt.title === 'string' && evt.title.length > 0);
  ok(`${lbl}: isAvailable is a function`,   typeof evt.isAvailable === 'function');
  ok(`${lbl}: has scenes.start`,            typeof evt.scenes?.start === 'object');
}

// ═══════════════════════════════════════════════════════════════════════════
// 12. Scene structure — deep validation
// ═══════════════════════════════════════════════════════════════════════════
section('12. Scene structure — text / buttons / loot integrity');

function validateScenes(pool, poolName) {
  for (const evt of pool) {
    for (const [sName, scene] of Object.entries(evt.scenes)) {
      const lbl = `${poolName}/"${evt.title}"/${sName}`;

      // Every non-combat scene needs a text array
      if (!scene.combat) {
        ok(`${lbl}: text is an array`, Array.isArray(scene.text), 'missing text');
        ok(`${lbl}: text has ≥1 entry`, Array.isArray(scene.text) && scene.text.length > 0);
      }

      // Validate buttons
      if (scene.buttons) {
        ok(`${lbl}: buttons is object`, typeof scene.buttons === 'object');
        for (const [btnId, btn] of Object.entries(scene.buttons)) {
          const bLbl = `${lbl}/btn:"${btnId}"`;
          ok(`${bLbl}: has text string`, typeof btn.text === 'string' && btn.text.length > 0);

          // Validate cost object if present
          if (btn.cost) {
            ok(`${bLbl}: cost is an object`, typeof btn.cost === 'object');
            for (const [res, amt] of Object.entries(btn.cost)) {
              ok(`${bLbl}: cost["${res}"] is a positive number`,
                typeof amt === 'number' && amt > 0, `got ${amt}`);
            }
          }
        }
      }

      // Validate loot if present
      if (scene.loot) {
        ok(`${lbl}: loot is an object`, typeof scene.loot === 'object');
        for (const [item, spec] of Object.entries(scene.loot)) {
          ok(`${lbl}/loot["${item}"]: chance is 0–1`,
            typeof spec.chance === 'number' && spec.chance > 0 && spec.chance <= 1);
          ok(`${lbl}/loot["${item}"]: min <= max`,
            typeof spec.min === 'number' && typeof spec.max === 'number' && spec.min <= spec.max);
        }
      }
    }
  }
}

validateScenes(GlobalEvts, 'Global');
validateScenes(DenEvts,    'Den');

// ═══════════════════════════════════════════════════════════════════════════
// 13. nextScene probability maps — validity
// ═══════════════════════════════════════════════════════════════════════════
section('13. nextScene probability maps — keys in (0, 1], max key === 1');

function checkProbMaps(pool, poolName) {
  for (const evt of pool) {
    for (const [sName, scene] of Object.entries(evt.scenes)) {
      if (!scene.buttons) continue;
      for (const [btnId, btn] of Object.entries(scene.buttons)) {
        const ns = btn.nextScene;
        // Only validate object-form maps, not string literals like 'end'
        if (typeof ns !== 'object' || ns === null) continue;
        const keys = Object.keys(ns).map(Number);
        const lbl  = `${poolName}/"${evt.title}"/${sName}/"${btnId}"`;
        ok(`${lbl}: all probability keys are 0–1`,
          keys.every(k => k > 0 && k <= 1));
        ok(`${lbl}: max key equals 1.0`,
          Math.abs(Math.max(...keys) - 1) < 0.001, `max=${Math.max(...keys)}`);
        const vals = Object.values(ns);
        ok(`${lbl}: all nextScene values are strings`,
          vals.every(v => typeof v === 'string'));
      }
    }
  }
}

checkProbMaps(GlobalEvts, 'Global');
checkProbMaps(DenEvts,    'Den');

// ═══════════════════════════════════════════════════════════════════════════
// 14. Bonus — referenced scenes actually exist
// ═══════════════════════════════════════════════════════════════════════════
section('14. nextScene references — target scenes exist in same event');

function checkSceneRefs(pool, poolName) {
  for (const evt of pool) {
    const sceneNames = new Set(Object.keys(evt.scenes));
    for (const [sName, scene] of Object.entries(evt.scenes)) {
      if (!scene.buttons) continue;
      for (const [btnId, btn] of Object.entries(scene.buttons)) {
        const ns   = btn.nextScene;
        const lbl  = `${poolName}/"${evt.title}"/${sName}/"${btnId}"`;
        const targets = typeof ns === 'string'
          ? [ns]
          : typeof ns === 'object' && ns !== null
            ? Object.values(ns)
            : [];
        for (const target of targets) {
          if (target === 'end') continue; // 'end' is a keyword, not a scene name
          ok(`${lbl} → "${target}" scene exists`, sceneNames.has(target),
            `scenes: [${[...sceneNames].join(', ')}]`);
        }
      }
    }
  }
}

checkSceneRefs(GlobalEvts, 'Global');
checkSceneRefs(DenEvts,    'Den');

// ═══════════════════════════════════════════════════════════════════════════
// Summary
// ═══════════════════════════════════════════════════════════════════════════
const line = '\u2500'.repeat(50);
console.log('\n' + line);
console.log(`  Results: ${passed} passed, ${failed} failed`);
console.log(line + '\n');
process.exit(failed > 0 ? 1 : 0);
