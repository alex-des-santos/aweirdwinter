/**
 * Den — the starting location module.
 * Mirrors A Dark Room's Room module, adapted for a new theme.
 *
 * CANDLES replaces FIRE      (0 Dead → 4 Blazing)
 * ATMOSPHERE replaces TEMP   (0 Cold → 4 Intimate)
 * COMPANION replaces BUILDER (levels 0–4, triggers progression)
 * WINE replaces WOOD         (basic fuel / currency)
 *
 * Progression gate (identical pattern to ADR):
 *   1. Light candles (free first time)
 *   2. Companion arrives when candles > smoldering
 *   3. Atmosphere warms as companion recovers
 *   4. Companion at level 4 → generates wine income, unlocks builds
 *   5. Parlour unlocks (like Outside) after first build
 *
 * To add a new location: see engine.js and follow the Outside.init() pattern.
 */
var Den = {

  // ── Timing constants ──────────────────────────────────────────────────────
  _CANDLE_COOL_DELAY:    5 * 60 * 1000, // ms before candles dim
  _ATMOS_DELAY:         30 * 1000,      // ms between atmosphere updates
  _COMPANION_DELAY:   0.5 * 60 * 1000,  // ms between companion state ticks
  _STOKE_COOLDOWN:            10,        // seconds
  _NEED_WINE_DELAY:    15 * 1000,        // ms after companion arrives → need wine

  buttons: {},  // tracks which build buttons have been shown

  // ── Craftables ────────────────────────────────────────────────────────────
  // type: 'building' | 'tool' | 'upgrade' | 'weapon' | 'good'
  // Buildings are tracked in game.buildings[name], everything else in stores[name].
  // cost() is a function so scaling costs can read current build count from $SM.
  Craftables: {

    // ── Buildings (require companion level >= 4) ──────────────────────────

    'lounger': {
      name: 'lounger',
      button: null,
      maximum: 5,
      availableMsg: 'companion says more seating would help.',
      buildMsg: 'a plush lounger is added to the den.',
      maxMsg: 'the den is full of loungers.',
      type: 'building',
      cost: function () {
        var n = $SM.get('game.buildings["lounger"]', true);
        return { wine: 10 + (n * 10) };
      }
    },

    'wardrobe': {
      name: 'wardrobe',
      button: null,
      maximum: 1,
      availableMsg: 'companion thinks better attire would make an impression.',
      buildMsg: 'a tall wardrobe stands in the corner, full of possibilities.',
      type: 'building',
      cost: function () { return { cloth: 50, coin: 20 }; }
    },

    'wine rack': {
      name: 'wine rack',
      button: null,
      maximum: 1,
      availableMsg: 'running low. a rack would keep things stocked.',
      buildMsg: 'the rack gleams. there will be no shortage now.',
      type: 'building',
      cost: function () { return { coin: 60 }; }
    },

    'parlour': {
      name: 'parlour',
      button: null,
      maximum: 1,
      availableMsg: 'companion says guests could be useful.',
      buildMsg: 'the parlour is open. word will get around.',
      type: 'building',
      cost: function () { return { cloth: 200, coin: 50 }; }
    },

    'boutique': {
      name: 'boutique',
      button: null,
      maximum: 1,
      availableMsg: 'companion says finer things require a proper shop.',
      buildMsg: 'the boutique opens its doors. quality has a price.',
      type: 'building',
      cost: function () { return { cloth: 400, charm: 100 }; }
    },

    'boudoir': {
      name: 'boudoir',
      button: null,
      maximum: 1,
      availableMsg: 'a private space would allow for more intimate arrangements.',
      buildMsg: 'the boudoir is complete. velvet and shadow.',
      type: 'building',
      cost: function () { return { cloth: 600, coin: 200, charm: 50 }; }
    },

    'club': {
      name: 'club',
      button: null,
      maximum: 1,
      availableMsg: 'a proper venue. coin begets coin.',
      buildMsg: 'the club opens. the district will notice.',
      type: 'building',
      cost: function () { return { cloth: 800, coin: 400 }; }
    },

    // ── Tools / consumables (require boutique) ────────────────────────────

    'perfume': {
      name: 'perfume',
      button: null,
      type: 'tool',
      buildMsg: 'the perfume will leave an impression.',
      cost: function () { return { cloth: 1, charm: 2 }; }
    },

    'bribe': {
      name: 'bribe',
      button: null,
      type: 'tool',
      buildMsg: 'coin changes hands quietly.',
      cost: function () { return { coin: 15 }; }
    },

    // ── Upgrades (carried items, tracked in stores) ───────────────────────

    'evening wear': {
      name: 'evening wear',
      button: null,
      type: 'upgrade',
      maximum: 1,
      buildMsg: 'presentable at last.',
      cost: function () { return { cloth: 50 }; }
    },

    'masquerade mask': {
      name: 'masquerade mask',
      button: null,
      type: 'upgrade',
      maximum: 1,
      buildMsg: 'anonymity is its own kind of power.',
      cost: function () { return { cloth: 100, charm: 30 }; }
    },

    'formal attire': {
      name: 'formal attire',
      button: null,
      type: 'upgrade',
      maximum: 1,
      buildMsg: 'the finest in the room. by far.',
      cost: function () { return { cloth: 200, charm: 80, coin: 50 }; }
    },

    'silk robe': {
      name: 'silk robe',
      button: null,
      type: 'upgrade',
      maximum: 1,
      buildMsg: 'smooth against the skin.',
      cost: function () { return { cloth: 300, charm: 150 }; }
    }
  },

  // ── Trade goods (buyable at the club) ─────────────────────────────────────
  TradeGoods: {

    'contraband': {
      type: 'good',
      cost: function () { return { charm: 50 }; }
    },

    'exotic scent': {
      type: 'good',
      cost: function () { return { coin: 80, charm: 20 }; }
    },

    'rare cloth': {
      type: 'good',
      cost: function () { return { coin: 120 }; }
    },

    'key card': {
      type: 'special',
      maximum: 1,
      cost: function () { return { charm: 400, coin: 100 }; }
    },

    'pass': {
      type: 'special',
      maximum: 1,
      cost: function () { return { charm: 200, coin: 60 }; }
    }
  },

  // ── State enums ───────────────────────────────────────────────────────────

  CandleEnum: {
    fromInt: function (v) {
      for (var k in this) {
        if (typeof this[k].value !== 'undefined' && this[k].value === v) return this[k];
      }
      return null;
    },
    Dead:      { value: 0, text: 'dead' },
    Dim:       { value: 1, text: 'dim' },
    Flickering:{ value: 2, text: 'flickering' },
    Warm:      { value: 3, text: 'warm' },
    Blazing:   { value: 4, text: 'blazing' }
  },

  AtmosEnum: {
    fromInt: function (v) {
      for (var k in this) {
        if (typeof this[k].value !== 'undefined' && this[k].value === v) return this[k];
      }
      return null;
    },
    Cold:       { value: 0, text: 'cold' },
    Cool:       { value: 1, text: 'cool' },
    Comfortable:{ value: 2, text: 'comfortable' },
    Warm:       { value: 3, text: 'warm' },
    Intimate:   { value: 4, text: 'intimate' }
  },

  // ── Income rates for the den ───────────────────────────────────────────────
  // Assigned to workers in the Parlour (unlocked later).
  // These mirror ADR's Outside._INCOME entries.
  _INCOME: {
    'attendant': {
      name: 'attendant',
      delay: 10,
      stores: { wine: 1 }
    },
    'charmer': {
      name: 'charmer',
      delay: 10,
      stores: { charm: 1, coin: 0.5 }
    },
    'vintner': {
      name: 'vintner',
      delay: 10,
      stores: { wine: -3, coin: 2 }
    },
    'tailor': {
      name: 'tailor',
      delay: 10,
      stores: { cloth: -2, charm: 1 }
    }
  },

  id: 'den',
  name: 'Den',
  options: {},
  _initialized: false,

  isUnlocked: function () {
    return true;
  },

  // ── Init ──────────────────────────────────────────────────────────────────

  init: function (options) {
    if (Den._initialized) return false;
    Den._initialized = true;
    this.options = $.extend(this.options, options);

    if (Engine._debug) {
      this._ATMOS_DELAY       = 5000;
      this._COMPANION_DELAY   = 5000;
      this._STOKE_COOLDOWN    = 0;
      this._NEED_WINE_DELAY   = 5000;
    }

    // First-time setup
    if (typeof $SM.get('features.location.den') === 'undefined') {
      $SM.set('features.location.den', true);
      $SM.set('game.companion.level', -1);
    }

    // Restore or initialise candle + atmosphere from save
    $SM.set('game.candles',
      $SM.get('game.candles.value') === undefined
        ? Den.CandleEnum.Dead
        : $SM.get('game.candles'));

    $SM.set('game.atmosphere',
      $SM.get('game.atmosphere.value') === undefined
        ? Den.AtmosEnum.Cold
        : $SM.get('game.atmosphere'));

    // Create header tab
    this.tab = Header.addLocation('The Red Den', 'den', Den);

    // Create the panel and its scoped primary/status regions.
    this.panel = $('<div>').attr('id', 'denPanel').addClass('location')
      .appendTo('div#locationSlider');
    var actions = $('<div>').addClass('locationActions').attr('aria-label', 'Den actions')
      .appendTo(this.panel);
    $('<div>').addClass('locationStatus').appendTo(this.panel);

    Engine.updateSlider();

    // Light-candles button (shown when candles are dead)
    new Button.Button({
      id: 'lightButton',
      text: 'light candles',
      click: Den.lightCandles,
      cooldown: Den._STOKE_COOLDOWN,
      width: '90px',
      cost: { wine: 3 }
    }).appendTo(actions);

    // Stoke button (shown when candles are lit)
    new Button.Button({
      id: 'stokeButton',
      text: 'add oil',
      click: Den.stokeCandles,
      cooldown: Den._STOKE_COOLDOWN,
      width: '90px',
      cost: { wine: 1 }
    }).appendTo(actions);

    // Stores are shared across locations and therefore have one global owner.
    if ($('#storesContainer').length === 0) {
      $('<div>').attr('id', 'storesContainer').appendTo('#wrapper');
    }

    $.Dispatch('stateUpdate').subscribe(Den.handleStateUpdates);

    Den.updateButton();
    Den.updateStoresView();
    Den.updateIncomeView();
    Den.updateBuildButtons();

    // Start timers
    Den._candleTimer = Engine.setTimeout(Den.coolCandles, Den._CANDLE_COOL_DELAY, false, 'den.candles.cool', 'den');
    Den._atmosTimer  = Engine.setTimeout(Den.adjustAtmos, Den._ATMOS_DELAY, false, 'den.atmosphere.adjust', 'den');

    // Resume companion progression if mid-sequence
    if ($SM.get('game.companion.level') >= 0 && $SM.get('game.companion.level') < 3) {
      Den._companionTimer = Engine.setTimeout(Den.updateCompanionState, Den._COMPANION_DELAY, false, 'den.companion.progress', 'den');
    }

    // Resume the pre-build hint without bypassing the documented building gate.
    if ($SM.get('game.companion.level') === 1 &&
        $SM.get('game.buildings["parlour"]', true) === 0) {
      Engine.setTimeout(Den.needsWineWarning, Den._NEED_WINE_DELAY, false, 'den.parlour.warning', 'den');
    }

    // Restore persisted income timestamps once; repeated location init replaces this key.
    Engine.setTimeout($SM.collectIncome, 1000, false, 'income.restore', 'income');

    Notifications.notify(Den, 'the room is ' + Den.AtmosEnum.fromInt($SM.get('game.atmosphere.value')).text);
    Notifications.notify(Den, 'the candles are ' + Den.CandleEnum.fromInt($SM.get('game.candles.value')).text);
    Notifications.notify(Den, 'you are not sure when the door was last warm.');
  },

  // ── onArrival (called by Engine.travelTo) ────────────────────────────────

  onArrival: function (diff) {
    Den.setTitle();

    if (Den.changed) {
      Notifications.notify(Den, 'the candles are ' + Den.CandleEnum.fromInt($SM.get('game.candles.value')).text);
      Notifications.notify(Den, 'the room is ' + Den.AtmosEnum.fromInt($SM.get('game.atmosphere.value')).text);
      Den.changed = false;
    }

    // Companion reaches level 4 on first visit after level 3
    if ($SM.get('game.companion.level') === 3) {
      $SM.add('game.companion.level', 1);
      $SM.setIncome('companion', { delay: 10, stores: { wine: 2 } });
      Den.updateIncomeView();
      Notifications.notify(Den, 'the companion smiles. says she can help around the place.');
    }

    Engine.moveStoresView(null, diff);
    Den.updateHeaderClass();
  },

  // ── Candle state machine ──────────────────────────────────────────────────

  lightCandles: function () {
    var wine = $SM.get('stores.wine', true);
    if (wine < 3) {
      Notifications.notify(Den, 'not enough wine to light the candles');
      Button.clearCooldown($('#lightButton.button', Den.panel));
      return;
    }
    $SM.set('stores.wine', wine - 3);
    $SM.set('game.candles', Den.CandleEnum.Warm);
    Den.onCandleChange();
  },

  stokeCandles: function () {
    var wine = $SM.get('stores.wine', true);
    if (wine <= 0) {
      Notifications.notify(Den, 'the wine has run out');
      Button.clearCooldown($('#stokeButton.button', Den.panel));
      return;
    }
    $SM.set('stores.wine', wine - 1);
    if ($SM.get('game.candles.value') < 4) {
      $SM.set('game.candles', Den.CandleEnum.fromInt($SM.get('game.candles.value') + 1));
    }
    Den.onCandleChange();
  },

  coolCandles: function () {
    // Companion auto-stokes if present and able
    var wine = $SM.get('stores.wine', true);
    if ($SM.get('game.candles.value') <= Den.CandleEnum.Dim.value &&
        $SM.get('game.companion.level') > 3 && wine > 0) {
      Notifications.notify(Den, 'companion adds oil to the candles', true);
      $SM.set('stores.wine', wine - 1);
      $SM.set('game.candles', Den.CandleEnum.fromInt($SM.get('game.candles.value') + 1));
    }
    if ($SM.get('game.candles.value') > 0) {
      $SM.set('game.candles', Den.CandleEnum.fromInt($SM.get('game.candles.value') - 1));
      Den._candleTimer = Engine.setTimeout(Den.coolCandles, Den._CANDLE_COOL_DELAY, false, 'den.candles.cool', 'den');
      Den.onCandleChange();
    }
  },

  onCandleChange: function () {
    if (Engine.activeModule !== Den) Den.changed = true;
    Notifications.notify(Den,
      'the candles are ' + Den.CandleEnum.fromInt($SM.get('game.candles.value')).text, true);

    // Trigger companion arrival when candles first light above dim
    if ($SM.get('game.candles.value') > 1 && $SM.get('game.companion.level') < 0) {
      $SM.set('game.companion.level', 0);
      Notifications.notify(Den, 'light spills through the curtains. someone outside notices.');
      Engine.setTimeout(Den.updateCompanionState, Den._COMPANION_DELAY, false, 'den.companion.progress', 'den');
    }

    Engine.cancelTimer('den.candles.cool');
    Den._candleTimer = Engine.setTimeout(Den.coolCandles, Den._CANDLE_COOL_DELAY, false, 'den.candles.cool', 'den');
    Den.updateButton();
    Den.setTitle();
    Den.updateHeaderClass();
  },

  // ── Atmosphere ────────────────────────────────────────────────────────────

  adjustAtmos: function () {
    var atmos   = $SM.get('game.atmosphere.value');
    var candles = $SM.get('game.candles.value');
    var old     = atmos;

    if (atmos > 0 && atmos > candles) {
      $SM.set('game.atmosphere', Den.AtmosEnum.fromInt(atmos - 1));
      Notifications.notify(Den, 'the room feels ' + Den.AtmosEnum.fromInt(atmos - 1).text, true);
    }
    if (atmos < 4 && atmos < candles) {
      $SM.set('game.atmosphere', Den.AtmosEnum.fromInt(atmos + 1));
      Notifications.notify(Den, 'the room feels ' + Den.AtmosEnum.fromInt(atmos + 1).text, true);
    }
    if ($SM.get('game.atmosphere.value') !== old) Den.changed = true;

    Den._atmosTimer = Engine.setTimeout(Den.adjustAtmos, Den._ATMOS_DELAY, false, 'den.atmosphere.adjust', 'den');
  },

  // ── Companion state machine (0 → 4) ──────────────────────────────────────
  // Mirrors ADR's builder progression exactly.

  updateCompanionState: function () {
    var level = $SM.get('game.companion.level');

    if (level === 0) {
      Notifications.notify(Den, 'a figure pauses at the door. she steps inside, eyes cautious.');
      level = $SM.setget('game.companion.level', 1);
      Engine.setTimeout(Den.needsWineWarning, Den._NEED_WINE_DELAY, false, 'den.parlour.warning', 'den');
    } else if (level < 3 && $SM.get('game.atmosphere.value') >= Den.AtmosEnum.Comfortable.value) {
      var msg = '';
      if (level === 1) msg = 'she settles in the corner, studying the room without speaking.';
      if (level === 2) msg = 'she begins to relax. still watchful, but a small smile.';
      Notifications.notify(Den, msg);
      if (level < 3) level = $SM.setget('game.companion.level', level + 1);
    }

    if (level < 3) {
      Engine.setTimeout(Den.updateCompanionState, Den._COMPANION_DELAY, false, 'den.companion.progress', 'den');
    }
    Engine.saveGame();
  },

  // ── Parlour unlock (documented building gate) ─────────────────────────────

  needsWineWarning: function () {
    if ($SM.get('stores.wine', true) < 4) $SM.set('stores.wine', 4);
    Notifications.notify(Den, 'a delivery arrives. the wine is running low.');
    Notifications.notify(Den, 'she says a parlour could bring others who might help.');
  },

  isParlourUnlockReady: function () {
    return $SM.get('game.buildings["parlour"]', true) > 0;
  },

  unlockParlour: function () {
    if (!Den.isParlourUnlockReady()) return false;

    var newlyUnlocked = $SM.get('features.location.parlour') !== true;
    if (newlyUnlocked) {
      $SM.set('features.location.parlour', true);
      Notifications.notify(Den, 'the parlour is open. word will get around.');
    }
    if (typeof Parlour !== 'undefined' && !Parlour._initialized) Parlour.init();
    if (newlyUnlocked && Engine.event) Engine.event('progress', 'parlour');
    return true;
  },

  // ── Button display ────────────────────────────────────────────────────────

  updateButton: function () {
    var light = $('#lightButton.button', Den.panel);
    var stoke = $('#stokeButton.button', Den.panel);

    if ($SM.get('game.candles.value') === Den.CandleEnum.Dead.value && stoke.css('display') !== 'none') {
      stoke.hide(); light.show();
      if (stoke.hasClass('disabled')) Button.cooldown(light);
    } else if (light.css('display') !== 'none') {
      stoke.show(); light.hide();
      if (light.hasClass('disabled')) Button.cooldown(stoke);
    }

    // Free style when no wine
    if (!$SM.get('stores.wine')) {
      light.addClass('free'); stoke.addClass('free');
    } else {
      light.removeClass('free'); stoke.removeClass('free');
    }
  },

  // ── Title / header updates ────────────────────────────────────────────────

  setTitle: function () {
    var candles = $SM.get('game.candles.value');
    var title   = candles < 2 ? 'The Red Den' : 'Lit. Still Lit.';
    if (Engine.activeModule === this) document.title = title;
    $('div#location_den').text(title);
  },

  updateHeaderClass: function () {
    var tab     = $('div#location_den');
    var candles = $SM.get('game.candles.value');
    tab.removeClass('candles-dim candles-flickering candles-warm candles-blazing');
    if (candles === 1) tab.addClass('candles-dim');
    if (candles === 2) tab.addClass('candles-flickering');
    if (candles === 3) tab.addClass('candles-warm');
    if (candles === 4) tab.addClass('candles-blazing');
  },

  // ── Stores view ───────────────────────────────────────────────────────────

  updateStoresView: function () {
    var container = $('#storesContainer');
    var stores = container.children('#stores');
    var resources = stores.children('#resources');
    var special = stores.children('#special');
    var needsAppend  = false;
    var rNeedsAppend = false;
    var sNeedsAppend = false;
    var newRow   = false;

    if (stores.length === 0) {
      stores = $('<div>').attr({ id: 'stores', 'data-legend': 'stores' }).css('opacity', 0);
      needsAppend = true;
    }
    if (resources.length === 0) {
      resources = $('<div>').attr({ id: 'resources' }).css('opacity', 0);
      rNeedsAppend = true;
    }
    if (special.length === 0) {
      special = $('<div>').attr({ id: 'special' }).css('opacity', 0);
      sNeedsAppend = true;
    }

    for (var k in $SM.get('stores')) {

      var good = Den.Craftables[k] || Den.TradeGoods[k];
      var type = good ? good.type : null;
      var location;

      switch (type) {
        case 'upgrade':
        case 'building':
          continue; // don't display on sidebar
        case 'special':
          location = special; break;
        default:
          location = resources; break;
      }

      var id  = 'row_' + k.replace(/ /g, '-');
      var row = $('div#' + id, location);
      var num = $SM.get('stores["' + k + '"]');

      if (typeof num !== 'number' || isNaN(num)) {
        num = 0;
        $SM.set('stores["' + k + '"]', 0);
      }

      if (row.length === 0) {
        row = $('<div>').attr('id', id).addClass('storeRow');
        $('<div>').addClass('row_key').text(k).appendTo(row);
        $('<div>').addClass('row_val').text(Math.floor(num)).appendTo(row);
        $('<div>').addClass('clear').appendTo(row);

        // Insert alphabetically
        var curPrev = null;
        location.children().each(function () {
          var cName = $(this).children('.row_key').text();
          if (cName < k) curPrev = $(this).attr('id');
        });
        if (curPrev === null) row.prependTo(location);
        else row.insertAfter(location.find('#' + curPrev));
        newRow = true;
      } else {
        $('div#' + row.attr('id') + ' > div.row_val', location).text(Math.floor(num));
      }
    }

    if (rNeedsAppend && resources.children().length > 0) {
      resources.prependTo(stores).animate({ opacity: 1 }, 300, 'linear');
    }
    if (sNeedsAppend && special.children().length > 0) {
      special.appendTo(stores).animate({ opacity: 1 }, 300, 'linear');
    }
    if (needsAppend && stores.find('div.storeRow').length > 0) {
      stores.appendTo('div#storesContainer').animate({ opacity: 1 }, 300, 'linear');
    }

    if (newRow) Den.updateIncomeView();
  },

  updateIncomeView: function () {
    var stores = $('#storesContainer > #stores > #resources');
    var totalIncome = {};
    if (stores.length === 0 || typeof $SM.get('income') === 'undefined') return;

    $('div.storeRow', stores).each(function (index, el) {
      el = $(el);
      $('div.tooltip', el).remove();
      var ttPos    = index > 10 ? 'top right' : 'bottom right';
      var tt       = $('<div>').addClass('tooltip ' + ttPos);
      var storeName = el.attr('id').substring(4).replace('-', ' ');

      for (var src in $SM.get('income')) {
        var inc = $SM.get('income["' + src + '"]');
        for (var store in inc.stores) {
          if (store === storeName && inc.stores[store] !== 0) {
            $('<div>').addClass('row_key').text(src).appendTo(tt);
            $('<div>').addClass('row_val').text(Engine.getIncomeMsg(inc.stores[store], inc.delay)).appendTo(tt);
            if (!totalIncome[store]) totalIncome[store] = { income: 0 };
            totalIncome[store].income += Number(inc.stores[store]);
            totalIncome[store].delay   = inc.delay;
          }
        }
      }

      if (tt.children().length > 0) {
        var total = totalIncome[storeName].income;
        $('<div>').addClass('total row_key').text('total').appendTo(tt);
        $('<div>').addClass('total row_val')
          .text(Engine.getIncomeMsg(total, totalIncome[storeName].delay)).appendTo(tt);
        tt.appendTo(el);
      }
    });
  },

  // ── Build / craft buttons ─────────────────────────────────────────────────

  needsBoutique: function (type) {
    return type === 'tool' || type === 'upgrade';
  },

  craftUnlocked: function (thing) {
    if (Den.buttons[thing]) return true;
    if ($SM.get('game.companion.level') < 4) return false;

    var craftable = Den.Craftables[thing];
    if (Den.needsBoutique(craftable.type) &&
        $SM.get('game.buildings["boutique"]', true) === 0) return false;

    var cost = craftable.cost();

    // Already built once → always show
    if ($SM.get('game.buildings["' + thing + '"]') > 0) {
      Den.buttons[thing] = true;
      return true;
    }

    // Show when ≥50% wine cost and other components seen
    if ($SM.get('stores.wine', true) < (cost['wine'] || 0) * 0.5) return false;
    for (var c in cost) {
      if (c !== 'wine' && !$SM.get('stores["' + c + '"]')) return false;
    }

    Den.buttons[thing] = true;
    if (!$SM.get('game.buildings["' + thing + '"]')) {
      Notifications.notify(Den, craftable.availableMsg);
    }
    return true;
  },

  buyUnlocked: function (thing) {
    if (Den.buttons[thing]) return true;
    if ($SM.get('game.buildings["club"]', true) > 0) {
      if (typeof $SM.get('stores["' + thing + '"]') !== 'undefined') return true;
    }
    return false;
  },

  build: function (buildBtn) {
    var thing     = $(buildBtn).attr('buildThing');
    var atmos     = $SM.get('game.atmosphere.value');

    if (atmos <= Den.AtmosEnum.Cool.value) {
      Notifications.notify(Den, 'companion just shrugs. the mood is wrong.');
      return false;
    }

    var craftable = Den.Craftables[thing];
    var numThings = craftable.type === 'building'
      ? $SM.get('game.buildings["' + thing + '"]', true)
      : $SM.get('stores["' + thing + '"]', true);
    if (numThings < 0) numThings = 0;
    if (craftable.maximum <= numThings) return;

    var storeMod = {};
    var cost     = craftable.cost();
    for (var k in cost) {
      var have = $SM.get('stores["' + k + '"]', true);
      if (have < cost[k]) {
        Notifications.notify(Den, 'not enough ' + k);
        return false;
      }
      storeMod[k] = have - cost[k];
    }
    $SM.setM('stores', storeMod);
    Notifications.notify(Den, craftable.buildMsg);

    if (craftable.type === 'building') {
      $SM.add('game.buildings["' + thing + '"]', 1);
      if (thing === 'parlour') Den.unlockParlour();
    } else {
      $SM.add('stores["' + thing + '"]', 1);
    }
  },

  buy: function (buyBtn) {
    var thing   = $(buyBtn).attr('buildThing');
    var good    = Den.TradeGoods[thing];
    var numThings = $SM.get('stores["' + thing + '"]', true);
    if (numThings < 0) numThings = 0;
    if (good.maximum && good.maximum <= numThings) return;

    var storeMod = {};
    var cost     = good.cost();
    for (var k in cost) {
      var have = $SM.get('stores["' + k + '"]', true);
      if (have < cost[k]) { Notifications.notify(Den, 'not enough ' + k); return false; }
      storeMod[k] = have - cost[k];
    }
    $SM.setM('stores', storeMod);
    $SM.add('stores["' + thing + '"]', 1);
  },

  updateBuildButtons: function () {
    var buildSection = $('#buildBtns', Den.panel);
    var needsAppend  = false;
    if (buildSection.length === 0) {
      buildSection = $('<div>').attr({ id: 'buildBtns', 'data-legend': 'build:' }).css('opacity', 0);
      needsAppend  = true;
    }

    var craftSection  = $('#craftBtns', Den.panel);
    var cNeedsAppend  = false;
    if (craftSection.length === 0 && $SM.get('game.buildings["boutique"]', true) > 0) {
      craftSection  = $('<div>').attr({ id: 'craftBtns', 'data-legend': 'craft:' }).css('opacity', 0);
      cNeedsAppend  = true;
    }

    var buySection  = $('#buyBtns', Den.panel);
    var bNeedsAppend = false;
    if (buySection.length === 0 && $SM.get('game.buildings["club"]', true) > 0) {
      buySection   = $('<div>').attr({ id: 'buyBtns', 'data-legend': 'buy:' }).css('opacity', 0);
      bNeedsAppend = true;
    }

    for (var k in Den.Craftables) {
      var craftable = Den.Craftables[k];
      var max = $SM.num(k, craftable) + 1 > craftable.maximum;

      if (craftable.button === null) {
        if (Den.craftUnlocked(k)) {
          var loc = Den.needsBoutique(craftable.type) ? craftSection : buildSection;
          craftable.button = new Button.Button({
            id: 'build_' + k.replace(/ /g, '-'),
            cost: craftable.cost(),
            text: k,
            click: Den.build,
            width: '90px',
            ttPos: loc.children().length > 10 ? 'top right' : 'bottom right'
          }).css('opacity', 0).attr('buildThing', k)
            .appendTo(loc).animate({ opacity: 1 }, 300, 'linear');
        }
      } else {
        // Refresh tooltip costs (scaling items)
        var tt = $('.tooltip', craftable.button).empty();
        var c  = craftable.cost();
        for (var cv in c) {
          $('<div>').addClass('row_key').text(cv).appendTo(tt);
          $('<div>').addClass('row_val').text(c[cv]).appendTo(tt);
        }
        if (max && !craftable.button.hasClass('disabled')) {
          if (craftable.maxMsg) Notifications.notify(Den, craftable.maxMsg);
        }
      }
      if (craftable.button) Button.setDisabled(craftable.button, !!max);
    }

    for (var g in Den.TradeGoods) {
      var good    = Den.TradeGoods[g];
      var goodMax = $SM.num(g, good) + 1 > good.maximum;
      if (good.button === null) {
        if (Den.buyUnlocked(g)) {
          good.button = new Button.Button({
            id: 'build_' + g.replace(/ /g, '-'),
            cost: good.cost(),
            text: g,
            click: Den.buy,
            width: '90px'
          }).css('opacity', 0).attr('buildThing', g)
            .appendTo(buySection).animate({ opacity: 1 }, 300, 'linear');
        }
      }
      if (good.button) Button.setDisabled(good.button, !!goodMax);
    }

    if (needsAppend && buildSection.children().length > 0) {
      buildSection.appendTo(Den.panel).animate({ opacity: 1 }, 300, 'linear');
    }
    if (cNeedsAppend && craftSection.children().length > 0) {
      craftSection.appendTo(Den.panel).animate({ opacity: 1 }, 300, 'linear');
    }
    if (bNeedsAppend && buySection.children().length > 0) {
      buySection.appendTo(Den.panel).animate({ opacity: 1 }, 300, 'linear');
    }
  },

  // ── State update handler ──────────────────────────────────────────────────

  handleStateUpdates: function (e) {
    if (e.category === 'stores') {
      Den.updateStoresView();
      Den.updateBuildButtons();
    } else if (e.category === 'income') {
      Den.updateStoresView();
      Den.updateIncomeView();
    } else if (e.stateName && e.stateName.indexOf('game.buildings') === 0) {
      Den.updateBuildButtons();
    }
  },

  dispose: function () {
    Engine.disposeTimerScope('den');
    Den._candleTimer = null;
    Den._atmosTimer = null;
    Den._companionTimer = null;
    $.Dispatch('stateUpdate').unsubscribe(Den.handleStateUpdates);
    if (Den.panel) Den.panel.remove();
    if (Den.tab) Den.tab.remove();
    Den.panel = null;
    Den.tab = null;
    Den.buttons = {};
    for (var craftable in Den.Craftables) Den.Craftables[craftable].button = null;
    for (var good in Den.TradeGoods) Den.TradeGoods[good].button = null;
    Den._initialized = false;
    if (Engine.updateSlider) Engine.updateSlider();
  }
};

if (typeof LocationRegistry !== 'undefined') LocationRegistry.registerLocation(Den);
