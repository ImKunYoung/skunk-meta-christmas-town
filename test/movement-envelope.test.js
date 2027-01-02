import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import { RUN_SPEED, WALK_SPEED } from '../shared/navigation-shared.js';
import { createCharacter, createCharacterSystem } from '../src/character.js';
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
  MOVE_SHARP_TURN_RATE,
} from '../src/movement-envelope.js';
import { createLazyCharacterController } from '../src/world.js';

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

test('hud-session wires scalar speed envelope into walk, clearInput, sitting, boarding, and click-to-move with MOVE_SEND_INTERVAL_MS throttle', () => {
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
  assert.match(walkMatch[0], /time - lastMove >= MOVE_SEND_INTERVAL_MS/);
  assert.match(walkMatch[0], /envelope\.distance/);
  assert.doesNotMatch(walkMatch[0], /\bdt \* speed\b/);
  assert.doesNotMatch(walkMatch[0], /\bdt \* envelope\.speed\b/);
  assert.match(walkMatch[0], /discreteLocalAngle/);
  assert.match(walkMatch[0], /moveEnvelope\.getHeading\(\)\s*!==\s*null/);
  assert.match(walkMatch[0], /discreteTurn/);
});

test('analytic distance integral matches exact coast (0.2510 m) and 0.5s acceleration (2.1860 m) across 30Hz, 60Hz, 120Hz, and 240Hz', () => {
  const rates = [30, 60, 120, 240];
  const exactCoast = (RUN_SPEED - MOVE_REST_SPEED_EPS) / MOVE_DECEL_RATE;
  assert.ok(Math.abs(exactCoast - 0.251) < 1e-6);

  for (const hz of rates) {
    const dt = 1 / hz;
    const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
    // Reach RUN_SPEED cleanly.
    env.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
    assert.ok(Math.abs(env.getSpeed() - RUN_SPEED) < 1e-9);

    let totalCoast = 0;
    for (let i = 0; i < hz * 2; i++) {
      const res = env.step({ dt, active: false });
      totalCoast += res.distance;
      if (res.speed === 0) break;
    }
    assert.equal(env.getSpeed(), 0);
    const relErr = Math.abs(totalCoast - exactCoast) / exactCoast;
    assert.ok(
      relErr < 0.005,
      `Coast distance at ${hz}Hz (${totalCoast} m) deviated by ${(relErr * 100).toFixed(4)}% from ${exactCoast} m`,
    );
    assert.ok(Math.abs(totalCoast - exactCoast) < 1e-9);
  }

  // Large single-frame dt during coast clamps at MOVE_REST_SPEED_EPS stopping point.
  const spikeEnv = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  spikeEnv.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  const spikeStop = spikeEnv.step({ dt: 0.5, active: false });
  assert.equal(spikeStop.speed, 0);
  assert.equal(spikeStop.coasting, false);
  assert.ok(
    Math.abs(spikeStop.distance - exactCoast) < 1e-9,
    `Expected clamped spike coast ${exactCoast}, got ${spikeStop.distance}`,
  );

  // 0.5s acceleration from rest to RUN_SPEED.
  const duration = 0.5;
  const exactAccel =
    RUN_SPEED * duration -
    (RUN_SPEED * (1 - Math.exp(-MOVE_ACCEL_RATE * duration))) / MOVE_ACCEL_RATE;
  assert.ok(Math.abs(exactAccel - 2.186) < 0.0001);

  for (const hz of rates) {
    const dt = 1 / hz;
    const steps = Math.round(duration * hz);
    const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
    let totalAccel = 0;
    for (let i = 0; i < steps; i++) {
      const res = env.step({ dt, active: true, targetSpeed: RUN_SPEED, heading: 0 });
      totalAccel += res.distance;
    }
    const relErr = Math.abs(totalAccel - exactAccel) / exactAccel;
    assert.ok(
      relErr < 0.005,
      `Accel distance at ${hz}Hz (${totalAccel} m) deviated by ${(relErr * 100).toFixed(4)}% from ${exactAccel} m`,
    );
    assert.ok(Math.abs(totalAccel - exactAccel) < 1e-9);
  }

  // Active deceleration ramp from RUN_SPEED to WALK_SPEED over 0.5s.
  const decelDuration = 0.5;
  const exactDecelRamp =
    WALK_SPEED * decelDuration +
    ((RUN_SPEED - WALK_SPEED) * (1 - Math.exp(-MOVE_DECEL_RATE * decelDuration))) / MOVE_DECEL_RATE;
  for (const hz of rates) {
    const dt = 1 / hz;
    const steps = Math.round(decelDuration * hz);
    const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
    env.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
    let totalDecel = 0;
    for (let i = 0; i < steps; i++) {
      const res = env.step({ dt, active: true, targetSpeed: WALK_SPEED, heading: 0 });
      totalDecel += res.distance;
    }
    assert.ok(Math.abs(totalDecel - exactDecelRamp) < 1e-9);
  }
});

