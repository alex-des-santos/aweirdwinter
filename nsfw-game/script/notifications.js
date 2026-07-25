/**
 * Notifications — scrolling message log on the left column.
 * Logic identical to A Dark Room's notifications.js.
 */
var Notifications = {

  options: {},
  notifyQueue: {},
  // Dedup window: identical message within this many ms is ignored.
  DEDUP_MS: 3000,
  // Auto-fade-out for messages older than this (ms). Lets the log breathe.
  FADE_AFTER_MS: 12000,
  // Hard cap on number of messages in the log at any time.
  MAX_NOTIFICATIONS: 30,
  _recent: {},  // text -> timestamp of last appearance

  init: function (options) {
    this.options = $.extend(this.options, options);

    var elem = $('<div>').attr('id', 'notifications');
    $('<div>').attr('id', 'notifyGradient').appendTo(elem);
    elem.appendTo('#wrapper');
  },

  // Print a message to the log.
  // If the player is not on `module`'s panel, queue it for later.
  // Dedup: identical text within DEDUP_MS is suppressed.
  notify: function (module, text, noQueue) {
    if (typeof text === 'undefined') return;
    if (text.slice(-1) !== '.') text += '.';

    // Time-windowed dedup: if we just printed this exact text, skip.
    var now = Engine.now();
    if (Notifications._recent[text] && now - Notifications._recent[text] < Notifications.DEDUP_MS) {
      // Refresh timestamp so a sustained spam still stays suppressed
      Notifications._recent[text] = now;
      Engine.saveGame();
      return;
    }
    Notifications._recent[text] = now;

    if (module !== null && Engine.activeModule !== module) {
      if (!noQueue) {
        if (!this.notifyQueue[module]) this.notifyQueue[module] = [];
        this.notifyQueue[module].push(text);
      }
    } else {
      Notifications.printMessage(text);
    }
    Engine.saveGame();
  },

  // Remove notifications that have scrolled past the gradient.
  // Uses offset() so it works even when #notifications has scrolled or
  // overflow:hidden masks the gradient. Hard-caps total as a safety net.
  clearHidden: function () {
    var MAX = Notifications.MAX_NOTIFICATIONS;
    var grad = $('#notifyGradient');
    if (!grad.length) {
      var all = $('.notification');
      if (all.length > MAX) all.slice(MAX).remove();
      return;
    }
    var gradBottom = grad.offset().top + grad.outerHeight();
    $('.notification').each(function () {
      if ($(this).offset().top > gradBottom) $(this).remove();
    });
    var remaining = $('.notification');
    if (remaining.length > MAX) remaining.slice(MAX).remove();
  },

  printMessage: function (t) {
    var el = $('<div>').addClass('notification').css('opacity', '0').text(t)
      .prependTo('#notifications');
    el.animate({ opacity: 1 }, 500, 'linear', function () {
      Notifications.clearHidden();
    });
    // Hard-cap sweep after animation in case nothing scrolls
    Engine.setTimeout(Notifications.clearHidden, 600);
    // Auto-fade + remove after FADE_AFTER_MS so old messages don't pile up
    var elRef = el;
    Engine.setTimeout(function () {
      elRef.animate({ opacity: 0 }, 600, 'linear', function () {
        elRef.remove();
        Notifications.clearHidden();
      });
    }, Notifications.FADE_AFTER_MS);
  },

  // Flush queued messages when the player arrives at `module`.
  printQueue: function (module) {
    if (this.notifyQueue[module]) {
      while (this.notifyQueue[module].length > 0) {
        Notifications.printMessage(this.notifyQueue[module].shift());
      }
    }
  }
};
