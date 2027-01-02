import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { syncToggleButton } from '../src/audio-check-ui.js';
import { createModalDialogShell, getFocusableWithin } from '../src/focus.js';
import {
  createHudOverlayManager,
  createPhotoModeController,
  createPresenceAlertQueue,
  createShortcutDispatcher,
  createSoloBannerController,
  isEditableTarget,
  releaseHudFocusOnClick,
  syncLazyOverlayTriggers,
  syncNavZoomButtons,
} from '../src/hud-controls.js';
import { t } from '../src/i18n.js';
import {
  createInviteShareModal,
  INVITE_SHARE_MODAL_HTML,
  mountInviteShareModal,
} from '../src/invite-share-modal.js';
import { createPhotoCountdown } from '../src/photo.js';

function createMockElement(tagName = 'div', { id = '', interactive = false } = {}) {
  const listeners = new Map();
  const children = new Set();
  const attributes = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    open: false,
    hidden: false,
    focusCalls: 0,
    parent: null,
    setAttribute(name, value) {
      attributes.set(name, String(value));
    },
    getAttribute(name) {
      return attributes.has(name) ? attributes.get(name) : null;
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    addChild(child) {
      child.parent = el;
      children.add(child);
      return child;
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      for (const child of children) {
        if (child.contains(target)) return true;
      }
      return false;
    },
    closest(selector) {
      if (interactive && selector.includes('button')) return el;
      return el.parent ? el.parent.closest(selector) : null;
    },
    focus() {
      el.focusCalls += 1;
      docState.activeElement = el;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(type, extra = {}) {
      for (const fn of listeners.get(type) ?? []) fn({ type, target: el, ...extra });
    },
  };
  return el;
}

const docState = { activeElement: null };

function createMockDoc(roots) {
  return {
    contains(target) {
      return roots.some((root) => root.contains(target));
    },
  };
}

function makeKeyEvent(overrides = {}) {
  return {
    key: '',
    code: '',
    repeat: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    shiftKey: false,
    target: null,
    defaultPrevented: false,
    preventDefault() {
      this.defaultPrevented = true;
    },
    ...overrides,
  };
}

test('overlay manager enforces mutual exclusion across all four HUD overlays and releases look', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const presenceCard = createMockElement('details', { id: 'presence-card' });
  const presenceSummary = presenceCard.addChild(
    createMockElement('summary', { interactive: true }),
  );
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const navPad = createMockElement('section', { id: 'nav-pad' });
  navPad.hidden = true;
  const navPadToggle = createMockElement('button', { id: 'nav-pad-toggle', interactive: true });
  const mapModal = createMockElement('div', { id: 'district-map-modal' });
  mapModal.hidden = true;
  const mapToggle = createMockElement('button', { id: 'map-toggle', interactive: true });

  const doc = createMockDoc([
    canvas,
    presenceCard,
    audioSettings,
    navPad,
    navPadToggle,
    mapModal,
    mapToggle,
  ]);
  let releaseLookCount = 0;
  let padHoldClears = 0;
  let touchMode = 'pad';
  let focusWorldCount = 0;

  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
    releaseLook: () => {
      releaseLookCount += 1;
    },
  });

  manager.register('presence', {
    element: presenceCard,
    trigger: presenceSummary,
    isDetails: true,
  });
  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });
  manager.register('nav-pad', {
    element: navPad,
    trigger: navPadToggle,
    isOpen: () => !navPad.hidden,
    open: () => {
      navPad.hidden = false;
    },
    close: () => {
      navPad.hidden = true;
      padHoldClears += 1;
      touchMode = 'joystick';
    },
  });
  manager.register('district-map', {
    element: mapModal,
    trigger: mapToggle,
    isOpen: () => !mapModal.hidden,
    open: () => {
      mapModal.hidden = false;
    },
    close: () => {
      mapModal.hidden = true;
    },
  });

  // Native <details> open via toggle event
  presenceCard.open = true;
  presenceCard.dispatchEvent('toggle');
  assert.equal(manager.getOpenId(), 'presence');
  assert.equal(releaseLookCount, 1);

  // Opening audio-settings closes presence-card
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  assert.equal(presenceCard.open, false);
  assert.equal(manager.getOpenId(), 'audio-settings');
  assert.equal(releaseLookCount, 2);

  // Opening nav-pad closes audio-settings
  manager.open('nav-pad');
  assert.equal(audioSettings.open, false);
  assert.equal(navPad.hidden, false);
  assert.equal(manager.getOpenId(), 'nav-pad');

  // Opening district-map closes nav-pad, clears pad holds, and syncs touch mode
  manager.open('district-map', { opener: mapToggle });
  assert.equal(navPad.hidden, true);
  assert.equal(padHoldClears, 1);
  assert.equal(touchMode, 'joystick');
  assert.equal(mapModal.hidden, false);
  assert.equal(manager.getOpenId(), 'district-map');
  assert.equal(focusWorldCount, 0);

  manager.destroy();
});

test('overlay manager dismisses on Escape (restoring trigger focus) and outside pointer click (focusing #world)', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const presenceCard = createMockElement('details', { id: 'presence-card' });
  const presenceSummary = presenceCard.addChild(
    createMockElement('summary', { interactive: true }),
  );
  const presenceItem = presenceCard.addChild(createMockElement('button', { interactive: true }));
  const navPad = createMockElement('section', { id: 'nav-pad' });
  navPad.hidden = true;
  const navPadToggle = createMockElement('button', { id: 'nav-pad-toggle', interactive: true });
  const otherButton = createMockElement('button', { id: 'mic-toggle', interactive: true });

  const doc = createMockDoc([canvas, presenceCard, navPad, navPadToggle, otherButton]);
  let focusWorldCount = 0;

  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
  });

  manager.register('presence', {
    element: presenceCard,
    trigger: presenceSummary,
    isDetails: true,
  });
  manager.register('nav-pad', {
    element: navPad,
    trigger: navPadToggle,
    isOpen: () => !navPad.hidden,
    open: () => {
      navPad.hidden = false;
    },
    close: () => {
      navPad.hidden = true;
    },
  });

  // Escape closes presence-card and restores focus to its summary trigger
  presenceCard.open = true;
  presenceCard.dispatchEvent('toggle');
  assert.equal(manager.handleEscape(), true);
  assert.equal(presenceCard.open, false);
  assert.equal(docState.activeElement, presenceSummary);

  // Clicking inside presence-card does not dismiss it
  presenceCard.open = true;
  presenceCard.dispatchEvent('toggle');
  assert.equal(manager.handlePointerDown({ target: presenceItem }), false);
  assert.equal(presenceCard.open, true);

  // Clicking on canvas dismisses presence-card and focuses #world
  assert.equal(manager.handlePointerDown({ target: canvas }), true);
  assert.equal(presenceCard.open, false);
  assert.equal(focusWorldCount, 1);
  assert.equal(docState.activeElement, canvas);

  // Clicking nav-pad trigger while open does not trigger outside-click dismissal
  manager.open('nav-pad');
  assert.equal(manager.handlePointerDown({ target: navPadToggle }), false);
  assert.equal(navPad.hidden, false);

  // Clicking another interactive HUD button closes nav-pad without stealing focus to #world
  const prevWorldFocus = focusWorldCount;
  assert.equal(manager.handlePointerDown({ target: otherButton }), true);
  assert.equal(navPad.hidden, true);
  assert.equal(focusWorldCount, prevWorldFocus);

  manager.destroy();
});

test('shortcut dispatcher enforces Keys off, routes KeyM to map, KeyV to mic mute, KeyQ to action cycling, and never intercepts Tab', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const hudButton = createMockElement('button', { id: 'audio-toggle', interactive: true });
  const chatInput = createMockElement('input', { id: 'chat-input', interactive: true });

  let shortcutsEnabled = true;
  let pointerLocked = false;
  let overlayOpen = false;
  let mapOpen = false;
  let actionCount = 2;
  const activeAction = true;
  const calls = [];
  const heldKeys = new Set();

  const overlayManager = {
    hasOpenOverlay: () => overlayOpen || mapOpen,
    handleEscape: () => {
      if (mapOpen) {
        mapOpen = false;
        calls.push('escape-map');
        return true;
      }
      if (overlayOpen) {
        overlayOpen = false;
        calls.push('escape-overlay');
        return true;
      }
      return false;
    },
  };

  const dispatch = createShortcutDispatcher({
    isInWorld: () => true,
    isEditableTarget: (target) => target === chatInput,
    hasShortcutModifier: (e) => e.ctrlKey || e.altKey || e.metaKey,
    canUseCharacterShortcuts: (e) => {
      if (!shortcutsEnabled || e.ctrlKey || e.altKey || e.metaKey) return false;
      if (overlayManager.hasOpenOverlay()) return false;
      return docState.activeElement === canvas || pointerLocked;
    },
    isCharacterShortcutsEnabled: () => shortcutsEnabled,
    overlayManager,
    getActionCount: () => actionCount,
    cycleAction: (dir) => calls.push(`cycle:${dir}`),
    emoteKeys: { Digit1: 'wave', Digit2: 'clap', Digit3: 'cheer', Digit4: 'heart' },
    sendEmote: (emote) => calls.push(`emote:${emote}`),
    toggleMic: () => calls.push('mic-toggle'),
    hasActiveAction: () => activeAction,
    triggerInteraction: () => calls.push('interact'),
    openDistrictMap: () => {
      mapOpen = true;
      calls.push('map-open');
    },
    isDistrictMapOpen: () => mapOpen,
    closeDistrictMap: () => {
      mapOpen = false;
      calls.push('map-close');
    },
    canOpenChatWithEnter: (e) => e.target === canvas,
    openChat: () => calls.push('open-chat'),
    lookKeys: new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']),
    resetCameraPitch: () => calls.push('reset-pitch'),
    handleLookKeyTap: (code) => calls.push(`look:${code}`),
    characterWalkKeys: new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']),
    navigationKeys: new Set(['ArrowUp', 'ArrowDown', 'ShiftLeft']),
    addKey: (code) => heldKeys.add(code),
    hasKey: (code) => heldKeys.has(code),
    releaseLook: () => calls.push('release-look'),
    focusWorld: () => {
      docState.activeElement = canvas;
      calls.push('focus-world');
    },
    isHudFocused: () => docState.activeElement === hudButton,
  });

  // With canvas focus and Keys on: KeyV mutes mic, Digit1 emotes, KeyE interacts, KeyW moves, KeyQ cycles
  docState.activeElement = canvas;
  const vEv = makeKeyEvent({ code: 'KeyV', key: 'v', target: canvas });
  assert.equal(dispatch(vEv), true);
  assert.equal(vEv.defaultPrevented, true);

  const d1Ev = makeKeyEvent({ code: 'Digit1', key: '1', target: canvas });
  assert.equal(dispatch(d1Ev), true);
  assert.equal(d1Ev.defaultPrevented, true);

  const eEv = makeKeyEvent({ code: 'KeyE', key: 'e', target: canvas });
  assert.equal(dispatch(eEv), true);

  const wEv = makeKeyEvent({ code: 'KeyW', key: 'w', target: canvas });
  assert.equal(dispatch(wEv), true);
  assert.equal(heldKeys.has('KeyW'), true);

  // KeyQ cycles forward and Shift+Q cycles backward when actionCount >= 2
  const qCanvas = makeKeyEvent({ code: 'KeyQ', key: 'q', target: canvas });
  assert.equal(dispatch(qCanvas), true);
  assert.equal(qCanvas.defaultPrevented, true);

  const shiftQCanvas = makeKeyEvent({
    code: 'KeyQ',
    key: 'Q',
    shiftKey: true,
    target: canvas,
  });
  assert.equal(dispatch(shiftQCanvas), true);
  assert.equal(shiftQCanvas.defaultPrevented, true);

  // KeyQ ignores key repeat
  const repeatQ = makeKeyEvent({ code: 'KeyQ', key: 'q', repeat: true, target: canvas });
  assert.equal(dispatch(repeatQ), false);
  assert.equal(repeatQ.defaultPrevented, false);

  // Tab and Shift+Tab are NEVER intercepted even when canvas has focus and multiple actions exist
  const tabCanvas = makeKeyEvent({ code: 'Tab', key: 'Tab', target: canvas });
  assert.equal(dispatch(tabCanvas), false);
  assert.equal(tabCanvas.defaultPrevented, false);

  const shiftTabCanvas = makeKeyEvent({
    code: 'Tab',
    key: 'Tab',
    shiftKey: true,
    target: canvas,
  });
  assert.equal(dispatch(shiftTabCanvas), false);
  assert.equal(shiftTabCanvas.defaultPrevented, false);

  assert.deepEqual(calls, ['mic-toggle', 'emote:wave', 'interact', 'cycle:1', 'cycle:-1']);
  calls.length = 0;

  // KeyM opens and closes district map
  const mOpen = makeKeyEvent({ code: 'KeyM', key: 'm', target: canvas });
  assert.equal(dispatch(mOpen), true);
  assert.equal(mapOpen, true);
  const mClose = makeKeyEvent({ code: 'KeyM', key: 'm', target: hudButton });
  assert.equal(dispatch(mClose), true);
  assert.equal(mapOpen, false);
  assert.deepEqual(calls, ['map-open', 'map-close']);
  calls.length = 0;

  // Tab does NOT preventDefault when focus sits on a HUD button
  docState.activeElement = hudButton;
  const tabHud = makeKeyEvent({ code: 'Tab', key: 'Tab', target: hudButton });
  assert.equal(dispatch(tabHud), false);
  assert.equal(tabHud.defaultPrevented, false);

  // Single-key shortcuts (including KeyQ) do NOT fire when focus sits on a HUD button
  for (const code of [
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
    'KeyM',
    'KeyV',
    'KeyE',
    'KeyQ',
    'KeyW',
  ]) {
    const ev = makeKeyEvent({ code, target: hudButton });
    assert.equal(dispatch(ev), false, `${code} must not fire on HUD button focus`);
    assert.equal(ev.defaultPrevented, false);
  }
  assert.deepEqual(calls, []);

  // KeyQ does NOT fire when an overlay is open even if canvas had focus
  docState.activeElement = canvas;
  overlayOpen = true;
  const qOverlay = makeKeyEvent({ code: 'KeyQ', key: 'q', target: canvas });
  assert.equal(dispatch(qOverlay), false);
  assert.equal(qOverlay.defaultPrevented, false);

  // Escape closes active overlay without releasing look
  const escOverlay = makeKeyEvent({ key: 'Escape', code: 'Escape', target: canvas });
  assert.equal(dispatch(escOverlay), true);
  assert.equal(escOverlay.defaultPrevented, true);
  assert.deepEqual(calls, ['escape-overlay']);
  calls.length = 0;

  // Escape with no overlay open calls releaseLook()
  const escWorld = makeKeyEvent({ key: 'Escape', code: 'Escape', target: canvas });
  assert.equal(dispatch(escWorld), true);
  assert.deepEqual(calls, ['release-look']);
  calls.length = 0;

  // Keys off blocks Digit1-4, KeyM, KeyV, KeyE, KeyQ, and WASD even with canvas focus
  shortcutsEnabled = false;
  heldKeys.clear();
  for (const code of [
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
    'KeyM',
    'KeyV',
    'KeyE',
    'KeyQ',
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
  ]) {
    const ev = makeKeyEvent({ code, target: canvas });
    assert.equal(dispatch(ev), false, `${code} must be blocked when Keys off`);
    assert.equal(ev.defaultPrevented, false);
  }
  assert.deepEqual(calls, []);
  assert.equal(heldKeys.size, 0);

  // With pointer lock and Keys on, KeyQ cycles actions while Tab remains unintercepted
  shortcutsEnabled = true;
  docState.activeElement = hudButton;
  pointerLocked = true;
  const tabLocked = makeKeyEvent({ code: 'Tab', key: 'Tab', target: canvas });
  assert.equal(dispatch(tabLocked), false);
  assert.equal(tabLocked.defaultPrevented, false);

  const qLocked = makeKeyEvent({ code: 'KeyQ', key: 'q', target: canvas });
  assert.equal(dispatch(qLocked), true);
  assert.equal(qLocked.defaultPrevented, true);
  assert.deepEqual(calls, ['cycle:1']);
  calls.length = 0;

  // KeyQ does not fire when fewer than 2 action candidates exist
  actionCount = 1;
  const qSingle = makeKeyEvent({ code: 'KeyQ', key: 'q', target: canvas });
  assert.equal(dispatch(qSingle), false);
  assert.equal(qSingle.defaultPrevented, false);
  assert.deepEqual(calls, []);
});

test('prompt markup exposes always-mounted polite status region and aligns #spot-cycle label in name', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const css =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');

  // #prompt-status must be mounted inside #prompt-stack without hidden
  const stackMatch = html.match(
    /<div id="prompt-stack"[^>]*>([\s\S]*?)<\/div>\s*<div class="emote-bar/,
  );
  assert.ok(stackMatch, 'Expected #prompt-stack container in index.html');
  const statusMatch = stackMatch[1].match(/<div\b[^>]*id="prompt-status"[^>]*>/);
  assert.ok(statusMatch, 'Expected #prompt-status inside #prompt-stack');
  assert.match(statusMatch[0], /\bclass="sr-only"/);
  assert.match(statusMatch[0], /\brole="status"/);
  assert.match(statusMatch[0], /\baria-live="polite"/);
  assert.match(statusMatch[0], /\baria-atomic="true"/);
  assert.doesNotMatch(statusMatch[0], /\bhidden\b/);

  // #spot-cycle must derive its accessible name from visible text (no static aria-label override)
  const cycleMatch = html.match(/<button\b[^>]*id="spot-cycle"[^>]*>/);
  assert.ok(cycleMatch, 'Expected #spot-cycle button in index.html');
  assert.doesNotMatch(cycleMatch[0], /\baria-label=/);
  assert.doesNotMatch(cycleMatch[0], /\bdata-i18n-aria-label=/);

  // .sr-only utility class must exist and empty .prompt-stack must not use display: none
  assert.match(css, /\.sr-only\s*\{/);
  assert.doesNotMatch(css, /\.prompt-stack:not\(:has\([^)]*\)\)\s*\{\s*display:\s*none;/);
});

test('controls-help overlay enforces mutual exclusion with audio-settings and district-map and restores focus on Escape', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const helpToggle = audioSettings.addChild(
    createMockElement('button', { id: 'controls-help-toggle', interactive: true }),
  );
  const mapModal = createMockElement('div', { id: 'district-map-modal' });
  mapModal.hidden = true;
  const mapToggle = createMockElement('button', { id: 'map-toggle', interactive: true });
  const helpModal = createMockElement('div', { id: 'controls-help-modal' });
  helpModal.hidden = true;
  const helpClose = helpModal.addChild(
    createMockElement('button', { id: 'controls-help-close', interactive: true }),
  );

  const doc = createMockDoc([canvas, audioSettings, mapModal, mapToggle, helpModal]);
  let releaseLookCount = 0;

  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
    releaseLook: () => {
      releaseLookCount += 1;
    },
  });

  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });
  manager.register('district-map', {
    element: mapModal,
    trigger: mapToggle,
    isOpen: () => !mapModal.hidden,
    open: () => {
      mapModal.hidden = false;
    },
    close: () => {
      mapModal.hidden = true;
    },
  });
  manager.register('controls-help', {
    element: helpModal,
    trigger: audioSummary,
    triggers: [audioSummary, helpToggle],
    isOpen: () => !helpModal.hidden,
    open: () => {
      helpModal.hidden = false;
      helpClose.focus();
    },
    close: () => {
      helpModal.hidden = true;
    },
  });

  // Opening controls-help from inside audio-settings closes audio-settings and releases look
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  assert.equal(manager.getOpenId(), 'audio-settings');

  manager.open('controls-help', { opener: audioSummary });
  assert.equal(audioSettings.open, false);
  assert.equal(helpModal.hidden, false);
  assert.equal(manager.getOpenId(), 'controls-help');
  assert.equal(docState.activeElement, helpClose);
  assert.equal(releaseLookCount, 2);

  // Escape closes controls-help and restores focus to #audio-settings summary
  assert.equal(manager.handleEscape(), true);
  assert.equal(helpModal.hidden, true);
  assert.equal(manager.getOpenId(), null);
  assert.equal(docState.activeElement, audioSummary);

  // Mutual exclusion between district-map and controls-help
  manager.open('district-map', { opener: mapToggle });
  assert.equal(mapModal.hidden, false);
  manager.open('controls-help', { opener: canvas });
  assert.equal(mapModal.hidden, true);
  assert.equal(helpModal.hidden, false);
  assert.equal(manager.getOpenId(), 'controls-help');

  manager.open('district-map', { opener: mapToggle });
  assert.equal(helpModal.hidden, true);
  assert.equal(mapModal.hidden, false);
  assert.equal(manager.getOpenId(), 'district-map');

  manager.destroy();
});

test('shortcut dispatcher binds ? and H to toggle controls-help, respects editable/modifier/keys-off guards, and blocks world shortcuts while open', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const chatInput = createMockElement('input', { id: 'chat-input', interactive: true });
  const visitorName = createMockElement('input', { id: 'visitor-name', interactive: true });
  const helpClose = createMockElement('button', { id: 'controls-help-close', interactive: true });

  let shortcutsEnabled = true;
  let mapOpen = false;
  let helpOpen = false;
  const calls = [];
  const heldKeys = new Set();

  const overlayManager = {
    hasOpenOverlay: () => mapOpen || helpOpen,
    handleEscape: () => {
      if (helpOpen) {
        helpOpen = false;
        calls.push('escape-help');
        return true;
      }
      if (mapOpen) {
        mapOpen = false;
        calls.push('escape-map');
        return true;
      }
      return false;
    },
  };

  const dispatch = createShortcutDispatcher({
    isInWorld: () => true,
    isEditableTarget: (target) => target === chatInput || target === visitorName,
    hasShortcutModifier: (e) => e.ctrlKey || e.altKey || e.metaKey,
    canUseCharacterShortcuts: (e) => {
      if (!shortcutsEnabled || e.ctrlKey || e.altKey || e.metaKey) return false;
      if (overlayManager.hasOpenOverlay()) return false;
      return docState.activeElement === canvas;
    },
    isCharacterShortcutsEnabled: () => shortcutsEnabled,
    isCanvasFocusedOrLocked: () => docState.activeElement === canvas,
    overlayManager,
    isRiding: () => false,
    getActionCount: () => 2,
    cycleAction: (dir) => calls.push(`cycle:${dir}`),
    emoteKeys: { Digit1: 'wave', Digit2: 'clap', Digit3: 'cheer', Digit4: 'heart' },
    sendEmote: (emote) => calls.push(`emote:${emote}`),
    toggleMic: () => calls.push('mic-toggle'),
    hasActiveAction: () => true,
    triggerInteraction: () => calls.push('interact'),
    openDistrictMap: () => {
      mapOpen = true;
      calls.push('map-open');
    },
    isDistrictMapOpen: () => mapOpen,
    closeDistrictMap: () => {
      mapOpen = false;
      calls.push('map-close');
    },
    openControlsHelp: () => {
      helpOpen = true;
      docState.activeElement = helpClose;
      calls.push('help-open');
    },
    isControlsHelpOpen: () => helpOpen,
    closeControlsHelp: () => {
      helpOpen = false;
      docState.activeElement = canvas;
      calls.push('help-close');
    },
    canOpenChatWithEnter: (e) => e.target === canvas,
    openChat: () => calls.push('open-chat'),
    lookKeys: new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']),
    resetCameraPitch: () => calls.push('reset-pitch'),
    handleLookKeyTap: (code) => calls.push(`look:${code}`),
    characterWalkKeys: new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']),
    navigationKeys: new Set(['ArrowUp', 'ArrowDown', 'ShiftLeft']),
    addKey: (code) => heldKeys.add(code),
    hasKey: (code) => heldKeys.has(code),
    releaseLook: () => calls.push('release-look'),
    focusWorld: () => {
      docState.activeElement = canvas;
      calls.push('focus-world');
    },
  });

  docState.activeElement = canvas;

  // Shift+/ producing '?' opens controls-help, and pressing '?' again closes it
  const qOpen = makeKeyEvent({ key: '?', code: 'Slash', shiftKey: true, target: canvas });
  assert.equal(dispatch(qOpen), true);
  assert.equal(qOpen.defaultPrevented, true);
  assert.equal(helpOpen, true);

  // While controls-help is open, world shortcuts and KeyM/KeyQ/Tab are blocked
  for (const ev of [
    makeKeyEvent({ code: 'KeyM', key: 'm', target: helpClose }),
    makeKeyEvent({ code: 'KeyQ', key: 'q', target: helpClose }),
    makeKeyEvent({ code: 'KeyV', key: 'v', target: helpClose }),
    makeKeyEvent({ code: 'KeyE', key: 'e', target: helpClose }),
    makeKeyEvent({ code: 'KeyW', key: 'w', target: helpClose }),
    makeKeyEvent({ code: 'Digit1', key: '1', target: helpClose }),
    makeKeyEvent({ code: 'Tab', key: 'Tab', target: helpClose }),
    makeKeyEvent({ code: 'ArrowUp', key: 'ArrowUp', target: helpClose }),
  ]) {
    assert.equal(dispatch(ev), false, `${ev.code} must be blocked while controls-help is open`);
  }
  assert.equal(heldKeys.size, 0);

  const qClose = makeKeyEvent({ key: '?', code: 'Slash', shiftKey: true, target: helpClose });
  assert.equal(dispatch(qClose), true);
  assert.equal(qClose.defaultPrevented, true);
  assert.equal(helpOpen, false);

  // KeyH opens and closes controls-help
  const hOpen = makeKeyEvent({ key: 'h', code: 'KeyH', target: canvas });
  assert.equal(dispatch(hOpen), true);
  assert.equal(helpOpen, true);
  const hClose = makeKeyEvent({ key: 'h', code: 'KeyH', target: helpClose });
  assert.equal(dispatch(hClose), true);
  assert.equal(helpOpen, false);
  assert.deepEqual(calls, ['help-open', 'help-close', 'help-open', 'help-close']);
  calls.length = 0;

  // Modifiers (Ctrl, Alt, Meta) block ? and H
  for (const mod of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    assert.equal(
      dispatch(makeKeyEvent({ key: '?', code: 'Slash', shiftKey: true, target: canvas, ...mod })),
      false,
    );
    assert.equal(dispatch(makeKeyEvent({ key: 'h', code: 'KeyH', target: canvas, ...mod })), false);
  }
  assert.equal(helpOpen, false);

  // Editable targets (#chat-input, #visitor-name) block ? and H
  for (const editable of [chatInput, visitorName]) {
    assert.equal(
      dispatch(makeKeyEvent({ key: '?', code: 'Slash', shiftKey: true, target: editable })),
      false,
    );
    assert.equal(dispatch(makeKeyEvent({ key: 'h', code: 'KeyH', target: editable })), false);
  }
  assert.equal(helpOpen, false);

  // Keys off blocks opening and closing with ? or H, while still allowing Escape if opened via menu
  shortcutsEnabled = false;
  assert.equal(
    dispatch(makeKeyEvent({ key: '?', code: 'Slash', shiftKey: true, target: canvas })),
    false,
  );
  assert.equal(dispatch(makeKeyEvent({ key: 'h', code: 'KeyH', target: canvas })), false);
  assert.equal(helpOpen, false);

  helpOpen = true;
  const hBlocked = makeKeyEvent({ key: 'h', code: 'KeyH', target: helpClose });
  assert.equal(dispatch(hBlocked), false);
  assert.equal(hBlocked.defaultPrevented, false);
  assert.equal(helpOpen, true);

  const qBlocked = makeKeyEvent({ key: '?', code: 'Slash', shiftKey: true, target: helpClose });
  assert.equal(dispatch(qBlocked), false);
  assert.equal(qBlocked.defaultPrevented, false);
  assert.equal(helpOpen, true);

  const escClose = makeKeyEvent({ key: 'Escape', code: 'Escape', target: helpClose });
  assert.equal(dispatch(escClose), true);
  assert.equal(escClose.defaultPrevented, true);
  assert.equal(helpOpen, false);
  assert.deepEqual(calls, ['escape-help']);
});

test('syncToggleButton sets aria-pressed, data-state, stable label, title, and clears stale aria-label/describedBy', () => {
  const attrs = new Map([['aria-label', 'Enable Quiet mode']]);
  const button = {
    dataset: {},
    title: '',
    textContent: '',
    setAttribute(name, value) {
      attrs.set(name, value);
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
  };
  const labelEl = { textContent: '' };

  syncToggleButton(button, {
    pressed: false,
    state: 'off',
    label: 'Quiet mode',
    labelEl,
    ariaLabel: null,
  });
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(button.dataset.state, 'off');
  assert.equal(labelEl.textContent, 'Quiet mode');
  assert.equal(button.title, 'Quiet mode');
  assert.equal(button.getAttribute('aria-label'), null);
  assert.equal(button.getAttribute('aria-describedby'), null);

  // Toggling to pressed keeps visible label and tooltip identical while updating aria-pressed and data-state.
  syncToggleButton(button, {
    pressed: true,
    state: 'on',
    label: 'Quiet mode',
    labelEl,
    ariaLabel: null,
    describedBy: 'mic-status',
  });
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(button.dataset.state, 'on');
  assert.equal(labelEl.textContent, 'Quiet mode');
  assert.equal(button.title, 'Quiet mode');
  assert.equal(button.getAttribute('aria-describedby'), 'mic-status');

  // Clearing describedBy and setting direct textContent + custom title works without labelEl.
  syncToggleButton(button, {
    pressed: true,
    state: null,
    label: 'Tap pad',
    title: 'Tap pad',
    describedBy: null,
  });
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal('state' in button.dataset, false);
  assert.equal(button.textContent, 'Tap pad');
  assert.equal(button.title, 'Tap pad');
  assert.equal(button.getAttribute('aria-describedby'), null);

  // Null button is safely ignored.
  assert.doesNotThrow(() => syncToggleButton(null, { pressed: true, label: 'Music' }));
});

test('photo mode controller manages keyboard focus, disabled shutter fallback, KeyP canvas focus, pointer focus, and announcements', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const topBar = createMockElement('header', { id: 'top-bar' });
  const photoToggle = topBar.addChild(
    createMockElement('button', { id: 'photo-toggle', interactive: true }),
  );
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const photoBar = createMockElement('div', { id: 'photo-bar' });
  photoBar.hidden = true;
  const photoShutter = photoBar.addChild(
    createMockElement('button', { id: 'photo-shutter', interactive: true }),
  );
  const photoViewToggle = photoBar.addChild(
    createMockElement('button', { id: 'photo-view-toggle', interactive: true }),
  );
  const photoSelfieToggle = photoBar.addChild(
    createMockElement('button', { id: 'photo-selfie-toggle', interactive: true }),
  );
  const photoExit = photoBar.addChild(
    createMockElement('button', { id: 'photo-exit', interactive: true }),
  );

  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    contains(target) {
      return [canvas, topBar, audioSettings, photoBar].some((root) => root.contains(target));
    },
  };

  let focusWorldCount = 0;
  let releaseLookCount = 0;
  let bodyPhotoMode = false;
  const announcements = [];
  const stateOrder = [];

  // Track visibility order when focus() is called on photoShutter or photoToggle
  const origShutterFocus = photoShutter.focus;
  photoShutter.focus = () => {
    stateOrder.push(`focus-shutter:barHidden=${photoBar.hidden}`);
    origShutterFocus();
  };
  const origToggleFocus = photoToggle.focus;
  photoToggle.focus = () => {
    stateOrder.push(`focus-toggle:bodyPhotoMode=${bodyPhotoMode}`);
    origToggleFocus();
  };

  const overlayManager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
    releaseLook: () => {
      releaseLookCount += 1;
    },
  });
  overlayManager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });

  const controller = createPhotoModeController({
    doc,
    canvas,
    trigger: photoToggle,
    photoBar,
    primaryFocus: photoShutter,
    fallbackFocus: [photoViewToggle, photoSelfieToggle, photoExit],
    overlayManager,
    canEnter: () => true,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
    releaseLook: () => {
      releaseLookCount += 1;
    },
    onStateChange: (active) => {
      bodyPhotoMode = active;
      photoBar.hidden = !active;
      stateOrder.push(`state:${active}`);
    },
    onAnnounce: (active, { reason }) => {
      announcements.push({ active, reason });
    },
  });

  // 1. Keyboard entry from #photo-toggle closes open HUD overlays, unhides #photo-bar before focusing #photo-shutter,
  //    stays outside overlayManager.hasOpenOverlay(), and announces entry
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  assert.equal(overlayManager.hasOpenOverlay(), true);
  docState.activeElement = photoToggle;

  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: photoToggle }), true);
  assert.equal(controller.isActive(), true);
  assert.equal(audioSettings.open, false);
  assert.equal(overlayManager.hasOpenOverlay(), false);
  assert.equal(photoBar.hidden, false);
  assert.equal(docState.activeElement, photoShutter);
  assert.deepEqual(stateOrder, ['state:true', 'focus-shutter:barHidden=false']);
  assert.deepEqual(announcements, [{ active: true, reason: 'keyboard' }]);

  // 2. Keyboard exit removes body.photo-mode before restoring focus to #photo-toggle and announces exit
  stateOrder.length = 0;
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(controller.isActive(), false);
  assert.equal(photoBar.hidden, true);
  assert.equal(docState.activeElement, photoToggle);
  assert.deepEqual(stateOrder, ['state:false', 'focus-toggle:bodyPhotoMode=false']);
  assert.deepEqual(announcements, [
    { active: true, reason: 'keyboard' },
    { active: false, reason: 'keyboard' },
  ]);

  // 3. Disabled #photo-shutter (e.g. WebGL context loss) falls back to #photo-view-toggle, then #photo-exit
  photoShutter.disabled = true;
  docState.activeElement = photoToggle;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: photoToggle }), true);
  assert.equal(docState.activeElement, photoViewToggle);
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(docState.activeElement, photoToggle);

  photoViewToggle.disabled = true;
  photoSelfieToggle.disabled = true;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: photoToggle }), true);
  assert.equal(docState.activeElement, photoExit);
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(docState.activeElement, photoToggle);
  photoShutter.disabled = false;
  photoViewToggle.disabled = false;
  photoSelfieToggle.disabled = false;

  // 4. KeyP from <canvas> keeps focus on <canvas>; exiting with focus on <canvas> keeps <canvas>
  docState.activeElement = canvas;
  const worldFocusBeforeKeyP = focusWorldCount;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: canvas }), true);
  assert.equal(docState.activeElement, canvas);
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(docState.activeElement, canvas);
  assert.equal(focusWorldCount, worldFocusBeforeKeyP + 1);

  // 5. KeyP from <canvas>, then user tabs into #photo-bar, then exits via Escape/#photo-exit -> restores #photo-toggle
  docState.activeElement = canvas;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: canvas }), true);
  docState.activeElement = photoExit;
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(docState.activeElement, photoToggle);

  // 6. Pointer entry and exit call focusWorld() and announce transitions
  const worldFocusBeforePointer = focusWorldCount;
  assert.equal(controller.setActive(true, { reason: 'pointer' }), true);
  assert.equal(focusWorldCount, worldFocusBeforePointer + 1);
  assert.equal(docState.activeElement, canvas);
  assert.equal(controller.setActive(false, { reason: 'pointer' }), true);
  assert.equal(focusWorldCount, worldFocusBeforePointer + 2);
  assert.equal(docState.activeElement, canvas);

  // 7. Programmatic teardown (e.g. returnToLanding) skips focus changes and skips announcements
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: photoToggle }), true);
  const announceCountBeforeTeardown = announcements.length;
  const worldFocusBeforeTeardown = focusWorldCount;
  const toggleFocusCallsBeforeTeardown = photoToggle.focusCalls;
  assert.equal(controller.setActive(false, { reason: 'programmatic', announce: false }), true);
  assert.equal(controller.isActive(), false);
  assert.equal(announcements.length, announceCountBeforeTeardown);
  assert.equal(focusWorldCount, worldFocusBeforeTeardown);
  assert.equal(photoToggle.focusCalls, toggleFocusCallsBeforeTeardown);
  assert.ok(releaseLookCount > 0);

  overlayManager.destroy();
});