test('cosine heading projection zeroes speed on 180-degree reversal and 90-degree turn and retains cos(30 deg) on shallow turn', () => {
  const dt = 1 / 60;
  const singleFrameRampFromZero = RUN_SPEED * (1 - Math.exp(-MOVE_ACCEL_RATE * dt));

  // 180-degree reversal at RUN_SPEED: prior speed projects to 0 before ramping up.
  const revEnv = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  revEnv.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  const revStep = revEnv.step({ dt, active: true, targetSpeed: RUN_SPEED, heading: Math.PI });
  assert.equal(revStep.angle, Math.PI);
  assert.ok(
    Math.abs(revStep.speed - singleFrameRampFromZero) < 1e-9,
    `Expected 180-deg reversal speed ${singleFrameRampFromZero}, got ${revStep.speed}`,
  );
  assert.ok(revStep.speed < 1.5, 'Single-frame reversal speed must stay bounded by accel ramp');

  // 90-degree turn at RUN_SPEED: prior speed projects to exact 0 before ramping up.
  const turn90ZeroDt = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  turn90ZeroDt.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  const zeroDtRes = turn90ZeroDt.step({
    dt: 0,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: Math.PI / 2,
  });
  assert.equal(zeroDtRes.speed, 0);
  assert.equal(zeroDtRes.distance, 0);

  const turn90Env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  turn90Env.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  const turn90Step = turn90Env.step({
    dt,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: Math.PI / 2,
  });
  assert.equal(turn90Step.angle, Math.PI / 2);
  assert.ok(
    Math.abs(turn90Step.speed - singleFrameRampFromZero) < 1e-9,
    `Expected 90-deg turn speed ${singleFrameRampFromZero}, got ${turn90Step.speed}`,
  );

  // Shallow 30-degree turn retains cos(30 deg) of prior speed.
  const turn30Env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  turn30Env.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  const turn30Projected = turn30Env.step({
    dt: 0,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: Math.PI / 6,
  });
  const expectedProjected = RUN_SPEED * Math.cos(Math.PI / 6);
  assert.ok(
    Math.abs(turn30Projected.speed - expectedProjected) < 1e-9,
    `Expected 30-deg projected speed ${expectedProjected}, got ${turn30Projected.speed}`,
  );
  const turn30Next = turn30Env.step({
    dt,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: Math.PI / 6,
  });
  assert.ok(turn30Next.speed > expectedProjected && turn30Next.speed <= RUN_SPEED);
  assert.ok(turn30Next.distance > 0);
});

