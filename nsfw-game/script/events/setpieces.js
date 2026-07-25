(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.SetpieceService = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var RESOURCE_IDS = { wine: true, coin: true, charm: true, cloth: true };
  var PORTRAITS = {
    lamplighter: 'img/woman_1_the_lamplighter.png',
    silversmith: 'img/woman_2_the_silversmith.png',
    apothecary: 'img/woman_3_the_apothecary.png',
    widow: 'img/woman_4_the_widow.png',
    patron: 'img/woman_5_the_patron.png',
    stranger: 'img/woman_6_the_stranger.png',
    hostess: 'img/woman_7_the_hostess.png'
  };
  var EXPECTED_LANDMARKS = {
    'lantern-house': { type: 'safe-refuge', progression: 'early' },
    'abandoned-loom': { type: 'resource', progression: 'early' },
    'old-checkpoint': { type: 'hostile', progression: 'mid' },
    'night-market': { type: 'social', progression: 'mid' },
    'quiet-hospital': { type: 'lore', progression: 'late' },
    'red-gate': { type: 'final-gate', progression: 'late' }
  };
  var SCHEMA = {
    version: 1,
    required: ['id', 'landmarkId', 'title', 'type', 'progression', 'oneShot', 'repeatable', 'requires', 'scenes'],
    resources: Object.keys(RESOURCE_IDS),
    landmarkTypes: ['safe-refuge', 'resource', 'hostile', 'social', 'lore', 'final-gate'],
    progressionTiers: ['early', 'mid', 'late'],
    initialScene: 'start',
    terminalScene: 'end'
  };

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  function isObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function validId(value) {
    return typeof value === 'string' && /^[a-z][a-z0-9-]*$/.test(value);
  }

  function own(object, key) {
    return Object.prototype.hasOwnProperty.call(object || {}, key);
  }

  function addError(errors, path, message) {
    errors.push(path + ': ' + message);
  }

  function validateAmounts(amounts, path, errors) {
    if (!isObject(amounts)) {
      addError(errors, path, 'must be an object');
      return;
    }
    Object.keys(amounts).forEach(function (resource) {
      if (!RESOURCE_IDS[resource]) addError(errors, path + '.' + resource, 'unknown shared resource');
      if (!Number.isInteger(amounts[resource]) || amounts[resource] <= 0) {
        addError(errors, path + '.' + resource, 'must be a positive integer');
      }
    });
  }

  function validateEffects(effects, path, errors) {
    if (effects === undefined) return;
    if (!isObject(effects)) {
      addError(errors, path, 'must be an object');
      return;
    }
    if (effects.reward !== undefined) validateAmounts(effects.reward, path + '.reward', errors);
    ['flags', 'unlocks'].forEach(function (field) {
      if (effects[field] !== undefined &&
          (!Array.isArray(effects[field]) || effects[field].some(function (id) { return !validId(id); }))) {
        addError(errors, path + '.' + field, 'must contain kebab-case ids');
      }
    });
    if (effects.safeReturnPoint !== undefined && !validId(effects.safeReturnPoint)) {
      addError(errors, path + '.safeReturnPoint', 'must be a kebab-case landmark id');
    }
  }

  function canReachEnd(sceneId, scenes, visiting, memo) {
    if (memo[sceneId] !== undefined) return memo[sceneId];
    if (visiting[sceneId]) return false;
    visiting[sceneId] = true;
    var choices = scenes[sceneId] && scenes[sceneId].choices;
    var reachesEnd = Object.keys(choices || {}).some(function (choiceId) {
      var target = choices[choiceId].nextScene;
      return target === 'end' || canReachEnd(target, scenes, visiting, memo);
    });
    delete visiting[sceneId];
    memo[sceneId] = reachesEnd;
    return reachesEnd;
  }

  function validateDefinition(definition, options) {
    var errors = [];
    var base = definition && definition.id ? 'setpiece.' + definition.id : 'setpiece';
    if (!isObject(definition)) return ['setpiece: must be an object'];
    if (!validId(definition.id)) addError(errors, base + '.id', 'must be a kebab-case id');
    if (definition.landmarkId !== definition.id) addError(errors, base + '.landmarkId', 'must equal the setpiece id');
    if (!EXPECTED_LANDMARKS[definition.id]) {
      addError(errors, base + '.id', 'is not one of the six documented landmarks');
    } else {
      if (definition.type !== EXPECTED_LANDMARKS[definition.id].type) addError(errors, base + '.type', 'does not match landmark contract');
      if (definition.progression !== EXPECTED_LANDMARKS[definition.id].progression) addError(errors, base + '.progression', 'does not match progression contract');
    }
    if (typeof definition.title !== 'string' || !definition.title.trim()) addError(errors, base + '.title', 'must be non-empty');
    if (typeof definition.oneShot !== 'boolean' || typeof definition.repeatable !== 'boolean' || definition.oneShot === definition.repeatable) {
      addError(errors, base + '.lifecycle', 'must declare exactly one of oneShot or repeatable');
    }
    if (definition.repeatable && (!Number.isInteger(definition.cooldownMs) || definition.cooldownMs <= 0)) {
      addError(errors, base + '.cooldownMs', 'repeatable setpieces require a positive integer cooldown');
    }
    if (!Array.isArray(definition.requires) || definition.requires.some(function (id) { return !validId(id); })) {
      addError(errors, base + '.requires', 'must contain kebab-case setpiece ids');
    }
    if (!isObject(definition.scenes) || !isObject(definition.scenes.start)) {
      addError(errors, base + '.scenes.start', 'must exist');
      return errors;
    }

    var sceneIds = Object.keys(definition.scenes);
    if (definition.type !== 'safe-refuge' && sceneIds.length < 3) {
      addError(errors, base + '.scenes', 'must contain at least three connected scenes');
    }
    var reachable = { start: true };
    var queue = ['start'];
    sceneIds.forEach(function (sceneId) {
      var scene = definition.scenes[sceneId];
      var scenePath = base + '.scenes.' + sceneId;
      if (!validId(sceneId)) addError(errors, scenePath, 'scene id must be kebab-case');
      if (!isObject(scene)) {
        addError(errors, scenePath, 'must be an object');
        return;
      }
      if (!Array.isArray(scene.text) || scene.text.length === 0 || scene.text.some(function (line) {
        return typeof line !== 'string' || !line.trim();
      })) addError(errors, scenePath + '.text', 'must contain narrative passages');
      if (scene.character !== undefined) {
        if (!PORTRAITS[scene.character]) addError(errors, scenePath + '.character', 'is not an established character');
        if (scene.image !== PORTRAITS[scene.character]) addError(errors, scenePath + '.image', 'must use the mapped character portrait');
      }
      if (scene.image !== undefined) {
        if (typeof scene.image !== 'string' || scene.image.indexOf('img/') !== 0 || scene.image.indexOf('..') !== -1) {
          addError(errors, scenePath + '.image', 'must be a local img/ path');
        }
        if (options && typeof options.assetExists === 'function' && !options.assetExists(scene.image)) {
          addError(errors, scenePath + '.image', 'asset does not exist');
        }
      }
      if (!isObject(scene.choices) || Object.keys(scene.choices).length === 0) {
        addError(errors, scenePath + '.choices', 'must contain at least one choice');
        return;
      }
      Object.keys(scene.choices).forEach(function (choiceId) {
        var choice = scene.choices[choiceId];
        var choicePath = scenePath + '.choices.' + choiceId;
        if (!validId(choiceId)) addError(errors, choicePath, 'choice id must be kebab-case');
        if (!isObject(choice)) {
          addError(errors, choicePath, 'must be an object');
          return;
        }
        if (typeof choice.text !== 'string' || !choice.text.trim()) addError(errors, choicePath + '.text', 'must be non-empty');
        if (typeof choice.condition !== 'string' || !choice.condition.trim()) addError(errors, choicePath + '.condition', 'must be visible before selection');
        if (typeof choice.consequence !== 'string' || !choice.consequence.trim()) addError(errors, choicePath + '.consequence', 'must be visible before selection');
        if (choice.cost !== undefined) validateAmounts(choice.cost, choicePath + '.cost', errors);
        if (typeof choice.nextScene !== 'string' || (choice.nextScene !== 'end' && !definition.scenes[choice.nextScene])) {
          addError(errors, choicePath + '.nextScene', 'must target an existing scene or end');
        }
        if (choice.requires !== undefined) {
          if (!isObject(choice.requires)) addError(errors, choicePath + '.requires', 'must be an object');
          ['flags', 'unlocks'].forEach(function (field) {
            if (choice.requires && choice.requires[field] !== undefined &&
                (!Array.isArray(choice.requires[field]) || choice.requires[field].some(function (id) { return !validId(id); }))) {
              addError(errors, choicePath + '.requires.' + field, 'must contain kebab-case ids');
            }
          });
        }
        validateEffects(choice.effects, choicePath + '.effects', errors);
      });
    });

    while (queue.length) {
      var current = queue.shift();
      Object.keys((definition.scenes[current] && definition.scenes[current].choices) || {}).forEach(function (choiceId) {
        var target = definition.scenes[current].choices[choiceId].nextScene;
        if (target !== 'end' && definition.scenes[target] && !reachable[target]) {
          reachable[target] = true;
          queue.push(target);
        }
      });
    }
    sceneIds.forEach(function (sceneId) {
      if (!reachable[sceneId]) addError(errors, base + '.scenes.' + sceneId, 'must be connected to start');
      if (!canReachEnd(sceneId, definition.scenes, {}, {})) addError(errors, base + '.scenes.' + sceneId, 'must have a deterministic route to end');
    });
    validateEffects(definition.completionEffects, base + '.completionEffects', errors);
    return errors;
  }

  var DEFINITIONS = [
    {
      id: 'lantern-house', landmarkId: 'lantern-house', title: 'Lantern House',
      type: 'safe-refuge', progression: 'early', oneShot: true, repeatable: false, requires: [],
      scenes: {
        start: {
          character: 'lamplighter', image: PORTRAITS.lamplighter,
          text: [
            'the lamplighter keeps one house brighter than prudence allows.',
            'i ask whether the light is safe. she says safety is only danger with a chair.'
          ],
          choices: {
            'step-inside': {
              text: 'step inside the lantern line', condition: 'the threshold is open',
              consequence: 'establish this house as a safe return point', nextScene: 'hearth'
            }
          }
        },
        hearth: {
          character: 'lamplighter', image: PORTRAITS.lamplighter,
          text: [
            'a kettle complains over a blue flame. it has seniority here.',
            'behind us, the road remembers where to bring the living.'
          ],
          choices: {
            'mark-the-road': {
              text: 'mark the road home', condition: 'the lantern still burns',
              consequence: 'persist Lantern House and reveal the Abandoned Loom', nextScene: 'end',
              effects: { flags: ['lantern-house-found'], unlocks: ['abandoned-loom'], safeReturnPoint: 'lantern-house' }
            }
          }
        }
      }
    },
    {
      id: 'abandoned-loom', landmarkId: 'abandoned-loom', title: 'Abandoned Loom',
      type: 'resource', progression: 'early', oneShot: false, repeatable: true, cooldownMs: 300000,
      resetScene: 'start', requires: ['lantern-house'],
      scenes: {
        start: {
          character: 'silversmith', image: PORTRAITS.silversmith,
          text: [
            'the silversmith finds a loom working without hands.',
            'its shuttle crosses the dark like a small, industrious coffin.'
          ],
          choices: {
            'follow-the-thread': {
              text: 'follow the loose thread', condition: 'the floor still bears weight',
              consequence: 'search the weaving room for salvage', nextScene: 'weaving-room'
            }
          }
        },
        'weaving-room': {
          character: 'silversmith', image: PORTRAITS.silversmith,
          text: [
            'cloth hangs from the beams in pale tongues.',
            'the useful bolts are trapped beneath a machine that dislikes charity.'
          ],
          choices: {
            'oil-the-gears': {
              text: 'oil the gears', cost: { wine: 1 }, condition: 'requires 1 wine',
              consequence: 'recover 4 cloth without waking the whole machine', nextScene: 'last-shuttle',
              effects: { reward: { cloth: 4 } }
            },
            'cut-one-bolt': {
              text: 'cut one reachable bolt', condition: 'a knife and modest expectations are enough',
              consequence: 'recover 1 cloth and leave the gears sulking', nextScene: 'last-shuttle',
              effects: { reward: { cloth: 1 } }
            },
            'read-the-pattern': {
              text: 'read the woven warning', condition: 'no resource cost; the pattern is already complete',
              consequence: 'follow its warning to the last shuttle without taking cloth', nextScene: 'last-shuttle'
            }
          }
        },
        'last-shuttle': {
          text: [
            'the shuttle stops when i touch the door.',
            'even machines know when a guest has taken enough.'
          ],
          choices: {
            'leave-it-resting': {
              text: 'leave the loom resting', condition: 'the exit remains clear',
              consequence: 'record the route and begin a five-minute reset', nextScene: 'end',
              effects: { flags: ['loom-route-known'], unlocks: ['old-checkpoint'] }
            }
          }
        }
      }
    },
    {
      id: 'old-checkpoint', landmarkId: 'old-checkpoint', title: 'Old Checkpoint',
      type: 'hostile', progression: 'mid', oneShot: true, repeatable: false, requires: ['abandoned-loom'],
      scenes: {
        start: {
          character: 'stranger', image: PORTRAITS.stranger,
          text: [
            'the old checkpoint has new teeth and the stranger counts every one.',
            'someone painted STOP on the barricade. the dead remain excellent at instructions.'
          ],
          choices: {
            'approach-barricade': {
              text: 'approach the barricade', condition: 'the road behind remains open',
              consequence: 'face the keeper of the crossing', nextScene: 'barricade'
            }
          }
        },
        barricade: {
          character: 'stranger', image: PORTRAITS.stranger,
          text: [
            'a masked keeper asks for cloth to bind wounds that are not hers.',
            'the stranger watches her hands. i watch the rifle learning our names.'
          ],
          choices: {
            'pay-bandages': {
              text: 'offer bandages', cost: { cloth: 2 }, condition: 'requires 2 cloth',
              consequence: 'open the road without blood and gain 1 charm', nextScene: 'open-road',
              effects: { reward: { charm: 1 }, flags: ['checkpoint-spared'] }
            },
            'break-chain': {
              text: 'break the rusted chain', condition: 'no resource cost; hostility is certain',
              consequence: 'force the crossing and recover no favour', nextScene: 'open-road',
              effects: { flags: ['checkpoint-forced'] }
            }
          }
        },
        'open-road': {
          text: [
            'the barrier rises with the dignity of a bad tooth.',
            'beyond it, market lamps blink as if they saw nothing.'
          ],
          choices: {
            'take-the-east-road': {
              text: 'take the east road', condition: 'the checkpoint is open',
              consequence: 'persist the opened route and reveal the Night Market', nextScene: 'end',
              effects: { flags: ['checkpoint-open'], unlocks: ['night-market'] }
            }
          }
        }
      }
    },
    {
      id: 'night-market', landmarkId: 'night-market', title: 'Night Market',
      type: 'social', progression: 'mid', oneShot: true, repeatable: false, requires: ['old-checkpoint'],
      scenes: {
        start: {
          character: 'hostess', image: PORTRAITS.hostess,
          text: [
            'the hostess knows every stall by the lie painted above it.',
            'here, prices are honest only because the goods are not.'
          ],
          choices: {
            'enter-the-aisle': {
              text: 'enter the narrow aisle', condition: 'the checkpoint route is open',
              consequence: 'meet the patron who trades in hospital rumours', nextScene: 'patrons-stall'
            }
          }
        },
        'patrons-stall': {
          character: 'patron', image: PORTRAITS.patron,
          text: [
            'the patron sells maps folded small enough to hide inside apologies.',
            'one marks a hospital where the windows were bricked from within.'
          ],
          choices: {
            'buy-the-map': {
              text: 'buy the hospital map', cost: { coin: 3 }, condition: 'requires 3 coin',
              consequence: 'gain the direct route and 1 charm', nextScene: 'closing-bells',
              effects: { reward: { charm: 1 }, flags: ['hospital-map-bought'] }
            },
            'trade-a-secret': {
              text: 'trade a district secret', cost: { charm: 2 }, condition: 'requires 2 charm',
              consequence: 'gain the route and 2 cloth', nextScene: 'closing-bells',
              effects: { reward: { cloth: 2 }, flags: ['hospital-map-bartered'] }
            },
            'listen-from-rain': {
              text: 'listen from beneath the awning', condition: 'patience has no resource cost',
              consequence: 'learn the route but receive no goods', nextScene: 'closing-bells'
            }
          }
        },
        'closing-bells': {
          character: 'hostess', image: PORTRAITS.hostess,
          text: [
            'three bells close the market. a fourth rings for debts with legs.',
            'the hostess leads me out before anyone decides which kind i am.'
          ],
          choices: {
            'keep-the-map-dry': {
              text: 'keep the map dry', condition: 'the northern road is legible',
              consequence: 'persist the hospital route', nextScene: 'end',
              effects: { flags: ['night-market-contact'], unlocks: ['quiet-hospital'] }
            }
          }
        }
      }
    },
    {
      id: 'quiet-hospital', landmarkId: 'quiet-hospital', title: 'Quiet Hospital',
      type: 'lore', progression: 'late', oneShot: true, repeatable: false, requires: ['night-market'],
      scenes: {
        start: {
          character: 'apothecary', image: PORTRAITS.apothecary,
          text: [
            'the apothecary calls the hospital quiet. the building corrects her with a cough.',
            'inside, every bed is made and none of them look forgiving.'
          ],
          choices: {
            'open-the-ward': {
              text: 'open the sealed ward', condition: 'the market map names this door',
              consequence: 'search for the source of the sickness records', nextScene: 'sealed-ward'
            }
          }
        },
        'sealed-ward': {
          character: 'widow', image: PORTRAITS.widow,
          text: [
            'the widow reads the admission ledger without moving her lips.',
            'every patient came from our district. every discharge points toward the red gate.'
          ],
          choices: {
            'unseal-the-ledger': {
              text: 'unseal the final ledger', cost: { charm: 1 }, condition: 'requires 1 charm',
              consequence: 'preserve the named testimony and recover 1 wine', nextScene: 'cold-archive',
              effects: { reward: { wine: 1 }, flags: ['hospital-testimony-preserved'] }
            },
            'read-the-impressions': {
              text: 'read the impressions beneath the ink', condition: 'no resource cost; some names remain lost',
              consequence: 'recover the route without the named testimony', nextScene: 'cold-archive'
            }
          }
        },
        'cold-archive': {
          character: 'apothecary', image: PORTRAITS.apothecary,
          text: [
            'the archive says the sickness was cultivated, then called weather.',
            'the apothecary laughs once. it is cheaper than screaming and lasts longer.'
          ],
          choices: {
            'carry-the-truth': {
              text: 'carry the truth to the gate', condition: 'the archive route is complete',
              consequence: 'persist the sickness revelation and reveal the Red Gate', nextScene: 'end',
              effects: { flags: ['sickness-revealed'], unlocks: ['red-gate'] }
            }
          }
        }
      }
    },
    {
      id: 'red-gate', landmarkId: 'red-gate', title: 'The Red Gate',
      type: 'final-gate', progression: 'late', oneShot: true, repeatable: false, requires: ['quiet-hospital'],
      scenes: {
        start: {
          character: 'lamplighter', image: PORTRAITS.lamplighter,
          text: [
            'the red gate stands where the hospital map runs out of courage.',
            'the lamplighter raises her flame. the paint drinks it without gratitude.'
          ],
          choices: {
            'read-the-inscription': {
              text: 'read the iron inscription', condition: 'the sickness revelation led here',
              consequence: 'identify the locks guarding the Final Arc', nextScene: 'three-locks'
            }
          }
        },
        'three-locks': {
          character: 'stranger', image: PORTRAITS.stranger,
          text: [
            'three locks wait beneath one keyhole. bureaucracy survived after all.',
            'the stranger names three roads behind the gate and promises none are kind.'
          ],
          choices: {
            'name-the-roads': {
              text: 'name the three roads', condition: 'the hospital truth is persisted',
              consequence: 'record the three independent Final Arc branches', nextScene: 'threshold'
            }
          }
        },
        threshold: {
          text: [
            'the gate opens only a handspan, enough for cold air and worse intentions.',
            'i mark the threshold. tomorrow can object when it arrives.'
          ],
          choices: {
            'mark-the-threshold': {
              text: 'mark the threshold', condition: 'all approach revelations are complete',
              consequence: 'persist access to the Final Arc introduction', nextScene: 'end',
              effects: { flags: ['red-gate-reached'], unlocks: ['final-arc-introduction'] }
            }
          }
        }
      }
    }
  ];

  function createRegistry(definitions) {
    var ordered = Array.isArray(definitions) ? definitions.slice() : [];
    var byId = {};
    ordered.forEach(function (definition) {
      if (definition && validId(definition.id) && !byId[definition.id]) byId[definition.id] = definition;
    });
    return {
      all: function () { return clone(ordered); },
      get: function (id) { return byId[id] ? clone(byId[id]) : null; },
      has: function (id) { return !!byId[id]; },
      validate: function (definition, options) { return validateDefinition(definition, options); },
      validateAll: function (options) {
        var errors = [];
        var seen = {};
        ordered.forEach(function (definition) {
          var id = definition && definition.id;
          if (id && seen[id]) addError(errors, 'setpiece.' + id, 'duplicate id');
          if (id) seen[id] = true;
          errors = errors.concat(validateDefinition(definition, options));
        });
        var actual = Object.keys(seen).sort();
        var expected = Object.keys(EXPECTED_LANDMARKS).sort();
        if (actual.join(',') !== expected.join(',')) {
          addError(errors, 'setpieces', 'must define exactly the six documented landmarks');
        }
        ordered.forEach(function (definition) {
          if (!definition || !Array.isArray(definition.requires)) return;
          definition.requires.forEach(function (required) {
            if (!seen[required]) addError(errors, 'setpiece.' + definition.id + '.requires', 'unknown setpiece "' + required + '"');
          });
        });
        return errors;
      }
    };
  }

  var Registry = createRegistry(DEFINITIONS);

  function createInitialState(stores) {
    var initialStores = {};
    Object.keys(RESOURCE_IDS).forEach(function (resource) {
      var value = stores && stores[resource];
      initialStores[resource] = Number.isInteger(value) && value >= 0 ? value : 0;
    });
    return {
      stores: initialStores,
      setpieces: {
        completed: {}, completedAt: {}, completions: {}, flags: {}, unlocks: {}, cooldowns: {},
        safeReturnPoint: null, active: null
      }
    };
  }

  function prepareState(state) {
    var next = clone(state || {});
    if (!isObject(next.stores)) next.stores = {};
    Object.keys(RESOURCE_IDS).forEach(function (resource) {
      if (!Number.isInteger(next.stores[resource]) || next.stores[resource] < 0) next.stores[resource] = 0;
    });
    if (!isObject(next.setpieces)) next.setpieces = {};
    ['completed', 'completedAt', 'completions', 'flags', 'unlocks', 'cooldowns'].forEach(function (field) {
      if (!isObject(next.setpieces[field])) next.setpieces[field] = {};
    });
    if (!own(next.setpieces, 'safeReturnPoint')) next.setpieces.safeReturnPoint = null;
    if (!own(next.setpieces, 'active')) next.setpieces.active = null;
    return next;
  }

  function unchanged(state, reason, details) {
    var result = { ok: false, reason: reason, state: clone(state) };
    Object.keys(details || {}).forEach(function (key) { result[key] = clone(details[key]); });
    return result;
  }

  function validNow(now) {
    return Number.isInteger(now) && now >= 0;
  }

  function completionCount(state, id) {
    var setpieces = state && state.setpieces;
    var completion = setpieces && setpieces.completions && setpieces.completions[id];
    if (completion && Number.isInteger(completion.count) && completion.count > 0) return completion.count;
    return setpieces && setpieces.completed && setpieces.completed[id] === true ? 1 : 0;
  }

  function missingPrerequisites(state, definition) {
    return definition.requires.filter(function (required) { return completionCount(state, required) === 0; });
  }

  function choiceEligibility(state, choice) {
    var missingResources = {};
    Object.keys(choice.cost || {}).forEach(function (resource) {
      var available = state && state.stores && Number.isInteger(state.stores[resource]) ? state.stores[resource] : 0;
      if (available < choice.cost[resource]) missingResources[resource] = choice.cost[resource] - available;
    });
    var missingFlags = ((choice.requires && choice.requires.flags) || []).filter(function (flag) {
      return !(state && state.setpieces && state.setpieces.flags && state.setpieces.flags[flag] === true);
    });
    var missingUnlocks = ((choice.requires && choice.requires.unlocks) || []).filter(function (unlock) {
      return !(state && state.setpieces && state.setpieces.unlocks && state.setpieces.unlocks[unlock] === true);
    });
    var eligible = Object.keys(missingResources).length === 0 && missingFlags.length === 0 && missingUnlocks.length === 0;
    return {
      eligible: eligible,
      reason: eligible ? null : Object.keys(missingResources).length ? 'insufficient-resource' : 'condition-not-met',
      missingResources: missingResources,
      missingFlags: missingFlags,
      missingUnlocks: missingUnlocks
    };
  }

  function presentScene(state, setpieceId, sceneId) {
    var definition = Registry.get(setpieceId);
    var scene = definition && definition.scenes[sceneId];
    if (!scene) return null;
    var presented = clone(scene);
    Object.keys(presented.choices).forEach(function (choiceId) {
      var eligibility = choiceEligibility(state, presented.choices[choiceId]);
      presented.choices[choiceId].eligible = eligibility.eligible;
      presented.choices[choiceId].unavailableReason = eligibility.reason;
      presented.choices[choiceId].missingResources = eligibility.missingResources;
      presented.choices[choiceId].missingFlags = eligibility.missingFlags;
      presented.choices[choiceId].missingUnlocks = eligibility.missingUnlocks;
    });
    return presented;
  }

  function applyEffects(state, effects) {
    if (!effects) return;
    Object.keys(effects.reward || {}).forEach(function (resource) {
      state.stores[resource] += effects.reward[resource];
    });
    (effects.flags || []).forEach(function (flag) { state.setpieces.flags[flag] = true; });
    (effects.unlocks || []).forEach(function (unlock) { state.setpieces.unlocks[unlock] = true; });
    if (effects.safeReturnPoint) state.setpieces.safeReturnPoint = effects.safeReturnPoint;
  }

  function completePrepared(state, definition, now) {
    var previous = state.setpieces.completions[definition.id];
    var count = previous && Number.isInteger(previous.count) && previous.count >= 0 ? previous.count + 1 : 1;
    state.setpieces.completions[definition.id] = { count: count, lastCompletedAt: now };
    state.setpieces.completedAt[definition.id] = now;
    if (definition.oneShot) state.setpieces.completed[definition.id] = true;
    if (definition.repeatable) state.setpieces.cooldowns[definition.id] = now + definition.cooldownMs;
    applyEffects(state, definition.completionEffects);
    state.setpieces.active = null;
    return {
      ok: true,
      outcome: definition.oneShot ? 'cleared' : 'cooldown',
      replay: false,
      returnToWorld: true,
      persistedBeforeReturn: true,
      cooldownUntil: definition.repeatable ? state.setpieces.cooldowns[definition.id] : null,
      completion: clone(state.setpieces.completions[definition.id]),
      state: state
    };
  }

  function enter(state, landmarkId, now) {
    if (!validNow(now)) return unchanged(state, 'invalid-timestamp');
    var definition = Registry.get(landmarkId);
    if (!definition) return unchanged(state, 'unknown-landmark');
    if (state && state.setpieces && state.setpieces.active) return unchanged(state, 'setpiece-already-active');
    if (definition.oneShot && state && state.setpieces && state.setpieces.completed && state.setpieces.completed[definition.id] === true) {
      return {
        ok: true, outcome: 'cleared', replay: false, returnToWorld: true,
        persistedBeforeReturn: true, state: clone(state), setpieceId: definition.id, scene: null
      };
    }
    var missing = missingPrerequisites(state || {}, definition);
    if (missing.length) return unchanged(state, 'setpiece-prerequisites-missing', { missing: missing });
    var cooldownUntil = state && state.setpieces && state.setpieces.cooldowns && state.setpieces.cooldowns[definition.id];
    if (definition.repeatable && Number.isInteger(cooldownUntil) && cooldownUntil > now) {
      return unchanged(state, 'setpiece-cooldown-active', { cooldownUntil: cooldownUntil });
    }
    var next = prepareState(state);
    if (definition.repeatable && own(next.setpieces.cooldowns, definition.id)) delete next.setpieces.cooldowns[definition.id];
    next.setpieces.active = { setpieceId: definition.id, landmarkId: landmarkId, sceneId: definition.resetScene || 'start' };
    return {
      ok: true, outcome: 'setpiece-offered', replay: completionCount(next, definition.id) > 0,
      setpieceId: definition.id, state: next,
      scene: presentScene(next, definition.id, next.setpieces.active.sceneId)
    };
  }

  function choose(state, choiceId, now) {
    if (!validNow(now)) return unchanged(state, 'invalid-timestamp');
    var active = state && state.setpieces && state.setpieces.active;
    if (!active || !validId(active.setpieceId) || !validId(active.sceneId)) return unchanged(state, 'no-active-setpiece');
    var definition = Registry.get(active.setpieceId);
    var cooldowns = state && state.setpieces && state.setpieces.cooldowns;
    var cooldownUntil = cooldowns && cooldowns[active.setpieceId];
    if (definition && definition.repeatable && isObject(cooldowns) && own(cooldowns, active.setpieceId)) {
      return unchanged(state, 'setpiece-cooldown-active', { cooldownUntil: cooldownUntil });
    }
    var scene = definition && definition.scenes[active.sceneId];
    var choice = scene && scene.choices && scene.choices[choiceId];
    if (!choice) return unchanged(state, 'unknown-choice');
    var eligibility = choiceEligibility(state, choice);
    if (!eligibility.eligible) {
      return unchanged(state, eligibility.reason, {
        scene: presentScene(state, definition.id, active.sceneId),
        missingResources: eligibility.missingResources,
        missingFlags: eligibility.missingFlags,
        missingUnlocks: eligibility.missingUnlocks
      });
    }
    var next = prepareState(state);
    Object.keys(choice.cost || {}).forEach(function (resource) { next.stores[resource] -= choice.cost[resource]; });
    applyEffects(next, choice.effects);
    if (choice.nextScene === 'end') return completePrepared(next, definition, now);
    next.setpieces.active.sceneId = choice.nextScene;
    return {
      ok: true, outcome: 'scene-advanced', replay: completionCount(next, definition.id) > 0,
      setpieceId: definition.id, state: next,
      scene: presentScene(next, definition.id, choice.nextScene)
    };
  }

  function complete(state, setpieceId, now) {
    if (!validNow(now)) return unchanged(state, 'invalid-timestamp');
    var active = state && state.setpieces && state.setpieces.active;
    if (!active || active.setpieceId !== setpieceId) return unchanged(state, 'setpiece-not-active');
    var definition = Registry.get(setpieceId);
    if (!definition) return unchanged(state, 'unknown-setpiece');
    return completePrepared(prepareState(state), definition, now);
  }

  function createService(initialState, options) {
    var current = prepareState(initialState || createInitialState());
    var clock = options && typeof options.now === 'function' ? options.now : function () { return 0; };
    function execute(operation) {
      var result = operation();
      if (result && result.state) current = clone(result.state);
      return result;
    }
    return {
      getState: function () { return clone(current); },
      enter: function (landmarkId, now) { return execute(function () { return enter(current, landmarkId, now === undefined ? clock() : now); }); },
      choose: function (choiceId, now) { return execute(function () { return choose(current, choiceId, now === undefined ? clock() : now); }); },
      complete: function (setpieceId, now) { return execute(function () { return complete(current, setpieceId, now === undefined ? clock() : now); }); }
    };
  }

  function hasCompletionEvidence(setpieces, id) {
    return completionCount({ setpieces: setpieces }, id) > 0;
  }
  function validateProgressionProvenance(setpieces) {
    var errors = [];
    if (!isObject(setpieces)) return ['setpieces provenance must be an object'];
    var completed = isObject(setpieces.completed) ? setpieces.completed : {};
    var completions = isObject(setpieces.completions) ? setpieces.completions : {};
    var flags = isObject(setpieces.flags) ? setpieces.flags : {};
    var unlocks = isObject(setpieces.unlocks) ? setpieces.unlocks : {};
    if (!isObject(setpieces.completed)) errors.push('setpieces.completed must be an object');
    if (!isObject(setpieces.completions)) errors.push('setpieces.completions must be an object');
    if (!isObject(setpieces.flags)) errors.push('setpieces.flags must be an object');
    if (!isObject(setpieces.unlocks)) errors.push('setpieces.unlocks must be an object');
    var quietHospitalComplete = hasCompletionEvidence({
      completed: completed, completions: completions
    }, 'quiet-hospital');
    var redGateComplete = hasCompletionEvidence({
      completed: completed, completions: completions
    }, 'red-gate');

    if (flags['sickness-revealed'] === true && !quietHospitalComplete) {
      errors.push('sickness-revealed requires quiet-hospital completion');
    }
    if (unlocks['red-gate'] === true) {
      if (!quietHospitalComplete) errors.push('unlock red-gate requires quiet-hospital completion');
      if (flags['sickness-revealed'] !== true) {
        errors.push('unlock red-gate requires sickness-revealed');
      }
    }
    if (redGateComplete) {
      if (!quietHospitalComplete || flags['sickness-revealed'] !== true ||
          unlocks['red-gate'] !== true) {
        errors.push('red-gate completion requires Quiet Hospital provenance');
      }
      if (flags['red-gate-reached'] !== true) {
        errors.push('red-gate completion requires red-gate-reached');
      }
      if (unlocks['final-arc-introduction'] !== true) {
        errors.push('red-gate completion requires final-arc-introduction');
      }
    }
    if (flags['red-gate-reached'] === true) {
      if (!redGateComplete) errors.push('red-gate-reached requires red-gate completion');
      if (unlocks['final-arc-introduction'] !== true) {
        errors.push('red-gate-reached requires final-arc-introduction');
      }
    }
    if (unlocks['final-arc-introduction'] === true) {
      if (!redGateComplete) errors.push('final-arc-introduction requires red-gate completion');
      if (flags['red-gate-reached'] !== true) {
        errors.push('final-arc-introduction requires red-gate-reached');
      }
    }
    return errors;
  }

  var quietHospitalDefinition = DEFINITIONS.filter(function (definition) {
    return definition.id === 'quiet-hospital';
  })[0];
  var redGateDefinition = DEFINITIONS.filter(function (definition) {
    return definition.id === 'red-gate';
  })[0];
  quietHospitalDefinition.completionEffects = {
    flags: ['sickness-revealed'], unlocks: ['red-gate']
  };
  redGateDefinition.completionEffects = {
    flags: ['red-gate-reached'], unlocks: ['final-arc-introduction']
  };

  var missingDefinitionPrerequisites = missingPrerequisites;
  missingPrerequisites = function (state, definition) {
    var missing = missingDefinitionPrerequisites(state, definition);
    if (definition && definition.id === 'red-gate') {
      var setpieces = state && state.setpieces || {};
      if (!(setpieces.flags && setpieces.flags['sickness-revealed'] === true)) {
        missing.push('flag:sickness-revealed');
      }
      if (!(setpieces.unlocks && setpieces.unlocks['red-gate'] === true)) {
        missing.push('unlock:red-gate');
      }
    }
    return missing;
  };

  var completeWithEffects = completePrepared;
  completePrepared = function (state, definition, now) {
    var source = clone(state);
    var missing = definition && definition.id === 'red-gate'
      ? missingPrerequisites(source, definition) : [];
    if (missing.length) {
      return unchanged(state, 'setpiece-prerequisites-missing', { missing: missing });
    }
    var result = completeWithEffects(source, definition, now);
    if (!result.ok) return result;
    var provenanceErrors = validateProgressionProvenance(result.state.setpieces);
    if (provenanceErrors.length) {
      return unchanged(state, 'setpiece-provenance-invalid', { errors: provenanceErrors });
    }
    return result;
  };

  return {
    Schema: clone(SCHEMA),
    SetpieceSchema: clone(SCHEMA),
    Resources: clone(RESOURCE_IDS),
    Portraits: clone(PORTRAITS),
    Definitions: Registry.all(),
    Registry: Registry,
    SetpieceRegistry: Registry,
    getDefinition: function (id) { return Registry.get(id); },
    allDefinitions: function () { return Registry.all(); },
    createRegistry: createRegistry,
    validateDefinition: validateDefinition,
    validateAll: function (options) { return Registry.validateAll(options); },
    validateProgressionProvenance: validateProgressionProvenance,
    createInitialState: createInitialState,
    presentScene: presentScene,
    enter: enter,
    choose: choose,
    complete: complete,
    createService: createService
  };
}));