test('nav-pad focuses #nav-pad-close on keyboard open, restores focus to #audio-settings summary on close, preserves pointer/programmatic open, and falls back to focusWorld when triggers are hidden', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const settingsPopover = audioSettings.addChild(createMockElement('div'));
  const navPadToggle = settingsPopover.addChild(
    createMockElement('button', { id: 'nav-pad-toggle', interactive: true }),
  );
  const navPad = createMockElement('section', { id: 'nav-pad' });
  navPad.hidden = true;
  const navPadClose = navPad.addChild(
    createMockElement('button', { id: 'nav-pad-close', interactive: true }),
  );

  const doc = createMockDoc([canvas, audioSettings, navPad]);
  let focusWorldCount = 0;

  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
  });

  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });
  manager.register('nav-pad', {
    element: navPad,
    trigger: navPadToggle,
    fallbackTrigger: audioSummary,
    isOpen: () => !navPad.hidden,
    open: (options) => {
      navPad.hidden = false;
      if (options?.reason === 'keyboard') {
        navPadClose.focus({ preventScroll: true });
      }
    },
    close: () => {
      navPad.hidden = true;
    },
  });

  // 1. Keyboard open from inside open <details id="audio-settings"> closes details and focuses #nav-pad-close
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  navPadToggle.focus();
  assert.equal(docState.activeElement, navPadToggle);

  manager.open('nav-pad', { reason: 'keyboard' });
  assert.equal(audioSettings.open, false);
  assert.equal(navPad.hidden, false);
  assert.equal(docState.activeElement, navPadClose);

  // 2. Escape closes nav-pad, skips hidden #nav-pad-toggle inside closed <details>, and restores focus to #audio-settings > summary
  const prevToggleFocusCalls = navPadToggle.focusCalls;
  assert.equal(manager.handleEscape(), true);
  assert.equal(navPad.hidden, true);
  assert.equal(navPadToggle.focusCalls, prevToggleFocusCalls);
  assert.equal(docState.activeElement, audioSummary);
  assert.equal(focusWorldCount, 0);

  // 3. Keyboard close via #nav-pad-close also restores focus to #audio-settings > summary
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  manager.open('nav-pad', { reason: 'keyboard' });
  assert.equal(docState.activeElement, navPadClose);
  assert.equal(manager.close('nav-pad', { reason: 'keyboard' }), true);
  assert.equal(navPad.hidden, true);
  assert.equal(docState.activeElement, audioSummary);
  assert.equal(focusWorldCount, 0);

  // 4. Pointer open leaves focus behavior unchanged (does not focus #nav-pad-close)
  docState.activeElement = canvas;
  const prevCloseFocusCalls = navPadClose.focusCalls;
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  manager.open('nav-pad', { reason: 'pointer' });
  assert.equal(navPad.hidden, false);
  assert.equal(navPadClose.focusCalls, prevCloseFocusCalls);
  assert.equal(docState.activeElement, canvas);
  manager.close('nav-pad', { reason: 'pointer' });
  assert.equal(focusWorldCount, 1);

  // 5. Programmatic open (e.g. setTouchMode('pad')) does not steal focus
  docState.activeElement = canvas;
  manager.open('nav-pad');
  assert.equal(navPad.hidden, false);
  assert.equal(navPadClose.focusCalls, prevCloseFocusCalls);
  assert.equal(docState.activeElement, canvas);

  // 6. When both trigger and fallback trigger are hidden/unfocusable, keyboard close falls back to focusWorld()
  audioSummary.hidden = true;
  assert.equal(manager.handleEscape(), true);
  assert.equal(navPad.hidden, true);
  assert.equal(focusWorldCount, 2);
  assert.equal(docState.activeElement, canvas);

  // 7. When fallback trigger is disabled, keyboard close also falls back to focusWorld()
  audioSummary.hidden = false;
  audioSummary.disabled = true;
  manager.open('nav-pad', { reason: 'keyboard' });
  assert.equal(manager.handleEscape(), true);
  assert.equal(focusWorldCount, 3);
  assert.equal(docState.activeElement, canvas);

  manager.destroy();
});

test('controls-help tab panels are keyboard-focusable with inset focus ring and Tab trap excludes inactive tab', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/controls-help-modal.js', import.meta.url), 'utf8');
  const css =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/controls-help-modal.css', import.meta.url), 'utf8');

  // Both scrollable help tab panels must declare tabindex="0", and touch panel starts hidden
  const kbPanelMatch = html.match(/<div\b[^>]*id="controls-panel-keyboard"[^>]*>/);
  assert.ok(kbPanelMatch, 'Expected #controls-panel-keyboard in index.html');
  assert.match(kbPanelMatch[0], /\brole="tabpanel"/);
  assert.match(kbPanelMatch[0], /\btabindex="0"/);
  assert.doesNotMatch(kbPanelMatch[0], /\bhidden\b/);

  const touchPanelMatch = html.match(/<div\b[^>]*id="controls-panel-touch"[^>]*>/);
  assert.ok(touchPanelMatch, 'Expected #controls-panel-touch in index.html');
  assert.match(touchPanelMatch[0], /\brole="tabpanel"/);
  assert.match(touchPanelMatch[0], /\btabindex="0"/);
  assert.match(touchPanelMatch[0], /\bhidden\b/);

  // .help-modal-body:focus-visible must use an inset outline so .help-modal-shell does not clip it
  assert.match(
    css,
    /\.help-modal-body:focus-visible\s*\{[^}]*outline:\s*2px solid #ffcf87;[^}]*outline-offset:\s*-2px;/,
  );

  // Simulate #controls-help-modal Tab trap with roving tabindex on tabs and hidden on inactive panel
  const prevWin = globalThis.window;
  globalThis.window = {
    getComputedStyle: (el) => ({
      display: el.hidden ? 'none' : 'block',
      visibility: 'visible',
    }),
  };

  try {
    let activeElement = null;
    const mkEl = (id, { tabIndex = 0, hidden = false } = {}) => {
      const node = {
        id,
        tabIndex,
        hidden,
        hasAttribute: () => false,
        getAttribute: (name) => (name === 'tabindex' ? String(node.tabIndex) : null),
        closest: (sel) => (sel.includes('[hidden]') && node.hidden ? node : null),
        getBoundingClientRect: () =>
          node.hidden ? { width: 0, height: 0 } : { width: 120, height: 40 },
        focus() {
          activeElement = node;
        },
      };
      return node;
    };

    const closeBtn = mkEl('controls-help-close');
    const tabKeyboard = mkEl('controls-tab-keyboard', { tabIndex: 0 });
    const tabTouch = mkEl('controls-tab-touch', { tabIndex: -1 });
    const panelKeyboard = mkEl('controls-panel-keyboard', { tabIndex: 0, hidden: false });
    const panelTouch = mkEl('controls-panel-touch', { tabIndex: 0, hidden: true });
    const allElements = [closeBtn, tabKeyboard, tabTouch, panelKeyboard, panelTouch];

    const modal = {
      contains: (target) => allElements.includes(target),
      querySelectorAll: () => allElements,
    };

    const pressTab = (shiftKey = false) => {
      const focusables = getFocusableWithin(modal);
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (shiftKey) {
        if (activeElement === first || !modal.contains(activeElement)) {
          last.focus();
          return;
        }
        const idx = focusables.indexOf(activeElement);
        focusables[idx - 1].focus();
      } else {
        if (activeElement === last || !modal.contains(activeElement)) {
          first.focus();
          return;
        }
        const idx = focusables.indexOf(activeElement);
        focusables[idx + 1].focus();
      }
    };

    // Keyboard tab active: cycle is close -> tabKeyboard -> panelKeyboard -> close
    assert.deepEqual(
      getFocusableWithin(modal).map((el) => el.id),
      ['controls-help-close', 'controls-tab-keyboard', 'controls-panel-keyboard'],
    );
    activeElement = closeBtn;
    pressTab();
    assert.equal(activeElement, tabKeyboard);
    pressTab();
    assert.equal(activeElement, panelKeyboard);
    pressTab();
    assert.equal(activeElement, closeBtn);
    pressTab(true);
    assert.equal(activeElement, panelKeyboard);

    // Switch to Touch tab: cycle is close -> tabTouch -> panelTouch -> close
    tabKeyboard.tabIndex = -1;
    tabTouch.tabIndex = 0;
    panelKeyboard.hidden = true;
    panelTouch.hidden = false;

    assert.deepEqual(
      getFocusableWithin(modal).map((el) => el.id),
      ['controls-help-close', 'controls-tab-touch', 'controls-panel-touch'],
    );
    activeElement = closeBtn;
    pressTab();
    assert.equal(activeElement, tabTouch);
    pressTab();
    assert.equal(activeElement, panelTouch);
    pressTab();
    assert.equal(activeElement, closeBtn);
    pressTab(true);
    assert.equal(activeElement, panelTouch);
  } finally {
    globalThis.window = prevWin;
  }
});

test('shortcut dispatcher blocks non-posing HUD shortcuts while photo mode is active while preserving emotes, raise-hand, movement, and look keys', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const chatInput = createMockElement('input', { id: 'chat-input', interactive: true });

  let photoMode = true;
  let shortcutsEnabled = true;
  let mapOpen = false;
  let helpOpen = false;
  const calls = [];
  const heldKeys = new Set();

  const overlayManager = {
    hasOpenOverlay: () => mapOpen || helpOpen,
    handleEscape: () => {
      if (helpOpen) {
        helpOpen = false;
        calls.push('escape-help');
        return true;
      }
      if (mapOpen) {
        mapOpen = false;
        calls.push('escape-map');
        return true;
      }
      return false;
    },
  };

  const dispatch = createShortcutDispatcher({
    isInWorld: () => true,
    isEditableTarget: (target) => target === chatInput,
    hasShortcutModifier: (e) => e.ctrlKey || e.altKey || e.metaKey,
    canUseCharacterShortcuts: (e) => {
      if (!shortcutsEnabled) return false;
      if (e.ctrlKey || e.altKey || e.metaKey) return false;
      if (overlayManager.hasOpenOverlay()) return false;
      return docState.activeElement === canvas;
    },
    isCharacterShortcutsEnabled: () => shortcutsEnabled,
    isPhotoMode: () => photoMode,
    overlayManager,
    getActionCount: () => 2,
    cycleAction: (dir) => calls.push(`cycle:${dir}`),
    emoteKeys: { Digit1: 'wave', Digit2: 'clap', Digit3: 'cheer', Digit4: 'heart' },
    sendEmote: (emote) => calls.push(`emote:${emote}`),
    toggleRaiseHand: () => calls.push('raise-hand'),
    toggleMic: () => calls.push('mic-toggle'),
    hasActiveAction: () => true,
    triggerInteraction: () => calls.push('interact'),
    openDistrictMap: () => {
      mapOpen = true;
      calls.push('map-open');
    },
    isDistrictMapOpen: () => mapOpen,
    closeDistrictMap: () => {
      mapOpen = false;
      calls.push('map-close');
    },
    openControlsHelp: () => {
      helpOpen = true;
      calls.push('help-open');
    },
    isControlsHelpOpen: () => helpOpen,
    closeControlsHelp: () => {
      helpOpen = false;
      calls.push('help-close');
    },
    canOpenChatWithEnter: (e) => e.target === canvas,
    openChat: () => calls.push('open-chat'),
    lookKeys: new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']),
    resetCameraPitch: () => calls.push('reset-pitch'),
    handleLookKeyTap: (code) => calls.push(`look:${code}`),
    characterWalkKeys: new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']),
    navigationKeys: new Set(['ArrowUp', 'ArrowDown', 'ShiftLeft']),
    addKey: (code) => heldKeys.add(code),
    hasKey: (code) => heldKeys.has(code),
    releaseLook: () => calls.push('release-look'),
    focusWorld: () => {
      docState.activeElement = canvas;
      calls.push('focus-world');
    },
  });

  docState.activeElement = canvas;

  // Non-posing HUD shortcuts remain blocked while photoMode is true
  for (const ev of [
    makeKeyEvent({ code: 'KeyM', key: 'm', target: canvas }),
    makeKeyEvent({ code: 'KeyV', key: 'v', target: canvas }),
    makeKeyEvent({ code: 'KeyE', key: 'e', target: canvas }),
    makeKeyEvent({ code: 'KeyQ', key: 'q', target: canvas }),
    makeKeyEvent({ code: 'Tab', key: 'Tab', target: canvas }),
    makeKeyEvent({ code: 'KeyH', key: 'h', target: canvas }),
    makeKeyEvent({ code: 'Slash', key: '?', shiftKey: true, target: canvas }),
    makeKeyEvent({ code: 'Enter', key: 'Enter', target: canvas }),
  ]) {
    assert.equal(dispatch(ev), false, `${ev.code} (${ev.key}) must be blocked in photo mode`);
    assert.equal(ev.defaultPrevented, false);
  }
  assert.deepEqual(calls, []);
  assert.equal(mapOpen, false);
  assert.equal(helpOpen, false);

  // Emotes (Digit1-Digit4) and raise-hand (Digit5) fire in photo mode
  for (const [code, key] of [
    ['Digit1', '1'],
    ['Digit2', '2'],
    ['Digit3', '3'],
    ['Digit4', '4'],
    ['Digit5', '5'],
  ]) {
    const ev = makeKeyEvent({ code, key, target: canvas });
    assert.equal(dispatch(ev), true, `${code} must fire in photo mode`);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.deepEqual(calls, ['emote:wave', 'emote:clap', 'emote:cheer', 'emote:heart', 'raise-hand']);
  calls.length = 0;

  // Digit5 repeat stays ignored and Digit1-Digit5 respect canUseCharacterShortcuts
  assert.equal(
    dispatch(makeKeyEvent({ code: 'Digit5', key: '5', repeat: true, target: canvas })),
    false,
  );
  shortcutsEnabled = false;
  for (const [code, key] of [
    ['Digit1', '1'],
    ['Digit5', '5'],
  ]) {
    const ev = makeKeyEvent({ code, key, target: canvas });
    assert.equal(dispatch(ev), false, `${code} must stay blocked when shortcuts are disabled`);
    assert.equal(ev.defaultPrevented, false);
  }
  shortcutsEnabled = true;
  assert.deepEqual(calls, []);

  // Movement (WASD, arrows) and camera look keys remain functional during photo mode
  for (const code of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown']) {
    const ev = makeKeyEvent({ code, target: canvas });
    assert.equal(dispatch(ev), true, `${code} must remain active in photo mode`);
    assert.equal(ev.defaultPrevented, true);
    assert.equal(heldKeys.has(code), true);
  }

  for (const code of ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown']) {
    const ev = makeKeyEvent({ code, target: canvas });
    assert.equal(dispatch(ev), true, `${code} must remain active in photo mode`);
    assert.equal(ev.defaultPrevented, true);
  }
  const homeEv = makeKeyEvent({ code: 'Home', key: 'Home', target: canvas });
  assert.equal(dispatch(homeEv), true);
  assert.deepEqual(calls, [
    'look:ArrowLeft',
    'look:ArrowRight',
    'look:PageUp',
    'look:PageDown',
    'reset-pitch',
  ]);
  calls.length = 0;

  // Exiting photo mode restores HUD shortcuts
  photoMode = false;
  assert.equal(dispatch(makeKeyEvent({ code: 'KeyM', key: 'm', target: canvas })), true);
  assert.equal(mapOpen, true);
  assert.equal(dispatch(makeKeyEvent({ code: 'KeyM', key: 'm', target: canvas })), true);
  assert.equal(mapOpen, false);
  assert.equal(dispatch(makeKeyEvent({ code: 'Digit1', key: '1', target: canvas })), true);
  assert.equal(dispatch(makeKeyEvent({ code: 'KeyV', key: 'v', target: canvas })), true);
  assert.equal(dispatch(makeKeyEvent({ code: 'KeyE', key: 'e', target: canvas })), true);
  assert.equal(dispatch(makeKeyEvent({ code: 'Enter', key: 'Enter', target: canvas })), true);
  assert.deepEqual(calls, [
    'map-open',
    'map-close',
    'emote:wave',
    'mic-toggle',
    'interact',
    'open-chat',
  ]);
});

test('entering photo mode closes every registered overlay via overlayManager.closeAll() and Escape dismisses open overlays before exiting photo mode', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const photoToggle = createMockElement('button', { id: 'photo-toggle', interactive: true });
  const photoBar = createMockElement('div', { id: 'photo-bar' });
  photoBar.hidden = true;
  const photoShutter = photoBar.addChild(
    createMockElement('button', { id: 'photo-shutter', interactive: true }),
  );
  const presenceCard = createMockElement('details', { id: 'presence-card' });
  const presenceSummary = presenceCard.addChild(
    createMockElement('summary', { interactive: true }),
  );
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const navPad = createMockElement('section', { id: 'nav-pad' });
  navPad.hidden = true;
  const navPadToggle = createMockElement('button', { id: 'nav-pad-toggle', interactive: true });
  const mapModal = createMockElement('div', { id: 'district-map-modal' });
  mapModal.hidden = true;
  const mapToggle = createMockElement('button', { id: 'map-toggle', interactive: true });

  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    contains(target) {
      return [
        canvas,
        photoToggle,
        photoBar,
        presenceCard,
        audioSettings,
        navPad,
        navPadToggle,
        mapModal,
        mapToggle,
      ].some((root) => root.contains(target));
    },
  };

  const overlayManager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });
  overlayManager.register('presence', {
    element: presenceCard,
    trigger: presenceSummary,
    isDetails: true,
  });
  overlayManager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });
  overlayManager.register('nav-pad', {
    element: navPad,
    trigger: navPadToggle,
    isOpen: () => !navPad.hidden,
    open: () => {
      navPad.hidden = false;
    },
    close: () => {
      navPad.hidden = true;
    },
  });
  overlayManager.register('district-map', {
    element: mapModal,
    trigger: mapToggle,
    isOpen: () => !mapModal.hidden,
    open: () => {
      mapModal.hidden = false;
    },
    close: () => {
      mapModal.hidden = true;
    },
  });

  const controller = createPhotoModeController({
    doc,
    canvas,
    trigger: photoToggle,
    photoBar,
    primaryFocus: photoShutter,
    overlayManager,
    focusWorld: () => canvas.focus(),
    onStateChange: (active) => {
      photoBar.hidden = !active;
    },
  });

  // Entering photo mode closes each registered overlay via overlayManager.closeAll()
  for (const overlayId of ['presence', 'audio-settings', 'nav-pad', 'district-map']) {
    overlayManager.open(overlayId);
    assert.equal(overlayManager.getOpenId(), overlayId);
    assert.equal(controller.setActive(true, { reason: 'keyboard', opener: canvas }), true);
    assert.equal(overlayManager.hasOpenOverlay(), false, `${overlayId} must close on photo entry`);
    assert.equal(controller.isActive(), true);
    assert.equal(controller.setActive(false, { reason: 'programmatic', announce: false }), true);
  }

  // Escape priority: if an overlay is open while photo mode is active, first Escape closes the overlay
  // and second Escape exits photo mode.
  docState.activeElement = canvas;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: canvas }), true);
  overlayManager.open('district-map', { opener: mapToggle });
  assert.equal(overlayManager.getOpenId(), 'district-map');
  assert.equal(controller.isActive(), true);

  const handlePhotoEscape = () => {
    if (overlayManager.handleEscape()) return 'overlay-closed';
    controller.setActive(false, { reason: 'keyboard' });
    return 'photo-exited';
  };

  assert.equal(handlePhotoEscape(), 'overlay-closed');
  assert.equal(overlayManager.hasOpenOverlay(), false);
  assert.equal(controller.isActive(), true);

  assert.equal(handlePhotoEscape(), 'photo-exited');
  assert.equal(controller.isActive(), false);

  overlayManager.destroy();
});

test('top-bar Invite pill and solo-room empty-state markup IDs are present in index.html', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-room-switcher.js', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-solo-welcome.js', import.meta.url), 'utf8');
  const css =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-solo-welcome.css', import.meta.url), 'utf8');

  assert.match(
    html,
    /<details id="hud-room-switcher" class="plaque hud-room-switcher presence-card">/,
  );
  assert.match(
    html,
    /<button id="hud-invite-btn"[^>]*data-i18n-aria-label="hud\.inviteAria"[^>]*>[\s\S]*?<use href="#icon-link"\/>[\s\S]*?<span id="hud-invite-label" data-i18n="hud\.invite">Invite<\/span>/,
  );
  assert.doesNotMatch(html, /<button[^>]*id="invite-copy"/);
  assert.match(
    html,
    /<div id="roster-solo-empty" class="roster-solo-empty" hidden>[\s\S]*?id="roster-solo-invite"[\s\S]*?id="roster-solo-map"/,
  );
  assert.match(
    html,
    /<div id="solo-welcome-banner" class="solo-welcome-banner plaque" role="region"[^>]*hidden>[\s\S]*?id="solo-welcome-invite"[\s\S]*?id="solo-welcome-map"[\s\S]*?id="solo-welcome-dismiss"/,
  );
  assert.match(css, /#hud \.solo-welcome-banner/);
});

test('solo banner controller manages show, reconnect/occupied suppression, hover/focus auto-dismiss pause, manual dismiss, visitor join hide, and leave reset', () => {
  const banner = createMockElement('div', { id: 'solo-welcome-banner' });
  const inviteBtn = banner.addChild(
    createMockElement('button', { id: 'solo-welcome-invite', interactive: true }),
  );
  const mapBtn = banner.addChild(
    createMockElement('button', { id: 'solo-welcome-map', interactive: true }),
  );
  const outsideBtn = createMockElement('button', { id: 'outside', interactive: true });
  banner.hidden = true;

  const listeners = new Map();
  banner.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
  };
  banner.removeEventListener = (type, fn) => {
    listeners.get(type)?.delete(fn);
  };
  const emit = (type, event = {}) => {
    for (const fn of listeners.get(type) ?? []) fn({ type, target: banner, ...event });
  };

  let nextTimerId = 1;
  const timers = new Map();
  const setTimer = (fn, ms) => {
    const id = nextTimerId++;
    timers.set(id, { fn, ms });
    return id;
  };
  const clearTimer = (id) => {
    timers.delete(id);
  };

  const ctrl = createSoloBannerController({
    element: banner,
    autoDismissMs: 12000,
    setTimer,
    clearTimer,
  });

  // Suppressed on reconnect or when room already has other visitors
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: true }), false);
  assert.equal(banner.hidden, true);
  assert.equal(ctrl.show({ hasOthers: true, isReconnect: false }), false);
  assert.equal(banner.hidden, true);

  // Shown on first solo join with 12s auto-dismiss timer
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: false }), true);
  assert.equal(banner.hidden, false);
  assert.equal(ctrl.isVisible(), true);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].ms, 12000);

  // Hovering pauses auto-dismiss; mouseleave restarts it
  emit('mouseenter');
  assert.equal(timers.size, 0);
  emit('mouseleave');
  assert.equal(timers.size, 1);

  // Focus inside pauses timer; focus moving between child buttons keeps timer paused
  emit('focusin', { target: inviteBtn });
  assert.equal(timers.size, 0);
  emit('focusout', { target: inviteBtn, relatedTarget: mapBtn });
  assert.equal(timers.size, 0);
  // Focus moving outside resumes timer
  emit('focusout', { target: mapBtn, relatedTarget: outsideBtn });
  assert.equal(timers.size, 1);

  // Another visitor joining immediately hides the banner and cancels timer
  ctrl.syncPresence(1);
  assert.equal(banner.hidden, true);
  assert.equal(ctrl.isVisible(), false);
  assert.equal(timers.size, 0);

  // Re-showing on solo join and manually dismissing prevents further showing until reset()
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: false }), true);
  assert.equal(banner.hidden, false);
  ctrl.dismiss();
  assert.equal(banner.hidden, true);
  assert.equal(ctrl.isDismissed(), true);
  assert.equal(timers.size, 0);
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: false }), false);
  assert.equal(banner.hidden, true);

  // Reset on leave allows banner to show again on next initial solo join and auto-dismiss after 12s
  ctrl.reset();
  assert.equal(ctrl.isDismissed(), false);
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: false }), true);
  assert.equal(banner.hidden, false);
  assert.equal(timers.size, 1);
  const [{ fn }] = [...timers.values()];
  timers.clear();
  fn();
  assert.equal(banner.hidden, true);
  assert.equal(ctrl.isDismissed(), true);

  ctrl.destroy();
});

test('shortcut dispatcher scopes lookKeys and navigationKeys away from open overlays, HUD focus, and #chat-log focus while keeping them active on #world with Keys off', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const hudButton = createMockElement('button', { id: 'shortcuts-toggle', interactive: true });
  const chatLog = createMockElement('ol', { id: 'chat-log', interactive: true });
  const chatInput = createMockElement('input', { id: 'chat-input', interactive: true });

  let shortcutsEnabled = false;
  let pointerLocked = false;
  let overlayOpen = false;
  const calls = [];
  const heldKeys = new Set();

  const overlayManager = {
    hasOpenOverlay: () => overlayOpen,
    handleEscape: () => {
      if (!overlayOpen) return false;
      overlayOpen = false;
      calls.push('escape-overlay');
      return true;
    },
  };

  const lookKeys = new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']);
  const navigationKeys = new Set([
    'ArrowUp',
    'ArrowLeft',
    'ArrowDown',
    'ArrowRight',
    'ShiftLeft',
    'ShiftRight',
  ]);
  const allWorldNavKeys = [
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'PageUp',
    'PageDown',
    'Home',
    'ShiftLeft',
    'ShiftRight',
  ];

  const dispatch = createShortcutDispatcher({
    isInWorld: () => true,
    isEditableTarget: (target) => target === chatInput,
    hasShortcutModifier: (e) => e.ctrlKey || e.altKey || e.metaKey,
    canUseCharacterShortcuts: (e) => {
      if (!shortcutsEnabled || e.ctrlKey || e.altKey || e.metaKey) return false;
      if (overlayManager.hasOpenOverlay()) return false;
      return docState.activeElement === canvas || pointerLocked;
    },
    isCharacterShortcutsEnabled: () => shortcutsEnabled,
    overlayManager,
    getActionCount: () => 0,
    cycleAction: () => {},
    emoteKeys: {},
    sendEmote: () => {},
    toggleMic: () => {},
    hasActiveAction: () => false,
    triggerInteraction: () => {},
    openDistrictMap: () => {},
    isDistrictMapOpen: () => false,
    closeDistrictMap: () => {},
    canOpenChatWithEnter: (e) => e.target === canvas,
    openChat: () => calls.push('open-chat'),
    lookKeys,
    resetCameraPitch: () => calls.push('reset-pitch'),
    handleLookKeyTap: (code) => calls.push(`look:${code}`),
    characterWalkKeys: new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']),
    navigationKeys,
    addKey: (code) => heldKeys.add(code),
    hasKey: (code) => heldKeys.has(code),
    releaseLook: () => calls.push('release-look'),
    focusWorld: () => {
      docState.activeElement = canvas;
      calls.push('focus-world');
    },
    isHudFocused: () =>
      !pointerLocked &&
      (docState.activeElement === hudButton || docState.activeElement === chatLog),
  });

  // 1. Open overlay suppresses lookKeys and navigationKeys without preventDefault, even if canvas had focus
  docState.activeElement = canvas;
  overlayOpen = true;
  for (const code of allWorldNavKeys) {
    const ev = makeKeyEvent({ code, key: code, target: canvas });
    assert.equal(dispatch(ev), false, `${code} must be ignored while an overlay is open`);
    assert.equal(ev.defaultPrevented, false, `${code} must not preventDefault while overlay open`);
  }
  assert.deepEqual(calls, []);
  assert.equal(heldKeys.size, 0);

  // 2. HUD button focus suppresses lookKeys and navigationKeys without preventDefault
  overlayOpen = false;
  docState.activeElement = hudButton;
  for (const code of allWorldNavKeys) {
    const ev = makeKeyEvent({ code, key: code, target: hudButton });
    assert.equal(dispatch(ev), false, `${code} must be ignored while HUD button is focused`);
    assert.equal(ev.defaultPrevented, false, `${code} must not preventDefault on HUD focus`);
  }
  assert.deepEqual(calls, []);
  assert.equal(heldKeys.size, 0);

  // 3. #chat-log focus suppresses lookKeys and navigationKeys so native scrolling works
  docState.activeElement = chatLog;
  for (const code of allWorldNavKeys) {
    const ev = makeKeyEvent({ code, key: code, target: chatLog });
    assert.equal(dispatch(ev), false, `${code} must be ignored while #chat-log is focused`);
    assert.equal(ev.defaultPrevented, false, `${code} must not preventDefault on #chat-log focus`);
  }
  assert.deepEqual(calls, []);
  assert.equal(heldKeys.size, 0);

  // Escape from #chat-log returns focus to #world without creating a keyboard trap
  const escFromChatLog = makeKeyEvent({ key: 'Escape', code: 'Escape', target: chatLog });
  assert.equal(dispatch(escFromChatLog), true);
  assert.equal(docState.activeElement, canvas);
  assert.deepEqual(calls, ['release-look', 'focus-world']);
  calls.length = 0;

  // 4. With #world focused, no overlay open, and Keys off, lookKeys and navigationKeys stay active
  shortcutsEnabled = false;
  docState.activeElement = canvas;
  for (const code of allWorldNavKeys) {
    const ev = makeKeyEvent({ code, key: code, target: canvas });
    assert.equal(dispatch(ev), true, `${code} must stay active on #world when Keys is off`);
    assert.equal(ev.defaultPrevented, true, `${code} must preventDefault on #world`);
  }
  assert.deepEqual(calls, [
    'look:ArrowLeft',
    'look:ArrowRight',
    'look:PageUp',
    'look:PageDown',
    'reset-pitch',
  ]);
  for (const code of [
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
    'PageUp',
    'PageDown',
    'ShiftLeft',
    'ShiftRight',
  ]) {
    assert.equal(heldKeys.has(code), true, `expected ${code} in heldKeys`);
  }
  assert.equal(heldKeys.has('Home'), false, 'Home resets pitch without being added to heldKeys');

  // 5. With pointer lock active and Keys off, lookKeys and navigationKeys stay active
  calls.length = 0;
  heldKeys.clear();
  docState.activeElement = hudButton;
  pointerLocked = true;
  const upLocked = makeKeyEvent({ code: 'ArrowUp', key: 'ArrowUp', target: canvas });
  assert.equal(dispatch(upLocked), true);
  assert.equal(upLocked.defaultPrevented, true);
  assert.equal(heldKeys.has('ArrowUp'), true);

  const homeLocked = makeKeyEvent({ code: 'Home', key: 'Home', target: canvas });
  assert.equal(dispatch(homeLocked), true);
  assert.equal(homeLocked.defaultPrevented, true);
  assert.deepEqual(calls, ['reset-pitch']);
});

