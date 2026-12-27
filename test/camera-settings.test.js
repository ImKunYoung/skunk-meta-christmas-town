import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  CAMERA_STORAGE_KEYS,
  CAMERA_ZOOM_BUTTON_DELTA_Y,
  CAMERA_ZOOM_STEP_PER_PX,
  clampCameraZoomDistance,
  clampLookSensitivity,
  computeLookDelta,
  DEFAULT_CAMERA_MODE,
  DEFAULT_CAMERA_ZOOM_DISTANCE,
  DEFAULT_INVERT_Y,
  DEFAULT_LOOK_SENSITIVITY,
  FIRST_PERSON_SNAP_DISTANCE,
  LOOK_PITCH_SCALE,
  LOOK_YAW_SCALE,
  loadCameraSettings,
  MAX_CAMERA_ZOOM_DISTANCE,
  MAX_LOOK_SENSITIVITY,
  MIN_CAMERA_ZOOM_DISTANCE,
  MIN_LOOK_SENSITIVITY,
  normalizeWheelDelta,
  PINCH_ZOOM_DELTA_SCALE,
  parseSavedCameraMode,
  parseSavedCameraZoomDistance,
  parseSavedInvertY,
  parseSavedLookSensitivity,
  pinchSpanDeltaToZoomDeltaY,
  saveCameraSettings,
  shouldSnapToFirstPerson,
  stepCameraZoom,
  WHEEL_LINE_HEIGHT_PX,
  WHEEL_PAGE_HEIGHT_PX,
} from '../src/camera-settings.js';
import { MESSAGES } from '../src/i18n.js';

const HANGUL = /[가-힣]/;

test('clampLookSensitivity clamps within [0.25, 2.5] and falls back to 1 on invalid values', () => {
  assert.equal(clampLookSensitivity(1), 1);
  assert.equal(clampLookSensitivity(0.25), MIN_LOOK_SENSITIVITY);
  assert.equal(clampLookSensitivity(2.5), MAX_LOOK_SENSITIVITY);
  assert.equal(clampLookSensitivity(1.75), 1.75);
  assert.equal(clampLookSensitivity('1.5'), 1.5);

  assert.equal(clampLookSensitivity(0), MIN_LOOK_SENSITIVITY);
  assert.equal(clampLookSensitivity(-2), MIN_LOOK_SENSITIVITY);
  assert.equal(clampLookSensitivity(0.1), MIN_LOOK_SENSITIVITY);
  assert.equal(clampLookSensitivity(3.5), MAX_LOOK_SENSITIVITY);
  assert.equal(clampLookSensitivity(100), MAX_LOOK_SENSITIVITY);

  for (const invalid of [
    null,
    undefined,
    '',
    '   ',
    'NaN',
    'abc',
    Number.NaN,
    Infinity,
    -Infinity,
    true,
    false,
  ]) {
    assert.equal(
      clampLookSensitivity(invalid),
      DEFAULT_LOOK_SENSITIVITY,
      `Expected default sensitivity for ${String(invalid)}`,
    );
    assert.equal(
      parseSavedLookSensitivity(invalid),
      DEFAULT_LOOK_SENSITIVITY,
      `Expected default saved sensitivity for ${String(invalid)}`,
    );
  }
});

test('parseSavedInvertY strictly parses boolean true and defaults to false', () => {
  assert.equal(parseSavedInvertY('true'), true);
  assert.equal(parseSavedInvertY(true), true);

  for (const falsy of [null, undefined, '', 'false', '1', 'yes', 'TRUE', false, 1, 0]) {
    assert.equal(parseSavedInvertY(falsy), DEFAULT_INVERT_Y, `Expected false for ${String(falsy)}`);
  }
});

