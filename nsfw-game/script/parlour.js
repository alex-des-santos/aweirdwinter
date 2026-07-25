/**
 * Parlour — second location, unlocked after building the 'parlour' in the Den.
 *
 * Mirrors the Den module exactly in shape so it shares every helper pattern
 * (Header.addLocation, Engine.moveStoresView, Button.Button, $.Dispatch).
 * Has its OWN candles / atmosphere / companion state — independent loops.
 *
 * Theme palette: warmer than Den (burgundy / amber). See css/parlour.css.
 *
 * State keys used (under game.parlour.*):
 *   candles.value       0..4 (Dead → Blazing)
 *   atmosphere.value    0..4 (Cold → Intimate)
 *   companion.level     -1..4 (mirrors Den's progression)
 *
 * Stores / income used (shared with Den):
 *   stores.wine / stores.coin / stores.charm / stores.cloth
 *   income.host / income.bartender / income.chaperone
 *
 * Unlock chain:
 *   Den.build 'parlour' → features.location.parlour = true → Parlour.init()
 *   Engine.init() also gates Parlour.init() on the feature flag (idempotent).
 */
var Parlour = {

  // ── Timing constants ──────────────────────────────────────────────────────
  _CANDLE_COOL_DELAY:    4 * 60 * 1000, // slightly faster than Den
  _ATMOS_DELAY:         25 * 1000,
  _COMPANION_DELAY:   0.5 * 60 * 1000,
  _STOKE_COOLDOWN:            8,
  _NEED_WINE_DELAY:    20 * 1000,

  // Private timer handles
  _candleTimer:     null,
  _atmosTimer:      null,
  _companionTimer:  null,
  changed: false,

  buttons: {},

  // ── Income (workers assigned in the parlour) ───────────────────────────────
  _INCOME: {
    'host': {
      name: 'host',
      delay: 12,
      stores: { coin: 2 }
    },
    'bartender': {
      name: 'bartender',
      delay: 12,
      stores: { wine: -2, coin: 3 }
    },
    'chaperone': {
      name: 'chaperone',
      delay: 14,
      stores: { charm: 1 }
    }
  },

  // ── Craftables — buildings unlock at companion.level >= 4 ─────────────────
  Craftables: {

    // buildings
    'round bed': {
      name: 'round bed',
      button: null,
      maximum: 2,
      availableMsg: 'a round bed would set the mood.',
      buildMsg: 'a round bed takes center stage.',
      maxMsg: 'there is no room for more beds.',
      type: 'building',
      cost: function () {
        var n = $SM.get('game.buildings["round bed"]', true);
        return { cloth: 80 + n * 40, charm: 20 };
      }
    },

    'velvet curtain': {
      name: 'velvet curtain',
      button: null,
      maximum: 4,
      availableMsg: 'velvet curtains would add privacy and warmth.',
      buildMsg: 'the curtains fall soft and heavy.',
      type: 'building',
      cost: function () {
        var n = $SM.get('game.buildings["velvet curtain"]', true);
        return { cloth: 50 + n * 25 };
      }
    },

    'private booth': {
      name: 'private booth',
      button: null,
      maximum: 6,
      availableMsg: 'private booths could host more guests at once.',
      buildMsg: 'another private booth opens in the corner.',
      type: 'building',
      cost: function () {
        var n = $SM.get('game.buildings["private booth"]', true);
        return { cloth: 100 + n * 60, coin: 30 + n * 20 };
      }
    },

    'stage': {
      name: 'stage',
      button: null,
      maximum: 1,
      availableMsg: 'a stage would let performers draw a crowd.',
      buildMsg: 'a low stage now commands the room.',
      type: 'building',
      cost: function () { return { cloth: 400, coin: 200, charm: 80 }; }
    },

    'backroom': {
      name: 'backroom',
      button: null,
      maximum: 1,
      availableMsg: 'a backroom opens possibilities not for polite company.',
      buildMsg: 'the backroom is finished. what happens there stays there.',
      type: 'building',
      cost: function () { return { cloth: 800, coin: 400, charm: 200 }; }
    },

    'district gate': {
      name: 'district gate',
      button: null,
      maximum: 1,
      availableMsg: 'the hostess says the street is ready for a door of its own.',
      buildMsg: 'the district gate opens. the lamps beyond it answer one by one.',
      type: 'building',
      cost: function () { return { coin: 600, cloth: 300, charm: 150 }; }
    },

    // upgrades
    'scent diffuser': {
      name: 'scent diffuser',
      button: null,
      maximum: 1,
      type: 'upgrade',
      buildMsg: 'the air fills with a scent that loosens tongues.',
      cost: function () { return { cloth: 60, charm: 30 }; }
    },

    'polished silver': {
      name: 'polished silver',
      button: null,
      maximum: 1,
      type: 'upgrade',
      buildMsg: 'every surface gleams. guests notice.',
      cost: function () { return { cloth: 120, coin: 60 }; }
    },

    'house champagne': {
      name: 'house champagne',
      button: null,
      maximum: 1,
      type: 'upgrade',
      buildMsg: 'the champagne flows. generosity is its own currency.',
      cost: function () { return { coin: 200, charm: 50 }; }
    }
  },

  // ── Enums (mirrors Den — duplicated to keep modules decoupled) ────────────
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

  CompanionEnum: {
    fromInt: function (v) {
      for (var k in this) {
        if (typeof this[k].value !== 'undefined' && this[k].value === v) return this[k];
      }
      return null;
    },
    Absent:    { value: -1, text: 'absent' },
    Present:   { value: 0,  text: 'present' },
    Settling:  { value: 1,  text: 'settling' },
    Relaxed:   { value: 2,  text: 'relaxed' },
    Engaged:   { value: 3,  text: 'engaged' },
    Partner:   { value: 4,  text: 'partner' }
  },

  id: 'parlour',
  name: 'Parlour',
  options: {},

  isUnlocked: function () {
    return $SM.get('features.location.parlour') === true &&
      $SM.get('game.buildings["parlour"]', true) > 0;
  },

  isDistrictUnlockReady: function () {
    return $SM.get('game.buildings["district gate"]', true) > 0;
  },

  unlockDistrict: function () {
    if (!Parlour.isDistrictUnlockReady()) return false;
    var newlyUnlocked = $SM.get('features.location.district') !== true;
    if (newlyUnlocked) $SM.set('features.location.district', true);
    if (typeof District !== 'undefined') District.unlock();
    return true;
  },

  // ── Init ──────────────────────────────────────────────────────────────────

  init: function (options) {
    if (!Parlour.isUnlocked()) return false;
    // Idempotency — never register DOM or handlers twice.
    if (Parlour._initialized) return false;
    Parlour._initialized = true;

    this.options = $.extend(this.options, options);

    if (Engine._debug) {
      this._ATMOS_DELAY     = 5000;
      this._COMPANION_DELAY = 5000;
      this._STOKE_COOLDOWN  = 0;
      this._NEED_WINE_DELAY = 5000;
    }

    // First-time state is initialized only after the Den building gate passes.
    $SM.set('features.location.parlour', true);

    // Initialise nested state if missing
    if ($SM.get('game.parlour.candles.value') === undefined) {
      $SM.set('game.parlour.candles', Parlour.CandleEnum.Dead);
    }
    if ($SM.get('game.parlour.atmosphere.value') === undefined) {
      $SM.set('game.parlour.atmosphere', Parlour.AtmosEnum.Cold);
    }
    if ($SM.get('game.parlour.companion.level') === undefined) {
      $SM.set('game.parlour.companion.level', -1);
    }

    // Header tab (insert AFTER Den tab)
    this.tab = Header.addLocation('The Parlour', 'parlour', Parlour, 'den');

    // Panel with scoped controls and a destination for shared responsive status UI.
    this.panel = $('<div>').attr('id', 'parlourPanel').addClass('location')
      .appendTo('div#locationSlider');
    var actions = $('<div>').addClass('locationActions').attr('aria-label', 'Parlour actions')
      .appendTo(this.panel);
    $('<div>').addClass('locationStatus').appendTo(this.panel);
    $('<div>').attr('id', 'parlourEmptyState').addClass('locationEmptyState')
      .text('the parlour waits for its first guest.').appendTo(this.panel);

    Engine.updateSlider();

    // Light-candles button
    new Button.Button({
      id: 'parlourLightButton',
      text: 'light candles',
      click: Parlour.lightCandles,
      cooldown: Parlour._STOKE_COOLDOWN,
      width: '90px',
      cost: { wine: 2 }
    }).appendTo(actions);

    // Stoke button
    new Button.Button({
      id: 'parlourStokeButton',
      text: 'add oil',
      click: Parlour.stokeCandles,
      cooldown: Parlour._STOKE_COOLDOWN,
      width: '90px',
      cost: { wine: 1 }
    }).appendTo(actions);

    $.Dispatch('stateUpdate').subscribe(Parlour.handleStateUpdates);

    Parlour.updateButton();
    Parlour.updateEmptyState();
    Parlour.updateStoresView();
    Parlour.updateIncomeView();
    Parlour.updateBuildButtons();

    // Start timers
    Parlour._candleTimer = Engine.setTimeout(Parlour.coolCandles, Parlour._CANDLE_COOL_DELAY, false, 'parlour.candles.cool', 'parlour');
    Parlour._atmosTimer  = Engine.setTimeout(Parlour.adjustAtmos, Parlour._ATMOS_DELAY, false, 'parlour.atmosphere.adjust', 'parlour');

    // Resume companion progression
    var pcl = $SM.get('game.parlour.companion.level');
    if (pcl >= 0 && pcl < 3) {
      Parlour._companionTimer = Engine.setTimeout(Parlour.updateCompanionState, Parlour._COMPANION_DELAY, false, 'parlour.companion.progress', 'parlour');
    }

    // Restore persisted income timestamps once; repeated location init replaces this key.
    Engine.setTimeout($SM.collectIncome, 1000, false, 'income.restore', 'income');

    Notifications.notify(Parlour, 'the parlour is ' + Parlour.AtmosEnum.fromInt($SM.get('game.parlour.atmosphere.value')).text);
    Notifications.notify(Parlour, 'the candles are ' + Parlour.CandleEnum.fromInt($SM.get('game.parlour.candles.value')).text);
  },

  // ── onArrival ─────────────────────────────────────────────────────────────

  onArrival: function (diff) {
    Parlour.setTitle();

    if (Parlour.changed) {
      Notifications.notify(Parlour, 'the candles are ' + Parlour.CandleEnum.fromInt($SM.get('game.parlour.candles.value')).text);
      Notifications.notify(Parlour, 'the parlour is ' + Parlour.AtmosEnum.fromInt($SM.get('game.parlour.atmosphere.value')).text);
      Parlour.changed = false;
    }

    // Companion reaches partner on first visit after Engaged
    if ($SM.get('game.parlour.companion.level') === 3) {
      $SM.add('game.parlour.companion.level', 1);
      $SM.setIncome('parlourHostess', { delay: 12, stores: { charm: 1, coin: 1 } });
      Parlour.updateIncomeView();
      Notifications.notify(Parlour, 'the hostess smiles. she can manage the room alone.');
    }

    Engine.moveStoresView(null, diff);
    Parlour.updateHeaderClass();
  },

  // ── Candle state machine ──────────────────────────────────────────────────

  lightCandles: function () {
    var wine = $SM.get('stores.wine', true);
    if (wine < 2) {
      Notifications.notify(Parlour, 'not enough wine to light the parlour candles');
      Button.clearCooldown($('#parlourLightButton.button', Parlour.panel));
      return;
    }
    $SM.set('stores.wine', wine - 2);
    $SM.set('game.parlour.candles', Parlour.CandleEnum.Warm);
    Parlour.onCandleChange();
  },

  stokeCandles: function () {
    var wine = $SM.get('stores.wine', true);
    if (wine <= 0) {
      Notifications.notify(Parlour, 'the wine has run out');
      Button.clearCooldown($('#parlourStokeButton.button', Parlour.panel));
      return;
    }
    $SM.set('stores.wine', wine - 1);
    if ($SM.get('game.parlour.candles.value') < 4) {
      $SM.set('game.parlour.candles', Parlour.CandleEnum.fromInt($SM.get('game.parlour.candles.value') + 1));
    }
    Parlour.onCandleChange();
  },

  coolCandles: function () {
    var wine = $SM.get('stores.wine', true);
    if ($SM.get('game.parlour.candles.value') <= Parlour.CandleEnum.Dim.value &&
        $SM.get('game.parlour.companion.level') > 3 && wine > 0) {
      Notifications.notify(Parlour, 'hostess adds oil to the candles', true);
      $SM.set('stores.wine', wine - 1);
      $SM.set('game.parlour.candles', Parlour.CandleEnum.fromInt($SM.get('game.parlour.candles.value') + 1));
    }
    if ($SM.get('game.parlour.candles.value') > 0) {
      $SM.set('game.parlour.candles', Parlour.CandleEnum.fromInt($SM.get('game.parlour.candles.value') - 1));
      Parlour._candleTimer = Engine.setTimeout(Parlour.coolCandles, Parlour._CANDLE_COOL_DELAY, false, 'parlour.candles.cool', 'parlour');
      Parlour.onCandleChange();
    }
  },

  onCandleChange: function () {
    if (Engine.activeModule !== Parlour) Parlour.changed = true;
    Notifications.notify(Parlour,
      'the candles are ' + Parlour.CandleEnum.fromInt($SM.get('game.parlour.candles.value')).text, true);

    if ($SM.get('game.parlour.candles.value') > 1 && $SM.get('game.parlour.companion.level') < 0) {
      $SM.set('game.parlour.companion.level', 0);
      Parlour.updateEmptyState();
      Notifications.notify(Parlour, 'light spills into the parlour. someone steps in from the back.');
      Engine.setTimeout(Parlour.updateCompanionState, Parlour._COMPANION_DELAY, false, 'parlour.companion.progress', 'parlour');
    }

    Engine.cancelTimer('parlour.candles.cool');
    Parlour._candleTimer = Engine.setTimeout(Parlour.coolCandles, Parlour._CANDLE_COOL_DELAY, false, 'parlour.candles.cool', 'parlour');
    Parlour.updateButton();
    Parlour.setTitle();
    Parlour.updateHeaderClass();
  },

  // ── Atmosphere ────────────────────────────────────────────────────────────

  adjustAtmos: function () {
    var atmos   = $SM.get('game.parlour.atmosphere.value');
    var candles = $SM.get('game.parlour.candles.value');
    var old     = atmos;

    if (atmos > 0 && atmos > candles) {
      $SM.set('game.parlour.atmosphere', Parlour.AtmosEnum.fromInt(atmos - 1));
      Notifications.notify(Parlour, 'the parlour feels ' + Parlour.AtmosEnum.fromInt(atmos - 1).text, true);
    }
    if (atmos < 4 && atmos < candles) {
      $SM.set('game.parlour.atmosphere', Parlour.AtmosEnum.fromInt(atmos + 1));
      Notifications.notify(Parlour, 'the parlour feels ' + Parlour.AtmosEnum.fromInt(atmos + 1).text, true);
    }
    if ($SM.get('game.parlour.atmosphere.value') !== old) Parlour.changed = true;

    Parlour._atmosTimer = Engine.setTimeout(Parlour.adjustAtmos, Parlour._ATMOS_DELAY, false, 'parlour.atmosphere.adjust', 'parlour');
  },

  // ── Companion progression (-1 → 4) ────────────────────────────────────────

  updateCompanionState: function () {
    var level = $SM.get('game.parlour.companion.level');

    if (level === 0) {
      Notifications.notify(Parlour, 'a hostess arrives. she reads the room in a glance.');
      level = $SM.setget('game.parlour.companion.level', 1);
      Engine.setTimeout(Parlour.needsWineWarning, Parlour._NEED_WINE_DELAY, false, 'parlour.wine.warning', 'parlour');
    } else if (level < 3 && $SM.get('game.parlour.atmosphere.value') >= Parlour.AtmosEnum.Comfortable.value) {
      var msg = '';
      if (level === 1) msg = 'she studies the guest list. plans form behind her eyes.';
      if (level === 2) msg = 'she relaxes into the role. the room follows her lead.';
      Notifications.notify(Parlour, msg);
      if (level < 3) level = $SM.setget('game.parlour.companion.level', level + 1);
    }

    if (level < 3) {
      Engine.setTimeout(Parlour.updateCompanionState, Parlour._COMPANION_DELAY, false, 'parlour.companion.progress', 'parlour');
    }
    Engine.saveGame();
  },

  needsWineWarning: function () {
    Notifications.notify(Parlour, 'the wine stock is low. patrons drift elsewhere.');
  },

  updateEmptyState: function () {
    var empty = $('#parlourEmptyState', Parlour.panel);
    if (!empty.length) return;
    empty.toggle($SM.get('game.parlour.companion.level') < 0);
  },

  // ── Button display ────────────────────────────────────────────────────────

  updateButton: function () {
    var light = $('#parlourLightButton.button', Parlour.panel);
    var stoke = $('#parlourStokeButton.button', Parlour.panel);

    if ($SM.get('game.parlour.candles.value') === Parlour.CandleEnum.Dead.value && stoke.css('display') !== 'none') {
      stoke.hide(); light.show();
      if (stoke.hasClass('disabled')) Button.cooldown(light);
    } else if (light.css('display') !== 'none') {
      stoke.show(); light.hide();
      if (light.hasClass('disabled')) Button.cooldown(stoke);
    }

    if (!$SM.get('stores.wine')) {
      light.addClass('free'); stoke.addClass('free');
    } else {
      light.removeClass('free'); stoke.removeClass('free');
    }
  },

  // ── Title / header ────────────────────────────────────────────────────────

  setTitle: function () {
    var candles = $SM.get('game.parlour.candles.value');
    var atmos   = $SM.get('game.parlour.atmosphere.value');
    var title;
    if (atmos < 2)      title = 'A Quiet Parlour';
    else if (atmos < 3) title = 'A Warm Parlour';
    else if (atmos < 4) title = 'A Lively Parlour';
    else                title = 'The Notorious Salon';
    if (candles < 2 && atmos < 2) title = 'A Quiet Parlour';
    if (Engine.activeModule === Parlour) document.title = title;
    $('div#location_parlour').text(title);
  },

  updateHeaderClass: function () {
    var tab     = $('div#location_parlour');
    var candles = $SM.get('game.parlour.candles.value');
    tab.removeClass('candles-dim candles-flickering candles-warm candles-blazing');
    if (candles === 1) tab.addClass('candles-dim');
    if (candles === 2) tab.addClass('candles-flickering');
    if (candles === 3) tab.addClass('candles-warm');
    if (candles === 4) tab.addClass('candles-blazing');
  },

  // ── Stores view (mirrors Den — same shape, same selectors) ────────────────

  updateStoresView: function () {
    var container = $('#storesContainer');
    var stores = container.children('#stores');
    var resources = stores.children('#resources');
    var special = stores.children('#special');
    var needsAppend  = false, rNeedsAppend = false, sNeedsAppend = false;
    var newRow = false;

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
      var good = Parlour.Craftables[k] || Den.Craftables[k] || Den.TradeGoods[k];
      var type = good ? good.type : null;
      var location;
      switch (type) {
        case 'upgrade':
        case 'building':
          continue;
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

    if (rNeedsAppend && resources.children().length > 0) resources.prependTo(stores).animate({ opacity: 1 }, 300, 'linear');
    if (sNeedsAppend && special.children().length > 0) special.appendTo(stores).animate({ opacity: 1 }, 300, 'linear');
    if (needsAppend && stores.find('div.storeRow').length > 0) stores.appendTo('div#storesContainer').animate({ opacity: 1 }, 300, 'linear');
    if (newRow) Parlour.updateIncomeView();
  },

  updateIncomeView: function () {
    var stores = $('#storesContainer > #stores > #resources');
    var totalIncome = {};
    if (stores.length === 0 || typeof $SM.get('income') === 'undefined') return;

    $('div.storeRow', stores).each(function (index, el) {
      el = $(el);
      $('div.tooltip', el).remove();
      var ttPos = index > 10 ? 'top right' : 'bottom right';
      var tt    = $('<div>').addClass('tooltip ' + ttPos);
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
        $('<div>').addClass('total row_val').text(Engine.getIncomeMsg(total, totalIncome[storeName].delay)).appendTo(tt);
        tt.appendTo(el);
      }
    });
  },

  // ── Build buttons (no boutique / no club — Parlour only has buildings + upgrades) ──

  craftUnlocked: function (thing) {
    if (Parlour.buttons[thing]) return true;
    if ($SM.get('game.parlour.companion.level') < 4) return false;
    var craftable = Parlour.Craftables[thing];
    if (!craftable) return false;
    if (craftable.type !== 'building' && craftable.type !== 'upgrade') return false;

    var cost = craftable.cost();
    if ($SM.get('game.buildings["' + thing + '"]') > 0) {
      Parlour.buttons[thing] = true;
      return true;
    }
    if ($SM.get('stores.wine', true) < (cost['wine'] || 0) * 0.5) return false;
    for (var c in cost) {
      if (c !== 'wine' && !$SM.get('stores["' + c + '"]')) return false;
    }
    Parlour.buttons[thing] = true;
    if (!$SM.get('game.buildings["' + thing + '"]')) {
      Notifications.notify(Parlour, craftable.availableMsg);
    }
    return true;
  },

  build: function (buildBtn) {
    var thing = $(buildBtn).attr('buildThing');
    var atmos = $SM.get('game.parlour.atmosphere.value');
    if (atmos <= Parlour.AtmosEnum.Cool.value) {
      Notifications.notify(Parlour, 'hostess shakes her head. the mood is not right.');
      return false;
    }
    var craftable = Parlour.Craftables[thing];
    var numThings = craftable.type === 'building'
      ? $SM.get('game.buildings["' + thing + '"]', true)
      : $SM.get('stores["' + thing + '"]', true);
    if (numThings < 0) numThings = 0;
    if (craftable.maximum <= numThings) return;

    var storeMod = {};
    var cost = craftable.cost();
    for (var k in cost) {
      var have = $SM.get('stores["' + k + '"]', true);
      if (have < cost[k]) { Notifications.notify(Parlour, 'not enough ' + k); return false; }
      storeMod[k] = have - cost[k];
    }
    $SM.setM('stores', storeMod);
    Notifications.notify(Parlour, craftable.buildMsg);

    if (craftable.type === 'building') {
      $SM.add('game.buildings["' + thing + '"]', 1);
      if (thing === 'district gate') Parlour.unlockDistrict();
    } else {
      $SM.add('stores["' + thing + '"]', 1);
    }
  },

  updateBuildButtons: function () {
    var buildSection = $('#parlourBuildBtns', Parlour.panel);
    var needsAppend  = false;
    if (buildSection.length === 0) {
      buildSection = $('<div>').attr({ id: 'parlourBuildBtns', 'data-legend': 'furnish:' }).css('opacity', 0);
      needsAppend  = true;
    }

    for (var k in Parlour.Craftables) {
      var craftable = Parlour.Craftables[k];
      var max = $SM.num(k, craftable) + 1 > craftable.maximum;

      if (craftable.button === null) {
        if (Parlour.craftUnlocked(k)) {
          craftable.button = new Button.Button({
            id: 'parlour_build_' + k.replace(/ /g, '-'),
            cost: craftable.cost(),
            text: k,
            click: Parlour.build,
            width: '90px',
            ttPos: buildSection.children().length > 10 ? 'top right' : 'bottom right'
          }).css('opacity', 0).attr('buildThing', k)
            .appendTo(buildSection).animate({ opacity: 1 }, 300, 'linear');
        }
      } else {
        var tt = $('.tooltip', craftable.button).empty();
        var c  = craftable.cost();
        for (var cv in c) {
          $('<div>').addClass('row_key').text(cv).appendTo(tt);
          $('<div>').addClass('row_val').text(c[cv]).appendTo(tt);
        }
        if (max && !craftable.button.hasClass('disabled')) {
          if (craftable.maxMsg) Notifications.notify(Parlour, craftable.maxMsg);
        }
      }
      if (craftable.button) Button.setDisabled(craftable.button, !!max);
    }

    if (needsAppend && buildSection.children().length > 0) {
      buildSection.appendTo(Parlour.panel).animate({ opacity: 1 }, 300, 'linear');
    }
  },

  // ── State handler ─────────────────────────────────────────────────────────

  handleStateUpdates: function (e) {
    if (e.stateName && e.stateName.indexOf('game.parlour.companion') === 0) {
      Parlour.updateEmptyState();
    }
    if (e.category === 'stores') {
      Parlour.updateStoresView();
      Parlour.updateBuildButtons();
    } else if (e.category === 'income') {
      Parlour.updateStoresView();
      Parlour.updateIncomeView();
    } else if (e.stateName && e.stateName.indexOf('game.buildings') === 0) {
      Parlour.updateBuildButtons();
    }
  },

  dispose: function () {
    Engine.disposeTimerScope('parlour');
    Parlour._candleTimer = null;
    Parlour._atmosTimer = null;
    Parlour._companionTimer = null;
    $.Dispatch('stateUpdate').unsubscribe(Parlour.handleStateUpdates);
    if (Parlour.panel) Parlour.panel.remove();
    if (Parlour.tab) Parlour.tab.remove();
    Parlour.panel = null;
    Parlour.tab = null;
    Parlour.buttons = {};
    for (var craftable in Parlour.Craftables) Parlour.Craftables[craftable].button = null;
    Parlour._initialized = false;
    if (Engine.updateSlider) Engine.updateSlider();
  }
};

if (typeof LocationRegistry !== 'undefined') LocationRegistry.registerLocation(Parlour);