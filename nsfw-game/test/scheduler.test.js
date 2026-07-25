'use strict';

const RuntimeScheduler = require(process.cwd() + '/script/scheduler.js');

function same(actual, expected) {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function runSchedulerTests({ ok, section }) {
  const { Scheduler, manualClock, seededRng } = RuntimeScheduler;

  section('Scheduler — fake clock and logical timer keys');

  let clock = manualClock(1000);
  let calls = [];
  clock.setTimeout(() => calls.push(['late', clock.now()]), 20);
  clock.setTimeout(() => calls.push(['early', clock.now()]), 10);
  ok('manual clock starts at the injected timestamp', clock.now() === 1000);
  ok('manual clock does not execute timers before they are due',
    clock.advanceBy(9) === 0 && calls.length === 0);
  ok('manual clock executes due callbacks in timestamp order',
    clock.advanceBy(11) === 2 && same(calls, [['early', 1010], ['late', 1020]]));
  ok('manual clock reaches the requested final timestamp', clock.now() === 1020);

  clock = manualClock(0);
  const cancelledHandle = clock.setTimeout(() => calls.push('cancelled'), 1);
  clock.clearTimeout(cancelledHandle);
  ok('manual clock cancellation removes pending callbacks',
    clock.pendingCount() === 0 && clock.advanceBy(1) === 0);

  clock = manualClock(0);
  let scheduler = new Scheduler({ clock, rng: seededRng('logical-keys') });
  const fired = [];
  scheduler.schedule('event.next', 10, () => fired.push('old'), { scope: 'events' });
  scheduler.schedule('event.next', 20, () => fired.push('replacement'), { scope: 'events' });
  ok('scheduling the same logical key keeps one pending timer',
    scheduler.isScheduled('event.next') && clock.pendingCount() === 1);
  clock.advanceTo(10);
  ok('replacing a logical key prevents the previous callback', fired.length === 0);
  clock.advanceTo(20);
  ok('replacement callback fires once and removes its key',
    same(fired, ['replacement']) && !scheduler.isScheduled('event.next'));

  scheduler.schedule('cancel.me', 30, () => fired.push('cancelled'));
  ok('cancel reports and removes an existing key', scheduler.cancel('cancel.me') === true);
  ok('cancel is idempotent for a missing key', scheduler.cancel('cancel.me') === false);
  clock.advanceTo(30);
  ok('cancelled scheduler callbacks never fire', !fired.includes('cancelled'));

  scheduler.schedule('den.candles', 40, () => fired.push('den'), { scope: 'den' });
  scheduler.schedule('den.atmosphere', 40, () => fired.push('atmosphere'), { scope: 'den' });
  scheduler.schedule('events.random', 40, () => fired.push('event'), { scope: 'events' });
  ok('scope disposal returns the number of cancelled timers', scheduler.disposeScope('den') === 2);
  clock.advanceTo(40);
  ok('scope disposal leaves timers from other scopes active',
    same(fired, ['replacement', 'event']));

  section('Scheduler — timestamp restoration and catch-up');

  clock = manualClock(3500);
  scheduler = new Scheduler({ clock, rng: seededRng('income') });
  let income = 5;
  const tickBatches = [];
  scheduler.repeat('income.host', 1000, tick => {
    tickBatches.push(tick.ticks);
    income += tick.ticks * 2;
  }, { scope: 'income', lastRunAt: 0 });
  ok('restored repeat is immediately due when its timestamp is in the past',
    scheduler.scheduledAt('income.host') === 1000);
  clock.advanceBy(0);
  ok('restored repeat catches up elapsed income in one arithmetic batch',
    income === 11 && same(tickBatches, [3]));
  ok('catch-up advances from the last complete persisted interval',
    scheduler.scheduledAt('income.host') === 4000);
  clock.advanceBy(499);
  ok('partial intervals do not produce income', income === 11);
  clock.advanceBy(1);
  ok('the next complete interval produces exactly one further tick',
    income === 13 && same(tickBatches, [3, 1]));

  scheduler.repeat('income.host', 1000, tick => {
    tickBatches.push(tick.ticks);
    income += tick.ticks * 2;
  }, { scope: 'income', lastRunAt: 4000 });
  ok('restoring the same income key replaces rather than fans out', clock.pendingCount() === 1);
  clock.advanceTo(5000);
  ok('a replaced income timer still applies one tick only',
    income === 15 && same(tickBatches, [3, 1, 1]));

  let overdueCalls = 0;
  scheduler.schedule('cooldown.attack', 4500, () => { overdueCalls++; }, { scope: 'cooldown' });
  clock.advanceBy(0);
  ok('an expired restored cooldown resolves once without waiting real time',
    overdueCalls === 1 && !scheduler.isScheduled('cooldown.attack'));
  scheduler.dispose();

  section('Scheduler — injectable deterministic RNG');

  const rngA = seededRng('same-seed');
  const rngB = seededRng('same-seed');
  const rngC = seededRng('other-seed');
  const sequenceA = Array.from({ length: 8 }, () => rngA.next());
  const sequenceB = Array.from({ length: 8 }, () => rngB.next());
  const sequenceC = Array.from({ length: 8 }, () => rngC.next());
  ok('equal seeds reproduce the same RNG sequence', same(sequenceA, sequenceB));
  ok('different seeds produce a different RNG sequence', !same(sequenceA, sequenceC));
  ok('seeded RNG values remain in [0, 1)',
    sequenceA.every(value => value >= 0 && value < 1));

  clock = manualClock(0);
  const injected = [0.25, 0.75];
  scheduler = new Scheduler({ clock, rng: { next: () => injected.shift() } });
  ok('scheduler consumes the injected RNG adapter',
    scheduler.random() === 0.25 && scheduler.random() === 0.75);

  let invalidRejected = false;
  scheduler = new Scheduler({ clock, rng: { next: () => NaN } });
  try { scheduler.random(); } catch (error) { invalidRejected = error instanceof RangeError; }
  ok('scheduler rejects invalid adapter RNG output', invalidRejected);

  scheduler.dispose();
  ok('scheduler disposal clears all remaining timers', clock.pendingCount() === 0);
}

module.exports = runSchedulerTests;

if (require.main === module) {
  let passed = 0;
  let failed = 0;
  runSchedulerTests({
    section: title => console.log('\n── ' + title),
    ok: (label, condition, detail) => {
      if (condition) {
        console.log('  ✓ ' + label);
        passed++;
      } else {
        console.error('  ✗ ' + label + (detail ? ' — ' + detail : ''));
        failed++;
      }
    }
  });
  console.log(`\n  Results: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}