test('computeLookDelta scales yaw/pitch by sensitivity and inverts Y pitch sign only when enabled', () => {
  const baseline = computeLookDelta(100, 50);
  assert.equal(baseline.dYaw, 100 * LOOK_YAW_SCALE);
  assert.equal(baseline.dPitch, -50 * LOOK_PITCH_SCALE);

  const scaled = computeLookDelta(100, 50, { sensitivity: 1.5, invertY: false });
  assert.ok(Math.abs(scaled.dYaw - 100 * LOOK_YAW_SCALE * 1.5) < 1e-12);
  assert.ok(Math.abs(scaled.dPitch - -50 * LOOK_PITCH_SCALE * 1.5) < 1e-12);

  const inverted = computeLookDelta(100, 50, { sensitivity: 1.5, invertY: true });
  assert.ok(Math.abs(inverted.dYaw - scaled.dYaw) < 1e-12);
  assert.ok(Math.abs(inverted.dPitch + scaled.dPitch) < 1e-12);
  assert.ok(inverted.dPitch > 0, 'Dragging down (dy > 0) pitches up when invertY is true');

  const clampedHigh = computeLookDelta(10, 10, { sensitivity: 99, invertY: false });
  assert.ok(Math.abs(clampedHigh.dYaw - 10 * LOOK_YAW_SCALE * MAX_LOOK_SENSITIVITY) < 1e-12);
  assert.ok(Math.abs(clampedHigh.dPitch - -10 * LOOK_PITCH_SCALE * MAX_LOOK_SENSITIVITY) < 1e-12);

  const clampedLow = computeLookDelta(10, 10, { sensitivity: 0.01, invertY: false });
  assert.ok(Math.abs(clampedLow.dYaw - 10 * LOOK_YAW_SCALE * MIN_LOOK_SENSITIVITY) < 1e-12);
  assert.ok(Math.abs(clampedLow.dPitch - -10 * LOOK_PITCH_SCALE * MIN_LOOK_SENSITIVITY) < 1e-12);
});

test('loadCameraSettings and saveCameraSettings persist safely and ignore storage errors', () => {
  const store = new Map();
  const storage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };

  assert.deepEqual(loadCameraSettings(storage), {
    sensitivity: DEFAULT_LOOK_SENSITIVITY,
    invertY: DEFAULT_INVERT_Y,
    cameraMode: DEFAULT_CAMERA_MODE,
    zoomDistance: DEFAULT_CAMERA_ZOOM_DISTANCE,
  });

  saveCameraSettings(storage, {
    sensitivity: 1.8,
    invertY: true,
    cameraMode: 'third-person',
    zoomDistance: 5.25,
  });
  assert.equal(store.get(CAMERA_STORAGE_KEYS.lookSensitivity), '1.8');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.invertY), 'true');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.cameraMode), 'third-person');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.zoomDistance), '5.25');
  assert.deepEqual(loadCameraSettings(storage), {
    sensitivity: 1.8,
    invertY: true,
    cameraMode: 'third-person',
    zoomDistance: 5.25,
  });

  saveCameraSettings(storage, { sensitivity: 1.25 });
  assert.equal(store.get(CAMERA_STORAGE_KEYS.lookSensitivity), '1.25');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.invertY), 'true');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.cameraMode), 'third-person');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.zoomDistance), '5.25');
  assert.deepEqual(loadCameraSettings(storage), {
    sensitivity: 1.25,
    invertY: true,
    cameraMode: 'third-person',
    zoomDistance: 5.25,
  });

  saveCameraSettings(storage, { invertY: false, cameraMode: 'first-person', zoomDistance: 99 });
  assert.equal(store.get(CAMERA_STORAGE_KEYS.lookSensitivity), '1.25');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.invertY), 'false');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.cameraMode), 'first-person');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.zoomDistance), String(MAX_CAMERA_ZOOM_DISTANCE));
  assert.deepEqual(loadCameraSettings(storage), {
    sensitivity: 1.25,
    invertY: false,
    cameraMode: 'first-person',
    zoomDistance: MAX_CAMERA_ZOOM_DISTANCE,
  });

  store.set(CAMERA_STORAGE_KEYS.lookSensitivity, 'corrupt');
  store.set(CAMERA_STORAGE_KEYS.invertY, 'nope');
  store.set(CAMERA_STORAGE_KEYS.cameraMode, 'orbit-invalid');
  store.set(CAMERA_STORAGE_KEYS.zoomDistance, 'not-a-number');
  assert.deepEqual(loadCameraSettings(storage), {
    sensitivity: DEFAULT_LOOK_SENSITIVITY,
    invertY: DEFAULT_INVERT_Y,
    cameraMode: DEFAULT_CAMERA_MODE,
    zoomDistance: DEFAULT_CAMERA_ZOOM_DISTANCE,
  });

  assert.deepEqual(loadCameraSettings(null), {
    sensitivity: DEFAULT_LOOK_SENSITIVITY,
    invertY: DEFAULT_INVERT_Y,
    cameraMode: DEFAULT_CAMERA_MODE,
    zoomDistance: DEFAULT_CAMERA_ZOOM_DISTANCE,
  });
  assert.doesNotThrow(() =>
    saveCameraSettings(null, {
      sensitivity: 1.5,
      invertY: true,
      cameraMode: 'third-person',
      zoomDistance: 4,
    }),
  );

  const brokenStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
    setItem() {
      throw new Error('QuotaExceededError');
    },
  };
  assert.deepEqual(loadCameraSettings(brokenStorage), {
    sensitivity: DEFAULT_LOOK_SENSITIVITY,
    invertY: DEFAULT_INVERT_Y,
    cameraMode: DEFAULT_CAMERA_MODE,
    zoomDistance: DEFAULT_CAMERA_ZOOM_DISTANCE,
  });
  assert.doesNotThrow(() =>
    saveCameraSettings(brokenStorage, {
      sensitivity: 2,
      invertY: true,
      cameraMode: 'third-person',
      zoomDistance: 6,
    }),
  );
});

