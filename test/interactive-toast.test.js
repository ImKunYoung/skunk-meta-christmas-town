import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createAnnouncer, formatToastAnnouncement } from '../src/announcer.js';
import { restoreFocusBeforeHide } from '../src/focus.js';
import { createHudOverlayManager, isEditableTarget } from '../src/hud-controls.js';
import { createHudToastController, MAX_INTERACTIVE_TOAST_QUEUE } from '../src/hud-toasts.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';

const MESSAGES_EN_HUD = MESSAGES.en;
const MESSAGES_KO_HUD = MESSAGES.ko;

const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');
const toastSrc = readFileSync(new URL('../src/hud-toasts.js', import.meta.url), 'utf8');
const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');

function createMockElement(tagName, { id = '', className = '' } = {}) {
  const attrs = new Map();
  const listeners = new Map();
  const classes = new Set(className ? className.split(/\s+/).filter(Boolean) : []);
  const el = {
    tagName: tagName.toUpperCase(),
    id,
    hidden: false,
    disabled: false,
    inert: false,
    isConnected: true,
    textContent: '',
    children: [],
    parentElement: null,
    classList: {
      add(...names) {
        for (const name of names) classes.add(name);
      },
      remove(...names) {
        for (const name of names) classes.delete(name);
      },
      toggle(name, force) {
        if (force === undefined) {
          if (classes.has(name)) {
            classes.delete(name);
            return false;
          }
          classes.add(name);
          return true;
        }
        if (force) classes.add(name);
        else classes.delete(name);
        return Boolean(force);
      },
      contains(name) {
        return classes.has(name);
      },
    },
    get className() {
      return [...classes].join(' ');
    },
    set className(value) {
      classes.clear();
      for (const name of String(value ?? '')
        .split(/\s+/)
        .filter(Boolean)) {
        classes.add(name);
      }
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
    append(...nodes) {
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          node.parentElement = el;
          el.children.push(node);
        } else if (node !== undefined && node !== null) {
          el.children.push({ textContent: String(node), parentElement: el, children: [] });
        }
      }
    },
    prepend(...nodes) {
      const inserted = [];
      for (const node of nodes) {
        if (node && typeof node === 'object') {
          node.parentElement = el;
          inserted.push(node);
        } else if (node !== undefined && node !== null) {
          inserted.push({ textContent: String(node), parentElement: el, children: [] });
        }
      }
      el.children.unshift(...inserted);
    },
    remove() {
      if (el.parentElement && Array.isArray(el.parentElement.children)) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
      }
      el.parentElement = null;
    },
    replaceChildren(...nodes) {
      for (const child of el.children) {
        if (child && typeof child === 'object') child.parentElement = null;
      }
      el.children = [];
      el.append(...nodes);
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return el.children.some(
        (child) => typeof child.contains === 'function' && child.contains(target),
      );
    },
    querySelector(selector) {
      const targetClass = selector.startsWith('.') ? selector.slice(1) : null;
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (targetClass && child.classList?.contains(targetClass)) return child;
          const nested = walk(child);
          if (nested) return nested;
        }
        return null;
      };
      return walk(el);
    },
    querySelectorAll(selector) {
      const targetClass = selector.startsWith('.') ? selector.slice(1) : null;
      const results = [];
      const walk = (node) => {
        for (const child of node.children ?? []) {
          if (targetClass && child.classList?.contains(targetClass)) results.push(child);
          walk(child);
        }
      };
      walk(el);
      return results;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatch(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn({
          stopPropagation() {},
          preventDefault() {},
          ...event,
        });
      }
    },
  };
  return el;
}

test('interactive toast i18n keys exist in both EN and KO HUD bundles with Label in Name parity', () => {
  const keys = [
    'toast.regionAria',
    'toast.dismiss',
    'toast.dismissAria',
    'toast.queueBadge',
    'toast.queueBadgeAria',
    'toast.interactiveAnnouncement',
  ];
  for (const key of keys) {
    assert.ok(MESSAGES_EN_HUD[key], `Missing EN HUD key: ${key}`);
    assert.ok(MESSAGES_KO_HUD[key], `Missing KO HUD key: ${key}`);
  }
  assert.ok(
    MESSAGES_EN_HUD['toast.dismissAria']
      .toLowerCase()
      .includes(MESSAGES_EN_HUD['toast.dismiss'].toLowerCase()),
    'EN toast.dismissAria must contain visible Dismiss label (WCAG 2.5.3)',
  );
  assert.ok(
    MESSAGES_KO_HUD['toast.dismissAria'].includes(MESSAGES_KO_HUD['toast.dismiss']),
    'KO toast.dismissAria must contain visible 닫기 label (WCAG 2.5.3)',
  );
});

test('formatToastAnnouncement announces action and dismiss options for interactive toasts in EN and KO', () => {
  setLocale('en');
  assert.equal(
    formatToastAnnouncement({ title: 'Saved', detail: 'Photo saved.' }),
    'Saved — Photo saved.',
  );
  assert.equal(
    formatToastAnnouncement({
      title: 'Sol rang you',
      detail: 'Near Lantern Street',
      actionLabel: 'Locate',
      actionAriaLabel: 'Locate Sol',
      dismissLabel: t('toast.dismiss'),
      t,
    }),
    'Sol rang you — Near Lantern Street. Locate Sol or Dismiss.',
  );

  setLocale('ko');
  assert.equal(
    formatToastAnnouncement({
      title: '새 오디오 장치',
      detail: 'AirPods이(가) 연결되었습니다.',
      actionLabel: '전환',
      actionAriaLabel: '전환: AirPods',
      dismissLabel: t('toast.dismiss'),
      t,
    }),
    '새 오디오 장치 — AirPods이(가) 연결되었습니다.. 전환: AirPods 또는 닫기.',
  );
  setLocale('en');
});