test('#chat-log is focusable via tabindex="0" and styled with an inset :focus-visible outline', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const css =
    readFileSync(new URL('../src/style.css', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');

  const chatLogMatch = html.match(/<ol\b[^>]*id="chat-log"[^>]*>/);
  assert.ok(chatLogMatch, 'Expected <ol id="chat-log"> in index.html');
  assert.match(chatLogMatch[0], /\btabindex="0"/);
  assert.match(chatLogMatch[0], /\baria-label="Chat messages"/);
  assert.match(chatLogMatch[0], /\baria-live="polite"/);

  assert.match(
    css,
    /#chat-log:focus-visible\s*\{\s*outline:\s*2px solid #ffcf87;\s*outline-offset:\s*-2px;\s*\}/,
  );
});

test('roster block and mute toggles keep stable localized labels and Label in Name via syncToggleButton', () => {
  function createToggleEl() {
    const attrs = new Map();
    return {
      dataset: {},
      title: '',
      textContent: '',
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
    };
  }

  for (const locale of ['en', 'ko']) {
    const playerName = 'Marisol';
    const blockButton = createToggleEl();
    const blockLabel = t('roster.block', null, locale);
    const blockAria = t('roster.blockAria', { name: playerName }, locale);

    for (const blocked of [false, true, false]) {
      syncToggleButton(blockButton, {
        pressed: blocked,
        label: blockLabel,
        ariaLabel: blockAria,
        title: blockAria,
      });
      assert.equal(blockButton.getAttribute('aria-pressed'), String(blocked));
      assert.equal(blockButton.textContent, blockLabel);
      assert.equal(blockButton.getAttribute('aria-label'), blockAria);
      assert.equal(blockButton.title, blockAria);
      assert.ok(
        blockAria.toLowerCase().includes(blockLabel.toLowerCase()),
        `WCAG 2.5.3 Label in Name: "${blockAria}" must contain "${blockLabel}" (${locale})`,
      );
    }

    const muteButton = createToggleEl();
    const muteLabelEl = { textContent: '' };
    const muteLabel = t('hud.mutePeer', null, locale);
    const muteAria = t('hud.mutePeerAria', { name: playerName }, locale);

    for (const muted of [false, true, false]) {
      syncToggleButton(muteButton, {
        pressed: muted,
        label: muteLabel,
        labelEl: muteLabelEl,
        ariaLabel: muteAria,
        title: muteAria,
      });
      assert.equal(muteButton.getAttribute('aria-pressed'), String(muted));
      assert.equal(muteLabelEl.textContent, muteLabel);
      assert.equal(muteButton.getAttribute('aria-label'), muteAria);
      assert.equal(muteButton.title, muteAria);
    }
  }
});

test('updateVisitorRowVoice in src/visitor-card.js routes muteButton and blockButton through syncToggleButton without swapping block labels', () => {
  const visitorCardSrc = readFileSync(new URL('../src/visitor-card.js', import.meta.url), 'utf8');
  const fnMatch = visitorCardSrc.match(/export function updateVisitorRowVoice\([\s\S]*?\n\}/);
  assert.ok(fnMatch, 'expected updateVisitorRowVoice in src/visitor-card.js');
  const body = fnMatch[0];

  assert.match(
    body,
    /if\s*\(row\.muteButton\)\s*\{[\s\S]*?syncToggleButton\(\s*row\.muteButton,/,
    'row.muteButton must be updated via syncToggleButton',
  );
  assert.match(
    body,
    /if\s*\(row\.blockButton\)\s*\{[\s\S]*?syncToggleButton\(\s*row\.blockButton,/,
    'row.blockButton must be updated via syncToggleButton',
  );
  assert.match(
    body,
    /label:\s*t\('roster\.block'\)/,
    'row.blockButton must keep stable roster.block visible text',
  );
  assert.match(
    body,
    /t\('roster\.blockAria',\s*\{\s*name:\s*player\.name\s*\}\)/,
    'row.blockButton must keep stable roster.blockAria accessible name',
  );
  assert.doesNotMatch(
    body,
    /roster\.unblock|roster\.unblockAria/,
    'updateRosterRowVoice must not swap row.blockButton labels to Unblock alongside aria-pressed',
  );
});

test('overlayManager.hasRenderPausingOverlay returns true only when a pausesWorldRender overlay is open', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const roomSwitcher = createMockElement('details', { id: 'hud-room-switcher' });
  const roomSummary = roomSwitcher.addChild(createMockElement('summary', { interactive: true }));
  const presence = createMockElement('details', { id: 'presence-card' });
  const presenceSummary = presence.addChild(createMockElement('summary', { interactive: true }));
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const navPad = createMockElement('div', { id: 'nav-pad' });
  navPad.hidden = true;
  const mapModal = createMockElement('div', { id: 'district-map-modal' });
  mapModal.hidden = true;
  const helpModal = createMockElement('div', { id: 'controls-help-modal' });
  helpModal.hidden = true;

  const doc = createMockDoc([
    canvas,
    roomSwitcher,
    presence,
    audioSettings,
    navPad,
    mapModal,
    helpModal,
  ]);
  const manager = createHudOverlayManager({ doc, canvas });

  manager.register('room-switcher', {
    element: roomSwitcher,
    trigger: roomSummary,
    isDetails: true,
  });
  manager.register('presence', { element: presence, trigger: presenceSummary, isDetails: true });
  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });
  manager.register('nav-pad', {
    element: navPad,
    isOpen: () => !navPad.hidden,
    open: () => {
      navPad.hidden = false;
    },
    close: () => {
      navPad.hidden = true;
    },
  });
  manager.register('district-map', {
    element: mapModal,
    pausesWorldRender: true,
    isOpen: () => !mapModal.hidden,
    open: () => {
      mapModal.hidden = false;
    },
    close: () => {
      mapModal.hidden = true;
    },
  });
  manager.register('controls-help', {
    element: helpModal,
    pausesWorldRender: true,
    isOpen: () => !helpModal.hidden,
    open: () => {
      helpModal.hidden = false;
    },
    close: () => {
      helpModal.hidden = true;
    },
  });

  assert.equal(manager.hasRenderPausingOverlay(), false);

  for (const popoverId of ['room-switcher', 'presence', 'audio-settings', 'nav-pad']) {
    manager.open(popoverId);
    assert.equal(manager.hasOpenOverlay(), true);
    assert.equal(
      manager.hasRenderPausingOverlay(),
      false,
      `${popoverId} must not pause world rendering`,
    );
  }

  manager.open('district-map');
  assert.equal(manager.hasRenderPausingOverlay(), true);

  manager.open('controls-help');
  assert.equal(manager.hasRenderPausingOverlay(), true);

  manager.close('controls-help', { reason: 'keyboard' });
  assert.equal(manager.hasRenderPausingOverlay(), false);

  manager.destroy();
});

test('photo mode keyboard exit restores savedOpener when #photo-toggle is hidden via CSS display:none and falls back to canvas when both are hidden', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const photoToggle = createMockElement('button', { id: 'photo-toggle', interactive: true });
  const settingsContainer = createMockElement('div', { id: 'settings-container' });
  const audioSummary = settingsContainer.addChild(
    createMockElement('summary', { id: 'audio-settings-summary', interactive: true }),
  );
  const photoBar = createMockElement('div', { id: 'photo-bar' });
  photoBar.hidden = true;
  const photoShutter = photoBar.addChild(
    createMockElement('button', { id: 'photo-shutter', interactive: true }),
  );
  const photoExit = photoBar.addChild(
    createMockElement('button', { id: 'photo-exit', interactive: true }),
  );

  const computedStyles = new Map([
    [photoToggle, { display: 'none', visibility: 'visible' }],
    [settingsContainer, { display: 'block', visibility: 'visible' }],
    [audioSummary, { display: 'flex', visibility: 'visible' }],
    [photoBar, { display: 'flex', visibility: 'visible' }],
    [photoShutter, { display: 'inline-flex', visibility: 'visible' }],
    [photoExit, { display: 'inline-flex', visibility: 'visible' }],
  ]);

  const doc = {
    ...createMockDoc([canvas, photoToggle, settingsContainer, photoBar]),
    defaultView: {
      getComputedStyle: (el) =>
        computedStyles.get(el) ?? { display: 'block', visibility: 'visible' },
    },
    get activeElement() {
      return docState.activeElement;
    },
  };

  let focusWorldCount = 0;
  const controller = createPhotoModeController({
    doc,
    canvas,
    trigger: photoToggle,
    photoBar,
    primaryFocus: photoShutter,
    fallbackFocus: [photoExit],
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
    onStateChange: (active) => {
      photoBar.hidden = !active;
    },
  });

  // 1. Narrow viewport (<=520px): #photo-toggle is display:none; opened from Settings with opener: audioSummary.
  //    Exiting by keyboard while focus is inside #photo-bar restores focus to audioSummary.
  docState.activeElement = audioSummary;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: audioSummary }), true);
  assert.equal(docState.activeElement, photoShutter);
  docState.activeElement = photoExit;
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(docState.activeElement, audioSummary);

  // 2. If savedOpener is hidden by an ancestor's display:none while #photo-toggle is visible, fall back to #photo-toggle.
  computedStyles.set(photoToggle, { display: 'inline-flex', visibility: 'visible' });
  computedStyles.set(settingsContainer, { display: 'none', visibility: 'visible' });
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: audioSummary }), true);
  docState.activeElement = photoExit;
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(docState.activeElement, photoToggle);

  // 3. If both savedOpener (visibility:hidden) and #photo-toggle (display:none) are hidden, fall back to focusWorld() -> canvas.
  computedStyles.set(settingsContainer, { display: 'block', visibility: 'visible' });
  computedStyles.set(audioSummary, { display: 'flex', visibility: 'hidden' });
  computedStyles.set(photoToggle, { display: 'none', visibility: 'visible' });
  const worldFocusBefore = focusWorldCount;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: audioSummary }), true);
  docState.activeElement = photoShutter;
  assert.equal(controller.setActive(false, { reason: 'keyboard' }), true);
  assert.equal(docState.activeElement, canvas);
  assert.equal(focusWorldCount, worldFocusBefore + 1);
});

test('chat-alert-toggle acts as a dialog popover trigger with on/partial/off states and localized state aria-label', async () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const { createChatMuteUiController } = await import('../src/hud-deferred-ui.js');
  const { createChatChannelStore } = await import('../src/chat-channels.js');

  const btnMatch = html.match(/<button\b[^>]*id="chat-alert-toggle"[^>]*>/);
  assert.ok(btnMatch, 'Expected #chat-alert-toggle in index.html');
  assert.match(btnMatch[0], /\baria-label="Chat alerts on"/);
  assert.match(btnMatch[0], /\bdata-i18n-aria-label="chat\.alertOnTitle"/);
  assert.match(btnMatch[0], /\baria-haspopup="dialog"/);
  assert.match(btnMatch[0], /\baria-expanded="false"/);
  assert.match(hudSrc, /overlayManager\.toggle\('chat-alert-popover'/);

  for (const locale of ['en', 'ko']) {
    const attrs = new Map();
    const button = {
      dataset: {},
      title: '',
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
    };
    const store = createChatChannelStore();
    let globalEnabled = true;
    const saved = [];
    const ctrl = createChatMuteUiController({
      chatAlertToggle: button,
      chatChannels: store,
      t: (key, vars) => t(key, vars, locale),
      getChatTabLabel: (id) => id,
      getChatAlertsEnabled: () => globalEnabled,
      setChatAlertsEnabled: (next) => {
        globalEnabled = next;
      },
      persistMutes: (state) => saved.push(state),
    });

    ctrl.syncAlertButton();
    assert.equal(button.dataset.state, 'on');
    assert.equal(button.getAttribute('aria-label'), t('chat.alertOnTitle', null, locale));
    assert.equal(button.title, t('chat.alertOnTitle', null, locale));

    ctrl.setChannelMuted('room', true, { announce: false });
    assert.equal(button.dataset.state, 'partial');
    assert.equal(button.getAttribute('aria-label'), t('chat.alertPartialTitle', null, locale));
    assert.equal(button.title, t('chat.alertPartialTitle', null, locale));
    assert.equal(saved.length, 1);
    assert.equal(saved[0].room, true);

    globalEnabled = false;
    ctrl.syncAlertButton();
    assert.equal(button.dataset.state, 'off');
    assert.equal(button.getAttribute('aria-label'), t('chat.alertOffTitle', null, locale));
    assert.equal(button.title, t('chat.alertOffTitle', null, locale));
    // Saved per-channel mute flags remain intact when global alerts turn off
    assert.equal(store.isChannelMuted('room'), true);
  }
});

test('chat-alert-popover syncs aria-expanded on open, close, close-while-loading, load failure, and null fallback', async () => {
  const { createChatMuteUiController } = await import('../src/hud-deferred-ui.js');
  const { createChatChannelStore } = await import('../src/chat-channels.js');

  function makeToggle() {
    const attrs = new Map([['aria-expanded', 'false']]);
    return {
      isConnected: true,
      dataset: {},
      title: '',
      closest() {
        return null;
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
    };
  }

  async function flushMicrotasks() {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  }

  // 1. Open and close sync aria-expanded and aria-busy through overlayManager
  {
    const button = makeToggle();
    const overlayManager = createHudOverlayManager({ doc: null });
    let resolveLoad;
    let popoverOpen = false;
    let openCalls = 0;
    let closeCalls = 0;
    createChatMuteUiController({
      chatAlertToggle: button,
      chatChannels: createChatChannelStore(),
      overlayManager,
      t: (key) => t(key, null, 'en'),
      getChatTabLabel: (id) => id,
      getChatAlertsEnabled: () => true,
      setChatAlertsEnabled: () => {},
      persistMutes: () => {},
      loadPopover: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    });

    assert.equal(button.getAttribute('aria-expanded'), 'false');
    overlayManager.open('chat-alert-popover');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.equal(overlayManager.getOpenId(), 'chat-alert-popover');

    resolveLoad([
      null,
      {
        mountChatAlertPopover: () => ({ id: 'chat-alert-popover' }),
        createChatAlertPopoverController: () => ({
          isOpen: () => popoverOpen,
          open: () => {
            openCalls += 1;
            popoverOpen = true;
          },
          close: () => {
            closeCalls += 1;
            popoverOpen = false;
          },
          sync: () => {},
        }),
      },
    ]);
    await flushMicrotasks();

    assert.equal(openCalls, 1);
    assert.equal(button.getAttribute('aria-busy'), null);
    assert.equal(button.getAttribute('aria-controls'), 'chat-alert-popover');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    assert.equal(overlayManager.getOpenId(), 'chat-alert-popover');

    overlayManager.close('chat-alert-popover');
    assert.equal(closeCalls, 1);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(overlayManager.getOpenId(), null);
  }

  // 2. Closing while ensurePopover() is pending clears pendingOpen and keeps aria-expanded="false"
  {
    const button = makeToggle();
    const overlayManager = createHudOverlayManager({ doc: null });
    let resolveLoad;
    let openCalls = 0;
    createChatMuteUiController({
      chatAlertToggle: button,
      chatChannels: createChatChannelStore(),
      overlayManager,
      t: (key) => t(key, null, 'en'),
      getChatTabLabel: (id) => id,
      getChatAlertsEnabled: () => true,
      setChatAlertsEnabled: () => {},
      persistMutes: () => {},
      loadPopover: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    });

    overlayManager.open('chat-alert-popover');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    overlayManager.close('chat-alert-popover');
    assert.equal(button.getAttribute('aria-expanded'), 'false');

    resolveLoad([
      null,
      {
        mountChatAlertPopover: () => ({ id: 'chat-alert-popover' }),
        createChatAlertPopoverController: () => ({
          isOpen: () => false,
          open: () => {
            openCalls += 1;
          },
          close: () => {},
          sync: () => {},
        }),
      },
    ]);
    await flushMicrotasks();

    assert.equal(openCalls, 0);
    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(overlayManager.getOpenId(), null);
  }

  // 3. Dynamic import rejection resets pendingOpen, aria-busy, and aria-expanded="false"
  {
    const button = makeToggle();
    const overlayManager = createHudOverlayManager({ doc: null });
    const origError = console.error;
    console.error = () => {};
    try {
      createChatMuteUiController({
        chatAlertToggle: button,
        chatChannels: createChatChannelStore(),
        overlayManager,
        t: (key) => t(key, null, 'en'),
        getChatTabLabel: (id) => id,
        getChatAlertsEnabled: () => true,
        setChatAlertsEnabled: () => {},
        persistMutes: () => {},
        loadPopover: () => Promise.reject(new Error('chunk load failed')),
      });

      overlayManager.open('chat-alert-popover');
      assert.equal(button.getAttribute('aria-expanded'), 'true');
      await flushMicrotasks();

      assert.equal(button.getAttribute('aria-expanded'), 'false');
      assert.equal(button.getAttribute('aria-busy'), null);
      assert.equal(overlayManager.getOpenId(), null);
    } finally {
      console.error = origError;
    }
  }

  // 4. Null mount/controller fallback resets pendingOpen and aria-expanded="false"
  {
    const button = makeToggle();
    const overlayManager = createHudOverlayManager({ doc: null });
    createChatMuteUiController({
      chatAlertToggle: button,
      chatChannels: createChatChannelStore(),
      overlayManager,
      t: (key) => t(key, null, 'en'),
      getChatTabLabel: (id) => id,
      getChatAlertsEnabled: () => true,
      setChatAlertsEnabled: () => {},
      persistMutes: () => {},
      loadPopover: () =>
        Promise.resolve([
          null,
          {
            mountChatAlertPopover: () => null,
            createChatAlertPopoverController: ({ popover }) => (popover ? {} : null),
          },
        ]),
    });

    overlayManager.open('chat-alert-popover');
    assert.equal(button.getAttribute('aria-expanded'), 'true');
    await flushMicrotasks();

    assert.equal(button.getAttribute('aria-expanded'), 'false');
    assert.equal(overlayManager.getOpenId(), null);
  }
});

test('chat-alert-popover links Room and Nearby switches to mention notes via aria-describedby only while visible', async () => {
  const { CHAT_ALERT_POPOVER_HTML, createChatAlertPopoverController } = await import(
    '../src/chat-alert-popover.js'
  );

  assert.match(
    CHAT_ALERT_POPOVER_HTML,
    /<span id="chat-alert-note-room" class="chat-alert-row-note"/,
  );
  assert.match(
    CHAT_ALERT_POPOVER_HTML,
    /<span id="chat-alert-note-nearby" class="chat-alert-row-note"/,
  );

  function makeEl(id = '') {
    const attrs = new Map();
    const classes = new Set();
    return {
      id,
      hidden: false,
      disabled: false,
      textContent: '',
      dataset: {},
      style: {},
      classList: {
        toggle(name, force) {
          if (force) classes.add(name);
          else classes.delete(name);
        },
      },
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
    };
  }

  const root = makeEl('chat-alert-popover');
  const channels = new Map();
  for (const id of ['room', 'nearby', 'dm']) {
    channels.set(id, {
      row: makeEl(),
      label: makeEl(),
      icon: makeEl(),
      note: id === 'dm' ? null : makeEl(`chat-alert-note-${id}`),
      toggle: makeEl(`chat-alert-switch-${id}`),
    });
  }
  root.querySelector = (selector) => {
    for (const [id, ch] of channels) {
      if (selector === `[data-alert-row="${id}"]`) return ch.row;
      if (selector === `[data-alert-row="${id}"] .chat-alert-row-label`) return ch.label;
      if (selector === `[data-alert-row="${id}"] .chat-alert-row-muted-icon`) return ch.icon;
      if (selector === `[data-alert-row="${id}"] .chat-alert-row-note`) return ch.note;
      if (selector === `[data-alert-switch="${id}"]`) return ch.toggle;
    }
    return null;
  };

  const state = { enabled: true, room: false, nearby: false, dm: false, dmPartners: [] };
  const ctrl = createChatAlertPopoverController({
    popover: root,
    t: (key) => t(key, null, 'en'),
    getState: () => state,
  });

  const room = channels.get('room');
  const nearby = channels.get('nearby');
  const dm = channels.get('dm');

  // Unmuted: notes hidden, no aria-describedby
  assert.equal(room.note.hidden, true);
  assert.equal(nearby.note.hidden, true);
  assert.equal(room.toggle.getAttribute('aria-describedby'), null);
  assert.equal(nearby.toggle.getAttribute('aria-describedby'), null);
  assert.equal(dm.toggle.getAttribute('aria-describedby'), null);

  // Room muted with global alerts on
  state.room = true;
  ctrl.sync();
  assert.equal(room.note.hidden, false);
  assert.equal(room.toggle.getAttribute('aria-describedby'), 'chat-alert-note-room');
  assert.equal(nearby.note.hidden, true);
  assert.equal(nearby.toggle.getAttribute('aria-describedby'), null);
  assert.equal(dm.toggle.getAttribute('aria-describedby'), null);

  // Nearby also muted with global alerts on
  state.nearby = true;
  ctrl.sync();
  assert.equal(nearby.note.hidden, false);
  assert.equal(nearby.toggle.getAttribute('aria-describedby'), 'chat-alert-note-nearby');

  // Global alerts off hides notes and removes aria-describedby even though channels stay muted
  state.enabled = false;
  ctrl.sync();
  assert.equal(room.note.hidden, true);
  assert.equal(nearby.note.hidden, true);
  assert.equal(room.toggle.getAttribute('aria-describedby'), null);
  assert.equal(nearby.toggle.getAttribute('aria-describedby'), null);

  // Global alerts back on restores notes and aria-describedby; unmuting Room clears Room only
  state.enabled = true;
  state.room = false;
  ctrl.sync();
  assert.equal(room.note.hidden, true);
  assert.equal(room.toggle.getAttribute('aria-describedby'), null);
  assert.equal(nearby.note.hidden, false);
  assert.equal(nearby.toggle.getAttribute('aria-describedby'), 'chat-alert-note-nearby');

  ctrl.destroy();
});

test('updateRaiseHandUI routes #raise-hand-btn and #photo-raise-hand through syncToggleButton with static EN and KO names', () => {
  const html =
    readFileSync(new URL('../index.html', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const raiseBtnMatch = html.match(/<button\b[^>]*id="raise-hand-btn"[^>]*>/);
  assert.ok(raiseBtnMatch, 'Expected #raise-hand-btn in HUD markup');
  assert.match(raiseBtnMatch[0], /\baria-label="Raise hand 5"/);
  assert.match(raiseBtnMatch[0], /\bdata-i18n-aria-label="emote\.raiseHandAria"/);

  const photoRaiseBtnMatch = html.match(/<button\b[^>]*id="photo-raise-hand"[^>]*>/);
  assert.ok(photoRaiseBtnMatch, 'Expected #photo-raise-hand in HUD markup');
  assert.match(photoRaiseBtnMatch[0], /\baria-label="Raise hand 5"/);
  assert.match(photoRaiseBtnMatch[0], /\bdata-i18n-aria-label="emote\.raiseHandAria"/);

  const fnMatch = hudSrc.match(/function updateRaiseHandUI\(\)\s*\{([\s\S]*?)\n {2}\}/);
  assert.ok(fnMatch, 'Expected updateRaiseHandUI in src/hud-session.js');
  const body = fnMatch[1];

  const photoShellSrc = readFileSync(new URL('../src/hud-photo-shell.js', import.meta.url), 'utf8');
  const photoRaiseMatch = photoShellSrc.match(
    /function syncRaiseHandUI\(raised, aria\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(photoRaiseMatch, 'Expected syncRaiseHandUI in src/hud-photo-shell.js');
  const photoBody = photoRaiseMatch[1];

  assert.match(body, /const aria = t\('emote\.raiseHandAria'\);/);
  assert.match(body, /syncToggleButton\(\s*raiseHandBtn,/);
  assert.match(body, /label:\s*t\('emote\.raiseHand'\)/);
  assert.match(photoBody, /syncToggleButton\(\s*photoRaiseHand,/);
  assert.doesNotMatch(
    body + photoBody,
    /emote\.lowerHand|emote\.lowerHandAria/,
    'updateRaiseHandUI must not flip labels or aria-label to lowerHand strings while toggling aria-pressed',
  );
  assert.doesNotMatch(
    photoBody,
    /photoRaiseHand\.setAttribute/,
    'photoRaiseHand must be updated via syncToggleButton instead of raw setAttribute calls',
  );

  const photoCallMatch = photoBody.match(
    /syncToggleButton\(\s*photoRaiseHand,\s*\{([\s\S]*?)\}\s*\)/,
  );
  assert.ok(photoCallMatch, 'Expected syncToggleButton(photoRaiseHand, {...}) call');
  assert.doesNotMatch(
    photoCallMatch[1],
    /\blabel\s*:/,
    'Must omit label on photoRaiseHand so inline SVG hand icon markup stays intact',
  );

  for (const locale of ['en', 'ko']) {
    const expectedLabel = t('emote.raiseHand', null, locale);
    const expectedAria = t('emote.raiseHandAria', null, locale);
    assert.ok(
      expectedAria.startsWith(expectedLabel),
      `Expected ${locale} aria-label "${expectedAria}" to begin with visible label "${expectedLabel}" (SC 2.5.3)`,
    );

    const raiseAttrs = new Map();
    const raiseLabelEl = { textContent: '' };
    const raiseBtn = {
      dataset: {},
      title: '',
      setAttribute(name, value) {
        raiseAttrs.set(name, String(value));
      },
      getAttribute(name) {
        return raiseAttrs.has(name) ? raiseAttrs.get(name) : null;
      },
      removeAttribute(name) {
        raiseAttrs.delete(name);
      },
    };

    const photoAttrs = new Map();
    const svgPlaceholder = '<svg><use href="#icon-hand"/></svg>';
    const photoBtn = {
      dataset: {},
      title: '',
      textContent: svgPlaceholder,
      setAttribute(name, value) {
        photoAttrs.set(name, String(value));
      },
      getAttribute(name) {
        return photoAttrs.has(name) ? photoAttrs.get(name) : null;
      },
      removeAttribute(name) {
        photoAttrs.delete(name);
      },
    };

    for (const raised of [false, true]) {
      syncToggleButton(raiseBtn, {
        pressed: raised,
        label: expectedLabel,
        labelEl: raiseLabelEl,
        ariaLabel: expectedAria,
        title: expectedAria,
      });
      assert.equal(raiseBtn.getAttribute('aria-pressed'), String(raised));
      assert.equal(raiseLabelEl.textContent, expectedLabel);
      assert.equal(raiseBtn.getAttribute('aria-label'), expectedAria);
      assert.equal(raiseBtn.title, expectedAria);

      syncToggleButton(photoBtn, {
        pressed: raised,
        ariaLabel: expectedAria,
        title: expectedAria,
      });
      assert.equal(photoBtn.getAttribute('aria-pressed'), String(raised));
      assert.equal(photoBtn.getAttribute('aria-label'), expectedAria);
      assert.equal(photoBtn.title, expectedAria);
      assert.equal(photoBtn.textContent, svgPlaceholder);
    }
  }
});

test('handleExtraShortcutKeyDown in src/hud-session.js handles Photo Mode Escape with null and active photoCountdownTimer in overlay -> cancel -> exit order', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function handleExtraShortcutKeyDown\(event\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected handleExtraShortcutKeyDown in src/hud-session.js');

  const canvas = createMockElement('canvas', { id: 'world' });
  const photoToggle = createMockElement('button', { id: 'photo-toggle', interactive: true });
  const photoBar = createMockElement('div', { id: 'photo-bar' });
  const photoShutter = photoBar.addChild(
    createMockElement('button', { id: 'photo-shutter', interactive: true }),
  );
  photoBar.hidden = true;
  const mapToggle = createMockElement('button', { id: 'map-toggle', interactive: true });
  const mapModal = createMockElement('div', { id: 'district-map-modal' });
  mapModal.hidden = true;

  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    contains(target) {
      return [canvas, photoToggle, photoBar, mapToggle, mapModal].some((root) =>
        root.contains(target),
      );
    },
  };

  const overlayManager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });
  overlayManager.register('district-map', {
    element: mapModal,
    trigger: mapToggle,
    isOpen: () => !mapModal.hidden,
    open: () => {
      mapModal.hidden = false;
    },
    close: () => {
      mapModal.hidden = true;
    },
  });

  const cancelCalls = [];
  const pttReleases = [];
  const sandbox = {
    self: { id: 'visitor-1' },
    photoMode: false,
    photoCountdownTimer: null,
    photoController: {
      isCountdownRunning: () => Boolean(sandbox.photoCountdownTimer?.isRunning()),
    },
    overlayManager,
    releaseTouchPttHold: (scope) => pttReleases.push(scope),
    getVoice: () => null,
    cancelPhotoCountdown: (opts = {}) => {
      cancelCalls.push({ notify: Boolean(opts.notify) });
      return Boolean(sandbox.photoCountdownTimer?.cancel('cancelled'));
    },
    setPhotoMode: (active, options = {}) => controller.setActive(active, options),
  };

  const controller = createPhotoModeController({
    doc,
    canvas,
    trigger: photoToggle,
    photoBar,
    primaryFocus: photoShutter,
    overlayManager,
    focusWorld: () => canvas.focus(),
    onStateChange: (active) => {
      sandbox.photoMode = active;
      photoBar.hidden = !active;
    },
  });

  const handleExtraShortcutKeyDown = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);
  const makeEscapeEvent = () => {
    let prevented = false;
    return {
      key: 'Escape',
      preventDefault() {
        prevented = true;
      },
      get defaultPrevented() {
        return prevented;
      },
    };
  };

  // 1. Fresh Photo Mode session before any timed capture (photoCountdownTimer === null)
  docState.activeElement = canvas;
  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: canvas }), true);
  assert.equal(sandbox.photoMode, true);
  assert.equal(sandbox.photoCountdownTimer, null);
  assert.equal(photoBar.hidden, false);

  const freshEsc = makeEscapeEvent();
  assert.doesNotThrow(() => {
    assert.equal(handleExtraShortcutKeyDown(freshEsc), true);
  });
  assert.equal(freshEsc.defaultPrevented, true);
  assert.equal(controller.isActive(), false);
  assert.equal(sandbox.photoMode, false);
  assert.equal(photoBar.hidden, true);
  assert.equal(cancelCalls.length, 0);

  // 2. Priority order with open overlay + running countdown:
  //    1st Escape closes overlay -> 2nd Escape cancels countdown -> 3rd Escape exits Photo Mode.
  let nextTimerId = 1;
  const scheduled = new Map();
  const countdown = createPhotoCountdown({
    seconds: 3,
    intervalMs: 1000,
    setTimer: (fn) => {
      const id = nextTimerId++;
      scheduled.set(id, fn);
      return id;
    },
    clearTimer: (id) => {
      scheduled.delete(id);
    },
  });

  assert.equal(controller.setActive(true, { reason: 'keyboard', opener: canvas }), true);
  sandbox.photoCountdownTimer = countdown;
  countdown.start({});
  assert.equal(countdown.isRunning(), true);
  overlayManager.open('district-map', { opener: mapToggle });
  assert.equal(overlayManager.getOpenId(), 'district-map');

  // 1st Escape: closes overlay first, leaving countdown running and Photo Mode active
  const esc1 = makeEscapeEvent();
  assert.equal(handleExtraShortcutKeyDown(esc1), true);
  assert.equal(esc1.defaultPrevented, true);
  assert.equal(overlayManager.hasOpenOverlay(), false);
  assert.equal(countdown.isRunning(), true);
  assert.equal(controller.isActive(), true);
  assert.equal(cancelCalls.length, 0);

  // 2nd Escape: cancels active countdown with notify: true, keeping Photo Mode active
  const esc2 = makeEscapeEvent();
  assert.equal(handleExtraShortcutKeyDown(esc2), true);
  assert.equal(esc2.defaultPrevented, true);
  assert.equal(countdown.isRunning(), false);
  assert.deepEqual(cancelCalls, [{ notify: true }]);
  assert.equal(controller.isActive(), true);
  assert.equal(photoBar.hidden, false);

  // 3rd Escape: exits Photo Mode cleanly
  const esc3 = makeEscapeEvent();
  assert.equal(handleExtraShortcutKeyDown(esc3), true);
  assert.equal(esc3.defaultPrevented, true);
  assert.equal(controller.isActive(), false);
  assert.equal(sandbox.photoMode, false);
  assert.equal(photoBar.hidden, true);
  assert.equal(scheduled.size, 0);

  overlayManager.destroy();
});

