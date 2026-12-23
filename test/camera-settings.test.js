import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  CAMERA_STORAGE_KEYS,
  clampLookSensitivity,
  computeLookDelta,
  DEFAULT_INVERT_Y,
  DEFAULT_LOOK_SENSITIVITY,
  LOOK_PITCH_SCALE,
  LOOK_YAW_SCALE,
  loadCameraSettings,
  MAX_LOOK_SENSITIVITY,
  MIN_LOOK_SENSITIVITY,
  parseSavedInvertY,
  parseSavedLookSensitivity,
  saveCameraSettings,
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
  });

  saveCameraSettings(storage, { sensitivity: 1.8, invertY: true });
  assert.equal(store.get(CAMERA_STORAGE_KEYS.lookSensitivity), '1.8');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.invertY), 'true');
  assert.deepEqual(loadCameraSettings(storage), { sensitivity: 1.8, invertY: true });

  saveCameraSettings(storage, { sensitivity: 1.25 });
  assert.equal(store.get(CAMERA_STORAGE_KEYS.lookSensitivity), '1.25');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.invertY), 'true');
  assert.deepEqual(loadCameraSettings(storage), { sensitivity: 1.25, invertY: true });

  saveCameraSettings(storage, { invertY: false });
  assert.equal(store.get(CAMERA_STORAGE_KEYS.lookSensitivity), '1.25');
  assert.equal(store.get(CAMERA_STORAGE_KEYS.invertY), 'false');
  assert.deepEqual(loadCameraSettings(storage), { sensitivity: 1.25, invertY: false });

  store.set(CAMERA_STORAGE_KEYS.lookSensitivity, 'corrupt');
  store.set(CAMERA_STORAGE_KEYS.invertY, 'nope');
  assert.deepEqual(loadCameraSettings(storage), {
    sensitivity: DEFAULT_LOOK_SENSITIVITY,
    invertY: DEFAULT_INVERT_Y,
  });

  assert.deepEqual(loadCameraSettings(null), {
    sensitivity: DEFAULT_LOOK_SENSITIVITY,
    invertY: DEFAULT_INVERT_Y,
  });
  assert.doesNotThrow(() => saveCameraSettings(null, { sensitivity: 1.5, invertY: true }));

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
  });
  assert.doesNotThrow(() => saveCameraSettings(brokenStorage, { sensitivity: 2, invertY: true }));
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

  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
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
