var World = (function () {
  function trustedEnemyTick(tick, combat) {
    var deadline = combat && combat.cooldownUntil && combat.cooldownUntil.enemy;
    var clockNow = Engine.now();
    return !!tick && typeof tick === 'object' && tick.key === World._enemyTimerKey &&
      typeof tick.now === 'number' && isFinite(tick.now) && tick.now >= 0 &&
      typeof tick.dueAt === 'number' && isFinite(tick.dueAt) && tick.dueAt >= 0 &&
      typeof clockNow === 'number' && isFinite(clockNow) && tick.now <= clockNow &&
      tick.now >= tick.dueAt && tick.dueAt === deadline;
  }

  function runScheduledEnemyAction(tick) {
    var world = World.worldState();
    var combat = world && world.activeCombat;
    if (!combat || combat.phase !== 'ACTIVE') {
      return { ok: false, reason: 'no-active-combat' };
    }
    if (!trustedEnemyTick(tick, combat)) {
      return { ok: false, reason: 'untrusted-enemy-tick' };
    }
    var nonce = combat.commandNonce + 1;
    if (!Number.isInteger(nonce) || nonce <= 0) {
      return { ok: false, reason: 'invalid-combat-nonce' };
    }
    return settleCombatAction(
      CombatService.enemyAction(combat, tick.now, nonce));
  }

  function persist(result) {
    if (!result || !result.ok) return result;
    var previous = {
      world: World.clone($SM.get('world')),
      expedition: World.clone($SM.get('expedition')),
      stores: World.clone($SM.get('stores'))
    };
    if (result.world) $SM.set('world', result.world, true);
    if (result.expedition) $SM.set('expedition', result.expedition, true);
    if (result.stores) $SM.setM('stores', result.stores, true);
    var committed;
    var commitError = null;
    try {
      committed = Engine.saveGame();
    } catch (error) {
      commitError = error;
    }
    if (commitError || committed === false || committed && committed.ok === false) {
      if (result.world) $SM.set('world', previous.world, true);
      if (result.expedition) $SM.set('expedition', previous.expedition, true);
      if (result.stores) $SM.set('stores', previous.stores, true);
      World.render();
      return {
        ok: false,
        reason: 'save-failed',
        saveResult: commitError ? { ok: false, error: String(commitError.message || commitError) }
          : World.clone(committed),
        rolledBack: true
      };
    }
    if (result.world) $SM.fireUpdate('world');
    if (result.expedition) $SM.fireUpdate('expedition');
    if (result.stores) $SM.fireUpdate('stores');
    World.render();
    return result;
  }

  function settleCombatAction(operation) {
    if (!operation || !operation.ok) return operation;
    if (operation.accepted === false) return operation;
    var world = World.worldState();
    if (!world || !world.activeCombat) return { ok: false, reason: 'no-active-combat' };
    var next = World.clone(world);
    var expedition = World.syncCombatExpedition(World.expedition(), operation.state);
    next.activeCombat = operation.state;

    if (operation.state.phase === 'DEFEAT') {
      next.lastEncounterOutcome = { id: next.activeEncounter && next.activeEncounter.id, outcome: 'defeat' };
      delete next.activeEncounter;
      delete next.activeCombat;
      delete next.pendingLoot;
      delete next.pendingLandmarkId;
      next.combatResolution = { encounterId: operation.state.encounterId, rewardStatus: 'defeat' };
      operation.terminalResult = defeatWithState(operation.state.encounterId, next, expedition);
      if (!operation.terminalResult.ok) return operation.terminalResult;
      return operation;
    }

    if (operation.state.phase === 'VICTORY') {
      var reward = operation.rewardGranted || operation.state.awardedReward || {};
      var loot = ExpeditionService.claimLoot(expedition, reward, {});
      if (!loot.ok && loot.reason === 'capacity-exceeded') {
        next.pendingLoot = World.clone(reward);
        next.combatResolution = {
          encounterId: operation.state.encounterId,
          rewardStatus: 'capacity-exceeded',
          excessWeight: loot.excessWeight
        };
        operation.lootResult = loot;
        var pendingPersisted = persist({ ok: true, world: next, expedition: expedition });
        if (!pendingPersisted.ok) return pendingPersisted;
        return operation;
      }
      if (!loot.ok) {
        operation.lootResult = loot;
        return operation;
      }
      next = World.resolvePendingLandmarkEncounter(next);
      next.lastEncounterOutcome = { id: next.activeEncounter.id, outcome: 'victory', reward: World.clone(reward) };
      next.combatResolution = { encounterId: operation.state.encounterId, rewardStatus: 'applied' };
      delete next.activeEncounter;
      delete next.activeCombat;
      delete next.pendingLoot;
      operation.lootResult = loot;
      var victoryPersisted = persist({ ok: true, world: next, expedition: loot.expedition });
      if (!victoryPersisted.ok) return victoryPersisted;
      return operation;
    }

    var actionPersisted = persist({ ok: true, world: next, expedition: expedition });
    if (!actionPersisted.ok) return actionPersisted;
    return operation;
  }

  function completeLandmarkAfterSetpiece(world, id, now) {
    if (!world || !world.landmarks || !world.landmarks[id]) {
      return { ok: false, reason: 'unknown-landmark', world: World.clone(world) };
    }
    var next = World.clone(world);
    var landmark = next.landmarks[id];
    var setpieces = next.setpieces;
    var completion = setpieces && setpieces.completions && setpieces.completions[id];
    var atLandmark = next.position && landmark.coordinate &&
      next.position.x === landmark.coordinate.x && next.position.y === landmark.coordinate.y;
    var oneShotComplete = !landmark.oneShot || setpieces && setpieces.completed &&
      setpieces.completed[id] === true;
    if (!atLandmark || landmark.status !== 'in-progress' || !setpieces ||
        setpieces.active !== null || !completion || !Number.isInteger(completion.count) ||
        completion.count <= 0 || !oneShotComplete) {
      return {
        ok: false,
        reason: 'landmark-completion-unproven',
        world: World.clone(world)
      };
    }
    landmark.status = 'cleared';
    landmark.completedAt = typeof now === 'number' && isFinite(now) && now >= 0 ? now : 0;
    if (next.visitedLandmarks.indexOf(id) === -1) next.visitedLandmarks.push(id);
    if (next.clearedLandmarks.indexOf(id) === -1) next.clearedLandmarks.push(id);
    return {
      ok: true,
      world: next,
      landmark: World.clone(landmark),
      outcome: landmark.oneShot ? 'cleared' : 'cooldown',
      replay: false
    };
  }

  function defeatWithState(cause, worldState, expeditionState) {
    var world = worldState ? World.clone(worldState) : World.worldState();
    var expedition = expeditionState ? ExpeditionService.normalize(expeditionState) : World.expedition();
    var result = ExpeditionService.defeat($SM.get('stores') || {}, expedition, cause || 'the dark');
    if (!result.ok) return result;
    if (world) {
      world.position = { x: expedition.safeReturnPoint.x, y: expedition.safeReturnPoint.y };
      result.world = world;
    }
    var defeated = persist(result);
    if (!defeated.ok) return defeated;
    GameCoordinator.travelTo('district');
    Notifications.notify(District, 'the road sends you back empty-handed.');
    return defeated;
  }

  return {
  id: 'world',
  name: 'World',
  maintenanceAssignment: 'T-013',
  _initialized: false,
  _subscriptionActive: false,
  _combatRenderTimer: null,
  _enemyTimerKey: 'world.combat.enemy',
  _enemyTimerScope: 'world.combat',
  _enemyCadenceSyncing: false,
  _enemyCadenceRunning: false,
  _enemyCadencePaused: null,
  panel: null,
  tab: null,

  clone: function (value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  },

  now: function (value) {
    return typeof value === 'number' && isFinite(value) && value >= 0 ? value : Engine.now();
  },

  combatCadenceSignature: function (combat) {
    if (!combat) return null;
    var deadline = combat.cooldownUntil &&
      Object.prototype.hasOwnProperty.call(combat.cooldownUntil, 'enemy')
      ? combat.cooldownUntil.enemy : 'unarmed';
    return [combat.encounterId, combat.phase, combat.commandNonce, combat.playerHp, deadline].join('|');
  },

  cancelEnemyCadence: function (clearPause) {
    var cancelled = typeof Engine.cancelTimer === 'function'
      ? Engine.cancelTimer(World._enemyTimerKey) : false;
    if (clearPause !== false) World._enemyCadencePaused = null;
    return cancelled;
  },

  syncEnemyCadence: function () {
    if (World._enemyCadenceSyncing || World._enemyCadenceRunning) {
      return { ok: true, deferred: true };
    }
    var world = World.worldState();
    var combat = world && world.activeCombat;
    if (!combat || combat.phase !== 'ACTIVE' || world.pendingLoot) {
      World.cancelEnemyCadence(true);
      return { ok: true, scheduled: false };
    }

    var initialSignature = World.combatCadenceSignature(combat);
    if (World._enemyCadencePaused === initialSignature) {
      World.cancelEnemyCadence(false);
      return { ok: true, scheduled: false, paused: true };
    }
    if (World._enemyCadencePaused && World._enemyCadencePaused !== initialSignature) {
      World._enemyCadencePaused = null;
    }

    if (!combat.cooldownUntil ||
        !Object.prototype.hasOwnProperty.call(combat.cooldownUntil, 'enemy')) {
      var armed = CombatService.armEnemyDeadline(combat, Engine.now());
      if (!armed.ok) {
        World.cancelEnemyCadence(false);
        return armed;
      }
      var next = World.clone(world);
      next.activeCombat = armed.state;
      World._enemyCadenceSyncing = true;
      var persisted = persist({
        ok: true,
        world: next,
        expedition: World.syncCombatExpedition(World.expedition(), armed.state),
        cadenceArmed: true
      });
      World._enemyCadenceSyncing = false;
      if (!persisted.ok) {
        World._enemyCadencePaused = initialSignature;
        World.cancelEnemyCadence(false);
        return persisted;
      }
      world = World.worldState();
      combat = world && world.activeCombat;
      if (!combat || combat.phase !== 'ACTIVE') {
        World.cancelEnemyCadence(true);
        return { ok: true, scheduled: false };
      }
    }

    var signature = World.combatCadenceSignature(combat);
    if (World._enemyCadencePaused === signature) {
      World.cancelEnemyCadence(false);
      return { ok: true, scheduled: false, paused: true };
    }
    Engine.schedule(World._enemyTimerKey, combat.cooldownUntil.enemy, function (tick) {
      var currentWorld = World.worldState();
      var currentCombat = currentWorld && currentWorld.activeCombat;
      if (!currentCombat || currentCombat.phase !== 'ACTIVE' || currentWorld.pendingLoot) {
        World.cancelEnemyCadence(true);
        return;
      }
      var beforeSignature = World.combatCadenceSignature(currentCombat);
      var result;
      World._enemyCadenceRunning = true;
      try {
        result = runScheduledEnemyAction(tick);
      } finally {
        World._enemyCadenceRunning = false;
      }
      if (!result || !result.ok) {
        World._enemyCadencePaused = beforeSignature;
        World.cancelEnemyCadence(false);
        return;
      }
      World._enemyCadencePaused = null;
      World.syncEnemyCadence();
    }, World._enemyTimerScope);
    return {
      ok: true,
      scheduled: true,
      deadline: combat.cooldownUntil.enemy,
      intervalMs: combat.enemyAttack.cooldownMs
    };
  },

  isUnlocked: function () {
    var district = typeof DistrictEconomy !== 'undefined'
      ? DistrictEconomy.normalize($SM.get('district'), Engine.now())
      : $SM.get('district') || {};
    var gateOpen = typeof GameCoordinator === 'undefined' || GameCoordinator.lockStatus().world === false;
    return gateOpen && district.unlocks && district.unlocks.expedition === true &&
      district.buildings && district.buildings['road-office'] > 0;
  },

  expedition: function () {
    return ExpeditionService.normalize($SM.get('expedition'));
  },

  worldState: function () {
    var candidate = $SM.get('world');
    if (!candidate || !candidate.seed || WorldService.validate(candidate).length > 0) return null;
    return WorldService.loadOrGenerate(
      candidate, candidate.seed, candidate.generatorVersion, WorldService.Rules).world;
  },

  ensureWorld: function () {
    var existing = $SM.get('world');
    var seed = existing && existing.seed ? existing.seed : 'red-den-' + Engine.getGuid();
    var loaded = WorldService.loadOrGenerate(
      existing && existing.seed ? existing : null,
      seed,
      existing && existing.generatorVersion || WorldService.Rules.GENERATOR_VERSION,
      WorldService.Rules
    );
    if (!loaded.ok) return loaded;
    $SM.set('world', loaded.world, true);
    return loaded;
  },

  init: function () {
    if (!World.isUnlocked() || World._initialized) return false;
    World._initialized = true;
    World.tab = Header.addLocation('The World', 'world', World);
    World.panel = $('<div>').attr('id', 'worldPanel').addClass('location').appendTo('#locationSlider');
    var actions = $('<div>').addClass('locationActions').attr('aria-label', 'World actions').appendTo(World.panel);
    new Button.Button({ id: 'worldEmbark', text: 'embark', width: '100px', click: World.embarkFromControls })
      .appendTo(actions);
    new Button.Button({ id: 'worldReturn', text: 'return safely', width: '120px', click: World.returnSafely })
      .appendTo(actions);
    $('<div>').addClass('locationStatus').appendTo(World.panel);
    $('<div>').attr('id', 'worldStatus').addClass('worldStatus').appendTo(World.panel);

    var preparation = $('<section>').attr({ id: 'worldPreparation', 'aria-label': 'Expedition preparation' })
      .addClass('worldPreparation').appendTo(World.panel);
    $('<div>').addClass('worldLegend').text('loadout:').appendTo(preparation);
    Object.keys(ExpeditionService.Rules.SUPPLY_WEIGHTS).forEach(function (resource) {
      var row = $('<label>').addClass('worldLoadoutRow').attr('for', 'world_loadout_' + resource).appendTo(preparation);
      $('<span>').text(resource + ' × ' + ExpeditionService.Rules.SUPPLY_WEIGHTS[resource] + ' weight').appendTo(row);
      $('<input>').attr({
        id: 'world_loadout_' + resource,
        type: 'number', min: '0', step: '1', value: resource === 'wine' ? '10' : '0',
        'data-supply': resource
      }).on('input.world', World.render).appendTo(row);
    });
    $('<div>').addClass('worldLegend').text('equipment:').appendTo(preparation);
    Object.keys(ExpeditionService.Rules.EQUIPMENT_WEIGHTS).forEach(function (item) {
      var row = $('<label>').addClass('worldEquipmentRow').attr('for', 'world_equipment_' + item.replace(/\s/g, '-'))
        .appendTo(preparation);
      $('<input>').attr({
        id: 'world_equipment_' + item.replace(/\s/g, '-'), type: 'checkbox', 'data-equipment': item
      }).on('change.world', World.render).appendTo(row);
      $('<span>').text(item + ' × ' + ExpeditionService.Rules.EQUIPMENT_WEIGHTS[item] + ' weight').appendTo(row);
    });
    $('<div>').attr('id', 'worldLoadoutValidation').addClass('worldLoadoutValidation').appendTo(preparation);

    var exploration = $('<section>').attr({ id: 'worldExploration', 'aria-label': 'Persistent World map' })
      .addClass('worldExploration').appendTo(World.panel);
    $('<pre>').attr({ id: 'worldMap', role: 'img', 'aria-label': 'Concealed World map' }).appendTo(exploration);
    var moves = $('<div>').attr({ id: 'worldMovement', 'aria-label': 'Movement controls' }).addClass('worldMovement')
      .appendTo(exploration);
    [['north', '↑'], ['west', '←'], ['south', '↓'], ['east', '→']].forEach(function (entry) {
      new Button.Button({
        id: 'world_move_' + entry[0], text: entry[1], click: function () { World.move(entry[0]); }
      }).attr('aria-label', 'move ' + entry[0]).appendTo(moves);
    });
    new Button.Button({ id: 'worldLandmark', text: 'enter landmark', width: '130px', click: World.activateCurrentLandmark })
      .appendTo(exploration);
    $('<div>').attr('id', 'worldLandmarkStatus').addClass('worldLandmarkStatus').appendTo(exploration);

    $('<section>').attr({ id: 'worldEncounter', 'aria-live': 'polite', 'aria-label': 'Encounter choices' })
      .addClass('worldInteraction worldEncounter').appendTo(World.panel);
    $('<section>').attr({ id: 'worldCombat', 'aria-live': 'polite', 'aria-label': 'Combat' })
      .addClass('worldInteraction worldCombat').appendTo(World.panel);
    $('<section>').attr({ id: 'worldSetpiece', 'aria-live': 'polite', 'aria-label': 'Landmark scene' })
      .addClass('worldInteraction worldSetpiece').appendTo(World.panel);

    if (!World._subscriptionActive) {
      $.Dispatch('stateUpdate').subscribe(World.handleStateUpdates);
      World._subscriptionActive = true;
    }
    Engine.updateSlider();
    World.render();
    return true;
  },

  onArrival: function () {
    World.render();
    Engine.moveStoresView();
    document.title = 'The World';
  },

  selectionFromControls: function () {
    var inventory = {};
    $('[data-supply]', World.panel).each(function () {
      var value = Number($(this).val());
      inventory[$(this).attr('data-supply')] = Number.isInteger(value) && value >= 0 ? value : -1;
    });
    var equipment = [];
    $('[data-equipment]:checked', World.panel).each(function () { equipment.push($(this).attr('data-equipment')); });
    return { inventory: inventory, equipment: equipment };
  },

  validateSelection: function (selection) {
    return ExpeditionService.validateLoadout(
      selection || World.selectionFromControls(),
      $SM.get('stores') || {},
      ExpeditionService.Rules.BASE_CAPACITY
    );
  },

  embarkFromControls: function () {
    return World.embark(World.selectionFromControls());
  },

  embark: function (selection) {
    if (!World.isUnlocked()) return { ok: false, reason: 'world-locked' };
    var loaded = World.ensureWorld();
    if (!loaded.ok) return loaded;
    var currentWorld = loaded.world;
    var currentExpedition = World.expedition();
    var result = ExpeditionService.embark(
      $SM.get('stores') || {}, currentExpedition, selection,
      {
        capacity: ExpeditionService.Rules.BASE_CAPACITY,
        safeReturnPoint: currentExpedition.safeReturnPoint || currentWorld.home,
        now: Engine.now()
      }
    );
    if (!result.ok) {
      Notifications.notify(World, World.validationMessage(result.validation, result.reason));
      World.render();
      return result;
    }
    var start = result.expedition.safeReturnPoint;
    if (!WorldService.tileAt(currentWorld, start) || WorldService.tileAt(currentWorld, start) === '#') {
      start = currentWorld.home;
      result.expedition.safeReturnPoint = { x: start.x, y: start.y };
    }
    currentWorld.position = { x: start.x, y: start.y };
    currentWorld = WorldService.reveal(currentWorld, start, WorldService.Rules.VISIBILITY_RADIUS).world;
    delete currentWorld.activeEncounter;
    delete currentWorld.activeCombat;
    delete currentWorld.pendingLoot;
    delete currentWorld.pendingLandmarkId;
    result.world = currentWorld;
    var persisted = persist(result);
    if (!persisted.ok) return persisted;
    GameCoordinator.travelTo('world');
    Notifications.notify(World, 'the lamps end behind you. the road keeps its own count.');
    return persisted;
  },

  hasBlockingInteraction: function (world) {
    return !!(world && (world.activeEncounter || world.activeCombat ||
      world.setpieces && world.setpieces.active));
  },

  encounterRegion: function (world, point) {
    if (!world || !point) return { tier: 1, biome: 'outskirts' };
    var distance = Math.abs(point.x - world.home.x) + Math.abs(point.y - world.home.y);
    if (distance >= 15) return { tier: 3, biome: 'gate' };
    if (distance >= 8) return { tier: 2, biome: distance >= 12 ? 'hospital' : 'ruins' };
    return { tier: 1, biome: distance >= 5 ? 'ruins' : 'outskirts' };
  },

  selectEncounterAfterMove: function (world, expedition, moveResult) {
    if (!world || !moveResult || moveResult.ok !== true || moveResult.hazard !== true ||
        World.hasBlockingInteraction(world)) {
      return { ok: false, reason: 'encounter-trigger-ineligible', world: world };
    }
    var region = World.encounterRegion(world, moveResult.position || world.position);
    var counter = Number.isInteger(world.encounterCounter) && world.encounterCounter >= 0
      ? world.encounterCounter : 0;
    var selected = EncounterService.select({
      seed: world.seed,
      scope: 'world',
      tier: region.tier,
      biome: region.biome,
      counter: counter,
      trigger: { id: 'accepted-hazard-move', event: 'movement', accepted: true, hazard: true },
      expedition: expedition
    });
    if (!selected.ok) return { ok: false, reason: selected.reason, world: world, selection: selected };
    var next = World.clone(world);
    delete next.combatResolution;
    delete next.pendingLoot;
    next.encounterCounter = selected.nextCounter;
    next.activeEncounter = selected.encounter;
    next.activeEncounter.counter = selected.counter;
    next.activeEncounter.selectionKey = selected.selectionKey;
    next.activeEncounter.status = 'offered';
    return { ok: true, world: next, encounter: World.clone(next.activeEncounter), selection: selected };
  },

  selectEncounterAtLandmark: function (world, expedition, landmark) {
    var resolved = world && world.hostileLandmarkEncounters || {};
    if (!world || !landmark || landmark.type !== 'hostile' || resolved[landmark.id] === true ||
        World.hasBlockingInteraction(world)) {
      return { ok: false, reason: 'encounter-trigger-ineligible', world: world };
    }
    var counter = Number.isInteger(world.encounterCounter) && world.encounterCounter >= 0
      ? world.encounterCounter : 0;
    var selected = EncounterService.select({
      seed: world.seed,
      scope: 'landmark',
      tier: 2,
      biome: 'ruins',
      counter: counter,
      trigger: {
        id: 'accepted-hostile-landmark', event: 'landmark-entered', accepted: true,
        landmarkType: landmark.type
      },
      expedition: expedition
    });
    if (!selected.ok) return { ok: false, reason: selected.reason, world: world, selection: selected };
    var next = World.clone(world);
    delete next.combatResolution;
    delete next.pendingLoot;
    next.encounterCounter = selected.nextCounter;
    next.activeEncounter = selected.encounter;
    next.activeEncounter.counter = selected.counter;
    next.activeEncounter.selectionKey = selected.selectionKey;
    next.activeEncounter.status = 'offered';
    next.pendingLandmarkId = landmark.id;
    return { ok: true, world: next, encounter: World.clone(next.activeEncounter), selection: selected };
  },

  resolvePendingLandmarkEncounter: function (world) {
    var next = World.clone(world);
    if (!next || !next.pendingLandmarkId) return next;
    if (!next.hostileLandmarkEncounters) next.hostileLandmarkEncounters = {};
    next.hostileLandmarkEncounters[next.pendingLandmarkId] = true;
    delete next.pendingLandmarkId;
    return next;
  },

  move: function (direction) {
    var world = World.worldState();
    if (World.hasBlockingInteraction(world)) return { ok: false, reason: 'interaction-active' };
    var result = WorldService.move(world, World.expedition(), direction, WorldService.Rules);
    if (!result.ok) {
      var messages = {
        'world-boundary': 'the road ends at the edge of the known dark.',
        'terrain-blocked': 'there is no passable street in that direction.',
        'wine-insufficient': 'the last measure of wine is gone.',
        'expedition-not-active': 'no expedition is underway.'
      };
      Notifications.notify(World, messages[result.reason] || 'the road refuses that step.');
      return result;
    }
    if (result.hazard) {
      var trigger = World.selectEncounterAfterMove(result.world, result.expedition, result);
      if (trigger.ok) result.world = trigger.world;
    }
    return persist(result);
  },

  activeEncounter: function () {
    var world = World.worldState();
    return world && world.activeEncounter ? World.clone(world.activeEncounter) : null;
  },

  encounterResolutions: function () {
    var encounter = World.activeEncounter();
    return encounter ? EncounterService.availableResolutions(encounter, World.expedition()) : [];
  },

  startCombat: function () {
    var world = World.worldState();
    var expedition = World.expedition();
    if (!world || !world.activeEncounter) return { ok: false, reason: 'no-active-encounter' };
    if (world.activeCombat) {
      var restoredCadence = World.syncEnemyCadence();
      if (!restoredCadence.ok) return restoredCadence;
      var restoredWorld = World.worldState();
      return {
        ok: true,
        state: World.clone(restoredWorld.activeCombat),
        restored: true,
        cadence: restoredCadence
      };
    }
    var next = World.clone(world);
    next.activeEncounter.status = 'combat';
    var definition = EncounterService.combatDefinition(next.activeEncounter, expedition);
    if (!definition) return { ok: false, reason: 'canonical-combat-definition-unavailable' };
    var armed = CombatService.armEnemyDeadline(
      CombatService.createState(definition), Engine.now());
    if (!armed.ok) return armed;
    next.activeCombat = armed.state;
    next.combatResolution = {
      encounterId: next.activeEncounter.id,
      rewardStatus: 'unresolved'
    };
    return persist({
      ok: true,
      world: next,
      expedition: expedition,
      state: next.activeCombat,
      cadence: { deadline: armed.deadline, intervalMs: armed.intervalMs }
    });
  },

  syncCombatExpedition: function (expedition, combat) {
    var candidate = World.clone(expedition);
    candidate.inventory = World.clone(combat.supplies);
    candidate.health = combat.playerHp;
    return ExpeditionService.normalize(candidate);
  },

  combatPlayerAction: function (actionId, nonce, now) {
    var world = World.worldState();
    if (!world || !world.activeCombat) return { ok: false, reason: 'no-active-combat' };
    var result = CombatService.playerAction(world.activeCombat, actionId, World.now(now), nonce);
    return settleCombatAction(result);
  },

  combatHeal: function (itemId, nonce, now) {
    var world = World.worldState();
    if (!world || !world.activeCombat) return { ok: false, reason: 'no-active-combat' };
    var result = CombatService.useSupply(world.activeCombat, itemId || 'cloth', World.now(now), nonce);
    return settleCombatAction(result);
  },

  combatActionStatus: function (actionId, now) {
    var world = World.worldState();
    if (!world || !world.activeCombat) return { eligible: false, remaining: 0, reason: 'no-active-combat' };
    return CombatService.actionStatus(world.activeCombat, actionId, World.now(now));
  },

  previewPendingLoot: function (discard) {
    var world = World.worldState();
    if (!world || !world.pendingLoot || !world.activeCombat ||
        world.activeCombat.phase !== 'VICTORY') {
      return { ok: false, reason: 'no-pending-loot', claimable: false };
    }
    var preview = ExpeditionService.previewLoot(
      World.expedition(), world.pendingLoot, discard === undefined ? {} : discard);
    preview.pending = true;
    preview.claimable = preview.ok === true;
    preview.reward = World.clone(world.pendingLoot);
    return preview;
  },

  claimPendingLoot: function (discard) {
    var world = World.worldState();
    if (!world || !world.pendingLoot || !world.activeCombat || world.activeCombat.phase !== 'VICTORY') {
      return { ok: false, reason: 'no-pending-loot' };
    }
    var loot = ExpeditionService.claimLoot(
      World.expedition(), world.pendingLoot, discard === undefined ? {} : discard);
    if (!loot.ok) return loot;
    var next = World.resolvePendingLandmarkEncounter(world);
    next.lastEncounterOutcome = { id: next.activeEncounter.id, outcome: 'victory', reward: World.clone(next.pendingLoot) };
    next.combatResolution = { encounterId: next.activeCombat.encounterId, rewardStatus: 'applied' };
    delete next.pendingLoot;
    delete next.activeCombat;
    delete next.activeEncounter;
    return persist({
      ok: true,
      world: next,
      expedition: loot.expedition,
      added: loot.added,
      discarded: loot.discarded,
      currentWeight: loot.currentWeight,
      candidateWeight: loot.candidateWeight,
      capacity: loot.capacity
    });
  },

  pendingDiscardFromControls: function () {
    var discard = {};
    $('[data-pending-discard]', World.panel).each(function () {
      var value = Number($(this).val());
      discard[$(this).attr('data-pending-discard')] = Number.isInteger(value) && value >= 0
        ? value : -1;
    });
    return discard;
  },

  updatePendingLootPreview: function () {
    var preview = World.previewPendingLoot(World.pendingDiscardFromControls());
    var text = preview.reason === 'no-pending-loot' ? 'no pending reward' :
      'load ' + preview.currentWeight + '/' + preview.capacity +
      ' · reward weight ' + preview.lootWeight +
      ' · discard weight ' + preview.discardedWeight +
      ' · required free weight ' + preview.requiredFreeWeight +
      (preview.claimable ? ' · claim ready' : ' · ' + preview.reason);
    $('#worldPendingLootPreview', World.panel).text(text);
    $('#worldClaimPendingLoot', World.panel).prop('disabled', !preview.claimable);
    return preview;
  },

  abandonPendingLoot: function () {
    var world = World.worldState();
    if (!world || !world.pendingLoot) return { ok: false, reason: 'no-pending-loot' };
    var next = World.resolvePendingLandmarkEncounter(world);
    next.lastEncounterOutcome = { id: next.activeEncounter && next.activeEncounter.id, outcome: 'victory-loot-abandoned' };
    next.combatResolution = {
      encounterId: next.activeCombat && next.activeCombat.encounterId,
      rewardStatus: 'abandoned'
    };
    delete next.pendingLoot;
    delete next.activeCombat;
    delete next.activeEncounter;
    return persist({ ok: true, world: next, expedition: World.expedition(), abandoned: true });
  },

  resolveEncounter: function (resolutionType) {
    var world = World.worldState();
    var expedition = World.expedition();
    if (!world || !world.activeEncounter) return { ok: false, reason: 'no-active-encounter' };
    var encounter = world.activeEncounter;
    var resolution = EncounterService.availableResolutions(encounter, expedition).filter(function (candidate) {
      return candidate.type === resolutionType || candidate.id === resolutionType;
    })[0];
    if (!resolution) return { ok: false, reason: 'unknown-resolution' };
    if (resolution.type === 'fight') return World.startCombat();
    var result = EncounterService.resolveNonCombat(encounter, resolution.id, expedition, {
      seed: world.seed,
      counter: encounter.counter
    });
    if (!result.ok) return result;
    result.expedition = ExpeditionService.normalize(result.expedition);
    if (resolution.type === 'flight' && !result.escaped) {
      var failedFlightPersisted = persist({ ok: true, world: world, expedition: result.expedition });
      if (!failedFlightPersisted.ok) return failedFlightPersisted;
      result.combat = World.startCombat();
      if (!result.combat.ok) return result.combat;
      return result;
    }
    var next = World.resolvePendingLandmarkEncounter(world);
    next.lastEncounterOutcome = { id: encounter.id, outcome: result.outcome };
    delete next.activeEncounter;
    delete next.activeCombat;
    delete next.pendingLoot;
    var resolutionPersisted = persist({ ok: true, world: next, expedition: result.expedition });
    if (!resolutionPersisted.ok) return resolutionPersisted;
    return result;
  },

  fightEncounter: function () { return World.resolveEncounter('fight'); },
  fleeEncounter: function () { return World.resolveEncounter('flight'); },
  socialEncounter: function () { return World.resolveEncounter('social'); },

  createSetpieceState: function (world, expedition) {
    var initial = SetpieceService.createInitialState(expedition.inventory);
    initial.stores = World.clone(expedition.inventory);
    if (world && world.setpieces) initial.setpieces = World.clone(world.setpieces);
    var cleared = world && world.clearedLandmarks || [];
    cleared.forEach(function (id) {
      if (!initial.setpieces.completions[id]) {
        initial.setpieces.completions[id] = { count: 1, lastCompletedAt: 0 };
      }
      var definition = SetpieceService.getDefinition(id);
      if (definition && definition.oneShot) initial.setpieces.completed[id] = true;
    });
    return initial;
  },

  persistSafeRefugeSetpiece: function (world, landmarkId, now) {
    var state = World.createSetpieceState(world, World.expedition());
    state.setpieces.completed[landmarkId] = true;
    state.setpieces.completedAt[landmarkId] = now;
    state.setpieces.completions[landmarkId] = { count: 1, lastCompletedAt: now };
    state.setpieces.flags['lantern-house-found'] = true;
    state.setpieces.unlocks['abandoned-loom'] = true;
    state.setpieces.safeReturnPoint = landmarkId;
    state.setpieces.active = null;
    world.setpieces = state.setpieces;
    return world;
  },

  activateCurrentLandmark: function (now) {
    var world = World.worldState();
    if (!world) return { ok: false, reason: 'world-unavailable' };
    if (world.activeEncounter || world.activeCombat) return { ok: false, reason: 'interaction-active' };
    var landmark = WorldService.landmarkAt(world, world.position);
    if (!landmark) return { ok: false, reason: 'no-landmark-at-position' };
    var definition = SetpieceService.getDefinition(landmark.setpieceId);
    var currentSetpiece = world.setpieces && world.setpieces.active;
    if (currentSetpiece) {
      if (currentSetpiece.landmarkId === landmark.id) {
        return { ok: true, outcome: 'setpiece-restored', world: world, scene: World.activeSetpieceScene() };
      }
      return { ok: false, reason: 'setpiece-already-active' };
    }

    var result;
    if (definition && definition.repeatable && world.clearedLandmarks.indexOf(landmark.id) >= 0) {
      result = { ok: true, world: World.clone(world), landmark: landmark, outcome: 'setpiece-offered', setpieceId: landmark.setpieceId };
      result.world.landmarks[landmark.id].status = 'in-progress';
    } else {
      result = WorldService.activateLandmark(world, landmark.id);
    }
    if (!result.ok) {
      Notifications.notify(World, result.reason === 'landmark-prerequisites-missing'
        ? 'the way forward still names what is missing: ' + result.missing.join(', ') + '.'
        : 'nothing here opens yet.');
      return result;
    }
    var timestamp = World.now(now);
    if (result.safeReturnPoint) {
      var safe = ExpeditionService.setSafeReturnPoint(World.expedition(), result.safeReturnPoint);
      result.expedition = safe.expedition;
      result.world = World.persistSafeRefugeSetpiece(result.world, landmark.id, timestamp);
      var refugePersisted = persist(result);
      if (!refugePersisted.ok) return refugePersisted;
      Notifications.notify(World, 'the lantern house will remember the way back.');
      return refugePersisted;
    }
    if (result.outcome === 'cleared' && (!definition || !definition.repeatable)) {
      var clearedPersisted = persist(result);
      if (!clearedPersisted.ok) return clearedPersisted;
      Notifications.notify(World, 'only the cleared rooms remain. they do not ask twice.');
      return clearedPersisted;
    }
    if (landmark.type === 'hostile') {
      var encounterTrigger = World.selectEncounterAtLandmark(result.world, World.expedition(), landmark);
      if (encounterTrigger.ok) {
        result.world = encounterTrigger.world;
        result.expedition = World.expedition();
        result.encounter = encounterTrigger.encounter;
        result.outcome = 'encounter-offered';
        var encounterPersisted = persist(result);
        if (!encounterPersisted.ok) return encounterPersisted;
        Notifications.notify(World, 'the checkpoint answers before its doors do.');
        return encounterPersisted;
      }
    }

    delete result.world.combatResolution;
    delete result.world.pendingLoot;
    var setpiece = SetpieceService.enter(
      World.createSetpieceState(result.world, World.expedition()), landmark.setpieceId, timestamp);
    if (!setpiece.ok) return setpiece;
    result.world.setpieces = setpiece.state.setpieces;
    result.expedition = World.expedition();
    result.scene = setpiece.scene;
    result.setpiece = setpiece;
    return persist(result);
  },

  activeSetpieceScene: function () {
    var world = World.worldState();
    var active = world && world.setpieces && world.setpieces.active;
    if (!active) return null;
    return SetpieceService.presentScene(
      World.createSetpieceState(world, World.expedition()), active.setpieceId, active.sceneId);
  },

  syncSetpieceExpedition: function (expedition, state) {
    var candidate = World.clone(expedition);
    candidate.inventory = World.clone(state.stores);
    candidate = ExpeditionService.normalize(candidate);
    if (candidate.currentWeight > candidate.capacity) {
      return {
        ok: false,
        reason: 'capacity-exceeded',
        excessWeight: candidate.currentWeight - candidate.capacity,
        expedition: ExpeditionService.normalize(expedition)
      };
    }
    return { ok: true, expedition: candidate };
  },

  chooseSetpiece: function (choiceId, now) {
    var world = World.worldState();
    var expedition = World.expedition();
    if (!world || !world.setpieces || !world.setpieces.active) return { ok: false, reason: 'no-active-setpiece' };
    var originalState = World.createSetpieceState(world, expedition);
    var result = SetpieceService.choose(originalState, choiceId, World.now(now));
    if (!result.ok) return result;
    var sync = World.syncSetpieceExpedition(expedition, result.state);
    if (!sync.ok) {
      return {
        ok: false,
        reason: sync.reason,
        excessWeight: sync.excessWeight,
        state: originalState,
        scene: World.activeSetpieceScene(),
        expedition: sync.expedition
      };
    }
    var next = World.clone(world);
    next.setpieces = result.state.setpieces;
    if (result.returnToWorld) {
      var activeId = originalState.setpieces.active.landmarkId;
      var completed = completeLandmarkAfterSetpiece(next, activeId, World.now(now));
      if (!completed.ok) return completed;
      next = completed.world;
    }
    result.world = next;
    result.expedition = sync.expedition;
    var setpiecePersisted = persist(result);
    if (!setpiecePersisted.ok) return setpiecePersisted;
    return result;
  },

  returnSafely: function () {
    var world = World.worldState();
    if (World.hasBlockingInteraction(world)) return { ok: false, reason: 'interaction-active' };
    var expedition = World.expedition();
    var result = ExpeditionService.returnSafely($SM.get('stores') || {}, expedition, 'safe-return');
    if (!result.ok) return result;
    if (world) {
      world.position = { x: expedition.safeReturnPoint.x, y: expedition.safeReturnPoint.y };
      result.world = world;
    }
    var returned = persist(result);
    if (!returned.ok) return returned;
    GameCoordinator.travelTo('district');
    Notifications.notify(District, 'the expedition returns with what it could carry home.');
    return returned;
  },

  defeat: function (cause) {
    return defeatWithState(cause);
  },

  addLoot: function (loot) {
    return persist(ExpeditionService.addLoot(World.expedition(), loot));
  },

  validationMessage: function (validation, fallback) {
    if (!validation) return fallback || 'loadout rejected';
    var parts = [];
    if (Object.keys(validation.missingResources).length) {
      parts.push('missing ' + Object.keys(validation.missingResources).map(function (id) {
        return validation.missingResources[id] + ' ' + id;
      }).join(', '));
    }
    if (validation.excessWeight > 0) parts.push('excess weight ' + validation.excessWeight);
    if (validation.invalidQuantities.length) parts.push('invalid quantities');
    if (validation.unknownItems.length) parts.push('unknown items');
    return parts.join(' · ') || fallback || 'loadout ready';
  },

  mapText: function (world) {
    if (!world) return 'the map has not been drawn.';
    var radius = 4;
    var revealed = {};
    world.revealed.forEach(function (value) { revealed[value] = true; });
    var lines = [];
    for (var y = world.position.y - radius; y <= world.position.y + radius; y++) {
      var line = '';
      for (var x = world.position.x - radius; x <= world.position.x + radius; x++) {
        var point = { x: x, y: y };
        var pointKey = WorldService.coordinateKey(point);
        if (x < 0 || y < 0 || x >= world.width || y >= world.height || !revealed[pointKey]) {
          line += ' ';
        } else if (x === world.position.x && y === world.position.y) {
          line += '@';
        } else if (x === world.home.x && y === world.home.y) {
          line += 'H';
        } else if (WorldService.landmarkAt(world, point)) {
          line += world.clearedLandmarks.indexOf(WorldService.landmarkAt(world, point).id) >= 0 ? '✓' : 'L';
        } else {
          var tile = WorldService.tileAt(world, point);
          line += tile === '#' ? '█' : tile === '!' ? '!' : '·';
        }
      }
      lines.push(line);
    }
    return lines.join('\n');
  },

  renderEncounter: function (world, expedition) {
    var panel = $('#worldEncounter', World.panel).empty();
    var encounter = world && world.activeEncounter;
    if (!encounter || world.activeCombat) return panel.hide();
    panel.show();
    $('<h2>').text(encounter.title).appendTo(panel);
    $('<div>').addClass('worldThreat').text(
      'threat ' + encounter.threat.value + ' · ' + encounter.threat.label).appendTo(panel);
    EncounterService.availableResolutions(encounter, expedition).forEach(function (resolution) {
      var card = $('<div>').addClass('worldChoiceCard').appendTo(panel);
      $('<h3>').text(resolution.label).appendTo(card);
      $('<p>').text(resolution.eligibility.description).appendTo(card);
      $('<p>').addClass('worldChoiceMeta').text(
        'cost: ' + (resolution.costs.length ? resolution.costs.map(function (cost) { return cost.display; }).join(', ') : 'none'))
        .appendTo(card);
      $('<p>').addClass('worldChoiceMeta').text('consequence: ' + resolution.consequence.summary).appendTo(card);
      if (resolution.blockedReasons.length) {
        $('<p>').addClass('worldBlocked').text(resolution.blockedReasons.join(' · ')).appendTo(card);
      }
      var button = $('<button>').addClass('button worldActionButton').text(resolution.label)
        .attr('data-resolution', resolution.type).on('click.world', function () {
          World.resolveEncounter($(this).attr('data-resolution'));
        }).appendTo(card);
      button.prop('disabled', !resolution.eligible);
    });
  },

  renderCombat: function (world) {
    if (World._combatRenderTimer !== null && typeof clearTimeout === 'function') {
      clearTimeout(World._combatRenderTimer);
      World._combatRenderTimer = null;
    }
    var panel = $('#worldCombat', World.panel).empty();
    var combat = world && world.activeCombat;
    if (!combat) return panel.hide();
    var nextRefresh = null;
    function rememberCooldown(remaining) {
      if (remaining > 0 && (nextRefresh === null || remaining < nextRefresh)) nextRefresh = remaining;
    }
    panel.show();
    $('<h2>').text('Fight · ' + combat.encounterId).appendTo(panel);
    $('<div>').addClass('worldCombatHp').text(
      'you ' + combat.playerHp + '/' + combat.playerMaxHp + ' HP · enemy ' + combat.enemyHp + '/' + combat.enemyMaxHp + ' HP')
      .appendTo(panel);
    if (world.pendingLoot) {
      var pendingPreview = World.previewPendingLoot({});
      var rewardText = Object.keys(world.pendingLoot).map(function (id) {
        return world.pendingLoot[id] + ' ' + id;
      }).join(', ');
      $('<p>').addClass('worldBlocked').text('capacity full · integral reward pending: ' + rewardText)
        .appendTo(panel);
      $('<p>').attr('id', 'worldPendingLootPreview').addClass('worldChoiceMeta').text(
        'load ' + pendingPreview.currentWeight + '/' + pendingPreview.capacity +
        ' · reward weight ' + pendingPreview.lootWeight +
        ' · required free weight ' + pendingPreview.requiredFreeWeight
      ).appendTo(panel);
      var discardControls = $('<div>').addClass('worldPendingDiscard').appendTo(panel);
      var pendingExpedition = World.expedition();
      Object.keys(pendingExpedition.inventory).forEach(function (id) {
        if (!(pendingExpedition.inventory[id] > 0)) return;
        var row = $('<label>').addClass('worldLoadoutRow').appendTo(discardControls);
        $('<span>').text('discard ' + id + ' (held ' + pendingExpedition.inventory[id] + ')').appendTo(row);
        $('<input>').attr({
          type: 'number', min: '0', step: '1', max: String(pendingExpedition.inventory[id]), value: '0',
          'data-pending-discard': id
        }).on('input.world', World.updatePendingLootPreview).appendTo(row);
      });
      $('<button>').attr('id', 'worldClaimPendingLoot').addClass('button worldActionButton')
        .text('discard and claim all').prop('disabled', true).on('click.world', function () {
          World.claimPendingLoot(World.pendingDiscardFromControls());
        }).appendTo(panel);
      $('<button>').addClass('button worldActionButton').text('abandon loot').on('click.world', World.abandonPendingLoot)
        .appendTo(panel);
      World.updatePendingLootPreview();
      return;
    }
    if (combat.phase !== 'ACTIVE') return;
    var controls = $('<div>').addClass('worldCombatActions').appendTo(panel);
    Object.keys(combat.actions).forEach(function (actionId) {
      if (actionId === 'use-supply') return;
      var status = CombatService.actionStatus(combat, actionId, Engine.now());
      rememberCooldown(status.remaining);
      var label = actionId + (status.remaining ? ' · ' + status.remaining + 'ms' : '');
      $('<button>').addClass('button worldActionButton').text(label).prop('disabled', !status.eligible)
        .on('click.world', function () {
          World.combatPlayerAction(actionId, combat.commandNonce + 1, Engine.now());
        }).appendTo(controls);
    });
    var healRemaining = CombatService.remainingCooldown(combat, 'supply:cloth', Engine.now());
    rememberCooldown(healRemaining);
    $('<button>').addClass('button worldActionButton').text(
      'heal (' + (combat.supplies.cloth || 0) + ' cloth)' + (healRemaining ? ' · ' + healRemaining + 'ms' : ''))
      .prop('disabled', combat.playerHp >= combat.playerMaxHp || !combat.supplies.cloth || healRemaining > 0)
      .on('click.world', function () { World.combatHeal('cloth', combat.commandNonce + 1, Engine.now()); })
      .appendTo(controls);
    var enemyRemaining = CombatService.remainingCooldown(combat, 'enemy', Engine.now());
    rememberCooldown(enemyRemaining);
    $('<p>').addClass('worldEnemyCadence').text(
      enemyRemaining > 0 ? 'enemy attack in ' + enemyRemaining + 'ms' : 'enemy attack imminent')
      .appendTo(controls);
    if (nextRefresh !== null && typeof setTimeout === 'function') {
      World._combatRenderTimer = setTimeout(function () {
        World._combatRenderTimer = null;
        World.render();
      }, nextRefresh + 16);
    }
  },

  renderSetpiece: function (world) {
    var panel = $('#worldSetpiece', World.panel).empty();
    var active = world && world.setpieces && world.setpieces.active;
    if (!active) return panel.hide();
    var scene = World.activeSetpieceScene();
    var definition = SetpieceService.getDefinition(active.setpieceId);
    if (!scene || !definition) return panel.hide();
    panel.show();
    $('<h2>').text(definition.title).appendTo(panel);
    if (scene.image) $('<img>').addClass('worldSceneImage').attr({ src: scene.image, alt: scene.character || '' }).appendTo(panel);
    var narrative = $('<div>').addClass('worldNarrative').appendTo(panel);
    scene.text.forEach(function (line) { $('<p>').text(line).appendTo(narrative); });
    Object.keys(scene.choices).forEach(function (choiceId) {
      var choice = scene.choices[choiceId];
      var card = $('<div>').addClass('worldChoiceCard').appendTo(panel);
      $('<h3>').text(choice.text).appendTo(card);
      $('<p>').addClass('worldChoiceMeta').text('condition: ' + choice.condition).appendTo(card);
      $('<p>').addClass('worldChoiceMeta').text(
        'cost: ' + (choice.cost ? Object.keys(choice.cost).map(function (id) { return choice.cost[id] + ' ' + id; }).join(', ') : 'none'))
        .appendTo(card);
      $('<p>').addClass('worldChoiceMeta').text('consequence: ' + choice.consequence).appendTo(card);
      $('<button>').addClass('button worldActionButton').text(choice.text).prop('disabled', !choice.eligible)
        .on('click.world', function () {
          var result = World.chooseSetpiece(choiceId, Engine.now());
          if (!result.ok && result.reason === 'capacity-exceeded') {
            Notifications.notify(World,
              'the pack is at full capacity. that choice would exceed it by ' + result.excessWeight + ' weight.');
          }
        }).appendTo(card);
    });
  },

  render: function () {
    World.syncEnemyCadence();
    if (!World.panel || !World.panel.length) return;
    var expedition = World.expedition();
    var world = World.worldState();
    var active = expedition.status === 'active';
    var interaction = World.hasBlockingInteraction(world);
    $('#worldPreparation', World.panel).toggle(!active);
    $('#worldExploration', World.panel).toggle(active && !interaction);
    $('#worldReturn', World.panel).toggle(active && !interaction);
    $('#worldEmbark', World.panel).toggle(!active);

    var validation = World.validateSelection();
    $('#worldLoadoutValidation', World.panel).text(
      validation.weight + '/' + validation.capacity + ' weight' +
      (validation.valid ? ' · ready' : ' · ' + World.validationMessage(validation))
    );
    Button.setDisabled($('#worldEmbark', World.panel), !validation.valid || !World.isUnlocked());
    $('#worldStatus', World.panel).text(active && world
      ? 'position ' + world.position.x + ',' + world.position.y +
        ' · wine ' + expedition.inventory.wine +
        ' · load ' + expedition.currentWeight + '/' + expedition.capacity +
        ' · revealed ' + world.revealed.length
      : 'capacity ' + ExpeditionService.Rules.BASE_CAPACITY + ' · movement costs 1 wine');
    $('#worldMap', World.panel).text(World.mapText(world));

    var landmark = world && WorldService.landmarkAt(world, world.position);
    $('#worldLandmarkStatus', World.panel).text(landmark
      ? landmark.id + ' · ' + landmark.status
      : 'no landmark at this position');
    Button.setDisabled($('#worldLandmark', World.panel), !active || !landmark || interaction);
    $('#worldMovement .button', World.panel).each(function () { Button.setDisabled($(this), !active || interaction); });
    World.renderEncounter(world, expedition);
    World.renderCombat(world);
    World.renderSetpiece(world);
  },

  keyUp: function (event) {
    var directions = { 38: 'north', 87: 'north', 40: 'south', 83: 'south', 37: 'west', 65: 'west', 39: 'east', 68: 'east' };
    var direction = directions[event.which || event.keyCode];
    var world = World.worldState();
    if (direction && World.expedition().status === 'active' && !World.hasBlockingInteraction(world)) World.move(direction);
    else if ((event.which === 37 || event.which === 65) && World.expedition().status !== 'active') {
      GameCoordinator.travelTo('district');
    }
    return false;
  },

  handleStateUpdates: function (event) {
    if (!event || ['world', 'expedition', 'stores', 'district'].indexOf(event.category) >= 0) World.render();
  },

  dispose: function () {
    World.cancelEnemyCadence(true);
    if (World._subscriptionActive) $.Dispatch('stateUpdate').unsubscribe(World.handleStateUpdates);
    World._subscriptionActive = false;
    if (World._combatRenderTimer !== null && typeof clearTimeout === 'function') {
      clearTimeout(World._combatRenderTimer);
      World._combatRenderTimer = null;
    }
    if (World.panel) World.panel.remove();
    if (World.tab) World.tab.remove();
    World.panel = null;
    World.tab = null;
    World._initialized = false;
    if (Engine.updateSlider) Engine.updateSlider();
  }
  };
}());

