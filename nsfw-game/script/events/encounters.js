(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.EncounterService = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var Scopes = ['world', 'landmark'];
  var Biomes = ['outskirts', 'ruins', 'market', 'hospital', 'gate'];
  var TriggerDocumentation = {
    'accepted-hazard-move': {
      id: 'accepted-hazard-move',
      event: 'movement',
      scopes: ['world'],
      description: 'After an accepted World movement onto a hazard tile while the Expedition is active.',
      eligibility: ['trigger.accepted is true', 'trigger.hazard is true', 'expedition.status is active']
    },
    'accepted-hostile-landmark': {
      id: 'accepted-hostile-landmark',
      event: 'landmark-entered',
      scopes: ['landmark'],
      description: 'After an accepted entry into a hostile landmark while the Expedition is active.',
      eligibility: ['trigger.accepted is true', 'trigger.landmarkType is hostile', 'expedition.status is active']
    }
  };
  var TierDocumentation = [
    { tier: 1, label: 'street', threatRange: { min: 2, max: 2 }, rewardRange: { min: 1, max: 3 } },
    { tier: 2, label: 'district', threatRange: { min: 5, max: 5 }, rewardRange: { min: 4, max: 7 } },
    { tier: 3, label: 'red-gate', threatRange: { min: 9, max: 9 }, rewardRange: { min: 8, max: 12 } }
  ];

  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }
  function isRecord(value) {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    if (Object.prototype.toString.call(value) !== '[object Object]') return false;
    var prototype = Object.getPrototypeOf(value);
    if (prototype === null || prototype === Object.prototype) return true;
    return Object.prototype.hasOwnProperty.call(prototype, 'constructor') &&
      prototype.constructor && prototype.constructor.name === 'Object';
  }
  function nonNegativeInteger(value, fallback) {
    return Number.isInteger(value) && value >= 0 ? value : fallback;
  }
  function canonicalText(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
  }
  function hash(text) {
    var value = 2166136261;
    for (var index = 0; index < text.length; index++) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 16777619);
    }
    return value >>> 0;
  }
  function deterministicRoll(key) {
    return hash(key) / 4294967296;
  }
  function cost(resource, quantity) {
    return { resource: resource, quantity: quantity, display: quantity + ' ' + resource };
  }
  function combatDefinition(id, title, tier, threat, rewardRange) {
    return {
      id: id + '-combat',
      enemy: {
        id: id,
        name: title,
        maxHealth: 5 + tier * 5,
        attack: { min: tier, max: tier + 2 },
        mitigation: tier - 1
      },
      player: {
        initialHealth: 'expedition.health',
        actions: [
          { id: 'strike', label: 'Strike', cooldownMs: 800 },
          { id: 'guard', label: 'Guard', cooldownMs: 1200 },
          { id: 'use-supply', label: 'Use supply', cooldownMs: 1500 }
        ],
        initialCooldowns: { strike: 0, guard: 0, 'use-supply': 0 }
      },
      victory: {
        rewardRange: clone(rewardRange),
        summary: 'Award the encounter reward once and return control to the World.'
      },
      defeat: {
        service: 'ExpeditionService.defeat',
        consequence: 'expedition-cargo-lost',
        summary: 'Set health to zero, lose expedition cargo, and return to the safe return point.'
      },
      threat: threat
    };
  }
  function resolutions(tier, socialResource, socialQuantity, flightChance) {
    return [
      {
        id: 'fight',
        type: 'fight',
        label: 'Fight',
        eligibility: {
          description: 'Available to an active Expedition with health above zero.',
          rules: [
            { kind: 'expedition-status', equals: 'active' },
            { kind: 'health-at-least', value: 1 }
          ]
        },
        costs: [],
        consequence: {
          summary: 'Start the documented combat definition; victory grants its reward and defeat loses expedition cargo.',
          success: 'combat-victory-reward',
          failure: 'expedition-defeat'
        }
      },
      {
        id: 'flight',
        type: 'flight',
        label: 'Flee',
        eligibility: {
          description: 'Available to an active, living Expedition that is not restrained.',
          rules: [
            { kind: 'expedition-status', equals: 'active' },
            { kind: 'health-at-least', value: 1 },
            { kind: 'status-absent', value: 'restrained' }
          ]
        },
        costs: [],
        probability: {
          success: flightChance,
          rule: 'Compare a deterministic seed/encounter/counter roll with success; no global random state is used.',
          rollKey: 'seed|encounter.id|counter|flight'
        },
        consequence: {
          summary: 'Success ends the encounter without rewards; failure leaves the Expedition exposed to combat.',
          success: 'escaped-no-reward',
          failure: 'combat-required'
        }
      },
      {
        id: 'social',
        type: 'social',
        label: tier === 1 ? 'Offer terms' : tier === 2 ? 'Pay for passage' : 'Invoke the compact',
        eligibility: {
          description: 'Available when the active Expedition carries the displayed resource cost.',
          rules: [
            { kind: 'expedition-status', equals: 'active' },
            { kind: 'health-at-least', value: 1 },
            { kind: 'inventory-at-least', resource: socialResource, quantity: socialQuantity }
          ]
        },
        costs: [cost(socialResource, socialQuantity)],
        consequence: {
          summary: 'Pay the displayed cost, avoid combat, and receive no combat reward.',
          success: 'peaceful-passage-no-reward',
          failure: 'unavailable-no-effect'
        }
      }
    ];
  }
  function encounter(id, title, tier, scopes, biomes, triggers, socialResource, socialQuantity, flightChance) {
    var tierInfo = TierDocumentation[tier - 1];
    var threat = tierInfo.threatRange.min;
    var rewardRange = clone(tierInfo.rewardRange);
    return {
      id: id,
      title: title,
      tier: tier,
      scopes: scopes.slice(),
      biomes: biomes.slice(),
      triggers: triggers.slice(),
      threat: { value: threat, label: tierInfo.label },
      rewardRange: rewardRange,
      resolutions: resolutions(tier, socialResource, socialQuantity, flightChance),
      combat: combatDefinition(id, title, tier, threat, rewardRange)
    };
  }

  var Catalog = [
    encounter('silk-road-cutters', 'Silk-road cutters', 1, ['world'],
      ['outskirts', 'ruins'], ['accepted-hazard-move'], 'coin', 1, 0.78),
    encounter('lost-mask-circle', 'The lost-mask circle', 1, ['world', 'landmark'],
      ['outskirts', 'market'], ['accepted-hazard-move', 'accepted-hostile-landmark'], 'charm', 1, 0.74),
    encounter('checkpoint-collectors', 'Checkpoint collectors', 2, ['world'],
      ['ruins', 'market', 'hospital'], ['accepted-hazard-move'], 'coin', 3, 0.62),
    encounter('velvet-ward-patrol', 'Velvet Ward patrol', 2, ['world', 'landmark'],
      ['ruins', 'hospital'], ['accepted-hazard-move', 'accepted-hostile-landmark'], 'cloth', 2, 0.58),
    encounter('gatehouse-enforcers', 'Gatehouse enforcers', 3, ['world'],
      ['hospital', 'gate'], ['accepted-hazard-move'], 'coin', 6, 0.44),
    encounter('red-compact-envoys', 'Envoys of the Red Compact', 3, ['world', 'landmark'],
      ['hospital', 'gate'], ['accepted-hazard-move', 'accepted-hostile-landmark'], 'charm', 4, 0.40)
  ];

  function normalizeContext(candidate) {
    var source = isRecord(candidate) ? candidate : {};
    var sourceTrigger = isRecord(source.trigger) ? source.trigger : {};
    var sourceExpedition = isRecord(source.expedition) ? source.expedition : {};
    var event = canonicalText(sourceTrigger.event || sourceTrigger.type);
    var triggerId = canonicalText(sourceTrigger.id);
    if (!triggerId && event === 'movement') triggerId = 'accepted-hazard-move';
    if (!triggerId && event === 'landmark-entered') triggerId = 'accepted-hostile-landmark';
    var seedTypeValid = typeof source.seed === 'string' ||
      (typeof source.seed === 'number' && Number.isFinite(source.seed) && Number.isInteger(source.seed)) ||
      typeof source.seed === 'bigint';
    return {
      seed: seedTypeValid ? String(source.seed) : '',
      scope: canonicalText(source.scope),
      tier: Number.isInteger(source.tier) ? source.tier : null,
      biome: canonicalText(source.biome),
      counter: nonNegativeInteger(source.counter, null),
      trigger: {
        id: triggerId,
        event: event,
        accepted: sourceTrigger.accepted === true,
        hazard: sourceTrigger.hazard === true,
        landmarkType: canonicalText(sourceTrigger.landmarkType)
      },
      expedition: {
        status: canonicalText(sourceExpedition.status),
        health: nonNegativeInteger(sourceExpedition.health, 0),
        inventory: isRecord(sourceExpedition.inventory) ? clone(sourceExpedition.inventory) : {},
        statusEffects: Array.isArray(sourceExpedition.statusEffects) ? sourceExpedition.statusEffects.slice() : []
      }
    };
  }
  function validateContext(candidate) {
    try {
      var context = normalizeContext(candidate);
      var errors = [];
      if (!context.seed || context.seed.length > 256) errors.push('seed must be non-empty text no longer than 256 characters');
      if (Scopes.indexOf(context.scope) < 0) errors.push('scope is unsupported');
      if ([1, 2, 3].indexOf(context.tier) < 0) errors.push('tier must be 1, 2, or 3');
      if (Biomes.indexOf(context.biome) < 0) errors.push('biome is unsupported');
      if (!Number.isInteger(context.counter) || context.counter < 0) errors.push('counter must be a non-negative integer');
      if (!TriggerDocumentation[context.trigger.id]) errors.push('trigger is undocumented');
      if (context.trigger.accepted !== true) errors.push('trigger must be accepted');
      if (context.expedition.status !== 'active') errors.push('expedition must be active');
      if (!Number.isInteger(context.expedition.health) || context.expedition.health <= 0) errors.push('expedition health must be positive');
      return errors;
    } catch (error) {
      return ['encounter context validation failed safely'];
    }
  }
  function normalizeEncounter(candidate) {
    var source = isRecord(candidate) ? clone(candidate) : {};
    source.scopes = Array.isArray(source.scopes) ? source.scopes.slice() : [];
    source.biomes = Array.isArray(source.biomes) ? source.biomes.slice() : [];
    source.triggers = Array.isArray(source.triggers) ? source.triggers.slice() : [];
    source.resolutions = Array.isArray(source.resolutions) ? source.resolutions.slice() : [];
    return source;
  }
  var ResolutionResources = { wine: true, coin: true, charm: true, cloth: true };
  function validateEligibility(eligibility) {
    var errors = [];
    if (!isRecord(eligibility) || typeof eligibility.description !== 'string' || !eligibility.description.trim()) {
      return ['resolution eligibility must be visible'];
    }
    if (!Array.isArray(eligibility.rules) || eligibility.rules.length === 0) {
      return ['resolution eligibility rules must be a non-empty array'];
    }
    eligibility.rules.forEach(function (rule) {
      if (!isRecord(rule) || ['expedition-status', 'health-at-least', 'status-absent', 'inventory-at-least'].indexOf(rule.kind) < 0) {
        errors.push('resolution eligibility rule is invalid');
        return;
      }
      if (rule.kind === 'expedition-status' && rule.equals !== 'active') {
        errors.push('expedition-status rule must require active');
      }
      if (rule.kind === 'health-at-least' && (!Number.isInteger(rule.value) || rule.value <= 0)) {
        errors.push('health-at-least rule must be a positive integer');
      }
      if (rule.kind === 'status-absent' && (typeof rule.value !== 'string' || !rule.value.trim())) {
        errors.push('status-absent rule must name a status');
      }
      if (rule.kind === 'inventory-at-least' && (!ResolutionResources[rule.resource] ||
          !Number.isInteger(rule.quantity) || rule.quantity <= 0)) {
        errors.push('inventory-at-least rule must require a known positive resource quantity');
      }
    });
    return errors;
  }
  function validateEncounter(candidate) {
    try {
      var definition = normalizeEncounter(candidate);
      var errors = [];
      if (typeof definition.id !== 'string' || !/^[a-z0-9-]+$/.test(definition.id)) errors.push('id must be a stable slug');
      if (typeof definition.title !== 'string' || !definition.title) errors.push('title must be visible text');
      if ([1, 2, 3].indexOf(definition.tier) < 0) errors.push('tier must be 1, 2, or 3');
      if (!definition.scopes.length || definition.scopes.some(function (scope) { return Scopes.indexOf(scope) < 0; })) errors.push('scopes must be documented');
      if (!definition.biomes.length || definition.biomes.some(function (biome) { return Biomes.indexOf(biome) < 0; })) errors.push('biomes must be documented');
      if (!definition.triggers.length || definition.triggers.some(function (id) { return !TriggerDocumentation[id]; })) errors.push('triggers must be documented');
      if (!isRecord(definition.threat) || !Number.isInteger(definition.threat.value) || definition.threat.value <= 0) errors.push('threat must be positive');
      if (!isRecord(definition.rewardRange) || !Number.isInteger(definition.rewardRange.min) ||
          !Number.isInteger(definition.rewardRange.max) || definition.rewardRange.min < 0 ||
          definition.rewardRange.max < definition.rewardRange.min) errors.push('rewardRange must be ordered non-negative integers');
      var types = {};
      definition.resolutions.forEach(function (resolution) {
        if (!isRecord(resolution) || ['fight', 'flight', 'social'].indexOf(resolution.type) < 0) {
          errors.push('resolution type is invalid');
          return;
        }
        types[resolution.type] = (types[resolution.type] || 0) + 1;
        errors = errors.concat(validateEligibility(resolution.eligibility));
        var costsValid = Array.isArray(resolution.costs) && !resolution.costs.some(function (entry) {
          return !isRecord(entry) || !ResolutionResources[entry.resource] ||
            !Number.isInteger(entry.quantity) || entry.quantity <= 0;
        });
        if (!costsValid) {
          errors.push('resolution costs must be visible and valid');
        } else {
          var eligibilityRules = isRecord(resolution.eligibility) && Array.isArray(resolution.eligibility.rules)
            ? resolution.eligibility.rules : [];
          var seenCostResources = {};
          resolution.costs.forEach(function (cost) {
            if (seenCostResources[cost.resource]) {
              errors.push('resolution costs must contain each resource at most once');
            }
            seenCostResources[cost.resource] = true;
            var matchesAffordabilityRule = eligibilityRules.some(function (rule) {
              return isRecord(rule) && rule.kind === 'inventory-at-least' &&
                rule.resource === cost.resource && rule.quantity === cost.quantity;
            });
            if (!matchesAffordabilityRule) {
              errors.push('every resolution cost must have an exact inventory-at-least eligibility rule');
            }
          });
        }
        if (!isRecord(resolution.consequence) || typeof resolution.consequence.summary !== 'string') errors.push('resolution consequence must be visible');
        if (resolution.type === 'flight' && (!isRecord(resolution.probability) ||
            typeof resolution.probability.success !== 'number' || resolution.probability.success < 0 ||
            resolution.probability.success > 1 || typeof resolution.probability.rule !== 'string')) {
          errors.push('flight probability must be documented');
        }
      });
      ['fight', 'flight', 'social'].forEach(function (type) {
        if (types[type] !== 1) errors.push('exactly one ' + type + ' resolution is required');
      });
      if (!isRecord(definition.combat) || !isRecord(definition.combat.enemy) ||
          !Number.isInteger(definition.combat.enemy.maxHealth) || definition.combat.enemy.maxHealth <= 0 ||
          !isRecord(definition.combat.player) || !Array.isArray(definition.combat.player.actions) ||
          !isRecord(definition.combat.player.initialCooldowns)) errors.push('combat integration data is invalid');
      return errors;
    } catch (error) {
      return ['encounter validation failed safely'];
    }
  }
  function validateCatalog(candidate) {
    try {
      if (!Array.isArray(candidate)) return ['catalog must be an array'];
      var errors = [];
      var ids = {};
      candidate.forEach(function (definition, index) {
        validateEncounter(definition).forEach(function (error) { errors.push('catalog[' + index + ']: ' + error); });
        if (definition && ids[definition.id]) errors.push('encounter ids must be unique');
        if (definition && typeof definition.id === 'string') ids[definition.id] = true;
      });
      var tiers = [1, 2, 3].map(function (tier) {
        return candidate.filter(function (definition) { return definition && definition.tier === tier; });
      });
      tiers.forEach(function (definitions, index) {
        if (!definitions.length) errors.push('tier ' + (index + 1) + ' must contain an encounter');
      });
      for (var tierIndex = 1; tierIndex < tiers.length; tierIndex++) {
        if (!tiers[tierIndex - 1].length || !tiers[tierIndex].length) continue;
        var previousThreat = Math.max.apply(null, tiers[tierIndex - 1].map(function (item) { return item.threat.value; }));
        var nextThreat = Math.min.apply(null, tiers[tierIndex].map(function (item) { return item.threat.value; }));
        var previousReward = Math.max.apply(null, tiers[tierIndex - 1].map(function (item) { return item.rewardRange.max; }));
        var nextReward = Math.min.apply(null, tiers[tierIndex].map(function (item) { return item.rewardRange.min; }));
        if (!(nextThreat > previousThreat)) errors.push('successive tiers must have higher threat');
        if (!(nextReward > previousReward)) errors.push('successive tiers must have higher reward ranges');
      }
      return errors;
    } catch (error) {
      return ['catalog validation failed safely'];
    }
  }
  function triggerEligibility(context) {
    var documentation = TriggerDocumentation[context.trigger.id];
    if (!documentation) return { ok: false, reason: 'trigger-ineligible' };
    if (context.trigger.accepted !== true) return { ok: false, reason: 'trigger-rejected' };
    if (context.expedition.status !== 'active' || context.expedition.health <= 0) return { ok: false, reason: 'expedition-not-active' };
    if (documentation.scopes.indexOf(context.scope) < 0 || documentation.event !== context.trigger.event) return { ok: false, reason: 'trigger-ineligible' };
    if (context.trigger.id === 'accepted-hazard-move' && context.trigger.hazard !== true) return { ok: false, reason: 'trigger-ineligible' };
    if (context.trigger.id === 'accepted-hostile-landmark' && context.trigger.landmarkType !== 'hostile') return { ok: false, reason: 'trigger-ineligible' };
    return { ok: true };
  }
  function eligibleDefinitions(context) {
    return Catalog.filter(function (definition) {
      return definition.tier === context.tier && definition.scopes.indexOf(context.scope) >= 0 &&
        definition.biomes.indexOf(context.biome) >= 0 && definition.triggers.indexOf(context.trigger.id) >= 0;
    });
  }
  function eligibleEncounters(candidate) {
    var context = normalizeContext(candidate);
    if (validateContext(candidate).length || !triggerEligibility(context).ok) return [];
    return clone(eligibleDefinitions(context));
  }
  function resolutionBlockers(resolution, expedition) {
    var blockers = [];
    var inventory = isRecord(expedition.inventory) ? expedition.inventory : {};
    var rules = resolution && resolution.eligibility && Array.isArray(resolution.eligibility.rules)
      ? resolution.eligibility.rules : [];
    rules.forEach(function (rule) {
      if (rule.kind === 'expedition-status' && expedition.status !== rule.equals) blockers.push('expedition-not-active');
      if (rule.kind === 'health-at-least' && nonNegativeInteger(expedition.health, 0) < rule.value) blockers.push('health-insufficient');
      if (rule.kind === 'status-absent' && Array.isArray(expedition.statusEffects) && expedition.statusEffects.indexOf(rule.value) >= 0) blockers.push('status-blocked:' + rule.value);
      if (rule.kind === 'inventory-at-least' && nonNegativeInteger(inventory[rule.resource], 0) < rule.quantity) blockers.push('missing-resource:' + rule.resource);
    });
    var costs = resolution && Array.isArray(resolution.costs) ? resolution.costs : [];
    var costTotals = {};
    costs.forEach(function (cost) {
      if (!isRecord(cost) || !ResolutionResources[cost.resource] ||
          !Number.isInteger(cost.quantity) || cost.quantity <= 0) return;
      costTotals[cost.resource] = (costTotals[cost.resource] || 0) + cost.quantity;
    });
    Object.keys(costTotals).forEach(function (resource) {
      var reason = 'missing-resource:' + resource;
      if (nonNegativeInteger(inventory[resource], 0) < costTotals[resource] && blockers.indexOf(reason) < 0) {
        blockers.push(reason);
      }
    });
    return blockers;
  }
  function availableResolutions(encounterDefinition, expedition) {
    if (validateEncounter(encounterDefinition).length) return [];
    var sourceExpedition = isRecord(expedition) ? clone(expedition) : {};
    return encounterDefinition.resolutions.map(function (resolution) {
      var view = clone(resolution);
      view.blockedReasons = resolutionBlockers(view, sourceExpedition);
      view.eligible = view.blockedReasons.length === 0;
      return view;
    });
  }
  function select(candidate) {
    var context = normalizeContext(candidate);
    var base = { ok: false, encounter: null, counter: context.counter, nextCounter: context.counter };
    var contextErrors = validateContext(candidate);
    if (context.trigger.accepted !== true) {
      base.reason = 'trigger-rejected';
      base.errors = contextErrors;
      return base;
    }
    var triggerResult = triggerEligibility(context);
    if (!triggerResult.ok) {
      base.reason = triggerResult.reason;
      base.errors = contextErrors;
      return base;
    }
    if (contextErrors.length) {
      base.reason = 'invalid-context';
      base.errors = contextErrors;
      return base;
    }
    var candidates = eligibleDefinitions(context);
    if (!candidates.length) {
      base.reason = 'no-eligible-encounter';
      return base;
    }
    var selectionKey = [context.seed, context.scope, context.tier, context.biome, context.counter].join('|');
    var selected = clone(candidates[hash(selectionKey) % candidates.length]);
    selected.scope = context.scope;
    selected.biome = context.biome;
    selected.triggerId = context.trigger.id;
    selected.resolutions = availableResolutions(selected, context.expedition);
    return {
      ok: true,
      encounter: selected,
      candidateIds: candidates.map(function (definition) { return definition.id; }),
      selectionKey: selectionKey,
      counter: context.counter,
      nextCounter: context.counter + 1
    };
  }
  function parseSelectionKey(value) {
    if (typeof value !== 'string' || !value) return null;
    var parts = value.split('|');
    if (parts.length < 5) return null;
    var counterText = parts.pop();
    var biome = parts.pop();
    var tierText = parts.pop();
    var scope = parts.pop();
    var seed = parts.join('|');
    var tier = Number(tierText);
    var counter = Number(counterText);
    if (!seed || !Number.isInteger(tier) || String(tier) !== tierText ||
        !Number.isInteger(counter) || counter < 0 || String(counter) !== counterText) return null;
    return { seed: seed, scope: scope, tier: tier, biome: biome, counter: counter };
  }
  function persistedEncounter(candidate) {
    if (!isRecord(candidate)) return null;
    if (isRecord(candidate.encounter)) return candidate.encounter;
    if (isRecord(candidate.activeEncounter)) return candidate.activeEncounter;
    if (isRecord(candidate.active)) return candidate.active;
    return null;
  }
  function immutableDefinition(candidate) {
    var definition = normalizeEncounter(candidate);
    delete definition.scope;
    delete definition.biome;
    delete definition.triggerId;
    delete definition.counter;
    delete definition.selectionKey;
    delete definition.status;
    definition.resolutions.forEach(function (resolution) {
      if (!isRecord(resolution)) return;
      delete resolution.eligible;
      delete resolution.blockedReasons;
    });
    return definition;
  }
  function projectCanonicalShape(candidate, canonical) {
    if (Array.isArray(canonical)) {
      if (!Array.isArray(candidate) || candidate.length !== canonical.length) return clone(candidate);
      return canonical.map(function (item, index) {
        return projectCanonicalShape(candidate[index], item);
      });
    }
    if (isRecord(canonical)) {
      var projected = {};
      Object.keys(canonical).forEach(function (key) {
        projected[key] = projectCanonicalShape(isRecord(candidate) ? candidate[key] : undefined, canonical[key]);
      });
      return projected;
    }
    return clone(candidate);
  }
  function triggerForPersistedEncounter(triggerId) {
    if (triggerId === 'accepted-hazard-move') {
      return { id: triggerId, event: 'movement', accepted: true, hazard: true };
    }
    if (triggerId === 'accepted-hostile-landmark') {
      return { id: triggerId, event: 'landmark-entered', accepted: true, landmarkType: 'hostile' };
    }
    return { id: triggerId, event: '', accepted: true };
  }
  function reconstructPersistedSelection(candidate, expedition, authoritativeSeed) {
    try {
      var source = isRecord(candidate) ? candidate : {};
      var encounterDefinition = persistedEncounter(source);
      if (!encounterDefinition) return { ok: false, reason: 'persisted encounter is missing' };
      var outerKey = typeof source.selectionKey === 'string' ? source.selectionKey : null;
      var innerKey = typeof encounterDefinition.selectionKey === 'string' ? encounterDefinition.selectionKey : null;
      if (outerKey && innerKey && outerKey !== innerKey) {
        return { ok: false, reason: 'persisted encounter selectionKey metadata conflicts' };
      }
      var selectionKey = outerKey || innerKey;
      var context = parseSelectionKey(selectionKey);
      if (!context) return { ok: false, reason: 'persisted encounter selectionKey is invalid' };
      if (typeof authoritativeSeed !== 'string' || context.seed !== authoritativeSeed) {
        return { ok: false, reason: 'persisted encounter selectionKey seed is incompatible with world seed' };
      }
      var outerCounter = Number.isInteger(source.counter) ? source.counter : null;
      var innerCounter = Number.isInteger(encounterDefinition.counter) ? encounterDefinition.counter : null;
      if (outerCounter !== null && innerCounter !== null && outerCounter !== innerCounter) {
        return { ok: false, reason: 'persisted encounter counter metadata conflicts' };
      }
      var counter = outerCounter !== null ? outerCounter : innerCounter;
      if (counter !== context.counter) return { ok: false, reason: 'persisted encounter counter is incompatible' };
      if (encounterDefinition.scope !== context.scope || encounterDefinition.tier !== context.tier ||
          encounterDefinition.biome !== context.biome) {
        return { ok: false, reason: 'persisted encounter context is incompatible' };
      }
      var reconstructed = select({
        seed: authoritativeSeed,
        scope: context.scope,
        tier: context.tier,
        biome: context.biome,
        counter: context.counter,
        trigger: triggerForPersistedEncounter(canonicalText(encounterDefinition.triggerId)),
        expedition: isRecord(expedition) ? expedition : {}
      });
      if (!reconstructed.ok || reconstructed.selectionKey !== selectionKey) {
        return { ok: false, reason: 'persisted encounter selection cannot be reconstructed' };
      }
      if (source.nextCounter !== undefined && source.nextCounter !== reconstructed.nextCounter) {
        return { ok: false, reason: 'persisted encounter nextCounter is incompatible' };
      }
      return { ok: true, selection: reconstructed, encounter: reconstructed.encounter };
    } catch (error) {
      return { ok: false, reason: 'persisted encounter reconstruction failed safely' };
    }
  }
  function validatePersistedSelection(candidate, expedition, authoritativeSeed) {
    try {
      var reconstructed = reconstructPersistedSelection(candidate, expedition, authoritativeSeed);
      if (!reconstructed.ok) return [reconstructed.reason];
      var actual = immutableDefinition(persistedEncounter(candidate));
      var canonical = immutableDefinition(reconstructed.encounter);
      if (JSON.stringify(projectCanonicalShape(actual, canonical)) !== JSON.stringify(canonical)) {
        return ['persisted encounter immutable definition is not canonical'];
      }
      return [];
    } catch (error) {
      return ['persisted encounter validation failed safely'];
    }
  }
  function resolveNonCombat(encounterDefinition, resolutionId, expedition, options) {
    var original = isRecord(expedition) ? clone(expedition) : {};
    var views = availableResolutions(encounterDefinition, original);
    var resolution = views.filter(function (item) { return item.id === resolutionId; })[0];
    if (!resolution) return { ok: false, reason: 'unknown-resolution', expedition: original, applied: false };
    if (resolution.type === 'fight') return { ok: false, reason: 'combat-required', expedition: original, applied: false };
    if (!resolution.eligible) return { ok: false, reason: 'resolution-ineligible', blockedReasons: resolution.blockedReasons, expedition: original, applied: false };
    var next = clone(original);
    if (resolution.type === 'social') {
      var costTotals = {};
      resolution.costs.forEach(function (entry) {
        costTotals[entry.resource] = (costTotals[entry.resource] || 0) + entry.quantity;
      });
      var unaffordable = Object.keys(costTotals).filter(function (resource) {
        return nonNegativeInteger(next.inventory && next.inventory[resource], 0) < costTotals[resource];
      });
      if (unaffordable.length) {
        return {
          ok: false,
          reason: 'resolution-ineligible',
          blockedReasons: unaffordable.map(function (resource) { return 'missing-resource:' + resource; }),
          expedition: original,
          applied: false
        };
      }
      Object.keys(costTotals).forEach(function (resource) {
        next.inventory[resource] -= costTotals[resource];
      });
      return { ok: true, outcome: resolution.consequence.success, expedition: next, costsPaid: clone(resolution.costs), applied: true };
    }
    options = isRecord(options) ? options : {};
    var seed = typeof options.seed === 'string' || Number.isInteger(options.seed) ? String(options.seed) : '';
    var counter = nonNegativeInteger(options.counter, null);
    if (!seed || counter === null) return { ok: false, reason: 'flight-context-invalid', expedition: original, applied: false };
    var rollKey = [seed, encounterDefinition.id, counter, 'flight'].join('|');
    var roll = deterministicRoll(rollKey);
    var escaped = roll < resolution.probability.success;
    return {
      ok: true,
      outcome: escaped ? resolution.consequence.success : resolution.consequence.failure,
      escaped: escaped,
      probability: resolution.probability.success,
      roll: roll,
      rollKey: rollKey,
      expedition: next,
      applied: true
    };
  }

  Catalog.forEach(function (definition) {
    // Schema 3 already persists enemyAttack.cooldownMs; the registry is now its sole source.
    definition.combat.enemy.attack.cooldownMs = 900;
  });

  var validateEncounterShape = validateEncounter;
  validateEncounter = function (candidate) {
    var errors = validateEncounterShape(candidate);
    try {
      var attack = candidate && candidate.combat && candidate.combat.enemy &&
        candidate.combat.enemy.attack;
      if (!isRecord(attack) || !Number.isInteger(attack.min) || attack.min < 0 ||
          !Number.isInteger(attack.max) || attack.max < attack.min) {
        errors.push('enemy attack range must be ordered non-negative integers');
      }
      if (!isRecord(attack) || typeof attack.cooldownMs !== 'number' ||
          !Number.isFinite(attack.cooldownMs) || attack.cooldownMs <= 0) {
        errors.push('enemy attack cooldownMs must be positive and finite');
      }
    } catch (error) {
      errors.push('enemy attack cadence validation failed safely');
    }
    return errors;
  };

  function canonicalReward(encounterDefinition) {
    if (!isRecord(encounterDefinition) || !isRecord(encounterDefinition.rewardRange) ||
        !Number.isInteger(encounterDefinition.rewardRange.min) ||
        !Number.isInteger(encounterDefinition.rewardRange.max) ||
        encounterDefinition.rewardRange.min < 0 ||
        encounterDefinition.rewardRange.max < encounterDefinition.rewardRange.min) return null;
    var range = encounterDefinition.rewardRange;
    var span = range.max - range.min + 1;
    var text = encounterDefinition.selectionKey || encounterDefinition.id;
    if (typeof text !== 'string' || !text) return null;
    return { coin: range.min + (hash(text) % span) };
  }

  function combatStateDefinition(encounterDefinition, expedition) {
    if (validateEncounter(encounterDefinition).length || !isRecord(expedition)) return null;
    var tier = encounterDefinition.tier;
    var actions = {};
    encounterDefinition.combat.player.actions.forEach(function (action) {
      actions[action.id] = {
        damage: action.id === 'strike' ? 3 + tier : action.id === 'guard' ? 1 + tier : 0,
        cooldownMs: action.cooldownMs,
        cost: {},
        armorPenetration: action.id === 'strike' ? Math.max(0, tier - 1) : 0
      };
    });
    var maxHealth = typeof expedition.maxHealth === 'number' && Number.isFinite(expedition.maxHealth) &&
      expedition.maxHealth > 0 ? expedition.maxHealth : 10;
    var health = typeof expedition.health === 'number' && Number.isFinite(expedition.health)
      ? Math.max(1, Math.min(maxHealth, expedition.health)) : maxHealth;
    return {
      encounterId: encounterDefinition.id,
      playerMaxHp: maxHealth,
      playerHp: health,
      enemyMaxHp: encounterDefinition.combat.enemy.maxHealth,
      enemyHp: encounterDefinition.combat.enemy.maxHealth,
      playerMitigation: Array.isArray(expedition.equipment) && expedition.equipment.length ? 1 : 0,
      enemyMitigation: encounterDefinition.combat.enemy.mitigation,
      actions: actions,
      enemyAttack: {
        damage: encounterDefinition.combat.enemy.attack.max,
        cooldownMs: encounterDefinition.combat.enemy.attack.cooldownMs,
        armorPenetration: Math.max(0, tier - 2)
      },
      supplies: isRecord(expedition.inventory) ? clone(expedition.inventory) : {},
      supplyDefinitions: { cloth: { heal: 3 + tier, cooldownMs: 1200 } },
      escape: { eligible: false, chance: 0, cooldownMs: 0, cost: {} },
      reward: canonicalReward(encounterDefinition),
      safeReturnPoint: isRecord(expedition.safeReturnPoint)
        ? clone(expedition.safeReturnPoint) : { x: 20, y: 20 }
    };
  }

  return {
    Scopes: Scopes.slice(),
    Biomes: Biomes.slice(),
    TriggerDocumentation: clone(TriggerDocumentation),
    TierDocumentation: clone(TierDocumentation),
    Catalog: clone(Catalog),
    normalize: normalizeContext,
    normalizeContext: normalizeContext,
    normalizeEncounter: normalizeEncounter,
    validate: validateContext,
    validateContext: validateContext,
    validateEncounter: validateEncounter,
    validateCatalog: validateCatalog,
    eligibleEncounters: eligibleEncounters,
    availableResolutions: availableResolutions,
    select: select,
    selectEncounter: select,
    reconstructPersistedSelection: reconstructPersistedSelection,
    validatePersistedSelection: validatePersistedSelection,
    canonicalReward: canonicalReward,
    combatDefinition: combatStateDefinition,
    resolveNonCombat: resolveNonCombat
  };
}));
