import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as movementConstants from '../shared/movement-constants.js';
import {
  CREDIT_SPEED_MARGIN,
  EYE_HEIGHT,
  FLOOR_EPSILON,
  FLOOR_SMOOTH_EPSILON,
  FLOOR_SMOOTH_RATE,
  FLOOR_SMOOTH_SNAP_THRESHOLD,
  HOLD_PITCH_SPEED,
  HOLD_YAW_SPEED,
  MAX_CREDIT,
  MAX_FRAME_STEP_SECONDS,
  MOVE_SEND_INTERVAL_MS,
  PLAYER_HEIGHT,
  PLAYER_RADIUS,
  RUN_SPEED,
  SIT_EYE_HEIGHT,
  SIT_MOVE_TOLERANCE,
  STEP_HEIGHT,
  SUPPORT_RANGE,
  SWEEP_RISE,
  SWEEP_SPACING,
  WALK_SPEED,
} from '../shared/movement-constants.js';
import { RUN_SPEED as navRunSpeed, WALK_SPEED as navWalkSpeed } from '../shared/navigation.js';
import {
  RUN_SPEED as coreRunSpeed,
  WALK_SPEED as coreWalkSpeed,
} from '../shared/navigation-core.js';
import {
  RUN_SPEED as sharedRunSpeed,
  WALK_SPEED as sharedWalkSpeed,
} from '../shared/navigation-shared.js';
import { getThirdPersonMinCameraY, stepDisplayFloor } from '../src/world.js';

function simulateFloorSteps(startFloor, targetFloor, duration, hz, options) {
  const stepCount = Math.round(duration * hz);
  const dt = duration / stepCount;
  let current = startFloor;
  for (let i = 0; i < stepCount; i++) {
    current = stepDisplayFloor(current, targetFloor, dt, options);
  }
  return current;
}

test('stepDisplayFloor damps 11cm walkway seam steps smoothly with frame-rate parity', () => {
  const startFloor = 4.0;
  const targetFloor = 4.11;

  // Single 60Hz frame moves partway without snapping the entire 11cm jump.
  const firstStep = stepDisplayFloor(startFloor, targetFloor, 1 / 60);
  assert.ok(firstStep > startFloor, 'first frame should advance toward target floor');
  assert.ok(firstStep < targetFloor, 'first frame should not snap an 11cm seam in one frame');
  const expectedFirst =
    startFloor + (targetFloor - startFloor) * (1 - Math.exp(-FLOOR_SMOOTH_RATE / 60));
  assert.ok(Math.abs(firstStep - expectedFirst) < 1e-12);

  // Across 30Hz, 60Hz, and 120Hz over 0.15s, exponential smoothing converges identically.
  const duration = 0.15;
  const expected =
    startFloor + (targetFloor - startFloor) * (1 - Math.exp(-FLOOR_SMOOTH_RATE * duration));
  const at30Hz = simulateFloorSteps(startFloor, targetFloor, duration, 30);
  const at60Hz = simulateFloorSteps(startFloor, targetFloor, duration, 60);
  const at120Hz = simulateFloorSteps(startFloor, targetFloor, duration, 120);

  assert.ok(Math.abs(at30Hz - expected) < 1e-12, `30Hz drift: ${at30Hz} vs ${expected}`);
  assert.ok(Math.abs(at60Hz - expected) < 1e-12, `60Hz drift: ${at60Hz} vs ${expected}`);
  assert.ok(Math.abs(at120Hz - expected) < 1e-12, `120Hz drift: ${at120Hz} vs ${expected}`);
  assert.ok(Math.abs(at30Hz - at120Hz) < 1e-12, '30Hz and 120Hz convergence must match');

  // After sufficient elapsed time, displayFloor settles cleanly to exact targetFloor within epsilon.
  const settled = simulateFloorSteps(startFloor, targetFloor, 1.0, 60);
  assert.equal(settled, targetFloor);
});