test('handleExtraShortcutKeyDown dismisses an active interactive toast on Escape only when overlays and editable targets are closed', () => {
  const fnMatch = hudSrc.match(/function handleExtraShortcutKeyDown\(event\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(fnMatch, 'Expected handleExtraShortcutKeyDown in src/hud-session.js');

  const canvas = createMockElement('canvas', { id: 'world' });
  const modal = createMockElement('div', { id: 'district-map-modal' });
  const trigger = createMockElement('button', { id: 'map-toggle' });
  modal.hidden = true;
  const doc = {
    activeElement: canvas,
    contains: (node) => [canvas, modal, trigger].some((root) => root.contains(node)),
  };
  canvas.focus = () => {
    doc.activeElement = canvas;
  };
  trigger.focus = () => {
    doc.activeElement = trigger;
  };

  const overlayManager = createHudOverlayManager({
    doc,
    canvas,
    focusWorld: () => canvas.focus(),
  });
  overlayManager.register('district-map', {
    element: modal,
    trigger,
    isOpen: () => !modal.hidden,
    open: () => {
      modal.hidden = false;
    },
    close: () => {
      modal.hidden = true;
    },
  });

  let interactiveToastOpen = true;
  let dismissCalls = 0;
  let controlsHelpOpen = false;
  let clickToMoveCanceled = 0;

  const sandbox = {
    self: { id: 'visitor-1' },
    photoMode: false,
    photoCountdownTimer: null,
    overlayManager,
    releaseTouchPttHold: () => {},
    getVoice: () => null,
    isVisitorCardOpen: () => false,
    isMentionPopoverOpen: () => false,
    document: doc,
    chatInput: createMockElement('input', { id: 'chat-input' }),
    chatTarget: null,
    hasActiveInteractiveToast: () => interactiveToastOpen,
    dismissToast: () => {
      dismissCalls += 1;
      interactiveToastOpen = false;
    },
    controlsHelpModal: { isOpen: () => controlsHelpOpen },
    inviteShareModal: { isOpen: () => false },
    isEditableTarget,
    clickToMove: { isActive: () => true },
    cancelClickToMove: () => {
      clickToMoveCanceled += 1;
    },
    wayfinding: { isFollowingAny: () => false },
    CLICK_CANCEL_KEYS: new Set(),
    canUseCharacterShortcuts: () => false,
    hasShortcutModifier: () => false,
  };

  const handleExtraShortcutKeyDown = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);
  const makeEsc = (target = canvas) => {
    let prevented = false;
    return {
      key: 'Escape',
      target,
      preventDefault() {
        prevented = true;
      },
      get defaultPrevented() {
        return prevented;
      },
    };
  };

  // Higher-priority overlay open -> does NOT dismiss interactive toast
  overlayManager.open('district-map', { opener: trigger });
  const escWithModal = makeEsc();
  assert.equal(handleExtraShortcutKeyDown(escWithModal), false);
  assert.equal(dismissCalls, 0);
  assert.equal(interactiveToastOpen, true);
  overlayManager.close('district-map');

  // Controls help open -> does NOT dismiss interactive toast
  controlsHelpOpen = true;
  assert.equal(handleExtraShortcutKeyDown(makeEsc()), false);
  assert.equal(dismissCalls, 0);
  controlsHelpOpen = false;

  // Editable target -> does NOT dismiss interactive toast
  const inputTarget = { tagName: 'INPUT', isContentEditable: false };
  assert.equal(handleExtraShortcutKeyDown(makeEsc(inputTarget)), false);
  assert.equal(dismissCalls, 0);

  // No overlays/help/editable target -> dismisses interactive toast before canceling click-to-move
  const escDismiss = makeEsc();
  assert.equal(handleExtraShortcutKeyDown(escDismiss), true);
  assert.equal(escDismiss.defaultPrevented, true);
  assert.equal(dismissCalls, 1);
  assert.equal(interactiveToastOpen, false);
  assert.equal(clickToMoveCanceled, 0);

  // Subsequent Escape with no interactive toast cancels click-to-move as before
  const escNext = makeEsc();
  assert.equal(handleExtraShortcutKeyDown(escNext), true);
  assert.equal(clickToMoveCanceled, 1);

  overlayManager.destroy();
});

test('src/hud-toasts.js and src/hud-session.js wire split interactive/status slots, ARIA region, focus restoration, and room/session lifecycle scoping', () => {
  assert.match(toastSrc, /interactiveToast\.setAttribute\('role', 'region'\)/);
  assert.match(
    toastSrc,
    /interactiveToast\.setAttribute\('aria-label', t\('toast\.regionAria'\)\)/,
  );
  assert.match(toastSrc, /dismissBtn\.className = 'event-toast-dismiss'/);
  assert.match(toastSrc, /statusTimer = setTimeoutFn\(/);
  assert.match(toastSrc, /restoreFocusBeforeHide\(interactiveToast,/);
  assert.match(hudSrc, /dismissToastsByScope\('room', \{ restoreFocus: false \}\)/);
  assert.match(hudSrc, /dismissAllToasts\(\{ restoreFocus: false \}\)/);
  assert.match(
    hudSrc,
    /if \(state === 'on' && mutedSpeechToastActive\) \{\s*dismissStatusToast\(\);/,
  );
  assert.match(mainSrc, /scope: 'session'/);
});

test('applyHandRaisedState announces once via showToast when shown and falls back to announcePolite when suppressed', () => {
  const fnMatch = hudSrc.match(
    /function applyHandRaisedState\(id, raised, handRaisedAt = null\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(fnMatch, 'Expected applyHandRaisedState in src/hud-session.js');

  setLocale('en');

  const politeEl = { textContent: '' };
  const frames = [];
  let cancelCalls = 0;
  let politeCallCount = 0;
  const rawAnnouncer = createAnnouncer({
    politeEl,
    scheduleFrame(fn) {
      frames.push(fn);
      return frames.length;
    },
    cancelFrame(id) {
      cancelCalls += 1;
      frames[id - 1] = null;
    },
  });
  const announcer = {
    ...rawAnnouncer,
    announcePolite(message, options) {
      politeCallCount += 1;
      return rawAnnouncer.announcePolite(message, options);
    },
  };
  const flushFrames = () => {
    for (let i = 0; i < frames.length; i += 1) {
      const fn = frames[i];
      if (fn) {
        frames[i] = null;
        fn();
      }
    }
  };

  let showToastReturn = true;
  let currentArea = 'Lantern Street';
  let quietMode = false;
  let toastCalls = 0;
  let soundCalls = 0;
  const blockedPeers = new Set();
  const self = { id: 'self-1', name: 'Host', handRaised: false, handRaisedAt: null };
  const others = new Map([
    [
      'peer-1',
      {
        id: 'peer-1',
        name: 'Elena',
        x: 1,
        north: 2,
        floor: 0,
        handRaised: false,
        handRaisedAt: null,
      },
    ],
  ]);

  const sandbox = {
    self,
    others,
    blockedPeers,
    get quietMode() {
      return quietMode;
    },
    chatAlertsEnabled: true,
    rosterRows: new Map(),
    presenceCard: { open: false },
    rosterAreasDirty: false,
    normalizeHandRaisedAt: (raised, raisedAt) => (raised ? (raisedAt ?? 1000) : null),
    world: { setLocalHandRaised() {}, setHandRaised() {} },
    updateRaiseHandUI() {},
    updatePresenceHandBadge() {},
    updateRosterRowVoice() {},
    syncRosterGroups() {},
    syncOpenVisitorCard() {},
    districtOf: () => currentArea,
    localizeRegion: (raw) => ({ location: raw }),
    locateVisitor() {},
    t,
    announcer,
    cocoAudio: {
      playHandRaiseAlert() {
        soundCalls += 1;
      },
    },
    showToast(title, detail, opts = {}) {
      toastCalls += 1;
      if (!showToastReturn) return false;
      const hasAction = Boolean(opts.actionLabel && typeof opts.onAction === 'function');
      if (opts.announce !== false) {
        announcer.announcePolite(
          formatToastAnnouncement({
            title,
            detail,
            actionLabel: hasAction ? opts.actionLabel : null,
            actionAriaLabel: hasAction ? opts.actionAriaLabel : null,
            dismissLabel: hasAction ? t('toast.dismiss') : null,
            t,
          }),
        );
      }
      return true;
    },
  };

  const applyHandRaisedState = vm.runInNewContext(`(${fnMatch[0]})`, sandbox);

  // 1. When showToast succeeds, only the single interactive toast announcement is scheduled.
  applyHandRaisedState('peer-1', true, 1234);
  assert.equal(toastCalls, 1);
  assert.equal(politeCallCount, 1, 'must not call announcePolite twice when showToast succeeds');
  assert.equal(cancelCalls, 0, 'must not cancel the pending toast announcement frame');
  assert.equal(soundCalls, 1);
  flushFrames();
  assert.equal(
    politeEl.textContent,
    'Elena raised their hand — In Lantern Street. Locate Elena or Dismiss.',
  );

  // Reset peer hand state for fallback tests.
  applyHandRaisedState('peer-1', false, null);

  // 2. When showToast returns false with an area, fall back to handRaise.announceWithArea.
  showToastReturn = false;
  politeCallCount = 0;
  cancelCalls = 0;
  applyHandRaisedState('peer-1', true, 2345);
  assert.equal(politeCallCount, 1);
  assert.equal(cancelCalls, 0);
  flushFrames();
  assert.equal(politeEl.textContent, 'Elena raised their hand in Lantern Street');

  // 3. When showToast returns false without an area, fall back to handRaise.announce.
  applyHandRaisedState('peer-1', false, null);
  currentArea = '';
  politeCallCount = 0;
  applyHandRaisedState('peer-1', true, 3456);
  assert.equal(politeCallCount, 1);
  flushFrames();
  assert.equal(politeEl.textContent, 'Elena raised their hand');

  // 4. Quiet mode and blocked peers still suppress both toast and polite announcement.
  applyHandRaisedState('peer-1', false, null);
  showToastReturn = true;
  quietMode = true;
  toastCalls = 0;
  politeCallCount = 0;
  applyHandRaisedState('peer-1', true, 4567);
  assert.equal(toastCalls, 0);
  assert.equal(politeCallCount, 0);

  applyHandRaisedState('peer-1', false, null);
  quietMode = false;
  blockedPeers.add('peer-1');
  applyHandRaisedState('peer-1', true, 5678);
  assert.equal(toastCalls, 0);
  assert.equal(politeCallCount, 0);

  // 5. Self hand-raise announcement remains unchanged.
  applyHandRaisedState('self-1', true, 6789);
  assert.equal(politeCallCount, 1);
  flushFrames();
  assert.equal(politeEl.textContent, t('emote.handRaisedAnnounce'));

  rawAnnouncer.destroy();
});

function createToastControllerHarness({
  maxQueueSize = MAX_INTERACTIVE_TOAST_QUEUE,
  nowFn = null,
} = {}) {
  const statusToast = createMockElement('div', {
    id: 'event-toast',
    className: 'event-toast plaque',
  });
  statusToast.hidden = true;
  const interactiveToast = createMockElement('div', {
    id: 'interactive-toast',
    className: 'event-toast event-toast-interactive plaque',
  });
  interactiveToast.hidden = true;
  const worldCanvas = createMockElement('canvas', { id: 'world' });
  const inviteBtn = createMockElement('button', { id: 'invite-btn' });

  const doc = {
    body: { tagName: 'BODY' },
    documentElement: { tagName: 'HTML' },
    activeElement: worldCanvas,
    createElement(tag) {
      const el = createMockElement(tag);
      el.focus = () => {
        doc.activeElement = el;
      };
      return el;
    },
    contains(node) {
      return [statusToast, interactiveToast, worldCanvas, inviteBtn].some((root) =>
        root.contains(node),
      );
    },
  };
  worldCanvas.focus = () => {
    doc.activeElement = worldCanvas;
  };
  inviteBtn.focus = () => {
    doc.activeElement = inviteBtn;
  };

  const announcements = [];
  const timers = new Map();
  let nextTimerId = 1;
  let statusClearedCalls = 0;
  const now = 1_000_000;

  const controller = createHudToastController({
    statusToast,
    interactiveToast,
    doc,
    announcer: {
      announcePolite(message) {
        announcements.push(message);
      },
    },
    t,
    buildLangNodes: (segments) => segments,
    segmentText: (text) => [String(text ?? '')],
    createVoiceIcon: (iconId, className) => createMockElement('svg', { id: iconId, className }),
    restoreFocusBeforeHide,
    isTrackableToastReturnFocus: (el) =>
      Boolean(
        el &&
          el !== doc.body &&
          el !== doc.documentElement &&
          el !== interactiveToast &&
          !interactiveToast.contains(el) &&
          el !== statusToast &&
          !statusToast.contains(el),
      ),
    focusWorld: () => worldCanvas.focus(),
    maxQueueSize,
    setTimeoutFn: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeoutFn: (id) => {
      timers.delete(id);
    },
    nowFn: nowFn ?? (() => now),
    onStatusCleared: () => {
      statusClearedCalls += 1;
    },
  });

  function readText(el) {
    const parts = [];
    const walk = (node) => {
      if (node.textContent) parts.push(node.textContent);
      for (const child of node.children ?? []) walk(child);
    };
    walk(el);
    return parts.join('');
  }

  function flushTimers() {
    const entries = [...timers.entries()];
    timers.clear();
    for (const [, entry] of entries) {
      entry.fn();
    }
  }

  return {
    controller,
    statusToast,
    interactiveToast,
    worldCanvas,
    inviteBtn,
    doc,
    announcements,
    timers,
    readText,
    flushTimers,
    getStatusClearedCalls: () => statusClearedCalls,
  };
}

test('non-interactive status toasts render in status slot while interactive alert remains open and auto-dismiss independently', () => {
  setLocale('en');
  const fx = createToastControllerHarness();

  // Open an interactive alert (e.g., hand raise)
  fx.controller.showToast('Mateo raised their hand', 'In Lantern Street', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Mateo',
    onAction: () => {},
    key: 'hand-raise:mateo',
    scope: 'room',
  });
  assert.equal(fx.controller.hasActiveInteractive(), true);
  assert.equal(fx.interactiveToast.hidden, false);
  assert.equal(fx.statusToast.hidden, true);

  // Trigger a non-interactive confirmation (e.g., invite copied)
  const shown = fx.controller.showToast('Invite link copied', 'Share it to meet here.');
  assert.equal(shown, true);
  assert.equal(fx.statusToast.hidden, false);
  assert.match(fx.readText(fx.statusToast), /Invite link copied/);
  // Interactive alert stays visible and untouched
  assert.equal(fx.interactiveToast.hidden, false);
  assert.match(fx.readText(fx.interactiveToast), /Mateo raised their hand/);

  // Auto-dismissing status toast clears only status slot
  fx.flushTimers();
  assert.equal(fx.statusToast.hidden, true);
  assert.equal(fx.interactiveToast.hidden, false);
  assert.equal(fx.controller.hasActiveInteractive(), true);

  // Explicit dismissStatus (e.g. showMic clearing muted-speech warning) clears only status slot
  fx.controller.showToast('You are muted', 'Press V to speak');
  assert.equal(fx.statusToast.hidden, false);
  fx.controller.dismissStatus();
  assert.equal(fx.statusToast.hidden, true);
  assert.equal(fx.interactiveToast.hidden, false);
});

test('interactive alerts queue in FIFO order with count badge, deduplicate by key, and promote on dismissal without broken focus', () => {
  setLocale('en');
  const fx = createToastControllerHarness();
  const actions = [];

  fx.inviteBtn.focus();
  fx.controller.showToast('Elena raised their hand', 'In Lantern Street', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Elena',
    onAction: () => actions.push('elena'),
    key: 'hand-raise:elena',
  });
  assert.equal(fx.controller.getQueueLength(), 0);
  assert.equal(fx.interactiveToast.querySelector('.event-toast-queue-badge'), null);

  // Second alert queues behind first and displays +1 badge
  fx.controller.showToast('Sol rang you', 'Near Plaza', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Sol',
    onAction: () => actions.push('sol-1'),
    key: 'ring:sol',
  });
  assert.equal(fx.controller.getQueueLength(), 1);
  assert.match(fx.readText(fx.interactiveToast), /Elena raised their hand/);
  const badge = fx.interactiveToast.querySelector('.event-toast-queue-badge');
  assert.ok(badge, 'expected queue badge when another alert is waiting');
  assert.equal(badge.querySelector('.event-toast-queue-count')?.textContent, '+1 more');

  // Repeated ring from same visitor updates queued entry in place without growing queue
  fx.controller.showToast('Sol rang you', 'Near Harbor', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Sol',
    onAction: () => actions.push('sol-2'),
    key: 'ring:sol',
  });
  assert.equal(fx.controller.getQueueLength(), 1);

  // Focus dismiss button inside first alert and dismiss -> promotes Sol and moves focus cleanly
  const firstDismiss = fx.interactiveToast.querySelector('.event-toast-dismiss');
  firstDismiss.focus();
  fx.controller.dismissToast();

  assert.equal(fx.controller.getQueueLength(), 0);
  assert.match(fx.readText(fx.interactiveToast), /Sol rang you/);
  assert.match(fx.readText(fx.interactiveToast), /Near Harbor/);
  assert.equal(fx.interactiveToast.querySelector('.event-toast-queue-badge'), null);
  assert.equal(
    fx.doc.activeElement,
    fx.interactiveToast.querySelector('.event-toast-action'),
    'focus must move to promoted alert action button instead of dropping to body',
  );

  // Dismissing the final alert restores focus to inviteBtn
  fx.controller.dismissToast();
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.doc.activeElement, fx.inviteBtn);
});

test('interactive queue caps length and drops oldest unshown room alert before session alerts', () => {
  setLocale('en');
  const fx = createToastControllerHarness({ maxQueueSize: 2 });

  // Active alert
  fx.controller.showToast('Active alert', '', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'active',
    scope: 'room',
  });
  // Fill queue with 1 session alert + 1 room alert
  fx.controller.showToast('New headset', 'AirPods', {
    actionLabel: 'Switch',
    onAction: () => {},
    key: 'device:airpods',
    scope: 'session',
  });
  fx.controller.showToast('Room ring 1', '', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'ring:1',
    scope: 'room',
  });
  assert.equal(fx.controller.getQueueLength(), 2);

  // Overflow with another room alert -> drops oldest unshown room alert (ring:1), keeps session alert
  fx.controller.showToast('Room ring 2', '', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'ring:2',
    scope: 'room',
  });
  assert.equal(fx.controller.getQueueLength(), 2);

  fx.controller.dismissToast();
  assert.match(fx.readText(fx.interactiveToast), /New headset/);
  fx.controller.dismissToast();
  assert.match(fx.readText(fx.interactiveToast), /Room ring 2/);
  fx.controller.dismissToast();
  assert.equal(fx.interactiveToast.hidden, true);
});