test('parseSavedCameraMode and parseSavedCameraZoomDistance validate and clamp stored values', () => {
  assert.equal(parseSavedCameraMode('third-person'), 'third-person');
  assert.equal(parseSavedCameraMode('first-person'), 'first-person');
  for (const invalid of [null, undefined, '', 'THIRD-PERSON', 'free', 123, true]) {
    assert.equal(
      parseSavedCameraMode(invalid),
      DEFAULT_CAMERA_MODE,
      `Expected default cameraMode for ${String(invalid)}`,
    );
  }

  assert.equal(parseSavedCameraZoomDistance('4.75'), 4.75);
  assert.equal(parseSavedCameraZoomDistance(0.2), MIN_CAMERA_ZOOM_DISTANCE);
  assert.equal(parseSavedCameraZoomDistance(42), MAX_CAMERA_ZOOM_DISTANCE);
  for (const invalid of [null, undefined, '', '   ', 'NaN', 'abc', Infinity, true, false]) {
    assert.equal(
      parseSavedCameraZoomDistance(invalid),
      DEFAULT_CAMERA_ZOOM_DISTANCE,
      `Expected default zoomDistance for ${String(invalid)}`,
    );
  }
});

test('world.js, main.js, and hud-session.js hydrate and persist cameraMode and zoomDistance', async () => {
  const worldSrc = await readFile(new URL('../src/world.js', import.meta.url), 'utf8');
  const mainSrc = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  const hudSrc = await readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  assert.match(
    worldSrc,
    /setCameraPreferences\(\{\s*cameraMode:\s*nextMode,\s*zoomDistance:\s*nextZoomDistance\s*\}\s*=\s*\{\}\)/,
    'Expected world.setCameraPreferences setter in src/world.js',
  );
  assert.match(
    mainSrc,
    /world = createWorld\(canvas, names, graphicsSettings\);[\s\S]*?world\.setCameraPreferences\?\.\(\{\s*cameraMode:\s*savedCameraSettings\.cameraMode,\s*zoomDistance:\s*savedCameraSettings\.zoomDistance,?\s*\}\);/,
    'Expected src/main.js to hydrate cameraMode and zoomDistance right after createWorld',
  );
  assert.match(
    hudSrc,
    /function toggleCameraView\(\)[\s\S]*?saveCameraSettings\(getLocalStorage\(\),\s*\{\s*cameraMode:\s*mode\s*\}\);/,
    'Expected toggleCameraView to persist cameraMode',
  );
  assert.match(
    hudSrc,
    /function stepWorldZoom\(direction\)[\s\S]*?saveCameraSettings\(getLocalStorage\(\),\s*\{\s*cameraMode:\s*zoomResult\.cameraMode,\s*zoomDistance:\s*zoomResult\.zoomDistance,?\s*\}\);/,
    'Expected stepWorldZoom to persist cameraMode and zoomDistance',
  );
  assert.match(
    hudSrc,
    /world\.adjustCameraZoom\(event\.deltaY,\s*event\.deltaMode\);[\s\S]*?saveCameraSettings\(getLocalStorage\(\),\s*\{\s*cameraMode:\s*zoomResult\.cameraMode,\s*zoomDistance:\s*zoomResult\.zoomDistance,?\s*\}\);/,
    'Expected wheel zoom handler to persist cameraMode and zoomDistance',
  );
  assert.match(
    hudSrc,
    /world\.adjustCameraZoom\(deltaY,\s*0\);[\s\S]*?saveCameraSettings\(getLocalStorage\(\),\s*\{\s*cameraMode:\s*zoomResult\.cameraMode,\s*zoomDistance:\s*zoomResult\.zoomDistance,?\s*\}\);/,
    'Expected pinch zoom handler to persist cameraMode and zoomDistance',
  );
});

