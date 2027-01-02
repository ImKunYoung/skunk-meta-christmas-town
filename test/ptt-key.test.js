import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPttKeyController } from '../src/hud-settings-popover.js';
import {
  DEFAULT_PTT_KEY,
  formatPttKeyLabel,
  isValidPttKeyCode,
  parseSavedPttKey,
  RESERVED_PTT_KEYS,
  validatePttKeyEvent,
} from '../src/ptt-key.js';

function createMockElement({ dataset = {}, hidden = false } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  return {
    dataset: { ...dataset },
    hidden,
    textContent: '',
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) fn(event);
    },
  };
}

test('DEFAULT_PTT_KEY exposes KeyB default', () => {
  assert.equal(DEFAULT_PTT_KEY, 'KeyB');
  assert.equal(isValidPttKeyCode(DEFAULT_PTT_KEY), true);
  assert.equal(formatPttKeyLabel(DEFAULT_PTT_KEY), 'B');
});

test('parseSavedPttKey falls back to KeyB for null, malformed, or reserved key codes', () => {
  assert.equal(parseSavedPttKey(null), 'KeyB');
  assert.equal(parseSavedPttKey(undefined), 'KeyB');
  assert.equal(parseSavedPttKey(''), 'KeyB');
  assert.equal(parseSavedPttKey('Unidentified'), 'KeyB');
  assert.equal(parseSavedPttKey('Key B'), 'KeyB');
  assert.equal(parseSavedPttKey('KeyW'), 'KeyB');
  assert.equal(parseSavedPttKey('Escape'), 'KeyB');
  assert.equal(parseSavedPttKey('ShiftLeft'), 'KeyB');
  assert.equal(parseSavedPttKey('Space'), 'Space');
  assert.equal(parseSavedPttKey('CapsLock'), 'CapsLock');
  assert.equal(parseSavedPttKey('KeyF'), 'KeyF');
});

test('RESERVED_PTT_KEYS rejects movement, camera, system, world action, and modifier-only keys', () => {
  const mustReject = [
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'KeyV',
    'KeyE',
    'KeyQ',
    'KeyM',
    'KeyP',
    'KeyC',
    'KeyH',
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
    'Digit5',
    'PageUp',
    'PageDown',
    'Home',
    'Equal',
    'Minus',
    'Enter',
    'Tab',
    'Escape',
    'ShiftLeft',
    'ShiftRight',
    'ControlLeft',
    'ControlRight',
    'AltLeft',
    'AltRight',
    'MetaLeft',
    'MetaRight',
  ];
  for (const code of mustReject) {
    assert.equal(RESERVED_PTT_KEYS.has(code), true, `Expected ${code} to be reserved`);
    assert.equal(isValidPttKeyCode(code), false, `Expected ${code} to be rejected`);
  }
});

test('formatPttKeyLabel formats presets, letters, digits, punctuation, and special keys', () => {
  assert.equal(formatPttKeyLabel('Space'), 'Space');
  assert.equal(formatPttKeyLabel('KeyB'), 'B');
  assert.equal(formatPttKeyLabel('KeyT'), 'T');
  assert.equal(formatPttKeyLabel('CapsLock'), 'Caps Lock');
  assert.equal(formatPttKeyLabel('KeyF'), 'F');
  assert.equal(formatPttKeyLabel('Digit9'), '9');
  assert.equal(formatPttKeyLabel('Backquote'), '`');
  assert.equal(formatPttKeyLabel('Numpad0'), 'Num 0');
  assert.equal(formatPttKeyLabel('F8'), 'F8');
  assert.equal(formatPttKeyLabel(''), 'B');
});