test('stepDisplayFloor snaps immediately on first frame, teleports, and reducedMotion', () => {
  // First player frame (null, undefined, NaN) snaps directly to target floor.
  assert.equal(stepDisplayFloor(null, 6.25, 1 / 60), 6.25);
  assert.equal(stepDisplayFloor(undefined, -1.5, 1 / 60), -1.5);
  assert.equal(stepDisplayFloor(Number.NaN, 0, 1 / 60), 0);

  // Teleports / transit elevation jumps exceeding FLOOR_SMOOTH_SNAP_THRESHOLD snap immediately.
  const jumpUp = 2.0 + FLOOR_SMOOTH_SNAP_THRESHOLD + 0.05;
  const jumpDown = 2.0 - FLOOR_SMOOTH_SNAP_THRESHOLD - 0.05;
  assert.equal(stepDisplayFloor(2.0, jumpUp, 1 / 60), jumpUp);
  assert.equal(stepDisplayFloor(2.0, jumpDown, 1 / 60), jumpDown);

  // Reduced motion snaps immediately even for small seam steps.
  assert.equal(stepDisplayFloor(4.0, 4.11, 1 / 60, { reducedMotion: true }), 4.11);
  assert.equal(stepDisplayFloor(4.0, 3.89, 1 / 60, { reducedMotion: true }), 3.89);

  // Riding snaps immediately on every frame (zero vertical floor drift on climbing cable cars).
  let ridingFloor = 8.1;
  for (let i = 1; i <= 30; i++) {
    const nextCableFloor = 8.1 + i * 0.025;
    ridingFloor = stepDisplayFloor(ridingFloor, nextCableFloor, 1 / 60, { riding: true });
    assert.equal(
      ridingFloor,
      nextCableFloor,
      'displayFloor must equal player.floor with 0.000m drift while riding',
    );
  }

  // Transitioning riding from true to false on dismount resumes smoothing for <= 0.75m deltas
  // and snaps immediately for deltas exceeding FLOOR_SMOOTH_SNAP_THRESHOLD.
  const smallDismountFloor = ridingFloor + 0.25;
  const smoothedAfterDismount = stepDisplayFloor(ridingFloor, smallDismountFloor, 1 / 60, {
    riding: false,
  });
  assert.ok(smoothedAfterDismount > ridingFloor);
  assert.ok(smoothedAfterDismount < smallDismountFloor);
  const largeDismountFloor = ridingFloor + FLOOR_SMOOTH_SNAP_THRESHOLD + 0.1;
  assert.equal(
    stepDisplayFloor(ridingFloor, largeDismountFloor, 1 / 60, { riding: false }),
    largeDismountFloor,
  );
});

test('stepDisplayFloor stays stable without NaN when dt <= 0 or non-finite', () => {
  const current = 3.25;
  const target = 3.36;
  for (const badDt of [0, -0, -0.016, -1, Number.NaN, Infinity, -Infinity, undefined, null]) {
    const next = stepDisplayFloor(current, target, badDt);
    assert.equal(next, current, `expected unchanged displayFloor for dt=${String(badDt)}`);
    assert.ok(Number.isFinite(next), `expected finite displayFloor for dt=${String(badDt)}`);
  }

  // Non-finite target floor does not corrupt current displayFloor.
  assert.equal(stepDisplayFloor(current, Number.NaN, 1 / 60), current);
  assert.equal(stepDisplayFloor(current, Infinity, 1 / 60), current);
});

test('shared/movement-constants.js exports match existing physics values and navigation re-exports', () => {
  assert.equal(WALK_SPEED, 3.25);
  assert.equal(RUN_SPEED, 5.1);
  assert.equal(PLAYER_RADIUS, 0.33);
  assert.equal(PLAYER_HEIGHT, 1.76);
  assert.equal(STEP_HEIGHT, 0.18);
  assert.equal(SWEEP_SPACING, 0.16);
  assert.equal(SWEEP_RISE, 0.14);
  assert.equal(SUPPORT_RANGE, 0.28);
  assert.equal(FLOOR_EPSILON, 1e-6);
  assert.equal(MAX_FRAME_STEP_SECONDS, 0.21);
  assert.equal(MOVE_SEND_INTERVAL_MS, 55);
  assert.equal(HOLD_YAW_SPEED, 1.65);
  assert.equal(HOLD_PITCH_SPEED, 1.2);
  assert.equal(CREDIT_SPEED_MARGIN, 0.3);
  const expectedMaxCredit =
    (MOVE_SEND_INTERVAL_MS / 1000 + MAX_FRAME_STEP_SECONDS) * (RUN_SPEED + CREDIT_SPEED_MARGIN);
  const worstCaseBatchedRunDistance =
    (MOVE_SEND_INTERVAL_MS / 1000 + MAX_FRAME_STEP_SECONDS) * RUN_SPEED;
  assert.equal(MAX_CREDIT, expectedMaxCredit);
  assert.ok(
    MAX_CREDIT > worstCaseBatchedRunDistance,
    `MAX_CREDIT (${MAX_CREDIT}) must strictly exceed worst-case batched run distance (${worstCaseBatchedRunDistance})`,
  );
  assert.equal(SIT_MOVE_TOLERANCE, 0.05);
  assert.equal(EYE_HEIGHT, 1.64);
  assert.equal(SIT_EYE_HEIGHT, 1.12);
  assert.ok(Number.isFinite(FLOOR_SMOOTH_RATE) && FLOOR_SMOOTH_RATE > 0);
  assert.ok(Number.isFinite(FLOOR_SMOOTH_SNAP_THRESHOLD) && FLOOR_SMOOTH_SNAP_THRESHOLD > 0.18);
  assert.ok(Number.isFinite(FLOOR_SMOOTH_EPSILON) && FLOOR_SMOOTH_EPSILON > 0);

  // Navigation re-exports remain identical to shared/movement-constants.js.
  assert.equal(sharedWalkSpeed, movementConstants.WALK_SPEED);
  assert.equal(sharedRunSpeed, movementConstants.RUN_SPEED);
  assert.equal(coreWalkSpeed, movementConstants.WALK_SPEED);
  assert.equal(coreRunSpeed, movementConstants.RUN_SPEED);
  assert.equal(navWalkSpeed, movementConstants.WALK_SPEED);
  assert.equal(navRunSpeed, movementConstants.RUN_SPEED);
});

