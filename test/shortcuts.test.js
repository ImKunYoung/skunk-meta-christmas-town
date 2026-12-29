import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canUseCharacterShortcuts,
  hasShortcutModifier,
  isQuickJumpShortcut,
} from '../src/shortcuts.js';

function createContext(overrides = {}) {
  const canvas = { id: 'world' };
  const body = { id: 'body' };
  const hudTitle = { id: 'hud-title' };
  const audioToggle = { id: 'audio-toggle' };
  return {
    canvas,
    body,
    hudTitle,
    audioToggle,
    base: {
      enabled: true,
      activeElement: body,
      pointerLockElement: null,
      canvas,
      body,
      hudTitle,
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

test('isQuickJumpShortcut matches Cmd+K and Ctrl+K without Alt or Shift while single-key shortcuts remain blocked', () => {
  const { canvas, base } = createContext();

  assert.equal(isQuickJumpShortcut({ metaKey: true, code: 'KeyK', key: 'k' }), true);
  assert.equal(isQuickJumpShortcut({ ctrlKey: true, code: 'KeyK', key: 'k' }), true);
  assert.equal(isQuickJumpShortcut({ metaKey: true, key: 'K' }), true);
  assert.equal(isQuickJumpShortcut({ ctrlKey: true, code: 'KeyK', key: 'ㅏ' }), true);

  assert.equal(isQuickJumpShortcut({ code: 'KeyK', key: 'k' }), false);
  assert.equal(
    isQuickJumpShortcut({ metaKey: true, shiftKey: true, code: 'KeyK', key: 'K' }),
    false,
  );
  assert.equal(isQuickJumpShortcut({ ctrlKey: true, altKey: true, code: 'KeyK', key: 'k' }), false);
  assert.equal(isQuickJumpShortcut({ altKey: true, code: 'KeyK', key: 'k' }), false);
  assert.equal(isQuickJumpShortcut({ metaKey: true, code: 'KeyM', key: 'm' }), false);
  assert.equal(isQuickJumpShortcut(null), false);

  assert.equal(
    canUseCharacterShortcuts(
      { metaKey: true, code: 'KeyK', key: 'k' },
      { ...base, enabled: true, activeElement: canvas },
    ),
    false,
  );
  assert.equal(
    canUseCharacterShortcuts(
      { ctrlKey: true, code: 'KeyK', key: 'k' },
      { ...base, enabled: true, activeElement: canvas },
    ),
    false,
  );
});