test('nav-pad resets scrollTop to 0 before focusing #nav-pad-close on keyboard open', () => {
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const hudNavPadSrc = readFileSync(new URL('../src/hud-nav-pad.js', import.meta.url), 'utf8');
  const navPadRegMatch = hudSessionSrc.match(
    /function showMountedNavPad\([^)]*\)\s*\{([\s\S]*?)\n {2}\}/,
  );
  assert.ok(navPadRegMatch, 'Expected showMountedNavPad in src/hud-session.js');
  assert.match(
    navPadRegMatch[1],
    /if\s*\(options\?\.reason === 'keyboard'\)\s*\{\s*navPad\.scrollTop = 0;\s*navPadController\?\.focusClose\(\);/,
    'Expected navPad.scrollTop = 0 before navPadController?.focusClose() on keyboard open',
  );
  assert.match(
    hudNavPadSrc,
    /focusClose:\s*\(\)\s*=>\s*navPadClose\??\.focus\(\{\s*preventScroll:\s*true\s*\}\)/,
    'Expected navPadController.focusClose() to call navPadClose?.focus({ preventScroll: true })',
  );

  const canvas = createMockElement('canvas', { id: 'world' });
  const navPad = createMockElement('section', { id: 'nav-pad' });
  navPad.hidden = true;
  navPad.scrollTop = 96;
  const navPadClose = navPad.addChild(
    createMockElement('button', { id: 'nav-pad-close', interactive: true }),
  );
  const events = [];
  const origFocus = navPadClose.focus.bind(navPadClose);
  navPadClose.focus = (opts) => {
    events.push({ event: 'focus', scrollTop: navPad.scrollTop, opts });
    origFocus(opts);
  };

  const doc = createMockDoc([canvas, navPad]);
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });
  manager.register('nav-pad', {
    element: navPad,
    isOpen: () => !navPad.hidden,
    open: (options) => {
      navPad.hidden = false;
      if (options?.reason === 'keyboard') {
        navPad.scrollTop = 0;
        navPadClose.focus({ preventScroll: true });
      }
    },
    close: () => {
      navPad.hidden = true;
    },
  });

  manager.open('nav-pad', { reason: 'keyboard' });
  assert.equal(navPad.scrollTop, 0);
  assert.deepEqual(events, [{ event: 'focus', scrollTop: 0, opts: { preventScroll: true } }]);

  manager.close('nav-pad', { reason: 'keyboard' });
  navPad.scrollTop = 64;
  manager.open('nav-pad', { reason: 'pointer' });
  assert.equal(navPad.scrollTop, 64);

  manager.destroy();
});

test('Settings General includes #settings-respawn wired to spawn teleport and Controls Help documents recovery in both tabs', () => {
  const hudShellSrc =
    readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8') +
    readFileSync(new URL('../src/hud-settings-popover.js', import.meta.url), 'utf8');
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const helpModalSrc = readFileSync(
    new URL('../src/controls-help-modal.js', import.meta.url),
    'utf8',
  );

  // HUD SVG symbols define a distinct #icon-respawn glyph
  assert.match(
    hudShellSrc,
    /<symbol id="icon-respawn" viewBox="0 0 24 24">[\s\S]*?<\/symbol>/,
    'Expected HUD_SVG_SYMBOLS_HTML to define a distinct #icon-respawn symbol',
  );

  // Settings -> General -> #settings-actions includes #settings-respawn button with #icon-respawn
  const generalPanel = hudShellSrc.match(
    /<div id="settings-panel-general"[\s\S]*?<div id="settings-actions" class="settings-actions">([\s\S]*?)<\/div>\s*<\/div>\s*<div id="settings-panel-audio"/,
  );
  assert.ok(generalPanel, 'Expected #settings-actions inside #settings-panel-general');
  assert.match(
    generalPanel[1],
    /<button id="settings-respawn"[^>]*class="button-quiet settings-item reflow-btn"[^>]*data-i18n-title="hud\.respawnTitle"[^>]*>[\s\S]*?<use href="#icon-respawn"\/>[\s\S]*?data-i18n="hud\.respawn"/,
    'Expected #settings-respawn button inside #settings-actions with #icon-respawn icon and i18n hooks',
  );

  // hud-settings-popover.js & hud-session.js wire #settings-respawn to disabled reconnect/offline state and guarded spawn teleport
  const settingsPopoverSrc = readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );
  assert.match(
    settingsPopoverSrc,
    /(?:const\s+)?settingsRespawnButton\s*=\s*get\('settings-respawn'\);/,
    'Expected hud-settings-popover.js to look up #settings-respawn',
  );
  assert.match(
    settingsPopoverSrc,
    /function syncSettingsRespawnDisabled\(\)\s*\{[\s\S]*?setElementDisabled\(settingsRespawnButton,\s*!respawnEnabled,/,
    'Expected syncSettingsRespawnDisabled toggling settingsRespawnButton via setElementDisabled',
  );
  assert.match(
    hudSessionSrc,
    /function setRespawnEnabled\(enabled\)\s*\{\s*respawnEnabled = Boolean\(enabled\);\s*syncSettingsRespawnDisabled\(\);\s*\}/,
    'Expected setRespawnEnabled helper delegating to syncSettingsRespawnDisabled',
  );
  assert.match(
    hudSessionSrc,
    /setChatEnabled\(state === 'idle'\);\s*setRespawnEnabled\(state === 'idle'\);/,
    'Expected reconnect state changes to disable #settings-respawn while disconnected',
  );
  assert.match(
    hudSessionSrc,
    /syncRoomUrl\(assignedRoomId\);\s*setChatEnabled\(true\);\s*setRespawnEnabled\(true\);/,
    'Expected welcome handler to re-enable #settings-respawn after connecting',
  );
  assert.match(
    hudSessionSrc,
    /resumeToken = null;\s*setChatEnabled\(true\);\s*setRespawnEnabled\(true\);/,
    'Expected returnToLanding to re-enable #settings-respawn',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /chatSubmit\.disabled\s*=\s*!enabled/,
    'Expected setChatEnabled to keep chatSubmit enabled while offline for WCAG 4.1.2 / 2.1.1',
  );
  assert.match(
    hudSessionSrc,
    /function setChatEnabled\(enabled\)\s*\{[\s\S]*?const labelKey = online \? 'chat\.sendAria' : 'chat\.queueOfflineAria';[\s\S]*?chatSubmit\.disabled = false;[\s\S]*?chatSubmit\.dataset\.i18nAriaLabel = labelKey;[\s\S]*?chatSubmit\.dataset\.i18nTitle = labelKey;[\s\S]*?chatSubmit\.setAttribute\('aria-label', label\);[\s\S]*?chatSubmit\.title = label;[\s\S]*?chatSubmit\.dataset\.offline = 'true';[\s\S]*?\}/,
    'Expected setChatEnabled to keep chatSubmit enabled and sync offline aria-label, title, and data-offline',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /event\.key === 'Enter' && !event\.shiftKey && chatSubmit\.disabled/,
    'Expected disabled-button Enter bypass to be removed in favor of native form submission',
  );
  assert.match(
    hudShellSrc,
    /<button type="submit"[^>]*aria-label="Send message"[^>]*data-i18n-aria-label="chat\.sendAria"[^>]*title="Send message"[^>]*data-i18n-title="chat\.sendAria"/,
    'Expected #chat-form submit button to declare matching i18n aria-label and title hooks',
  );
  const i18nEnHudSrc = readFileSync(new URL('../src/i18n-en-hud.js', import.meta.url), 'utf8');
  const i18nKoHudSrc = readFileSync(new URL('../src/i18n-ko-hud.js', import.meta.url), 'utf8');
  assert.match(
    i18nEnHudSrc,
    /'chat\.queueOfflineAria':\s*'Send message \(queues offline\)'/,
    'Expected EN HUD i18n dictionary to define chat.queueOfflineAria',
  );
  assert.match(
    i18nKoHudSrc,
    /'chat\.queueOfflineAria':\s*'메시지 보내기 \(오프라인 대기열에 저장\)'/,
    'Expected KO HUD i18n dictionary to define chat.queueOfflineAria',
  );
  assert.match(
    hudSessionSrc,
    /function requestTeleport\(payload\)\s*\{\s*if \(!self \|\| socket\?\.readyState !== WebSocket\.OPEN\)\s*\{\s*showToast\(t\('teleport\.rejectedTitle'\),\s*t\('teleport\.offlineDetail'\)\);\s*return false;\s*\}[\s\S]*?return true;\s*\}/,
    'Expected requestTeleport to show an offline toast and return a boolean',
  );
  assert.match(
    settingsPopoverSrc,
    /settingsRespawnButton\?\.addEventListener\('click',\s*\(event\)\s*=>\s*\{[\s\S]*?if \(requestTeleport\(\{\s*targetType:\s*'spawn'\s*\}\)\)\s*\{\s*overlayManager\.close\('audio-settings',\s*\{\s*reason\s*\}\);\s*\}[\s\S]*?\}\);/,
    'Expected #settings-respawn click handler to close audio-settings only when requestTeleport sends the packet',
  );
  assert.match(
    hudSessionSrc,
    /if\s*\(packet\.targetType === 'spawn'\)\s*\{\s*showToast\(t\('teleport\.respawnedTitle'\),\s*t\('teleport\.respawnedDetail'\)\);/,
    'Expected case teleport to show dedicated respawn toast for targetType === spawn',
  );

  // Both Keyboard & Mouse and Touch & Mobile panels in Controls Help document Settings · Respawn
  const kbPanel = helpModalSrc.match(
    /<div id="controls-panel-keyboard"[\s\S]*?(?=<div id="controls-panel-touch")/,
  );
  const touchPanel = helpModalSrc.match(
    /<div id="controls-panel-touch"[\s\S]*?(?=<footer class="help-modal-footer")/,
  );
  assert.ok(kbPanel, 'Expected #controls-panel-keyboard in controls-help-modal.js');
  assert.ok(touchPanel, 'Expected #controls-panel-touch in controls-help-modal.js');
  for (const [label, panel] of [
    ['Keyboard & Mouse', kbPanel[0]],
    ['Touch & Mobile', touchPanel[0]],
  ]) {
    assert.match(
      panel,
      /data-i18n="help\.keySettingsRespawn"[\s\S]*?data-i18n="help\.respawnDesc"/,
      `Expected Settings Respawn recovery row in ${label} Controls Help panel`,
    );
  }
});

test('createShortcutDispatcher handles keyboard zoom shortcuts and respects modifier, editable, overlay, and focus guards', () => {
  const zooms = [];
  let inWorld = true;
  let editable = false;
  let hasOverlay = false;
  let mapOpen = false;
  let helpOpen = false;
  let hudFocused = false;

  const dispatch = createShortcutDispatcher({
    isInWorld: () => inWorld,
    isEditableTarget: () => editable,
    hasShortcutModifier: (e) => Boolean(e.ctrlKey || e.altKey || e.metaKey),
    canUseCharacterShortcuts: () => true,
    isCharacterShortcutsEnabled: () => true,
    overlayManager: {
      handleEscape: () => false,
      hasOpenOverlay: () => hasOverlay,
    },
    getActionCount: () => 0,
    cycleAction: () => {},
    emoteKeys: {},
    sendEmote: () => {},
    toggleMic: () => {},
    hasActiveAction: () => false,
    triggerInteraction: () => {},
    openDistrictMap: () => {},
    isDistrictMapOpen: () => mapOpen,
    closeDistrictMap: () => {},
    isControlsHelpOpen: () => helpOpen,
    canOpenChatWithEnter: () => false,
    openChat: () => {},
    lookKeys: new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']),
    resetCameraPitch: () => {},
    handleLookKeyTap: () => {},
    onZoomCamera: (dir) => zooms.push(dir),
    characterWalkKeys: new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']),
    navigationKeys: new Set(['ArrowUp', 'ArrowDown']),
    addKey: () => {},
    hasKey: () => false,
    releaseLook: () => {},
    focusWorld: () => {},
    isHudFocused: () => hudFocused,
  });

  // Zoom in: Equal, Shift+Equal ('+'), NumpadAdd, and '+'/'=' key fallbacks
  for (const evInit of [
    { code: 'Equal', key: '=' },
    { code: 'Equal', key: '+', shiftKey: true },
    { code: 'NumpadAdd', key: '+' },
    { code: 'BracketRight', key: '+' },
    { code: 'Unknown', key: '=' },
  ]) {
    const ev = makeKeyEvent(evInit);
    assert.equal(dispatch(ev), true, `Expected zoom-in for ${JSON.stringify(evInit)}`);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.deepEqual(zooms, [-1, -1, -1, -1, -1]);

  // Zoom out: Minus, NumpadSubtract, and '-' key fallback
  zooms.length = 0;
  for (const evInit of [
    { code: 'Minus', key: '-' },
    { code: 'NumpadSubtract', key: '-' },
    { code: 'Slash', key: '-' },
  ]) {
    const ev = makeKeyEvent(evInit);
    assert.equal(dispatch(ev), true, `Expected zoom-out for ${JSON.stringify(evInit)}`);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.deepEqual(zooms, [1, 1, 1]);

  // Shift+Minus ('_') is not treated as zoom-out
  zooms.length = 0;
  const shiftMinus = makeKeyEvent({ code: 'Minus', key: '_', shiftKey: true });
  assert.equal(dispatch(shiftMinus), false);
  assert.equal(shiftMinus.defaultPrevented, false);
  assert.deepEqual(zooms, []);

  // Browser zoom chords (Ctrl/Cmd/Alt with + / = / -) must never be intercepted
  for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    for (const evInit of [
      { code: 'Equal', key: '=', ...mod },
      { code: 'Equal', key: '+', shiftKey: true, ...mod },
      { code: 'NumpadAdd', key: '+', ...mod },
      { code: 'Minus', key: '-', ...mod },
      { code: 'NumpadSubtract', key: '-', ...mod },
    ]) {
      const ev = makeKeyEvent(evInit);
      assert.equal(dispatch(ev), false, `Must ignore modified chord ${JSON.stringify(evInit)}`);
      assert.equal(ev.defaultPrevented, false);
    }
  }
  assert.deepEqual(zooms, []);

  // Editable target blocks zoom keys
  editable = true;
  const editEv = makeKeyEvent({ code: 'Equal', key: '+' });
  assert.equal(dispatch(editEv), false);
  assert.equal(editEv.defaultPrevented, false);
  editable = false;

  // Open overlay blocks zoom keys
  hasOverlay = true;
  const overlayEv = makeKeyEvent({ code: 'Minus', key: '-' });
  assert.equal(dispatch(overlayEv), false);
  assert.equal(overlayEv.defaultPrevented, false);
  hasOverlay = false;

  // Open district map blocks zoom keys
  mapOpen = true;
  const mapEv = makeKeyEvent({ code: 'Equal', key: '=' });
  assert.equal(dispatch(mapEv), false);
  mapOpen = false;

  // Open controls help blocks zoom keys
  helpOpen = true;
  const helpEv = makeKeyEvent({ code: 'Minus', key: '-' });
  assert.equal(dispatch(helpEv), false);
  helpOpen = false;

  // Focused HUD control blocks zoom keys
  hudFocused = true;
  const hudEv = makeKeyEvent({ code: 'Equal', key: '=' });
  assert.equal(dispatch(hudEv), false);
  hudFocused = false;

  // Not in world blocks zoom keys
  inWorld = false;
  const lobbyEv = makeKeyEvent({ code: 'Equal', key: '=' });
  assert.equal(dispatch(lobbyEv), false);
  assert.deepEqual(zooms, []);
});

test('createShortcutDispatcher routes zoom keys to onZoomPhoto in Photo Mode and respects guards and fallback', () => {
  const cameraZooms = [];
  const photoZooms = [];
  let photoMode = true;
  let editable = false;
  let hasOverlay = false;
  let hudFocused = false;

  const baseConfig = {
    isInWorld: () => true,
    isEditableTarget: () => editable,
    hasShortcutModifier: (e) => Boolean(e.ctrlKey || e.altKey || e.metaKey),
    canUseCharacterShortcuts: () => true,
    isCharacterShortcutsEnabled: () => true,
    isPhotoMode: () => photoMode,
    overlayManager: {
      handleEscape: () => false,
      hasOpenOverlay: () => hasOverlay,
    },
    getActionCount: () => 0,
    cycleAction: () => {},
    emoteKeys: {},
    sendEmote: () => {},
    toggleMic: () => {},
    hasActiveAction: () => false,
    triggerInteraction: () => {},
    openDistrictMap: () => {},
    isDistrictMapOpen: () => false,
    closeDistrictMap: () => {},
    isControlsHelpOpen: () => false,
    canOpenChatWithEnter: () => false,
    openChat: () => {},
    lookKeys: new Set(['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'Home']),
    resetCameraPitch: () => {},
    handleLookKeyTap: () => {},
    onZoomCamera: (dir) => cameraZooms.push(dir),
    onZoomPhoto: (dir) => photoZooms.push(dir),
    characterWalkKeys: new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']),
    navigationKeys: new Set(['ArrowUp', 'ArrowDown']),
    addKey: () => {},
    hasKey: () => false,
    releaseLook: () => {},
    focusWorld: () => {},
    isHudFocused: () => hudFocused,
  };

  const dispatch = createShortcutDispatcher(baseConfig);

  // Photo Mode zoom in routes to onZoomPhoto(1), never onZoomCamera
  for (const evInit of [
    { code: 'Equal', key: '=' },
    { code: 'Equal', key: '+', shiftKey: true },
    { code: 'NumpadAdd', key: '+' },
    { code: 'BracketRight', key: '+' },
  ]) {
    const ev = makeKeyEvent(evInit);
    assert.equal(dispatch(ev), true, `Expected photo zoom-in for ${JSON.stringify(evInit)}`);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.deepEqual(photoZooms, [1, 1, 1, 1]);
  assert.deepEqual(cameraZooms, []);

  // Photo Mode zoom out routes to onZoomPhoto(-1), never onZoomCamera
  photoZooms.length = 0;
  for (const evInit of [
    { code: 'Minus', key: '-' },
    { code: 'NumpadSubtract', key: '-' },
    { code: 'Slash', key: '-' },
  ]) {
    const ev = makeKeyEvent(evInit);
    assert.equal(dispatch(ev), true, `Expected photo zoom-out for ${JSON.stringify(evInit)}`);
    assert.equal(ev.defaultPrevented, true);
  }
  assert.deepEqual(photoZooms, [-1, -1, -1]);
  assert.deepEqual(cameraZooms, []);

  // Modifier keys are never intercepted in Photo Mode
  photoZooms.length = 0;
  for (const mod of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
    for (const evInit of [
      { code: 'Equal', key: '+', shiftKey: true, ...mod },
      { code: 'Minus', key: '-', ...mod },
    ]) {
      const ev = makeKeyEvent(evInit);
      assert.equal(dispatch(ev), false);
      assert.equal(ev.defaultPrevented, false);
    }
  }
  assert.deepEqual(photoZooms, []);
  assert.deepEqual(cameraZooms, []);

  // Editable target (e.g. #photo-zoom range slider), open overlay, and focused HUD still guard Photo Mode zoom keys
  editable = true;
  const editEv = makeKeyEvent({ code: 'Equal', key: '+' });
  assert.equal(dispatch(editEv), false);
  assert.equal(editEv.defaultPrevented, false);
  editable = false;

  hasOverlay = true;
  const overlayEv = makeKeyEvent({ code: 'Minus', key: '-' });
  assert.equal(dispatch(overlayEv), false);
  assert.equal(overlayEv.defaultPrevented, false);
  hasOverlay = false;

  hudFocused = true;
  const hudEv = makeKeyEvent({ code: 'Equal', key: '=' });
  assert.equal(dispatch(hudEv), false);
  assert.equal(hudEv.defaultPrevented, false);
  hudFocused = false;

  assert.deepEqual(photoZooms, []);
  assert.deepEqual(cameraZooms, []);

  // Exiting Photo Mode restores routing to onZoomCamera
  photoMode = false;
  const worldIn = makeKeyEvent({ code: 'Equal', key: '+' });
  assert.equal(dispatch(worldIn), true);
  assert.deepEqual(cameraZooms, [-1]);
  assert.deepEqual(photoZooms, []);

  // Fallback safety: when onZoomPhoto is omitted during Photo Mode, return false without calling onZoomCamera
  cameraZooms.length = 0;
  photoMode = true;
  const { onZoomPhoto: _omitted, ...configWithoutPhotoZoom } = baseConfig;
  const dispatchNoPhotoZoom = createShortcutDispatcher(configWithoutPhotoZoom);
  for (const evInit of [
    { code: 'Equal', key: '+' },
    { code: 'Minus', key: '-' },
  ]) {
    const ev = makeKeyEvent(evInit);
    assert.equal(dispatchNoPhotoZoom(ev), false);
    assert.equal(ev.defaultPrevented, false);
  }
  assert.deepEqual(cameraZooms, []);
});

test('syncNavZoomButtons transfers keyboard focus before disabling zoom buttons at limits', () => {
  const focusEvents = [];
  const doc = { activeElement: null };

  function makeZoomButton(id) {
    let disabled = false;
    const btn = {
      id,
      get disabled() {
        return disabled;
      },
      set disabled(val) {
        if (val && doc.activeElement === btn) {
          // Simulate browser dropping focus to body if disabled while focused
          doc.activeElement = null;
        }
        disabled = Boolean(val);
      },
      focus(options) {
        assert.equal(disabled, false, `Cannot focus ${id} while it is disabled`);
        focusEvents.push({ id, options });
        doc.activeElement = btn;
      },
    };
    return btn;
  }

  const navZoomIn = makeZoomButton('nav-zoom-in');
  const navZoomOut = makeZoomButton('nav-zoom-out');
  const navRunToggle = makeZoomButton('nav-run-toggle');

  // At min zoom while #nav-zoom-in has focus -> focus moves to #nav-zoom-out before disabling #nav-zoom-in
  doc.activeElement = navZoomIn;
  syncNavZoomButtons({
    navZoomIn,
    navZoomOut,
    fallbackTarget: navRunToggle,
    atMinZoom: true,
    atMaxZoom: false,
    doc,
  });
  assert.equal(navZoomIn.disabled, true);
  assert.equal(navZoomOut.disabled, false);
  assert.equal(doc.activeElement, navZoomOut);
  assert.deepEqual(focusEvents.at(-1), { id: 'nav-zoom-out', options: { preventScroll: true } });

  // At max zoom while #nav-zoom-out has focus -> enables #nav-zoom-in first, then moves focus to #nav-zoom-in before disabling #nav-zoom-out
  syncNavZoomButtons({
    navZoomIn,
    navZoomOut,
    fallbackTarget: navRunToggle,
    atMinZoom: false,
    atMaxZoom: true,
    doc,
  });
  assert.equal(navZoomIn.disabled, false);
  assert.equal(navZoomOut.disabled, true);
  assert.equal(doc.activeElement, navZoomIn);
  assert.deepEqual(focusEvents.at(-1), { id: 'nav-zoom-in', options: { preventScroll: true } });

  // When both zoom buttons are disabled at once -> falls back to #nav-run-toggle
  syncNavZoomButtons({
    navZoomIn,
    navZoomOut,
    fallbackTarget: navRunToggle,
    atMinZoom: true,
    atMaxZoom: true,
    doc,
  });
  assert.equal(navZoomIn.disabled, true);
  assert.equal(navZoomOut.disabled, true);
  assert.equal(doc.activeElement, navRunToggle);
  assert.deepEqual(focusEvents.at(-1), { id: 'nav-run-toggle', options: { preventScroll: true } });

  // When another control is focused, updating zoom button disabled states does not steal focus
  const focusCountBefore = focusEvents.length;
  syncNavZoomButtons({
    navZoomIn,
    navZoomOut,
    fallbackTarget: navRunToggle,
    atMinZoom: true,
    atMaxZoom: false,
    doc,
  });
  assert.equal(doc.activeElement, navRunToggle);
  assert.equal(focusEvents.length, focusCountBefore);

  // Verify src/hud-nav-pad.js wires syncNavZoomButtons and src/hud-session.js wires stepPhotoZoom
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const hudNavPadSrc = readFileSync(new URL('../src/hud-nav-pad.js', import.meta.url), 'utf8');
  assert.match(hudNavPadSrc, /syncNavZoomButtons\(\{[\s\S]*?fallbackTarget:\s*navRunToggle,/);
  assert.match(
    hudSessionSrc,
    /onZoomPhoto:\s*\(direction\)\s*=>\s*\{\s*stepPhotoZoom\(direction\);\s*\}/,
  );
});

test('chat emoji picker uses role="dialog", sits adjacent to its toggle before submit, and wires overlayManager + focusout', () => {
  const hudShellSrc = readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const emojiPopoverSrc = readFileSync(
    new URL('../src/chat-emoji-popover.js', import.meta.url),
    'utf8',
  );
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const chatPopoversSrc = readFileSync(
    new URL('../src/chat-composer-popovers.js', import.meta.url),
    'utf8',
  );

  const formMatch = hudShellSrc.match(/<form id="chat-form"[^>]*>([\s\S]*?)<\/form>/);
  assert.ok(formMatch, 'Expected #chat-form in src/hud-shell.js');
  const formHtml = formMatch[1];

  const toggleIdx = formHtml.indexOf('id="chat-emoji-toggle"');
  const submitIdx = formHtml.indexOf('type="submit"');
  assert.ok(
    toggleIdx >= 0 && submitIdx > toggleIdx,
    '#chat-emoji-toggle must appear before the submit button in #chat-form',
  );
  assert.equal(
    formHtml.includes('id="chat-emoji-popover"'),
    false,
    '#chat-emoji-popover must be lazily mounted instead of eagerly inlined in #chat-form',
  );
  assert.match(
    emojiPopoverSrc,
    /<div id="chat-emoji-popover" class="chat-emoji-popover" role="dialog"[^>]*data-i18n-aria-label="chat\.emojiPickerAria"/,
    '#chat-emoji-popover must declare role="dialog" to match aria-haspopup="dialog"',
  );
  assert.match(
    emojiPopoverSrc,
    /target\.querySelector\?\.\('button\[type="submit"\]'\)[\s\S]*?target\.insertBefore\(root,\s*submitBtn\)/,
    'mountChatEmojiPopover must insert #chat-emoji-popover before the submit button for sequential Tab order',
  );

  assert.match(
    hudSessionSrc,
    /overlayManager\.register\('chat-emoji-popover',\s*\{[\s\S]*?element:\s*chatEmojiPopover,[\s\S]*?trigger:\s*chatEmojiToggle,/,
    'Expected chat-emoji-popover to be registered with overlayManager',
  );
  assert.match(
    chatPopoversSrc,
    /const \[firstItem\] = getFocusableWithin\(chatEmojiPopover\);\s*firstItem\?\.focus\(\{\s*preventScroll:\s*true\s*\}\);/,
    'Expected opening chat-emoji-popover to move focus to the first emoji button via getFocusableWithin',
  );
  assert.match(
    hudSessionSrc,
    /chatEmojiToggle\?\.addEventListener\('click',\s*\(event\)\s*=>\s*\{[\s\S]*?overlayManager\.toggle\('chat-emoji-popover',/,
    'Expected #chat-emoji-toggle click handler to delegate to overlayManager.toggle',
  );
  assert.match(
    chatPopoversSrc,
    /chatEmojiPopover\?\.addEventListener\('focusout',\s*handleEmojiFocusOut\);/,
    'Expected #chat-emoji-popover to dismiss on focusout',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /event\.key === 'Escape' && chatEmojiPopover && !chatEmojiPopover\.hidden/,
    'Duplicate manual Escape branch for chatEmojiPopover should be delegated to overlayManager',
  );
});

test('chat-emoji-popover overlayManager integration handles focus entry, Escape restoration, and Tab-out dismissal', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const presenceCard = createMockElement('details', { id: 'presence-card' });
  const presenceSummary = presenceCard.addChild(
    createMockElement('summary', { interactive: true }),
  );
  const emojiToggle = createMockElement('button', { id: 'chat-emoji-toggle', interactive: true });
  const emojiPopover = createMockElement('div', { id: 'chat-emoji-popover' });
  emojiPopover.hidden = true;
  const firstEmoji = emojiPopover.addChild(createMockElement('button', { interactive: true }));
  const lastEmoji = emojiPopover.addChild(createMockElement('button', { interactive: true }));
  const sendBtn = createMockElement('button', { id: 'chat-send', interactive: true });

  const doc = createMockDoc([canvas, presenceCard, emojiToggle, emojiPopover, sendBtn]);
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });

  manager.register('presence', {
    element: presenceCard,
    trigger: presenceSummary,
    isDetails: true,
  });
  manager.register('chat-emoji-popover', {
    element: emojiPopover,
    trigger: emojiToggle,
    isOpen: () => !emojiPopover.hidden,
    open: () => {
      emojiPopover.hidden = false;
      firstEmoji.focus({ preventScroll: true });
    },
    close: () => {
      emojiPopover.hidden = true;
    },
  });

  const handleEmojiFocusOut = (relatedTarget) => {
    if (emojiPopover.hidden) return;
    if (!relatedTarget) return;
    if (emojiPopover.contains(relatedTarget) || emojiToggle.contains(relatedTarget)) return;
    manager.close('chat-emoji-popover', { reason: 'programmatic', restoreFocus: false });
  };

  // Opening emoji popover closes other overlays and moves focus to first emoji button
  presenceCard.open = true;
  presenceCard.dispatchEvent('toggle');
  assert.equal(manager.getOpenId(), 'presence');

  manager.toggle('chat-emoji-popover', { opener: emojiToggle, reason: 'keyboard' });
  assert.equal(presenceCard.open, false);
  assert.equal(emojiPopover.hidden, false);
  assert.equal(manager.getOpenId(), 'chat-emoji-popover');
  assert.equal(docState.activeElement, firstEmoji);

  // Moving focus between emoji buttons, to the toggle, or blurring window (null) keeps popover open
  handleEmojiFocusOut(lastEmoji);
  assert.equal(emojiPopover.hidden, false);
  handleEmojiFocusOut(emojiToggle);
  assert.equal(emojiPopover.hidden, false);
  handleEmojiFocusOut(null);
  assert.equal(emojiPopover.hidden, false);

  // Escape dismisses popover and restores focus to #chat-emoji-toggle
  assert.equal(manager.handleEscape(), true);
  assert.equal(emojiPopover.hidden, true);
  assert.equal(docState.activeElement, emojiToggle);

  // Tabbing out to Send message closes popover without stealing focus from Send message
  manager.open('chat-emoji-popover', { opener: emojiToggle });
  assert.equal(emojiPopover.hidden, false);
  assert.equal(docState.activeElement, firstEmoji);
  sendBtn.focus();
  handleEmojiFocusOut(sendBtn);
  assert.equal(emojiPopover.hidden, true);
  assert.equal(docState.activeElement, sendBtn);

  manager.destroy();
});

test('isEditableTarget matches input, textarea, select, and contenteditable elements', () => {
  const input = createMockElement('input', { id: 'chat-input' });
  const textarea = createMockElement('textarea', { id: 'notes' });
  const select = createMockElement('select', { id: 'mic-mode' });
  const contentEditable = createMockElement('div', { id: 'editor' });
  contentEditable.isContentEditable = true;
  const button = createMockElement('button', { id: 'chat-emoji-item', interactive: true });
  const plainDiv = createMockElement('div', { id: 'hud' });

  assert.equal(isEditableTarget(input), true);
  assert.equal(isEditableTarget(textarea), true);
  assert.equal(isEditableTarget(select), true);
  assert.equal(isEditableTarget(contentEditable), true);
  assert.equal(isEditableTarget(button), false);
  assert.equal(isEditableTarget(plainDiv), false);
  assert.equal(isEditableTarget(null), false);
  assert.equal(isEditableTarget(undefined), false);
});

test('releaseHudFocusOnClick preserves focus on editable activeElement and releases non-editable HUD buttons to world', () => {
  const hud = createMockElement('div', { id: 'hud' });
  const canvas = createMockElement('canvas', { id: 'world' });
  const chatInput = hud.addChild(createMockElement('input', { id: 'chat-input' }));
  const chatNotes = hud.addChild(createMockElement('textarea', { id: 'chat-notes' }));
  const micSelect = hud.addChild(createMockElement('select', { id: 'mic-select' }));
  const richField = hud.addChild(createMockElement('div', { id: 'rich-field' }));
  richField.isContentEditable = true;
  const emojiButton = hud.addChild(
    createMockElement('button', { id: 'chat-emoji-item', interactive: true }),
  );
  const audioToggle = hud.addChild(
    createMockElement('button', { id: 'audio-toggle', interactive: true }),
  );
  const outsideButton = createMockElement('button', { id: 'outside-btn', interactive: true });

  const doc = { activeElement: null };
  let focusWorldCalls = 0;
  const focusWorld = () => {
    focusWorldCalls += 1;
    doc.activeElement = canvas;
  };

  // Pointer click on a helper button whose handler moved focus into an editable control keeps focus there.
  for (const editable of [chatInput, chatNotes, micSelect, richField]) {
    doc.activeElement = editable;
    const released = releaseHudFocusOnClick(
      { detail: 1, target: emojiButton },
      { hud, doc, focusWorld },
    );
    assert.equal(released, false, `Must skip focusWorld() when activeElement is #${editable.id}`);
    assert.equal(doc.activeElement, editable);
    assert.equal(focusWorldCalls, 0);
  }

  // Pointer click on a non-editable HUD button leaves focus on that button, so focusWorld() is called.
  doc.activeElement = audioToggle;
  const releasedButton = releaseHudFocusOnClick(
    { detail: 1, target: audioToggle },
    { hud, doc, focusWorld },
  );
  assert.equal(releasedButton, true);
  assert.equal(focusWorldCalls, 1);
  assert.equal(doc.activeElement, canvas);

  // Keyboard-activated click (detail === 0) on a HUD button never calls focusWorld().
  doc.activeElement = audioToggle;
  const releasedKeyboard = releaseHudFocusOnClick(
    { detail: 0, target: audioToggle },
    { hud, doc, focusWorld },
  );
  assert.equal(releasedKeyboard, false);
  assert.equal(focusWorldCalls, 1);
  assert.equal(doc.activeElement, audioToggle);

  // Pointer click targeting an editable control directly never calls focusWorld().
  doc.activeElement = audioToggle;
  const releasedEditableTarget = releaseHudFocusOnClick(
    { detail: 1, target: chatInput },
    { hud, doc, focusWorld },
  );
  assert.equal(releasedEditableTarget, false);
  assert.equal(focusWorldCalls, 1);

  // Pointer click when activeElement is outside #hud does not call focusWorld().
  doc.activeElement = outsideButton;
  const releasedOutside = releaseHudFocusOnClick(
    { detail: 1, target: audioToggle },
    { hud, doc, focusWorld },
  );
  assert.equal(releasedOutside, false);
  assert.equal(focusWorldCalls, 1);
});

test('overlay manager calls releaseLook on pointer dismissal and canvas pointerdown guards open overlays', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const doc = createMockDoc([canvas, audioSettings]);

  let releaseLookCount = 0;
  let focusWorldCount = 0;
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
    releaseLook: () => {
      releaseLookCount += 1;
    },
  });

  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });

  // Opening calls releaseLook once
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  assert.equal(releaseLookCount, 1);

  // Keyboard Escape close does not call releaseLook again
  assert.equal(manager.handleEscape(), true);
  assert.equal(audioSettings.open, false);
  assert.equal(releaseLookCount, 1);

  // Re-open and dismiss via outside pointerdown on canvas -> calls releaseLook and focuses world
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  assert.equal(releaseLookCount, 2);
  assert.equal(manager.handlePointerDown({ target: canvas }), true);
  assert.equal(audioSettings.open, false);
  assert.equal(releaseLookCount, 3);
  assert.equal(focusWorldCount, 1);

  // Programmatic close does not call releaseLook
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  assert.equal(releaseLookCount, 4);
  assert.equal(manager.close('audio-settings', { reason: 'programmatic' }), true);
  assert.equal(releaseLookCount, 4);

  manager.destroy();

  // Verify canvas pointerdown in src/hud-session.js blocks mouse & touch tracking while overlays are open
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const pointerDownMatch = hudSrc.match(
    /canvas\.addEventListener\('pointerdown',\s*\(event\)\s*=>\s*\{([\s\S]*?)\n\s*const pointerType/,
  );
  assert.ok(pointerDownMatch, 'Expected canvas pointerdown handler before pointerType branch');
  const guardBlock = pointerDownMatch[1];
  assert.match(guardBlock, /overlayManager\.hasOpenOverlay\(\)/);
  assert.match(guardBlock, /controlsHelpModal\.isOpen\(\)/);
  assert.match(guardBlock, /districtMap\?\.isOpen\(\)/);
  assert.match(guardBlock, /pendingMapOpen !== null/);
});

test('overlayManager programmatic close guards contained focus before collapsing details and preserves outside focus', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const roomSwitcher = createMockElement('details', { id: 'hud-room-switcher' });
  const roomSummary = roomSwitcher.addChild(
    createMockElement('summary', { id: 'hud-room-trigger', interactive: true }),
  );
  const popover = roomSwitcher.addChild(createMockElement('div', { id: 'hud-room-popover' }));
  const roomChip = popover.addChild(
    createMockElement('button', { id: 'room-chip-plaza', interactive: true }),
  );
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(
    createMockElement('summary', { id: 'audio-settings-summary', interactive: true }),
  );
  const micToggle = createMockElement('button', { id: 'mic-toggle', interactive: true });

  const order = [];
  const origSummaryFocus = roomSummary.focus;
  roomSummary.focus = (opts) => {
    order.push(`focus-summary:open=${roomSwitcher.open}`);
    origSummaryFocus(opts);
  };

  let hiddenSummaryViaCss = false;
  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    defaultView: {
      getComputedStyle: (node) => ({
        display: hiddenSummaryViaCss && node === roomSummary ? 'none' : 'block',
        visibility: 'visible',
      }),
    },
    contains(target) {
      return [canvas, roomSwitcher, audioSettings, micToggle].some((root) => root.contains(target));
    },
  };

  let focusWorldCount = 0;
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      order.push(`focus-world:open=${roomSwitcher.open}`);
      canvas.focus();
    },
  });

  manager.register('room-switcher', {
    element: roomSwitcher,
    trigger: roomSummary,
    fallbackTrigger: audioSummary,
    isDetails: true,
    onClose: () => {
      order.push(`onClose:open=${roomSwitcher.open}`);
    },
  });

  // 1. Focus on room chip inside open popover -> programmatic close focuses #hud-room-trigger BEFORE open=false
  roomSwitcher.open = true;
  roomSwitcher.dispatchEvent('toggle');
  roomChip.focus();
  assert.equal(manager.close('room-switcher', { reason: 'programmatic' }), true);
  assert.equal(roomSwitcher.open, false);
  assert.equal(docState.activeElement, roomSummary);
  assert.deepEqual(order, ['focus-summary:open=true', 'onClose:open=false']);

  // 2. Focus moved outside #hud-room-switcher before async switch completes -> does NOT steal focus
  order.length = 0;
  roomSwitcher.open = true;
  roomSwitcher.dispatchEvent('toggle');
  micToggle.focus();
  assert.equal(manager.close('room-switcher', { reason: 'programmatic' }), true);
  assert.equal(roomSwitcher.open, false);
  assert.equal(docState.activeElement, micToggle);
  assert.deepEqual(order, ['onClose:open=false']);

  // 3. Narrow viewport where #hud-room-trigger is display:none -> falls back to audioSettingsSummary
  hiddenSummaryViaCss = true;
  roomSwitcher.open = true;
  roomSwitcher.dispatchEvent('toggle');
  roomChip.focus();
  assert.equal(manager.close('room-switcher', { reason: 'programmatic' }), true);
  assert.equal(roomSwitcher.open, false);
  assert.equal(docState.activeElement, audioSummary);

  // 4. Both trigger and fallback unavailable -> falls back to focusWorld()
  audioSummary.hidden = true;
  roomSwitcher.open = true;
  roomSwitcher.dispatchEvent('toggle');
  roomChip.focus();
  assert.equal(manager.close('room-switcher', { reason: 'programmatic' }), true);
  assert.equal(roomSwitcher.open, false);
  assert.equal(focusWorldCount, 1);
  assert.equal(docState.activeElement, canvas);

  // 5. Explicit restoreFocus: false continues to skip focus restoration
  audioSummary.hidden = false;
  hiddenSummaryViaCss = false;
  roomSwitcher.open = true;
  roomSwitcher.dispatchEvent('toggle');
  roomChip.focus();
  assert.equal(
    manager.close('room-switcher', { reason: 'programmatic', restoreFocus: false }),
    true,
  );
  assert.equal(roomSwitcher.open, false);
  assert.equal(docState.activeElement, roomChip);

  manager.destroy();
});

test('createSoloBannerController restores focus to #world before hiding on dismiss or syncPresence when focused inside', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const banner = createMockElement('aside', { id: 'solo-welcome-banner' });
  banner.hidden = true;
  const dismissBtn = banner.addChild(
    createMockElement('button', { id: 'solo-welcome-dismiss', interactive: true }),
  );
  const outsideBtn = createMockElement('button', { id: 'mic-toggle', interactive: true });

  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    contains(target) {
      return [canvas, banner, outsideBtn].some((root) => root.contains(target));
    },
  };

  const restoreLog = [];
  const ctrl = createSoloBannerController({
    element: banner,
    doc,
    onRestoreFocus: () => {
      restoreLog.push(`restore:bannerHidden=${banner.hidden}`);
      canvas.focus();
    },
    autoDismissMs: 0,
  });

  // 1. Keyboard dismiss while focus is on #solo-welcome-dismiss -> focuses #world BEFORE banner.hidden = true
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: false }), true);
  assert.equal(banner.hidden, false);
  dismissBtn.focus();
  ctrl.dismiss();
  assert.equal(banner.hidden, true);
  assert.equal(docState.activeElement, canvas);
  assert.deepEqual(restoreLog, ['restore:bannerHidden=false']);

  // 2. syncPresence(1) while focus is inside banner -> moves focus to #world before hiding
  restoreLog.length = 0;
  ctrl.reset();
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: false }), true);
  dismissBtn.focus();
  ctrl.syncPresence(1);
  assert.equal(banner.hidden, true);
  assert.equal(docState.activeElement, canvas);
  assert.deepEqual(restoreLog, ['restore:bannerHidden=false']);

  // 3. syncPresence(1) while focus is outside banner -> does NOT steal focus
  restoreLog.length = 0;
  ctrl.reset();
  assert.equal(ctrl.show({ hasOthers: false, isReconnect: false }), true);
  outsideBtn.focus();
  ctrl.syncPresence(1);
  assert.equal(banner.hidden, true);
  assert.equal(docState.activeElement, outsideBtn);
  assert.deepEqual(restoreLog, []);

  ctrl.destroy();
});

