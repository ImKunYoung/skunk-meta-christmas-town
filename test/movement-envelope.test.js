import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { RUN_SPEED, WALK_SPEED } from '../shared/navigation-shared.js';
import {
  computeJoystickSpeed,
  createHudTouchControlsController,
  JOYSTICK_DEAD_ZONE,
} from '../src/hud-touch-controls.js';
import { createMotionController } from '../src/motion.js';
import {
  createScalarSpeedEnvelope,
  MOVE_ACCEL_RATE,
  MOVE_DECEL_RATE,
  MOVE_REST_SPEED_EPS,
} from '../src/movement-envelope.js';

function createMockTouchDom() {
  const elements = new Map();
  const makeEl = (id, extra = {}) => {
    const listeners = new Map();
    const el = {
      id,
      hidden: false,
      dataset: {},
      style: { translate: '' },
      textContent: '',
      attributes: new Map(),
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      dispatch(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          fn({ type, preventDefault() {}, ...event });
        }
      },
      ...extra,
    };
    elements.set(id, el);
    return el;
  };

  const touchControls = makeEl('touch-controls');
  const joystick = makeEl('joystick', {
    clientWidth: 120,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 120, height: 120 }),
    setPointerCapture() {},
    hasPointerCapture: () => false,
    releasePointerCapture() {},
  });
  const joystickThumb = makeEl('joystick-thumb', { offsetWidth: 20 });
  makeEl('touch-ptt');
  makeEl('touch-ptt-label');
  makeEl('touch-mode-toggle');

  const doc = {
    activeElement: null,
    getElementById: (id) => elements.get(id) ?? null,
  };
  return { doc, elements, touchControls, joystick, joystickThumb };
}

