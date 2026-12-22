import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMotionController, REDUCED_MOTION_QUERY } from '../src/motion.js';

function createMockMediaQuery(initialMatches = false) {
  let matches = initialMatches;
  const listeners = new Set();
  return {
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
    addEventListener(type, fn) {
      if (type === 'change') listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === 'change') listeners.delete(fn);
    },
  };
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
  assert.deepEqual(controller.step(0.016), {
    ambientTime: 0,
    ambientDt: 0,
    simTime: 0.016,
    simDt: 0.016,
  });
  const second = controller.step(0.05);
  assert.equal(second.ambientTime, 0);
  assert.equal(second.ambientDt, 0);
  assert.ok(Math.abs(second.simTime - 0.066) < 1e-9);
  assert.equal(second.simDt, 0.05);
  assert.ok(Math.abs(controller.simTime - 0.066) < 1e-9);
  controller.dispose();
  assert.equal(mql.listenerCount, 0);
});

test('defaults to unpaused when matchMedia is unavailable', () => {
  const controller = createMotionController({ matchMedia: null });
  assert.equal(controller.paused, false);
  assert.deepEqual(controller.step(0.02), {
    ambientTime: 0.02,
    ambientDt: 0.02,
    simTime: 0.02,
    simDt: 0.02,
  });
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

test('freezes ambientTime when paused while simTime keeps advancing, then resumes ambientTime smoothly', () => {
  const mql = createMockMediaQuery(false);
  const controller = createMotionController({ matchMedia: () => mql });

  assert.deepEqual(controller.step(0.05), {
    ambientTime: 0.05,
    ambientDt: 0.05,
    simTime: 0.05,
    simDt: 0.05,
  });
  assert.deepEqual(controller.step(0.05), {
    ambientTime: 0.1,
    ambientDt: 0.05,
    simTime: 0.1,
    simDt: 0.05,
  });

  controller.toggle();
  assert.equal(controller.paused, true);
  const paused1 = controller.step(0.05);
  assert.equal(paused1.ambientTime, 0.1);
  assert.equal(paused1.ambientDt, 0);
  assert.ok(Math.abs(paused1.simTime - 0.15) < 1e-9);
  assert.equal(paused1.simDt, 0.05);

  const paused2 = controller.step(0.05);
  assert.equal(paused2.ambientTime, 0.1);
  assert.equal(paused2.ambientDt, 0);
  assert.ok(Math.abs(paused2.simTime - 0.2) < 1e-9);
  assert.equal(paused2.simDt, 0.05);

  // Invalid or non-positive dt values are clamped to 0 for both clocks.
  const invalid = controller.step(-0.1);
  assert.equal(invalid.ambientDt, 0);
  assert.equal(invalid.simDt, 0);
  assert.ok(Math.abs(invalid.simTime - 0.2) < 1e-9);

  controller.toggle();
  assert.equal(controller.paused, false);
  const resumed = controller.step(0.025);
  assert.ok(Math.abs(resumed.ambientTime - 0.125) < 1e-9);
  assert.equal(resumed.ambientDt, 0.025);
  assert.ok(Math.abs(resumed.simTime - 0.225) < 1e-9);
  assert.equal(resumed.simDt, 0.025);
  controller.dispose();
});