test('dismissByScope clears room alerts on room switch while keeping session alerts intact, and dismissAll clears every scope', () => {
  setLocale('en');
  const fx = createToastControllerHarness();

  // Room-scoped active alert, queued session alert, queued room alert, and room status toast
  fx.controller.showToast('Mateo rang you', 'Old Room', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'ring:mateo',
    scope: 'room',
  });
  fx.controller.showToast('New audio device', 'Headset connected', {
    actionLabel: 'Switch',
    onAction: () => {},
    key: 'audio-device:headset',
    scope: 'session',
  });
  fx.controller.showToast('Elena raised their hand', 'Old Room', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'hand-raise:elena',
    scope: 'room',
  });
  fx.controller.showToast('Old room status', 'Room feedback', { scope: 'room' });

  // Simulate room switch -> dismissByScope('room', { restoreFocus: false })
  fx.controller.dismissByScope('room', { restoreFocus: false });

  assert.equal(fx.statusToast.hidden, true);
  assert.equal(fx.interactiveToast.hidden, false);
  assert.match(fx.readText(fx.interactiveToast), /New audio device/);
  assert.equal(fx.controller.getQueueLength(), 0);

  // New room status toast works immediately alongside surviving session alert
  fx.controller.showToast('Joined Room 2', 'Voice stayed active.');
  assert.equal(fx.statusToast.hidden, false);
  assert.match(fx.readText(fx.statusToast), /Joined Room 2/);
  assert.match(fx.readText(fx.interactiveToast), /New audio device/);

  // Simulate returnToLanding -> dismissAll clears everything including session-scoped alert
  fx.controller.dismissAll({ restoreFocus: false });
  assert.equal(fx.statusToast.hidden, true);
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.controller.hasActiveInteractive(), false);
  assert.equal(fx.controller.getQueueLength(), 0);
});