test('camera settings controls exist in index.html and have EN/KO localization parity', async () => {
  const keys = ['hud.camera', 'hud.cameraGroupAria', 'hud.lookSensitivity', 'hud.invertY'];
  for (const key of keys) {
    assert.ok(key in MESSAGES.en, `Missing MESSAGES.en[${key}]`);
    assert.ok(key in MESSAGES.ko, `Missing MESSAGES.ko[${key}]`);
    assert.ok(MESSAGES.en[key].trim().length > 0, `Empty MESSAGES.en[${key}]`);
    assert.ok(MESSAGES.ko[key].trim().length > 0, `Empty MESSAGES.ko[${key}]`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en[${key}]`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in MESSAGES.ko[${key}]`);
  }

  const html =
    (await readFile(new URL('../index.html', import.meta.url), 'utf8')) +
    (await readFile(new URL('../src/hud-settings-popover.js', import.meta.url), 'utf8'));
  assert.match(
    html,
    /id="camera-settings"[^>]*data-i18n-aria-label="hud\.cameraGroupAria"/,
    'Expected #camera-settings group with data-i18n-aria-label in index.html',
  );
  assert.match(
    html,
    /<input id="look-sensitivity" type="range" min="25" max="250" step="5" value="100" \/>/,
    'Expected #look-sensitivity slider with 25-250 range and step 5',
  );
  assert.match(
    html,
    /<output id="look-sensitivity-value" for="look-sensitivity">100%<\/output>/,
    'Expected #look-sensitivity-value output element',
  );
  assert.match(
    html,
    /<input id="invert-y" type="checkbox" \/>/,
    'Expected #invert-y checkbox in index.html',
  );
});

test('clampCameraZoomDistance clamps within safe bounds and falls back to default on invalid values', () => {
  assert.equal(clampCameraZoomDistance(DEFAULT_CAMERA_ZOOM_DISTANCE), DEFAULT_CAMERA_ZOOM_DISTANCE);
  assert.equal(clampCameraZoomDistance(MIN_CAMERA_ZOOM_DISTANCE), MIN_CAMERA_ZOOM_DISTANCE);
  assert.equal(clampCameraZoomDistance(MAX_CAMERA_ZOOM_DISTANCE), MAX_CAMERA_ZOOM_DISTANCE);
  assert.equal(clampCameraZoomDistance(4.25), 4.25);
  assert.equal(clampCameraZoomDistance('5.5'), 5.5);

  assert.equal(clampCameraZoomDistance(0), MIN_CAMERA_ZOOM_DISTANCE);
  assert.equal(clampCameraZoomDistance(-3), MIN_CAMERA_ZOOM_DISTANCE);
  assert.equal(clampCameraZoomDistance(MIN_CAMERA_ZOOM_DISTANCE - 0.1), MIN_CAMERA_ZOOM_DISTANCE);
  assert.equal(clampCameraZoomDistance(MAX_CAMERA_ZOOM_DISTANCE + 5), MAX_CAMERA_ZOOM_DISTANCE);

  for (const invalid of [
    null,
    undefined,
    '',
    '   ',
    'NaN',
    'abc',
    Number.NaN,
    Infinity,
    -Infinity,
    true,
    false,
  ]) {
    assert.equal(
      clampCameraZoomDistance(invalid),
      DEFAULT_CAMERA_ZOOM_DISTANCE,
      `Expected default zoom distance for ${String(invalid)}`,
    );
  }
});

