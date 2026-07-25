/**
 * events/global.js — Global event pool.
 * These events can fire anywhere, any time their isAvailable() passes.
 *
 * HOW TO ADD AN EVENT:
 *   1. Push a new object into Events.Global below.
 *   2. Set isAvailable() to return true only when the event makes sense.
 *   3. Add 'start' scene plus any branching scenes you need.
 *   4. Use nextScene: { 0.3: 'bad', 1: 'good' } for probability branches.
 *   5. Add image: 'img/my-scene.jpg' to any scene to show an illustration.
 *
 * Full scene shape reference (all fields optional except text + buttons):
 * {
 *   text: ['line 1', 'line 2'],
 *   image: 'img/scene.jpg',          // passed to Events.setSceneImage()
 *   notification: 'log message',     // printed to notifications log
 *   reward: { wine: 5, coin: 10 },   // auto-added to stores on scene load
 *   loot: {                          // take-able items after story text
 *     'charm': { min: 1, max: 3, chance: 0.8 }
 *   },
 *   buttons: {
 *     'accept': {
 *       text: 'accept',
 *       cost: { coin: 5 },           // deducted on click
 *       reward: { charm: 2 },        // added on click
 *       notification: 'done.',
 *       onChoose: function() { ... },
 *       nextScene: { 0.5: 'sceneA', 1: 'sceneB' }  // or 'end'
 *     }
 *   }
 * }
 */