test('continuous 180-degree turns preserve full speed and distance across 15Hz to 240Hz and 100ms to 210ms spikes', () => {
  assert.equal(MOVE_SHARP_TURN_RATE, 20);

  // Fast continuous 180-degree turn over 0.30s (~10.47 rad/s < MOVE_SHARP_TURN_RATE).
  const turnDuration = 0.3;
  const exactDistance = RUN_SPEED * turnDuration;
  const rates = [15, 30, 60, 120, 240];

  for (const hz of rates) {
    const dt = 1 / hz;
    const steps = Math.round(turnDuration * hz);
    const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
    env.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
    assert.ok(Math.abs(env.getSpeed() - RUN_SPEED) < 1e-9);

    let totalDistance = 0;
    for (let i = 1; i <= steps; i++) {
      const heading = (Math.PI * i) / steps;
      const res = env.step({ dt, active: true, targetSpeed: RUN_SPEED, heading });
      totalDistance += res.distance;
      assert.ok(
        Math.abs(res.speed - RUN_SPEED) < 1e-9,
        `Expected full RUN_SPEED at ${hz}Hz step ${i}, got ${res.speed}`,
      );
    }
    const actualDuration = steps * dt;
    assert.ok(
      Math.abs(totalDistance - RUN_SPEED * actualDuration) < 1e-9,
      `Expected zero turning distance loss at ${hz}Hz (${totalDistance} vs ${RUN_SPEED * actualDuration})`,
    );
  }

  // Frame spikes of 100ms, 150ms, and 210ms during a continuous 0.30s 180-degree turn do not stall.
  const angularVelocity = Math.PI / turnDuration;
  for (const spikeDt of [0.1, 0.15, 0.21]) {
    const env = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
    env.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
    const preDt = 0.05;
    const postDt = turnDuration - preDt - spikeDt;
    const step1 = env.step({
      dt: preDt,
      active: true,
      targetSpeed: RUN_SPEED,
      heading: angularVelocity * preDt,
    });
    const spikeStep = env.step({
      dt: spikeDt,
      active: true,
      targetSpeed: RUN_SPEED,
      heading: angularVelocity * (preDt + spikeDt),
    });
    const step3 = env.step({
      dt: postDt,
      active: true,
      targetSpeed: RUN_SPEED,
      heading: Math.PI,
    });
    assert.ok(
      Math.abs(spikeStep.speed - RUN_SPEED) < 1e-9,
      `Expected no speed drop on ${spikeDt * 1000}ms spike, got ${spikeStep.speed}`,
    );
    const totalDistance = step1.distance + spikeStep.distance + step3.distance;
    assert.ok(
      Math.abs(totalDistance - exactDistance) < 1e-9,
      `Expected exact distance ${exactDistance} across ${spikeDt * 1000}ms spike, got ${totalDistance}`,
    );
  }
});

test('heading delta wraps across +-Math.PI boundary without false braking while preserving reversals', () => {
  const dt = 1 / 60;

  // Smooth sweep crossing +PI -> -PI (actual delta = +0.10 rad, rate = 6 rad/s < 20 rad/s).
  const posToNeg = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  posToNeg.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: Math.PI - 0.05 });
  const cross1 = posToNeg.step({
    dt,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: -Math.PI + 0.05,
  });
  assert.ok(
    Math.abs(cross1.speed - RUN_SPEED) < 1e-9,
    `Expected no false braking across +PI -> -PI, got ${cross1.speed}`,
  );

  // Smooth sweep crossing -PI -> +PI (actual delta = -0.10 rad, rate = 6 rad/s < 20 rad/s).
  const negToPos = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  negToPos.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: -Math.PI + 0.05 });
  const cross2 = negToPos.step({
    dt,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: Math.PI - 0.05,
  });
  assert.ok(
    Math.abs(cross2.speed - RUN_SPEED) < 1e-9,
    `Expected no false braking across -PI -> +PI, got ${cross2.speed}`,
  );

  // Equivalent wrapped angle (+2*PI shift) has zero angular delta even with discreteTurn: true.
  const wrapSame = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  wrapSame.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0.4 });
  const sameRes = wrapSame.step({
    dt,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: 0.4 + Math.PI * 2,
    discreteTurn: true,
  });
  assert.ok(Math.abs(sameRes.speed - RUN_SPEED) < 1e-9);

  // True 180-degree reversal across +-PI still zeroes speed before accelerating.
  const revWrap = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  revWrap.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: -Math.PI + 0.1 });
  const revRes = revWrap.step({
    dt,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: 0.1,
  });
  const expectedFromZero = RUN_SPEED * (1 - Math.exp(-MOVE_ACCEL_RATE * dt));
  assert.ok(Math.abs(revRes.speed - expectedFromZero) < 1e-9);
});