test('normalizeWheelDelta converts pixel, line, and page wheel modes consistently', () => {
  assert.equal(normalizeWheelDelta(120, 0), 120);
  assert.equal(normalizeWheelDelta(-45, 0), -45);
  assert.equal(normalizeWheelDelta(3, 1), 3 * WHEEL_LINE_HEIGHT_PX);
  assert.equal(normalizeWheelDelta(-2, 1), -2 * WHEEL_LINE_HEIGHT_PX);
  assert.equal(normalizeWheelDelta(1, 2), WHEEL_PAGE_HEIGHT_PX);
  assert.equal(normalizeWheelDelta(-1, 2), -WHEEL_PAGE_HEIGHT_PX);
  assert.equal(normalizeWheelDelta(0, 0), 0);
  assert.equal(normalizeWheelDelta(Number.NaN, 0), 0);
  assert.equal(normalizeWheelDelta(Infinity, 1), 0);
});

test('shouldSnapToFirstPerson and stepCameraZoom handle zoom clamping, first-person snap, and outward exit', () => {
  assert.equal(shouldSnapToFirstPerson(FIRST_PERSON_SNAP_DISTANCE - 0.01), true);
  assert.equal(shouldSnapToFirstPerson(FIRST_PERSON_SNAP_DISTANCE), false);
  assert.equal(shouldSnapToFirstPerson(DEFAULT_CAMERA_ZOOM_DISTANCE), false);
  assert.equal(shouldSnapToFirstPerson(Number.NaN), false);

  // Scrolling in while already in first-person stays in first-person.
  assert.deepEqual(
    stepCameraZoom({ mode: 'first-person', distance: DEFAULT_CAMERA_ZOOM_DISTANCE, deltaY: -100 }),
    { mode: 'first-person', distance: DEFAULT_CAMERA_ZOOM_DISTANCE, modeChanged: false },
  );

  // Scrolling out from first-person enters third-person smoothly above minimum zoom distance.
  const exited = stepCameraZoom({
    mode: 'first-person',
    distance: DEFAULT_CAMERA_ZOOM_DISTANCE,
    deltaY: 100,
    deltaMode: 0,
  });
  assert.equal(exited.mode, 'third-person');
  assert.equal(exited.modeChanged, true);
  assert.ok(
    Math.abs(exited.distance - (MIN_CAMERA_ZOOM_DISTANCE + 100 * CAMERA_ZOOM_STEP_PER_PX)) < 1e-12,
  );

  // Scrolling out in third-person increases distance and clamps at MAX_CAMERA_ZOOM_DISTANCE.
  const zoomedOut = stepCameraZoom({
    mode: 'third-person',
    distance: DEFAULT_CAMERA_ZOOM_DISTANCE,
    deltaY: 3,
    deltaMode: 1,
  });
  assert.equal(zoomedOut.mode, 'third-person');
  assert.equal(zoomedOut.modeChanged, false);
  assert.ok(
    Math.abs(
      zoomedOut.distance -
        (DEFAULT_CAMERA_ZOOM_DISTANCE + 3 * WHEEL_LINE_HEIGHT_PX * CAMERA_ZOOM_STEP_PER_PX),
    ) < 1e-12,
  );

  const clampedMax = stepCameraZoom({
    mode: 'third-person',
    distance: MAX_CAMERA_ZOOM_DISTANCE - 0.1,
    deltaY: 1,
    deltaMode: 2,
  });
  assert.equal(clampedMax.mode, 'third-person');
  assert.equal(clampedMax.distance, MAX_CAMERA_ZOOM_DISTANCE);
  assert.equal(clampedMax.modeChanged, false);

  // Scrolling in past minimum snaps to first-person for both mouse wheel and fine trackpad deltas.
  const snappedMouse = stepCameraZoom({
    mode: 'third-person',
    distance: MIN_CAMERA_ZOOM_DISTANCE + 0.1,
    deltaY: -100,
    deltaMode: 0,
  });
  assert.deepEqual(snappedMouse, {
    mode: 'first-person',
    distance: MIN_CAMERA_ZOOM_DISTANCE,
    modeChanged: true,
  });

  const snappedTrackpad = stepCameraZoom({
    mode: 'third-person',
    distance: MIN_CAMERA_ZOOM_DISTANCE,
    deltaY: -8,
    deltaMode: 0,
  });
  assert.deepEqual(snappedTrackpad, {
    mode: 'first-person',
    distance: MIN_CAMERA_ZOOM_DISTANCE,
    modeChanged: true,
  });

  // Zero delta is a no-op.
  assert.deepEqual(stepCameraZoom({ mode: 'third-person', distance: 4.5, deltaY: 0 }), {
    mode: 'third-person',
    distance: 4.5,
    modeChanged: false,
  });
});

