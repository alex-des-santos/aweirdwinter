'use strict';

module.exports = function runExpeditionWorldTests(api) {
  const { ok, section, ExpeditionService, WorldService } = api;
  const clone = value => JSON.parse(JSON.stringify(value));
  const completeLandmarkFixture = (world, id, now) => {
    const next = clone(world);
    const landmark = next.landmarks[id];
    landmark.status = 'cleared';
    landmark.completedAt = now;
    if (!next.visitedLandmarks.includes(id)) next.visitedLandmarks.push(id);
    if (!next.clearedLandmarks.includes(id)) next.clearedLandmarks.push(id);
    return {
      ok: true,
      world: next,
      landmark: clone(landmark),
      outcome: landmark.oneShot ? 'cleared' : 'cooldown',
      replay: false
    };
  };

  section('0.8 Expedition — loadout, transfer, return, and defeat');
  const stores = {
    wine: 30, cloth: 10, coin: 20, charm: 12,
    perfume: 1, 'evening wear': 1
  };
  const selection = {
    inventory: { wine: 12, cloth: 3, coin: 4, charm: 2 },
    equipment: ['perfume', 'evening wear']
  };
  const storesBeforeValidation = clone(stores);
  const selectionBeforeValidation = clone(selection);
  const validation = ExpeditionService.validateLoadout(selection, stores, 40);
  ok('valid loadout reports exact weight, capacity, and no missing resources without mutation',
    validation.valid && validation.weight === 21 && validation.capacity === 40 &&
      validation.excessWeight === 0 && Object.keys(validation.missingResources).length === 0 &&
      JSON.stringify(stores) === JSON.stringify(storesBeforeValidation) &&
      JSON.stringify(selection) === JSON.stringify(selectionBeforeValidation));

  const missing = ExpeditionService.validateLoadout(
    { inventory: { wine: 31, cloth: 20, coin: 0, charm: 0 } }, stores, 40);
  ok('missing and excess loadout identifies each blocker and remains unavailable',
    !missing.valid && missing.missingResources.wine === 1 && missing.missingResources.cloth === 10 &&
      missing.excessWeight === 11 && missing.reasons.includes('missing-resources') &&
      missing.reasons.includes('capacity-exceeded'));

  const embarked = ExpeditionService.embark(stores, {}, selection, {
    capacity: 40, safeReturnPoint: { x: 20, y: 20 }, now: 1000
  });
  ok('embark atomically transfers supplies and equipment into an active expedition',
    embarked.ok && embarked.stores.wine === 18 && embarked.stores.cloth === 7 &&
      embarked.stores.perfume === 0 && embarked.stores['evening wear'] === 0 &&
      embarked.expedition.inventory.wine === 12 && embarked.expedition.equipment.length === 2 &&
      embarked.expedition.status === 'active' && ExpeditionService.validate(embarked.expedition).length === 0);
  const returned = ExpeditionService.returnSafely(embarked.stores, embarked.expedition, 'unit-return');
  ok('safe return conserves all surviving cargo and equipment back into stores',
    returned.ok && returned.stores.wine === stores.wine && returned.stores.cloth === stores.cloth &&
      returned.stores.perfume === stores.perfume && returned.stores['evening wear'] === stores['evening wear'] &&
      returned.expedition.status === 'returned' && returned.expedition.currentWeight === 0);

  const defeated = ExpeditionService.defeat(embarked.stores, embarked.expedition, 'unit-defeat');
  ok('defeat never enters successful return processing and loses only expedition cargo',
    defeated.ok && defeated.successfulReturn === false && defeated.expedition.status === 'defeated' &&
      defeated.expedition.inventory.wine === 0 && defeated.stores.wine === embarked.stores.wine &&
      defeated.lostCargo.inventory.wine === 12 && defeated.expedition.defeat.returnedTo.x === 20);

  const tooMuchLoot = ExpeditionService.addLoot(embarked.expedition, { wine: 100 });
  ok('loot that exceeds capacity rejects without mutating expedition inventory',
    !tooMuchLoot.ok && tooMuchLoot.reason === 'capacity-exceeded' &&
      tooMuchLoot.expedition.inventory.wine === embarked.expedition.inventory.wine);

  const boundaryLootId = 'x'.repeat(128);
  const oversizedLootId = 'x'.repeat(129);
  const boundaryLoot = ExpeditionService.addLoot(embarked.expedition, { [boundaryLootId]: 1 });
  const oversizedSource = clone(embarked.expedition);
  const oversizedSourceBytes = JSON.stringify(oversizedSource);
  const oversizedLoot = { [oversizedLootId]: 1 };
  const oversizedResults = [
    ExpeditionService.previewLoot(oversizedSource, oversizedLoot),
    ExpeditionService.claimLoot(oversizedSource, oversizedLoot, {}),
    ExpeditionService.addLoot(oversizedSource, oversizedLoot)
  ];
  ok('loot IDs accept the 128-character boundary and the result remains schema-valid',
    boundaryLoot.ok && boundaryLoot.expedition.inventory[boundaryLootId] === 1 &&
      ExpeditionService.validate(boundaryLoot.expedition).length === 0);
  ok('loot IDs above 128 reject across preview, claim, and add with the original snapshot',
    oversizedResults.every(result => !result.ok && /^invalid-loot:/.test(result.reason) &&
      JSON.stringify(result.expedition) === oversizedSourceBytes) &&
      JSON.stringify(oversizedSource) === oversizedSourceBytes);

  const capacityBound = ExpeditionService.normalize({
    status: 'active', inventory: { wine: 4, cloth: 0, coin: 0, charm: 0 }, equipment: [],
    capacity: 5, health: 10, maxHealth: 10, safeReturnPoint: { x: 20, y: 20 }, startedAt: 1
  });
  capacityBound.futureMetadata = { route: ['loom', 9] };
  capacityBound.safeReturnPoint.futureMarker = { preserved: true };
  const capacityBefore = clone(capacityBound);
  const preview = ExpeditionService.previewLoot(capacityBound, { coin: 8 });
  ok('loot preview derives exact required free weight without mutating cargo',
    !preview.ok && preview.reason === 'capacity-exceeded' &&
      preview.currentWeight === 4 && preview.candidateWeight === 6 &&
      preview.capacity === 5 && preview.requiredFreeWeight === 1 &&
      JSON.stringify(preview.expedition) === JSON.stringify(capacityBefore) &&
      ExpeditionService.requiredFreeWeight(capacityBound, { coin: 8 }) === 1 &&
      JSON.stringify(capacityBound) === JSON.stringify(capacityBefore));

  const claimedAfterDiscard = ExpeditionService.claimLoot(
    capacityBound, { coin: 8 }, { wine: 1 });
  ok('discard plus integral claim commits atomically and preserves safe extensions when the preview fits',
    claimedAfterDiscard.ok && claimedAfterDiscard.expedition.inventory.wine === 3 &&
      claimedAfterDiscard.expedition.inventory.coin === 8 &&
      claimedAfterDiscard.expedition.currentWeight === 5 &&
      claimedAfterDiscard.expedition.futureMetadata.route[1] === 9 &&
      claimedAfterDiscard.expedition.safeReturnPoint.futureMarker.preserved === true &&
      claimedAfterDiscard.requiredFreeWeight === 1 &&
      claimedAfterDiscard.discarded.wine === 1 && claimedAfterDiscard.added.coin === 8 &&
      JSON.stringify(capacityBound) === JSON.stringify(capacityBefore));

  const relocatedReturnPoint = ExpeditionService.setSafeReturnPoint(
    capacityBound, { x: 21, y: 20 });
  ok('safe return point updates preserve nested safe extensions from the expedition snapshot',
    relocatedReturnPoint.ok && relocatedReturnPoint.safeReturnPoint.x === 21 &&
      relocatedReturnPoint.expedition.safeReturnPoint.futureMarker.preserved === true &&
      JSON.stringify(capacityBound) === JSON.stringify(capacityBefore));

  const impossibleDiscard = ExpeditionService.claimLoot(
    capacityBound, { coin: 8 }, { wine: 5 });
  ok('invalid discard rejects the whole claim and preserves the source byte-equivalently',
    !impossibleDiscard.ok && impossibleDiscard.reason === 'discard-exceeds-inventory' &&
      JSON.stringify(impossibleDiscard.expedition) === JSON.stringify(capacityBefore) &&
      JSON.stringify(capacityBound) === JSON.stringify(capacityBefore));

  section('0.9 World — generation, route, movement, landmarks, and recovery');
  const generated = WorldService.loadOrGenerate(null, 'unit-seed', 1, WorldService.Rules);
  const world = generated.world;
  ok('first expedition generates a valid 41x41 versioned map with centered home',
    generated.ok && generated.generated && world.width === 41 && world.height === 41 &&
      world.home.x === 20 && world.home.y === 20 && world.generatorVersion === 1 &&
      WorldService.validate(world).length === 0);
  const route = WorldService.progressionRoute(world);
  ok('generated map has all six landmarks and a recoverable ordered progression route',
    Object.keys(world.landmarks).length === 6 && Array.isArray(route) && route.length > 6 &&
      WorldService.LandmarkDefinitions.every(definition => world.landmarks[definition.id]));
  ok('World landmark lifecycle mirrors the setpiece registry',
    WorldService.LandmarkDefinitions.find(definition => definition.id === 'abandoned-loom').oneShot === false &&
      world.landmarks['abandoned-loom'].oneShot === false &&
      WorldService.LandmarkDefinitions.filter(definition => definition.id !== 'abandoned-loom')
        .every(definition => definition.oneShot === true && world.landmarks[definition.id].oneShot === true));
  const duplicate = WorldService.loadOrGenerate(null, 'unit-seed', 1, WorldService.Rules);
  ok('same seed and generator version reproduce terrain, landmarks, and route exactly',
    JSON.stringify(duplicate.world.rows) === JSON.stringify(world.rows) &&
      JSON.stringify(duplicate.world.landmarks) === JSON.stringify(world.landmarks) &&
      JSON.stringify(WorldService.progressionRoute(duplicate.world)) === JSON.stringify(route));

  const active = ExpeditionService.embark(
    { wine: 20, cloth: 0, coin: 0, charm: 0 }, {},
    { inventory: { wine: 20, cloth: 0, coin: 0, charm: 0 } },
    { safeReturnPoint: world.home }
  ).expedition;
  const firstTarget = route[1];
  const direction = firstTarget.x > world.position.x ? 'east'
    : firstTarget.x < world.position.x ? 'west'
      : firstTarget.y > world.position.y ? 'south' : 'north';
  const moved = WorldService.move(world, active, direction);
  ok('accepted orthogonal move consumes one wine, moves one cell, and reveals radius two',
    moved.ok && moved.expedition.inventory.wine === 19 &&
      Math.abs(moved.world.position.x - world.position.x) + Math.abs(moved.world.position.y - world.position.y) === 1 &&
      moved.world.revealed.length >= world.revealed.length && WorldService.validate(moved.world).length === 0);

  const blockedWorld = clone(world);
  blockedWorld.rows = Array.from({ length: 41 }, () => '.'.repeat(41));
  const east = { x: blockedWorld.position.x + 1, y: blockedWorld.position.y };
  blockedWorld.rows[east.y] = blockedWorld.rows[east.y].slice(0, east.x) + '#' + blockedWorld.rows[east.y].slice(east.x + 1);
  const blockedSnapshot = JSON.stringify({ world: blockedWorld, expedition: active });
  const blocked = WorldService.move(blockedWorld, active, 'east');
  ok('blocked move reports terrain and preserves position, reveal, and supplies byte-for-byte',
    !blocked.ok && blocked.reason === 'terrain-blocked' &&
      JSON.stringify({ world: blocked.world, expedition: blocked.expedition }) === blockedSnapshot);

  const refugeWorld = clone(world);
  refugeWorld.position = clone(refugeWorld.landmarks['lantern-house'].coordinate);
  const refuge = WorldService.activateLandmark(refugeWorld, 'lantern-house');
  const revisited = WorldService.activateLandmark(refuge.world, 'lantern-house');
  ok('safe refuge persists a return point and a cleared one-shot revisit outcome',
    refuge.ok && refuge.outcome === 'safe-return-activated' &&
      refuge.safeReturnPoint.x === refugeWorld.position.x && revisited.ok &&
      revisited.outcome === 'cleared' && revisited.replay === false);

  const repeatableWorld = clone(refuge.world);
  repeatableWorld.position = clone(repeatableWorld.landmarks['abandoned-loom'].coordinate);
  const loomOffered = WorldService.activateLandmark(repeatableWorld, 'abandoned-loom');
  const loomCompleted = completeLandmarkFixture(loomOffered.world, 'abandoned-loom', 500);
  const loomReplayed = WorldService.activateLandmark(loomCompleted.world, 'abandoned-loom');
  ok('Abandoned Loom completes with repeatable lifecycle and can be offered again',
    loomOffered.ok && loomOffered.outcome === 'setpiece-offered' && loomOffered.replay === false &&
      loomCompleted.ok && loomCompleted.outcome === 'cooldown' &&
      loomCompleted.world.landmarks['abandoned-loom'].completedAt === 500 &&
      loomReplayed.ok && loomReplayed.outcome === 'setpiece-offered' && loomReplayed.replay === true &&
      loomReplayed.world.landmarks['abandoned-loom'].status === 'in-progress' &&
      WorldService.validate(loomReplayed.world).length === 0);

  const lifecycleCorruption = clone(world);
  lifecycleCorruption.landmarks['abandoned-loom'].oneShot = true;
  ok('World validation rejects landmark lifecycle metadata that diverges from the registry',
    WorldService.validate(lifecycleCorruption).some(error => /definition is incompatible/.test(error)));

  const malformed = clone(world);
  malformed.position = { x: -1, y: -1 };
  const malformedSource = JSON.stringify(malformed);
  const recovered = WorldService.loadOrGenerate(malformed, malformed.seed, malformed.generatorVersion, WorldService.Rules);
  const recoveredAgain = WorldService.loadOrGenerate(malformed, malformed.seed, malformed.generatorVersion, WorldService.Rules);
  ok('malformed persisted World state regenerates deterministically without mutating its source',
    recovered.ok && recovered.recovered && recovered.sourcePreserved && recovered.world.position.x === 20 &&
      WorldService.validate(recovered.world).length === 0 && JSON.stringify(malformed) === malformedSource &&
      JSON.stringify(recoveredAgain.world) === JSON.stringify(recovered.world));

  const malformedWorldValues = [
    null, [], 'world', 7,
    { width: 41, height: 41, rows: {}, landmarks: [], revealed: {}, visitedLandmarks: {}, clearedLandmarks: {} }
  ];
  let worldValidationSafe = true;
  malformedWorldValues.forEach(value => {
    try {
      if (!Array.isArray(WorldService.validate(value)) || WorldService.validate(value).length === 0) worldValidationSafe = false;
    } catch (error) { worldValidationSafe = false; }
  });
  ok('World validation rejects arbitrary untrusted shapes without throwing', worldValidationSafe);

  const malformedExpeditionValues = [
    null, [], 'expedition',
    { status: 'active', inventory: [], equipment: {}, safeReturnPoint: [], capacity: 0 }
  ];
  let expeditionValidationSafe = true;
  malformedExpeditionValues.forEach(value => {
    try {
      if (!Array.isArray(ExpeditionService.validate(value)) || ExpeditionService.validate(value).length === 0) {
        expeditionValidationSafe = false;
      }
    } catch (error) { expeditionValidationSafe = false; }
  });
  ok('Expedition validation rejects arbitrary untrusted shapes without throwing', expeditionValidationSafe);

  const forcedFallbackRules = Object.assign({}, WorldService.Rules, {
    HOME: clone(WorldService.Rules.HOME),
    MAX_GENERATION_ATTEMPTS: 2,
    BLOCKED_RATE: 1,
    HAZARD_RATE: 0,
    MIN_PASSABLE_RATIO: 1
  });
  const fallbackFirst = WorldService.loadOrGenerate(null, 'forced-fallback', 1, forcedFallbackRules);
  const fallbackSecond = WorldService.loadOrGenerate(null, 'forced-fallback', 1, forcedFallbackRules);
  const fallbackRoute = fallbackFirst.ok && WorldService.progressionRoute(fallbackFirst.world);
  ok('forced fallback is deterministic and preserves all 41x41 route, passability, and landmark invariants',
    fallbackFirst.ok && fallbackFirst.fallback && fallbackFirst.world.generatedByFallback === true &&
      JSON.stringify(fallbackFirst.world) === JSON.stringify(fallbackSecond.world) &&
      fallbackFirst.world.width === 41 && fallbackFirst.world.height === 41 &&
      WorldService.tileAt(fallbackFirst.world, fallbackFirst.world.home) !== '#' &&
      WorldService.tileAt(fallbackFirst.world, fallbackFirst.world.position) !== '#' &&
      Array.isArray(fallbackRoute) && fallbackRoute.length > 0 &&
      WorldService.validate(fallbackFirst.world, forcedFallbackRules).length === 0);
};