Events.Global = [

  // ── A Toast from a Stranger ────────────────────────────────────────────────
  // Available once you've built some coin.
  {
    title: 'The Rumour Mill',
    isAvailable: function () {
      return $SM.get('stores.coin', true) >= 30 &&
             !$SM.get('game.rumourMillSeen');
    },
    scenes: {
      start: {
        text: [
          'a patron at the bar starts talking loudly about you.',
          'half the room is listening.'
        ],
        onLoad: function () { $SM.set('game.rumourMillSeen', true); },
        buttons: {
          'spread_word': {
            text: 'lean in and amplify',
            cost: { coin: 5 },
            reward: { charm: 8 },
            nextScene: 'end',
            notification: 'by midnight the story has grown. in your favour.'
          },
          'stay_quiet': {
            text: 'stay quiet',
            nextScene: 'end',
            notification: 'the story fades on its own.'
          }
        }
      }
    }
  },

  // ── Wandering Musician ─────────────────────────────────────────────────────
  // Probabilistic; once per day max.
  {
    title: 'A Wandering Musician',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             !$SM.get('game.musicianSeenToday') &&
             $SM.get('game.candles.value', true) >= 2 &&
             Engine.random() < 0.05;
    },
    scenes: {
      start: {
        text: [
          'someone at the door carries a small case.',
          'a violin, well-worn.'
        ],
        onLoad: function () { $SM.set('game.musicianSeenToday', true); },
        buttons: {
          'listen': {
            text: 'let them play',
            reward: { charm: 2 },
            nextScene: 'end',
            notification: 'an hour of music. the candles burn brighter for it.'
          },
          'decline': {
            text: 'not tonight',
            nextScene: 'end'
          }
        }
      }
    }
  },

  // ── A gift at the door ─────────────────────────────────────────────────────
  {
    title: 'An Unexpected Gift',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             $SM.get('game.companion.level', true) >= 1;
    },
    scenes: {
      start: {
        text: [
          'a small package sits outside the door.',
          'no name on it.'
        ],
        buttons: {
          'open': {
            text: 'open it',
            nextScene: { 0.6: 'wine', 0.9: 'charm', 1: 'coin' }
          },
          'ignore': {
            text: 'leave it',
            nextScene: 'end',
            notification: 'it disappears by morning.'
          }
        }
      },
      'wine': {
        text: ['a bottle of wine. expensive. someone knows your tastes.'],
        reward: { wine: 8 },
        notification: 'a bottle of wine arrives.',
        buttons: { 'done': { text: 'close', nextScene: 'end' } }
      },
      'charm': {
        text: ['a vial of perfume. the scent is intoxicating.'],
        reward: { charm: 5 },
        notification: 'a vial of perfume.',
        buttons: { 'done': { text: 'close', nextScene: 'end' } }
      },
      'coin': {
        text: ['coins. just coins. enough to matter.'],
        reward: { coin: 20 },
        notification: 'a purse of coins.',
        buttons: { 'done': { text: 'close', nextScene: 'end' } }
      }
    }
  },

  // ── Rumours ───────────────────────────────────────────────────────────────
  {
    title: 'Rumours',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             $SM.get('game.companion.level', true) >= 2;
    },
    scenes: {
      start: {
        text: [
          'companion mentions she overheard something.',
          'people are talking.'
        ],
        buttons: {
          'listen': {
            text: 'listen',
            nextScene: { 0.5: 'good', 1: 'bad' }
          },
          'dismiss': {
            text: 'dismiss it',
            nextScene: 'end'
          }
        }
      },
      'good': {
        text: ['your name is spoken with admiration. it opens doors.'],
        onLoad: function () {
          $SM.add('stores["charm"]', 3);
        },
        buttons: { 'done': { text: 'good to know', nextScene: 'end' } }
      },
      'bad': {
        text: ['not everyone is impressed. the wrong ears may be listening.'],
        buttons: {
          'care': { text: 'worry about it', nextScene: 'end' },
          'shrug': { text: 'shrug it off', nextScene: 'end', notification: 'let them talk.' }
        }
      }
    }
  },

  // ── A merchant passes ─────────────────────────────────────────────────────
  {
    title: 'A Passing Merchant',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             $SM.get('game.companion.level', true) >= 3;
    },
    scenes: {
      start: {
        text: [
          'a merchant arrives with unusual wares.',
          'the prices are steep, but the quality is clear.'
        ],
        buttons: {
          'cloth': {
            text: 'buy cloth',
            cost: { coin: 20 },
            reward: { cloth: 15 },
            nextScene: 'end',
            notification: 'fine cloth, bought at a fair price.'
          },
          'charm': {
            text: 'buy charm',
            cost: { coin: 15 },
            reward: { charm: 10 },
            nextScene: 'end',
            notification: 'something intangible, traded for coin.'
          },
          'decline': {
            text: 'send them away',
            nextScene: 'end',
            notification: 'the merchant leaves without a word.'
          }
        }
      }
    }
  },

  // ── A jealous rival ───────────────────────────────────────────────────────
  {
    title: 'An Unwelcome Visitor',
    isAvailable: function () {
      return $SM.get('game.buildings["parlour"]', true) > 0;
    },
    scenes: {
      start: {
        text: [
          'someone stands at the entrance.',
          'the look on their face is not friendly.'
        ],
        buttons: {
          'confront': {
            text: 'confront them',
            nextScene: { 0.4: 'win', 0.7: 'draw', 1: 'lose' }
          },
          'charm_out': {
            text: 'charm them',
            cost: { charm: 5 },
            nextScene: { 0.7: 'win', 1: 'draw' }
          },
          'bribe_out': {
            text: 'bribe them',
            cost: { coin: 15 },
            nextScene: 'end',
            notification: 'they leave, pockets heavier.'
          }
        }
      },
      'win': {
        text: ['they back down. respect earned, perhaps reluctantly.'],
        reward: { charm: 3 },
        buttons: { 'done': { text: 'close', nextScene: 'end' } }
      },
      'draw': {
        text: ['a tense standoff. they leave, but the air is still charged.'],
        buttons: { 'done': { text: 'close', nextScene: 'end' } }
      },
      'lose': {
        text: [
          'they make their point clearly.',
          'the reputation takes a small hit.'
        ],
        onLoad: function () {
          var c = $SM.get('stores["charm"]', true);
          if (c > 0) $SM.set('stores["charm"]', Math.max(0, c - 3));
        },
        buttons: { 'done': { text: 'close', nextScene: 'end' } }
      }
    }
  }

];

// Stable metadata is kept beside the pool so new entries fail validation until classified.
(function () {
  var ids = {
    'The Rumour Mill': 'rumour-mill',
    'A Wandering Musician': 'wandering-musician',
    'An Unexpected Gift': 'unexpected-gift',
    'Rumours': 'rumours',
    'A Passing Merchant': 'passing-merchant',
    'An Unwelcome Visitor': 'unwelcome-visitor'
  };
  Events.Global.forEach(function (event) {
    event.id = ids[event.title];
    event.scope = 'global';
  });
}());