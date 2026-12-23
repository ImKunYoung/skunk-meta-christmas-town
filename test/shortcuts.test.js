import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canToggleMapShortcut,
  canUseCharacterShortcuts,
  hasShortcutModifier,
} from '../src/shortcuts.js';

function createContext(overrides = {}) {
  const canvas = { id: 'world' };
  const body = { id: 'body' };
  const hudTitle = { id: 'hud-title' };
  const audioToggle = { id: 'audio-toggle' };
  const mapClose = { id: 'district-map-close' };
  const mapPin = { id: 'map-visitor-pin' };
  const mapMembers = new Set([mapClose, mapPin]);
  const mapContainer = {
    id: 'district-map-modal',
    contains(node) {
      return node === mapContainer || mapMembers.has(node);
    },
  };
  return {
    canvas,
    body,
    hudTitle,
    audioToggle,
    mapClose,
    mapPin,
    mapContainer,
    base: {
      enabled: true,
      activeElement: body,
      pointerLockElement: null,
      canvas,
      body,
      hudTitle,
      mapOpen: false,
      mapContainer,
      ...overrides,
    },
  };
}

test('hasShortcutModifier detects Ctrl, Alt, and Meta modifiers only', () => {
  assert.equal(hasShortcutModifier({}), false);
  assert.equal(hasShortcutModifier({ shiftKey: true }), false);
  assert.equal(hasShortcutModifier({ ctrlKey: true }), true);
  assert.equal(hasShortcutModifier({ altKey: true }), true);
  assert.equal(hasShortcutModifier({ metaKey: true }), true);
});

test('canUseCharacterShortcuts blocks Digit1-Digit4, KeyM, KeyJ, KeyQ, Shift+Q, and KeyB when disabled, HUD-focused, or modified', () => {
  const { canvas, body, hudTitle, audioToggle, base } = createContext();
  const shortcutEvents = [
    { code: 'Digit1', key: '1' },
    { code: 'Digit2', key: '2' },
    { code: 'Digit3', key: '3' },
    { code: 'Digit4', key: '4' },
    { code: 'KeyM', key: 'm' },
    { code: 'KeyJ', key: 'j' },
    { code: 'KeyQ', key: 'q' },
    { code: 'KeyQ', key: 'Q', shiftKey: true },
    { code: 'KeyB', key: 'b' },
  ];

  for (const event of shortcutEvents) {
    assert.equal(
      canUseCharacterShortcuts(event, { ...base, enabled: false, activeElement: body }),
      false,
      `${event.code} must be blocked when character shortcuts are disabled`,
    );
    assert.equal(
      canUseCharacterShortcuts(event, { ...base, enabled: true, activeElement: audioToggle }),
      false,
      `${event.code} must be blocked when focus is on #audio-toggle`,
    );
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey']) {
      assert.equal(
        canUseCharacterShortcuts(
          { ...event, [modifier]: true },
          { ...base, enabled: true, activeElement: canvas },
        ),
        false,
        `${event.code} must be blocked when ${modifier} is held`,
      );
    }

    assert.equal(
      canUseCharacterShortcuts(event, { ...base, enabled: true, activeElement: canvas }),
      true,
      `${event.code} should be allowed when canvas is focused`,
    );
    assert.equal(
      canUseCharacterShortcuts(event, { ...base, enabled: true, activeElement: body }),
      true,
      `${event.code} should be allowed when body is focused`,
    );
    assert.equal(
      canUseCharacterShortcuts(event, { ...base, enabled: true, activeElement: hudTitle }),
      true,
      `${event.code} should be allowed when hudTitle is focused`,
    );
    assert.equal(
      canUseCharacterShortcuts(event, {
        ...base,
        enabled: true,
        activeElement: audioToggle,
        pointerLockElement: canvas,
      }),
      true,
      `${event.code} should be allowed when pointer lock is on canvas`,
    );
  }
});

test('canToggleMapShortcut allows map-scoped dismissal when enabled and blocks when disabled or modified', () => {
  const { audioToggle, mapClose, mapPin, mapContainer, base } = createContext();
  const keyJ = { code: 'KeyJ', key: 'j' };

  // Closed map: follows canUseCharacterShortcuts
  assert.equal(
    canToggleMapShortcut(keyJ, { ...base, mapOpen: false, enabled: true }),
    true,
    'KeyJ should open map when shortcuts are enabled and body is focused',
  );
  assert.equal(
    canToggleMapShortcut(keyJ, { ...base, mapOpen: false, enabled: false }),
    false,
    'KeyJ must not open map when shortcuts are disabled',
  );
  assert.equal(
    canToggleMapShortcut(keyJ, {
      ...base,
      mapOpen: false,
      enabled: true,
      activeElement: audioToggle,
    }),
    false,
    'KeyJ must not open map when focus is on #audio-toggle',
  );

  // Open map: allows closing when focus is inside #district-map-modal and shortcuts are enabled
  for (const activeElement of [mapClose, mapPin, mapContainer]) {
    assert.equal(
      canToggleMapShortcut(keyJ, { ...base, mapOpen: true, enabled: true, activeElement }),
      true,
      `KeyJ should close open map when focus is on ${activeElement.id} and shortcuts are enabled`,
    );
    assert.equal(
      canToggleMapShortcut(keyJ, { ...base, mapOpen: true, enabled: false, activeElement }),
      false,
      `KeyJ must not close open map when focus is on ${activeElement.id} and shortcuts are disabled`,
    );
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey']) {
      assert.equal(
        canToggleMapShortcut(
          { ...keyJ, [modifier]: true },
          { ...base, mapOpen: true, enabled: true, activeElement },
        ),
        false,
        `KeyJ must not close open map when ${modifier} is held`,
      );
    }
  }

  // Open map with focus outside map container on a HUD control
  assert.equal(
    canToggleMapShortcut(keyJ, {
      ...base,
      mapOpen: true,
      enabled: true,
      activeElement: audioToggle,
    }),
    false,
    'KeyJ must not toggle open map when focus is on an unrelated HUD button',
  );
});