test('scroll zoom help entry exists in index.html and has EN/KO localization parity', async () => {
  for (const key of ['help.keyWheel', 'help.kbZoom']) {
    assert.ok(key in MESSAGES.en, `Missing MESSAGES.en[${key}]`);
    assert.ok(key in MESSAGES.ko, `Missing MESSAGES.ko[${key}]`);
    assert.ok(MESSAGES.en[key].trim().length > 0, `Empty MESSAGES.en[${key}]`);
    assert.ok(MESSAGES.ko[key].trim().length > 0, `Empty MESSAGES.ko[${key}]`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en[${key}]`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in MESSAGES.ko[${key}]`);
  }

  const html =
    (await readFile(new URL('../index.html', import.meta.url), 'utf8')) +
    (await readFile(new URL('../src/hud-shell.js', import.meta.url), 'utf8')) +
    (await readFile(new URL('../src/controls-help-modal.js', import.meta.url), 'utf8'));
  assert.match(
    html,
    /data-i18n="help\.groupCamera"[\s\S]*?<kbd data-i18n="help\.keyWheel">Wheel<\/kbd>[\s\S]*?data-i18n="help\.kbZoom"/,
    'Expected Wheel zoom row inside the Camera & Photo help card',
  );
});

test('pinchSpanDeltaToZoomDeltaY maps two-finger pinch spans to third-person zoom and first-person snap', () => {
  // Invalid or zero-delta spans are no-ops.
  assert.equal(pinchSpanDeltaToZoomDeltaY(0, 100), 0);
  assert.equal(pinchSpanDeltaToZoomDeltaY(100, 0), 0);
  assert.equal(pinchSpanDeltaToZoomDeltaY(-10, 100), 0);
  assert.equal(pinchSpanDeltaToZoomDeltaY(Number.NaN, 100), 0);
  assert.equal(pinchSpanDeltaToZoomDeltaY(120, 120), 0);

  // Spreading two fingers apart zooms in (negative deltaY).
  const spreadDeltaY = pinchSpanDeltaToZoomDeltaY(100, 140);
  assert.equal(spreadDeltaY, -40 * PINCH_ZOOM_DELTA_SCALE);
  const zoomedIn = stepCameraZoom({
    mode: 'third-person',
    distance: DEFAULT_CAMERA_ZOOM_DISTANCE,
    deltaY: spreadDeltaY,
    deltaMode: 0,
  });
  assert.equal(zoomedIn.mode, 'third-person');
  assert.ok(zoomedIn.distance < DEFAULT_CAMERA_ZOOM_DISTANCE);

  // Spreading far enough snaps cleanly into first-person view.
  const snapDeltaY = pinchSpanDeltaToZoomDeltaY(100, 260);
  const snappedIn = stepCameraZoom({
    mode: 'third-person',
    distance: DEFAULT_CAMERA_ZOOM_DISTANCE,
    deltaY: snapDeltaY,
    deltaMode: 0,
  });
  assert.deepEqual(snappedIn, {
    mode: 'first-person',
    distance: MIN_CAMERA_ZOOM_DISTANCE,
    modeChanged: true,
  });

  // Pinching two fingers together exits first-person back into third-person view.
  const pinchOutDeltaY = pinchSpanDeltaToZoomDeltaY(220, 160);
  assert.equal(pinchOutDeltaY, 60 * PINCH_ZOOM_DELTA_SCALE);
  const exitedFirstPerson = stepCameraZoom({
    mode: 'first-person',
    distance: MIN_CAMERA_ZOOM_DISTANCE,
    deltaY: pinchOutDeltaY,
    deltaMode: 0,
  });
  assert.equal(exitedFirstPerson.mode, 'third-person');
  assert.equal(exitedFirstPerson.modeChanged, true);
  assert.ok(exitedFirstPerson.distance > MIN_CAMERA_ZOOM_DISTANCE);
});

