'use strict';

module.exports = function runRegistryTests(api) {
  const {
    ok, section, ctx, root, fs, path, $SM, Den, Parlour,
    ContentRegistry, LocationRegistry, EventPools
  } = api;

  section('0. Registries — automatic discovery and validation');

  const namespaceEventCount = Object.keys(ctx.Events)
    .filter(key => /^[A-Z]/.test(key) && key !== 'EventPool' && Array.isArray(ctx.Events[key]))
    .reduce((total, key) => total + ctx.Events[key].length, 0);
  const registeredEvents = ContentRegistry.allEvents();
  const eventIds = registeredEvents.map(event => event.id);

  ok('every event from every loaded pool is registered automatically',
    registeredEvents.length === namespaceEventCount,
    `registered=${registeredEvents.length}, declared=${namespaceEventCount}`);
  ok('event ids are globally unique', new Set(eventIds).size === eventIds.length);
  const expectedEventIds = [
    'apothecary-visits', 'behind-the-curtain', 'curtains-drawn',
    'district-corners-kept', 'district-first-shift', 'district-lamp-market',
    'district-night-count', 'district-road-ledger', 'lamplighter', 'last-bottle',
    'loud-regular', 'passing-merchant', 'patrons-gift', 'rumour-mill', 'rumours',
    'she-stays', 'silver-at-dawn', 'stranger', 'strangers-offer', 'toast',
    'unexpected-gift', 'unwelcome-visitor', 'wandering-musician',
    'wardrobe-suggests', 'widows-ledger'
  ];
  ok('the complete 25-event catalog retains stable ids',
    eventIds.slice().sort().join(',') === expectedEventIds.join(','),
    eventIds.slice().sort().join(','));
  ok('Global, Den, Parlour, and District scopes are represented',
    ['global', 'den', 'parlour', 'district'].every(scope =>
      EventPools.some(([registeredScope]) => registeredScope === scope)));
  ok('event scopes contain 6 Global, 9 Den, 5 Parlour, and 5 District definitions',
    ContentRegistry.eventsForScope('global').length === 6 &&
      ContentRegistry.eventsForScope('den').length === 9 &&
      ContentRegistry.eventsForScope('parlour').length === 5 &&
      ContentRegistry.eventsForScope('district').length === 5);
  ok('World registers six stable landmark definitions with ordered prerequisites',
    ContentRegistry.allLandmarks().map(landmark => landmark.id).join(',') ===
      'lantern-house,abandoned-loom,old-checkpoint,night-market,quiet-hospital,red-gate' &&
      ContentRegistry.getLandmark('red-gate').requires.join(',') === 'quiet-hospital');
  const remainingPortraitEvents = {
    'silver-at-dawn': 'img/woman_2_the_silversmith.png',
    'widows-ledger': 'img/woman_4_the_widow.png'
  };
  ok('T-002 gives the remaining silversmith and widow portraits standalone Den events',
    Object.keys(remainingPortraitEvents).every(id => {
      const event = registeredEvents.find(candidate => candidate.id === id);
      return event && event.scope === 'den' && event.scenes.start.image === remainingPortraitEvents[id];
    }));

  const runtimePool = ctx.Events.EventPool;
  const activeModule = ctx.Engine.activeModule;
  ctx.Events.EventPool = [
    { id: 'scope-global', scope: 'global', isAvailable: () => true },
    { id: 'scope-den', scope: 'den', isAvailable: () => true },
    { id: 'scope-parlour', scope: 'parlour', isAvailable: () => true },
    { id: 'scope-district', scope: 'district', isAvailable: () => true }
  ];
  ctx.Engine.activeModule = { id: 'district' };
  const districtRuntimeIds = ctx.Events.eligibleEventsForActiveScope().map(event => event.id).sort();
  ctx.Events.EventPool = runtimePool;
  ctx.Engine.activeModule = activeModule;
  ok('runtime event selection admits only Global and active-location scopes',
    districtRuntimeIds.join(',') === 'scope-district,scope-global', districtRuntimeIds.join(','));

  let rediscoveryError = null;
  const countBeforeRediscovery = registeredEvents.length;
  try {
    ContentRegistry.discoverEvents(ctx.Events);
  } catch (error) {
    rediscoveryError = error;
  }
  ok('discoverEvents ignores runtime arrays and is idempotent during initialization',
    rediscoveryError === null && ContentRegistry.allEvents().length === countBeforeRediscovery,
    rediscoveryError && rediscoveryError.message);

  const contentErrors = ContentRegistry.validateAll({
    assetExists: relativePath => fs.existsSync(path.join(root, relativePath))
  });
  ok('all registered content passes ids/scopes/costs/images/transitions validation',
    contentErrors.length === 0, contentErrors.join(' | '));

  const vm = require('vm');
  const isolated = {};
  vm.createContext(isolated);
  vm.runInContext(fs.readFileSync(path.join(root, 'script', 'content_registry.js'), 'utf8'), isolated);
  isolated.ContentRegistry.discoverEvents({
    _EVENT_TIME_RANGE: [3, 6],
    EventPool: [],
    Future: [{
      id: 'future-transition-probe',
      scope: 'world',
      title: 'Future Transition Probe',
      isAvailable: function () { return true; },
      scenes: {
        start: {
          text: ['probe'],
          buttons: { continue: { text: 'continue', nextScene: 'missing-scene' } }
        }
      }
    }]
  });
  const automaticErrors = isolated.ContentRegistry.validateAll();
  ok('a newly declared event pool automatically participates in transition validation',
    isolated.ContentRegistry.allEvents().length === 1 &&
      automaticErrors.some(error => error.includes('unknown target "missing-scene"')),
    automaticErrors.join(' | '));

  const locations = LocationRegistry.allLocations();
  ok('Den, Parlour, District, and World are registered',
    locations.length === 4 && LocationRegistry.get('den') === Den &&
      LocationRegistry.get('parlour') === Parlour && LocationRegistry.get('district').id === 'district' &&
      LocationRegistry.get('world').id === 'world');
  const locationErrors = LocationRegistry.validateAll();
  ok('all locations satisfy id/name/unlock/init/onArrival/dispose contracts',
    locationErrors.length === 0, locationErrors.join(' | '));

  section('0.1 Content validator — rejected definitions');
  const invalidEvent = {
    id: 'Bad ID', scope: 'basement', title: '', isAvailable: true,
    scenes: {
      start: {
        text: ['bad'], image: 'missing.png',
        buttons: {
          choose: { text: 'choose', cost: { dust: -1 }, nextScene: { 0.5: 'missing' } }
        }
      }
    }
  };
  const invalidErrors = ContentRegistry.validateEvent(invalidEvent, {
    assetExists: () => false
  });
  ok('invalid ids are rejected', invalidErrors.some(error => error.includes('.id:')));
  ok('invalid scopes are rejected', invalidErrors.some(error => error.includes('.scope:')));
  ok('unknown or non-positive costs are rejected',
    invalidErrors.some(error => error.includes('unknown shared resource')) &&
      invalidErrors.some(error => error.includes('positive finite number')));
  ok('escaping or missing images are rejected', invalidErrors.some(error => error.includes('.image:')));
  ok('probability gaps and missing destinations are rejected',
    invalidErrors.some(error => error.includes('final threshold of 1')) &&
      invalidErrors.some(error => error.includes('unknown target')));

  const invalidLocationErrors = LocationRegistry.validateLocation({
    id: 'bad location', name: '', init() {}, onArrival() {}, isUnlocked() { return true; }
  });
  ok('invalid location ids and missing dispose are rejected',
    invalidLocationErrors.some(error => error.includes('.id:')) &&
      invalidLocationErrors.some(error => error.includes('.dispose:')));

  section('0.2 Scene resolver — strings and probability boundaries');
  ok('a non-terminal string destination resolves directly',
    ContentRegistry.resolveNextScene('invited', 0.42) === 'invited');
  ok('the end destination resolves directly',
    ContentRegistry.resolveNextScene('end', 0.42) === 'end');
  const branches = { 0.6: 'good', 1: 'bad' };
  ok('probability map resolves lower interval',
    ContentRegistry.resolveNextScene(branches, 0) === 'good' &&
      ContentRegistry.resolveNextScene(branches, 0.599999) === 'good');
  ok('probability map resolves exact threshold into next interval',
    ContentRegistry.resolveNextScene(branches, 0.6) === 'bad');
  ok('probability map covers values immediately below one',
    ContentRegistry.resolveNextScene(branches, 0.999999) === 'bad');

  section('0.3 Foundation regressions — locations and shared foundation');
  ok('the shared resource registry remains wine/coin/charm/cloth only',
    Object.keys(ContentRegistry.SharedResources).sort().join(',') === 'charm,cloth,coin,wine');
  const portraitPaths = Object.values(ContentRegistry.Portraits);
  ok('the complete seven-portrait set remains mapped and present',
    portraitPaths.length === 7 && new Set(portraitPaths).size === 7 &&
      portraitPaths.every(relativePath => fs.existsSync(path.join(root, relativePath))));

  ctx.State = {};
  $SM.init();
  ok('Den is always the starting unlocked location', Den.isUnlocked() === true);
  ok('Parlour remains locked without its independent feature flag', Parlour.isUnlocked() === false);
  $SM.set('features.location.parlour', true);
  ok('Parlour feature flag alone cannot bypass the building gate', Parlour.isUnlocked() === false);
  $SM.set('game.buildings["parlour"]', 1);
  ok('Parlour unlock requires its persisted feature flag and building', Parlour.isUnlocked() === true);
  const originalDenMethods = {
    setTitle: Den.setTitle,
    updateIncomeView: Den.updateIncomeView,
    updateHeaderClass: Den.updateHeaderClass
  };
  Den.setTitle = Den.updateIncomeView = Den.updateHeaderClass = () => {};
  ctx.Engine.moveStoresView = () => {};
  $SM.set('game.companion.level', 3);
  Den.onArrival(0);
  ok('Den arrival preserves established companion level-3 to level-4 progression',
    $SM.get('game.companion.level') === 4 &&
      $SM.get('income.companion.stores.wine') === 2);
  Object.assign(Den, originalDenMethods);

  const originalParlourMethods = {
    setTitle: Parlour.setTitle,
    updateIncomeView: Parlour.updateIncomeView,
    updateHeaderClass: Parlour.updateHeaderClass
  };
  Parlour.setTitle = Parlour.updateIncomeView = Parlour.updateHeaderClass = () => {};
  $SM.set('game.parlour.companion.level', 3);
  Parlour.onArrival(0);
  ok('Parlour arrival preserves independent hostess progression and shared income',
    $SM.get('game.parlour.companion.level') === 4 &&
      $SM.get('income.parlourHostess.stores.charm') === 1 &&
      $SM.get('income.parlourHostess.stores.coin') === 1);
  Object.assign(Parlour, originalParlourMethods);

  let disposeFailed = false;
  try {
    Den.dispose();
    Parlour.dispose();
  } catch (error) {
    disposeFailed = true;
  }
  ok('Den and Parlour dispose contracts release lifecycle resources safely', !disposeFailed);
};