test('validatePttKeyEvent cancels on Escape, rejects reserved/modified keys, and accepts custom keys', () => {
  assert.deepEqual(validatePttKeyEvent({ code: 'Escape', key: 'Escape' }), {
    status: 'cancel',
    code: 'Escape',
    label: 'Esc',
  });
  assert.deepEqual(validatePttKeyEvent({ code: 'KeyW', key: 'w' }), {
    status: 'reserved',
    code: 'KeyW',
    label: 'W',
  });
  assert.deepEqual(validatePttKeyEvent({ code: 'KeyF', key: 'f', ctrlKey: true }), {
    status: 'reserved',
    code: 'KeyF',
    label: 'F',
  });
  assert.deepEqual(validatePttKeyEvent({ code: 'Space', key: ' ' }), {
    status: 'ok',
    code: 'Space',
    label: 'Space',
  });
  assert.deepEqual(validatePttKeyEvent({ code: 'KeyF', key: 'f' }), {
    status: 'ok',
    code: 'KeyF',
    label: 'F',
  });
});

test('createPttKeyController handles preset selection, capture mode, conflict feedback, Escape cancel, and visibility', () => {
  const field = createMockElement({ hidden: true });
  const presets = ['Space', 'KeyB', 'KeyT', 'CapsLock'].map((code) =>
    createMockElement({ dataset: { pttKey: code } }),
  );
  const captureButton = createMockElement();
  const statusEl = createMockElement();
  const root = {
    querySelector(sel) {
      if (sel === '#ptt-key-field') return field;
      if (sel === '#ptt-key-capture') return captureButton;
      if (sel === '#ptt-key-status') return statusEl;
      return null;
    },
    querySelectorAll(sel) {
      return sel === '.ptt-key-preset' ? presets : [];
    },
  };

  let visible = true;
  let activeKey = 'KeyB';
  let releaseCount = 0;
  const announced = [];
  const t = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key);

  const ctrl = createPttKeyController({
    root,
    isVisible: () => visible,
    getActiveKey: () => activeKey,
    onSelectKey: (code) => {
      activeKey = code;
      ctrl.sync();
    },
    onReleasePtt: () => {
      releaseCount++;
    },
    t,
    announcer: {
      announcePolite(msg) {
        announced.push(msg);
      },
    },
  });

  assert.equal(field.hidden, false);
  assert.equal(presets[1].getAttribute('aria-pressed'), 'true');
  assert.equal(presets[0].getAttribute('aria-pressed'), 'false');

  // Click Space preset
  presets[0].dispatch('click');
  assert.equal(activeKey, 'Space');
  assert.equal(releaseCount, 1);
  assert.equal(presets[0].getAttribute('aria-pressed'), 'true');
  assert.equal(presets[1].getAttribute('aria-pressed'), 'false');

  // Start custom key capture
  captureButton.dispatch('click');
  assert.equal(ctrl.isCapturing(), true);
  assert.equal(captureButton.getAttribute('aria-pressed'), 'true');
  assert.equal(captureButton.textContent, 'hud.pttKeyListening');

  // Press reserved key W -> stays capturing and shows error tone
  let prevented = false;
  let stopped = false;
  const handledReserved = ctrl.handleKeyDown({
    code: 'KeyW',
    key: 'w',
    repeat: false,
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {
      stopped = true;
    },
  });
  assert.equal(handledReserved, true);
  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.equal(ctrl.isCapturing(), true);
  assert.equal(activeKey, 'Space');
  assert.equal(statusEl.dataset.tone, 'error');
  assert.match(statusEl.textContent, /hud\.pttKeyReserved/);

  // Press Escape -> cancels capture and clears error
  ctrl.handleKeyDown({
    code: 'Escape',
    key: 'Escape',
    repeat: false,
    preventDefault: () => {},
    stopPropagation: () => {},
  });
  assert.equal(ctrl.isCapturing(), false);
  assert.equal(statusEl.dataset.tone, undefined);

  // Capture custom key KeyF
  captureButton.dispatch('click');
  ctrl.handleKeyDown({
    code: 'KeyF',
    key: 'f',
    repeat: false,
    preventDefault: () => {},
    stopPropagation: () => {},
  });
  assert.equal(ctrl.isCapturing(), false);
  assert.equal(activeKey, 'KeyF');
  assert.equal(captureButton.textContent, 'hud.pttKeyCustomCurrent:{"key":"F"}');
  assert.ok(announced.some((m) => m.includes('hud.pttKeySaved')));

  // Hiding field cancels capture
  captureButton.dispatch('click');
  assert.equal(ctrl.isCapturing(), true);
  visible = false;
  ctrl.sync();
  assert.equal(field.hidden, true);
  assert.equal(ctrl.isCapturing(), false);
});