test('refreshInteractiveLocale updates dismiss button and queue badge labels across EN and KO', () => {
  setLocale('en');
  const fx = createToastControllerHarness();
  fx.controller.showToast('Alert 1', '', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'a1',
  });
  fx.controller.showToast('Alert 2', '', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'a2',
  });

  setLocale('ko');
  fx.controller.refreshInteractiveLocale();
  assert.equal(fx.interactiveToast.getAttribute('aria-label'), t('toast.regionAria'));
  assert.equal(
    fx.interactiveToast.querySelector('.event-toast-dismiss')?.textContent,
    t('toast.dismiss'),
  );
  assert.equal(
    fx.interactiveToast.querySelector('.event-toast-queue-badge')?.getAttribute('title'),
    t('toast.queueBadgeAria', { count: 1 }),
  );
  setLocale('en');
});

test('formatToastAnnouncement joins multiple actionLabels cleanly before dismiss in EN and KO', () => {
  setLocale('en');
  assert.equal(
    formatToastAnnouncement({
      title: 'Sol rang you',
      detail: 'From Lantern Street',
      actionLabels: ['Jump to Sol', 'Locate Sol'],
      dismissLabel: t('toast.dismiss'),
      t,
    }),
    'Sol rang you — From Lantern Street. Jump to Sol, Locate Sol or Dismiss.',
  );
  assert.equal(
    formatToastAnnouncement({
      title: 'Sol rang you',
      detail: 'From Lantern Street',
      actionLabels: ['Locate Sol'],
      dismissLabel: t('toast.dismiss'),
      t,
    }),
    'Sol rang you — From Lantern Street. Locate Sol or Dismiss.',
  );

  setLocale('ko');
  assert.equal(
    formatToastAnnouncement({
      title: 'Sol님이 호출했습니다',
      detail: '등불 거리에서 호출',
      actionLabels: ['이동, Sol', 'Sol 위치 찾기'],
      dismissLabel: t('toast.dismiss'),
      t,
    }),
    'Sol님이 호출했습니다 — 등불 거리에서 호출. 이동, Sol, Sol 위치 찾기 또는 닫기.',
  );
  setLocale('en');
});

