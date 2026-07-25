'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const fc = require('fast-check');

const PROPERTY_SEED = 104729;
const PROPERTY_CASES = 250;
const GAME_ROOT = path.resolve(__dirname, '..');

function loadRegisteredContent() {
  const context = { console };
  context.window = context;
  context.global = context;
  vm.createContext(context);

  function load(relativePath) {
    vm.runInContext(
      fs.readFileSync(path.join(GAME_ROOT, relativePath), 'utf8'),
      context,
      { filename: relativePath }
    );
  }

  load('script/content_registry.js');
  load('script/events.js');
  fs.readdirSync(path.join(GAME_ROOT, 'script', 'events'))
    .filter(fileName => fileName.endsWith('.js'))
    .sort()
    .forEach(fileName => load(path.join('script', 'events', fileName)));
  context.ContentRegistry.discoverEvents(context.Events);

  return {
    registry: context.ContentRegistry,
    events: context.ContentRegistry.allEvents()
  };
}

function probabilityMapArbitrary(targets) {
  const targetArbitrary = fc.constantFrom(...targets);
  return fc.uniqueArray(fc.integer({ min: 1, max: 99 }), {
    minLength: 0,
    maxLength: 4
  }).chain(cuts => {
    const thresholds = cuts.slice().sort((left, right) => left - right).concat(100);
    return fc.array(targetArbitrary, {
      minLength: thresholds.length,
      maxLength: thresholds.length
    }).map(selectedTargets => {
      const probabilityMap = {};
      thresholds.forEach((threshold, index) => {
        probabilityMap[String(threshold / 100)] = selectedTargets[index];
      });
      return probabilityMap;
    });
  });
}

function validEventGraphArbitrary() {
  return fc.integer({ min: 1, max: 7 }).chain(sceneCount => {
    const sceneIds = ['start'];
    for (let index = 1; index < sceneCount; index += 1) {
      sceneIds.push(`scene-${index}`);
    }
    const targets = sceneIds.concat('end');
    const transitionArbitrary = fc.oneof(
      fc.constantFrom(...targets),
      probabilityMapArbitrary(targets)
    );

    return fc.array(
      fc.array(transitionArbitrary, { minLength: 0, maxLength: 3 }),
      { minLength: sceneCount, maxLength: sceneCount }
    ).map(extraTransitionsByScene => {
      const scenes = {};
      sceneIds.forEach((sceneId, sceneIndex) => {
        const buttons = {
          advance: {
            text: sceneIndex + 1 < sceneIds.length ? 'advance' : 'finish',
            nextScene: sceneIndex + 1 < sceneIds.length ? sceneIds[sceneIndex + 1] : 'end'
          }
        };
        extraTransitionsByScene[sceneIndex].forEach((nextScene, buttonIndex) => {
          buttons[`choice-${buttonIndex}`] = { text: 'choose', nextScene };
        });
        scenes[sceneId] = { text: ['generated'], buttons };
      });

      return {
        id: 'generated-scene-graph',
        scope: 'global',
        title: 'Generated Scene Graph',
        isAvailable: function () { return true; },
        scenes
      };
    });
  });
}

function targetsOf(nextScene) {
  return typeof nextScene === 'string' ? [nextScene] : Object.values(nextScene);
}

function assertProbabilityMap(registry, probabilityMap, label) {
  const entries = Object.keys(probabilityMap)
    .map(key => ({ threshold: Number(key), target: probabilityMap[key] }))
    .sort((left, right) => left.threshold - right.threshold);

  assert.ok(entries.length > 0, `${label} must not be empty`);
  let previous = 0;
  entries.forEach((entry, index) => {
    assert.ok(Number.isFinite(entry.threshold), `${label} threshold must be finite`);
    assert.ok(entry.threshold > previous, `${label} thresholds must be strictly increasing`);
    assert.ok(entry.threshold <= 1, `${label} threshold must not exceed 1`);

    const intervalSample = previous + ((entry.threshold - previous) / 2);
    assert.equal(
      registry.resolveNextScene(probabilityMap, intervalSample),
      entry.target,
      `${label} must resolve interval [${previous}, ${entry.threshold})`
    );
    if (index + 1 < entries.length) {
      assert.equal(
        registry.resolveNextScene(probabilityMap, entry.threshold),
        entries[index + 1].target,
        `${label} must route an exact threshold into the next interval`
      );
    }
    previous = entry.threshold;
  });
  assert.equal(previous, 1, `${label} must cover [0,1) with a final threshold of 1`);
}