test('getThirdPersonMinCameraY smooths 0.18m stair steps at 60Hz and 120Hz without single-frame snaps', () => {
  const startFloor = 4.0;
  const targetFloor = startFloor + STEP_HEIGHT;
  const clearance = 0.35;

  for (const hz of [60, 120]) {
    const dt = 1 / hz;
    let visualFloor = startFloor;
    let prevMinY = getThirdPersonMinCameraY(visualFloor, startFloor, clearance);
    let maxFrameDelta = 0;

    for (let i = 0; i < hz; i++) {
      visualFloor = stepDisplayFloor(visualFloor, targetFloor, dt);
      const minY = getThirdPersonMinCameraY(visualFloor, targetFloor, clearance);
      const expectedSmoothed = visualFloor + clearance;
      assert.ok(
        Math.abs(minY - expectedSmoothed) < 1e-12,
        `${hz}Hz frame ${i}: expected minY to follow visualFloor + clearance`,
      );
      assert.ok(minY >= targetFloor, `${hz}Hz frame ${i}: minY must stay >= physical floor`);
      assert.ok(minY >= prevMinY - 1e-12, `${hz}Hz frame ${i}: minY must be monotonic upward`);
      maxFrameDelta = Math.max(maxFrameDelta, minY - prevMinY);
      prevMinY = minY;
    }

    const expectedFirstDelta = STEP_HEIGHT * (1 - Math.exp(-FLOOR_SMOOTH_RATE / hz));
    assert.ok(
      Math.abs(maxFrameDelta - expectedFirstDelta) < 1e-12,
      `${hz}Hz max delta ${maxFrameDelta} should match smoothed step ${expectedFirstDelta}`,
    );
    assert.ok(
      maxFrameDelta < STEP_HEIGHT * 0.3,
      `${hz}Hz max delta ${maxFrameDelta} must avoid single-frame 0.18m snap`,
    );
    assert.equal(prevMinY, targetFloor + clearance);
  }
});

test('getThirdPersonMinCameraY descends smoothly above physical floor and guards large upward jumps', () => {
  const clearance = 0.35;

  // Downward 0.18m step: visualFloor + clearance stays strictly above floor + clearance and floor.
  const downStart = 4.0;
  const downTarget = downStart - STEP_HEIGHT;
  let visualFloor = downStart;
  let prevMinY = getThirdPersonMinCameraY(visualFloor, downStart, clearance);
  for (let i = 0; i < 60; i++) {
    visualFloor = stepDisplayFloor(visualFloor, downTarget, 1 / 60);
    const minY = getThirdPersonMinCameraY(visualFloor, downTarget, clearance);
    assert.ok(minY >= downTarget + clearance - 1e-12, 'descent must stay >= floor + clearance');
    assert.ok(minY > downTarget, 'descent must stay strictly above physical floor');
    assert.ok(minY <= prevMinY + 1e-12, 'descent must be monotonically non-increasing');
    prevMinY = minY;
  }
  assert.equal(prevMinY, downTarget + clearance);

  // Large upward jumps between clearance (0.35m) and FLOOR_SMOOTH_SNAP_THRESHOLD (0.75m):
  // physical floor guard prevents camY from dipping below floor on initial frames.
  for (const jump of [0.35, 0.5, 0.75]) {
    const start = 2.0;
    const target = start + jump;
    let vf = start;
    for (let i = 0; i < 60; i++) {
      vf = stepDisplayFloor(vf, target, 1 / 60);
      const minY = getThirdPersonMinCameraY(vf, target, clearance);
      assert.ok(
        minY >= target,
        `jump=${jump} frame=${i}: minY (${minY}) must never dip below physical floor (${target})`,
      );
      assert.equal(minY, Math.max(vf + clearance, target));
    }
    assert.equal(getThirdPersonMinCameraY(vf, target, clearance), target + clearance);
  }
});

