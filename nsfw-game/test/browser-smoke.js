/**
 * browser-smoke.js — Phase 4 smoke test
 * ======================================
 * Copy-paste the entire contents into the browser DevTools console
 * after opening: http://127.0.0.1:8080/index.html
 *
 * Prerequisite: from the game root, run
 * `.venv\Scripts\python.exe tools\static_server.py`.
 * A fresh game (cleared localStorage) gives the cleanest results.
 * To reset: localStorage.removeItem('redDenState'); location.reload()
 */
(function() {
  'use strict';

  let pass = 0, fail = 0;
  const results = [];

  function ok(label, cond, detail) {
    const sym = cond ? '✓' : '✗';
    const msg = `  ${sym} ${label}${detail ? ' — ' + detail : ''}`;
    results.push({ pass: cond, msg });
    cond ? pass++ : fail++;
  }

  function section(title) {
    results.push({ section: true, msg: '\n── ' + title });
  }

  // ── 1. Global module presence ─────────────────────────────────────────────
  section('1. Global modules defined');
  ok('window.Engine',        typeof Engine        === 'object');
  ok('window.StateGateway',  typeof StateGateway  === 'object');
  ok('window.$SM',           typeof $SM           === 'object');
  ok('window.Events',        typeof Events        === 'object');
  ok('window.Den',           typeof Den           === 'object');
  ok('window.Notifications', typeof Notifications === 'object');
  ok('window.Header',        typeof Header        === 'object');
  ok('window.Button',        typeof Button        === 'object');
  ok('window.State',         typeof State         === 'object');

  // ── 2. State categories exist ─────────────────────────────────────────────
  section('2. State root categories');
  ok('State.meta.schemaVersion is current',
    State.meta && State.meta.schemaVersion === StateGateway.CURRENT_SCHEMA_VERSION);
  ['features', 'stores', 'game', 'income', 'character', 'config', 'cooldown']
    .forEach(cat => ok(`State.${cat} is an object`, typeof State[cat] === 'object'));

  // ── 3. DOM — required elements present ───────────────────────────────────
  section('3. DOM elements');
  const domChecks = [
    ['#wrapper',          'wrapper div'],
    ['#main',             'main panel'],
    ['#locationSlider',   'location slider'],
    ['#denPanel',         'den panel (first location)'],
    ['#notifications',    'notification log'],
    ['#storesContainer',  'stores sidebar'],
    ['#lightButton',      '"light candles" button'],
    ['#stokeButton',      '"add oil" button'],
    ['#header',           'header tabs'],
    ['#location_den',     '"The Red Den" header tab']
  ];
  domChecks.forEach(([sel, lbl]) =>
    ok(`${lbl} (${sel})`, document.querySelector(sel) !== null)
  );

  // ── 4. Initial game state — fresh start ────────────────────────────────────
  section('4. Initial game state');
  ok('features.location.den is true',
    $SM.get('features.location.den') === true);
  ok('game.candles.value === 0 (Dead)',
    $SM.get('game.candles.value') === 0);
  ok('game.atmosphere.value === 0 (Cold)',
    $SM.get('game.atmosphere.value') === 0);
  ok('game.companion.level === -1 (not arrived)',
    $SM.get('game.companion.level') === -1);
  ok('stores are initialised as object',
    typeof $SM.get('stores') === 'object');

  // ── 5. Event pool populated ───────────────────────────────────────────────
  section('5. Event pool');
  ok('Events.EventPool is a non-empty array',
    Array.isArray(Events.EventPool) && Events.EventPool.length > 0,
    `${Events.EventPool ? Events.EventPool.length : 0} events`);
  ok('Events.Global array exists',
    Array.isArray(Events.Global) && Events.Global.length > 0);
  ok('Events.Den array exists',
    Array.isArray(Events.Den) && Events.Den.length > 0);

  // ── 6. Engine module state ───────────────────────────────────────────────
  section('6. Engine state');
  ok('Engine.activeModule === Den',    Engine.activeModule === Den);
  ok('Engine.GAME_OVER === false',     Engine.GAME_OVER === false);
  ok('Engine.VERSION is a number',     typeof Engine.VERSION === 'number');
  ok('Den tab is marked .selected',
    document.querySelector('#location_den.selected') !== null);

  // ── 7. Button UI check ────────────────────────────────────────────────────
  section('7. Button visibility');
  const lightBtn = document.querySelector('#lightButton');
  const stokeBtn = document.querySelector('#stokeButton');
  ok('"light candles" is visible (candles dead)',
    lightBtn && lightBtn.style.display !== 'none');
  ok('"add oil" is hidden (candles dead)',
    stokeBtn && stokeBtn.style.display === 'none');

  // ── 8. StateManager functional smoke ─────────────────────────────────────
  section('8. $SM runtime smoke');
  const before = $SM.get('stores["wine"]', true);
  $SM.set('stores["wine"]', 999);
  ok('$SM.set/get round-trip works in browser',
    $SM.get('stores["wine"]') === 999);
  $SM.set('stores["wine"]', before); // restore

  $SM.set('stores["_test_"]', -5);
  ok('stores cannot go negative (clamped to 0)',
    $SM.get('stores["_test_"]', true) === 0);
  $SM.remove('stores["_test_"]');

  // ── 9. Simulate: seed wine → light candles → candle state advances ─────────
  section('9. Game mechanic — light candles simulation');
  const savedState = JSON.parse(JSON.stringify(State)); // snapshot

  $SM.set('stores["wine"]', 10);
  $SM.set('game.candles', Den.CandleEnum.Dead); // ensure dead

  Den.lightCandles(); // should consume 3 wine, set candles to Warm

  ok('candles advanced from Dead after lightCandles()',
    $SM.get('game.candles.value') > 0,
    `candle value = ${$SM.get('game.candles.value')}`);
  ok('wine decreased by 3',
    $SM.get('stores["wine"]', true) === 7);
  ok('stoke button now visible',
    document.querySelector('#stokeButton').style.display !== 'none');
  ok('light button now hidden',
    document.querySelector('#lightButton').style.display === 'none');

  // Restore state after simulation
  window.State = savedState;
  $.Dispatch('stateUpdate').publish({ category: 'stores', stateName: 'stores' });
  $.Dispatch('stateUpdate').publish({ category: 'game', stateName: 'game.candles' });
  Den.updateButton();
  Den.setTitle();

  // ── 10. Save / export ─────────────────────────────────────────────────────
  section('10. Save & export');
  Engine.saveGame();
  ok('localStorage.redDenState written after saveGame()',
    typeof localStorage.redDenState === 'string' &&
    localStorage.redDenState.length > 10);

  const exported = Engine.export64();
  ok('export64() returns a non-empty string', typeof exported === 'string' && exported.length > 10);
  ok('export64() is valid base64 (no spaces/dots)', !/[\s.]/.test(exported));

  // ── Results ───────────────────────────────────────────────────────────────
  results.forEach(r => {
    if (r.section) {
      console.log('%c' + r.msg, 'font-weight:bold; color:#aaa');
    } else if (r.pass) {
      console.log('%c' + r.msg, 'color:#4a4');
    } else {
      console.error(r.msg);
    }
  });

  const line = '─'.repeat(50);
  const summary = `  Results: ${pass} passed, ${fail} failed`;
  const style   = fail === 0 ? 'color:#4a4;font-weight:bold' : 'color:#c44;font-weight:bold';
  console.log('\n' + line);
  console.log('%c' + summary, style);
  console.log(line);

  return { pass, fail };
})();
