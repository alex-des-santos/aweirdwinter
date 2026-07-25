/**
 * Events — scene/event engine.
 * Adapted from A Dark Room (doublespeakgames).
 *
 * Unchanged systems: event pool, scene routing, loot, button cooldowns,
 *                    nextScene probability map, encounter (combat) system.
 * Removed: World-map references, audio library calls.
 * Added:   scene image hook — set `image` on any scene to swap #sceneImage.
 *          call Events.setSceneImage(url) at any time to show an illustration.
 */
var Events = {

  _EVENT_TIME_RANGE: [3, 6],  // minutes between random events
  _PANEL_FADE:  200,
  _FIGHT_SPEED: 100,
  _EAT_COOLDOWN:   5,
  _MEDS_COOLDOWN:  7,
  _LEAVE_COOLDOWN: 1,
  STUN_DURATION:   4000,
  DOT_TICK:        1000,
  BLINK_INTERVAL:  false,

  // Populated in init() from event module files
  EventPool: [],
  eventStack: [],

  options: {},
  delayState: 'wait',
  activeScene: null,

  // ── Init ──────────────────────────────────────────────────────────────────

  init: function (options) {
    this.options = $.extend(this.options, options);

    ContentRegistry.discoverEvents(Events);
    var validationErrors = ContentRegistry.validateAll();
    if (validationErrors.length > 0) {
      throw new Error('invalid event content:\n' + validationErrors.join('\n'));
    }
    Events.EventPool = ContentRegistry.allEvents();

    Events.eventStack = [];
    Events.scheduleNextEvent();

    $.Dispatch('stateUpdate').subscribe(Events.handleStateUpdates);
  },

  // ── Scene image hook ──────────────────────────────────────────────────────
  // Call Events.setSceneImage('img/my-scene.jpg') from any scene's onLoad
  // to swap the illustration area, or pass null to hide it.

  setSceneImage: function (url, opts) {
    opts = opts || {};
    var el = $('#sceneImage');
    if (!el.length) return;
    var toggle = $('#sceneImageToggle');
    if (!url) {
      el.hide().css('background-image', '').removeClass('ascii').empty();
      if (toggle.length) toggle.hide();
      return;
    }
    if (!StartupAudit.inspect(url, 'scene-image')) return;
    el.show();
    if (toggle.length) toggle.show();
    var wantAscii = opts.ascii || (Engine.options && Engine.options.asciiMode);
    if (wantAscii) {
      Events._renderSceneASCII(el, url);
    } else {
      var probe = new Image();
      probe.onerror = function () { StartupAudit.reportMissing(url, 'scene-image'); };
      probe.src = url;
      el.removeClass('ascii').empty().css('background-image', 'url(' + url + ')');
    }
  },

  // Convert a scene image to ASCII via Canvas → mono font. Used when
  // Engine.options.asciiMode is true or opts.ascii is forced.
  _renderSceneASCII: function (el, url) {
    el.removeClass('ascii').empty().addClass('ascii')
      .append($('<div>').addClass('ascii-loading').text('rendering ascii...'));
    var img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = function () {
      var W = 56, H = 36;
      var canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      var ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, W, H);
      try {
        var data = ctx.getImageData(0, 0, W, H).data;
      } catch (e) {
        el.empty().text('cross-origin blocked. host the image locally.');
        return;
      }
      var chars = ' .,:;i1tfLCG08@';
      var out = '';
      for (var y = 0; y < H; y++) {
        for (var x = 0; x < W; x++) {
          var i = (y * W + x) * 4;
          var lum = (data[i] * 0.299 + data[i+1] * 0.587 + data[i+2] * 0.114) / 255;
          out += chars[Math.min(chars.length - 1, Math.floor(lum * chars.length))];
        }
        out += '\n';
      }
      el.empty().text(out);
    };
    img.onerror = function () {
      StartupAudit.reportMissing(url, 'scene-image');
      el.empty().text('image not found: ' + url);
    };
    img.src = url;
  },

  // ── Scene loading ─────────────────────────────────────────────────────────

  loadScene: function (name) {
    Engine.log('loading scene: ' + name);
    Events.activeScene = name;
    var scene = Events.activeEvent().scenes[name];

    if (scene.onLoad)       scene.onLoad();
    if (scene.notification) Notifications.notify(null, scene.notification);
    if (scene.reward)       $SM.addM('stores', scene.reward);
    if (scene.image !== undefined) Events.setSceneImage(scene.image);

    $('#description', Events.eventPanel()).empty();
    $('#buttons',     Events.eventPanel()).empty();

    if (scene.combat) {
      Events.startCombat(scene);
    } else {
      Events.startStory(scene);
    }
  },

  // ── Story scene ───────────────────────────────────────────────────────────

  startStory: function (scene) {
    var desc = $('#description', Events.eventPanel());
    for (var i in scene.text) {
      $('<div>').text(scene.text[i]).appendTo(desc);
    }

    if (scene.textarea != null) {
      var ta = $('<textarea>').val(scene.textarea).appendTo(desc);
      if (scene.readonly) ta.attr('readonly', true);
      Engine.autoSelect('#description textarea');
    }

    var takeETbtn;
    if (scene.loot) takeETbtn = Events.drawLoot(scene.loot);

    var exitBtns = $('<div>').attr('id', 'exitButtons').appendTo($('#buttons', Events.eventPanel()));
    var leaveBtn = Events.drawButtons(scene);
    $('<div>').addClass('clear').appendTo(exitBtns);

    Events.allowLeave(takeETbtn, leaveBtn);
  },

  // ── Combat / Encounter scene ───────────────────────────────────────────────
  // "combat" here can be used for any real-time interactive encounter,
  // not just fighting — e.g. a seduction challenge, an argument, etc.

  startCombat: function (scene) {
    Events.fought = false;
    Events.won    = false;
    var desc = $('#description', Events.eventPanel());

    $('<div>').text(scene.notification).appendTo(desc);

    var fightBox = $('<div>').attr('id', 'fight').appendTo(desc);
    Events.createFighterDiv('@', scene.playerHp || 10, scene.playerHp || 10)
      .attr('id', 'wanderer').appendTo(fightBox);
    Events.createFighterDiv(scene.chara, scene.health, scene.health)
      .attr('id', 'enemy').appendTo(fightBox);

    var btns       = $('#buttons', Events.eventPanel());
    var attackBtns = $('<div>').appendTo(btns).attr('id', 'attackButtons');

    // Build action buttons from scene.actions (simpler than world weapons)
    var actions = scene.actions || [{ id: 'act', verb: 'act', damage: 1, cooldown: 2 }];
    for (var a = 0; a < actions.length; a++) {
      Events.createActionButton(actions[a]).appendTo(attackBtns);
    }
    $('<div>').addClass('clear').appendTo(attackBtns);

    var healBtns = $('<div>').appendTo(btns).attr('id', 'healButtons');
    Events.createEatMeatButton().appendTo(healBtns);
    $('<div>').addClass('clear').appendTo(healBtns);
    Events.setHeal(healBtns);

    Events.startEnemyAttacks(scene.attackDelay);
  },

  startEnemyAttacks: function (delay) {
    Engine.cancelTimer('events.combat.enemyAttack');
    var scene = Events.activeEvent().scenes[Events.activeScene];
    Events._enemyAttackTimer = Engine.setInterval(
      Events.enemyAttack,
      (delay || scene.attackDelay || 3) * 1000,
      false,
      'events.combat.enemyAttack',
      'events.combat'
    );
  },

  // ── Fighters ──────────────────────────────────────────────────────────────

  createFighterDiv: function (chara, hp, maxhp) {
    var f = $('<div>').addClass('fighter')
      .data('hp', hp).data('maxHp', maxhp);
    $('<div>').addClass('label').text(chara).appendTo(f);
    $('<div>').addClass('hp').text(hp + '/' + maxhp).appendTo(f);
    return f;
  },

  updateFighterDiv: function (fighter) {
    $('.hp', fighter).text(fighter.data('hp') + '/' + fighter.data('maxHp'));
    var status = fighter.data('status');
    fighter.attr('class', 'fighter' + (status && status !== 'none' ? ' ' + status : ''));
  },

  createActionButton: function (action) {
    return new Button.Button({
      id: 'attack_' + action.id,
      text: action.verb,
      cooldown: action.cooldown || 2,
      click: Events.useAction
    });
  },

  useAction: function (btn) {
    if (!Events.activeEvent()) return;
    var actionId = btn.attr('id').substring(7);
    var scene    = Events.activeEvent().scenes[Events.activeScene];
    var actions  = scene.actions || [];
    var action   = null;
    for (var i = 0; i < actions.length; i++) {
      if (actions[i].id === actionId) { action = actions[i]; break; }
    }
    if (!action) return;

    var dmg = Engine.random() <= (action.hitChance || 0.8) ? action.damage : -1;
    Events.animateMelee($('#wanderer'), dmg, function () {
      var enemy = $('#enemy');
      if (enemy.data('hp') <= 0 && !Events.won) {
        Events.won = true;
        Events.winFight();
      }
    });
  },

  damage: function (fighter, enemy, dmg, type, cb) {
    var enemyHp = enemy.data('hp');
    var maxHp   = enemy.data('maxHp');
    var msg     = '';

    if (typeof dmg === 'number') {
      if (dmg < 0) {
        msg = 'miss';
        dmg = 0;
      } else {
        msg     = '-' + dmg;
        enemyHp = Math.max(0, Math.min(maxHp, enemyHp - dmg));
        enemy.data('hp', enemyHp);
        if (fighter.attr('id') === 'enemy') {
          // enemy is hitting player — update player HP in scene
          // (simple: we track player HP only in the fighter div for encounters)
        }
        Events.updateFighterDiv(enemy);
      }
    }
    Events.drawFloatText(msg, $('.hp', enemy), cb);
  },

  dotDamage: function (target, dmg) {
    var hp = Math.max(0, target.data('hp') - dmg);
    target.data('hp', hp);
    if (hp <= 0 && !Events.won && target.attr('id') === 'enemy') {
      Events.won = true;
      Events.winFight();
    }
    if (hp <= 0 && target.attr('id') === 'wanderer') {
      Events.clearTimeouts();
      Events.endEvent();
    }
    Events.updateFighterDiv(target);
    Events.drawFloatText('-' + dmg, $('.hp', target));
  },

  animateMelee: function (fighter, dmg, callback) {
    var start, end, enemy;
    if (fighter.attr('id') === 'wanderer') {
      start = { left: '50%' }; end = { left: '25%' }; enemy = $('#enemy');
    } else {
      start = { right: '50%' }; end = { right: '25%' }; enemy = $('#wanderer');
    }
    fighter.stop(true, true).animate(start, Events._FIGHT_SPEED, function () {
      Events.damage(fighter, enemy, dmg, 'melee');
      $(this).animate(end, Events._FIGHT_SPEED, callback);
    });
  },

  animateRanged: function (fighter, dmg, callback) {
    var start, end, enemy;
    if (fighter.attr('id') === 'wanderer') {
      start = { left: '25%' }; end = { left: '50%' }; enemy = $('#enemy');
    } else {
      start = { right: '25%' }; end = { right: '50%' }; enemy = $('#wanderer');
    }
    $('<div>').css(start).addClass('bullet').text('o').appendTo('#description')
      .animate(end, Events._FIGHT_SPEED * 2, 'linear', function () {
        Events.damage(fighter, enemy, dmg, 'ranged');
        $(this).remove();
        if (typeof callback === 'function') callback();
      });
  },

  enemyAttack: function () {
    var scene = Events.activeEvent().scenes[Events.activeScene];
    var dmg   = Engine.random() <= (scene.hit || 0.5) ? (scene.damage || 1) : -1;
    Events.animateMelee($('#enemy'), dmg, function () {
      // Check player death
      if ($('#wanderer').data('hp') <= 0) {
        Events.clearTimeouts();
        Events.endEvent();
      }
    });
  },

  clearTimeouts: function () {
    Engine.disposeTimerScope('events.combat');
    Events._enemyAttackTimer = null;
    Events._specialTimers = [];
    Events._dotTimer = null;
  },

  endFight: function () {
    Events.fought = true;
    Events.clearTimeouts();
  },

  winFight: function () {
    Engine.setTimeout(function () {
      if (Events.fought) return;
      Events.endFight();
      $('#enemy').animate({ opacity: 0 }, 300, 'linear', function () {
        Engine.setTimeout(function () {
          var scene    = Events.activeEvent().scenes[Events.activeScene];
          var desc     = $('#description', Events.eventPanel());
          var btns     = $('#buttons', Events.eventPanel());
          desc.empty(); btns.empty();
          $('<div>').text(scene.deathMessage || 'they relent.').appendTo(desc);

          var takeETbtn = Events.drawLoot(scene.loot);
          var exitBtns  = $('<div>').appendTo(btns).attr('id', 'exitButtons');

          var leaveBtn;
          if (scene.buttons) {
            leaveBtn = Events.drawButtons(scene);
          } else {
            leaveBtn = new Button.Button({
              id: 'leaveBtn',
              cooldown: Events._LEAVE_COOLDOWN,
              click: function () {
                scene.nextScene && scene.nextScene !== 'end'
                  ? Events.loadScene(scene.nextScene)
                  : Events.endEvent();
              },
              text: 'leave'
            });
            Button.cooldown(leaveBtn.appendTo(exitBtns));

            var healBtns = $('<div>').appendTo(btns).attr('id', 'healButtons');
            Events.createEatMeatButton(0).appendTo(healBtns);
            $('<div>').addClass('clear').appendTo(healBtns);
            Events.setHeal(healBtns);
          }
          $('<div>').addClass('clear').appendTo(exitBtns);
          Events.allowLeave(takeETbtn, leaveBtn);
        }, 1000, true, 'events.combat.lootReveal', 'events.combat');
      });
    }, Events._FIGHT_SPEED, false, 'events.combat.win', 'events.combat');
  },

  // ── Heal buttons ──────────────────────────────────────────────────────────

  createEatMeatButton: function (cooldown) {
    if (cooldown == null) cooldown = Events._EAT_COOLDOWN;
    return new Button.Button({
      id: 'eat',
      text: 'use supplies',
      cooldown: cooldown,
      click: Events.eatMeat,
      cost: { 'supplies': 1 }
    });
  },

  setHeal: function (healBtns) {
    if (!healBtns) healBtns = $('#healButtons');
    healBtns = healBtns.children('.button');
    // In this simplified system, healing is always available if you have supplies
    return true;
  },

  eatMeat: function (btn) {
    // Placeholder — wire to your health system
    Engine.log('used supplies');
  },

  // ── Loot ──────────────────────────────────────────────────────────────────

  drawLoot: function (lootList) {
    var desc        = $('#description', Events.eventPanel());
    var lootButtons = $('<div>').attr({ id: 'lootButtons', 'data-legend': 'take:' });

    for (var k in lootList) {
      var loot = lootList[k];
      if (Engine.random() < loot.chance) {
        var num     = Math.floor(Engine.random() * (loot.max - loot.min)) + loot.min;
        var lootRow = Events.drawLootRow(k, num);
        lootRow.appendTo(lootButtons);
      }
    }

    lootButtons.appendTo(desc);
    var takeET = null;

    if (lootButtons.children().length > 0) {
      var takeETrow = $('<div>').addClass('takeETrow');
      takeET = new Button.Button({
        id: 'loot_takeEverything',
        text: '',
        cooldown: Events._LEAVE_COOLDOWN,
        click: Events.takeEverything
      }).appendTo(takeETrow);
      $('<span>').insertBefore(takeET.children('.cooldown'));
      $('<div>').addClass('clear').appendTo(takeETrow);
      takeETrow.appendTo(lootButtons);
      Events.setTakeAll(lootButtons);
    } else {
      $('<div>').addClass('noLoot').text('nothing to take').appendTo(lootButtons);
    }
    return takeET || false;
  },

  drawLootRow: function (name, num) {
    var id      = name.replace(/ /g, '-');
    var lootRow = $('<div>').attr('id', 'loot_' + id).data('item', name).addClass('lootRow');

    var take = new Button.Button({
      id: 'take_' + id,
      text: name + ' [' + num + ']',
      click: Events.getLoot
    }).addClass('lootTake').data('numLeft', num).appendTo(lootRow);

    var takeall = new Button.Button({
      id: 'all_take_' + id,
      text: 'take ',
      click: Events.takeAll
    }).addClass('lootTakeAll').appendTo(lootRow);
    $('<span>').insertBefore(takeall.children('.cooldown'));

    $('<div>').addClass('clear').appendTo(lootRow);
    return lootRow;
  },

  setTakeAll: function (lootButtons) {
    if (!lootButtons) lootButtons = $('#lootButtons');
    var canTake    = false;
    var takeETbtn  = lootButtons.find('#loot_takeEverything');

    lootButtons.children('.lootRow').each(function () {
      var name    = $(this).data('item');
      var take    = $(this).children('.lootTake').first();
      var takeAll = $(this).children('.lootTakeAll').first();
      var numLeft = take.data('numLeft');

      // Simple carry logic: always allow taking everything (extend with Path when added)
      takeAll.data('numLeft', numLeft);
      if (numLeft > 0) {
        takeAll.removeClass('disabled');
        takeAll.children('span').first().text('all');
        canTake = true;
      } else {
        takeAll.addClass('disabled');
      }
    });

    Button.setDisabled(takeETbtn, !canTake);
    takeETbtn.data('canTakeEverything', canTake);
    return takeETbtn;
  },

  allowLeave: function (takeETbtn, leaveBtn) {
    if (takeETbtn) {
      if (leaveBtn) takeETbtn.data('leaveBtn', leaveBtn);
      Events.canLeave(takeETbtn);
    }
  },

  canLeave: function (btn) {
    var basetext    = btn.data('canTakeEverything') ? 'take everything' : 'take all you can';
    var takeAndLeave = btn.data('canTakeEverything') && !!btn.data('leaveBtn');
    var text        = basetext;
    if (takeAndLeave) {
      Button.cooldown(btn);
      text += ' and ' + btn.data('leaveBtn').text();
    }
    btn.children('span').text(text);
    btn.data('canLeave', takeAndLeave);
  },

  getLoot: function (btn) {
    if (btn.data('numLeft') > 0) {
      var name = btn.attr('id').substring(5).replace(/-/g, ' ');
      var num  = btn.data('numLeft') - 1;
      btn.data('numLeft', num);
      btn.text(name + ' [' + num + ']');
      if (num === 0) {
        Button.setDisabled(btn);
        btn.animate({ opacity: 0 }, 300, 'linear', function () {
          $(this).parent().remove();
          if ($('#lootButtons').children().length === 1) $('#lootButtons').remove();
        });
      }
      $SM.add('stores["' + name + '"]', 1);
      Events.setTakeAll();
    }
  },

  takeAll: function (btn) {
    var target = $('#' + btn.attr('id').substring(4));
    for (var k = 0; k < btn.data('numLeft'); k++) {
      Events.getLoot(target);
    }
    Events.setTakeAll();
  },

  takeEverything: function (btn) {
    $('#lootButtons').children('.lootRow').each(function () {
      var target = $(this).children('.lootTakeAll').first();
      if (!target.hasClass('disabled')) Events.takeAll(target);
    });
    if (btn.data('canLeave')) btn.data('leaveBtn').click();
  },

  // ── Buttons ───────────────────────────────────────────────────────────────

  drawButtons: function (scene) {
    var btns     = $('#exitButtons', Events.eventPanel());
    var btnsList = [];

    for (var id in scene.buttons) {
      var info = scene.buttons[id];
      var b    = new Button.Button({
        id,
        text:     info.text,
        cost:     info.cost || {},
        click:    Events.buttonClick,
        cooldown: info.cooldown
      }).appendTo(btns);

      if (typeof info.available === 'function' && !info.available()) {
        Button.setDisabled(b, true);
      }
      if (typeof info.cooldown === 'number') Button.cooldown(b);
      btnsList.push(b);
    }

    Events.updateButtons();
    return btnsList.length === 1 ? btnsList[0] : false;
  },

  updateButtons: function () {
    if (!Events.activeEvent()) return;
    var scene = Events.activeEvent().scenes[Events.activeScene];
    if (!scene) return;

    for (var bId in scene.buttons) {
      var b    = scene.buttons[bId];
      var btnEl = $('#' + bId, Events.eventPanel());
      if (typeof b.available === 'function' && !b.available()) {
        Button.setDisabled(btnEl, true);
      } else if (b.cost) {
        var disabled = false;
        for (var store in b.cost) {
          var num = $SM.get('stores["' + store + '"]', true);
          if (num < b.cost[store]) { disabled = true; break; }
        }
        Button.setDisabled(btnEl, disabled);
      }
    }
  },

  buttonClick: function (btn) {
    var info = Events.activeEvent().scenes[Events.activeScene].buttons[btn.attr('id')];

    // Deduct cost
    if (info.cost) {
      var costMod = {};
      for (var store in info.cost) {
        var num = $SM.get('stores["' + store + '"]', true);
        if (num < info.cost[store]) return;
        costMod[store] = -info.cost[store];
      }
      $SM.addM('stores', costMod);
    }

    if (typeof info.onChoose === 'function') {
      var ta = Events.eventPanel().find('textarea');
      info.onChoose(ta.length ? ta.val() : null);
    }

    if (info.reward)       $SM.addM('stores', info.reward);
    if (info.notification) Notifications.notify(null, info.notification);
    if (info.onClick)      info.onClick();

    Events.updateButtons();

    if (info.link) { Events.endEvent(); window.open(info.link); return; }

    // Scene routing
    if (info.nextScene) {
      var target = ContentRegistry.resolveNextScene(info.nextScene, Engine.random());
      if (target === 'end') {
        Events.endEvent();
      } else {
        Events.loadScene(target);
      }
    }
  },

  drawFloatText: function (text, parent, cb) {
    $('<div>').text(text).addClass('damageText').appendTo(parent)
      .animate({ bottom: '70px', opacity: '0' }, 700, 'linear', function () {
        $(this).remove();
        if (cb) cb();
      });
  },

  // ── Event lifecycle ───────────────────────────────────────────────────────

  activeEvent: function () {
    return Events.eventStack && Events.eventStack.length > 0
      ? Events.eventStack[0] : null;
  },

  eventPanel: function () {
    return Events.activeEvent().eventPanel;
  },

  startEvent: function (event, options) {
    if (!event) return;
    Engine.keyLock        = true;
    Engine.tabNavigation  = false;
    Button.saveCooldown   = false;
    Events.eventStack.unshift(event);

    event.eventPanel = $('<div>').attr('id', 'event').addClass('eventPanel').css('opacity', '0');
    if (options && options.width) Events.eventPanel().css('width', options.width);

    $('<div>').addClass('eventTitle').text(event.title).appendTo(Events.eventPanel());
    $('<div>').attr('id', 'description').appendTo(Events.eventPanel());
    $('<div>').attr('id', 'buttons').appendTo(Events.eventPanel());

    Events.loadScene('start');
    $('div#wrapper').append(Events.eventPanel());
    Events.eventPanel().animate({ opacity: 1 }, Events._PANEL_FADE, 'linear');

    var scene = Events.activeEvent().scenes[Events.activeScene];
    if (scene.blink) Events.blinkTitle();
  },

  endEvent: function () {
    Events.setSceneImage(null);
    Events.eventPanel().animate({ opacity: 0 }, Events._PANEL_FADE, 'linear', function () {
      Events.eventPanel().remove();
      Events.activeEvent().eventPanel = null;
      Events.eventStack.shift();
      Engine.keyLock       = false;
      Engine.tabNavigation = true;
      Button.saveCooldown  = true;
      if (Events.BLINK_INTERVAL) Events.stopTitleBlink();
      $('body').focus();
    });
  },

  // ── Random event scheduler ────────────────────────────────────────────────

  scheduleNextEvent: function (scale) {
    var timerPath = 'timers.events.nextEventAt';
    var dueAt = $SM.get(timerPath);
    if (typeof dueAt !== 'number' || !isFinite(dueAt)) {
      var range = Events._EVENT_TIME_RANGE;
      var next = Math.floor(Engine.random() * (range[1] - range[0])) + range[0];
      if (scale > 0) next *= scale;
      dueAt = Engine.now() + next * 60 * 1000;
      $SM.set(timerPath, dueAt);
      Engine.log('next event in ' + next + ' minutes');
    }
    Events._eventTimeout = Engine.schedule('events.random.next', dueAt, function () {
      $SM.remove(timerPath);
      Events._eventTimeout = null;
      Events.triggerEvent();
    }, 'events.random');
  },

  eligibleEventsForActiveScope: function () {
    var activeScope = Engine.activeModule && Engine.activeModule.id;
    return Events.EventPool.filter(function (event) {
      return (event.scope === 'global' || event.scope === activeScope) && event.isAvailable();
    });
  },

  triggerEvent: function () {
    if (Events.activeEvent() === null) {
      var possible = Events.eligibleEventsForActiveScope();
      if (possible.length === 0) {
        Events.scheduleNextEvent(0.5);
        return;
      }
      Events.startEvent(possible[Math.floor(Engine.random() * possible.length)]);
    }
    Events.scheduleNextEvent();
  },

  // ── Title blink (tab alert) ───────────────────────────────────────────────

  blinkTitle: function () {
    var title = document.title;
    Events.BLINK_INTERVAL = Engine.setInterval(function () {
      document.title = '*** EVENT ***';
      Engine.setTimeout(function () { document.title = title; }, 1500, true,
        'events.ui.titleRestore', 'events.ui');
    }, 3000, true, 'events.ui.titleBlink', 'events.ui');
  },

  stopTitleBlink: function () {
    Engine.disposeTimerScope('events.ui');
    Events.BLINK_INTERVAL = false;
  },

  handleStateUpdates: function (e) {
    if ((e.category === 'stores' || e.category === 'income') && Events.activeEvent()) {
      Events.updateButtons();
    }
  }
};