test('KeyG is reserved for hold-to-ghost pass-through mode', () => {
  assert.equal(RESERVED_PTT_KEYS.has('KeyG'), true);
  assert.equal(isValidPttKeyCode('KeyG'), false);
  assert.equal(parseSavedPttKey('KeyG'), DEFAULT_PTT_KEY);
  assert.deepEqual(validatePttKeyEvent({ code: 'KeyG', key: 'g' }), {
    status: 'reserved',
    code: 'KeyG',
    label: 'G',
  });
});

test('createPttKeyController shows boot migration notice until user selects a new key', () => {
  const field = createMockElement({ hidden: false });
  const presets = ['Space', 'KeyB', 'KeyT', 'CapsLock'].map((code) =>
    createMockElement({ dataset: { pttKey: code } }),
  );
  const captureButton = createMockElement();
  const statusEl = createMockElement();
  const root = {
    querySelector(sel) {
      if (sel === '#ptt-key-field') return field;
      if (sel === '#ptt-key-capture') return captureButton;
      if (sel === '#ptt-key-status') return statusEl;
      return null;
    },
    querySelectorAll(sel) {
      return sel === '.ptt-key-preset' ? presets : [];
    },
  };

  let activeKey = 'KeyB';
  let migrationNotice = 'G is reserved for Ghost mode, so push-to-talk was reset to B.';
  const t = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key);

  const ctrl = createPttKeyController({
    root,
    isVisible: () => true,
    getActiveKey: () => activeKey,
    getMigrationNotice: () => migrationNotice,
    onSelectKey: (code) => {
      activeKey = code;
      migrationNotice = '';
      ctrl.sync();
    },
    onReleasePtt: () => {},
    t,
  });

  assert.equal(
    statusEl.textContent,
    'G is reserved for Ghost mode, so push-to-talk was reset to B.',
  );
  presets[0].dispatch('click');
  assert.equal(activeKey, 'Space');
  assert.equal(statusEl.textContent, 'hud.pttKeyHint:{"key":"Space"}');
});

