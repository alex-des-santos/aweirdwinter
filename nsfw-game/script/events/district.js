/**
 * District events — production, trade, defense, loss, and preparation beats.
 * Every event is scoped to the third location and uses only mapped portraits.
 */
Events.District = [
  {
    title: 'The First Shift',
    isAvailable: function () {
      return Engine.activeModule === District &&
        $SM.get('district.unlocks.production') === true &&
        !$SM.get('game.districtEvents.firstShift');
    },
    scenes: {
      start: {
        text: [
          'before dawn, the silversmith marks four names on the workroom wall.',
          'the street has learned that survival can be divided into shifts.',
          'i hear the first tools begin before anyone calls it hope.'
        ],
        image: 'img/woman_2_the_silversmith.png',
        onLoad: function () { $SM.set('game.districtEvents.firstShift', true); },
        buttons: {
          'ring-bell': {
            text: 'ring the work bell',
            nextScene: 'end',
            notification: 'hands find their stations. the district begins.'
          }
        }
      }
    }
  },
  {
    title: 'A Market Under Lamps',
    isAvailable: function () {
      return Engine.activeModule === District &&
        $SM.get('district.unlocks.trade') === true &&
        !$SM.get('game.districtEvents.lampMarket');
    },
    scenes: {
      start: {
        text: [
          'the patron opens a folding table beneath the least broken lamp.',
          'wine, thread, promises. each receives a price before midnight.',
          'the market is small enough that every lie still has a face.'
        ],
        image: 'img/woman_5_the_patron.png',
        onLoad: function () { $SM.set('game.districtEvents.lampMarket', true); },
        buttons: {
          'buy-cloth': {
            text: 'buy a careful bundle',
            cost: { coin: 5 },
            reward: { cloth: 4 },
            nextScene: 'end'
          },
          'watch-market': {
            text: 'watch the market breathe',
            reward: { charm: 2 },
            nextScene: 'end'
          }
        }
      }
    }
  },
  {
    title: 'The Corners Kept',
    isAvailable: function () {
      return Engine.activeModule === District &&
        $SM.get('district.unlocks.defense') === true &&
        !$SM.get('game.districtEvents.cornersKept');
    },
    scenes: {
      start: {
        text: [
          'the lamplighter walks the district twice and chooses the darkest corners.',
          'watchers stand there without uniforms. uniforms would only make them targets.',
          'one lamp for warning. two for grief.'
        ],
        image: 'img/woman_1_the_lamplighter.png',
        onLoad: function () { $SM.set('game.districtEvents.cornersKept', true); },
        buttons: {
          'keep-watch': {
            text: 'keep the first watch',
            reward: { charm: 3 },
            nextScene: 'end'
          }
        }
      }
    }
  },
  {
    title: 'The Night Count',
    isAvailable: function () {
      return Engine.activeModule === District &&
        $SM.get('district.unlocks.defense') === true &&
        $SM.get('district.population', true) > 0 &&
        !$SM.get('game.districtEvents.nightCount');
    },
    scenes: {
      start: {
        text: [
          'the widow counts occupied beds at dusk and empty ones at dawn.',
          'the two numbers disagree. they always do after a hard night.',
          'she leaves a blank line for whoever does not return.'
        ],
        image: 'img/woman_4_the_widow.png',
        onLoad: function () { $SM.set('game.districtEvents.nightCount', true); },
        buttons: {
          'count-beds': {
            text: 'count every bed',
            onClick: function () { District.applyPopulationLoss(3); },
            nextScene: 'end'
          },
          'bar-doors': {
            text: 'bar the doors with wine for the watch',
            cost: { wine: 2 },
            onClick: function () { District.applyPopulationLoss(1); },
            nextScene: 'end'
          }
        }
      }
    }
  },
  {
    title: 'The Road Ledger',
    isAvailable: function () {
      return Engine.activeModule === District &&
        $SM.get('district.unlocks.expedition') === true &&
        $SM.get('district.buildings["road-office"]', true) > 0 &&
        !$SM.get('game.districtEvents.roadLedger');
    },
    scenes: {
      start: {
        text: [
          'the stranger spreads a road map across the office desk.',
          'the paper ends where the lamps end. beyond that, only pencilled questions.',
          'i place an empty ledger beside it. preparation is another word for fear with columns.'
        ],
        image: 'img/woman_6_the_stranger.png',
        onLoad: function () { $SM.set('game.districtEvents.roadLedger', true); },
        buttons: {
          'mark-road': {
            text: 'mark the first road',
            nextScene: 'end',
            notification: 'the road waits beyond the last lamp.'
          }
        }
      }
    }
  }
];

(function () {
  var ids = {
    'The First Shift': 'district-first-shift',
    'A Market Under Lamps': 'district-lamp-market',
    'The Corners Kept': 'district-corners-kept',
    'The Night Count': 'district-night-count',
    'The Road Ledger': 'district-road-ledger'
  };
  Events.District.forEach(function (event) {
    event.id = ids[event.title];
    event.scope = 'district';
  });
}());
