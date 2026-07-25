/**
 * events/den.js — Den-specific event pool.
 *
 * THE RED DEN — narrative layer.
 * The Den is where you survive. The candles are wine-kept warmth.
 * The companion is whoever stays the night.
 * Every event is a face at the door and a decision the morning won't let
 * you take back.
 *
 * Each event can show an illustration:
 *   image: 'img/woman_X.png'   → Events.setSceneImage() is called automatically.
 *
 * Available portraits in img/:
 *   woman_1_the_lamplighter.png
 *   woman_2_the_silversmith.png
 *   woman_3_the_apothecary.png
 *   woman_4_the_widow.png
 *   woman_5_the_patron.png
 *   woman_6_the_stranger.png
 *   woman_7_the_hostess.png
 */

Events.Den = [

  // ── 1. The Lamplighter ─────────────────────────────────────────────────────
  // First arrival. She keeps the streetlamps lit; you keep the room lit.
  // A quiet meeting in the half-dark.
  {
    title: 'The Lamplighter',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             $SM.get('game.candles.value', true) >= 2 &&
             $SM.get('game.companion.level', true) < 0 &&
             !$SM.get('game.lamplighterSeen');
    },
    scenes: {
      start: {
        text: [
          'a knock at the door.',
          'three patient taps, then two.',
          'a woman in a soot-dark coat.',
          'her hands smell of lamp oil.'
        ],
        image: 'img/woman_1_the_lamplighter.png',
        onLoad: function () { $SM.set('game.lamplighterSeen', true); },
        buttons: {
          'answer': {
            text: 'let her in',
            nextScene: 'invited',
            reward: { warmth: 5 }
          },
          'wait': {
            text: 'stay silent',
            nextScene: 'end',
            notification: 'the knocks fade. the streetlamp outside flickers.'
          }
        }
      },
      invited: {
        text: [
          'she sits by the fire without asking.',
          'she says nothing for a long time.',
          'then: "i keep them lit because the dark is full of us now."'
        ],
        onLoad: function () {
          $SM.set('game.companion.level', 0);
          Events.scheduleNextEvent();
        },
        buttons: {
          'done': { text: 'sit beside her.', nextScene: 'end' }
        }
      }
    }
  },

  // ── 2. The Last Bottle ────────────────────────────────────────────────────
  // Resource crisis: figure out who drinks it.
  {
    title: 'The Last Bottle',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             $SM.get('stores.wine', true) === 1 &&
             $SM.get('game.candles.value', true) > 0;
    },
    scenes: {
      start: {
        text: [
          'one bottle left.',
          'she counts it twice.',
          'neither of you mentions what it costs to keep replacing.'
        ],
        buttons: {
          'conserve': {
            text: 'save it for the cold night',
            nextScene: 'end',
            notification: 'it sits on the shelf. you both pretend not to look.'
          },
          'use': {
            text: 'open it now',
            nextScene: 'end',
            onChoose: function () {
              var wine = $SM.get('stores.wine', true);
              if (wine > 0) {
                $SM.set('stores.wine', wine - 1);
                var cv = $SM.get('game.candles.value', true);
                if (cv < 4) $SM.set('game.candles', Den.CandleEnum.fromInt(cv + 1));
                Notifications.notify(Den, 'the last bottle keeps the warmth alive.');
              }
            }
          }
        }
      }
    }
  },

  // ── 3. She Stays ───────────────────────────────────────────────────────────
  // Companion confides — "can i stay?"
  {
    title: 'She Stays',
    isAvailable: function () {
      return $SM.get('game.companion.level', true) === 2 &&
             $SM.get('game.atmosphere.value', true) >= 3 &&
             !$SM.get('game.companionStayed');
    },
    scenes: {
      start: {
        text: [
          'she speaks without being asked.',
          'says she has nowhere to go.',
          'says she could stay, if that is alright.'
        ],
        image: 'img/woman_2_the_silversmith.png',
        onLoad: function () { $SM.set('game.companionStayed', true); },
        buttons: {
          'welcome': {
            text: 'welcome her',
            nextScene: 'end',
            notification: 'she stays. she folds her coat by the door.',
            reward: { charm: 5 }
          },
          'noncommittal': {
            text: 'say nothing',
            nextScene: 'end',
            notification: 'she takes it as a yes.'
          }
        }
      }
    }
  },

  // ── 4. The Boudoir (built late-game) ─────────────────────────────────────
  // A private room. Whatever happens there.
  {
    title: 'Behind the Curtain',
    isAvailable: function () {
      return $SM.get('game.buildings["boudoir"]', true) > 0 &&
             $SM.get('game.atmosphere.value', true) >= 3 &&
             $SM.get('game.companion.level', true) >= 4;
    },
    scenes: {
      start: {
        text: [
          'the curtain is drawn.',
          'she is already there, waiting.',
          'she does not speak first.'
        ],
        buttons: {
          'enter': {
            text: 'go to her',
            nextScene: { 0.7: 'outcome_a', 1: 'outcome_b' }
          },
          'not_now': {
            text: 'not tonight',
            nextScene: 'end'
          }
        }
      },
      outcome_a: {
        text: [
          'the evening unfolds gently.',
          'time passes without measure.',
          'somewhere, a candle forgets to burn down.'
        ],
        image: 'img/woman_3_the_apothecary.png',
        reward: { charm: 10 },
        buttons: { 'done': { text: 'close.', nextScene: 'end' } }
      },
      outcome_b: {
        text: [
          'the conversation turns to silence.',
          'the silence turns to something else.',
          'the room is warmer for it.'
        ],
        image: 'img/woman_4_the_widow.png',
        reward: { charm: 6, coin: 5 },
        buttons: { 'done': { text: 'close.', nextScene: 'end' } }
      }
    }
  },

  // ── 5. A Toast ─────────────────────────────────────────────────────────────
  // Companion level 1+; you share a drink.
  {
    title: 'A Toast',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             $SM.get('game.companion.level', true) >= 1 &&
             $SM.get('stores.wine', true) >= 2;
    },
    scenes: {
      start: {
        text: [
          'she uncorks the bottle without asking.',
          'pours two glasses.',
          'raises one toward you.'
        ],
        buttons: {
          'cheers': {
            text: 'cheers',
            cost: { wine: 1 },
            reward: { charm: 3 },
            nextScene: 'end',
            notification: 'a quiet toast. the candles flicker warmly.'
          },
          'decline': {
            text: 'politely refuse',
            nextScene: 'end',
            notification: 'she shrugs and drinks both.'
          }
        }
      }
    }
  },

  // ── 6. The Wardrobe Suggests ──────────────────────────────────────────────
  // One-shot. The wardrobe unlocks a change of clothes.
  {
    title: 'The Wardrobe Suggests',
    isAvailable: function () {
      return $SM.get('game.buildings["wardrobe"]', true) > 0 &&
             !$SM.get('game.wardrobeSuggestSeen');
    },
    scenes: {
      start: {
        text: [
          'she opens the wardrobe and considers a silk robe.',
          'holds it against herself.',
          'looks at you without asking.'
        ],
        image: 'img/woman_5_the_patron.png',
        onLoad: function () { $SM.set('game.wardrobeSuggestSeen', true); },
        buttons: {
          'try_it': {
            text: 'encourage her',
            cost: { charm: 1 },
            reward: { charm: 5 },
            nextScene: 'end',
            notification: 'she smiles, slips behind the curtain.'
          },
          'not_yet': {
            text: 'another time',
            nextScene: 'end',
            notification: 'she folds the robe and closes the wardrobe.'
          }
        }
      }
    }
  },

  // ── 7. The Stranger ────────────────────────────────────────────────────────
  // Mid-game. A new face at the door. A stranger.
  {
    title: 'The Stranger',
    isAvailable: function () {
      return $SM.get('features.location.den') &&
             $SM.get('game.companion.level', true) >= 2 &&
             $SM.get('game.candles.value', true) >= 3 &&
             !$SM.get('game.strangerSeen');
    },
    scenes: {
      start: {
        text: [
          'a figure leans in the doorway.',
          'companion tenses, then relaxes — she knows her.',
          'but you have never seen her before.'
        ],
        image: 'img/woman_6_the_stranger.png',
        buttons: {
          'welcome': {
            text: 'invite her in',
            nextScene: 'end',
            onChoose: function () {
              $SM.set('game.strangerSeen', true);
              $SM.add('stores.coin', 15);
              $SM.add('stores.charm', 3);
              Notifications.notify(Den, 'a new face. she leaves coin and a story.');
            }
          },
          'refused': {
            text: 'close the door',
            nextScene: 'end',
            onChoose: function () {
              $SM.set('game.strangerSeen', true);
              Notifications.notify(Den, 'she leaves without complaint.');
            }
          }
        }
      }
    }
  },

  // ── 8. Silver at Dawn (T-002) ─────────────────────────────────────────────
  {
    title: 'Silver at Dawn',
    isAvailable: function () {
      return $SM.get('features.location.den') === true &&
             $SM.get('game.companion.level', true) >= 3 &&
             !$SM.get('game.silversmithAloneSeen');
    },
    scenes: {
      start: {
        text: [
          'the silversmith arrives before the street has chosen a colour.',
          'she sets one repaired cup beside the candle and keeps the other in her hands.',
          '"some things survive because someone decides they are worth mending."'
        ],
        image: 'img/woman_2_the_silversmith.png',
        onLoad: function () { $SM.set('game.silversmithAloneSeen', true); },
        buttons: {
          'keep-cup': {
            text: 'keep the repaired cup',
            reward: { charm: 4 },
            nextScene: 'end',
            notification: 'the silver catches a little of the morning.'
          },
          'pay-her': {
            text: 'pay her for the work',
            cost: { coin: 3 },
            reward: { charm: 7 },
            nextScene: 'end'
          }
        }
      }
    }
  },

  // ── 9. The Widow's Ledger (T-002) ────────────────────────────────────────
  {
    title: "The Widow's Ledger",
    isAvailable: function () {
      return $SM.get('features.location.den') === true &&
             $SM.get('features.location.district') === true &&
             $SM.get('game.companion.level', true) >= 4 &&
             !$SM.get('game.widowLedgerSeen');
    },
    scenes: {
      start: {
        text: [
          'the widow comes alone, carrying a ledger tied with black thread.',
          'every name inside has a room beside it. some rooms are crossed out.',
          'i ask how she keeps count. she says the dead are quieter than the living.'
        ],
        image: 'img/woman_4_the_widow.png',
        onLoad: function () { $SM.set('game.widowLedgerSeen', true); },
        buttons: {
          'read-names': {
            text: 'read the names with her',
            reward: { charm: 8 },
            nextScene: 'end',
            notification: 'the ledger closes. the names remain.'
          },
          'leave-closed': {
            text: 'leave the ledger closed',
            nextScene: 'end'
          }
        }
      }
    }
  }

];

// Stable metadata is kept beside the pool so new entries fail validation until classified.
(function () {
  var ids = {
    'The Lamplighter': 'lamplighter',
    'The Last Bottle': 'last-bottle',
    'She Stays': 'she-stays',
    'Behind the Curtain': 'behind-the-curtain',
    'A Toast': 'toast',
    'The Wardrobe Suggests': 'wardrobe-suggests',
    'The Stranger': 'stranger',
    'Silver at Dawn': 'silver-at-dawn',
    "The Widow's Ledger": 'widows-ledger'
  };
  Events.Den.forEach(function (event) {
    event.id = ids[event.title];
    event.scope = 'den';
  });
}());