test('createHudToastController renders multiple action buttons with primary/secondary styling, announces all actions, and preserves focus on in-place updates', () => {
  setLocale('en');
  const fx = createToastControllerHarness();
  const invoked = [];

  fx.controller.showToast('Sol rang you', 'From Lantern Street', {
    iconId: 'icon-bell',
    actions: [
      {
        label: 'Jump to',
        ariaLabel: 'Jump to Sol',
        onAction: () => invoked.push('jump'),
      },
      {
        label: 'Locate',
        ariaLabel: 'Locate Sol',
        onAction: () => invoked.push('locate'),
        secondary: true,
      },
    ],
    key: 'ring:sol',
    scope: 'room',
  });

  const actionBtns = fx.interactiveToast.querySelectorAll('.event-toast-action');
  assert.equal(actionBtns.length, 2);
  assert.equal(actionBtns[0].textContent, 'Jump to');
  assert.equal(actionBtns[0].getAttribute('aria-label'), 'Jump to Sol');
  assert.equal(actionBtns[0].classList.contains('event-toast-action-secondary'), false);
  assert.equal(actionBtns[1].textContent, 'Locate');
  assert.equal(actionBtns[1].getAttribute('aria-label'), 'Locate Sol');
  assert.equal(actionBtns[1].classList.contains('event-toast-action-secondary'), true);
  assert.equal(
    fx.announcements.at(-1),
    'Sol rang you — From Lantern Street. Jump to Sol, Locate Sol or Dismiss.',
  );

  // Focus secondary button, update active toast in place -> keeps focus on secondary button
  actionBtns[1].focus();
  fx.controller.showToast('Sol rang you', 'From Harbor', {
    iconId: 'icon-bell',
    actions: [
      {
        label: 'Jump to',
        ariaLabel: 'Jump to Sol',
        onAction: () => invoked.push('jump-2'),
      },
      {
        label: 'Locate',
        ariaLabel: 'Locate Sol',
        onAction: () => invoked.push('locate-2'),
        secondary: true,
      },
    ],
    key: 'ring:sol',
    scope: 'room',
  });
  const updatedBtns = fx.interactiveToast.querySelectorAll('.event-toast-action');
  assert.equal(fx.doc.activeElement, updatedBtns[1]);

  // Clicking secondary button dismisses toast and runs its callback
  updatedBtns[1].dispatch('click');
  assert.deepEqual(invoked, ['locate-2']);
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.doc.activeElement, fx.worldCanvas);

  // Re-show and click primary button -> dismisses toast and runs primary callback
  fx.controller.showToast('Sol rang you', 'From Plaza', {
    actions: [
      {
        label: 'Jump to',
        ariaLabel: 'Jump to Sol',
        onAction: () => invoked.push('jump-3'),
      },
      {
        label: 'Locate',
        ariaLabel: 'Locate Sol',
        onAction: () => invoked.push('locate-3'),
        secondary: true,
      },
    ],
    key: 'ring:sol',
    scope: 'room',
  });
  fx.interactiveToast.querySelectorAll('.event-toast-action')[0].dispatch('click');
  assert.deepEqual(invoked, ['locate-2', 'jump-3']);
  assert.equal(fx.interactiveToast.hidden, true);
});

test('setInteractivePaused hides active alert without promoting or restoring focus, queues silently with room-over-session eviction, and resumes valid alerts on unpause', () => {
  setLocale('en');
  const fx = createToastControllerHarness({ maxQueueSize: 2 });

  fx.inviteBtn.focus();
  fx.controller.showToast('Elena raised their hand', 'In Lantern Street', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Elena',
    onAction: () => {},
    key: 'hand-raise:elena',
    scope: 'room',
  });
  fx.controller.showToast('Sol rang you', 'Near Plaza', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Sol',
    onAction: () => {},
    key: 'ring:sol',
    scope: 'room',
  });
  fx.controller.showToast('New headset', 'AirPods', {
    actionLabel: 'Switch',
    actionAriaLabel: 'Switch to AirPods',
    onAction: () => {},
    key: 'audio-device:airpods',
    scope: 'session',
  });
  assert.equal(fx.controller.hasActiveInteractive(), true);
  assert.equal(fx.controller.getQueueLength(), 2);

  // Move focus into the toast before pausing (simulating Photo Mode managing focus separately).
  const actionBtn = fx.interactiveToast.querySelector('.event-toast-action');
  actionBtn.focus();
  const announcementsBeforePause = fx.announcements.length;

  // Enter Photo Mode -> pause interactive toasts without restoring focus or promoting queued items.
  fx.controller.setInteractivePaused(true, { restoreFocus: false });
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.controller.hasActiveInteractive(), false);
  assert.equal(fx.controller.getQueueLength(), 2);
  assert.equal(fx.announcements.length, announcementsBeforePause);
  assert.notEqual(
    fx.doc.activeElement,
    fx.inviteBtn,
    'pausing with restoreFocus: false must not restore focus',
  );

  // Status toasts (#event-toast) still render and announce while interactive toasts are paused.
  fx.controller.showToast('Photo Mode', 'Press Space to capture.');
  assert.equal(fx.statusToast.hidden, false);
  assert.match(fx.readText(fx.statusToast), /Photo Mode/);

  // Incoming interactive toast while paused stays hidden, silent, and evicts oldest room alert before session alert.
  const announcementsAfterStatus = fx.announcements.length;
  const shown = fx.controller.showToast('Mateo raised their hand', 'In Harbor', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Mateo',
    onAction: () => {},
    key: 'hand-raise:mateo',
    scope: 'room',
  });
  assert.equal(shown, true);
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.controller.hasActiveInteractive(), false);
  assert.equal(fx.controller.getQueueLength(), 2);
  assert.equal(
    fx.announcements.length,
    announcementsAfterStatus,
    'incoming interactive alerts must not announce while paused',
  );

  // Prune the paused active alert (Elena lowered hand) and the newly queued alert (Mateo lowered hand).
  assert.equal(fx.controller.dismissByKey('hand-raise:elena'), true);
  assert.equal(fx.controller.dismissByKey('hand-raise:mateo'), true);
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.controller.getQueueLength(), 1);
  assert.equal(fx.announcements.length, announcementsAfterStatus);

  // Exit Photo Mode -> resumes and announces the surviving session alert (AirPods).
  fx.controller.setInteractivePaused(false);
  assert.equal(fx.interactiveToast.hidden, false);
  assert.equal(fx.controller.hasActiveInteractive(), true);
  assert.equal(fx.controller.getQueueLength(), 0);
  assert.match(fx.readText(fx.interactiveToast), /New headset/);
  assert.equal(fx.announcements.length, announcementsAfterStatus + 1);
  assert.match(fx.announcements.at(-1), /New headset/);
});