test('touch tap-to-move and pinch-zoom help entries exist in Touch & Mobile tab with EN/KO parity', async () => {
  for (const key of [
    'help.touchTapGround',
    'help.touchTapWalk',
    'help.touchPinch',
    'help.touchPinchZoom',
  ]) {
    assert.ok(key in MESSAGES.en, `Missing MESSAGES.en[${key}]`);
    assert.ok(key in MESSAGES.ko, `Missing MESSAGES.ko[${key}]`);
    assert.ok(MESSAGES.en[key].trim().length > 0, `Empty MESSAGES.en[${key}]`);
    assert.ok(MESSAGES.ko[key].trim().length > 0, `Empty MESSAGES.ko[${key}]`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en[${key}]`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in MESSAGES.ko[${key}]`);
  }

  const helpHtml = await readFile(
    new URL('../src/controls-help-modal.js', import.meta.url),
    'utf8',
  );
  assert.match(
    helpHtml,
    /id="controls-panel-touch"[\s\S]*?data-i18n="help\.touchTapGround"[\s\S]*?data-i18n="help\.touchTapWalk"/,
    'Expected Tap ground row inside #controls-panel-touch',
  );
  assert.match(
    helpHtml,
    /id="controls-panel-touch"[\s\S]*?data-i18n="help\.touchPinch"[\s\S]*?data-i18n="help\.touchPinchZoom"/,
    'Expected Pinch zoom row inside #controls-panel-touch',
  );
});

test('CAMERA_ZOOM_BUTTON_DELTA_Y steps zoom cleanly across bounds and stays idempotent at limits', () => {
  assert.ok(CAMERA_ZOOM_BUTTON_DELTA_Y > 0);

  // Zooming in from first-person is an idempotent no-op.
  assert.deepEqual(
    stepCameraZoom({
      mode: 'first-person',
      distance: MIN_CAMERA_ZOOM_DISTANCE,
      deltaY: -CAMERA_ZOOM_BUTTON_DELTA_Y,
      deltaMode: 0,
    }),
    { mode: 'first-person', distance: MIN_CAMERA_ZOOM_DISTANCE, modeChanged: false },
  );

  // Zooming out from first-person enters third-person smoothly.
  const firstStepOut = stepCameraZoom({
    mode: 'first-person',
    distance: MIN_CAMERA_ZOOM_DISTANCE,
    deltaY: CAMERA_ZOOM_BUTTON_DELTA_Y,
    deltaMode: 0,
  });
  assert.equal(firstStepOut.mode, 'third-person');
  assert.equal(firstStepOut.modeChanged, true);
  assert.ok(
    Math.abs(
      firstStepOut.distance -
        (MIN_CAMERA_ZOOM_DISTANCE + CAMERA_ZOOM_BUTTON_DELTA_Y * CAMERA_ZOOM_STEP_PER_PX),
    ) < 1e-12,
  );

  // Repeated zoom-out steps clamp cleanly at MAX_CAMERA_ZOOM_DISTANCE and stay idempotent.
  let state = firstStepOut;
  for (let i = 0; i < 30; i += 1) {
    state = stepCameraZoom({
      mode: state.mode,
      distance: state.distance,
      deltaY: CAMERA_ZOOM_BUTTON_DELTA_Y,
      deltaMode: 0,
    });
  }
  assert.equal(state.mode, 'third-person');
  assert.equal(state.distance, MAX_CAMERA_ZOOM_DISTANCE);
  assert.equal(state.modeChanged, false);

  // Repeated zoom-in steps return to first-person and remain idempotent there.
  for (let i = 0; i < 30; i += 1) {
    state = stepCameraZoom({
      mode: state.mode,
      distance: state.distance,
      deltaY: -CAMERA_ZOOM_BUTTON_DELTA_Y,
      deltaMode: 0,
    });
  }
  assert.equal(state.mode, 'first-person');
  assert.equal(state.distance, MIN_CAMERA_ZOOM_DISTANCE);
  assert.equal(state.modeChanged, false);
});

