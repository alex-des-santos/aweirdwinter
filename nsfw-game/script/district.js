/* District — third location and Population Economy UI adapter. */
var District = {
  id: 'district',
  name: 'District',
  maintenanceAssignment: 'T-001',
  _initialized: false,
  _subscriptionActive: false,
  panel: null,
  tab: null,

  isUnlocked: function () {
    return $SM.get('features.location.district') === true &&
      $SM.get('game.buildings["district gate"]', true) > 0;
  },

  state: function () {
    return DistrictEconomy.normalize($SM.get('district'), Engine.now());
  },

  persist: function (result) {
    if (!result || !result.ok) return result;
    $SM.set('district', result.state, true);
    if (result.stores) $SM.setM('stores', result.stores, true);
    Engine.saveGame();
    $SM.fireUpdate('district');
    if (result.stores) $SM.fireUpdate('stores');
    District.notifyUnlocks(result.newlyUnlocked || []);
    District.render();
    if (typeof World !== 'undefined' && World.isUnlocked()) World.init();
    return result;
  },

  notifyUnlocks: function (unlocks) {
    var messages = {
      production: 'the district has hands enough to begin.',
      trade: 'a market forms where the street widens.',
      defense: 'watchers take their places at the corners.',
      expedition: 'the road beyond the lamps can no longer be ignored.'
    };
    unlocks.forEach(function (id) { if (messages[id]) Notifications.notify(District, messages[id]); });
  },

  unlock: function () {
    if ($SM.get('game.buildings["district gate"]', true) <= 0) return false;
    var newlyUnlocked = $SM.get('features.location.district') !== true;
    if (newlyUnlocked) $SM.set('features.location.district', true);
    District.persist(DistrictEconomy.unlock($SM.get('district'), Engine.now()));
    if (newlyUnlocked) Notifications.notify(Parlour, 'the district gate opens. the street has been waiting.');
    if (!District._initialized) District.init();
    return true;
  },

  init: function () {
    if (!District.isUnlocked()) return false;
    if (District._initialized) return false;
    District._initialized = true;
    District.persist(DistrictEconomy.unlock($SM.get('district'), Engine.now()));

    District.tab = Header.addLocation('The District', 'district', District);
    District.panel = $('<div>').attr('id', 'districtPanel').addClass('location').appendTo('#locationSlider');
    var actions = $('<div>').addClass('locationActions').attr('aria-label', 'District actions').appendTo(District.panel);
    new Button.Button({
      id: 'districtWelcomeResident', text: 'welcome resident', width: '120px',
      cost: { wine: 5, coin: 2 }, click: District.welcomeResident
    }).appendTo(actions);
    $('<div>').addClass('locationStatus').appendTo(District.panel);
    $('<div>').attr('id', 'districtSummary').addClass('districtSummary').appendTo(District.panel);
    $('<div>').attr({ id: 'districtJobs', 'data-legend': 'assignments:' }).addClass('districtGrid').appendTo(District.panel);
    $('<div>').attr({ id: 'districtBuildings', 'data-legend': 'buildings:' }).addClass('districtGrid').appendTo(District.panel);
    $('<div>').attr({ id: 'districtCapabilities', 'data-legend': 'capabilities:' }).addClass('districtCapabilities').appendTo(District.panel);

    District.drawJobControls();
    District.drawBuildingControls();
    if (!District._subscriptionActive) {
      $.Dispatch('stateUpdate').subscribe(District.handleStateUpdates);
      District._subscriptionActive = true;
    }
    District.collect(Engine.now());
    Engine.repeat('district.production.collect', DistrictEconomy.Rules.COLLECTION_PULSE_MS, function () {
      District.collect(Engine.now());
    }, { scope: 'district.production', lastRunAt: Engine.now() });
    Engine.updateSlider();
    District.render();
    return true;
  },

  onArrival: function () {
    District.collect(Engine.now());
    District.render();
    Engine.moveStoresView();
    document.title = 'The District';
  },

  welcomeResident: function () {
    var stores = $SM.get('stores') || {};
    if ((stores.wine || 0) < 5 || (stores.coin || 0) < 2) {
      Notifications.notify(District, 'the street asks for wine and coin before it trusts a new door.');
      return false;
    }
    var result = DistrictEconomy.admit(District.state(), 1, Engine.now());
    if (!result.ok) {
      Notifications.notify(District, 'there is no bed left beneath these roofs.');
      return false;
    }
    stores = Object.assign({}, stores, { wine: stores.wine - 5, coin: stores.coin - 2 });
    result.stores = stores;
    District.persist(result);
    return true;
  },

  assign: function (button) {
    var jobId = $(button).attr('data-job');
    var result = DistrictEconomy.assign(District.state(), jobId, 1, Engine.now());
    if (!result.ok) Notifications.notify(District, 'every available hand already has work.');
    return District.persist(result);
  },

  unassign: function (button) {
    var jobId = $(button).attr('data-job');
    return District.persist(DistrictEconomy.unassign(District.state(), jobId, 1, Engine.now()));
  },

  build: function (button) {
    var buildingId = $(button).attr('data-building');
    var result = DistrictEconomy.increaseCapacity(
      District.state(), $SM.get('stores') || {}, buildingId, Engine.now());
    if (!result.ok) Notifications.notify(District, result.reason.indexOf('resource-insufficient') === 0
      ? 'the district cannot afford that work.' : 'that building can grow no further.');
    return District.persist(result);
  },

  collect: function (now) {
    return District.persist(DistrictEconomy.collect(District.state(), $SM.get('stores') || {}, now));
  },

  applyPopulationLoss: function (count) {
    var result = District.persist(DistrictEconomy.applyPopulationLoss(District.state(), count, Engine.now()));
    if (result && result.ok && result.lost > 0) Notifications.notify(District, result.lost + ' did not return before dawn.');
    return result;
  },

  drawJobControls: function () {
    var container = $('#districtJobs', District.panel);
    DistrictEconomy.JobOrder.forEach(function (jobId) {
      var definition = DistrictEconomy.JobDefinitions[jobId];
      var row = $('<div>').addClass('districtRow').attr('id', 'district_job_' + jobId).appendTo(container);
      $('<span>').addClass('districtLabel').text(definition.name).appendTo(row);
      $('<span>').addClass('districtValue').attr('data-value', 'assignment').appendTo(row);
      new Button.Button({ id: 'district_unassign_' + jobId, text: '−', click: District.unassign })
        .attr('data-job', jobId).appendTo(row);
      new Button.Button({ id: 'district_assign_' + jobId, text: '+', click: District.assign })
        .attr('data-job', jobId).appendTo(row);
      $('<span>').addClass('districtRate').attr('data-value', 'rate').appendTo(row);
    });
  },

  drawBuildingControls: function () {
    var container = $('#districtBuildings', District.panel);
    Object.keys(DistrictEconomy.BuildingDefinitions).forEach(function (buildingId) {
      var definition = DistrictEconomy.BuildingDefinitions[buildingId];
      var row = $('<div>').addClass('districtRow').attr('id', 'district_building_' + buildingId).appendTo(container);
      $('<span>').addClass('districtLabel').text(definition.name).appendTo(row);
      $('<span>').addClass('districtValue').attr('data-value', 'building').appendTo(row);
      new Button.Button({ id: 'district_build_' + buildingId, text: 'build', click: District.build })
        .attr('data-building', buildingId).appendTo(row);
      $('<span>').addClass('districtCost').attr('data-value', 'cost').appendTo(row);
    });
  },

  render: function () {
    if (!District.panel || !District.panel.length) return;
    var state = District.state();
    var available = DistrictEconomy.availablePopulation(state);
    var rates = DistrictEconomy.productionRates(state);
    $('#districtSummary', District.panel).text(
      'population ' + state.population + '/' + state.capacity +
      ' · unassigned ' + available + ' · defense ' + state.defenses
    );
    DistrictEconomy.JobOrder.forEach(function (jobId) {
      var row = $('#district_job_' + jobId, District.panel);
      row.find('[data-value="assignment"]').text(state.assignments[jobId]);
      var job = DistrictEconomy.JobDefinitions[jobId];
      var resource = Object.keys(job.output)[0];
      row.find('[data-value="rate"]').text(
        '+' + rates[jobId].amountPerInterval + ' ' + resource + ' / ' + (job.intervalMs / 1000) + 's');
      Button.setDisabled($('#district_unassign_' + jobId, District.panel), state.assignments[jobId] <= 0);
      Button.setDisabled($('#district_assign_' + jobId, District.panel), available <= 0);
    });
    Object.keys(DistrictEconomy.BuildingDefinitions).forEach(function (buildingId) {
      var definition = DistrictEconomy.BuildingDefinitions[buildingId];
      var level = state.buildings[buildingId];
      var row = $('#district_building_' + buildingId, District.panel);
      row.find('[data-value="building"]').text(level + '/' + definition.maximum);
      var cost = DistrictEconomy.buildingCost(buildingId, level);
      row.find('[data-value="cost"]').text(Object.keys(cost).map(function (resource) {
        return cost[resource] + ' ' + resource;
      }).join(', '));
      Button.setDisabled($('#district_build_' + buildingId, District.panel), level >= definition.maximum);
    });
    var capabilities = DistrictEconomy.Thresholds.map(function (threshold) {
      return (state.unlocks[threshold.id] ? '✓ ' : '· ') + threshold.id + ' [' + threshold.population + ']';
    });
    $('#districtCapabilities', District.panel).text(capabilities.join('  '));
    Button.setDisabled($('#districtWelcomeResident', District.panel), state.population >= state.capacity);
  },

  handleStateUpdates: function (event) {
    if (!event || event.category === 'district' || event.category === 'stores') District.render();
  },

  dispose: function () {
    Engine.disposeTimerScope('district.production');
    if (District._subscriptionActive) $.Dispatch('stateUpdate').unsubscribe(District.handleStateUpdates);
    District._subscriptionActive = false;
    if (District.panel) District.panel.remove();
    if (District.tab) District.tab.remove();
    District.panel = null;
    District.tab = null;
    District._initialized = false;
    if (Engine.updateSlider) Engine.updateSlider();
  }
};