test('dismissByKey removes active and queued alerts outside Photo Mode with safe focus handling and updates queue badge', () => {
  setLocale('en');
  const fx = createToastControllerHarness();

  fx.inviteBtn.focus();
  fx.controller.showToast('Elena raised their hand', 'In Lantern Street', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Elena',
    onAction: () => {},
    key: 'hand-raise:elena',
  });
  fx.controller.showToast('Sol rang you', 'Near Plaza', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Sol',
    onAction: () => {},
    key: 'ring:sol',
  });
  fx.controller.showToast('Mateo raised their hand', 'In Harbor', {
    actionLabel: 'Locate',
    actionAriaLabel: 'Locate Mateo',
    onAction: () => {},
    key: 'hand-raise:mateo',
  });
  assert.equal(fx.controller.getQueueLength(), 2);
  assert.equal(
    fx.interactiveToast.querySelector('.event-toast-queue-count')?.textContent,
    '+2 more',
  );

  // Dismissing a queued alert removes it and updates the queue badge without touching active alert.
  assert.equal(fx.controller.dismissByKey('ring:sol'), true);
  assert.equal(fx.controller.dismissByKey('ring:unknown'), false);
  assert.equal(fx.controller.getQueueLength(), 1);
  assert.match(fx.readText(fx.interactiveToast), /Elena raised their hand/);
  assert.equal(
    fx.interactiveToast.querySelector('.event-toast-queue-count')?.textContent,
    '+1 more',
  );

  // Focus inside active alert and dismiss it by key -> promotes Mateo and moves focus safely.
  fx.interactiveToast.querySelector('.event-toast-dismiss').focus();
  assert.equal(fx.controller.dismissByKey('hand-raise:elena'), true);
  assert.equal(fx.controller.getQueueLength(), 0);
  assert.match(fx.readText(fx.interactiveToast), /Mateo raised their hand/);
  assert.equal(fx.interactiveToast.querySelector('.event-toast-queue-badge'), null);
  assert.equal(fx.doc.activeElement, fx.interactiveToast.querySelector('.event-toast-action'));

  // Dismissing the final active alert by key hides the toast and restores focus cleanly.
  assert.equal(fx.controller.dismissByKey('hand-raise:mateo'), true);
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.controller.hasActiveInteractive(), false);
  assert.equal(fx.doc.activeElement, fx.inviteBtn);
});

test('clearInteractiveQueue clears queued alerts while preserving status toast and optionally clears active alert', () => {
  setLocale('en');
  const fx = createToastControllerHarness();

  fx.controller.showToast('Saved', 'Photo saved.');
  fx.controller.showToast('Alert 1', '', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'a1',
  });
  fx.controller.showToast('Alert 2', '', {
    actionLabel: 'Locate',
    onAction: () => {},
    key: 'a2',
  });
  assert.equal(fx.controller.getQueueLength(), 1);

  fx.controller.clearInteractiveQueue();
  assert.equal(fx.controller.getQueueLength(), 0);
  assert.equal(fx.interactiveToast.hidden, false);
  assert.equal(fx.interactiveToast.querySelector('.event-toast-queue-badge'), null);
  assert.equal(fx.statusToast.hidden, false);

  fx.controller.clearInteractiveQueue({ includeActive: true });
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(fx.controller.hasActiveInteractive(), false);
  assert.equal(fx.statusToast.hidden, false);
});

