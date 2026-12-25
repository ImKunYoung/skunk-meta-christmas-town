import assert from 'node:assert/strict';
import { test } from 'node:test';
import { backoffDelay, createReconnectController } from '../src/reconnect.js';

function createClock() {
  let nextId = 1;
  const timers = new Map();
  return {
    schedule(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    unschedule(id) {
      timers.delete(id);
    },
    pending() {
      return [...timers.entries()].map(([id, { ms }]) => ({ id, ms }));
    },
    flushNext() {
      const entry = timers.entries().next().value;
      if (!entry) return false;
      const [id, { fn }] = entry;
      timers.delete(id);
      fn();
      return true;
    },
  };
}

test('backoffDelay doubles per attempt and caps at maxDelayMs', () => {
  assert.equal(backoffDelay(1, 1000, 16000), 1000);
  assert.equal(backoffDelay(2, 1000, 16000), 2000);
  assert.equal(backoffDelay(3, 1000, 16000), 4000);
  assert.equal(backoffDelay(4, 1000, 16000), 8000);
  assert.equal(backoffDelay(5, 1000, 16000), 16000);
  assert.equal(backoffDelay(6, 1000, 16000), 16000);
});

test('retries with exponential backoff up to maxAttempts and enters offline state', () => {
  const clock = createClock();
  const attempts = [];
  const states = [];
  const controller = createReconnectController({
    maxAttempts: 3,
    baseDelayMs: 500,
    maxDelayMs: 4000,
    onAttempt: (n) => attempts.push(n),
    onStateChange: (s) => states.push(s),
    schedule: clock.schedule,
    unschedule: clock.unschedule,
  });

  controller.handleDisconnect();
  assert.deepEqual(
    clock.pending().map((t) => t.ms),
    [500],
  );
  assert.equal(states.at(-1).state, 'waiting');
  assert.equal(states.at(-1).attempt, 0);

  clock.flushNext();
  assert.deepEqual(attempts, [1]);
  assert.equal(states.at(-1).state, 'connecting');

  controller.handleDisconnect();
  assert.deepEqual(
    clock.pending().map((t) => t.ms),
    [1000],
  );
  clock.flushNext();
  assert.deepEqual(attempts, [1, 2]);

  controller.handleDisconnect();
  assert.deepEqual(
    clock.pending().map((t) => t.ms),
    [2000],
  );
  clock.flushNext();
  assert.deepEqual(attempts, [1, 2, 3]);

  controller.handleDisconnect();
  assert.equal(clock.pending().length, 0);
  assert.equal(states.at(-1).state, 'offline');
});

test('online event retries immediately while waiting or offline, and retryNow resets exhausted attempts', () => {
  const clock = createClock();
  const attempts = [];
  const controller = createReconnectController({
    maxAttempts: 2,
    baseDelayMs: 1000,
    onAttempt: (n) => attempts.push(n),
    schedule: clock.schedule,
    unschedule: clock.unschedule,
  });

  controller.handleDisconnect();
  assert.equal(clock.pending().length, 1);
  assert.equal(controller.handleOnline(), true);
  assert.equal(clock.pending().length, 0);
  assert.deepEqual(attempts, [1]);

  // While connecting, online or retryNow does not spawn a duplicate attempt
  assert.equal(controller.handleOnline(), false);
  assert.equal(controller.retryNow(), false);

  // Exhaust attempts
  controller.handleDisconnect();
  clock.flushNext();
  assert.deepEqual(attempts, [1, 2]);
  controller.handleDisconnect();
  assert.equal(controller.getState().state, 'offline');

  // Manual retryNow resets attempt counter and starts attempt 1 immediately
  assert.equal(controller.retryNow(), true);
  assert.deepEqual(attempts, [1, 2, 1]);

  // Connected resets everything
  controller.markConnected();
  assert.equal(controller.getState().state, 'idle');
  assert.equal(controller.getState().attempt, 0);
});

test('fail and cancel clear pending timers and fail does not auto-retry on online', () => {
  const clock = createClock();
  const attempts = [];
  const states = [];
  const controller = createReconnectController({
    maxAttempts: 3,
    baseDelayMs: 1000,
    onAttempt: (n) => attempts.push(n),
    onStateChange: (s) => states.push(s),
    schedule: clock.schedule,
    unschedule: clock.unschedule,
  });

  controller.handleDisconnect();
  assert.equal(clock.pending().length, 1);
  controller.fail('status.districtFull');
  assert.equal(clock.pending().length, 0);
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).errorKey, 'status.districtFull');
  assert.equal(controller.getState().errorKey, 'status.districtFull');

  // Calling fail() with no argument falls back to the localized generic error key
  controller.fail();
  assert.equal(states.at(-1).state, 'error');
  assert.equal(states.at(-1).errorKey, 'connection.error');
  assert.equal(controller.getState().errorKey, 'connection.error');

  // Browser online event should not auto-retry after fatal room error
  assert.equal(controller.handleOnline(), false);
  assert.deepEqual(attempts, []);

  // Manual Retry now still works
  assert.equal(controller.retryNow(), true);
  assert.deepEqual(attempts, [1]);
  assert.equal(controller.getState().errorKey, '');

  // Cancel clears any pending timers and returns to idle
  controller.handleDisconnect();
  assert.equal(clock.pending().length, 1);
  controller.cancel();
  assert.equal(clock.pending().length, 0);
  assert.equal(controller.getState().state, 'idle');
  assert.equal(controller.getState().errorKey, '');
});