test('controls-help-modal supports 3-tab keyboard navigation, non-PII diagnostics snapshot, clipboard fallback, and reload', async () => {
  const { createControlsHelpModal } = await import('../src/controls-help-modal.js');
  const { copyTextToClipboard, formatDiagnosticsSnapshot, readWebglRendererInfo } = await import(
    '../src/diagnostics.js'
  );

  // Build minimal mock DOM for controls-help-modal
  const byId = new Map();
  let focusedEl = null;
  function makeMockNode(id, { hidden = false, tabIndex = 0 } = {}) {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    const node = {
      id,
      hidden,
      tabIndex,
      textContent: '',
      value: '',
      style: {},
      classList: {
        toggle(name, force) {
          if (force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      async trigger(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          await fn(event);
        }
      },
      focus() {
        focusedEl = node;
      },
      select() {},
      remove() {
        node.removed = true;
      },
    };
    if (id) byId.set(id, node);
    return node;
  }

  const modal = makeMockNode('controls-help-modal', { hidden: true });
  makeMockNode('controls-help-backdrop');
  makeMockNode('controls-help-close');
  const tabKeyboard = makeMockNode('controls-tab-keyboard', { tabIndex: 0 });
  const tabTouch = makeMockNode('controls-tab-touch', { tabIndex: -1 });
  const tabDiagnostics = makeMockNode('controls-tab-diagnostics', { tabIndex: -1 });
  const panelKeyboard = makeMockNode('controls-panel-keyboard', { hidden: false });
  const panelTouch = makeMockNode('controls-panel-touch', { hidden: true });
  const panelDiagnostics = makeMockNode('controls-panel-diagnostics', { hidden: true });
  const copyBtn = makeMockNode('diagnostics-copy');
  const copyStatus = makeMockNode('diagnostics-copy-status', { hidden: true });
  const reloadBtn = makeMockNode('diagnostics-reload');
  for (const id of [
    'diagnostics-room',
    'diagnostics-connection',
    'diagnostics-voice',
    'diagnostics-mic-permission',
    'diagnostics-graphics',
    'diagnostics-renderer',
    'diagnostics-viewport',
    'diagnostics-locale',
  ]) {
    makeMockNode(id);
  }

  let execCopyCalls = 0;
  let lastTextareaValue = '';
  let lastTextareaNode = null;
  const mockDoc = {
    getElementById: (id) => byId.get(id) ?? null,
    createElement(tag) {
      const node = makeMockNode('');
      node.tagName = tag.toUpperCase();
      lastTextareaNode = node;
      return node;
    },
    body: {
      append(node) {
        lastTextareaValue = node.value;
      },
    },
    execCommand(cmd) {
      if (cmd === 'copy') {
        execCopyCalls += 1;
        return true;
      }
      return false;
    },
  };

  let reloadCount = 0;
  const controller = createControlsHelpModal({
    container: { append() {} },
    doc: mockDoc,
    isOpen: () => !modal.hidden,
    onClose: () => {},
    reload: () => {
      reloadCount += 1;
    },
    t: (key) => key,
    getDiagnostics: () => ({
      roomId: 'main',
      connectionState: 'connected',
      voiceStatus: 'standby',
      micPermission: 'granted',
      graphicsTier: 'high',
      bloom: true,
      webgl2: true,
      renderer: 'ANGLE (Mock GPU)',
      viewport: '1280x720 @2x',
      locale: 'en',
      // PII fields that MUST be stripped:
      visitorName: 'SecretVisitor',
      chatMessage: 'private hello',
      ip: '192.168.1.99',
      inviteToken: 'tok_secret_123',
      resumeToken: 'resume_secret_456',
    }),
  });

  // 1. 3-tab ArrowRight / ArrowLeft navigation
  controller.open('keyboard');
  assert.equal(controller.getActiveTab(), 'keyboard');
  assert.equal(panelKeyboard.hidden, false);
  assert.equal(panelTouch.hidden, true);
  assert.equal(panelDiagnostics.hidden, true);

  let prevented = false;
  await tabKeyboard.trigger('keydown', {
    key: 'ArrowRight',
    preventDefault: () => {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  assert.equal(controller.getActiveTab(), 'touch');
  assert.equal(focusedEl, tabTouch);
  assert.equal(tabTouch.tabIndex, 0);
  assert.equal(tabKeyboard.tabIndex, -1);

  await tabTouch.trigger('keydown', { key: 'ArrowRight', preventDefault() {} });
  assert.equal(controller.getActiveTab(), 'diagnostics');
  assert.equal(focusedEl, tabDiagnostics);
  assert.equal(panelDiagnostics.hidden, false);
  assert.equal(panelTouch.hidden, true);
  assert.equal(byId.get('diagnostics-room').textContent, 'main');
  assert.equal(byId.get('diagnostics-connection').textContent, 'connected');
  assert.equal(byId.get('diagnostics-mic-permission').textContent, 'granted');
  assert.equal(byId.get('diagnostics-renderer').textContent, 'ANGLE (Mock GPU) (WebGL 2)');

  // Wrap around from diagnostics -> keyboard
  await tabDiagnostics.trigger('keydown', { key: 'ArrowRight', preventDefault() {} });
  assert.equal(controller.getActiveTab(), 'keyboard');
  assert.equal(focusedEl, tabKeyboard);

  // Reverse wrap from keyboard -> diagnostics
  await tabKeyboard.trigger('keydown', { key: 'ArrowLeft', preventDefault() {} });
  assert.equal(controller.getActiveTab(), 'diagnostics');
  assert.equal(focusedEl, tabDiagnostics);

  // 2. Non-PII formatting excludes visitor names, chat, IPs, invite tokens, and resumeToken
  const formatted = formatDiagnosticsSnapshot({
    roomId: 'team-fiesta',
    connectionState: 'reconnecting',
    voiceStatus: 'off',
    micPermission: 'unknown',
    graphicsTier: 'medium',
    bloom: false,
    webgl2: true,
    renderer: 'unknown',
    viewport: '800x600 @1x',
    locale: 'ko',
    visitorName: 'Marisol',
    chatMessage: 'secret chat',
    ip: '10.0.0.5',
    inviteToken: 'inv-abc',
    resumeToken: 'res-xyz',
  });
  assert.match(formatted, /Room: team-fiesta/);
  assert.match(formatted, /Connection: reconnecting/);
  assert.match(formatted, /Mic permission: unknown/);
  assert.doesNotMatch(formatted, /Marisol|secret chat|10\.0\.0\.5|inv-abc|res-xyz/);

  // 3. Copy diagnostics falls back to temporary textarea when navigator.clipboard rejects
  const copiedFallback = await copyTextToClipboard(formatted, {
    doc: mockDoc,
    nav: {
      clipboard: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    },
  });
  assert.equal(copiedFallback, true);
  assert.equal(execCopyCalls, 1);
  assert.equal(lastTextareaValue, formatted);
  assert.equal(lastTextareaNode.removed, true);

  // 4. Clicking #diagnostics-copy updates #diagnostics-copy-status and strips PII
  await copyBtn.trigger('click');
  assert.equal(copyStatus.hidden, false);
  assert.equal(copyStatus.textContent, 'help.diagnosticsCopied');
  assert.doesNotMatch(
    lastTextareaValue,
    /SecretVisitor|private hello|192\.168\.1\.99|tok_secret_123|resume_secret_456/,
  );

  // 5. Clicking #diagnostics-reload invokes reload hook
  await reloadBtn.trigger('click');
  assert.equal(reloadCount, 1);

  // 6. readWebglRendererInfo falls back safely when WebGL context or debug extension is unavailable
  assert.deepEqual(readWebglRendererInfo(null), { webgl2: false, renderer: 'unknown' });
  const mockGlNoExt = {
    MAX_3D_TEXTURE_SIZE: 2048,
    RENDERER: 0x1f01,
    getExtension: () => null,
    getParameter: (param) => (param === 0x1f01 ? 'WebKit WebGL' : null),
  };
  assert.deepEqual(readWebglRendererInfo(mockGlNoExt), {
    webgl2: true,
    renderer: 'WebKit WebGL',
  });
});

test('controls help modal localizes Diagnostics values for EN and KO and falls back cleanly for unknown or omitted fields', async () => {
  const { createControlsHelpModal } = await import('../src/controls-help-modal.js');
  const byId = new Map();
  const makeNode = (id, extra = {}) => {
    const listeners = new Map();
    const node = {
      id,
      hidden: false,
      tabIndex: 0,
      textContent: '',
      classList: {
        set: new Set(),
        toggle(cls, force) {
          if (force) this.set.add(cls);
          else this.set.delete(cls);
        },
      },
      setAttribute() {},
      removeAttribute() {},
      focus() {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      async trigger(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          await fn(event);
        }
      },
      ...extra,
    };
    byId.set(id, node);
    return node;
  };

  const modal = makeNode('controls-help-modal', { hidden: true });
  makeNode('controls-help-backdrop');
  makeNode('controls-help-close');
  makeNode('controls-tab-keyboard', { tabIndex: 0 });
  makeNode('controls-tab-touch', { tabIndex: -1 });
  makeNode('controls-tab-diagnostics', { tabIndex: -1 });
  makeNode('controls-panel-keyboard', { hidden: false });
  makeNode('controls-panel-touch', { hidden: true });
  makeNode('controls-panel-diagnostics', { hidden: true });
  const copyBtn = makeNode('diagnostics-copy');
  makeNode('diagnostics-copy-status', { hidden: true });
  makeNode('diagnostics-reload');
  for (const id of [
    'diagnostics-room',
    'diagnostics-connection',
    'diagnostics-voice',
    'diagnostics-mic-permission',
    'diagnostics-graphics',
    'diagnostics-renderer',
    'diagnostics-viewport',
    'diagnostics-locale',
  ]) {
    makeNode(id);
  }

  let activeLocale = 'en';
  let currentDiagnostics = {
    roomId: 'main',
    connectionState: 'connected',
    voiceStatus: 'standby',
    micPermission: 'prompt',
    graphicsTier: 'balanced',
    bloom: true,
    webgl2: false,
    renderer: 'ANGLE (SwiftShader)',
    viewport: '390x844 @2x',
    locale: 'en',
  };
  let copiedPayload = '';
  const controller = createControlsHelpModal({
    container: { append() {} },
    doc: { getElementById: (id) => byId.get(id) ?? null },
    isOpen: () => !modal.hidden,
    onClose: () => {},
    t: (key) => t(key, null, activeLocale),
    getDiagnostics: () => currentDiagnostics,
    copyText: async (text) => {
      copiedPayload = text;
      return true;
    },
  });

  // English localization
  controller.open('diagnostics');
  assert.equal(byId.get('diagnostics-room').textContent, 'main');
  assert.equal(byId.get('diagnostics-connection').textContent, 'Connected');
  assert.equal(byId.get('diagnostics-voice').textContent, 'Standby');
  assert.equal(byId.get('diagnostics-mic-permission').textContent, 'Prompt');
  assert.equal(byId.get('diagnostics-graphics').textContent, 'Balanced · Bloom on');
  assert.equal(byId.get('diagnostics-renderer').textContent, 'ANGLE (SwiftShader) (No WebGL 2)');
  assert.equal(byId.get('diagnostics-viewport').textContent, '390x844 @2x');
  assert.equal(byId.get('diagnostics-locale').textContent, 'English');

  // Korean localization updates rows cleanly without mixed English enum literals
  activeLocale = 'ko';
  currentDiagnostics = {
    ...currentDiagnostics,
    connectionState: 'reconnecting',
    voiceStatus: 'on',
    micPermission: 'granted',
    graphicsTier: 'high',
    bloom: false,
    webgl2: true,
    locale: 'ko',
  };
  controller.refreshDiagnostics();
  assert.equal(byId.get('diagnostics-connection').textContent, '다시 연결 중');
  assert.equal(byId.get('diagnostics-voice').textContent, '켜짐');
  assert.equal(byId.get('diagnostics-mic-permission').textContent, '허용됨');
  assert.equal(byId.get('diagnostics-graphics').textContent, '높음 · 블룸 꺼짐');
  assert.equal(byId.get('diagnostics-renderer').textContent, 'ANGLE (SwiftShader) (WebGL 2 지원)');
  assert.equal(byId.get('diagnostics-locale').textContent, '한국어');

  // Copied snapshot stays structured English and non-PII even when UI is Korean
  await copyBtn.trigger('click');
  assert.match(copiedPayload, /Connection: reconnecting/);
  assert.match(copiedPayload, /Voice: on/);
  assert.match(copiedPayload, /Mic permission: granted/);
  assert.match(copiedPayload, /Graphics: high \(bloom: off\)/);
  assert.match(copiedPayload, /WebGL 2: yes/);
  assert.match(copiedPayload, /Locale: ko/);

  // Unrecognized enums fall back to sanitized raw strings (never raw i18n keys)
  currentDiagnostics = {
    roomId: 'custom-room',
    connectionState: 'custom-link-state',
    voiceStatus: 'custom-voice',
    micPermission: 'custom-perm',
    graphicsTier: 'ultra-custom',
    bloom: true,
    webgl2: false,
    renderer: 'Custom GPU',
    viewport: '320x568 @1x',
    locale: 'es',
  };
  controller.refreshDiagnostics();
  assert.equal(byId.get('diagnostics-connection').textContent, 'custom-link-state');
  assert.equal(byId.get('diagnostics-voice').textContent, 'custom-voice');
  assert.equal(byId.get('diagnostics-mic-permission').textContent, 'custom-perm');
  assert.equal(byId.get('diagnostics-graphics').textContent, 'ultra-custom · 블룸 켜짐');
  assert.equal(byId.get('diagnostics-renderer').textContent, 'Custom GPU (WebGL 2 미지원)');
  assert.equal(byId.get('diagnostics-locale').textContent, 'es');

  // Omitted fields and null bloom/webgl2 render localized unknown without duplicate separators or trailing spaces
  currentDiagnostics = {};
  controller.refreshDiagnostics();
  assert.equal(byId.get('diagnostics-room').textContent, 'main');
  assert.equal(byId.get('diagnostics-connection').textContent, '알 수 없음');
  assert.equal(byId.get('diagnostics-voice').textContent, '알 수 없음');
  assert.equal(byId.get('diagnostics-mic-permission').textContent, '알 수 없음');
  assert.equal(byId.get('diagnostics-graphics').textContent, '알 수 없음');
  assert.equal(byId.get('diagnostics-renderer').textContent, '알 수 없음');
  assert.equal(byId.get('diagnostics-viewport').textContent, '알 수 없음');
  assert.equal(byId.get('diagnostics-locale').textContent, '알 수 없음');
});

test('diagnostics snapshot includes RTT, buildSupportIssueUrl validates schemes, and modal handles connection checks & support links', async () => {
  const { createControlsHelpModal } = await import('../src/controls-help-modal.js');
  const { buildSupportIssueUrl, formatDiagnosticsSnapshot, sanitizeDiagnosticsSnapshot } =
    await import('../src/diagnostics.js');

  // 1. RTT sanitization & formatting
  const sanitized = sanitizeDiagnosticsSnapshot({
    roomId: 'main',
    connectionState: 'connected',
    rttMs: 42.6,
    connectionQuality: 'GOOD',
  });
  assert.equal(sanitized.rttMs, 43);
  assert.equal(sanitized.connectionQuality, 'good');

  const invalidRtt = sanitizeDiagnosticsSnapshot({
    rttMs: -5,
    connectionQuality: 'excellent',
  });
  assert.equal(invalidRtt.rttMs, null);
  assert.equal(invalidRtt.connectionQuality, null);

  const formattedWithRtt = formatDiagnosticsSnapshot({
    roomId: 'main',
    connectionState: 'connected',
    rttMs: 42,
    connectionQuality: 'good',
    visitorName: 'SecretName',
  });
  assert.match(formattedWithRtt, /Latency: 42 ms \(good\)/);
  assert.doesNotMatch(formattedWithRtt, /SecretName/);

  const formattedNoRtt = formatDiagnosticsSnapshot({ roomId: 'main' });
  assert.match(formattedNoRtt, /Latency: unknown/);

  // 2. buildSupportIssueUrl builds prefilled HTTPS GitHub URL and rejects invalid/non-HTTP schemes
  const validIssueUrl = buildSupportIssueUrl({
    roomId: 'main',
    connectionState: 'startup',
    startupError: 'network',
    rttMs: 85,
    connectionQuality: 'good',
    visitorName: 'HiddenVisitor',
    inviteToken: 'tok_secret',
  });
  assert.ok(validIssueUrl, 'Expected valid default support URL');
  const parsed = new URL(validIssueUrl);
  assert.equal(parsed.protocol, 'https:');
  assert.match(parsed.searchParams.get('title') ?? '', /Startup issue \(network\)/);
  assert.match(parsed.searchParams.get('body') ?? '', /Latency: 85 ms \(good\)/);
  assert.match(parsed.searchParams.get('body') ?? '', /Startup error: network/);
  assert.doesNotMatch(parsed.searchParams.get('body') ?? '', /HiddenVisitor|tok_secret/);

  assert.equal(buildSupportIssueUrl({}, ''), null);
  assert.equal(buildSupportIssueUrl({}, '   '), null);
  assert.equal(buildSupportIssueUrl({}, 'not-a-url'), null);
  assert.equal(buildSupportIssueUrl({}, 'javascript:alert(1)'), null);
  assert.equal(buildSupportIssueUrl({}, 'data:text/html,hi'), null);
  assert.equal(buildSupportIssueUrl({}, 'mailto:support@example.com'), null);

  // 3. Modal wiring for #diagnostics-latency, #diagnostics-test-connection, and #diagnostics-support-link
  const byId = new Map();
  const makeNode = (id, extra = {}) => {
    const listeners = new Map();
    const attrs = new Map();
    const node = {
      id,
      hidden: false,
      disabled: false,
      tabIndex: 0,
      href: '',
      textContent: '',
      classList: {
        set: new Set(),
        toggle(cls, force) {
          if (force) this.set.add(cls);
          else this.set.delete(cls);
        },
      },
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      focus() {},
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      async trigger(type, event = {}) {
        for (const fn of listeners.get(type) ?? []) {
          await fn(event);
        }
      },
      ...extra,
    };
    byId.set(id, node);
    return node;
  };

  const modal = makeNode('controls-help-modal', { hidden: true });
  makeNode('controls-help-backdrop');
  makeNode('controls-help-close');
  makeNode('controls-tab-keyboard', { tabIndex: 0 });
  makeNode('controls-tab-touch', { tabIndex: -1 });
  makeNode('controls-tab-diagnostics', { tabIndex: -1 });
  makeNode('controls-panel-keyboard', { hidden: false });
  makeNode('controls-panel-touch', { hidden: true });
  makeNode('controls-panel-diagnostics', { hidden: true });
  makeNode('diagnostics-copy');
  const testConnBtn = makeNode('diagnostics-test-connection');
  const supportLink = makeNode('diagnostics-support-link', { hidden: true });
  const statusEl = makeNode('diagnostics-copy-status', { hidden: true });
  makeNode('diagnostics-reload');
  for (const id of [
    'diagnostics-room',
    'diagnostics-connection',
    'diagnostics-latency',
    'diagnostics-voice',
    'diagnostics-mic-permission',
    'diagnostics-graphics',
    'diagnostics-renderer',
    'diagnostics-viewport',
    'diagnostics-locale',
  ]) {
    makeNode(id);
  }

  let currentDiag = {
    roomId: 'main',
    connectionState: 'connected',
    rttMs: 55,
    connectionQuality: 'good',
    locale: 'en',
  };
  let nextCheckResult = { status: 'ok', rttMs: 55, quality: 'good' };
  const announcements = [];

  const controller = createControlsHelpModal({
    container: { append() {} },
    doc: { getElementById: (id) => byId.get(id) ?? null },
    isOpen: () => !modal.hidden,
    onClose: () => {},
    announcer: { announcePolite: (msg) => announcements.push(msg) },
    t: (key, params) => t(key, params, 'en'),
    getDiagnostics: () => currentDiag,
    runConnectionCheck: async () => nextCheckResult,
  });

  controller.open('diagnostics');
  assert.equal(byId.get('diagnostics-latency').textContent, '55 ms · Good');
  assert.equal(supportLink.hidden, false);
  assert.match(supportLink.href, /^https:\/\/github\.com\//);

  // Successful connection test
  currentDiag = { ...currentDiag, rttMs: 140, connectionQuality: 'fair' };
  nextCheckResult = { status: 'ok', rttMs: 140, quality: 'fair' };
  await testConnBtn.trigger('click');
  assert.equal(testConnBtn.disabled, false);
  assert.equal(byId.get('diagnostics-latency').textContent, '140 ms · Fair');
  assert.equal(statusEl.hidden, false);
  assert.match(statusEl.textContent, /140 ms \(Fair\)/);
  assert.ok(announcements.some((m) => m.includes('140 ms (Fair)')));

  // Timed-out connection test re-enables button cleanly
  nextCheckResult = { status: 'timeout', rttMs: null, quality: null };
  await testConnBtn.trigger('click');
  assert.equal(testConnBtn.disabled, false);
  assert.match(statusEl.textContent, /timed out/i);

  // Offline connection test re-enables button cleanly
  nextCheckResult = { status: 'offline', rttMs: null, quality: null };
  await testConnBtn.trigger('click');
  assert.equal(testConnBtn.disabled, false);
  assert.match(statusEl.textContent, /offline/i);

  // Invalid supportUrl keeps #diagnostics-support-link hidden
  const supportLinkHidden = makeNode('diagnostics-support-link', { hidden: true });
  const invalidUrlModal = createControlsHelpModal({
    container: { append() {} },
    doc: { getElementById: (id) => byId.get(id) ?? null },
    isOpen: () => !modal.hidden,
    onClose: () => {},
    t: (key, params) => t(key, params, 'en'),
    getDiagnostics: () => currentDiag,
    supportUrl: 'javascript:alert(1)',
  });
  invalidUrlModal.refreshDiagnostics();
  assert.equal(supportLinkHidden.hidden, true);
  assert.equal(supportLinkHidden.getAttribute('href'), null);
});

test('nav-pad registers touchModeToggle and chatToggle as triggers so pointerdown does not dismiss before click', () => {
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const navPadRegMatch = hudSessionSrc.match(
    /overlayManager\.register\('nav-pad',\s*\{([\s\S]*?)\n {2}\}\);/,
  );
  assert.ok(navPadRegMatch, 'Expected overlayManager.register("nav-pad") in src/hud-session.js');
  assert.match(
    navPadRegMatch[1],
    /triggers:\s*\[[^\]]*chatToggle[^\]]*\]/,
    'Expected nav-pad triggers to include chatToggle',
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('nav-pad',\s*touchModeToggle\)/,
    'Expected touchModeToggle to register as nav-pad trigger when touch controls mount',
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('nav-pad',\s*navPadToggle,\s*\{\s*primary:\s*true,\s*expanded:\s*true,\s*\}\)/,
    'Expected navPadToggle to register as nav-pad trigger when settings popover mounts',
  );

  const canvas = createMockElement('canvas', { id: 'world' });
  const navPad = createMockElement('section', { id: 'nav-pad' });
  navPad.hidden = true;
  const navPadToggle = createMockElement('button', { id: 'nav-pad-toggle', interactive: true });
  const touchModeToggle = createMockElement('button', {
    id: 'touch-mode-toggle',
    interactive: true,
  });
  const chatToggle = createMockElement('button', { id: 'chat-toggle', interactive: true });
  const otherButton = createMockElement('button', { id: 'mic-toggle', interactive: true });

  const doc = createMockDoc([
    canvas,
    navPad,
    navPadToggle,
    touchModeToggle,
    chatToggle,
    otherButton,
  ]);
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });

  manager.register('nav-pad', {
    element: navPad,
    trigger: navPadToggle,
    triggers: [navPadToggle, touchModeToggle, chatToggle],
    isOpen: () => !navPad.hidden,
    open: () => {
      navPad.hidden = false;
    },
    close: () => {
      navPad.hidden = true;
    },
  });

  manager.open('nav-pad');
  assert.equal(navPad.hidden, false);

  // Pointerdown on #chat-toggle or #touch-mode-toggle keeps nav-pad open until click runs
  assert.equal(manager.handlePointerDown({ target: chatToggle }), false);
  assert.equal(navPad.hidden, false);
  assert.equal(manager.handlePointerDown({ target: touchModeToggle }), false);
  assert.equal(navPad.hidden, false);
  assert.equal(manager.handlePointerDown({ target: navPadToggle }), false);
  assert.equal(navPad.hidden, false);

  // Pointerdown on an unrelated HUD button still closes nav-pad
  assert.equal(manager.handlePointerDown({ target: otherButton }), true);
  assert.equal(navPad.hidden, true);

  manager.destroy();
});

test('overlay manager auto-dismisses non-modal details popovers only on external focus targets without pulling focus back', async () => {
  const body = createMockElement('body');
  const canvas = createMockElement('canvas', { id: 'world' });
  const presenceMenu = createMockElement('details', { id: 'presence-menu' });
  const presenceSummary = presenceMenu.addChild(
    createMockElement('summary', { interactive: true }),
  );
  const rosterSearch = presenceMenu.addChild(
    createMockElement('input', { id: 'roster-search', interactive: true }),
  );
  const rosterBtn = presenceMenu.addChild(
    createMockElement('button', { id: 'roster-locate', interactive: true }),
  );
  const roomSwitcher = createMockElement('details', { id: 'hud-room-switcher' });
  const roomSummary = roomSwitcher.addChild(createMockElement('summary', { interactive: true }));
  const roomSlugInput = roomSwitcher.addChild(
    createMockElement('input', { id: 'hud-room-slug-input', interactive: true }),
  );
  const roomChip = roomSwitcher.addChild(createMockElement('button', { interactive: true }));
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const audioSlider = audioSettings.addChild(createMockElement('input', { interactive: true }));
  const wayfindingAction = createMockElement('button', {
    id: 'wayfinding-action',
    interactive: true,
  });

  const doc = {
    body,
    get activeElement() {
      return docState.activeElement;
    },
    contains(target) {
      return [body, canvas, presenceMenu, roomSwitcher, audioSettings, wayfindingAction].some(
        (root) => root.contains(target),
      );
    },
  };

  let focusWorldCount = 0;
  const closeReasons = [];
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
  });

  manager.register('presence', {
    element: presenceMenu,
    trigger: presenceSummary,
    isDetails: true,
    onClose: ({ reason }) => closeReasons.push(`presence:${reason}`),
  });
  manager.register('room-switcher', {
    element: roomSwitcher,
    trigger: roomSummary,
    isDetails: true,
    onClose: ({ reason }) => closeReasons.push(`room:${reason}`),
  });
  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
    onClose: ({ reason }) => closeReasons.push(`audio:${reason}`),
  });

  // 1. Focus moving inside #presence-menu keeps it open
  presenceMenu.open = true;
  presenceMenu.dispatchEvent('toggle');
  rosterSearch.focus();
  presenceMenu.dispatchEvent('focusout', { target: rosterSearch, relatedTarget: rosterBtn });
  assert.equal(presenceMenu.open, true);
  assert.deepEqual(closeReasons, []);

  // 2. Null or non-DOM-node relatedTarget keeps all three popovers open even when activeElement falls back to body or null
  for (const { el, target } of [
    { el: roomSwitcher, target: roomSlugInput },
    { el: presenceMenu, target: rosterSearch },
    { el: audioSettings, target: audioSlider },
  ]) {
    el.open = true;
    el.dispatchEvent('toggle');
    closeReasons.length = 0;
    target.focus();

    // activeElement falls back to document.body (e.g. clicking static label/button on Safari/Firefox)
    docState.activeElement = body;
    el.dispatchEvent('focusout', { target, relatedTarget: null });
    await Promise.resolve();
    assert.equal(el.open, true);

    // activeElement falls back to null
    docState.activeElement = null;
    el.dispatchEvent('focusout', { target, relatedTarget: null });
    await Promise.resolve();
    assert.equal(el.open, true);

    // non-DOM-node relatedTarget is also ignored
    el.dispatchEvent('focusout', { target, relatedTarget: {} });
    await Promise.resolve();
    assert.equal(el.open, true);
    assert.deepEqual(closeReasons, []);
  }

  // 3. Tabbing out to an external focusable control closes all three popovers with reason focusout and restoreFocus: false
  manager.closeAll();
  closeReasons.length = 0;
  for (const { el, summary, target, expectedReason } of [
    {
      el: presenceMenu,
      summary: presenceSummary,
      target: rosterBtn,
      expectedReason: 'presence:focusout',
    },
    {
      el: roomSwitcher,
      summary: roomSummary,
      target: roomChip,
      expectedReason: 'room:focusout',
    },
    {
      el: audioSettings,
      summary: audioSummary,
      target: audioSlider,
      expectedReason: 'audio:focusout',
    },
  ]) {
    el.open = true;
    el.dispatchEvent('toggle');
    const prevSummaryFocus = summary.focusCalls;
    wayfindingAction.focus();
    el.dispatchEvent('focusout', { target, relatedTarget: wayfindingAction });
    assert.equal(el.open, false);
    assert.equal(docState.activeElement, wayfindingAction);
    assert.equal(summary.focusCalls, prevSummaryFocus);
    assert.equal(focusWorldCount, 0);
    assert.equal(closeReasons.at(-1), expectedReason);
  }
  assert.deepEqual(closeReasons, ['presence:focusout', 'room:focusout', 'audio:focusout']);

  // 4. Outside pointerdown events still dismiss all three popovers with existing focus restoration behavior
  for (const { el, target } of [
    { el: roomSwitcher, target: roomSlugInput },
    { el: presenceMenu, target: rosterSearch },
    { el: audioSettings, target: audioSlider },
  ]) {
    el.open = true;
    el.dispatchEvent('toggle');
    target.focus();
    const prevFocusWorld = focusWorldCount;
    assert.equal(manager.handlePointerDown({ target: canvas }), true);
    assert.equal(el.open, false);
    assert.equal(focusWorldCount, prevFocusWorld + 1);
    assert.equal(docState.activeElement, canvas);

    // Outside pointerdown on an interactive control closes without pulling focus to canvas
    el.open = true;
    el.dispatchEvent('toggle');
    wayfindingAction.focus();
    const prevFocusWorldInteractive = focusWorldCount;
    assert.equal(manager.handlePointerDown({ target: wayfindingAction }), true);
    assert.equal(el.open, false);
    assert.equal(focusWorldCount, prevFocusWorldInteractive);
    assert.equal(docState.activeElement, wayfindingAction);
  }

  // 5. Pressing Escape still closes all three popovers and restores focus to their <summary>
  for (const { el, summary, target } of [
    { el: roomSwitcher, summary: roomSummary, target: roomChip },
    { el: presenceMenu, summary: presenceSummary, target: rosterBtn },
    { el: audioSettings, summary: audioSummary, target: audioSlider },
  ]) {
    el.open = true;
    el.dispatchEvent('toggle');
    target.focus();
    assert.equal(manager.handleEscape(), true);
    assert.equal(el.open, false);
    assert.equal(docState.activeElement, summary);
  }

  manager.destroy();
});

