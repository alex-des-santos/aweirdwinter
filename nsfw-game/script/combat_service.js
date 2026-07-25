(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.CombatService = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var PHASES = ['ACTIVE', 'VICTORY', 'DEFEAT', 'ESCAPED'];
  var Rules = { DEFAULT_PLAYER_HP: 10, DEFAULT_ENEMY_HP: 10, DEFAULT_CLOTH_HEAL: 3 };

  function clone(value) {
    if (value === undefined) return undefined;
    return JSON.parse(JSON.stringify(value));
  }
  function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value) &&
      Object.prototype.toString.call(value) === '[object Object]';
  }
  function finiteNonNegative(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : fallback;
  }
  function positive(value, fallback) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
  }
  function nonNegativeInteger(value, fallback) {
    return Number.isInteger(value) && value >= 0 ? value : fallback;
  }
  function normalizeQuantities(source) {
    var result = {};
    if (!isRecord(source)) return result;
    Object.keys(source).forEach(function (id) {
      if (id) result[id] = nonNegativeInteger(source[id], 0);
    });
    return result;
  }
  function normalizeCosts(source) { return normalizeQuantities(source); }
  function normalizeActions(source) {
    var result = {};
    var values = Array.isArray(source) ? source : isRecord(source) ? Object.keys(source).map(function (id) {
      var action = clone(source[id]);
      if (isRecord(action) && !action.id) action.id = id;
      return action;
    }) : [];
    values.forEach(function (candidate) {
      if (!isRecord(candidate) || typeof candidate.id !== 'string' || !candidate.id) return;
      result[candidate.id] = {
        id: candidate.id,
        damage: finiteNonNegative(candidate.damage, 0),
        cooldownMs: finiteNonNegative(candidate.cooldownMs, 0),
        cost: normalizeCosts(candidate.cost),
        armorPenetration: finiteNonNegative(candidate.armorPenetration, 0),
        enabled: candidate.enabled !== false
      };
    });
    return result;
  }
  function normalizeSupplyDefinitions(source) {
    var definitions = {};
    if (isRecord(source)) Object.keys(source).forEach(function (id) {
      var candidate = source[id];
      if (!id || !isRecord(candidate)) return;
      definitions[id] = {
        heal: finiteNonNegative(candidate.heal, 0),
        cooldownMs: finiteNonNegative(candidate.cooldownMs, 0),
        enabled: candidate.enabled !== false
      };
    });
    if (!definitions.cloth) {
      definitions.cloth = { heal: Rules.DEFAULT_CLOTH_HEAL, cooldownMs: 0, enabled: true };
    }
    return definitions;
  }
  function normalizeCooldowns(source) {
    var result = {};
    if (!isRecord(source)) return result;
    Object.keys(source).forEach(function (id) {
      if (id) result[id] = finiteNonNegative(source[id], 0);
    });
    return result;
  }
  function normalizeNonces(source) {
    var seen = {};
    return (Array.isArray(source) ? source : []).filter(function (nonce) {
      if (!Number.isInteger(nonce) || nonce < 0 || seen[nonce]) return false;
      seen[nonce] = true;
      return true;
    });
  }
  function normalizeEscape(source) {
    source = isRecord(source) ? source : {};
    var chance = typeof source.chance === 'number' && Number.isFinite(source.chance)
      ? Math.max(0, Math.min(1, source.chance)) : 0;
    return {
      eligible: source.eligible !== false,
      chance: chance,
      cooldownMs: finiteNonNegative(source.cooldownMs, 0),
      cost: normalizeCosts(source.cost),
      roll: typeof source.roll === 'number' && Number.isFinite(source.roll) && source.roll >= 0 && source.roll <= 1
        ? source.roll : 0
    };
  }
  function normalize(candidate) {
    candidate = isRecord(candidate) ? candidate : {};
    var playerMaxHp = positive(candidate.playerMaxHp, Rules.DEFAULT_PLAYER_HP);
    var enemyMaxHp = positive(candidate.enemyMaxHp, Rules.DEFAULT_ENEMY_HP);
    var phase = PHASES.indexOf(candidate.phase) >= 0 ? candidate.phase : 'ACTIVE';
    var playerHp = finiteNonNegative(candidate.playerHp, playerMaxHp);
    var enemyHp = finiteNonNegative(candidate.enemyHp, enemyMaxHp);
    playerHp = Math.min(playerMaxHp, playerHp);
    enemyHp = Math.min(enemyMaxHp, enemyHp);
    if (phase === 'ACTIVE' && playerHp <= 0) playerHp = playerMaxHp;
    if (phase === 'ACTIVE' && enemyHp <= 0) enemyHp = enemyMaxHp;
    if (phase === 'VICTORY') enemyHp = 0;
    if (phase === 'DEFEAT') playerHp = 0;
    var nonces = normalizeNonces(candidate.resolvedNonces);
    var commandNonce = nonNegativeInteger(candidate.commandNonce, 0);
    nonces.forEach(function (nonce) { commandNonce = Math.max(commandNonce, nonce); });
    var rewardResolved = candidate.rewardResolved === true || phase === 'VICTORY';
    var result = {
      encounterId: typeof candidate.encounterId === 'string' && candidate.encounterId ? candidate.encounterId : 'encounter',
      playerHp: playerHp,
      playerMaxHp: playerMaxHp,
      enemyHp: enemyHp,
      enemyMaxHp: enemyMaxHp,
      playerMitigation: finiteNonNegative(candidate.playerMitigation, 0),
      enemyMitigation: finiteNonNegative(candidate.enemyMitigation, 0),
      playerDamageBonus: finiteNonNegative(candidate.playerDamageBonus, 0),
      actions: normalizeActions(candidate.actions),
      enemyAttack: {
        damage: finiteNonNegative(isRecord(candidate.enemyAttack) ? candidate.enemyAttack.damage : undefined, 0),
        cooldownMs: finiteNonNegative(isRecord(candidate.enemyAttack) ? candidate.enemyAttack.cooldownMs : undefined, 0),
        armorPenetration: finiteNonNegative(isRecord(candidate.enemyAttack) ? candidate.enemyAttack.armorPenetration : undefined, 0)
      },
      supplies: normalizeQuantities(candidate.supplies || candidate.inventory),
      supplyDefinitions: normalizeSupplyDefinitions(candidate.supplyDefinitions),
      cooldownUntil: normalizeCooldowns(candidate.cooldownUntil),
      statusEffects: isRecord(candidate.statusEffects) ? clone(candidate.statusEffects) : {},
      escape: normalizeEscape(candidate.escape),
      safeReturnPoint: candidate.safeReturnPoint === undefined ? { x: 20, y: 20 } : clone(candidate.safeReturnPoint),
      phase: phase,
      reward: candidate.reward === undefined ? {} : clone(candidate.reward),
      awardedReward: rewardResolved ? clone(candidate.awardedReward === undefined ? candidate.reward || {} : candidate.awardedReward) : null,
      rewardResolved: rewardResolved,
      commandNonce: commandNonce,
      resolvedNonces: nonces,
      resolution: candidate.resolution === undefined ? null : clone(candidate.resolution)
    };
    if (phase !== 'ACTIVE' && result.resolution === null) {
      result.resolution = { phase: phase };
      if (phase === 'DEFEAT' || phase === 'ESCAPED') result.resolution.returnedTo = clone(result.safeReturnPoint);
    }
    return result;
  }
  function createState(definition) {
    definition = isRecord(definition) ? clone(definition) : {};
    definition.phase = 'ACTIVE';
    definition.rewardResolved = false;
    definition.awardedReward = null;
    definition.resolution = null;
    definition.resolvedNonces = [];
    definition.commandNonce = 0;
    var state = normalize(definition);
    if (Object.keys(state.actions).length === 0) {
      state.actions.attack = { id: 'attack', damage: 1, cooldownMs: 0, cost: {}, armorPenetration: 0, enabled: true };
    }
    return state;
  }
  function validate(state) {
    try {
      var errors = [];
      function validNonNegative(value) {
        return typeof value === 'number' && Number.isFinite(value) && value >= 0;
      }
      function validateQuantityMap(value, label) {
        if (!isRecord(value)) {
          errors.push(label + ' must be a map');
          return;
        }
        Object.keys(value).forEach(function (id) {
          if (!id || !Number.isInteger(value[id]) || value[id] < 0) {
            errors.push(label + ' must contain non-negative integers');
          }
        });
      }
      if (!isRecord(state)) return ['combat state must be an object'];
      if (PHASES.indexOf(state.phase) < 0) errors.push('phase must be exactly one supported phase');
      if (typeof state.encounterId !== 'string' || !state.encounterId) errors.push('encounterId must be non-empty text');
      if (!validNonNegative(state.playerMitigation) || !validNonNegative(state.enemyMitigation) ||
          !validNonNegative(state.playerDamageBonus)) errors.push('combat modifiers must be non-negative');
      if (typeof state.playerMaxHp !== 'number' || !Number.isFinite(state.playerMaxHp) || state.playerMaxHp <= 0) errors.push('playerMaxHp must be positive');
      if (typeof state.enemyMaxHp !== 'number' || !Number.isFinite(state.enemyMaxHp) || state.enemyMaxHp <= 0) errors.push('enemyMaxHp must be positive');
      if (!validNonNegative(state.playerHp) || state.playerHp > state.playerMaxHp) errors.push('playerHp must be within bounds');
      if (!validNonNegative(state.enemyHp) || state.enemyHp > state.enemyMaxHp) errors.push('enemyHp must be within bounds');
      if (state.phase === 'ACTIVE' && (state.playerHp <= 0 || state.enemyHp <= 0)) errors.push('ACTIVE requires positive health');
      if (state.phase === 'VICTORY' && state.enemyHp !== 0) errors.push('VICTORY requires zero enemy health');
      if (state.phase === 'DEFEAT' && state.playerHp !== 0) errors.push('DEFEAT requires zero player health');
      if (!isRecord(state.actions) || Object.keys(state.actions).length === 0) errors.push('actions must be a non-empty map');
      else Object.keys(state.actions).forEach(function (id) {
        var action = state.actions[id];
        if (!id || !isRecord(action) || action.id !== id || !validNonNegative(action.damage) ||
            !validNonNegative(action.cooldownMs) || !validNonNegative(action.armorPenetration) ||
            typeof action.enabled !== 'boolean') {
          errors.push('actions contain an invalid definition');
        } else validateQuantityMap(action.cost, 'action cost');
      });
      if (!isRecord(state.enemyAttack) || !validNonNegative(state.enemyAttack.damage) ||
          !validNonNegative(state.enemyAttack.cooldownMs) || !validNonNegative(state.enemyAttack.armorPenetration)) {
        errors.push('enemyAttack must be a valid attack definition');
      }
      validateQuantityMap(state.supplies, 'supplies');
      if (!isRecord(state.supplyDefinitions)) errors.push('supplyDefinitions must be a map');
      else Object.keys(state.supplyDefinitions).forEach(function (id) {
        var supply = state.supplyDefinitions[id];
        if (!id || !isRecord(supply) || !validNonNegative(supply.heal) ||
            !validNonNegative(supply.cooldownMs) || typeof supply.enabled !== 'boolean') {
          errors.push('supplyDefinitions contain an invalid definition');
        }
      });
      if (!isRecord(state.escape) || typeof state.escape.eligible !== 'boolean' ||
          !validNonNegative(state.escape.chance) || state.escape.chance > 1 ||
          !validNonNegative(state.escape.cooldownMs) || !validNonNegative(state.escape.roll) || state.escape.roll > 1) {
        errors.push('escape must be a valid definition');
      } else validateQuantityMap(state.escape.cost, 'escape cost');
      if (!isRecord(state.cooldownUntil)) errors.push('cooldownUntil must be a map');
      else Object.keys(state.cooldownUntil).forEach(function (id) {
        if (!validNonNegative(state.cooldownUntil[id])) errors.push('cooldowns must be non-negative timestamps');
      });
      if (!isRecord(state.statusEffects)) errors.push('statusEffects must be a map');
      if (!Number.isInteger(state.commandNonce) || state.commandNonce < 0) errors.push('commandNonce must be a non-negative integer');
      if (!Array.isArray(state.resolvedNonces)) errors.push('resolvedNonces must be an array');
      else {
        var seen = {};
        state.resolvedNonces.forEach(function (nonce) {
          if (!Number.isInteger(nonce) || nonce < 0 || seen[nonce]) errors.push('resolvedNonces must be unique non-negative integers');
          seen[nonce] = true;
        });
      }
      if (typeof state.rewardResolved !== 'boolean') errors.push('rewardResolved must be boolean');
      if (state.phase === 'VICTORY' && !state.rewardResolved) errors.push('VICTORY reward must be resolved');
      if (state.phase !== 'ACTIVE' && !isRecord(state.resolution)) errors.push('terminal phases require one resolution');
      return errors;
    } catch (error) {
      return ['combat validation failed safely'];
    }
  }
  function snapshotForOperation(state) {
    var snapshot = clone(state);
    var errors = validate(snapshot);
    return { snapshot: snapshot, errors: errors };
  }
  function rejected(state, reason, details) {
    var result = { ok: false, accepted: false, reason: reason, state: clone(state) };
    if (details) Object.keys(details).forEach(function (key) { result[key] = clone(details[key]); });
    return result;
  }
  function accepted(state, details) {
    var result = { ok: true, accepted: true, state: clone(state) };
    if (details) Object.keys(details).forEach(function (key) { result[key] = clone(details[key]); });
    return result;
  }
  function duplicate(state, nonce) {
    return { ok: true, accepted: false, duplicate: true, ignored: true, reason: 'duplicate-command', nonce: nonce, state: clone(state) };
  }
  function begin(state, now, nonce) {
    var prepared = snapshotForOperation(state);
    if (prepared.errors.length) return { result: rejected(prepared.snapshot, 'invalid-state', { errors: prepared.errors }) };
    if (prepared.snapshot.phase !== 'ACTIVE') return { result: rejected(prepared.snapshot, 'combat-ended') };
    if (typeof now !== 'number' || !Number.isFinite(now) || now < 0) return { result: rejected(prepared.snapshot, 'invalid-timestamp') };
    if (!Number.isInteger(nonce) || nonce < 0) return { result: rejected(prepared.snapshot, 'invalid-nonce') };
    if (prepared.snapshot.resolvedNonces.indexOf(nonce) >= 0) return { result: duplicate(prepared.snapshot, nonce) };
    return { state: prepared.snapshot };
  }
  function markNonce(state, nonce) {
    state.resolvedNonces.push(nonce);
    state.commandNonce = Math.max(state.commandNonce, nonce);
  }
  function remainingCooldown(state, actionId, now) {
    if (!isRecord(state) || typeof actionId !== 'string' || typeof now !== 'number' || !Number.isFinite(now)) return 0;
    return Math.max(0, finiteNonNegative(state.cooldownUntil && state.cooldownUntil[actionId], 0) - now);
  }
  function canPay(supplies, cost) {
    return Object.keys(cost).every(function (id) { return nonNegativeInteger(supplies[id], 0) >= cost[id]; });
  }
  function pay(supplies, cost) {
    Object.keys(cost).forEach(function (id) { supplies[id] = nonNegativeInteger(supplies[id], 0) - cost[id]; });
  }
  function calculateDamage(baseDamage, mitigation, armorPenetration) {
    var base = finiteNonNegative(baseDamage, 0);
    var armor = Math.max(0, finiteNonNegative(mitigation, 0) - finiteNonNegative(armorPenetration, 0));
    return Math.max(0, base - armor);
  }
  function resolveTerminal(state, phase) {
    if (state.phase !== 'ACTIVE') return false;
    state.phase = phase;
    state.resolution = { phase: phase };
    if (phase === 'VICTORY') {
      if (!state.rewardResolved) {
        state.rewardResolved = true;
        state.awardedReward = clone(state.reward);
      }
    } else if (phase === 'DEFEAT' || phase === 'ESCAPED') {
      state.resolution.returnedTo = clone(state.safeReturnPoint);
    }
    return true;
  }
  function playerAction(state, actionId, now, nonce) {
    var started = begin(state, now, nonce);
    if (started.result) return started.result;
    var next = started.state;
    var action = next.actions[actionId];
    if (!action || !action.enabled) return rejected(next, 'action-unavailable');
    var remaining = remainingCooldown(next, actionId, now);
    if (remaining > 0) return rejected(next, 'cooldown-active', { remaining: remaining });
    if (!canPay(next.supplies, action.cost)) return rejected(next, 'insufficient-supplies');
    pay(next.supplies, action.cost);
    var damage = calculateDamage(action.damage + next.playerDamageBonus, next.enemyMitigation, action.armorPenetration);
    next.enemyHp = Math.max(0, next.enemyHp - damage);
    next.cooldownUntil[actionId] = now + action.cooldownMs;
    markNonce(next, nonce);
    var rewardGranted = null;
    if (next.enemyHp === 0) {
      resolveTerminal(next, 'VICTORY');
      rewardGranted = clone(next.awardedReward);
    }
    return accepted(next, { actionId: actionId, damage: damage, rewardGranted: rewardGranted });
  }
  function resolvePlayerAction(state, actionId, commandNonce, now) {
    return playerAction(state, actionId, now, commandNonce);
  }
  function enemyAction(state, now, nonce) {
    var started = begin(state, now, nonce);
    if (started.result) return started.result;
    var next = started.state;
    var remaining = remainingCooldown(next, 'enemy', now);
    if (remaining > 0) return rejected(next, 'cooldown-active', { remaining: remaining });
    var attack = next.enemyAttack;
    var damage = calculateDamage(attack.damage, next.playerMitigation, attack.armorPenetration);
    next.playerHp = Math.max(0, next.playerHp - damage);
    next.cooldownUntil.enemy = now + attack.cooldownMs;
    markNonce(next, nonce);
    if (next.playerHp === 0) resolveTerminal(next, 'DEFEAT');
    return accepted(next, { actionId: 'enemy', damage: damage, returnedTo: next.phase === 'DEFEAT' ? clone(next.safeReturnPoint) : null });
  }
  function useSupply(state, itemId, now, nonce) {
    var started = begin(state, now, nonce);
    if (started.result) return started.result;
    var next = started.state;
    var definition = next.supplyDefinitions[itemId];
    var cooldownId = 'supply:' + itemId;
    if (!definition || !definition.enabled) return rejected(next, 'supply-unavailable');
    if (nonNegativeInteger(next.supplies[itemId], 0) <= 0) return rejected(next, 'insufficient-supplies');
    if (next.playerHp >= next.playerMaxHp) return rejected(next, 'health-full');
    var remaining = remainingCooldown(next, cooldownId, now);
    if (remaining > 0) return rejected(next, 'cooldown-active', { remaining: remaining });
    var before = next.playerHp;
    next.supplies[itemId] -= 1;
    next.playerHp = Math.min(next.playerMaxHp, next.playerHp + definition.heal);
    next.cooldownUntil[cooldownId] = now + definition.cooldownMs;
    markNonce(next, nonce);
    return accepted(next, { itemId: itemId, healed: next.playerHp - before });
  }
  function injectedRoll(source, state) {
    var value = source;
    if (typeof source === 'function') value = source(clone(state));
    if (typeof value === 'boolean') return { valid: true, success: value, roll: value ? 0 : 1 };
    if (value === undefined) value = state.escape.roll;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) return { valid: false };
    return { valid: true, success: value < state.escape.chance, roll: value };
  }
  function attemptEscape(state, now, nonce, randomSource) {
    var started = begin(state, now, nonce);
    if (started.result) return started.result;
    var next = started.state;
    if (!next.escape.eligible) return rejected(next, 'escape-ineligible');
    var remaining = remainingCooldown(next, 'escape', now);
    if (remaining > 0) return rejected(next, 'cooldown-active', { remaining: remaining });
    if (!canPay(next.supplies, next.escape.cost)) return rejected(next, 'insufficient-supplies');
    var roll = injectedRoll(randomSource, next);
    if (!roll.valid) return rejected(next, 'invalid-random-result');
    pay(next.supplies, next.escape.cost);
    next.cooldownUntil.escape = now + next.escape.cooldownMs;
    markNonce(next, nonce);
    if (roll.success) resolveTerminal(next, 'ESCAPED');
    return accepted(next, {
      actionId: 'escape', escaped: roll.success, roll: roll.roll,
      returnedTo: roll.success ? clone(next.safeReturnPoint) : null
    });
  }
  function actionStatus(state, actionId, now) {
    var remaining = remainingCooldown(state, actionId, now);
    if (!isRecord(state) || state.phase !== 'ACTIVE') return { eligible: false, remaining: remaining, reason: 'combat-ended' };
    var action = isRecord(state.actions) ? state.actions[actionId] : null;
    if (!action || !action.enabled) return { eligible: false, remaining: remaining, reason: 'action-unavailable' };
    if (remaining > 0) return { eligible: false, remaining: remaining };
    if (!isRecord(action.cost) || !isRecord(state.supplies) || !canPay(state.supplies, action.cost)) {
      return { eligible: false, remaining: 0, reason: 'insufficient-supplies' };
    }
    return { eligible: true, remaining: 0 };
  }

  function canonicalJson(value) {
    if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
    if (isRecord(value)) return '{' + Object.keys(value).sort().map(function (key) {
      return JSON.stringify(key) + ':' + canonicalJson(value[key]);
    }).join(',') + '}';
    return JSON.stringify(value);
  }
  function sameValue(left, right) { return canonicalJson(left) === canonicalJson(right); }
  function projectedCanonicalValue(candidate, canonical) {
    if (Array.isArray(canonical)) {
      if (!Array.isArray(candidate) || candidate.length !== canonical.length) return clone(candidate);
      return canonical.map(function (value, index) {
        return projectedCanonicalValue(candidate[index], value);
      });
    }
    if (isRecord(canonical)) {
      var projected = {};
      Object.keys(canonical).forEach(function (key) {
        projected[key] = projectedCanonicalValue(isRecord(candidate) ? candidate[key] : undefined, canonical[key]);
      });
      return projected;
    }
    return clone(candidate);
  }
  function validRewardMap(value) {
    return isRecord(value) && Object.keys(value).every(function (id) {
      return !!id && Number.isInteger(value[id]) && value[id] >= 0;
    });
  }

  var validateCombatShape = validate;
  validate = function (state) {
    var errors = validateCombatShape(state);
    try {
      if (!isRecord(state)) return errors;
      if (!isRecord(state.enemyAttack) || typeof state.enemyAttack.cooldownMs !== 'number' ||
          !Number.isFinite(state.enemyAttack.cooldownMs) || state.enemyAttack.cooldownMs <= 0) {
        errors.push('enemyAttack.cooldownMs must be positive and finite');
      }
      if (!validRewardMap(state.reward)) errors.push('reward must be a non-negative integer map');
      if (state.phase === 'VICTORY') {
        if (!validRewardMap(state.awardedReward) || !sameValue(state.awardedReward, state.reward)) {
          errors.push('awardedReward must equal reward in VICTORY');
        }
      } else {
        if (state.rewardResolved !== false) errors.push('rewardResolved must be false outside VICTORY');
        if (state.awardedReward !== null) errors.push('awardedReward must be null outside VICTORY');
      }
      if (Array.isArray(state.resolvedNonces) && state.resolvedNonces.some(function (nonce) {
        return Number.isInteger(nonce) && nonce > state.commandNonce;
      })) errors.push('commandNonce must cover every resolved nonce');
    } catch (error) {
      errors.push('combat intrinsic validation failed safely');
    }
    return errors;
  };

  function canonicalizePersisted(candidate, canonicalDefinition) {
    var source = clone(candidate);
    var errors = validate(source);
    var canonical = createState(canonicalDefinition);
    var canonicalErrors = validate(canonical);
    if (canonicalErrors.length) {
      errors.push('canonical combat definition is invalid');
    } else if (errors.length === 0) {
      var immutableFields = [
        'encounterId', 'playerMaxHp', 'enemyMaxHp', 'playerMitigation',
        'enemyMitigation', 'playerDamageBonus', 'actions', 'enemyAttack',
        'supplyDefinitions', 'escape', 'safeReturnPoint', 'reward'
      ];
      immutableFields.forEach(function (field) {
        var actual = projectedCanonicalValue(source && source[field], canonical[field]);
        if (!sameValue(actual, canonical[field])) {
          errors.push('persisted combat ' + field + ' is not canonical');
        }
      });
      if (isRecord(source && source.actions) &&
          !sameValue(Object.keys(source.actions).sort(), Object.keys(canonical.actions).sort())) {
        errors.push('persisted combat action ids are not canonical');
      }
      if (isRecord(source && source.supplyDefinitions) &&
          !sameValue(Object.keys(source.supplyDefinitions).sort(), Object.keys(canonical.supplyDefinitions).sort())) {
        errors.push('persisted combat supply definition ids are not canonical');
      }
    }
    return { ok: errors.length === 0, state: source, errors: errors };
  }

  function armEnemyDeadline(state, now) {
    var source = clone(state);
    var errors = validate(source);
    if (errors.length) return rejected(source, 'invalid-state', { errors: errors });
    if (source.phase !== 'ACTIVE') return rejected(source, 'combat-ended');
    if (typeof now !== 'number' || !Number.isFinite(now) || now < 0) {
      return rejected(source, 'invalid-timestamp');
    }
    if (Object.prototype.hasOwnProperty.call(source.cooldownUntil, 'enemy')) {
      return accepted(source, {
        armed: false,
        deadline: source.cooldownUntil.enemy,
        intervalMs: source.enemyAttack.cooldownMs
      });
    }
    source.cooldownUntil.enemy = now + source.enemyAttack.cooldownMs;
    return accepted(source, {
      armed: true,
      deadline: source.cooldownUntil.enemy,
      intervalMs: source.enemyAttack.cooldownMs
    });
  }

  return {
    Rules: Rules,
    Phases: PHASES.slice(),
    start: createState,
    createState: createState,
    normalize: normalize,
    validate: validate,
    canonicalizePersisted: canonicalizePersisted,
    armEnemyDeadline: armEnemyDeadline,
    calculateDamage: calculateDamage,
    remainingCooldown: remainingCooldown,
    actionStatus: actionStatus,
    playerAction: playerAction,
    resolvePlayerAction: resolvePlayerAction,
    enemyAction: enemyAction,
    useSupply: useSupply,
    attemptEscape: attemptEscape
  };
}));