test('hud-session.js and arrival-media-check.js route PTT boot validation/formatting through ptt-key.js and keep Space conflict-free in Photo Mode', async () => {
  const { readFile } = await import('node:fs/promises');
  const [hudSrc, arrivalSrc, photoShellSrc] = await Promise.all([
    readFile(new URL('../src/hud-session.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/arrival-media-check.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8'),
  ]);

  assert.match(
    hudSrc,
    /import\s*\{[\s\S]*?formatPttKeyLabel[\s\S]*?parseSavedPttKey[\s\S]*?\}\s*from\s*'\.\/ptt-key\.js';/,
    'hud-session.js must import formatPttKeyLabel and parseSavedPttKey from ./ptt-key.js',
  );
  assert.match(
    arrivalSrc,
    /import\s*\{\s*formatPttKeyLabel,\s*parseSavedPttKey\s*\}\s*from\s*'\.\/ptt-key\.js';/,
    'arrival-media-check.js must import formatPttKeyLabel and parseSavedPttKey from ./ptt-key.js',
  );
  assert.match(
    hudSrc,
    /const\s+spaceBoundToPtt\s*=[\s\S]*?\(currentMicMode\s*===\s*'ptt'\s*\|\|\s*currentMicMode\s*===\s*'ptm'\)\s*&&\s*currentPttKey\s*===\s*'Space';[\s\S]*?\(\(!spaceBoundToPtt\s*&&\s*event\.code\s*===\s*'Space'\)\s*\|\|\s*event\.key\s*===\s*'Enter'\)/,
    'handleExtraShortcutKeyDown must skip Space shutter when Space is bound to PTT or PTM while keeping Enter active',
  );
  assert.match(
    photoShellSrc,
    /<kbd id="photo-shutter-key" class="photo-key-badge" aria-hidden="true">Space<\/kbd>/,
    'hud-photo-shell.js must render a compact #photo-shutter-key badge inside #photo-shutter',
  );
  assert.match(
    photoShellSrc,
    /photoShutterKey\.textContent\s*=\s*shutterKey;/,
    'hud-photo-shell.js must update #photo-shutter-key text dynamically',
  );
});

test('createPttKeyController updates label, helper note, and saved announcement for Push-to-Mute mode', () => {
  const field = createMockElement({ hidden: true });
  const labelEl = createMockElement();
  const presets = ['Space', 'KeyB', 'KeyT', 'CapsLock'].map((code) =>
    createMockElement({ dataset: { pttKey: code } }),
  );
  const captureButton = createMockElement();
  const statusEl = createMockElement();
  const root = {
    querySelector(sel) {
      if (sel === '#ptt-key-field') return field;
      if (sel === '#ptt-key-label') return labelEl;
      if (sel === '#ptt-key-capture') return captureButton;
      if (sel === '#ptt-key-status') return statusEl;
      return null;
    },
    querySelectorAll(sel) {
      return sel === '.ptt-key-preset' ? presets : [];
    },
  };

  let micMode = 'toggle';
  let activeKey = 'KeyB';
  let releaseCount = 0;
  const announced = [];
  const t = (key, vars) => (vars ? `${key}:${JSON.stringify(vars)}` : key);

  const ctrl = createPttKeyController({
    root,
    isVisible: () => micMode === 'ptt' || micMode === 'ptm',
    getMicMode: () => micMode,
    getActiveKey: () => activeKey,
    onSelectKey: (code) => {
      activeKey = code;
      ctrl.sync();
    },
    onReleasePtt: () => {
      releaseCount++;
    },
    t,
    announcer: {
      announcePolite(msg) {
        announced.push(msg);
      },
    },
  });

  // Hidden in toggle mode
  assert.equal(field.hidden, true);

  // Visible with Push-to-Mute copy when switched to ptm
  micMode = 'ptm';
  ctrl.sync();
  assert.equal(field.hidden, false);
  assert.equal(labelEl.textContent, 'hud.ptmKey');
  assert.equal(statusEl.textContent, 'hud.ptmKeyHint:{"key":"B"}');

  // Selecting Space preset announces ptmKeySaved and updates hint
  presets[0].dispatch('click');
  assert.equal(activeKey, 'Space');
  assert.equal(releaseCount, 1);
  assert.equal(statusEl.textContent, 'hud.ptmKeyHint:{"key":"Space"}');
  assert.equal(announced.at(-1), 'hud.ptmKeySaved:{"key":"Space"}');

  // Switching back to ptt restores ptt copy
  micMode = 'ptt';
  ctrl.sync();
  assert.equal(field.hidden, false);
  assert.equal(labelEl.textContent, 'hud.pttKey');
  assert.equal(statusEl.textContent, 'hud.pttKeyHint:{"key":"Space"}');
});

test('main.js parseSavedMicMode accepts ptm alongside ptt and toggle', async () => {
  const { readFile } = await import('node:fs/promises');
  const mainSrc = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(
    mainSrc,
    /function parseSavedMicMode\(raw\)\s*\{\s*return raw === 'ptt' \|\| raw === 'ptm' \? raw : 'toggle';\s*\}/,
    'parseSavedMicMode must accept ptm alongside ptt and fall back to toggle',
  );
});

test('KeyZ (dance) and Digit6 (confetti) are reserved and rejected for Push-to-Talk', () => {
  for (const code of ['KeyZ', 'Digit6']) {
    assert.equal(RESERVED_PTT_KEYS.has(code), true, `${code} must be in RESERVED_PTT_KEYS`);
    assert.equal(isValidPttKeyCode(code), false, `${code} must fail isValidPttKeyCode`);
    assert.equal(parseSavedPttKey(code), DEFAULT_PTT_KEY, `${code} must fall back to default`);
    const validation = validatePttKeyEvent({ code, key: code.slice(-1).toLowerCase() });
    assert.equal(validation.status, 'reserved', `${code} must return reserved status`);
  }
});