test('overlay manager keeps details popover open when a pointer click inside releases focus to the world canvas', async () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSettingsSummary = audioSettings.addChild(
    createMockElement('summary', { interactive: true }),
  );
  const cameraToggle = audioSettings.addChild(
    createMockElement('button', { id: 'settings-camera-toggle', interactive: true }),
  );
  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    contains(target) {
      return [canvas, audioSettings].some((root) => root.contains(target));
    },
  };
  const closeReasons = [];
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });
  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSettingsSummary,
    isDetails: true,
    onClose: ({ reason }) => closeReasons.push(`audio:${reason}`),
  });

  // 1. Pointer click on a toggle inside Settings releases focus to #world; the popover must stay open
  audioSettings.open = true;
  audioSettings.dispatchEvent('toggle');
  cameraToggle.focus();
  audioSettings.dispatchEvent('click', { target: cameraToggle, detail: 1 });
  canvas.focus();
  audioSettings.dispatchEvent('focusout', { target: cameraToggle, relatedTarget: canvas });
  assert.equal(audioSettings.open, true);
  assert.deepEqual(closeReasons, []);

  // 2. After the pointer click settles, keyboard focusout to #world still dismisses the popover
  await new Promise((resolve) => setTimeout(resolve, 0));
  cameraToggle.focus();
  canvas.focus();
  audioSettings.dispatchEvent('focusout', { target: cameraToggle, relatedTarget: canvas });
  assert.equal(audioSettings.open, false);
  assert.deepEqual(closeReasons, ['audio:focusout']);

  manager.destroy();
});

