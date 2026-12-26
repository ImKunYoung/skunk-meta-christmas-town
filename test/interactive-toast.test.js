import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createAnnouncer, formatToastAnnouncement } from '../src/announcer.js';
import { createHudOverlayManager, isEditableTarget } from '../src/hud-controls.js';
import { setLocale, t } from '../src/i18n.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';

const hudSrc = readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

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
    isControlsHelpOpen: () => controlsHelpOpen,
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

test('src/hud-session.js implements persistent interactive toasts with dismiss button, ARIA region, and focus restoration', () => {
  assert.match(hudSrc, /if \(!hasAction && hasActiveInteractiveToast\(\)\)/);
  assert.match(hudSrc, /eventToast\.setAttribute\('role', 'region'\)/);
  assert.match(hudSrc, /eventToast\.setAttribute\('aria-label', t\('toast\.regionAria'\)\)/);
  assert.match(hudSrc, /dismissBtn\.className = 'event-toast-dismiss'/);
  assert.match(hudSrc, /if \(!hasAction\) \{\s*toastTimer = setTimeout/);
  assert.match(hudSrc, /restoreFocusBeforeHide\(eventToast,/);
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