test('photo-mode.css hides #interactive-toast during Photo Mode while keeping #event-toast and #connection-banner visible', () => {
  const photoCss = readFileSync(new URL('../src/photo-mode.css', import.meta.url), 'utf8');
  const hideRuleMatch = photoCss.match(/([^{}]+)\{\s*\/\*[\s\S]*?display:\s*none\s*!important;/);
  assert.ok(
    hideRuleMatch,
    'Expected Photo Mode display: none !important rule in src/photo-mode.css',
  );
  const selectors = hideRuleMatch[1];
  assert.match(selectors, /body\.photo-mode\s+#interactive-toast\b/);
  assert.match(selectors, /:not\(#event-toast\):not\(#connection-banner\)/);
});

test('applyHandRaisedState, handleIncomingRing, and handleIncomingGatherInvite suppress chimes in photoMode and dismiss hand-raise alert when lowered', () => {
  const handFnMatch = hudSrc.match(
    /function applyHandRaisedState\(id, raised, handRaisedAt = null\)\s*\{[\s\S]*?\n {2}\}/,
  );
  const alertFnMatch = hudSrc.match(/function handleIncomingAlert\([^)]*\)\s*\{[\s\S]*?\n {2}\}/);
  const ringFnMatch = hudSrc.match(/function handleIncomingRing\(packet\)\s*\{[\s\S]*?\n {2}\}/);
  const gatherFnMatch = hudSrc.match(
    /function handleIncomingGatherInvite\(packet\)\s*\{[\s\S]*?\n {2}\}/,
  );
  assert.ok(handFnMatch, 'Expected applyHandRaisedState in src/hud-session.js');
  assert.ok(alertFnMatch, 'Expected handleIncomingAlert in src/hud-session.js');
  assert.ok(ringFnMatch, 'Expected handleIncomingRing in src/hud-session.js');
  assert.ok(gatherFnMatch, 'Expected handleIncomingGatherInvite in src/hud-session.js');

  setLocale('en');
  let photoMode = true;
  let handSoundCalls = 0;
  let ringSoundCalls = 0;
  let ringToastCalls = 0;
  let gatherToastCalls = 0;
  const dismissedKeys = [];
  const others = new Map([
    [
      'peer-1',
      {
        id: 'peer-1',
        name: 'Elena',
        x: 1,
        north: 2,
        floor: 0,
        handRaised: false,
        handRaisedAt: null,
      },
    ],
  ]);

  const sandbox = {
    self: { id: 'self-1', name: 'Host' },
    others,
    blockedPeers: new Set(),
    quietMode: false,
    get photoMode() {
      return photoMode;
    },
    chatAlertsEnabled: true,
    rosterRows: new Map(),
    presenceCard: { open: false },
    rosterAreasDirty: false,
    document: { hidden: false },
    normalizeHandRaisedAt: (raised, raisedAt) => (raised ? (raisedAt ?? 1000) : null),
    world: { setLocalHandRaised() {}, setHandRaised() {} },
    updateRaiseHandUI() {},
    updatePresenceHandBadge() {},
    updateRosterRowVoice() {},
    syncRosterGroups() {},
    syncOpenVisitorCard() {},
    districtOf: () => 'Lantern Street',
    localizeRegion: (raw) => ({ location: raw }),
    resolveGatherAreaLabel: ({ rawArea }) => rawArea,
    locateVisitor() {},
    t,
    announcer: { announcePolite() {} },
    cocoAudio: {
      playHandRaiseAlert() {
        handSoundCalls += 1;
      },
      playRingAlert() {
        ringSoundCalls += 1;
      },
    },
    showToast: () => true,
    showRingToast: () => {
      ringToastCalls += 1;
    },
    showGatherInviteToast: () => {
      gatherToastCalls += 1;
    },
    dismissToastByKey: (key) => {
      dismissedKeys.push(key);
      return true;
    },
  };

  const applyHandRaisedState = vm.runInNewContext(`(${handFnMatch[0]})`, sandbox);
  const { handleIncomingRing, handleIncomingGatherInvite } = vm.runInNewContext(
    `${alertFnMatch[0]}\n${ringFnMatch[0]}\n${gatherFnMatch[0]}\n({ handleIncomingRing, handleIncomingGatherInvite })`,
    sandbox,
  );

  // During Photo Mode: chimes are suppressed for hand-raise, ring, and gather invite.
  applyHandRaisedState('peer-1', true, 1000);
  handleIncomingRing({ fromId: 'peer-1', fromName: 'Elena' });
  handleIncomingGatherInvite({ hostId: 'peer-1', hostName: 'Elena' });
  assert.equal(handSoundCalls, 0, 'hand-raise chime must be suppressed in Photo Mode');
  assert.equal(ringSoundCalls, 0, 'ring and gather chimes must be suppressed in Photo Mode');
  assert.equal(ringToastCalls, 1);
  assert.equal(gatherToastCalls, 1);

  // Lowering hand calls dismissToastByKey('hand-raise:peer-1').
  applyHandRaisedState('peer-1', false, null);
  assert.deepEqual(dismissedKeys, ['hand-raise:peer-1']);

  // Outside Photo Mode: chimes play normally.
  photoMode = false;
  applyHandRaisedState('peer-1', true, 2000);
  handleIncomingRing({ fromId: 'peer-1', fromName: 'Elena' });
  assert.equal(handSoundCalls, 1);
  assert.equal(ringSoundCalls, 1);
  handleIncomingGatherInvite({ hostId: 'peer-1', hostName: 'Elena' });
  assert.equal(ringSoundCalls, 2);
  assert.equal(gatherToastCalls, 2);
});

test('hud-session wires Photo Mode toast pause, peer block/leave key dismissal, and arrive() room-ID change cleanup', () => {
  // Photo Mode pauses/resumes interactive toasts instead of dismissing once.
  assert.match(hudSrc, /setInteractiveToastsPaused\(true, \{ restoreFocus: false \}\)/);
  assert.match(hudSrc, /if \(!photoMode\) \{\s*setInteractiveToastsPaused\(false\);\s*\}/);

  // setPeerBlocked, leave, applyQuietState, and applyPresenceState dismiss follow-invite:<id>.
  const blockFn = hudSrc.match(/function setPeerBlocked\([^)]*\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(blockFn, 'Expected setPeerBlocked in src/hud-session.js');
  assert.match(blockFn[0], /dismissToastByKey\(`hand-raise:\$\{id\}`\)/);
  assert.match(blockFn[0], /dismissToastByKey\(`ring:\$\{id\}`\)/);
  assert.match(blockFn[0], /dismissToastByKey\(`gather-invite:\$\{id\}`\)/);
  assert.match(blockFn[0], /dismissToastByKey\(`follow-invite:\$\{id\}`\)/);

  const leaveCase = hudSrc.match(/case 'leave':\s*\{[\s\S]*?break;\s*\}/);
  assert.ok(leaveCase, 'Expected leave packet handler in src/hud-session.js');
  assert.match(leaveCase[0], /dismissToastByKey\(`hand-raise:\$\{packet\.id\}`\)/);
  assert.match(leaveCase[0], /dismissToastByKey\(`ring:\$\{packet\.id\}`\)/);
  assert.match(leaveCase[0], /dismissToastByKey\(`gather-invite:\$\{packet\.id\}`\)/);
  assert.match(leaveCase[0], /dismissToastByKey\(`follow-invite:\$\{packet\.id\}`\)/);

  const quietFn = hudSrc.match(/function applyQuietState\([^)]*\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(quietFn, 'Expected applyQuietState in src/hud-session.js');
  assert.match(quietFn[0], /dismissToastByKey\(`follow-invite:\$\{id\}`\)/);

  const presenceFn = hudSrc.match(/function applyPresenceState\([^)]*\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(presenceFn, 'Expected applyPresenceState in src/hud-session.js');
  assert.match(presenceFn[0], /dismissToastByKey\(`follow-invite:\$\{id\}`\)/);

  // arrive() captures previousRoomId before setActiveRoomId and clears room-scoped toasts on room-ID change even when isRoomSwitch is false.
  const arriveFn = hudSrc.match(/function arrive\(packet, options = false\)\s*\{[\s\S]*?\n {2}\}/);
  assert.ok(arriveFn, 'Expected arrive() in src/hud-session.js');
  assert.match(
    arriveFn[0],
    /const previousRoomId = getActiveRoomId\(\);[\s\S]*?const roomChanged = Boolean\(\s*previousRoomId && assignedRoomId && previousRoomId !== assignedRoomId,\s*\);[\s\S]*?setActiveRoomId\(assignedRoomId\);/,
  );
  assert.match(
    arriveFn[0],
    /if \(isRoomSwitch \|\| roomChanged\) \{\s*dismissToastsByScope\('room', \{ restoreFocus: false \}\);\s*\}/,
  );
});

test('dismissToast (Escape) invokes onDismiss once, while dismissByKey, action click, and auto-dismiss expiry stay silent', () => {
  setLocale('en');
  const fx = createToastControllerHarness();
  let dismissCalls = 0;
  let actionCalls = 0;

  // 1. Escape dismissal (dismissToast()) invokes onDismiss once
  fx.controller.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [{ label: 'Follow', onAction: () => (actionCalls += 1) }],
    onDismiss: () => (dismissCalls += 1),
    key: 'follow-invite:mateo',
  });
  fx.controller.dismissToast();
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(dismissCalls, 1, 'Escape dismissal must invoke onDismiss once');

  // 2. Mouse dismiss button invokes onDismiss once (not twice)
  fx.controller.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [{ label: 'Follow', onAction: () => (actionCalls += 1) }],
    onDismiss: () => (dismissCalls += 1),
    key: 'follow-invite:mateo',
  });
  fx.interactiveToast.querySelector('.event-toast-dismiss').dispatch('click');
  assert.equal(dismissCalls, 2, 'Mouse dismiss must invoke onDismiss once');

  // 3. Programmatic dismissByKey does NOT invoke onDismiss
  fx.controller.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [{ label: 'Follow', onAction: () => (actionCalls += 1) }],
    onDismiss: () => (dismissCalls += 1),
    key: 'follow-invite:mateo',
  });
  assert.equal(fx.controller.dismissByKey('follow-invite:mateo'), true);
  assert.equal(dismissCalls, 2, 'Programmatic dismissByKey must remain silent');

  // 4. Action click does NOT invoke onDismiss
  fx.controller.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [{ label: 'Follow', onAction: () => (actionCalls += 1) }],
    onDismiss: () => (dismissCalls += 1),
    key: 'follow-invite:mateo',
  });
  fx.interactiveToast.querySelector('.event-toast-action').dispatch('click');
  assert.equal(actionCalls, 1);
  assert.equal(dismissCalls, 2, 'Action click must not invoke onDismiss');

  // 5. Auto-dismiss interactive toast renders progress bar and expires silently without invoking onDismiss
  fx.controller.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [{ label: 'Follow', onAction: () => (actionCalls += 1) }],
    onDismiss: () => (dismissCalls += 1),
    durationMs: 60_000,
    autoDismiss: true,
    key: 'follow-invite:mateo',
  });
  assert.ok(
    fx.interactiveToast.querySelector('.event-toast-progress'),
    'autoDismiss interactive toast must render slim progress track',
  );
  assert.ok(
    fx.interactiveToast.querySelector('.event-toast-progress-bar'),
    'autoDismiss interactive toast must render progress bar',
  );
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 60_000);

  fx.flushTimers();
  assert.equal(fx.interactiveToast.hidden, true);
  assert.equal(dismissCalls, 2, 'auto-dismiss expiry must not invoke onDismiss');

  // 6. Standard interactive toasts without autoDismiss (e.g. ring/gather/knock) stay persistent with no progress bar
  fx.controller.showToast('Sol rang you', 'Near Plaza', {
    actionLabel: 'Locate',
    onAction: () => {},
    durationMs: 7000,
    key: 'ring:sol',
  });
  assert.equal(fx.interactiveToast.querySelector('.event-toast-progress'), null);
  assert.equal(fx.interactiveToast.querySelector('.event-toast-keep-open'), null);
  assert.equal(fx.timers.size, 0);
});