test('arrival marks #world inert on initial load and toggles arrival background inert across world entry and returnToLanding', () => {
  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const controlsHelpSrc = readFileSync(
    new URL('../src/controls-help-modal.js', import.meta.url),
    'utf8',
  );

  const worldTag = indexHtml.match(/<canvas\b[^>]*id="world"[^>]*>/);
  assert.ok(worldTag, 'expected <canvas id="world"> in index.html');
  assert.match(worldTag[0], /\binert\b/, '<canvas id="world"> must start inert behind #arrival');

  assert.match(
    hudSessionSrc,
    /const arrivalBackgroundInert = createBackgroundInertController\(arrival,/,
  );
  assert.match(
    hudSessionSrc,
    /arrival\.hidden = true;\s*arrivalBackgroundInert\.setActive\(false\);/,
  );
  assert.match(
    hudSessionSrc,
    /arrival\.hidden = false;\s*arrivalBackgroundInert\.setActive\(true\);/,
  );
  assert.match(controlsHelpSrc, /createModalDialogShell\(\{\s*modal\b/);
});

test('createPresenceAlertQueue coalesces rapid events, cancels transient join/leave pairs, enforces chime cooldown, and resets cleanly', () => {
  let currentTime = 10_000;
  let nextTimerId = 1;
  const timers = new Map();
  const flushes = [];

  const queue = createPresenceAlertQueue({
    batchWindowMs: 1200,
    chimeCooldownMs: 3000,
    now: () => currentTime,
    setTimer(fn, delay) {
      const id = nextTimerId++;
      timers.set(id, { fn, delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    onFlush(batch) {
      flushes.push(batch);
    },
  });

  // Invalid inputs are ignored without scheduling a timer.
  assert.equal(queue.enqueue('invalid', { id: 'p1', name: 'Alice' }), false);
  assert.equal(queue.enqueue('join', { id: '', name: 'Alice' }), false);
  assert.equal(queue.enqueue('join', { id: 'p1', name: '   ' }), false);
  assert.equal(timers.size, 0);
  assert.equal(queue.hasPending(), false);

  // Rapid joins within the 1200ms window coalesce into a single batch with one timer.
  assert.equal(queue.enqueue('join', { id: 'p1', name: 'Alice' }), true);
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0].delay, 1200);
  assert.equal(queue.enqueue('join', { id: 'p2', name: 'Bob' }), true);
  assert.equal(timers.size, 1);
  assert.equal(queue.hasPending(), true);

  // Trigger batch flush at t = 11_200.
  currentTime += 1200;
  const [firstTimer] = timers.values();
  timers.clear();
  firstTimer.fn();

  assert.equal(flushes.length, 1);
  assert.deepEqual(flushes[0], {
    joined: [
      { id: 'p1', name: 'Alice' },
      { id: 'p2', name: 'Bob' },
    ],
    left: [],
    chimeKind: 'join',
    shouldChime: true,
  });
  assert.equal(queue.hasPending(), false);

  // Joining and leaving within the same batch window cancels out and clears the timer.
  assert.equal(queue.enqueue('join', { id: 'p3', name: 'Clara' }), true);
  assert.equal(timers.size, 1);
  assert.equal(queue.enqueue('leave', { id: 'p3', name: 'Clara' }), true);
  assert.equal(timers.size, 0);
  assert.equal(queue.hasPending(), false);

  // Leaving and rejoining within the same batch window also cancels out.
  assert.equal(queue.enqueue('leave', { id: 'p1', name: 'Alice' }), true);
  assert.equal(timers.size, 1);
  assert.equal(queue.enqueue('join', { id: 'p1', name: 'Alice' }), true);
  assert.equal(timers.size, 0);
  assert.equal(queue.hasPending(), false);

  // A flush inside the 3000ms chime cooldown suppresses the chime.
  currentTime += 1500;
  queue.enqueue('leave', { id: 'p2', name: 'Bob' });
  const [secondTimer] = timers.values();
  timers.clear();
  secondTimer.fn();

  assert.equal(flushes.length, 2);
  assert.deepEqual(flushes[1], {
    joined: [],
    left: [{ id: 'p2', name: 'Bob' }],
    chimeKind: 'leave',
    shouldChime: false,
  });

  // After the 3000ms cooldown elapses, the next flush chimes again.
  currentTime += 1600;
  queue.enqueue('join', { id: 'p4', name: 'Diego' });
  queue.enqueue('leave', { id: 'p1', name: 'Alice' });
  const [thirdTimer] = timers.values();
  timers.clear();
  thirdTimer.fn();

  assert.equal(flushes.length, 3);
  assert.deepEqual(flushes[2], {
    joined: [{ id: 'p4', name: 'Diego' }],
    left: [{ id: 'p1', name: 'Alice' }],
    chimeKind: 'join',
    shouldChime: true,
  });

  // reset() drops pending timers, clears queued events, and resets cooldown.
  queue.enqueue('join', { id: 'p5', name: 'Elena' });
  assert.equal(timers.size, 1);
  assert.equal(queue.hasPending(), true);
  queue.reset();
  assert.equal(timers.size, 0);
  assert.equal(queue.hasPending(), false);
  assert.equal(queue.flush(), null);
});

test('hud-session wires presenceAlertQueue with quietMode, photoMode, blockedPeers, DM status, and toast-priority guards', () => {
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(hudSessionSrc, /const presenceAlertQueue = createPresenceAlertQueue\(/);
  assert.match(hudSessionSrc, /presenceAlertQueue\.enqueue\('join'/);
  assert.match(hudSessionSrc, /presenceAlertQueue\.enqueue\('leave'/);
  assert.match(hudSessionSrc, /cocoAudio\.playPresenceAlert\(/);
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(
    mainSrc,
    /playPresenceAlert\(kind\) \{\s*return engine \? engine\.playPresenceAlert\(kind\) : false;/,
    'expected the lazy cocoAudio facade in src/main.js to forward playPresenceAlert',
  );
  assert.match(
    mainSrc,
    /playNpcTalkChime\(soundKind, pan = 0, gainScale = 1\) \{\s*return engine\?\.playNpcTalkChime\(soundKind, pan, gainScale\);/,
    'expected the lazy cocoAudio facade in src/main.js to forward playNpcTalkChime',
  );
  assert.match(
    mainSrc,
    /playAlebrijeSwoop\(pan = 0, archetype = null, gainScale = 1\) \{\s*return engine\?\.playAlebrijeSwoop\(pan, archetype, gainScale\);/,
    'expected the lazy cocoAudio facade in src/main.js to forward playAlebrijeSwoop',
  );
  assert.match(
    mainSrc,
    /onNpcPhrase\(fn\) \{[\s\S]*?engine\?\.onNpcPhrase\(fn\);/,
    'expected the lazy cocoAudio facade in src/main.js to forward onNpcPhrase',
  );
  assert.match(hudSessionSrc, /cocoAudio\.playNpcTalkChime\(soundKind,\s*pan\);/);
  assert.match(hudSessionSrc, /cocoAudio\.onNpcPhrase\?\.\(/);
  assert.match(hudSessionSrc, /durationMs:\s*3600/);
  assert.match(
    hudSessionSrc,
    /if \((?:eventToast && )?!eventToast\.hidden && !presenceToastActive\)/,
  );
  const resetMatches = hudSessionSrc.match(/presenceAlertQueue\.reset\(\)/g) ?? [];
  assert.ok(
    resetMatches.length >= 2,
    'expected presenceAlertQueue.reset() in both arrive() and returnToLanding()',
  );
});

test('overlay manager supports triggerSelector exclusion, mutual exclusion, Escape order, and focus restoration for visitor-action-card', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const roomSwitcher = createMockElement('details', { id: 'room-switcher' });
  const roomSummary = roomSwitcher.addChild(createMockElement('summary', { interactive: true }));
  const mapModal = createMockElement('div', { id: 'district-map-modal' });
  mapModal.hidden = true;
  const mapToggle = createMockElement('button', { id: 'map-toggle', interactive: true });
  const visitorCard = createMockElement('section', { id: 'visitor-action-card' });
  visitorCard.hidden = true;
  const visitorCardAction = visitorCard.addChild(
    createMockElement('button', { id: 'visitor-locate', interactive: true }),
  );
  const micButton = createMockElement('button', { id: 'mic-toggle', interactive: true });
  const baseMicClosest = micButton.closest;
  micButton.closest = (selector) => {
    if (selector === 'button.avatar-name[data-visitor-id]') return null;
    return baseMicClosest(selector);
  };

  const makeNameplate = (visitorId) => {
    const btn = createMockElement('button', { id: `np-${visitorId}`, interactive: true });
    btn.dataset = { visitorId };
    btn.closest = (selector) => {
      if (selector === 'button.avatar-name[data-visitor-id]' || selector.includes('button')) {
        return btn;
      }
      return null;
    };
    const labelSpan = btn.addChild(createMockElement('span'));
    labelSpan.closest = (selector) => btn.closest(selector);
    return { btn, labelSpan };
  };

  const alicePlate = makeNameplate('alice');
  const bobPlate = makeNameplate('bob');
  const docRoots = [
    canvas,
    roomSwitcher,
    mapModal,
    mapToggle,
    visitorCard,
    micButton,
    alicePlate.btn,
    bobPlate.btn,
  ];
  const doc = createMockDoc(docRoots);
  Object.defineProperty(doc, 'activeElement', {
    get: () => docState.activeElement,
    configurable: true,
  });

  let focusWorldCount = 0;
  const closeReasons = [];
  let activeVisitorId = null;

  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      canvas.focus();
    },
  });

  manager.register('room-switcher', {
    element: roomSwitcher,
    trigger: roomSummary,
    isDetails: true,
  });
  manager.register('district-map', {
    element: mapModal,
    trigger: mapToggle,
    pausesWorldRender: true,
    isOpen: () => !mapModal.hidden,
    open: () => {
      mapModal.hidden = false;
    },
    close: () => {
      mapModal.hidden = true;
    },
  });
  manager.register('visitor-action-card', {
    element: visitorCard,
    triggerSelector: 'button.avatar-name[data-visitor-id]',
    pausesWorldRender: false,
    isOpen: () => activeVisitorId !== null && !visitorCard.hidden,
    open: ({ id } = {}) => {
      activeVisitorId = id;
      visitorCard.hidden = false;
      visitorCardAction.focus();
    },
    close: ({ reason } = {}) => {
      closeReasons.push(reason);
      activeVisitorId = null;
      visitorCard.hidden = true;
    },
  });

  // 1. Opening visitor-action-card closes open <details> popover and does not pause world render.
  roomSwitcher.open = true;
  roomSwitcher.dispatchEvent('toggle');
  assert.equal(manager.getOpenId(), 'room-switcher');

  manager.open('visitor-action-card', { id: 'alice', opener: alicePlate.btn });
  assert.equal(roomSwitcher.open, false);
  assert.equal(manager.getOpenId(), 'visitor-action-card');
  assert.equal(manager.hasOpenOverlay(), true);
  assert.equal(manager.hasRenderPausingOverlay(), false);
  assert.equal(docState.activeElement, visitorCardAction);

  // 2. Clicking a visitor nameplate (or its child span) is excluded from outside-pointer dismissal.
  assert.equal(manager.handlePointerDown({ target: alicePlate.btn }), false);
  assert.equal(manager.handlePointerDown({ target: alicePlate.labelSpan }), false);
  assert.equal(manager.handlePointerDown({ target: bobPlate.btn }), false);
  assert.equal(manager.getOpenId(), 'visitor-action-card');

  // Switching to Bob updates the opener and keeps the card open.
  manager.open('visitor-action-card', { id: 'bob', opener: bobPlate.btn });
  assert.equal(activeVisitorId, 'bob');
  assert.equal(manager.getOpenId(), 'visitor-action-card');

  // 3. Opening district-map closes visitor-action-card via mutual exclusion without stealing focus,
  //    and Escape closes district-map on the first press.
  const worldFocusBeforeMap = focusWorldCount;
  manager.open('district-map', { opener: mapToggle });
  assert.equal(visitorCard.hidden, true);
  assert.equal(activeVisitorId, null);
  assert.equal(closeReasons.at(-1), 'mutual-exclusion');
  assert.equal(focusWorldCount, worldFocusBeforeMap);
  assert.equal(manager.getOpenId(), 'district-map');
  assert.equal(manager.hasRenderPausingOverlay(), true);

  assert.equal(manager.handleEscape(), true);
  assert.equal(mapModal.hidden, true);
  assert.equal(manager.hasOpenOverlay(), false);
  assert.equal(docState.activeElement, mapToggle);

  // 4. Escape while visitor-action-card is open closes it and restores focus to the opener nameplate.
  manager.open('visitor-action-card', { id: 'bob', opener: bobPlate.btn });
  assert.equal(manager.handleEscape(), true);
  assert.equal(visitorCard.hidden, true);
  assert.equal(closeReasons.at(-1), 'keyboard');
  assert.equal(docState.activeElement, bobPlate.btn);

  // 5. Clicking outside on canvas dismisses visitor-action-card and restores focus to #world.
  manager.open('visitor-action-card', { id: 'alice', opener: alicePlate.btn });
  const worldFocusBeforeCanvasClick = focusWorldCount;
  assert.equal(manager.handlePointerDown({ target: canvas }), true);
  assert.equal(visitorCard.hidden, true);
  assert.equal(closeReasons.at(-1), 'pointer');
  assert.equal(focusWorldCount, worldFocusBeforeCanvasClick + 1);
  assert.equal(docState.activeElement, canvas);

  // 6. Clicking an outside interactive button dismisses visitor-action-card without stealing focus.
  manager.open('visitor-action-card', { id: 'alice', opener: alicePlate.btn });
  const worldFocusBeforeHudClick = focusWorldCount;
  assert.equal(manager.handlePointerDown({ target: micButton }), true);
  assert.equal(visitorCard.hidden, true);
  assert.equal(closeReasons.at(-1), 'pointer');
  assert.equal(focusWorldCount, worldFocusBeforeHudClick);

  // 7. Escape falls back to #world when the opener nameplate is no longer in the document.
  const detachedPlate = makeNameplate('carol');
  manager.open('visitor-action-card', { id: 'carol', opener: detachedPlate.btn });
  const worldFocusBeforeDetachedEsc = focusWorldCount;
  assert.equal(manager.handleEscape(), true);
  assert.equal(focusWorldCount, worldFocusBeforeDetachedEsc + 1);
  assert.equal(docState.activeElement, canvas);

  manager.destroy();
});

test('copyTextToClipboard restores connected focus after fallback copy and skips detached elements', async () => {
  const { copyTextToClipboard } = await import('../src/diagnostics.js');

  const events = [];
  const createProbeDoc = (activeElement, { execThrows = false } = {}) => {
    const doc = {
      activeElement,
      body: {
        append(node) {
          events.push(`append:${node.tag}`);
        },
      },
      createElement(tag) {
        const node = {
          tag,
          value: '',
          style: { cssText: '' },
          setAttribute() {},
          select() {
            events.push('select');
            doc.activeElement = node;
          },
          remove() {
            events.push('remove');
            if (doc.activeElement === node) doc.activeElement = doc.body;
          },
        };
        return node;
      },
      execCommand(cmd) {
        events.push(`exec:${cmd}`);
        if (execThrows) throw new Error('execCommand blocked');
        return true;
      },
    };
    return doc;
  };

  // 1. Connected trigger regains focus with preventScroll after probe removal
  const focusCalls = [];
  const connectedBtn = {
    isConnected: true,
    focus(opts) {
      events.push('restore-focus');
      focusCalls.push(opts);
    },
  };
  const doc1 = createProbeDoc(connectedBtn);
  const copied1 = await copyTextToClipboard('https://example.test/?landmark=plaza', {
    doc: doc1,
    nav: {
      clipboard: {
        writeText: async () => {
          throw new Error('denied');
        },
      },
    },
  });
  assert.equal(copied1, true);
  assert.deepEqual(events, ['append:textarea', 'select', 'exec:copy', 'remove', 'restore-focus']);
  assert.deepEqual(focusCalls, [{ preventScroll: true }]);

  // 2. Focus is still restored even if execCommand throws
  events.length = 0;
  focusCalls.length = 0;
  const doc2 = createProbeDoc(connectedBtn, { execThrows: true });
  const copied2 = await copyTextToClipboard('https://example.test/?landmark=plaza', {
    doc: doc2,
    nav: null,
  });
  assert.equal(copied2, false);
  assert.deepEqual(events, ['append:textarea', 'select', 'exec:copy', 'remove', 'restore-focus']);
  assert.deepEqual(focusCalls, [{ preventScroll: true }]);

  // 3. Detached trigger (isConnected === false) is not focused
  events.length = 0;
  let detachedFocused = false;
  const detachedBtn = {
    isConnected: false,
    focus() {
      detachedFocused = true;
    },
  };
  const doc3 = createProbeDoc(detachedBtn);
  const copied3 = await copyTextToClipboard('https://example.test/?landmark=plaza', {
    doc: doc3,
    nav: null,
  });
  assert.equal(copied3, true);
  assert.equal(detachedFocused, false);
  assert.deepEqual(events, ['append:textarea', 'select', 'exec:copy', 'remove']);

  // 4. main.js and hud-session share copyTextToClipboard via bridge and disable toast for inline modal copy
  const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.match(mainSrc, /copyTextToClipboard[\s\S]*?from '\.\/diagnostics\.js';/);
  assert.doesNotMatch(hudSessionSrc, /async function copyTextToClipboard\(/);
  assert.match(
    hudSessionSrc,
    /onCopyLandmarkLink:\s*\(target\)\s*=>\s*copyLandmarkLink\(target,\s*\{\s*showFeedbackToast:\s*false\s*\}\)/,
  );
});

test('overlay manager attachTrigger and syncExpandedState reconcile lazy disclosure triggers and ignore null or disconnected nodes', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const helpModal = createMockElement('div', { id: 'controls-help-modal' });
  helpModal.hidden = true;
  const onboardingHelpBtn = createMockElement('button', {
    id: 'onboarding-help-btn',
    interactive: true,
  });
  const controlsHelpToggle = audioSettings.addChild(
    createMockElement('button', { id: 'controls-help-toggle', interactive: true }),
  );
  const detachedToggle = createMockElement('button', {
    id: 'detached-help-toggle',
    interactive: true,
  });
  detachedToggle.isConnected = false;
  detachedToggle.setAttribute('aria-expanded', 'false');

  const navPad = createMockElement('section', { id: 'nav-pad' });
  navPad.hidden = true;
  const navPadToggle = audioSettings.addChild(
    createMockElement('button', { id: 'nav-pad-toggle', interactive: true }),
  );

  const doc = createMockDoc([canvas, audioSettings, helpModal, onboardingHelpBtn, navPad]);
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });

  const helpEntry = manager.register('controls-help', {
    element: helpModal,
    trigger: audioSummary,
    triggers: [audioSummary],
    expandedTriggers: [null, detachedToggle],
    isOpen: () => !helpModal.hidden,
    open: () => {
      helpModal.hidden = false;
    },
    close: () => {
      helpModal.hidden = true;
    },
  });

  const navPadEntry = manager.register('nav-pad', {
    element: navPad,
    trigger: null,
    triggers: [],
    fallbackTrigger: audioSummary,
    isOpen: () => !navPad.hidden,
    open: () => {
      navPad.hidden = false;
    },
    close: () => {
      navPad.hidden = true;
    },
  });

  // Invalid id / null trigger calls return false safely without throwing
  assert.equal(manager.attachTrigger('unknown-overlay', controlsHelpToggle), false);
  assert.equal(manager.attachTrigger('controls-help', null), false);
  assert.equal(manager.syncExpandedState('unknown-overlay', true), false);

  // Syncing with only disconnected triggers skips disconnected elements without throwing
  assert.equal(manager.open('controls-help'), true);
  assert.equal(detachedToggle.getAttribute('aria-expanded'), 'false');

  // Non-disclosure trigger (onboardingHelpBtn) registers for outside-click protection without aria-expanded
  assert.equal(manager.attachTrigger('controls-help', onboardingHelpBtn), true);
  assert.equal(onboardingHelpBtn.getAttribute('aria-expanded'), null);
  assert.equal(manager.handlePointerDown({ target: onboardingHelpBtn }), false);
  assert.equal(helpModal.hidden, false);

  // Lazy-mounting disclosure trigger while overlay is open reconciles aria-expanded to "true"
  assert.equal(
    manager.attachTrigger('controls-help', controlsHelpToggle, { expanded: true }),
    true,
  );
  assert.equal(controlsHelpToggle.getAttribute('aria-expanded'), 'true');
  assert.equal(audioSummary.getAttribute('aria-expanded'), null);

  // Attaching the same trigger twice does not duplicate entries
  assert.equal(
    manager.attachTrigger('controls-help', controlsHelpToggle, { expanded: true }),
    true,
  );
  assert.equal(helpEntry.triggers.filter((t) => t === controlsHelpToggle).length, 1);
  assert.equal(helpEntry.expandedTriggers.filter((t) => t === controlsHelpToggle).length, 1);

  // Closing updates disclosure trigger to "false" while leaving non-disclosure triggers untouched
  assert.equal(manager.close('controls-help', { reason: 'keyboard' }), true);
  assert.equal(controlsHelpToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(onboardingHelpBtn.getAttribute('aria-expanded'), null);
  assert.equal(audioSummary.getAttribute('aria-expanded'), null);

  // Explicit primary: true sets entry.trigger and reconciles closed state on mount
  assert.equal(
    manager.attachTrigger('nav-pad', navPadToggle, { primary: true, expanded: true }),
    true,
  );
  assert.equal(navPadEntry.trigger, navPadToggle);
  assert.equal(navPadToggle.getAttribute('aria-expanded'), 'false');

  manager.open('nav-pad');
  assert.equal(navPadToggle.getAttribute('aria-expanded'), 'true');
  manager.close('nav-pad', { reason: 'programmatic' });
  assert.equal(navPadToggle.getAttribute('aria-expanded'), 'false');

  manager.destroy();
});

test('overlay manager handles deferred controls-help open, load failure, and lazy toggle mount without throwing', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const audioSettings = createMockElement('details', { id: 'audio-settings' });
  const audioSummary = audioSettings.addChild(createMockElement('summary', { interactive: true }));
  const helpModal = createMockElement('div', { id: 'controls-help-modal' });
  helpModal.hidden = true;

  const doc = createMockDoc([canvas, audioSettings, helpModal]);
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });

  let pendingControlsHelpOpen = null;
  let controlsHelpLoaded = false;

  const isControlsHelpOpen = () =>
    Boolean((controlsHelpLoaded && !helpModal.hidden) || pendingControlsHelpOpen !== null);

  manager.register('audio-settings', {
    element: audioSettings,
    trigger: audioSummary,
    isDetails: true,
  });

  manager.register('controls-help', {
    element: helpModal,
    trigger: audioSummary,
    triggers: [audioSummary],
    isOpen: isControlsHelpOpen,
    open: ({ tab = 'keyboard' } = {}) => {
      if (controlsHelpLoaded) {
        helpModal.hidden = false;
        manager.syncExpandedState('controls-help', true);
      } else {
        pendingControlsHelpOpen = { tab };
        manager.syncExpandedState('controls-help', true);
      }
    },
    close: () => {
      pendingControlsHelpOpen = null;
      if (controlsHelpLoaded) helpModal.hidden = true;
      manager.syncExpandedState('controls-help', false);
    },
  });

  // 1. Open controls-help before #audio-settings mounts and simulate deferred chunk failure
  assert.equal(manager.open('controls-help', { opener: canvas }), true);
  assert.equal(isControlsHelpOpen(), true);

  // Simulate deferred loader onError: clears pending state and syncs without throwing
  pendingControlsHelpOpen = null;
  assert.equal(manager.syncExpandedState('controls-help', false), true);
  assert.equal(isControlsHelpOpen(), false);
  assert.equal(manager.hasOpenOverlay(), false);

  // 2. Retry after failure: open succeeds, Escape closes cleanly and restores focus to canvas
  assert.equal(manager.open('controls-help', { opener: canvas }), true);
  controlsHelpLoaded = true;
  pendingControlsHelpOpen = null;
  helpModal.hidden = false;
  manager.syncExpandedState('controls-help', true);
  assert.equal(isControlsHelpOpen(), true);

  assert.equal(manager.handleEscape(), true);
  assert.equal(isControlsHelpOpen(), false);
  assert.equal(docState.activeElement, canvas);

  // 3. Now #audio-settings mounts #controls-help-toggle lazily; aria-expanded reconciles to "false"
  const controlsHelpToggle = audioSettings.addChild(
    createMockElement('button', { id: 'controls-help-toggle', interactive: true }),
  );
  controlsHelpToggle.setAttribute('aria-expanded', 'true');
  assert.equal(
    manager.attachTrigger('controls-help', controlsHelpToggle, { expanded: true }),
    true,
  );
  assert.equal(controlsHelpToggle.getAttribute('aria-expanded'), 'false');

  // Verify hud-session.js uses centralized overlayManager helpers instead of direct toggle writes
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  assert.doesNotMatch(
    hudSessionSrc,
    /controlsHelpToggle\.setAttribute\('aria-expanded'/,
    'Expected controlsHelpToggle aria-expanded writes to go through overlayManager.syncExpandedState',
  );
  assert.doesNotMatch(
    hudSessionSrc,
    /navPadToggle\?\.setAttribute\('aria-expanded'/,
    'Expected navPadToggle aria-expanded writes to go through overlayManager.syncExpandedState',
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('controls-help',\s*controlsHelpToggle,\s*\{\s*expanded:\s*true\s*\}\)/,
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.attachTrigger\('controls-help',\s*onboardingHelpBtn\)/,
  );

  manager.destroy();
});

test('overlay manager closeAll isolates throwing overlay handlers and logs errors so other overlays stay operable', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const doc = createMockDoc([canvas]);
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });

  let brokenOpen = true;
  let healthyOpen = true;
  let targetOpen = false;

  manager.register('broken-overlay', {
    isOpen: () => brokenOpen,
    open: () => {
      brokenOpen = true;
    },
    close: () => {
      throw new TypeError('simulated close crash');
    },
  });
  manager.register('healthy-overlay', {
    isOpen: () => healthyOpen,
    open: () => {
      healthyOpen = true;
    },
    close: () => {
      healthyOpen = false;
    },
  });
  manager.register('target-overlay', {
    isOpen: () => targetOpen,
    open: () => {
      targetOpen = true;
    },
    close: () => {
      targetOpen = false;
    },
  });

  const loggedErrors = [];
  const origError = console.error;
  console.error = (...args) => {
    loggedErrors.push(args);
  };
  try {
    // Opening target-overlay triggers closeAll(); broken-overlay throws, but healthy-overlay still closes and target-overlay opens
    assert.equal(manager.open('target-overlay'), true);
    assert.equal(healthyOpen, false);
    assert.equal(targetOpen, true);
    assert.equal(loggedErrors.length, 1);
    assert.match(String(loggedErrors[0][0]), /broken-overlay/);
    assert.ok(loggedErrors[0][1] instanceof TypeError);
  } finally {
    console.error = origError;
  }

  manager.destroy();
});

test('syncLazyOverlayTriggers manages pre-mount omission, post-mount attachment, late-mounted triggers, and load-failure rollback', () => {
  const mapToggle = createMockElement('button', { id: 'map-toggle', interactive: true });
  const onboardingHelpBtn = createMockElement('button', {
    id: 'onboarding-help-btn',
    interactive: true,
  });
  const detachedBtn = createMockElement('button', { id: 'detached-btn', interactive: true });
  detachedBtn.isConnected = false;
  detachedBtn.setAttribute('aria-controls', 'stale-id');
  detachedBtn.setAttribute('aria-expanded', 'true');

  // Pre-mount: omits/removes aria-controls and sets aria-expanded while ignoring null/disconnected
  mapToggle.setAttribute('aria-controls', 'district-map-modal');
  syncLazyOverlayTriggers([mapToggle, null, undefined, detachedBtn], {
    controlsId: 'district-map-modal',
    mounted: false,
    expanded: false,
  });
  assert.equal(mapToggle.getAttribute('aria-controls'), null);
  assert.equal(mapToggle.getAttribute('aria-expanded'), 'false');
  assert.equal(detachedBtn.getAttribute('aria-controls'), 'stale-id');
  assert.equal(detachedBtn.getAttribute('aria-expanded'), 'true');

  // Opening before mount sets aria-expanded="true" without dangling aria-controls
  syncLazyOverlayTriggers([null, onboardingHelpBtn], {
    controlsId: 'controls-help-modal',
    mounted: false,
    expanded: true,
  });
  assert.equal(onboardingHelpBtn.getAttribute('aria-controls'), null);
  assert.equal(onboardingHelpBtn.getAttribute('aria-expanded'), 'true');

  // Load-failure rollback resets aria-expanded="false" and keeps aria-controls omitted
  syncLazyOverlayTriggers([null, onboardingHelpBtn], {
    controlsId: 'controls-help-modal',
    mounted: false,
    expanded: false,
  });
  assert.equal(onboardingHelpBtn.getAttribute('aria-controls'), null);
  assert.equal(onboardingHelpBtn.getAttribute('aria-expanded'), 'false');

  // Post-mount attachment attaches aria-controls and updates aria-expanded
  syncLazyOverlayTriggers([null, onboardingHelpBtn], {
    controlsId: 'controls-help-modal',
    mounted: true,
    expanded: true,
  });
  assert.equal(onboardingHelpBtn.getAttribute('aria-controls'), 'controls-help-modal');
  assert.equal(onboardingHelpBtn.getAttribute('aria-expanded'), 'true');

  // Late-mounted trigger inherits mounted aria-controls and current expanded state
  const controlsHelpToggle = createMockElement('button', {
    id: 'controls-help-toggle',
    interactive: true,
  });
  syncLazyOverlayTriggers([controlsHelpToggle, onboardingHelpBtn], {
    controlsId: 'controls-help-modal',
    mounted: true,
    expanded: true,
  });
  assert.equal(controlsHelpToggle.getAttribute('aria-controls'), 'controls-help-modal');
  assert.equal(controlsHelpToggle.getAttribute('aria-expanded'), 'true');

  // Omitting expanded updates aria-controls without clobbering aria-expanded
  syncLazyOverlayTriggers([controlsHelpToggle], {
    controlsId: 'controls-help-modal',
    mounted: false,
  });
  assert.equal(controlsHelpToggle.getAttribute('aria-controls'), null);
  assert.equal(controlsHelpToggle.getAttribute('aria-expanded'), 'true');

  // Non-iterable triggers argument is a safe no-op
  assert.doesNotThrow(() => {
    syncLazyOverlayTriggers(null, { controlsId: 'nav-pad', mounted: true, expanded: false });
  });
});

test('triggerInteraction in src/hud-session.js records met residents from agent def.id and skips duplicate recording', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  const metNpcs = new Set();
  const discoveredSpots = new Set();
  const toasts = [];
  const chimes = [];
  const celebrations = [];
  let persistCalls = 0;
  let syncProgressCalls = 0;

  const npcAgent = {
    def: { id: 'resident-frida' },
    lineCursor: 0,
    x: 12,
    north: -4,
    floor: 0,
  };

  const sandbox = {
    self: { x: 10, north: -4, floor: 0, angle: 0 },
    activeAction: { type: 'npc', npc: npcAgent },
    place: 'Plaza of Memories',
    regionAt: () => ['Café Marigold'],
    discoveredSpots,
    metNpcs,
    npcs: new Array(69).fill(null),
    NPC_TALK_CELEBRATE: { guitar: 'petal_whirl' },
    world: {
      npcs: {
        talk(agent) {
          agent.lineCursor += 1;
          return {
            name: 'Barista Frida',
            role: 'Coffee Maker',
            sound: 'guitar',
            text: agent.lineCursor === 1 ? 'Welcome!' : 'Back for another cup?',
          };
        },
      },
      alebrijes: { hasNearby: () => false },
      celebrate: (...args) => celebrations.push(args),
    },
    cocoAudio: {
      playNpcTalkChime: (kind, pan) => chimes.push({ kind, pan }),
    },
    persistJournalProgress: () => {
      persistCalls += 1;
    },
    districtMap: {
      syncProgress: () => {
        syncProgressCalls += 1;
      },
    },
    t,
    showToast: (title, detail) => toasts.push({ title, detail }),
  };

  const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

  // First conversation with a live NPC agent (def.id only, no top-level id)
  triggerInteraction();
  assert.equal(metNpcs.has('resident-frida'), true);
  assert.equal(metNpcs.size, 1);
  assert.equal(persistCalls, 1);
  assert.equal(syncProgressCalls, 1);
  assert.equal(chimes.length, 1);
  assert.equal(chimes[0].kind, 'guitar');
  assert.equal(typeof chimes[0].pan, 'number');
  assert.ok(
    Number.isFinite(chimes[0].pan) && Math.abs(chimes[0].pan) <= 0.85,
    `expected bounded stereo pan, got ${chimes[0].pan}`,
  );
  assert.ok(chimes[0].pan > 0, 'NPC to the east at yaw=0 must pan right (> 0)');
  assert.equal(celebrations.length, 1);
  assert.deepEqual(toasts[0], {
    title: t('toast.npcMetTitle', {
      name: 'Barista Frida',
      role: 'Coffee Maker',
      count: 1,
      total: 69,
    }),
    detail: 'Welcome!',
  });

  // Second conversation skips duplicate recording and shows standard dialogue toast
  triggerInteraction();
  assert.equal(metNpcs.size, 1);
  assert.equal(persistCalls, 1);
  assert.equal(syncProgressCalls, 1);
  assert.equal(chimes.length, 2);
  assert.deepEqual(toasts[1], {
    title: 'Barista Frida (Coffee Maker)',
    detail: 'Back for another cup?',
  });

  // Fallback compatibility for flat mock NPC objects with top-level id
  sandbox.activeAction = {
    type: 'npc',
    npc: { id: 'flat-mock-npc', lineCursor: 0, x: 5, north: 5, floor: 0 },
  };
  triggerInteraction();
  assert.equal(metNpcs.has('flat-mock-npc'), true);
  assert.equal(metNpcs.size, 2);
  assert.equal(persistCalls, 2);
  assert.equal(syncProgressCalls, 2);

  // Malformed NPC without def.id or id does not record undefined or empty string
  sandbox.activeAction = {
    type: 'npc',
    npc: { def: { id: '' }, lineCursor: 0, x: 0, north: 0, floor: 0 },
  };
  triggerInteraction();
  sandbox.activeAction = {
    type: 'npc',
    npc: { lineCursor: 0, x: 0, north: 0, floor: 0 },
  };
  triggerInteraction();
  assert.equal(metNpcs.size, 2);
  assert.equal(metNpcs.has(undefined), false);
  assert.equal(metNpcs.has(''), false);
  assert.equal(persistCalls, 2);
  assert.equal(syncProgressCalls, 2);
});

test('triggerInteraction clears matching active NPC waypoint on both first-time and repeat talks without clearing unrelated waypoints', () => {
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const fnMatch = hudSrc.match(/function triggerInteraction\(\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected triggerInteraction in src/hud-session.js');

  const metNpcs = new Set();
  const discoveredSpots = new Set();
  let activeWaypoint = { kind: 'npc', id: 'resident-frida', title: 'Barista Frida' };
  let clearCalls = 0;

  const npcAgent = {
    def: { id: 'resident-frida' },
    lineCursor: 0,
    x: 12,
    north: -4,
    floor: 0,
  };

  const sandbox = {
    self: { x: 10, north: -4, floor: 0, angle: 0 },
    activeAction: { type: 'npc', npc: npcAgent },
    place: 'Plaza of Memories',
    regionAt: () => ['Café Marigold'],
    discoveredSpots,
    metNpcs,
    npcs: new Array(85).fill(null),
    NPC_TALK_CELEBRATE: { guitar: 'petal_whirl' },
    world: {
      npcs: {
        talk(agent) {
          agent.lineCursor += 1;
          return {
            name: 'Barista Frida',
            role: 'Coffee Maker',
            sound: 'guitar',
            text: agent.lineCursor === 1 ? 'Welcome!' : 'Good to see you again!',
          };
        },
      },
      alebrijes: { hasNearby: () => false },
      celebrate() {},
    },
    cocoAudio: { playNpcTalkChime() {} },
    persistJournalProgress() {},
    districtMap: {
      syncProgress() {},
      getWaypoint: () => activeWaypoint,
      clearWaypoint: () => {
        clearCalls += 1;
        activeWaypoint = null;
      },
    },
    t,
    showToast() {},
  };

  const triggerInteraction = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

  // First-time talk clears matching NPC waypoint
  triggerInteraction();
  assert.equal(metNpcs.has('resident-frida'), true);
  assert.equal(clearCalls, 1);
  assert.equal(activeWaypoint, null);

  // Repeat talk also clears matching NPC waypoint
  activeWaypoint = { kind: 'npc', id: 'resident-frida', title: 'Barista Frida' };
  triggerInteraction();
  assert.equal(clearCalls, 2);
  assert.equal(activeWaypoint, null);

  // Waypoint to a different NPC is preserved
  activeWaypoint = { kind: 'npc', id: 'resident-other', title: 'Other Resident' };
  triggerInteraction();
  assert.equal(clearCalls, 2);
  assert.equal(activeWaypoint?.id, 'resident-other');

  // Waypoint to a non-NPC entity with the same id is preserved
  activeWaypoint = { kind: 'spot', id: 'resident-frida', title: 'Spot' };
  triggerInteraction();
  assert.equal(clearCalls, 2);
  assert.equal(activeWaypoint?.kind, 'spot');
});

test('invite-share modal supports idempotent mount, scope toggle, QR updates, room notices, focus trap, clipboard fallback, and conditional navigator.share', async () => {
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('id="invite-share-modal"'));
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('role="dialog"'));
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('aria-modal="true"'));

  const makeModalHarness = ({
    nav,
    copyResult = true,
    locked = false,
    hasPasscode = false,
    isHost = false,
    buildUrl,
  } = {}) => {
    const mounted = new Map();
    const makeNode = (id = '') => {
      const listeners = new Map();
      const attrs = new Map();
      const classes = new Set();
      return {
        id,
        hidden: true,
        value: '',
        textContent: '',
        innerHTML: '',
        focused: false,
        selected: false,
        classList: {
          toggle: (name, force) => {
            if (force) classes.add(name);
            else classes.delete(name);
          },
          contains: (name) => classes.has(name),
        },
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => attrs.get(k) ?? null,
        addEventListener: (type, fn) => {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatch: async (type, event = {}) => {
          for (const fn of listeners.get(type) ?? []) {
            await fn(event);
          }
        },
        focus() {
          this.focused = true;
        },
        select() {
          this.selected = true;
        },
      };
    };

    const container = {
      appended: [],
      append(node) {
        this.appended.push(node);
        mounted.set(node.id, node);
      },
    };
    const fakeDoc = {
      getElementById: (id) => mounted.get(id) ?? null,
      createElement: () => ({
        set innerHTML(val) {
          const idMatch = val.match(/id="([^"]+)"/);
          const node = makeNode(idMatch ? idMatch[1] : '');
          this.content = { firstElementChild: node };
        },
      }),
    };

    const modalA = mountInviteShareModal(container, fakeDoc);
    const modalB = mountInviteShareModal(container, fakeDoc);
    assert.equal(modalA, modalB, 'mountInviteShareModal must be idempotent');
    assert.equal(container.appended.length, 1);

    for (const id of [
      'invite-share-backdrop',
      'invite-share-close',
      'invite-scope-spot',
      'invite-scope-room',
      'invite-scope-hint',
      'invite-access-notice',
      'invite-qr-frame',
      'invite-qr-caption',
      'invite-qr-fallback',
      'invite-qr-fallback-title',
      'invite-qr-fallback-hint',
      'invite-url-input',
      'invite-copy-btn',
      'invite-native-share-btn',
      'invite-share-status',
    ]) {
      mounted.set(id, makeNode(id));
    }

    const closedReasons = [];
    const copyCalls = [];
    const announcements = [];
    let trapWired = false;
    const state = { locked, hasPasscode, isHost, copyResult, buildUrl };

    const ctrl = createInviteShareModal({
      container,
      doc: fakeDoc,
      nav,
      isOpen: () => !modalA.hidden,
      onClose: (reason) => closedReasons.push(reason),
      wireFocusTrap: () => {
        trapWired = true;
      },
      getInviteContext: () => ({
        roomId: 'party-1',
        locked: state.locked,
        hasPasscode: state.hasPasscode,
        isHost: state.isHost,
        buildUrl: (includeLocation) =>
          state.buildUrl
            ? state.buildUrl(includeLocation)
            : includeLocation
              ? 'https://coco.example.com/?room=party-1&host=123e4567-e89b-12d3-a456-426614174000&x=1&z=2&floor=0&yaw=0'
              : 'https://coco.example.com/?room=party-1',
      }),
      onCopy: async (payload) => {
        copyCalls.push(payload);
        return { copied: state.copyResult, url: payload.url };
      },
      announcer: {
        announcePolite: (msg) => announcements.push(msg),
      },
      t,
    });

    return {
      ctrl,
      modal: modalA,
      mounted,
      closedReasons,
      copyCalls,
      announcements,
      trapWired,
      state,
    };
  };

  // 1. Without navigator.share: share button stays hidden, scope toggle updates URL & QR, copy works & fallback selects input
  const noShare = makeModalHarness({ nav: {}, locked: true, hasPasscode: true, isHost: true });
  assert.equal(noShare.trapWired, true, 'createInviteShareModal must wire focus trap');

  noShare.ctrl.open();
  assert.equal(noShare.modal.hidden, false);
  assert.equal(noShare.mounted.get('invite-native-share-btn').hidden, true);
  assert.equal(noShare.mounted.get('invite-scope-spot').getAttribute('aria-pressed'), 'true');
  assert.equal(noShare.mounted.get('invite-scope-room').getAttribute('aria-pressed'), 'false');
  assert.equal(noShare.mounted.get('invite-access-notice').hidden, false);
  assert.equal(
    noShare.mounted.get('invite-access-notice').textContent,
    t('invite.noticeLockedPasscode'),
  );
  const spotUrl = noShare.mounted.get('invite-url-input').value;
  const spotQr = noShare.mounted.get('invite-qr-frame').innerHTML;
  assert.ok(spotUrl.includes('host='), 'default spot scope must include location params');
  assert.ok(spotQr.startsWith('<svg '), 'QR frame must render inline SVG');
  assert.equal(noShare.mounted.get('invite-qr-frame').hidden, false);
  assert.equal(noShare.mounted.get('invite-qr-caption').hidden, false);
  assert.equal(noShare.mounted.get('invite-qr-fallback').hidden, true);

  // Switch to room entrance scope
  await noShare.mounted.get('invite-scope-room').dispatch('click');
  assert.equal(noShare.ctrl.getScope(), 'room');
  assert.equal(noShare.mounted.get('invite-scope-spot').getAttribute('aria-pressed'), 'false');
  assert.equal(noShare.mounted.get('invite-scope-room').getAttribute('aria-pressed'), 'true');
  const roomUrl = noShare.mounted.get('invite-url-input').value;
  const roomQr = noShare.mounted.get('invite-qr-frame').innerHTML;
  assert.equal(roomUrl, 'https://coco.example.com/?room=party-1');
  assert.notEqual(roomQr, spotQr, 'QR SVG must update when scope toggles');

  // Copy link succeeds and announces politely exactly once
  await noShare.mounted.get('invite-copy-btn').dispatch('click');
  assert.deepEqual(noShare.copyCalls[0], { includeLocation: false, url: roomUrl });
  assert.equal(noShare.mounted.get('invite-share-status').hidden, false);
  assert.equal(noShare.mounted.get('invite-share-status').textContent, t('invite.copiedStatus'));
  assert.deepEqual(noShare.announcements, [t('invite.copiedStatus')]);

  // Copy link failure falls back to focusing & selecting the read-only URL field
  noShare.state.copyResult = false;
  await noShare.mounted.get('invite-copy-btn').dispatch('click');
  assert.equal(noShare.mounted.get('invite-url-input').focused, true);
  assert.equal(noShare.mounted.get('invite-url-input').selected, true);
  assert.equal(
    noShare.mounted.get('invite-share-status').textContent,
    t('invite.copyFallbackStatus'),
  );

  // Close actions
  await noShare.mounted.get('invite-share-backdrop').dispatch('click');
  await noShare.mounted.get('invite-share-close').dispatch('click', { detail: 0 });
  assert.deepEqual(noShare.closedReasons, ['pointer', 'keyboard']);
  noShare.ctrl.close();
  assert.equal(noShare.modal.hidden, true);

  // 2. With navigator.share: share button is visible and ignores AbortError cleanly
  const shareCalls = [];
  let shareError = null;
  const withShare = makeModalHarness({
    nav: {
      share: async (data) => {
        shareCalls.push(data);
        if (shareError) throw shareError;
      },
    },
  });
  withShare.ctrl.open();
  assert.equal(withShare.mounted.get('invite-native-share-btn').hidden, false);
  assert.equal(withShare.mounted.get('invite-access-notice').hidden, true);

  // AbortError when user cancels share sheet must be silently ignored
  shareError = Object.assign(new Error('cancelled'), { name: 'AbortError' });
  await withShare.mounted.get('invite-native-share-btn').dispatch('click');
  assert.equal(shareCalls.length, 1);
  assert.equal(withShare.mounted.get('invite-share-status').hidden, true);

  // Successful native share updates status
  shareError = null;
  await withShare.mounted.get('invite-native-share-btn').dispatch('click');
  assert.equal(shareCalls.length, 2);
  assert.equal(withShare.mounted.get('invite-share-status').hidden, false);
  assert.equal(withShare.mounted.get('invite-share-status').textContent, t('invite.sharedStatus'));

  // 3. Role-aware notices (non-host vs host) and live refresh on room_settings changes
  const guestModal = makeModalHarness({
    nav: {},
    locked: true,
    hasPasscode: false,
    isHost: false,
  });
  guestModal.ctrl.open();
  assert.equal(guestModal.mounted.get('invite-access-notice').hidden, false);
  assert.equal(
    guestModal.mounted.get('invite-access-notice').textContent,
    t('invite.noticeLockedGuest'),
  );

  // Adding a passcode while still a non-host updates live on refresh()
  guestModal.state.hasPasscode = true;
  guestModal.ctrl.refresh();
  assert.equal(
    guestModal.mounted.get('invite-access-notice').textContent,
    t('invite.noticeLockedPasscodeGuest'),
  );

  // Becoming host while modal stays open switches to host copy on refresh()
  guestModal.state.isHost = true;
  guestModal.ctrl.refresh();
  assert.equal(
    guestModal.mounted.get('invite-access-notice').textContent,
    t('invite.noticeLockedPasscode'),
  );

  // Unlocking the room clears the lock part immediately on refresh()
  guestModal.state.locked = false;
  guestModal.ctrl.refresh();
  assert.equal(
    guestModal.mounted.get('invite-access-notice').textContent,
    t('invite.noticePasscode'),
  );

  // Removing passcode hides the notice completely on refresh()
  guestModal.state.hasPasscode = false;
  guestModal.ctrl.refresh();
  assert.equal(guestModal.mounted.get('invite-access-notice').hidden, true);
  assert.equal(guestModal.mounted.get('invite-access-notice').textContent, '');

  // 4. Inline QR fallback on empty URL and >367-byte URL (RangeError), recovering on valid URL
  let currentMode = 'empty';
  const qrFallbackModal = makeModalHarness({
    nav: {},
    buildUrl: (includeLocation) => {
      if (currentMode === 'empty') return '';
      if (currentMode === 'overflow' && includeLocation) {
        return `https://coco.example.com/?room=${'a'.repeat(400)}`;
      }
      return 'https://coco.example.com/?room=party-1';
    },
  });
  qrFallbackModal.ctrl.open();
  assert.equal(qrFallbackModal.mounted.get('invite-qr-frame').hidden, true);
  assert.equal(qrFallbackModal.mounted.get('invite-qr-frame').innerHTML, '');
  assert.equal(qrFallbackModal.mounted.get('invite-qr-caption').hidden, true);
  assert.equal(qrFallbackModal.mounted.get('invite-qr-fallback').hidden, false);
  assert.equal(
    qrFallbackModal.mounted.get('invite-qr-fallback-title').textContent,
    t('invite.qrUnavailableTitle'),
  );
  assert.equal(
    qrFallbackModal.mounted.get('invite-qr-fallback-hint').textContent,
    t('invite.qrUnavailableHint'),
  );

  // >367-byte URL triggers RangeError in renderQrSvg and keeps inline fallback visible
  currentMode = 'overflow';
  qrFallbackModal.ctrl.refresh();
  assert.equal(qrFallbackModal.mounted.get('invite-qr-frame').hidden, true);
  assert.equal(qrFallbackModal.mounted.get('invite-qr-frame').innerHTML, '');
  assert.equal(qrFallbackModal.mounted.get('invite-qr-caption').hidden, true);
  assert.equal(qrFallbackModal.mounted.get('invite-qr-fallback').hidden, false);

  // Switching to room scope produces a short valid URL and restores QR + caption
  await qrFallbackModal.mounted.get('invite-scope-room').dispatch('click');
  assert.equal(qrFallbackModal.mounted.get('invite-qr-frame').hidden, false);
  assert.ok(qrFallbackModal.mounted.get('invite-qr-frame').innerHTML.startsWith('<svg '));
  assert.equal(qrFallbackModal.mounted.get('invite-qr-caption').hidden, false);
  assert.equal(qrFallbackModal.mounted.get('invite-qr-fallback').hidden, true);
});

test('hud-shell and hud-session wire invite-share dialog trigger, lazy overlay, role-aware context, live refresh, and silent modal copy', async () => {
  const hudShellSrc = readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
  const hudSessionSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  assert.match(
    hudShellSrc,
    /<button id="hud-invite-btn"[^>]*aria-haspopup="dialog"[^>]*data-i18n-aria-label="hud\.inviteAria"/,
    '#hud-invite-btn must declare aria-haspopup="dialog" while preserving hud.inviteAria binding',
  );
  assert.match(
    hudSessionSrc,
    /function registerLazyModalOverlay\([\s\S]*?overlayManager\.register\(id,/,
    'src/hud-session.js must register lazy modal overlays via registerLazyModalOverlay',
  );
  assert.match(
    hudSessionSrc,
    /const inviteShareModal = registerLazyModalOverlay\(\{\s*id:\s*'invite-share',/,
    'src/hud-session.js must register invite-share overlay via registerLazyModalOverlay',
  );
  assert.match(
    hudSessionSrc,
    /import\('\.\/invite-share-modal\.css'\)[\s\S]*?import\('\.\/invite-share-modal\.js'\)/,
    'src/hud-session.js must lazy-load invite-share-modal CSS and JS via dynamic import()',
  );
  assert.match(
    hudSessionSrc,
    /getInviteContext:\s*\(\)\s*=>\s*\(\{[\s\S]*?isHost:\s*Boolean\(roomSettings\.isHost\),/,
    'getInviteContext must pass isHost from roomSettings.isHost',
  );
  assert.match(
    hudSessionSrc,
    /onCopy:\s*\(\{\s*includeLocation\s*\}\)\s*=>\s*copyInviteLink\(\{\s*includeLocation,\s*showFeedbackToast:\s*false\s*\}\)/,
    'inviteShareModal onCopy must disable showFeedbackToast to avoid hidden toasts and duplicate announcements',
  );
  assert.match(
    hudSessionSrc,
    /case 'room_settings':\s*\{[\s\S]*?if \(inviteShareModal\.isOpen\(\)\)\s*\{\s*inviteShareModal\.getInstance\(\)\?\.refresh\?\.\(\);\s*\}/,
    'room_settings handler must live-refresh an open inviteShareModal',
  );
  assert.match(
    hudSessionSrc,
    /function registerLazyModalOverlay\([\s\S]*?if \(getLocale\(\) !== 'en'\)\s*\{\s*applyStaticLocale\(instance\.modal\);\s*\}/,
    'registerLazyModalOverlay() must localize lazy modals on first mount when locale is not en',
  );
  assert.match(
    hudSessionSrc,
    /overlayManager\.open\('invite-share',\s*\{\s*opener\s*\}\)/,
    'invite buttons must open the invite-share overlay',
  );

  // Verify copyInviteLink behavior directly: silent when showFeedbackToast=false, role-aware toast when true
  const copyInviteMatch = hudSessionSrc.match(/async function copyInviteLink\([\s\S]*?\n {2}\}/);
  assert.ok(copyInviteMatch, 'expected copyInviteLink function in src/hud-session.js');
  const toasts = [];
  const roomSettings = { locked: true, hasPasscode: false, isHost: false };
  const copyInviteLink = vm.runInNewContext(`(${copyInviteMatch[0]})`, {
    buildCurrentInviteUrl: ({ includeLocation }) =>
      includeLocation
        ? 'https://coco.example.com/?room=party-1&x=1'
        : 'https://coco.example.com/?room=party-1',
    copyTextToClipboard: async () => true,
    roomSettings,
    t,
    showToast: (title, detail) => toasts.push({ title, detail }),
  });

  // Modal copy suppresses toast completely
  const silentRes = await copyInviteLink({ includeLocation: true, showFeedbackToast: false });
  assert.equal(silentRes.copied, true);
  assert.equal(toasts.length, 0, 'showFeedbackToast: false must not invoke showToast');

  // External caller defaults to showFeedbackToast: true with non-host lock note
  await copyInviteLink({ includeLocation: true });
  assert.equal(toasts.length, 1);
  assert.ok(
    toasts[0].detail.includes(t('toast.inviteCopiedLockedGuestNote')),
    'non-host copyInviteLink toast must use guest lock note',
  );

  // Host caller gets host lock+passcode note
  roomSettings.isHost = true;
  roomSettings.hasPasscode = true;
  await copyInviteLink({ includeLocation: false });
  assert.equal(toasts.length, 2);
  assert.ok(
    toasts[1].detail.includes(t('toast.inviteCopiedLockedPasscodeNote')),
    'host copyInviteLink toast must use host lock+passcode note',
  );

  // Non-host lock notices in EN and KO ask the host to unlock rather than instructing the visitor
  for (const locale of ['en', 'ko']) {
    const lockedGuest = t('invite.noticeLockedGuest', {}, locale);
    const lockedPasscodeGuest = t('invite.noticeLockedPasscodeGuest', {}, locale);
    const toastLockedGuest = t('toast.inviteCopiedLockedGuestNote', {}, locale);
    const toastLockedPasscodeGuest = t('toast.inviteCopiedLockedPasscodeGuestNote', {}, locale);
    if (locale === 'en') {
      assert.match(lockedGuest, /host/i);
      assert.match(lockedPasscodeGuest, /host/i);
      assert.match(toastLockedGuest, /host/i);
      assert.match(toastLockedPasscodeGuest, /host/i);
    } else {
      assert.match(lockedGuest, /호스트/);
      assert.match(lockedPasscodeGuest, /호스트/);
      assert.match(toastLockedGuest, /호스트/);
      assert.match(toastLockedPasscodeGuest, /호스트/);
    }
  }

  assert.match(
    hudSessionSrc,
    /getInviteContext:\s*\(\)\s*=>\s*\(\{[\s\S]*?topic:\s*typeof roomSettings\.topic === 'string' \? roomSettings\.topic : ''/,
    'getInviteContext must pass roomSettings.topic to createInviteShareModal',
  );
});

test('invite-share modal supports schedule topic prefill, scope-synced .ics download, Google Calendar link, passcode note, and invalid-date fallback', async () => {
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('id="invite-schedule-section"'));
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('id="invite-schedule-title"'));
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('id="invite-schedule-start"'));
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('id="invite-schedule-duration"'));
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('id="invite-download-ics-btn"'));
  assert.ok(INVITE_SHARE_MODAL_HTML.includes('id="invite-google-calendar-btn"'));

  const mounted = new Map();
  const createdAnchors = [];
  const makeNode = (id = '') => {
    const listeners = new Map();
    const attrs = new Map();
    const classes = new Set();
    return {
      id,
      hidden: true,
      value: '',
      textContent: '',
      innerHTML: '',
      clicked: false,
      removed: false,
      classList: {
        toggle: (name, force) => {
          if (force) classes.add(name);
          else classes.delete(name);
        },
        contains: (name) => classes.has(name),
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (type, fn) => {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatch: async (type, event = {}) => {
        for (const fn of listeners.get(type) ?? []) {
          await fn(event);
        }
      },
      click() {
        this.clicked = true;
      },
      remove() {
        this.removed = true;
      },
      focus() {},
      select() {},
    };
  };

  const appendedToBody = [];
  const container = {
    append(node) {
      mounted.set(node.id, node);
    },
  };
  const fakeDoc = {
    body: {
      append(node) {
        appendedToBody.push(node);
      },
    },
    getElementById: (id) => mounted.get(id) ?? null,
    createElement: (tag) => {
      if (tag === 'a') {
        const anchor = makeNode('download-anchor');
        createdAnchors.push(anchor);
        return anchor;
      }
      return {
        set innerHTML(val) {
          const idMatch = val.match(/id="([^"]+)"/);
          const node = makeNode(idMatch ? idMatch[1] : '');
          this.content = { firstElementChild: node };
        },
      };
    },
  };

  for (const id of [
    'invite-share-backdrop',
    'invite-share-close',
    'invite-scope-spot',
    'invite-scope-room',
    'invite-scope-hint',
    'invite-access-notice',
    'invite-qr-frame',
    'invite-url-input',
    'invite-copy-btn',
    'invite-native-share-btn',
    'invite-schedule-title',
    'invite-schedule-start',
    'invite-schedule-duration',
    'invite-download-ics-btn',
    'invite-google-calendar-btn',
    'invite-share-status',
  ]) {
    mounted.set(id, makeNode(id));
  }

  const createdBlobs = [];
  const revokedUrls = [];
  const openedWindows = [];
  const fixedNow = new Date('2026-12-28T14:10:00.000Z');
  const state = {
    topic: 'Weekly Design Critique',
    hasPasscode: true,
  };

  const ctrl = createInviteShareModal({
    container,
    doc: fakeDoc,
    win: {
      open: (url, target, features) => {
        openedWindows.push({ url, target, features });
      },
    },
    urlApi: {
      createObjectURL: (blob) => {
        createdBlobs.push(blob);
        return `blob:mock-${createdBlobs.length}`;
      },
      revokeObjectURL: (url) => {
        revokedUrls.push(url);
      },
    },
    nav: {},
    now: () => fixedNow,
    isOpen: () => !mounted.get('invite-share-modal').hidden,
    onClose: () => {},
    wireFocusTrap: () => {},
    getInviteContext: () => ({
      roomId: 'studio-sync',
      topic: state.topic,
      locked: false,
      hasPasscode: state.hasPasscode,
      buildUrl: (includeLocation) =>
        includeLocation
          ? 'https://coco.example.com/?room=studio-sync&spot=cafe-plaza-terrace'
          : 'https://coco.example.com/?room=studio-sync',
    }),
    onCopy: async () => ({ copied: true }),
    t,
  });

  ctrl.open();
  const titleInput = mounted.get('invite-schedule-title');
  const startInput = mounted.get('invite-schedule-start');
  const durationSelect = mounted.get('invite-schedule-duration');
  const statusEl = mounted.get('invite-share-status');

  assert.equal(titleInput.value, 'Weekly Design Critique');
  assert.equal(durationSelect.value, '60');
  assert.match(startInput.value, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

  // Download .ics with exact spot scope and passcode reminder
  durationSelect.value = '90';
  await mounted.get('invite-download-ics-btn').dispatch('click');
  assert.equal(createdBlobs.length, 1);
  assert.equal(createdAnchors.length, 1);
  assert.equal(createdAnchors[0].clicked, true);
  assert.equal(createdAnchors[0].removed, true);
  assert.equal(appendedToBody.length, 1);
  assert.match(createdAnchors[0].download, /^weekly-design-critique-\d{8}-\d{4}\.ics$/);
  const icsText = await createdBlobs[0].text();
  assert.ok(icsText.includes('SUMMARY:Weekly Design Critique\r\n'));
  assert.ok(
    icsText.includes(
      'LOCATION:https://coco.example.com/?room=studio-sync&spot=cafe-plaza-terrace\r\n',
    ),
  );
  assert.ok(icsText.includes(t('invite.schedulePasscodeNote')));
  assert.equal(statusEl.textContent, t('invite.icsDownloadedStatus'));

  // Edit title, switch scope to room entrance, invalidate date, and open Google Calendar
  titleInput.value = 'Town Hall';
  await titleInput.dispatch('input');
  await mounted.get('invite-scope-room').dispatch('click');
  assert.equal(titleInput.value, 'Town Hall', 'user-edited title must survive scope switch');
  startInput.value = 'invalid-date';
  durationSelect.value = '30';
  await mounted.get('invite-google-calendar-btn').dispatch('click');

  assert.equal(openedWindows.length, 1);
  assert.equal(openedWindows[0].target, '_blank');
  assert.equal(openedWindows[0].features, 'noopener,noreferrer');
  const gcalUrl = new URL(openedWindows[0].url);
  assert.equal(gcalUrl.origin, 'https://calendar.google.com');
  assert.equal(gcalUrl.searchParams.get('text'), 'Town Hall');
  assert.equal(gcalUrl.searchParams.get('dates'), '20261228T143000Z/20261228T150000Z');
  assert.equal(gcalUrl.searchParams.get('location'), 'https://coco.example.com/?room=studio-sync');
  assert.ok(gcalUrl.searchParams.get('details').includes(t('invite.schedulePasscodeNote')));
  assert.match(
    startInput.value,
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
    'invalid date must reset to fallback',
  );
  assert.equal(statusEl.textContent, t('invite.googleCalendarStatus'));

  // Re-opening without a room topic falls back to localized default title and omits passcode note when false
  state.topic = '';
  state.hasPasscode = false;
  ctrl.open();
  assert.equal(titleInput.value, t('invite.scheduleDefaultTitle'));
  await mounted.get('invite-google-calendar-btn').dispatch('click');
  const gcalNoPass = new URL(openedWindows[1].url);
  assert.equal(
    gcalNoPass.searchParams.get('details').includes(t('invite.schedulePasscodeNote')),
    false,
  );
});

test('createShortcutDispatcher toggles quick-jump on Cmd/Ctrl+K, respects photo mode, and blocks single-key shortcuts while open', () => {
  let quickJumpOpen = false;
  let photoMode = false;
  let openCalls = 0;
  let closeCalls = 0;
  let mapOpens = 0;
  let helpOpens = 0;
  let emotesSent = 0;
  let micToggles = 0;
  let interactions = 0;
  let chatOpens = 0;
  const inputTarget = createMockElement('input', { id: 'chat-input' });
  const canvasTarget = createMockElement('canvas', { id: 'world' });

  const handleKeyDown = createShortcutDispatcher({
    isInWorld: () => true,
    isEditableTarget,
    hasShortcutModifier: (e) => Boolean(e?.ctrlKey || e?.altKey || e?.metaKey),
    canUseCharacterShortcuts: (e) => !(e?.ctrlKey || e?.altKey || e?.metaKey),
    isCharacterShortcutsEnabled: () => true,
    isPhotoMode: () => photoMode,
    overlayManager: { handleEscape: () => false },
    getActionCount: () => 2,
    cycleAction: () => {},
    emoteKeys: { Digit1: 'wave' },
    sendEmote: () => {
      emotesSent += 1;
    },
    toggleMic: () => {
      micToggles += 1;
    },
    hasActiveAction: () => true,
    triggerInteraction: () => {
      interactions += 1;
    },
    openDistrictMap: () => {
      mapOpens += 1;
    },
    isDistrictMapOpen: () => false,
    closeDistrictMap: () => {},
    openControlsHelp: () => {
      helpOpens += 1;
    },
    isControlsHelpOpen: () => false,
    closeControlsHelp: () => {},
    openQuickJump: () => {
      openCalls += 1;
      quickJumpOpen = true;
    },
    isQuickJumpOpen: () => quickJumpOpen,
    closeQuickJump: () => {
      closeCalls += 1;
      quickJumpOpen = false;
    },
    canOpenChatWithEnter: () => true,
    openChat: () => {
      chatOpens += 1;
    },
    lookKeys: new Set(),
    resetCameraPitch: () => {},
    handleLookKeyTap: () => {},
    characterWalkKeys: new Set(['KeyW']),
    navigationKeys: new Set(),
    addKey: () => {},
    hasKey: () => false,
    releaseLook: () => {},
    focusWorld: () => {},
  });

  // Photo mode blocks opening quick-jump
  photoMode = true;
  const photoEvent = makeKeyEvent({ metaKey: true, code: 'KeyK', key: 'k', target: canvasTarget });
  assert.equal(handleKeyDown(photoEvent), false);
  assert.equal(photoEvent.defaultPrevented, false);
  assert.equal(openCalls, 0);
  photoMode = false;

  // Unrelated editable input blocks opening quick-jump
  const editableEvent = makeKeyEvent({
    ctrlKey: true,
    code: 'KeyK',
    key: 'k',
    target: inputTarget,
  });
  assert.equal(handleKeyDown(editableEvent), false);
  assert.equal(openCalls, 0);

  // Cmd+K opens quick-jump and calls preventDefault()
  const cmdK = makeKeyEvent({ metaKey: true, code: 'KeyK', key: 'k', target: canvasTarget });
  assert.equal(handleKeyDown(cmdK), true);
  assert.equal(cmdK.defaultPrevented, true);
  assert.equal(openCalls, 1);
  assert.equal(quickJumpOpen, true);

  // Single-key shortcuts are blocked while quick-jump is open
  assert.equal(
    handleKeyDown(makeKeyEvent({ code: 'KeyM', key: 'm', target: canvasTarget })),
    false,
  );
  assert.equal(
    handleKeyDown(makeKeyEvent({ code: 'KeyH', key: 'h', target: canvasTarget })),
    false,
  );
  assert.equal(handleKeyDown(makeKeyEvent({ key: '?', target: canvasTarget })), false);
  assert.equal(
    handleKeyDown(makeKeyEvent({ code: 'Digit1', key: '1', target: canvasTarget })),
    false,
  );
  assert.equal(
    handleKeyDown(makeKeyEvent({ code: 'KeyV', key: 'v', target: canvasTarget })),
    false,
  );
  assert.equal(
    handleKeyDown(makeKeyEvent({ code: 'KeyE', key: 'e', target: canvasTarget })),
    false,
  );
  assert.equal(handleKeyDown(makeKeyEvent({ key: 'Enter', target: canvasTarget })), false);
  assert.equal(mapOpens, 0);
  assert.equal(helpOpens, 0);
  assert.equal(emotesSent, 0);
  assert.equal(micToggles, 0);
  assert.equal(interactions, 0);
  assert.equal(chatOpens, 0);

  // Ctrl+K closes quick-jump even when focus is inside the palette's search input
  const ctrlKClose = makeKeyEvent({ ctrlKey: true, code: 'KeyK', key: 'k', target: inputTarget });
  assert.equal(handleKeyDown(ctrlKClose), true);
  assert.equal(ctrlKClose.defaultPrevented, true);
  assert.equal(closeCalls, 1);
  assert.equal(quickJumpOpen, false);

  // Shift+Cmd+K or Alt+Ctrl+K do not trigger quick-jump
  assert.equal(
    handleKeyDown(
      makeKeyEvent({ metaKey: true, shiftKey: true, code: 'KeyK', key: 'K', target: canvasTarget }),
    ),
    false,
  );
  assert.equal(
    handleKeyDown(
      makeKeyEvent({ ctrlKey: true, altKey: true, code: 'KeyK', key: 'k', target: canvasTarget }),
    ),
    false,
  );
  assert.equal(openCalls, 1);
});

test('hud-session playNpcEmoteAudio dispatches panned playNpcTalkChime with attenuated gainScale and gates cross-floor or >24m remote audio', async () => {
  const { computeReactionAudio } = await import('../shared/chat-reactions.js');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const worldSrc = readFileSync(new URL('../src/world.js', import.meta.url), 'utf8');

  const rangeMatch = hudSrc.match(/const REMOTE_NPC_REACTION_AUDIBLE_RANGE = \d+;/);
  const fnMatch = hudSrc.match(/function playNpcEmoteAudio\([\s\S]*?\n {2}\}/);
  assert.ok(rangeMatch, 'expected REMOTE_NPC_REACTION_AUDIBLE_RANGE in src/hud-session.js');
  assert.ok(fnMatch, 'expected playNpcEmoteAudio in src/hud-session.js');

  const chimeCalls = [];
  const sandbox = {
    self: { id: 'me', x: 0, north: 50, floor: 0 },
    world: { yaw: 0 },
    cocoAudio: {
      playNpcTalkChime: (soundKind, pan, gainScale) =>
        chimeCalls.push({ soundKind, pan, gainScale }),
    },
    computeReactionAudio,
  };

  const playNpcEmoteAudio = vm.runInNewContext(
    `(() => {\n${rangeMatch[0]}\n${fnMatch[0]}\nreturn playNpcEmoteAudio;\n})()`,
    sandbox,
  );

  // Local reaction to the east at yaw=0 pans right (+0.75) with audible gainScale
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-1', soundKind: 'guitar', x: 8, north: 50, floor: 0, count: 1, emote: 'wave' },
      false,
    ),
    true,
  );
  assert.equal(chimeCalls.length, 1);
  assert.equal(chimeCalls[0].soundKind, 'guitar');
  assert.ok(Math.abs(chimeCalls[0].pan - 0.75) < 1e-6);
  assert.ok(chimeCalls[0].gainScale > 0.5 && chimeCalls[0].gainScale <= 1);

  // Local reaction keeps a minimum audible gain floor (>= 0.15) even if distant
  assert.equal(
    playNpcEmoteAudio(
      {
        id: 'npc-local-far',
        soundKind: 'guitar',
        x: 30,
        north: 50,
        floor: 0,
        count: 1,
        emote: 'wave',
      },
      false,
    ),
    true,
  );
  assert.equal(chimeCalls.length, 2);
  assert.equal(chimeCalls[1].gainScale, 0.15);

  // Remote same-floor reaction at 14m to the west pans left (-0.75) with clearly attenuated gainScale
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-2', soundKind: 'violin', x: -14, north: 50, floor: 0, count: 2, emote: 'cheer' },
      true,
    ),
    true,
  );
  assert.equal(chimeCalls.length, 3);
  assert.equal(chimeCalls[2].soundKind, 'violin');
  assert.ok(Math.abs(chimeCalls[2].pan - -0.75) < 1e-6);
  assert.ok(
    chimeCalls[2].gainScale > 0.15 && chimeCalls[2].gainScale < 0.35,
    `expected attenuated remote gainScale at 14m, got ${chimeCalls[2].gainScale}`,
  );

  // Remote reaction on another floor (|delta floor| >= 3.0 m) stays silent even when horizontally close
  assert.equal(
    playNpcEmoteAudio(
      {
        id: 'npc-hector',
        soundKind: 'guitar',
        x: 2,
        north: 50,
        floor: 9.0,
        count: 1,
        emote: 'wave',
      },
      true,
    ),
    false,
  );
  assert.equal(chimeCalls.length, 3);

  // Remote reaction beyond 24m stays silent
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-3', soundKind: 'trumpet', x: 25, north: 50, floor: 0, count: 1, emote: 'clap' },
      true,
    ),
    false,
  );
  assert.equal(chimeCalls.length, 3);

  // Non-finite coordinates or null reaction stay silent
  assert.equal(
    playNpcEmoteAudio({ id: 'npc-4', soundKind: 'voice', x: Number.NaN, north: 50 }, false),
    false,
  );
  assert.equal(playNpcEmoteAudio(null, false), false);
  assert.equal(chimeCalls.length, 3);

  // Verify case 'emote' invokes playNpcEmoteAudio immediately after playAlebrijeEmoteAudio
  assert.match(
    hudSrc,
    /playAlebrijeEmoteAudio\(reaction,\s*false\);\s*playNpcEmoteAudio\(reaction\?\.npcReaction,\s*false\);/,
  );
  assert.match(
    hudSrc,
    /playAlebrijeEmoteAudio\(reaction,\s*true\);\s*playNpcEmoteAudio\(reaction\?\.npcReaction,\s*true\);/,
  );
  assert.match(worldSrc, /npcSystem\?\.getLastEmoteReaction\?\.\(\)/);
});

test('hud-session playNpcEmoteAudio suppresses cross-wall chimes for local and remote emotes while allowing same-enclosure chimes', async () => {
  const { computeReactionAudio } = await import('../shared/chat-reactions.js');
  const { enclosuresMatch, isEnclosedLocation } = await import('../shared/navigation-shared.js');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

  const rangeMatch = hudSrc.match(/const REMOTE_NPC_REACTION_AUDIBLE_RANGE = \d+;/);
  const fnMatch = hudSrc.match(/function playNpcEmoteAudio\([\s\S]*?\n {2}\}/);
  assert.ok(rangeMatch, 'expected REMOTE_NPC_REACTION_AUDIBLE_RANGE in src/hud-session.js');
  assert.ok(fnMatch, 'expected playNpcEmoteAudio in src/hud-session.js');

  const mockRegionAt = (x) => {
    if (x < 10) return ['Plaza of Memories'];
    if (x < 20) return ['Café Marigold'];
    return ['Palacio de los Recuerdos'];
  };

  const chimeCalls = [];
  const sandbox = {
    self: { id: 'me', x: 8, north: 50, floor: 0 },
    place: 'Plaza of Memories',
    regionAt: mockRegionAt,
    isEnclosedLocation,
    enclosuresMatch,
    world: { yaw: 0 },
    cocoAudio: {
      playNpcTalkChime: (soundKind, pan, gainScale) =>
        chimeCalls.push({ soundKind, pan, gainScale }),
    },
    computeReactionAudio,
    Number,
    Math,
  };

  const playNpcEmoteAudio = vm.runInNewContext(
    `(() => {\n${rangeMatch[0]}\n${fnMatch[0]}\nreturn playNpcEmoteAudio;\n})()`,
    sandbox,
  );

  // Outdoor listener (x=8) + enclosed Cafe NPC (x=12) -> suppressed for both local and remote emotes
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-cafe', soundKind: 'coffee', x: 12, north: 50, floor: 0, count: 1, emote: 'wave' },
      false,
    ),
    false,
  );
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-cafe', soundKind: 'coffee', x: 12, north: 50, floor: 0, count: 1, emote: 'wave' },
      true,
    ),
    false,
  );
  assert.equal(chimeCalls.length, 0);

  // Outdoor listener (x=8) + outdoor NPC (x=5) -> plays normally for local and remote emotes
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-out', soundKind: 'guitar', x: 5, north: 50, floor: 0, count: 1, emote: 'wave' },
      false,
    ),
    true,
  );
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-out', soundKind: 'guitar', x: 5, north: 50, floor: 0, count: 1, emote: 'cheer' },
      true,
    ),
    true,
  );
  assert.equal(chimeCalls.length, 2);

  // Indoor Cafe listener (x=12) + outdoor NPC (x=8) -> suppressed for both local and remote
  sandbox.self = { id: 'me', x: 12, north: 50, floor: 0 };
  sandbox.place = 'Café Marigold';
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-out', soundKind: 'guitar', x: 8, north: 50, floor: 0, count: 1, emote: 'wave' },
      false,
    ),
    false,
  );
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-out', soundKind: 'guitar', x: 8, north: 50, floor: 0, count: 1, emote: 'wave' },
      true,
    ),
    false,
  );
  assert.equal(chimeCalls.length, 2);

  // Indoor Cafe listener (x=12) + distinct indoor Palacio NPC (x=22) -> suppressed
  assert.equal(
    playNpcEmoteAudio(
      {
        id: 'npc-palacio',
        soundKind: 'violin',
        x: 22,
        north: 50,
        floor: 0,
        count: 1,
        emote: 'clap',
      },
      true,
    ),
    false,
  );
  assert.equal(chimeCalls.length, 2);

  // Indoor Cafe listener (x=12) + same-room Cafe NPC (x=15) -> plays normally
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-cafe', soundKind: 'coffee', x: 15, north: 50, floor: 0, count: 1, emote: 'heart' },
      false,
    ),
    true,
  );
  assert.equal(
    playNpcEmoteAudio(
      { id: 'npc-cafe', soundKind: 'coffee', x: 15, north: 50, floor: 0, count: 1, emote: 'heart' },
      true,
    ),
    true,
  );
  assert.equal(chimeCalls.length, 4);
});