function assertReachableButtonsAreTerminal(registry, event) {
  const sceneIds = new Set(Object.keys(event.scenes));
  const pending = ['start'];
  const visited = new Set();

  while (pending.length > 0) {
    const sceneId = pending.shift();
    if (visited.has(sceneId)) continue;
    visited.add(sceneId);
    const scene = event.scenes[sceneId];
    assert.ok(scene, `${event.id}: reachable scene ${sceneId} must exist`);

    Object.entries(scene.buttons || {}).forEach(([buttonId, button]) => {
      const label = `${event.id}.${sceneId}.${buttonId}`;
      assert.ok(
        Object.prototype.hasOwnProperty.call(button, 'nextScene'),
        `${label} must define nextScene`
      );
      if (button.nextScene && typeof button.nextScene === 'object') {
        assertProbabilityMap(registry, button.nextScene, label);
      }
      targetsOf(button.nextScene).forEach(target => {
        assert.ok(target === 'end' || sceneIds.has(target), `${label} targets missing scene ${target}`);
        if (target !== 'end') pending.push(target);
      });
    });
  }
}

function assertWithReproduction(property) {
  try {
    fc.assert(property, {
      seed: PROPERTY_SEED,
      numRuns: PROPERTY_CASES,
      verbose: true
    });
  } catch (error) {
    throw new Error(
      `Property 10 failed (seed=${PROPERTY_SEED}, numRuns=${PROPERTY_CASES}). ` +
      'Reproduce with: node --test test/scene_terminality.property.test.js\n' +
      (error && error.stack ? error.stack : String(error))
    );
  }
}

// **Validates: Requirements 7.3, 12.3**
test(`Property 10: scene terminality (seed=${PROPERTY_SEED}, cases=${PROPERTY_CASES})`, () => {
  const { registry, events } = loadRegisteredContent();
  assert.ok(events.length > 0, 'the registered event catalog must not be empty');
  assert.equal(registry.validateAll().length, 0, registry.validateAll().join('\n'));
  events.forEach(event => assertReachableButtonsAreTerminal(registry, event));

  assertWithReproduction(fc.property(validEventGraphArbitrary(), event => {
    const errors = registry.validateEvent(event);
    assert.equal(errors.length, 0, errors.join('\n'));
    assertReachableButtonsAreTerminal(registry, event);
  }));
});

// **Validates: Requirements 7.3, 12.3**
test('Property 10 examples: malformed graph and threshold definitions are rejected', () => {
  const { registry } = loadRegisteredContent();

  function eventWith(nextScene) {
    return {
      id: 'malformed-scene-graph',
      scope: 'global',
      title: 'Malformed Scene Graph',
      isAvailable: function () { return true; },
      scenes: {
        start: {
          text: ['malformed'],
          buttons: { choose: { text: 'choose', nextScene } }
        }
      }
    };
  }

  const examples = [
    {
      name: 'missing target',
      event: eventWith('missing-scene'),
      expected: 'unknown target "missing-scene"'
    },
    {
      name: 'probability map without final threshold',
      event: eventWith({ 0.25: 'end', 0.75: 'end' }),
      expected: 'final threshold of 1'
    },
    {
      name: 'numerically duplicate thresholds',
      event: eventWith({ '0.5': 'end', '0.50': 'end', 1: 'end' }),
      expected: 'strictly increasing'
    },
    {
      name: 'threshold outside the valid lower bound',
      event: eventWith({ 0: 'end', 1: 'end' }),
      expected: 'threshold must be in (0, 1]'
    }
  ];

  examples.forEach(example => {
    const errors = registry.validateEvent(example.event).join('\n');
    assert.ok(errors.includes(example.expected), `${example.name}:\n${errors}`);
  });
});