test('discreteTurn overrides and custom sharpTurnRate control cosine projection explicitly', () => {
  const dt = 1 / 60;

  // discreteTurn: true forces cosine projection even when angular turn rate is below sharpTurnRate.
  const forcedEnv = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  forcedEnv.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  const forcedRes = forcedEnv.step({
    dt: 0.21,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: Math.PI / 2,
    discreteTurn: true,
  });
  const expectedFromZero210ms = RUN_SPEED * (1 - Math.exp(-MOVE_ACCEL_RATE * 0.21));
  assert.ok(
    Math.abs(forcedRes.speed - expectedFromZero210ms) < 1e-9,
    `Expected discreteTurn:true to zero speed before ramping, got ${forcedRes.speed}`,
  );

  // discreteTurn: false skips cosine projection even for a single-frame 180-degree camera flick.
  const skippedEnv = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED });
  skippedEnv.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  const skippedRes = skippedEnv.step({
    dt,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: Math.PI,
    discreteTurn: false,
  });
  assert.ok(
    Math.abs(skippedRes.speed - RUN_SPEED) < 1e-9,
    `Expected discreteTurn:false to preserve RUN_SPEED, got ${skippedRes.speed}`,
  );
  assert.ok(Math.abs(skippedRes.distance - RUN_SPEED * dt) < 1e-9);

  // Custom sharpTurnRate option adjusts the implicit rate threshold when discreteTurn is omitted.
  const customEnv = createScalarSpeedEnvelope({ maxSpeed: RUN_SPEED, sharpTurnRate: 5 });
  customEnv.step({ dt: 5, active: true, targetSpeed: RUN_SPEED, heading: 0 });
  // 0.2 rad over 0.02 s = 10 rad/s >= 5 rad/s -> projects by cos(0.2).
  const customStep = customEnv.step({
    dt: 0.02,
    active: true,
    targetSpeed: RUN_SPEED,
    heading: 0.2,
  });
  const projectedStart = RUN_SPEED * Math.cos(0.2);
  const alpha = 1 - Math.exp(-MOVE_ACCEL_RATE * 0.02);
  const expectedCustomSpeed = projectedStart + (RUN_SPEED - projectedStart) * alpha;
  assert.ok(
    Math.abs(customStep.speed - expectedCustomSpeed) < 1e-9,
    `Expected custom sharpTurnRate projection (${expectedCustomSpeed}), got ${customStep.speed}`,
  );
});

test('hud-session resets moveEnvelope and snaps local visuals on position and teleport events', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const positionMatch = hudSrc.match(/case 'position':[\s\S]*?(?=case 'teleport':)/);
  assert.ok(positionMatch, "Expected case 'position' in src/hud-session.js");
  assert.match(positionMatch[0], /moveEnvelope\.reset\(\)/);
  assert.match(positionMatch[0], /world\.snapLocalVisuals\(self\)/);

  const teleportMatch = hudSrc.match(/case 'teleport':\s*\{[\s\S]*?updatePlace\(\);/);
  assert.ok(teleportMatch, "Expected case 'teleport' in src/hud-session.js");
  assert.match(teleportMatch[0], /moveEnvelope\.reset\(\)/);
  assert.match(teleportMatch[0], /world\.snapLocalVisuals\(self\)/);

  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');
  const snapVisualsMatch = worldSrc.match(/snapLocalVisuals\(player\)\s*\{[\s\S]*?\n {4}\},/);
  assert.ok(snapVisualsMatch, 'Expected snapLocalVisuals(player) in src/world.js');
  assert.match(snapVisualsMatch[0], /displayFloor = Number\.isFinite\(player\.floor\)/);
  assert.match(snapVisualsMatch[0], /characters\.snapLocal\(player,\s*sitting\)/);
});