test('overlayManager programmatic close restores modal focus after clearing background inert', () => {
  const order = [];

  function makeModalNode(tagName, id) {
    const el = createMockElement(tagName, {
      id,
      interactive: tagName === 'button' || tagName === 'input',
    });
    el.inert = false;
    el.isConnected = true;
    el.children = [];
    const baseAddChild = el.addChild;
    el.addChild = (child) => {
      child.parentElement = el;
      el.children.push(child);
      return baseAddChild(child);
    };
    const origFocus = el.focus;
    el.focus = (opts) => {
      order.push(`focus:${id}:inert=${el.inert}:modalHidden=${modal.hidden}`);
      origFocus(opts);
    };
    return el;
  }

  const body = makeModalNode('body', 'body');
  const canvas = makeModalNode('canvas', 'world');
  const app = makeModalNode('div', 'hud');
  const openerBtn = makeModalNode('button', 'opener-btn');
  const triggerBtn = makeModalNode('button', 'trigger-btn');
  const fallbackInput = makeModalNode('input', 'fallback-input');
  const outsideBtn = makeModalNode('button', 'outside-btn');
  const modal = makeModalNode('div', 'test-modal');
  modal.hidden = true;
  const closeBtn = makeModalNode('button', 'test-modal-close');
  modal.addChild(closeBtn);
  app.addChild(openerBtn);
  app.addChild(triggerBtn);
  app.addChild(fallbackInput);
  app.addChild(outsideBtn);
  app.addChild(modal);
  body.addChild(canvas);
  body.addChild(app);

  const doc = {
    get activeElement() {
      return docState.activeElement;
    },
    contains(target) {
      return Boolean(target && target.isConnected !== false && body.contains(target));
    },
  };

  let focusWorldCount = 0;
  const manager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => {
      focusWorldCount += 1;
      order.push(`focusWorld:canvasInert=${canvas.inert}:modalHidden=${modal.hidden}`);
      canvas.focus();
    },
  });

  const shell = createModalDialogShell({
    modal,
    backdrop: null,
    closeBtn,
    initialFocusEl: closeBtn,
    isOpen: () => !modal.hidden,
    onClose: (reason) => manager.close('test-modal', { reason }),
  });

  manager.register('test-modal', {
    element: modal,
    trigger: triggerBtn,
    fallbackTrigger: fallbackInput,
    isOpen: () => !modal.hidden,
    open: () => shell.open(),
    close: () => shell.close(),
  });

  // 1. Programmatic close with focus inside modal clears inert first, then focuses opener
  manager.open('test-modal', { opener: openerBtn });
  assert.equal(openerBtn.inert, true);
  assert.equal(fallbackInput.inert, true);
  assert.equal(docState.activeElement, closeBtn);
  order.length = 0;
  assert.equal(manager.close('test-modal', { reason: 'programmatic' }), true);
  assert.equal(modal.hidden, true);
  assert.equal(openerBtn.inert, false);
  assert.equal(docState.activeElement, openerBtn);
  assert.deepEqual(order, ['focus:opener-btn:inert=false:modalHidden=true']);

  // 2. When opener is disconnected and trigger is hidden, falls back to fallbackTrigger after clearing inert
  manager.open('test-modal', { opener: openerBtn });
  openerBtn.isConnected = false;
  triggerBtn.hidden = true;
  order.length = 0;
  assert.equal(manager.close('test-modal', { reason: 'programmatic' }), true);
  assert.equal(fallbackInput.inert, false);
  assert.equal(docState.activeElement, fallbackInput);
  assert.deepEqual(order, ['focus:fallback-input:inert=false:modalHidden=true']);

  // 3. When all candidates are unavailable, falls back to focusWorld() after clearing inert
  fallbackInput.hidden = true;
  manager.open('test-modal', { opener: openerBtn });
  order.length = 0;
  assert.equal(manager.close('test-modal', { reason: 'programmatic' }), true);
  assert.equal(canvas.inert, false);
  assert.equal(focusWorldCount, 1);
  assert.equal(docState.activeElement, canvas);

  // 4. Focus outside modal is preserved on programmatic close
  openerBtn.isConnected = true;
  triggerBtn.hidden = false;
  fallbackInput.hidden = false;
  manager.open('test-modal', { opener: openerBtn });
  docState.activeElement = outsideBtn;
  order.length = 0;
  assert.equal(manager.close('test-modal', { reason: 'programmatic' }), true);
  assert.equal(docState.activeElement, outsideBtn);
  assert.deepEqual(order, []);

  // 5. Explicit restoreFocus: false skips focus restoration
  manager.open('test-modal', { opener: openerBtn });
  assert.equal(docState.activeElement, closeBtn);
  order.length = 0;
  assert.equal(manager.close('test-modal', { reason: 'programmatic', restoreFocus: false }), true);
  assert.equal(docState.activeElement, closeBtn);
  assert.deepEqual(order, []);

  manager.destroy();
});

test('Push-to-Mute mode wires settings dropdown, HUD hold-muted badge, blur/Escape release, and AFK auto-mute', async () => {
  const { resolvePresenceAutoMute } = await import('../src/presence.js');
  const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
  const settingsSrc = readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );
  const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const hudCss = readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');

  // Dropdown options in both settings popover and arrival check
  assert.match(settingsSrc, /<option value="ptm">Push-to-mute \(Hold B\)<\/option>/);
  assert.match(indexHtml, /<option value="ptm">Push-to-mute \(Hold B\)<\/option>/);

  // Keydown, keyup, Escape, and clearInput (blur) release Push-to-Mute cleanly
  assert.match(hudSrc, /getVoice\(\)\?\.setPushToMute\(true\)/);
  assert.match(
    hudSrc,
    /window\.addEventListener\('keyup',\s*\(event\)\s*=>\s*\{[\s\S]*?getVoice\(\)\?\.setPushToMute\(false\)/,
  );
  assert.match(
    hudSrc,
    /function clearInput\(\)\s*\{[\s\S]*?getVoice\(\)\?\.setPushToMute\(false\)/,
  );
  assert.match(
    hudSrc,
    /if\s*\(event\.key\s*===\s*'Escape'\)\s*\{[\s\S]*?getVoice\(\)\?\.setPushToMute\(false\)/,
  );

  // HUD hold-muted badge rendering and amber CSS styling
  assert.match(
    hudSrc,
    /if\s*\(micState\s*===\s*'hold-muted'\)\s*\{[\s\S]*?setMicStatusText\('hold-muted',\s*message\)/,
  );
  assert.match(hudCss, /#mic-status\[data-tone="hold-muted"\]/);
  assert.match(hudCss, /#mic-toggle\[data-state="hold-muted"\]/);

  // AFK and Away auto-mute treat ptm as an open-mic mode (including while hold-muted)
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'active',
      nextAfk: true,
      micMode: 'ptm',
      micState: 'on',
      transmitting: true,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: true, reason: 'afk' },
  );
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'away',
      nextAfk: false,
      micMode: 'ptm',
      micState: 'hold-muted',
      transmitting: false,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: true, reason: 'away' },
  );
  assert.deepEqual(
    resolvePresenceAutoMute({
      prevStatus: 'active',
      prevAfk: false,
      nextStatus: 'active',
      nextAfk: true,
      micMode: 'ptm',
      micState: 'off',
      transmitting: false,
      quietMode: false,
    }),
    { releasePtt: true, muteOpenMic: false, reason: null },
  );
});

test('shortcut dispatcher routes KeyZ to onDanceKeyDown (ignoring repeat) and Digit6 to confetti emote', () => {
  const canvas = createMockElement('canvas', { id: 'world' });
  const chatInput = createMockElement('input', { id: 'chat-input', interactive: true });
  const calls = [];
  let shortcutsEnabled = true;

  const dispatch = createShortcutDispatcher({
    isInWorld: () => true,
    isEditableTarget: (target) => target === chatInput,
    hasShortcutModifier: (e) => e.ctrlKey || e.altKey || e.metaKey,
    canUseCharacterShortcuts: (e) =>
      shortcutsEnabled &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.metaKey &&
      docState.activeElement === canvas,
    isCharacterShortcutsEnabled: () => shortcutsEnabled,
    overlayManager: { hasOpenOverlay: () => false, handleEscape: () => false },
    getActionCount: () => 0,
    cycleAction: () => {},
    emoteKeys: {
      Digit1: 'wave',
      Digit2: 'clap',
      Digit3: 'cheer',
      Digit4: 'heart',
      Digit6: 'confetti',
    },
    sendEmote: (emote) => calls.push(`emote:${emote}`),
    danceKey: 'KeyZ',
    onDanceKeyDown: () => calls.push('dance-down'),
    toggleMic: () => {},
    hasActiveAction: () => false,
    triggerInteraction: () => {},
    openDistrictMap: () => {},
    isDistrictMapOpen: () => false,
    closeDistrictMap: () => {},
    canOpenChatWithEnter: () => false,
    openChat: () => {},
    lookKeys: new Set(),
    resetCameraPitch: () => {},
    handleLookKeyTap: () => {},
    characterWalkKeys: new Set(),
    navigationKeys: new Set(),
    addKey: () => {},
    hasKey: () => false,
    releaseLook: () => {},
    focusWorld: () => {},
    isHudFocused: () => false,
  });

  docState.activeElement = canvas;

  const zEv = makeKeyEvent({ code: 'KeyZ', key: 'z', target: canvas });
  assert.equal(dispatch(zEv), true);
  assert.equal(zEv.defaultPrevented, true);
  assert.deepEqual(calls, ['dance-down']);

  // KeyZ ignores key repeat
  const zRepeat = makeKeyEvent({ code: 'KeyZ', key: 'z', repeat: true, target: canvas });
  assert.equal(dispatch(zRepeat), false);
  assert.equal(zRepeat.defaultPrevented, false);
  assert.deepEqual(calls, ['dance-down']);

  // Digit6 triggers confetti burst
  const d6Ev = makeKeyEvent({ code: 'Digit6', key: '6', target: canvas });
  assert.equal(dispatch(d6Ev), true);
  assert.equal(d6Ev.defaultPrevented, true);
  assert.deepEqual(calls, ['dance-down', 'emote:confetti']);

  // Editable target does not trigger KeyZ or Digit6
  assert.equal(dispatch(makeKeyEvent({ code: 'KeyZ', key: 'z', target: chatInput })), false);
  assert.equal(dispatch(makeKeyEvent({ code: 'Digit6', key: '6', target: chatInput })), false);
  assert.deepEqual(calls, ['dance-down', 'emote:confetti']);

  // Disabled shortcuts do not trigger KeyZ or Digit6
  shortcutsEnabled = false;
  assert.equal(dispatch(makeKeyEvent({ code: 'KeyZ', key: 'z', target: canvas })), false);
  assert.equal(dispatch(makeKeyEvent({ code: 'Digit6', key: '6', target: canvas })), false);
  assert.deepEqual(calls, ['dance-down', 'emote:confetti']);
});