var ExpeditionController = {
  validateLoadout: function (selection) { return World.validateSelection(selection); },
  embark: function (selection) { return World.embark(selection); },
  addLoot: function (loot) { return World.addLoot(loot); },
  previewPendingLoot: function (discard) { return World.previewPendingLoot(discard); },
  claimPendingLoot: function (discard) { return World.claimPendingLoot(discard); },
  abandonPendingLoot: function () { return World.abandonPendingLoot(); },
  returnSafely: function (reason) { return World.returnSafely(reason); },
  defeat: function (cause) { return World.defeat(cause); }
};

if (typeof ContentRegistry !== 'undefined' && typeof WorldService !== 'undefined') {
  var landmarkNames = {
    'lantern-house': 'Lantern House',
    'abandoned-loom': 'Abandoned Loom',
    'old-checkpoint': 'Old Checkpoint',
    'night-market': 'Night Market',
    'quiet-hospital': 'Quiet Hospital',
    'red-gate': 'The Red Gate'
  };
  WorldService.LandmarkDefinitions.forEach(function (definition) {
    ContentRegistry.registerLandmark({
      id: definition.id,
      name: landmarkNames[definition.id],
      type: definition.type,
      setpieceId: definition.setpieceId,
      requires: definition.requires.slice(),
      oneShot: definition.oneShot
    });
  });
}
if (typeof LocationRegistry !== 'undefined') LocationRegistry.registerLocation(World);
