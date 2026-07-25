/**
 * Parlour events — fires while Engine.activeModule === Parlour.
 *
 * THE RED DEN — narrative layer.
 * The Parlour is where the door is opened wider than the Den allows.
 * The hostess runs the room. Coin moves through here. Charm is its own
 * currency. Some faces return, others pass through once and are not
 * seen again.
 *
 * Each event can show an illustration:
 *   image: 'img/woman_X.png'   → Events.setSceneImage() is called automatically.
 *
 * Available portraits in img/:
 *   woman_1_the_lamplighter.png  — quiet, drab, keeps lamps lit
 *   woman_2_the_silversmith.png  — quiet, observant, settles in
 *   woman_3_the_apothecary.png   — gentle, smells of herbs
 *   woman_4_the_widow.png        — knows how to be alone in a room
 *   woman_5_the_patron.png       — knows what she likes
 *   woman_6_the_stranger.png     — new, unplaceable
 *   woman_7_the_hostess.png      — runs the parlour
 */

Events.Parlour = [

  // ── 1. The Stranger's Offer ────────────────────────────────────────────────
  // A new face. The hostess reads her before you do.
  {
    title: 'The Stranger\'s Offer',
    isAvailable: function () {
      return Engine.activeModule === Parlour &&
             $SM.get('features.location.parlour') === true &&
             $SM.get('game.parlour.companion.level') >= 2;
    },
    scenes: {
      start: {
        text: [
          'a woman in a dark coat leans against the bar.',
          'she slides a folded note across the counter.',
          'a name, a coin amount, and a question mark.'
        ],
        image: 'img/woman_6_the_stranger.png',
        buttons: {
          'accept': {
            text: 'read the note',
            nextScene: { 0.6: 'good', 1: 'bad' }
          },
          'refuse': {
            text: 'push it back',
            nextScene: 'end'
          }
        }
      },
      good: {
        text: ['a generous offer. she introduces herself — a regular from now on.'],
        image: 'img/woman_5_the_patron.png',
        reward: { coin: 25, charm: 5 },
        buttons: { 'done': { text: 'raise a glass', nextScene: 'end' } }
      },
      bad: {
        text: ['she was testing you. the room heard. word travels.'],
        onLoad: function () {
          $SM.add('game.parlour.badDeedCount', 1);
        },
        buttons: { 'done': { text: 'let her leave', nextScene: 'end' } }
      }
    }
  },

  // ── 2. Curtains Drawn ────────────────────────────────────────────────────
  // A booth. A negotiation. The hostess looks at you first.
  {
    title: 'Curtains Drawn',
    isAvailable: function () {
      return Engine.activeModule === Parlour &&
             $SM.get('game.parlour.atmosphere.value') >= Parlour.AtmosEnum.Warm.value &&
             Engine.random() < 0.20;
    },
    scenes: {
      start: {
        text: [
          'a pair asks to close the curtains around a booth.',
          'the hostess looks at you, waiting for a nod.',
          'you have stopped pretending the nod is about curtains.'
        ],
        image: 'img/woman_7_the_hostess.png',
        buttons: {
          'proceed': { text: 'let them', cost: { wine: 1 }, nextScene: 'outcome' },
          'refuse':  { text: 'keep things open', nextScene: 'end' }
        }
      },
      outcome: {
        text: ['the curtains fall. quiet laughter leaks out for an hour.'],
        image: 'img/woman_4_the_widow.png',
        reward: { charm: 8 },
        buttons: { 'done': { text: 'move on', nextScene: 'end' } }
      }
    }
  },

  // ── 3. The Patron's Gift (one-shot) ──────────────────────────────────────
  // The hostess receives something. She does not explain.
  {
    title: 'The Patron\'s Gift',
    isAvailable: function () {
      return Engine.activeModule === Parlour &&
             $SM.get('features.location.parlour') === true &&
             !$SM.get('game.parlour.patronGiftSeen') &&
             $SM.get('game.parlour.companion.level') >= 3;
    },
    scenes: {
      start: {
        text: [
          'a woman in silver waits at the door.',
          'she leaves a small velvet box on the counter for the hostess.'
        ],
        image: 'img/woman_5_the_patron.png',
        onLoad: function () {
          $SM.set('game.parlour.patronGiftSeen', true);
        },
        buttons: {
          'open':   { text: 'open it together', nextScene: 'gift' },
          'ignore': { text: 'leave it closed',  nextScene: 'end' }
        }
      },
      gift: {
        text: ['inside: a silver key marked "when you are ready".',
               'the hostess tucks it away without a word.'],
        image: 'img/woman_2_the_silversmith.png',
        onLoad: function () {
          $SM.addPerk('silver key');
        },
        buttons: { 'done': { text: 'she smiles. so do you.', nextScene: 'end' } }
      }
    }
  },

  // ── 4. The Drunk Regular ──────────────────────────────────────────────────
  // Tension. Decide how the room handles it.
  {
    title: 'A Loud Regular',
    isAvailable: function () {
      return Engine.activeModule === Parlour &&
             $SM.get('stores.wine', true) > 5 &&
             Engine.random() < 0.15;
    },
    scenes: {
      start: {
        text: ['one of the regulars is louder tonight.',
               'she wants the hostess to dance.'],
        image: 'img/woman_7_the_hostess.png',
        buttons: {
          'charm_out': {
            text: 'charm her down',
            cost: { charm: 2 },
            nextScene: { 0.7: 'calm', 1: 'slap' }
          },
          'bribe_out': {
            text: 'send her home with a bottle',
            cost: { wine: 2 },
            nextScene: 'end'
          },
          'ignore': { text: 'let it play out', nextScene: 'end' }
        }
      },
      calm: {
        text: ['she laughs, pays double, and falls asleep in a booth.'],
        reward: { coin: 12, charm: 1 },
        buttons: { 'done': { text: 'toss a blanket over her', nextScene: 'end' } }
      },
      slap: {
        text: ['the hostess handles it. nobody looks at her the same way.'],
        image: 'img/woman_3_the_apothecary.png',
        reward: { charm: 4 },
        onLoad: function () { $SM.add('game.parlour.badDeedCount', 1); },
        buttons: { 'done': { text: 'wipe the glass', nextScene: 'end' } }
      }
    }
  },

  // ── 5. The Apothecary Visits ──────────────────────────────────────────────
  // Brings something that isn't wine. Trade goods route.
  {
    title: 'The Apothecary Visits',
    isAvailable: function () {
      return Engine.activeModule === Parlour &&
             !$SM.get('game.parlour.apothecarySeen') &&
             $SM.get('stores.coin', true) >= 30;
    },
    scenes: {
      start: {
        text: [
          'a woman with herb-stained fingers sets a vial on the bar.',
          '"for the cold nights," she says.',
          'it is not medicine. it is not wine. it is something between.'
        ],
        image: 'img/woman_3_the_apothecary.png',
        onLoad: function () { $SM.set('game.parlour.apothecarySeen', true); },
        buttons: {
          'buy': {
            text: 'buy the vial',
            cost: { coin: 15 },
            reward: { wine: 8, charm: 2 },
            nextScene: 'end',
            notification: 'the apothecary leaves. the vial sits on the shelf.'
          },
          'refuse': {
            text: 'thank her, decline',
            nextScene: 'end',
            notification: 'she nods once and is gone before the candle flickers.'
          }
        }
      }
    }
  }
];

// Stable metadata is kept beside the pool so new entries fail validation until classified.
(function () {
  var ids = {
    "The Stranger's Offer": 'strangers-offer',
    'Curtains Drawn': 'curtains-drawn',
    "The Patron's Gift": 'patrons-gift',
    'A Loud Regular': 'loud-regular',
    'The Apothecary Visits': 'apothecary-visits'
  };
  Events.Parlour.forEach(function (event) {
    event.id = ids[event.title];
    event.scope = 'parlour';
  });
}());