import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMotionController, REDUCED_MOTION_QUERY } from '../src/motion.js';

function createMockMediaQuery(initialMatches = false, { legacy = false } = {}) {
  let matches = initialMatches;
  const listeners = new Set();
  const mql = {
    media: REDUCED_MOTION_QUERY,
    get matches() {
      return matches;
    },
    dispatch(nextMatches) {
      matches = nextMatches;
      const event = { matches, media: REDUCED_MOTION_QUERY };
      for (const fn of listeners) fn(event);
    },
    get listenerCount() {
      return listeners.size;
    },
  };
  if (legacy) {
    mql.addListener = (fn) => listeners.add(fn);
    mql.removeListener = (fn) => listeners.delete(fn);
  } else {
    mql.addEventListener = (type, fn) => {
      if (type === 'change') listeners.add(fn);
    };
    mql.removeEventListener = (type, fn) => {
      if (type === 'change') listeners.delete(fn);
    };
  }
  return mql;
}

test('initializes paused when prefers-reduced-motion: reduce matches', () => {
  let queried = null;
  const mql = createMockMediaQuery(true);
  const controller = createMotionController({
    matchMedia: (q) => {
      queried = q;
      return mql;
    },
  });
  assert.equal(queried, REDUCED_MOTION_QUERY);
  assert.equal(controller.paused, true);
  assert.equal(controller.userOverride, false);
  assert.deepEqual(controller.step(0.016), { ambientTime: 0, ambientDt: 0 });
  assert.deepEqual(controller.step(0.05), { ambientTime: 0, ambientDt: 0 });
  controller.dispose();
  assert.equal(mql.listenerCount, 0);
});

test('defaults to unpaused when matchMedia is unavailable', () => {
  const controller = createMotionController({ matchMedia: null });
  assert.equal(controller.paused, false);
  assert.deepEqual(controller.step(0.02), { ambientTime: 0.02, ambientDt: 0.02 });
});

test('follows OS reduced-motion changes until an explicit in-session override is set', () => {
  const mql = createMockMediaQuery(false);
  const changes = [];
  const controller = createMotionController({
    matchMedia: () => mql,
    onChange: (state) => changes.push(state.paused),
  });

  assert.equal(controller.paused, false);
  mql.dispatch(true);
  assert.equal(controller.paused, true);
  assert.deepEqual(changes, [true]);

  mql.dispatch(false);
  assert.equal(controller.paused, false);
  assert.deepEqual(changes, [true, false]);

  // Explicit user toggle overrides subsequent OS media query changes.
  controller.toggle();
  assert.equal(controller.paused, true);
  assert.equal(controller.userOverride, true);
  assert.deepEqual(changes, [true, false, true]);

  mql.dispatch(false);
  assert.equal(controller.paused, true);
  assert.deepEqual(changes, [true, false, true]);

  controller.dispose();
});

test('freezes ambientTime when paused and resumes smoothly from paused timestamp', () => {
  const mql = createMockMediaQuery(false);
  const controller = createMotionController({ matchMedia: () => mql });

  assert.deepEqual(controller.step(0.05), { ambientTime: 0.05, ambientDt: 0.05 });
  assert.deepEqual(controller.step(0.05), { ambientTime: 0.1, ambientDt: 0.05 });

  controller.toggle();
  assert.equal(controller.paused, true);
  assert.deepEqual(controller.step(0.05), { ambientTime: 0.1, ambientDt: 0 });
  assert.deepEqual(controller.step(0.05), { ambientTime: 0.1, ambientDt: 0 });

  controller.toggle();
  assert.equal(controller.paused, false);
  const resumed = controller.step(0.025);
  assert.ok(Math.abs(resumed.ambientTime - 0.125) < 1e-9);
  assert.equal(resumed.ambientDt, 0.025);
  controller.dispose();
});

test('supports legacy MediaQueryList addListener/removeListener fallback', () => {
  const mql = createMockMediaQuery(false, { legacy: true });
  const controller = createMotionController({ matchMedia: () => mql });
  assert.equal(mql.listenerCount, 1);
  mql.dispatch(true);
  assert.equal(controller.paused, true);
  controller.dispose();
  assert.equal(mql.listenerCount, 0);
});