test('nav-pad zoom buttons and Controls Help zoom documentation have EN/KO parity', async () => {
  const keys = [
    'navPad.zoomGroupAria',
    'navPad.zoom',
    'navPad.zoomInAria',
    'navPad.zoomInTitle',
    'navPad.zoomOutAria',
    'navPad.zoomOutTitle',
    'camera.zoomFirstPerson',
    'camera.zoomDistance',
  ];
  for (const key of keys) {
    assert.ok(key in MESSAGES.en, `Missing MESSAGES.en[${key}]`);
    assert.ok(key in MESSAGES.ko, `Missing MESSAGES.ko[${key}]`);
    assert.ok(MESSAGES.en[key].trim().length > 0, `Empty MESSAGES.en[${key}]`);
    assert.ok(MESSAGES.ko[key].trim().length > 0, `Empty MESSAGES.ko[${key}]`);
    assert.ok(!HANGUL.test(MESSAGES.en[key]), `Hangul leaked in MESSAGES.en[${key}]`);
    assert.ok(HANGUL.test(MESSAGES.ko[key]), `Expected Hangul in MESSAGES.ko[${key}]`);
  }

  const hudShellHtml = await readFile(new URL('../src/hud-nav-pad.js', import.meta.url), 'utf8');
  assert.match(
    hudShellHtml,
    /id="nav-zoom-in"[^>]*data-nav-action="zoom-in"[^>]*data-i18n-aria-label="navPad\.zoomInAria"[\s\S]*?<use href="#icon-plus"\/>/,
    'Expected #nav-zoom-in button with zoom-in action and #icon-plus in #nav-pad',
  );
  assert.match(
    hudShellHtml,
    /id="nav-zoom-out"[^>]*data-nav-action="zoom-out"[^>]*data-i18n-aria-label="navPad\.zoomOutAria"[\s\S]*?<use href="#icon-minus"\/>/,
    'Expected #nav-zoom-out button with zoom-out action and #icon-minus in #nav-pad',
  );

  const helpHtml = await readFile(
    new URL('../src/controls-help-modal.js', import.meta.url),
    'utf8',
  );
  assert.match(
    helpHtml,
    /<kbd data-i18n="help\.keyWheel">Wheel<\/kbd><span class="help-sep">\/<\/span><kbd>\+<\/kbd><span class="help-sep">\/<\/span><kbd>-<\/kbd>/,
    'Expected desktop Controls Help zoom row to list Wheel / + / -',
  );
  assert.match(
    helpHtml,
    /<kbd data-i18n="help\.touchPinch">Pinch<\/kbd><span class="help-sep">\/<\/span><kbd data-i18n="touch\.modeTapPad">Tap pad<\/kbd>/,
    'Expected touch Controls Help zoom row to list Pinch / Tap pad',
  );
});