test('getThirdPersonMinCameraY snaps immediately with reducedMotion, riding, teleports, and handles non-finite inputs', () => {
  const clearance = 0.35;

  // reducedMotion and riding snap visualFloor === floor immediately.
  for (const options of [{ reducedMotion: true }, { riding: true }]) {
    const vf = stepDisplayFloor(4.0, 4.18, 1 / 60, options);
    assert.equal(vf, 4.18);
    assert.equal(getThirdPersonMinCameraY(vf, 4.18, clearance), 4.18 + clearance);
  }

  // Teleports exceeding FLOOR_SMOOTH_SNAP_THRESHOLD snap visualFloor === floor immediately.
  const teleportTarget = 4.0 + FLOOR_SMOOTH_SNAP_THRESHOLD + 0.1;
  const teleportVf = stepDisplayFloor(4.0, teleportTarget, 1 / 60);
  assert.equal(teleportVf, teleportTarget);
  assert.equal(
    getThirdPersonMinCameraY(teleportVf, teleportTarget, clearance),
    teleportTarget + clearance,
  );

  // First player frame (null displayFloor) snaps directly to floor.
  const firstVf = stepDisplayFloor(null, 5.25, 1 / 60);
  assert.equal(getThirdPersonMinCameraY(firstVf, 5.25, clearance), 5.25 + clearance);

  // Non-finite fallbacks.
  assert.equal(getThirdPersonMinCameraY(Number.NaN, 3.0, clearance), 3.0 + clearance);
  assert.equal(getThirdPersonMinCameraY(3.5, Number.NaN, clearance), 3.5 + clearance);
  assert.ok(Number.isNaN(getThirdPersonMinCameraY(Number.NaN, Number.NaN, clearance)));
});

test('client and server modules import centralized movement constants and world.js clamps third-person camera to smoothed visualFloor', () => {
  const navClientSrc = readFileSync(
    new URL('../shared/navigation-client.js', import.meta.url),
    'utf8',
  );
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const roomSrc = readFileSync(new URL('../server/room.js', import.meta.url), 'utf8');
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');

  assert.match(navClientSrc, /export\s*\{\s*RUN_SPEED,\s*WALK_SPEED\s*\}/);
  assert.match(mainSrc, /from\s+'\.\.\/shared\/movement-constants\.js'/);
  assert.match(hudSrc, /from\s+'\.\.\/shared\/movement-constants\.js'/);
  assert.match(hudSrc, /time - lastMove >= MOVE_SEND_INTERVAL_MS/);
  assert.doesNotMatch(hudSrc, /time - lastMove >= 55\b/);
  assert.match(roomSrc, /from\s+'\.\.\/shared\/movement-constants\.js'/);
  assert.match(roomSrc, /RUN_SPEED \+ CREDIT_SPEED_MARGIN/);
  assert.doesNotMatch(roomSrc, /RUN_SPEED \+ 0\.3\b/);
  assert.match(worldSrc, /from\s+'\.\.\/shared\/movement-constants\.js'/);

  // Camera clearance in third-person must use smoothed visualFloor with physical floor guard.
  const rawClearanceMatches = worldSrc.match(/floor\s*\+\s*CAMERA_MIN_FLOOR_CLEARANCE/g) ?? [];
  assert.equal(
    rawClearanceMatches.length,
    0,
    'src/world.js must not clamp third-person camera directly against raw floor + CAMERA_MIN_FLOOR_CLEARANCE',
  );
  const smoothedClearanceMatches =
    worldSrc.match(
      /getThirdPersonMinCameraY\(\s*visualFloor\s*,\s*floor\s*,\s*CAMERA_MIN_FLOOR_CLEARANCE\s*,?\s*\)/g,
    ) ?? [];
  assert.equal(
    smoothedClearanceMatches.length,
    2,
    'src/world.js must use getThirdPersonMinCameraY(visualFloor, floor, CAMERA_MIN_FLOOR_CLEARANCE) for both rawY and camY',
  );
  assert.match(worldSrc, /const eye = visualFloor \+ eyeHeight;/);
  assert.match(worldSrc, /const pivotY = visualFloor \+ \(sitting \? 1\.05 : 1\.48\);/);
  assert.match(
    worldSrc,
    /displayFloor = stepDisplayFloor\(displayFloor, floor, dt, \{\s*reducedMotion: reducedMotionActive,\s*riding,\s*\}\);/,
    'src/world.js must bypass floor smoothing while riding',
  );
  assert.match(
    worldSrc,
    /if \(!transitAlreadyStepped\) \{\s*this\.stepTransit\(simTime, simDt, ambientTime\);\s*transitSteppedThisTick = false;\s*\}/,
    'src/world.js frame() must skip double-stepping transit when stepTransit already ran this tick',
  );
});
