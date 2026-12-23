import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  HIDDEN_AFK_MS,
  IDLE_AFK_MS,
  isPresenceDimmed,
  isValidPresenceStatus,
  normalizePresenceStatus,
  PRESENCE_STATUSES,
  resolveEffectivePresence,
} from '../shared/presence.js';
import { createAfkTracker } from '../src/presence.js';

function createFakeClock() {
  let current = 0;
  let nextId = 1;
  const timers = new Map();

  return {
    now: () => current,
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, at: current + Math.max(0, ms) });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    advance(ms) {
      const target = current + ms;
      for (;;) {
        let earliestId = null;
        let earliest = null;
        for (const [id, entry] of timers) {
          if (entry.at <= target && (!earliest || entry.at < earliest.at)) {
            earliestId = id;
            earliest = entry;
          }
        }
        if (!earliest) break;
        timers.delete(earliestId);
        current = earliest.at;
        earliest.fn();
      }
      current = target;
    },
    pendingCount: () => timers.size,
  };
}

test('shared/presence validates, normalizes, and resolves effective presence precedence', () => {
  assert.deepEqual(PRESENCE_STATUSES, ['active', 'busy', 'away']);
  assert.equal(IDLE_AFK_MS, 180_000);
  assert.equal(HIDDEN_AFK_MS, 60_000);

  assert.equal(isValidPresenceStatus('active'), true);
  assert.equal(isValidPresenceStatus('busy'), true);
  assert.equal(isValidPresenceStatus('away'), true);
  assert.equal(isValidPresenceStatus('afk'), false);
  assert.equal(isValidPresenceStatus('invisible'), false);
  assert.equal(isValidPresenceStatus(null), false);

  assert.equal(normalizePresenceStatus('busy'), 'busy');
  assert.equal(normalizePresenceStatus('invalid'), 'active');
  assert.equal(normalizePresenceStatus(undefined), 'active');

  assert.equal(resolveEffectivePresence('active', false), 'active');
  assert.equal(resolveEffectivePresence('active', true), 'afk');
  assert.equal(resolveEffectivePresence('busy', false), 'busy');
  assert.equal(resolveEffectivePresence('busy', true), 'busy');
  assert.equal(resolveEffectivePresence('away', false), 'away');
  assert.equal(resolveEffectivePresence('away', true), 'away');

  assert.equal(isPresenceDimmed('active', false), false);
  assert.equal(isPresenceDimmed('busy', false), false);
  assert.equal(isPresenceDimmed('busy', true), false);
  assert.equal(isPresenceDimmed('active', true), true);
  assert.equal(isPresenceDimmed('away', false), true);
  assert.equal(isPresenceDimmed('away', true), true);
});

test('AFK tracker triggers after idle threshold and clears immediately on local activity', () => {
  const clock = createFakeClock();
  const events = [];
  const tracker = createAfkTracker({
    idleMs: 180_000,
    hiddenMs: 60_000,
    onAfkChange: (value) => events.push(value),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: clock.now,
    isHidden: () => false,
  });

  tracker.start();
  clock.advance(179_999);
  assert.equal(tracker.isAfk(), false);
  assert.deepEqual(events, []);

  clock.advance(1);
  assert.equal(tracker.isAfk(), true);
  assert.deepEqual(events, [true]);

  tracker.recordActivity();
  assert.equal(tracker.isAfk(), false);
  assert.deepEqual(events, [true, false]);

  clock.advance(100_000);
  tracker.recordActivity();
  clock.advance(100_000);
  assert.equal(tracker.isAfk(), false, 'activity resets the 3-minute idle timer');

  clock.advance(80_000);
  assert.equal(tracker.isAfk(), true);
  assert.deepEqual(events, [true, false, true]);

  tracker.stop();
  assert.equal(clock.pendingCount(), 0);
  assert.equal(tracker.isAfk(), false);
});

test('AFK tracker triggers after 60s in a hidden tab and cancels if visible before threshold', () => {
  const clock = createFakeClock();
  let hidden = false;
  const events = [];
  const tracker = createAfkTracker({
    idleMs: 180_000,
    hiddenMs: 60_000,
    onAfkChange: (value) => events.push(value),
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    now: clock.now,
    isHidden: () => hidden,
  });

  tracker.start();
  clock.advance(10_000);
  hidden = true;
  tracker.handleVisibilityChange(true);

  clock.advance(30_000);
  assert.equal(tracker.isAfk(), false);

  hidden = false;
  tracker.handleVisibilityChange(false);
  clock.advance(40_000);
  assert.equal(tracker.isAfk(), false, 'returning before 60s cancels the hidden-tab AFK timer');

  hidden = true;
  tracker.handleVisibilityChange(true);
  clock.advance(60_000);
  assert.equal(tracker.isAfk(), true);
  assert.deepEqual(events, [true]);

  hidden = false;
  tracker.handleVisibilityChange(false);
  assert.equal(tracker.isAfk(), true, 'AFK stays active until the next local interaction');

  tracker.recordActivity();
  assert.equal(tracker.isAfk(), false);
  assert.deepEqual(events, [true, false]);
});