var DistrictService = {
  unlock: function () { return District.unlock(); },
  increaseCapacity: function (buildingId) {
    return District.persist(DistrictEconomy.increaseCapacity(
      District.state(), $SM.get('stores') || {}, buildingId, Engine.now()));
  },
  assign: function (jobId, count) {
    return District.persist(DistrictEconomy.assign(District.state(), jobId, count, Engine.now()));
  },
  unassign: function (jobId, count) {
    return District.persist(DistrictEconomy.unassign(District.state(), jobId, count, Engine.now()));
  },
  collect: function (now) { return District.collect(now); },
  applyPopulationLoss: function (count) { return District.applyPopulationLoss(count); },
  availablePopulation: function () { return DistrictEconomy.availablePopulation(District.state()); }
};

if (typeof ContentRegistry !== 'undefined') {
  ContentRegistry.registerItem({
    id: 'district-gate', name: 'district gate', kind: 'building', maximum: 1,
    cost: { coin: 600, cloth: 300, charm: 150 }
  });
  Object.keys(DistrictEconomy.BuildingDefinitions).forEach(function (id) {
    ContentRegistry.registerItem(DistrictEconomy.BuildingDefinitions[id]);
  });
  DistrictEconomy.JobOrder.forEach(function (id) {
    ContentRegistry.registerJob(DistrictEconomy.JobDefinitions[id]);
  });
}
if (typeof LocationRegistry !== 'undefined') LocationRegistry.registerLocation(District);