test('character snap and lazy character controller snapLocal eliminate post-teleport avatar streaking', async () => {
  const makeNode = () => ({
    className: '',
    textContent: '',
    hidden: false,
    style: { setProperty() {} },
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {},
    getAttribute: () => null,
    removeAttribute() {},
    appendChild(child) {
      return child;
    },
    append() {},
    remove() {},
  });
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement: () => makeNode(),
    createElementNS: () => makeNode(),
  };

  try {
    const names = makeNode();
    const scene = new THREE.Scene();

    // Standalone createCharacter.snap immediately snaps root position and rotation.
    const avatar = createCharacter(scene, names, {
      id: 'self',
      name: 'Coco',
      color: '#ff9900',
      x: 0,
      north: 0,
      floor: 0,
      angle: 0,
      sitting: false,
    });
    avatar.snap({ x: 42, north: 18, floor: 0.4, angle: 1.25, sitting: false });
    const root = scene.children[0];
    assert.ok(root, 'Expected avatar root in scene');
    assert.equal(root.position.x, 42);
    assert.equal(root.position.y, 0.4);
    assert.equal(root.position.z, -18);
    assert.equal(root.rotation.y, -1.25);

    // Calling animate immediately after snap keeps avatar at exact snapped position (zero streaking).
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(42, 3, -10);
    camera.lookAt(42, 1, -18);
    camera.updateMatrixWorld();
    avatar.animate(camera, 800, 600, 1 / 60, false);
    assert.equal(root.position.x, 42);
    assert.equal(root.position.y, 0.4);
    assert.equal(root.position.z, -18);
    assert.equal(root.rotation.y, -1.25);
    avatar.dispose();

    // Batched createCharacterSystem.createLocalAvatar exposes snap().
    const sysScene = new THREE.Scene();
    const sys = createCharacterSystem(sysScene, names);
    const localBatched = sys.createLocalAvatar({
      id: 'self',
      name: 'Coco',
      color: '#ff9900',
      x: 1,
      north: 2,
      floor: 0,
      angle: 0,
      sitting: false,
    });
    assert.equal(typeof localBatched.snap, 'function');
    localBatched.snap({ x: -15, north: 25, floor: 0.3, angle: -0.5, sitting: false });
    localBatched.dispose();
    sys.clear();

    // createLazyCharacterController.snapLocal delegates to localAvatar.snap().
    const snapCalls = [];
    const controller = createLazyCharacterController(new THREE.Scene(), names, {
      getCameraMode: () => 'third-person',
      loadModule: async () => ({
        createCharacterSystem: () => ({
          createLocalAvatar: () => ({
            update() {},
            snap(payload) {
              snapCalls.push(payload);
            },
            setVisible() {},
            refreshLocale() {},
            animate() {},
            dispose() {},
          }),
          animate() {},
          clear() {},
          getActors: () => new Map(),
        }),
      }),
    });
    controller.setLocalPlayer({ id: 'self', x: 0, north: 0, floor: 0, angle: 0 });
    await controller.whenPendingLoad();
    controller.snapLocal({ x: 10, north: 20, floor: 0.35, angle: 0.8 }, false);
    assert.equal(snapCalls.length, 1);
    assert.deepEqual(snapCalls[0], {
      x: 10,
      north: 20,
      floor: 0.35,
      angle: 0.8,
      sitting: false,
    });
    controller.clear();
  } finally {
    globalThis.document = prevDocument;
  }
});