test('timed interactive toasts pause on hover/focus with remaining time, offer localized keep-open toggle, and expose reduced-motion CSS rules', () => {
  // 1. Keep-open i18n keys exist in EN and KO and satisfy WCAG 2.5.3 Label in Name
  for (const [labelKey, ariaKey] of [
    ['toast.keepOpen', 'toast.keepOpenAria'],
    ['toast.keptOpen', 'toast.keptOpenAria'],
  ]) {
    assert.ok(MESSAGES_EN_HUD[labelKey], `Missing EN key: ${labelKey}`);
    assert.ok(MESSAGES_EN_HUD[ariaKey], `Missing EN key: ${ariaKey}`);
    assert.ok(MESSAGES_KO_HUD[labelKey], `Missing KO key: ${labelKey}`);
    assert.ok(MESSAGES_KO_HUD[ariaKey], `Missing KO key: ${ariaKey}`);
    assert.ok(
      MESSAGES_EN_HUD[ariaKey].toLowerCase().startsWith(MESSAGES_EN_HUD[labelKey].toLowerCase()),
      `EN ${ariaKey} must start with visible ${labelKey} (WCAG 2.5.3)`,
    );
    assert.ok(
      MESSAGES_KO_HUD[ariaKey].startsWith(MESSAGES_KO_HUD[labelKey]),
      `KO ${ariaKey} must start with visible ${labelKey} (WCAG 2.5.3)`,
    );
  }

  // 2. Hover and keyboard focus pause countdown and resume remaining time accurately
  setLocale('en');
  let now = 10_000;
  const fx = createToastControllerHarness({ nowFn: () => now });
  fx.controller.showToast('Mateo invited you to follow', 'At Plaza', {
    actions: [
      { label: 'Follow', onAction: () => {} },
      { label: 'Jump to', onAction: () => {}, secondary: true },
    ],
    durationMs: 60_000,
    autoDismiss: true,
    key: 'follow-invite:mateo',
  });

  // Tab order: action buttons -> keep-open -> dismiss
  const actionsWrap = fx.interactiveToast.querySelector('.event-toast-actions');
  assert.ok(actionsWrap, 'expected .event-toast-actions container');
  assert.deepEqual(
    actionsWrap.children.map((el) => el.className),
    [
      'event-toast-action',
      'event-toast-action event-toast-action-secondary',
      'event-toast-keep-open',
      'event-toast-dismiss',
    ],
  );
  assert.equal(fx.interactiveToast.getAttribute('data-timer-paused'), null);
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 60_000);

  // Advance 15s, then hover -> pauses timer with 45s remaining and sets data-timer-paused="true"
  now += 15_000;
  fx.interactiveToast.dispatch('mouseenter');
  assert.equal(fx.interactiveToast.getAttribute('data-timer-paused'), 'true');
  assert.equal(fx.timers.size, 0);

  // Time passing while hovered does not consume remaining time
  now += 20_000;
  fx.interactiveToast.dispatch('mouseleave');
  assert.equal(fx.interactiveToast.getAttribute('data-timer-paused'), null);
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 45_000);

  // Advance 10s, then focus inside toast -> pauses with 35s remaining
  now += 10_000;
  const followBtn = fx.interactiveToast.querySelectorAll('.event-toast-action')[0];
  const keepOpenBtn = fx.interactiveToast.querySelector('.event-toast-keep-open');
  fx.interactiveToast.dispatch('focusin', { relatedTarget: fx.inviteBtn });
  assert.equal(fx.interactiveToast.getAttribute('data-timer-paused'), 'true');
  assert.equal(fx.timers.size, 0);

  // Moving focus between buttons inside #interactive-toast keeps timer paused
  fx.interactiveToast.dispatch('focusout', { relatedTarget: keepOpenBtn });
  assert.equal(fx.interactiveToast.getAttribute('data-timer-paused'), 'true');
  assert.equal(fx.timers.size, 0);

  // Leaving focus to outside element resumes timer with 35s remaining
  now += 25_000;
  fx.interactiveToast.dispatch('focusout', { relatedTarget: fx.inviteBtn });
  assert.equal(fx.interactiveToast.getAttribute('data-timer-paused'), null);
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 35_000);

  // 3. Keep-open button turns off auto-dismiss, removes progress bar, and updates locale
  assert.equal(keepOpenBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(keepOpenBtn.textContent, 'Keep open');
  assert.equal(keepOpenBtn.getAttribute('aria-label'), 'Keep open: Mateo invited you to follow');

  keepOpenBtn.dispatch('click');
  assert.equal(keepOpenBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(keepOpenBtn.textContent, 'Kept open');
  assert.equal(keepOpenBtn.getAttribute('aria-label'), 'Kept open: Mateo invited you to follow');
  assert.equal(fx.timers.size, 0);
  assert.equal(fx.interactiveToast.querySelector('.event-toast-progress'), null);
  assert.equal(fx.interactiveToast.getAttribute('data-timer-paused'), null);

  // Refreshing locale updates keep-open button text & aria-label in KO and back to EN
  setLocale('ko');
  fx.controller.refreshInteractiveLocale();
  assert.equal(keepOpenBtn.textContent, '계속 표시 중');
  assert.equal(keepOpenBtn.getAttribute('aria-label'), '계속 표시 중: Mateo invited you to follow');

  // Toggling keep-open back off restores progress bar and timer
  setLocale('en');
  fx.controller.refreshInteractiveLocale();
  keepOpenBtn.dispatch('click');
  assert.equal(keepOpenBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(keepOpenBtn.textContent, 'Keep open');
  assert.ok(fx.interactiveToast.querySelector('.event-toast-progress-bar'));
  assert.equal(fx.timers.size, 1);
  assert.ok(followBtn);

  // 4. CSS rules pause progress bar on data-timer-paused and disable animation under reduced/paused motion
  const toastsCss = readFileSync(new URL('../src/hud-toasts.css', import.meta.url), 'utf8');
  assert.match(
    toastsCss,
    /#interactive-toast\[data-timer-paused="true"\]\s+\.event-toast-progress-bar\s*\{[^}]*animation-play-state:\s*paused;/,
  );
  assert.match(
    toastsCss,
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*?\.event-toast-progress-bar\s*\{[^}]*animation:\s*none;/,
  );
  assert.match(
    toastsCss,
    /html\[data-motion="paused"\]\s+\.event-toast-progress-bar\s*\{[^}]*animation:\s*none;/,
  );
});