test('scalar speed envelope ramps smoothly from 0 to target speed, is frame-rate independent, and caps at RUN_SPEED', () => {
  const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  assert.equal(env.getSpeed(), 0);

  // Frame 1 at 60Hz ramps up smoothly instead of snapping to WALK_SPEED.
  const first = env.step({ dt: 1 / 60, active: true, targetSpeed: WALK_SPEED, heading: 0 });
  assert.ok(first.speed > 0, 'Expected positive speed on frame 1');
  assert.ok(
    first.speed < WALK_SPEED * 0.5,
    `Expected smooth ramp on frame 1, got ${first.speed} m/s`,
  );
  assert.equal(first.angle, 0);
  assert.equal(first.coasting, false);

  // Monotonically approaches WALK_SPEED without overshooting.
  let prev = first.speed;
  for (let i = 0; i < 40; i++) {
    const next = env.step({ dt: 1 / 60, active: true, targetSpeed: WALK_SPEED, heading: 0 });
    assert.ok(next.speed >= prev, `Speed should increase monotonically (${prev} -> ${next.speed})`);
    assert.ok(next.speed <= WALK_SPEED + 1e-9);
    prev = next.speed;
  }
  assert.ok(
    Math.abs(prev - WALK_SPEED) < 0.02,
    `Expected convergence near WALK_SPEED, got ${prev}`,
  );

  // Frame-rate independence: 10 steps of 0.01s match 2 steps of 0.05s.
  const fine = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  const coarse = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  for (let i = 0; i < 10; i++) {
    fine.step({ dt: 0.01, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  }
  for (let i = 0; i < 2; i++) {
    coarse.step({ dt: 0.05, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  }
  assert.ok(
    Math.abs(fine.getSpeed() - coarse.getSpeed()) < 1e-9,
    `Expected frame-rate independent ramp (${fine.getSpeed()} vs ${coarse.getSpeed()})`,
  );

  // Never exceeds RUN_SPEED even if a larger targetSpeed is passed.
  const capped = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  for (let i = 0; i < 20; i++) {
    capped.step({ dt: 0.1, active: true, targetSpeed: RUN_SPEED * 3, heading: 0 });
  }
  assert.ok(capped.getSpeed() <= RUN_SPEED, `Speed must never exceed RUN_SPEED (${RUN_SPEED})`);
});

test('scalar speed envelope updates heading instantaneously on the same frame with zero lateral drift', () => {
  const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });

  // Build up forward speed along heading = 0 (north).
  for (let i = 0; i < 30; i++) {
    env.step({ dt: 1 / 60, active: true, targetSpeed: WALK_SPEED, heading: 0 });
  }
  assert.equal(env.getHeading(), 0);
  const speedBeforeTurn = env.getSpeed();
  assert.ok(speedBeforeTurn > 2.5);

  // Immediately turn 90 degrees right (heading = Math.PI / 2): same-frame heading, zero north drift.
  const rightHeading = Math.PI / 2;
  const turnFrame = env.step({
    dt: 1 / 60,
    active: true,
    targetSpeed: WALK_SPEED,
    heading: rightHeading,
  });
  assert.equal(turnFrame.angle, rightHeading);
  const dx = Math.sin(turnFrame.angle) * turnFrame.speed * (1 / 60);
  const dn = Math.cos(turnFrame.angle) * turnFrame.speed * (1 / 60);
  assert.ok(dx > 0, 'Expected immediate positive X displacement on right turn');
  assert.ok(Math.abs(dn) < 1e-12, `Expected zero lateral north drift, got ${dn}`);

  // Immediate 180-degree reversal (heading = -Math.PI / 2): same-frame reversal, zero drift.
  const reverseHeading = -Math.PI / 2;
  const reverseFrame = env.step({
    dt: 1 / 60,
    active: true,
    targetSpeed: WALK_SPEED,
    heading: reverseHeading,
  });
  assert.equal(reverseFrame.angle, reverseHeading);
  assert.ok(Math.sin(reverseFrame.angle) < -0.999999);
});

test('scalar speed envelope decays rapidly on release, snaps to zero below rest threshold, and resets immediately', () => {
  const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  const heading = 0.75;
  for (let i = 0; i < 30; i++) {
    env.step({ dt: 1 / 60, active: true, targetSpeed: WALK_SPEED, heading });
  }
  const peakSpeed = env.getSpeed();
  assert.ok(peakSpeed > 3.0);

  // On release, speed decays along last heading and snaps cleanly to 0.
  const release1 = env.step({ dt: 1 / 60, active: false });
  assert.equal(release1.angle, heading);
  assert.ok(release1.speed < peakSpeed);
  assert.ok(release1.speed > 0);
  assert.equal(release1.coasting, true);

  let stepsToStop = 1;
  while (env.getSpeed() > 0 && stepsToStop < 60) {
    env.step({ dt: 1 / 60, active: false });
    stepsToStop += 1;
  }
  assert.equal(env.getSpeed(), 0, 'Expected speed to snap to 0 below rest threshold');
  assert.ok(stepsToStop <= 20, `Expected quick braking (<20 frames), took ${stepsToStop}`);
  assert.ok(MOVE_DECEL_RATE > MOVE_ACCEL_RATE);

  // While actively holding a very slow touch joystick speed below MOVE_REST_SPEED_EPS, do not snap to 0.
  const slowTarget = MOVE_REST_SPEED_EPS * 0.5;
  const slowStep = env.step({ dt: 0.1, active: true, targetSpeed: slowTarget, heading: 0.2 });
  assert.ok(slowStep.speed > 0, 'Slow active micro-positioning must not be snapped to 0');

  // reset() immediately zeroes speed (used by clearInput, sitting, transit boarding, wall blocks).
  env.step({ dt: 0.2, active: true, targetSpeed: RUN_SPEED, heading: 1.0 });
  assert.ok(env.getSpeed() > 1.0);
  env.reset();
  assert.equal(env.getSpeed(), 0);
  assert.equal(env.getHeading(), null);
});

test('motion.paused disables post-release coasting while preserving continuous touch joystick speed curve', () => {
  const motion = createMotionController({ matchMedia: null });
  motion.setPaused(true);
  assert.equal(motion.paused, true);

  const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  for (let i = 0; i < 20; i++) {
    env.step({
      dt: 1 / 60,
      active: true,
      targetSpeed: WALK_SPEED,
      heading: 0.4,
      reducedMotion: motion.paused,
    });
  }
  assert.ok(env.getSpeed() > 2.0);

  // Releasing input with motion.paused = true immediately snaps speed to 0 (no coasting).
  const released = env.step({
    dt: 1 / 60,
    active: false,
    reducedMotion: motion.paused,
  });
  assert.equal(released.speed, 0);
  assert.equal(released.coasting, false);
  assert.equal(env.getSpeed(), 0);

  // Touch joystick continuous curve remains active regardless of motion.paused.
  const creep = computeJoystickSpeed(0.22, RUN_SPEED);
  assert.ok(
    creep > 0 && creep < 0.3,
    `Expected smooth low speed under reduced motion, got ${creep}`,
  );
  assert.equal(computeJoystickSpeed(1.0, RUN_SPEED), RUN_SPEED);
});

test('computeJoystickSpeed and moveStick map travel <= 0.15 to 0, smooth low speeds above 0.15, and RUN_SPEED at 1.0', () => {
  assert.equal(JOYSTICK_DEAD_ZONE, 0.15);
  assert.equal(computeJoystickSpeed(0, RUN_SPEED), 0);
  assert.equal(computeJoystickSpeed(0.1, RUN_SPEED), 0);
  assert.equal(computeJoystickSpeed(0.15, RUN_SPEED), 0);

  // Just above deadzone produces a gentle low creep instead of jumping to 3.25 m/s.
  const justAbove = computeJoystickSpeed(0.18, RUN_SPEED);
  assert.ok(justAbove > 0, 'Expected positive speed just above deadzone');
  assert.ok(
    justAbove < 0.2,
    `Expected smooth creep just above deadzone (< 0.2 m/s), got ${justAbove}`,
  );

  // Strictly increasing and capped at RUN_SPEED.
  let prev = 0;
  for (const travel of [0.16, 0.25, 0.4, 0.6, 0.8, 1.0]) {
    const speed = computeJoystickSpeed(travel, RUN_SPEED);
    assert.ok(speed > prev, `Expected speed(${travel})=${speed} > ${prev}`);
    assert.ok(speed <= RUN_SPEED);
    prev = speed;
  }
  assert.equal(computeJoystickSpeed(1.0, RUN_SPEED), RUN_SPEED);
  assert.equal(computeJoystickSpeed(1.5, RUN_SPEED), RUN_SPEED);

  // Exercise real createHudTouchControlsController moveStick pointer handling.
  // joystick clientWidth = 120, thumb offsetWidth = 20 => radius = 50, center = (60, 60).
  const { doc, elements, touchControls, joystick } = createMockTouchDom();
  const controller = createHudTouchControlsController({
    doc,
    get: (id) => elements.get(id) ?? null,
    hud: touchControls,
    chatInput: { blur() {} },
    coarsePointer: { matches: true },
    navInput: { touchMode: 'joystick' },
    walkSpeed: WALK_SPEED,
    runSpeed: RUN_SPEED,
    applyStaticLocale: () => {},
    getSelf: () => ({ x: 0, north: 0, floor: 0 }),
    getSocket: () => null,
    getVoice: () => null,
    getVoiceInitPromise: () => null,
    initVoiceForConnection: () => null,
    getSavedMicMode: () => 'mute',
    getMicState: () => 'off',
    getQuietMode: () => false,
    notifyMicUnavailableInQuietMode: () => {},
    isRoomMicsLockedForSelf: () => false,
    notifyMicLockedByHost: () => {},
    onBeforeUnmute: () => {},
    hasActiveOrPendingClickToMove: () => false,
    cancelClickToMove: () => {},
    setTouchMode: () => {},
    releaseHudFocus: () => {},
    announcer: { announcePolite() {}, resetKey() {} },
  });

  // Start drag at deadzone edge: travel = 7.5 / 50 = 0.15 => speed = 0.
  joystick.dispatch('pointerdown', {
    pointerId: 7,
    button: 0,
    pointerType: 'touch',
    clientX: 60,
    clientY: 60 - 7.5,
  });
  assert.equal(controller.getStick()?.speed, 0);

  // Nudge just past deadzone: travel = 10 / 50 = 0.20 => slow creep.
  joystick.dispatch('pointermove', {
    pointerId: 7,
    clientX: 60,
    clientY: 60 - 10,
  });
  const creepSpeed = controller.getStick()?.speed ?? -1;
  assert.ok(creepSpeed > 0 && creepSpeed < 0.25, `Expected low creep speed, got ${creepSpeed}`);

  // Full travel: distance = 50 => travel = 1.0 => RUN_SPEED.
  joystick.dispatch('pointermove', {
    pointerId: 7,
    clientX: 60,
    clientY: 10,
  });
  assert.equal(controller.getStick()?.speed, RUN_SPEED);

  controller.releaseStick();
  assert.equal(controller.getStick(), undefined);
});

test('hud-session wires scalar speed envelope into walk, clearInput, sitting, boarding, and click-to-move with 55ms throttle', () => {
  const src = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(src, /createScalarSpeedEnvelope\(\{\s*maxSpeed:\s*RUN_SPEED\s*\}\)/);

  const clearInputMatch = src.match(/function clearInput\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(clearInputMatch, 'Expected clearInput() in src/hud-session.js');
  assert.match(clearInputMatch[0], /moveEnvelope\.reset\(\)/);

  const walkMatch = src.match(/function walk\(dt, time\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(walkMatch, 'Expected walk(dt, time) in src/hud-session.js');
  assert.match(walkMatch[0], /moveEnvelope\.step\(/);
  assert.match(walkMatch[0], /reducedMotion:\s*motion\.paused/);
  assert.match(walkMatch[0], /navInput\.pendingWalk = null;\s*moveEnvelope\.reset\(\)/);
  assert.match(walkMatch[0], /time - lastMove >= 55/);
});
