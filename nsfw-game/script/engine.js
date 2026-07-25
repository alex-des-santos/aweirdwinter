/**
 * Engine — core orchestrator.
 * Adapted from A Dark Room (doublespeakgames).
 * Removed: Ship, Space, Fabricator, Prestige, Scoring, Dropbox, GA, mobile check.
 * Added:   scene image hook (Events.setSceneImage).
 */

/**
 * _() — identity translation stub.
 * ADR's Button.js (copied verbatim) calls _(key) on cost resource names
 * to support localisation.  We don't have a translation system, so we
 * just return the string as-is.  Swap this out for a real i18n function
 * (e.g. gettext-style lookup) if you ever add localisation.
 */
window._ = function (s) {
  return typeof s === 'string' ? s : String(s);
};

(function () {

  var Engine = window.Engine = {

    VERSION: 1.0,
    MAX_STORE: 99999999999999,
    SAVE_DISPLAY: 30 * 1000,
    GAME_OVER: false,

    // Pub/sub topics registry (jQuery.Callbacks wrapper)
    topics: {},

    // ── Player perks ──────────────────────────────────────────────────────────
    // Add entries here as you unlock new skill trees.
    // Each perk is checked at runtime (e.g. $SM.hasPerk('silver tongue')).
    Perks: {
      'silver tongue': {
        name: 'silver tongue',
        desc: 'charm actions cost 1 less',
        notify: 'learned the art of persuasion'
      },
      'intuition': {
        name: 'intuition',
        desc: 'read encounters more accurately',
        notify: 'learned to read the room'
      },
      'patience': {
        name: 'patience',
        desc: 'cooldowns reduced by 20%',
        notify: 'learned to wait for the right moment'
      },
      'collector': {
        name: 'collector',
        desc: 'carry capacity increased',
        notify: 'learned to pack more efficiently'
      },
      'discreet': {
        name: 'discreet',
        desc: 'avoid negative events more often',
        notify: 'learned when to stay quiet'
      }
    },

    options: {
      state: null,
      debug: false,
      log: false,
      doubleTime: false,
      asciiMode: false,
      clock: null,
      rng: null
    },

    clock: null,
    rng: null,
    scheduler: null,
    _anonymousTimerId: 0,
    _persistenceNotices: [],
    saveService: null,
    _initialized: false,

    getSaveService: function () {
      if (!Engine.saveService) {
        Engine.saveService = StateGateway.createSaveService({
          storage: typeof localStorage !== 'undefined' ? localStorage : null,
          encode: StateGateway.encodeBase64,
          decode: StateGateway.decodeBase64,
          notify: function (message) { Engine._persistenceNotices.push(message); }
        });
      }
      return Engine.saveService;
    },

    flushPersistenceNotices: function () {
      while (Engine._persistenceNotices.length) {
        Notifications.notify(null, Engine._persistenceNotices.shift());
      }
    },

    configureRuntime: function (options) {
      options = options || {};
      if (Engine.scheduler) Engine.scheduler.dispose();
      Engine.clock = options.clock || RuntimeScheduler.systemClock();
      Engine.rng = options.rng || RuntimeScheduler.systemRng();
      Engine.scheduler = new RuntimeScheduler.Scheduler({
        clock: Engine.clock,
        rng: Engine.rng
      });
    },

    // ── Bootstrap ─────────────────────────────────────────────────────────────
    init: function (options) {
      if (Engine._initialized) return false;
      Engine._initialized = true;
      this.options = $.extend(this.options, options);
      this.configureRuntime(this.options);
      this._debug  = this.options.debug;
      this._log    = this.options.log;

      Engine.disableSelection();

      if (this.options.state != null) {
        var injected = Engine.getSaveService().prepare(this.options.state);
        window.State = injected.ok ? injected.state : StateGateway.createDefaultState();
      } else {
        Engine.loadGame();
      }

      // Nested location slider lives inside #main
      $('<div>').attr('id', 'locationSlider').appendTo('#main');

      // ── Menu bar ────────────────────────────────────────────────────────────
      var menu = $('<div>').addClass('menu').appendTo('body');

      $('<span>').addClass('lightsOff menuBtn').text('lights off.')
        .click(Engine.turnLightsOff).appendTo(menu);

      $('<span>').addClass('hyper menuBtn').text('hyper.')
        .click(Engine.confirmHyperMode).appendTo(menu);

      $('<span>').addClass('asciiMode menuBtn').text('ascii.')
        .click(Engine.toggleAsciiMode).appendTo(menu);

      $('<span>').addClass('menuBtn').text('restart.')
        .click(Engine.confirmDelete).appendTo(menu);

      $('<span>').addClass('menuBtn').text('save.')
        .click(Engine.exportImport).appendTo(menu);

      // ── Splash screen ──────────────────────────────────────────────────────
      // First-time only. Tracks via game.splashSeen so we don't re-show after
      // the player closes it (saves and reloads alike).
      if (!$SM.get('game.splashSeen')) {
        // Splash visible — register click handler. CSS keeps it visible by default.
        $('#splashBegin').off('click').on('click', function () {
          $('#splash').addClass('hidden');
          $SM.set('game.splashSeen', true);
          Events.setSceneImage('img/woman_1_the_lamplighter.png');
          Engine.setTimeout(function () { Events.setSceneImage(null); }, 12000);
        });
      } else {
        $('#splash').addClass('hidden');
      }

      // ── Input handlers ──────────────────────────────────────────────────────
      $('body').off('keydown').keydown(Engine.keyDown);
      $('body').off('keyup').keyup(Engine.keyUp);
      $(window).off('resize.redDen').on('resize.redDen', Engine.handleViewportChange);

      // ── State update subscription ────────────────────────────────────────────
      $.Dispatch('stateUpdate').subscribe(Engine.handleStateUpdates);

      // ── Module init ──────────────────────────────────────────────────────────
      $SM.init();
      var locationErrors = LocationRegistry.validateAll();
      if (locationErrors.length > 0) {
        throw new Error('invalid location content:\n' + locationErrors.join('\n'));
      }
      Notifications.init();
      Engine.flushPersistenceNotices();
      Events.init();
      if (typeof GameCoordinator !== 'undefined') {
        GameCoordinator.configure({
          Engine: Engine,
          LocationRegistry: LocationRegistry,
          ExpeditionService: typeof ExpeditionController !== 'undefined' ? ExpeditionController : null,
          G1Bootstrap: typeof G1Bootstrap !== 'undefined' ? G1Bootstrap : null
        });
        GameCoordinator.initialize();
      } else {
        Den.init();
        if (Parlour.isUnlocked()) Parlour.init();
      }

      // ── Restore persisted config ─────────────────────────────────────────────
      if ($SM.get('config.lightsOff', true)) {
        Engine.turnLightsOff();
      }
      if ($SM.get('config.hyperMode', true)) {
        Engine.triggerHyperMode();
      }
      if ($SM.get('config.asciiMode', true)) {
        Engine.options.asciiMode = true;
        $('.asciiMode.menuBtn').css('color', '#c0a070');
      }

      // ── Scene image toggle (click to flip PNG ↔ ASCII) ──────────────────────
      $('#sceneImageToggle').off('click').on('click', Engine.toggleAsciiMode);

      Engine.travelTo(Den);
    },

    // ── ASCII mode toggle ────────────────────────────────────────────────────
    toggleAsciiMode: function () {
      Engine.options.asciiMode = !Engine.options.asciiMode;
      $SM.set('config.asciiMode', Engine.options.asciiMode);
      $('.asciiMode.menuBtn').css('color', Engine.options.asciiMode ? '#c0a070' : '#555');
      // Re-render current scene image if any
      var el = $('#sceneImage');
      var bg = el.css('background-image');
      if (bg && bg !== 'none') {
        var m = bg.match(/url\("?([^")]+)"?\)/);
        if (m && m[1]) {
          Events.setSceneImage(m[1], { force: true });
        }
      }
    },

    // ── Save / Load ───────────────────────────────────────────────────────────

    saveGame: function () {
      if (typeof Storage !== 'undefined' && localStorage) {
        if (Engine._saveTimer != null) {
          Engine.cancelTimer(Engine._saveTimer);
          Engine._saveTimer = null;
        }
        if (typeof Engine._lastNotify === 'undefined' ||
            Engine.now() - Engine._lastNotify > Engine.SAVE_DISPLAY) {
          $('#saveNotify').css('opacity', 1).animate({ opacity: 0 }, 1000, 'linear');
          Engine._lastNotify = Engine.now();
        }
        var committed = Engine.getSaveService().commit(State);
        if (!committed.ok) {
          Engine.log('WARNING: save was not committed: ' + committed.error);
          return committed;
        }
        window.State = committed.state;
        return committed;
      }
    },

    loadGame: function () {
      var loaded = Engine.getSaveService().load();
      window.State = loaded.state || StateGateway.createDefaultState();
      if (loaded.ok) Engine.log('loaded save.');
      else Engine.log('WARNING: save recovery required: ' + loaded.error);
      return loaded;
    },

    // ── Export / Import ───────────────────────────────────────────────────────

    exportImport: function () {
      Events.startEvent({
        title: 'Export / Import',
        scenes: {
          start: {
            text: ['export or import save data.', 'use for backups or migrating devices.'],
            buttons: {
              'export': { text: 'export', nextScene: { 1: 'inputExport' } },
              'import': { text: 'import', nextScene: { 1: 'confirm' } },
              'cancel': { text: 'cancel', nextScene: 'end' }
            }
          },
          'inputExport': {
            text: ['save this code somewhere safe.'],
            textarea: Engine.export64(),
            readonly: true,
            onLoad: function () {},
            buttons: { 'done': { text: 'done', nextScene: 'end', onChoose: Engine.disableSelection } }
          },
          'confirm': {
            text: ['imports are validated before replacing your current save.', 'invalid data leaves your current save untouched.'],
            buttons: {
              'yes': { text: 'yes', nextScene: { 1: 'inputImport' }, onChoose: Engine.enableSelection },
              'no':  { text: 'no',  nextScene: { 1: 'start' } }
            }
          },
          'inputImport': {
            text: ['paste the save code here.'],
            textarea: '',
            buttons: {
              'okay':   { text: 'import', nextScene: 'end', onChoose: Engine.import64 },
              'cancel': { text: 'cancel', nextScene: 'end' }
            }
          }
        }
      });
    },

    export64: function () {
      Engine.enableSelection();
      var exported = Engine.getSaveService().exportSave(State);
      if (!exported.ok) {
        Engine._persistenceNotices.push('save export failed; current data was preserved');
        Engine.flushPersistenceNotices();
        return '';
      }
      return exported.encoded.replace(/[\s.\n]/g, '');
    },

    import64: function (s) {
      Engine.disableSelection();
      var imported = Engine.getSaveService().importSave(s);
      Engine.flushPersistenceNotices();
      if (imported.ok) {
        window.State = imported.state;
        location.reload();
      }
      return imported;
    },

    // ── Delete / Restart ──────────────────────────────────────────────────────

    confirmDelete: function () {
      Events.startEvent({
        title: 'Restart?',
        scenes: {
          start: {
            text: ['restart from the beginning?'],
            buttons: {
              'yes': { text: 'yes', nextScene: 'end', onChoose: Engine.deleteSave },
              'no':  { text: 'no',  nextScene: 'end' }
            }
          }
        }
      });
    },

    deleteSave: function () {
      if (typeof Storage !== 'undefined' && localStorage) {
        window.State = StateGateway.createDefaultState();
        Engine.getSaveService().reset();
      }
      location.reload();
    },

    // ── Lights ────────────────────────────────────────────────────────────────

    findStylesheet: function (title) {
      for (var i = 0; i < document.styleSheets.length; i++) {
        if (document.styleSheets[i].title === title) return document.styleSheets[i];
      }
      return null;
    },

    isLightsOff: function () {
      var css = Engine.findStylesheet('darkenLights');
      return css != null && !css.disabled;
    },

    turnLightsOff: function () {
      var css = Engine.findStylesheet('darkenLights');
      if (css == null) {
        if (!StartupAudit.inspect('css/dark.css', 'stylesheet')) return;
        $('head').append('<link rel="stylesheet" href="css/dark.css" type="text/css" title="darkenLights"/>');
        $('.lightsOff').text('lights on.');
        $SM.set('config.lightsOff', true, true);
      } else if (css.disabled) {
        css.disabled = false;
        $('.lightsOff').text('lights on.');
        $SM.set('config.lightsOff', true, true);
      } else {
        css.disabled = true;
        $('.lightsOff').text('lights off.');
        $SM.set('config.lightsOff', false, true);
      }
    },

    // ── Hyper mode (2× speed) ─────────────────────────────────────────────────

    confirmHyperMode: function () {
      if (!Engine.options.doubleTime) {
        Events.startEvent({
          title: 'Go Hyper?',
          scenes: {
            start: {
              text: ['hyper mode doubles game speed.'],
              buttons: {
                'yes': { text: 'yes', nextScene: 'end', onChoose: Engine.triggerHyperMode },
                'no':  { text: 'no',  nextScene: 'end' }
              }
            }
          }
        });
      } else {
        Engine.triggerHyperMode();
      }
    },

    triggerHyperMode: function () {
      Engine.options.doubleTime = !Engine.options.doubleTime;
      $('.hyper').text(Engine.options.doubleTime ? 'classic.' : 'hyper.');
      $SM.set('config.hyperMode', Engine.options.doubleTime, false);
    },

    // ── Navigation ────────────────────────────────────────────────────────────

    activeModule: null,

    /**
     * Slide to a module's panel.
     * Each panel is 700px wide; panels are siblings inside #locationSlider.
     */
    travelTo: function (module) {
      if (Engine.activeModule === module) return;

      var currentIndex = Engine.activeModule
        ? $('#locationSlider').children('.location').index(Engine.activeModule.panel)
        : 0;

      $('div.headerButton').removeClass('selected');
      module.tab.addClass('selected');

      var slider     = $('#locationSlider');
      var panelWidth = Engine.getPanelWidth();
      var panelIndex = slider.children('.location').index(module.panel);
      var diff       = Math.abs(panelIndex - currentIndex);

      slider.stop(true, true).animate({ left: -(panelIndex * panelWidth) + 'px' }, 300 * diff);

      Engine.activeModule = module;
      module.onArrival(diff);
      Engine.updateResponsiveRegions(module);
      Notifications.printQueue(module);
    },

    /**
     * Move #storesContainer below top_container.
     * Call from onArrival of each module.
     */
    moveStoresView: function () {
      var stores = $('#storesContainer');
      if (!stores.length) return;
      stores.css('top', '');
    },

    getPanelWidth: function () {
      return Math.min(700, Math.max(320, window.innerWidth || 700));
    },

    updateResponsiveRegions: function (module) {
      var notifications = $('#notifications');
      var stores = $('#storesContainer');
      if ((window.innerWidth || 700) <= 600 && module && module.panel) {
        var status = module.panel.children('.locationStatus');
        if (status.length) {
          notifications.appendTo(status);
          stores.appendTo(status);
        }
      } else {
        notifications.appendTo('#wrapper');
        stores.appendTo('#wrapper');
      }
    },

    handleViewportChange: function () {
      Engine.updateSlider();
      Engine.updateOuterSlider();
      if (!Engine.activeModule || !Engine.activeModule.panel) return;
      var panelIndex = $('#locationSlider').children('.location').index(Engine.activeModule.panel);
      $('#locationSlider').stop(true, true).css('left', -(panelIndex * Engine.getPanelWidth()) + 'px');
      Engine.updateResponsiveRegions(Engine.activeModule);
    },

    updateSlider: function () {
      var s = $('#locationSlider');
      var panelWidth = Engine.getPanelWidth();
      s.children('.location').css('width', panelWidth + 'px');
      s.width((s.children().length * panelWidth) + 'px');
    },

    updateOuterSlider: function () {
      var s = $('#outerSlider');
      s.width((s.children().length * Engine.getPanelWidth()) + 'px');
    },

    // ── Keyboard ──────────────────────────────────────────────────────────────

    keyLock: false,
    tabNavigation: true,

    keyDown: function (e) {
      e = e || window.event;
      if (!Engine.keyPressed && !Engine.keyLock) {
        Engine.pressed = true;
        if (Engine.activeModule.keyDown) Engine.activeModule.keyDown(e);
      }
      return $.inArray(e.keyCode, [37, 38, 39, 40]) < 0;
    },

    keyUp: function (e) {
      Engine.pressed = false;
      if (Engine.activeModule.keyUp) {
        Engine.activeModule.keyUp(e);
      } else {
        var direction = 0;
        if (e.which === 37 || e.which === 65) direction = -1;
        if (e.which === 39 || e.which === 68) direction = 1;
        if (direction && Engine.tabNavigation) {
          if (typeof GameCoordinator !== 'undefined') {
            var targetId = GameCoordinator.adjacentLocation(Engine.activeModule.id, direction);
            if (targetId) GameCoordinator.travelTo(targetId);
          } else if (direction < 0 && Engine.activeModule !== Den) {
            Engine.travelTo(Den);
          }
        }
      }
      return false;
    },

    // ── Selection helpers (text select lock during events) ────────────────────

    disableSelection: function () {
      document.onselectstart = function (e) { return $(e.target).hasClass('menuBtn'); };
      document.onmousedown   = function (e) { return $(e.target).hasClass('menuBtn'); };
    },

    enableSelection: function () {
      document.onselectstart = function () { return true; };
      document.onmousedown   = function () { return true; };
    },

    autoSelect: function (selector) {
      $(selector).focus().select();
    },

    // ── Misc helpers ──────────────────────────────────────────────────────────

    random: function () {
      if (!Engine.scheduler) Engine.configureRuntime(Engine.options);
      return Engine.scheduler.random();
    },

    now: function () {
      if (!Engine.scheduler) Engine.configureRuntime(Engine.options);
      return Engine.scheduler.now();
    },

    getGuid: function () {
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Engine.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
      });
    },

    getIncomeMsg: function (num, delay) {
      return (num > 0 ? '+' : '') + num + ' per ' + delay + 's';
    },

    log: function (msg) {
      if (this._log) console.log(msg);
    },

    handleStateUpdates: function (e) { /* extend if needed */ },

    // ── Keyed timers (respect doubleTime mode) ───────────────────────────────

    schedule: function (key, dueAt, fn, scope) {
      if (!Engine.scheduler) Engine.configureRuntime(Engine.options);
      return Engine.scheduler.schedule(key, dueAt, fn, { scope: scope });
    },

    repeat: function (key, intervalMs, fn, options) {
      if (!Engine.scheduler) Engine.configureRuntime(Engine.options);
      return Engine.scheduler.repeat(key, intervalMs, fn, options || {});
    },

    cancelTimer: function (key) {
      return Engine.scheduler ? Engine.scheduler.cancel(key) : false;
    },

    disposeTimerScope: function (scope) {
      return Engine.scheduler ? Engine.scheduler.disposeScope(scope) : 0;
    },

    setInterval: function (fn, ms, skipDouble, key, scope) {
      if (Engine.options.doubleTime && !skipDouble) ms /= 2;
      key = key || 'anonymous.interval.' + (++Engine._anonymousTimerId);
      return Engine.repeat(key, ms, fn, { scope: scope, lastRunAt: Engine.now() });
    },

    setTimeout: function (fn, ms, skipDouble, key, scope) {
      if (Engine.options.doubleTime && !skipDouble) ms /= 2;
      key = key || 'anonymous.timeout.' + (++Engine._anonymousTimerId);
      return Engine.schedule(key, Engine.now() + ms, fn, scope);
    }
  };

  // ── jQuery pub/sub dispatcher (identical to ADR) ──────────────────────────
  $.Dispatch = function (id) {
    var topic = id && Engine.topics[id];
    if (!topic) {
      var cbs = jQuery.Callbacks();
      topic = { publish: cbs.fire, subscribe: cbs.add, unsubscribe: cbs.remove };
      if (id) Engine.topics[id] = topic;
    }
    return topic;
  };

  // ── Boot ──────────────────────────────────────────────────────────────────
  StartupAudit.onComplete(function (audit) {
    if (audit.approved) {
      Engine.init();
    } else {
      console.error('[StartupAudit] engine bootstrap blocked', audit);
    }
  });

})();
