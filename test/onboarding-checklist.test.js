import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createDeferredLoader } from '../src/deferred-loader.js';
import { createSoloBannerController } from '../src/hud-controls.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';
import {
  createOnboardingChecklistController,
  ONBOARDING_STEPS,
  ONBOARDING_STORAGE_KEY,
} from '../src/onboarding-checklist.js';

const hudShellJs = fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
const hudOnboardingJs = fs.readFileSync(
  new URL('../src/hud-onboarding.js', import.meta.url),
  'utf8',
);
const hudSettingsJs = fs.readFileSync(
  new URL('../src/hud-settings-popover.js', import.meta.url),
  'utf8',
);
const hudShellCss =
  fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8') +
  '\n' +
  fs.readFileSync(new URL('../src/hud-onboarding.css', import.meta.url), 'utf8');
const hudSessionJs = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

const HANGUL = /[가-힣]/;

function createMockElement(tag, { id = '', interactive = false } = {}) {
  const listeners = new Map();
  const attrs = new Map();
  const children = [];
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    textContent: '',
    dataset: {},
    parentElement: null,
    children,
    focused: false,
    interactive,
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
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    emit(type, event = {}) {
      for (const fn of listeners.get(type) ?? []) {
        fn({ type, target: el, ...event });
      }
    },
    addChild(child) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    contains(target) {
      if (!target) return false;
      if (target === el) return true;
      return children.some((child) => child.contains(target));
    },
    focus() {
      el.focused = true;
      if (el._doc) el._doc.activeElement = el;
    },
  };
  return el;
}

function createChecklistFixture({
  storage = new Map(),
  throwingStorage = false,
  coarse = false,
  compact = null,
  reducedMotion = false,
  autoDismissMs = 2600,
  reducedMotionAutoDismissMs = 3600,
} = {}) {
  const doc = { activeElement: null };
  const worldFallback = createMockElement('canvas', { id: 'world', interactive: true });
  worldFallback._doc = doc;

  const element = createMockElement('section', { id: 'onboarding-checklist' });
  element._doc = doc;
  element.hidden = true;

  const toggleButton = element.addChild(
    createMockElement('button', { id: 'onboarding-toggle-btn', interactive: true }),
  );
  toggleButton._doc = doc;
  const titleEl = toggleButton.addChild(
    createMockElement('span', { id: 'onboarding-checklist-title' }),
  );
  const progressEl = toggleButton.addChild(
    createMockElement('span', { id: 'onboarding-checklist-progress' }),
  );
  const bodyEl = element.addChild(createMockElement('div', { id: 'onboarding-checklist-body' }));
  bodyEl._doc = doc;
  const completeEl = bodyEl.addChild(createMockElement('p', { id: 'onboarding-complete-msg' }));
  completeEl.hidden = true;

  const helpButton = element.addChild(
    createMockElement('button', { id: 'onboarding-help-btn', interactive: true }),
  );
  helpButton._doc = doc;
  const dismissButton = element.addChild(
    createMockElement('button', { id: 'onboarding-dismiss-btn', interactive: true }),
  );
  dismissButton._doc = doc;

  const stepElements = {};
  for (const stepId of ONBOARDING_STEPS) {
    const item = bodyEl.addChild(createMockElement('li', { id: `onboarding-step-${stepId}` }));
    const title = item.addChild(
      createMockElement('span', { id: `onboarding-step-${stepId}-title` }),
    );
    const hint = item.addChild(createMockElement('span', { id: `onboarding-step-${stepId}-hint` }));
    const iconUse = item.addChild(
      createMockElement('use', { id: `onboarding-step-${stepId}-icon` }),
    );
    const status = item.addChild(
      createMockElement('span', { id: `onboarding-step-${stepId}-status` }),
    );
    stepElements[stepId] = { item, title, hint, iconUse, status };
  }

  const announcements = [];
  const announcer = {
    announcePolite(message) {
      announcements.push(message);
    },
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
  const flushTimers = () => {
    const pending = [...timers.entries()];
    timers.clear();
    for (const [, entry] of pending) entry.fn();
  };

  let isCoarse = coarse;
  let isCompact = compact == null ? coarse : compact;
  let isReduced = reducedMotion;
  let focusRestoredCount = 0;

  const readStorage = (key) => {
    if (throwingStorage) throw new Error('storage blocked');
    return storage.has(key) ? storage.get(key) : null;
  };
  const writeStorage = (key, value) => {
    if (throwingStorage) throw new Error('quota exceeded');
    storage.set(key, value);
  };

  const controller = createOnboardingChecklistController({
    element,
    titleEl,
    progressEl,
    completeEl,
    toggleButton,
    bodyEl,
    stepElements,
    helpButton,
    dismissButton,
    readStorage,
    writeStorage,
    t,
    announcer,
    isCoarsePointer: () => isCoarse,
    isCompactLayout: () => isCompact,
    isReducedMotion: () => isReduced,
    doc,
    onRestoreFocus: () => {
      focusRestoredCount += 1;
      worldFallback.focus();
    },
    autoDismissMs,
    reducedMotionAutoDismissMs,
    setTimer,
    clearTimer,
  });

  return {
    controller,
    element,
    titleEl,
    progressEl,
    completeEl,
    toggleButton,
    bodyEl,
    helpButton,
    dismissButton,
    stepElements,
    announcements,
    timers,
    flushTimers,
    storage,
    doc,
    worldFallback,
    setCoarse(next) {
      isCoarse = next;
    },
    setCompact(next) {
      isCompact = next;
    },
    setReduced(next) {
      isReduced = next;
    },
    getFocusRestoredCount() {
      return focusRestoredCount;
    },
  };
}

test('HUD shell markup, CSS rules, and hud-session wiring satisfy onboarding checklist guardrails', () => {
  assert.match(
    hudOnboardingJs,
    /<section id="onboarding-checklist" class="onboarding-checklist plaque"[^>]*hidden>[\s\S]*?id="onboarding-help-btn"[\s\S]*?id="onboarding-dismiss-btn"[\s\S]*?id="onboarding-step-move"[\s\S]*?id="onboarding-step-map"[\s\S]*?id="onboarding-step-communicate"[\s\S]*?id="onboarding-step-emote"[\s\S]*?id="onboarding-complete-msg"/,
  );
  for (const stepId of ONBOARDING_STEPS) {
    assert.match(
      hudOnboardingJs,
      new RegExp(`<span id="onboarding-step-${stepId}-status" class="sr-only"><\\/span>`),
      `expected .sr-only status span without data-i18n for step ${stepId}`,
    );
    assert.match(
      hudSessionJs,
      new RegExp(`status:\\s*get\\('onboarding-step-${stepId}-status'\\)`),
      `expected hud-session.js status binding for step ${stepId}`,
    );
  }
  assert.match(
    hudSettingsJs,
    /<button id="controls-help-toggle"[\s\S]*?<button id="onboarding-replay-toggle"[^>]*class="button-quiet settings-item reflow-btn"[^>]*>[\s\S]*?data-i18n="hud\.onboardingReplay"/,
  );
  assert.match(hudOnboardingJs, /<button id="onboarding-help-btn"[^>]*target-min/);
  assert.match(hudOnboardingJs, /<button id="onboarding-dismiss-btn"[^>]*target-min/);
  assert.match(hudShellCss, /#hud \.onboarding-checklist/);
  assert.match(
    hudShellCss,
    /\.onboarding-help-btn,\s*\.onboarding-dismiss-btn\s*\{[\s\S]*?min-width:\s*var\(--target-min\);[\s\S]*?min-height:\s*var\(--target-min\);/,
  );

  // Verify live action hooks in hud-session.js
  assert.match(hudSessionJs, /(?:onboardingChecklist\??|ctrl)\.showOnArrival\(/);
  assert.match(
    hudSessionJs,
    /(?:onboardingChecklist\??\.completeStep|completeOnboardingStep)\('move'\)/,
  );
  assert.match(
    hudSessionJs,
    /(?:onboardingChecklist\??\.completeStep|completeOnboardingStep)\('map'\)/,
  );
  assert.match(
    hudSessionJs,
    /(?:onboardingChecklist\??\.completeStep|completeOnboardingStep)\('communicate'\)/,
  );
  assert.match(
    hudSessionJs,
    /(?:onboardingChecklist\??\.completeStep|completeOnboardingStep)\('emote'\)/,
  );
  assert.match(hudSessionJs, /onboardingChecklist\??\.setInputMode\(coarsePointer\.matches\)/);
  assert.match(hudSessionJs, /onboardingChecklist\??\.refreshLocale\(\)/);
  assert.match(hudSessionJs, /(?:onboardingChecklist\??|ctrl)\.replay\(\)/);
  assert.match(hudSessionJs, /onboardingChecklist\??\.hide\(\)/);
});

test('controller shows on first arrival, ignores reconnect/room-switch, completes all four steps, persists, and auto-dismisses', () => {
  setLocale('en');
  const fx = createChecklistFixture();

  // Suppressed on reconnect or room switch
  assert.equal(fx.controller.showOnArrival({ isReconnect: true, isRoomSwitch: false }), false);
  assert.equal(fx.element.hidden, true);
  assert.equal(fx.controller.showOnArrival({ isReconnect: false, isRoomSwitch: true }), false);
  assert.equal(fx.element.hidden, true);

  // Shown on initial arrival
  assert.equal(fx.controller.showOnArrival({ isReconnect: false, isRoomSwitch: false }), true);
  assert.equal(fx.element.hidden, false);
  assert.equal(fx.controller.isVisible(), true);
  assert.equal(fx.progressEl.textContent, '0 / 4');
  assert.equal(fx.element.dataset.state, 'active');
  assert.equal(fx.element.dataset.inputMode, 'desktop');
  for (const stepId of ONBOARDING_STEPS) {
    assert.equal(fx.stepElements[stepId].status.textContent, t('onboarding.stepStatusRemaining'));
  }

  // Unknown step is ignored
  assert.equal(fx.controller.completeStep('unknown'), false);

  // Complete steps 1..3
  assert.equal(fx.controller.completeStep('move'), true);
  assert.equal(fx.controller.completeStep('move'), false); // idempotent
  assert.equal(fx.stepElements.move.item.dataset.done, 'true');
  assert.equal(fx.stepElements.move.iconUse.getAttribute('href'), '#icon-check');
  assert.equal(fx.stepElements.move.status.textContent, t('onboarding.stepStatusCompleted'));
  assert.equal(fx.stepElements.map.status.textContent, t('onboarding.stepStatusRemaining'));
  assert.equal(fx.progressEl.textContent, '1 / 4');
  assert.equal(fx.announcements.at(-1), 'Completed: Move around (1 of 4)');

  assert.equal(fx.controller.completeStep('map'), true);
  assert.equal(fx.controller.completeStep('communicate'), true);
  assert.equal(fx.progressEl.textContent, '3 / 4');
  assert.equal(fx.controller.isDone(), false);

  // Completing 4th step enters complete state, persists immediately, and schedules auto-dismiss
  assert.equal(fx.controller.completeStep('emote'), true);
  assert.equal(fx.progressEl.textContent, '4 / 4');
  for (const stepId of ONBOARDING_STEPS) {
    assert.equal(fx.stepElements[stepId].status.textContent, t('onboarding.stepStatusCompleted'));
  }
  assert.equal(fx.element.dataset.state, 'complete');
  assert.equal(fx.completeEl.hidden, false);
  assert.equal(fx.controller.isComplete(), true);
  assert.equal(fx.controller.isDone(), true);
  assert.equal(fx.storage.get(ONBOARDING_STORAGE_KEY), '1');
  assert.equal(fx.announcements.at(-1), t('onboarding.completeAnnounce'));
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 2600);

  // Hovering pauses auto-dismiss; leaving reschedules it
  fx.element.emit('mouseenter');
  assert.equal(fx.timers.size, 0);
  fx.element.emit('mouseleave');
  assert.equal(fx.timers.size, 1);

  // Flushing timer hides card
  fx.flushTimers();
  assert.equal(fx.element.hidden, true);
  assert.equal(fx.controller.isVisible(), false);

  // Subsequent arrival stays hidden because persistedDone is true
  assert.equal(fx.controller.showOnArrival({ isReconnect: false, isRoomSwitch: false }), false);
  assert.equal(fx.element.hidden, true);

  fx.controller.destroy();
});

test('manual dismiss persists completion, restores focus safely, and announces politely', () => {
  setLocale('en');
  const fx = createChecklistFixture();
  fx.controller.showOnArrival();
  fx.dismissButton.focus();
  assert.equal(fx.doc.activeElement, fx.dismissButton);

  fx.controller.dismiss();
  assert.equal(fx.element.hidden, true);
  assert.equal(fx.controller.isDone(), true);
  assert.equal(fx.storage.get(ONBOARDING_STORAGE_KEY), '1');
  assert.equal(fx.getFocusRestoredCount(), 1);
  assert.equal(fx.doc.activeElement, fx.worldFallback);
  assert.equal(fx.announcements.at(-1), t('onboarding.dismissedAnnounce'));

  fx.controller.destroy();
});

test('coordinates with solo welcome banner so two welcome banners never stack', () => {
  setLocale('en');
  const storage = new Map();
  const soloEl = createMockElement('div', { id: 'solo-welcome-banner' });
  soloEl.hidden = true;
  const soloBanner = createSoloBannerController({ element: soloEl, autoDismissMs: 0 });
  const fx = createChecklistFixture({ storage });

  // First-time visitor in solo room: onboarding shows, solo banner stays hidden
  const shown = fx.controller.showOnArrival({ isReconnect: false, isRoomSwitch: false });
  assert.equal(shown, true);
  if (shown) {
    soloBanner.reset();
  } else {
    soloBanner.show({ hasOthers: false, isReconnect: false });
  }
  assert.equal(fx.controller.isVisible(), true);
  assert.equal(soloBanner.isVisible(), false);

  // Returning visitor in solo room: onboarding suppressed, solo banner shows
  fx.controller.dismiss();
  const shownAgain = fx.controller.showOnArrival({ isReconnect: false, isRoomSwitch: false });
  assert.equal(shownAgain, false);
  if (!shownAgain) {
    soloBanner.show({ hasOthers: false, isReconnect: false });
  }
  assert.equal(fx.controller.isVisible(), false);
  assert.equal(soloBanner.isVisible(), true);

  // Replaying onboarding from Settings dismisses solo banner first
  soloBanner.dismiss();
  fx.controller.replay();
  assert.equal(soloBanner.isVisible(), false);
  assert.equal(fx.controller.isVisible(), true);

  fx.controller.destroy();
  soloBanner.destroy();
});

test('adapts hints dynamically for desktop vs touch input and refreshes on EN/KO locale change', () => {
  setLocale('en');
  const fx = createChecklistFixture({ coarse: false });
  fx.controller.showOnArrival();

  assert.equal(fx.stepElements.move.hint.textContent, t('onboarding.stepMoveDesktop'));
  assert.equal(fx.stepElements.map.hint.textContent, t('onboarding.stepMapDesktop'));
  assert.equal(fx.element.dataset.inputMode, 'desktop');

  fx.controller.setInputMode(true);
  assert.equal(fx.stepElements.move.hint.textContent, t('onboarding.stepMoveTouch'));
  assert.equal(fx.stepElements.map.hint.textContent, t('onboarding.stepMapTouch'));
  assert.equal(fx.stepElements.communicate.hint.textContent, t('onboarding.stepCommunicateTouch'));
  assert.equal(fx.stepElements.emote.hint.textContent, t('onboarding.stepEmoteTouch'));
  assert.equal(fx.element.dataset.inputMode, 'touch');

  setLocale('ko');
  fx.controller.completeStep('move');
  fx.controller.refreshLocale();
  assert.equal(fx.titleEl.textContent, t('onboarding.title'));
  assert.equal(fx.stepElements.move.hint.textContent, t('onboarding.stepMoveTouch'));
  assert.equal(fx.stepElements.move.status.textContent, t('onboarding.stepStatusCompleted'));
  assert.equal(fx.stepElements.map.status.textContent, t('onboarding.stepStatusRemaining'));
  assert.ok(HANGUL.test(fx.titleEl.textContent));
  assert.ok(HANGUL.test(fx.stepElements.move.hint.textContent));
  assert.ok(HANGUL.test(fx.stepElements.move.status.textContent));
  assert.ok(HANGUL.test(fx.stepElements.map.status.textContent));

  fx.controller.setInputMode(false);
  assert.equal(fx.stepElements.move.hint.textContent, t('onboarding.stepMoveDesktop'));
  assert.ok(HANGUL.test(fx.stepElements.move.hint.textContent));

  setLocale('en');
  fx.controller.refreshLocale();
  assert.equal(fx.stepElements.move.status.textContent, t('onboarding.stepStatusCompleted'));
  assert.equal(fx.stepElements.map.status.textContent, t('onboarding.stepStatusRemaining'));
  fx.controller.destroy();
});

test('replay resets progress, clears persistence, announces politely, and respects reduced-motion timer', () => {
  setLocale('en');
  const storage = new Map([[ONBOARDING_STORAGE_KEY, '1']]);
  const fx = createChecklistFixture({ storage, reducedMotion: true });

  // Initially persisted done
  assert.equal(fx.controller.isDone(), true);
  assert.equal(fx.controller.showOnArrival(), false);

  // Replay reopens with fresh progress
  assert.equal(fx.controller.replay(), true);
  assert.equal(fx.controller.isVisible(), true);
  assert.equal(fx.controller.isDone(), false);
  assert.equal(fx.storage.get(ONBOARDING_STORAGE_KEY), '');
  assert.deepEqual(fx.controller.getCompletedSteps(), []);
  assert.equal(fx.progressEl.textContent, '0 / 4');
  for (const stepId of ONBOARDING_STEPS) {
    assert.equal(fx.stepElements[stepId].status.textContent, t('onboarding.stepStatusRemaining'));
  }
  assert.equal(fx.announcements.at(-1), t('onboarding.replayedAnnounce'));

  // Completing all 4 under reduced motion uses reducedMotionAutoDismissMs
  for (const stepId of ONBOARDING_STEPS) {
    fx.controller.completeStep(stepId);
  }
  assert.equal(fx.timers.size, 1);
  assert.equal([...fx.timers.values()][0].ms, 3600);

  fx.controller.destroy();
});

test('degrades gracefully when localStorage throws errors', () => {
  setLocale('en');
  const fx = createChecklistFixture({ throwingStorage: true });

  assert.equal(fx.controller.isDone(), false);
  assert.equal(fx.controller.showOnArrival(), true);
  assert.equal(fx.controller.isVisible(), true);

  // Dismissing updates in-memory state without throwing
  fx.controller.dismiss();
  assert.equal(fx.controller.isDone(), true);
  assert.equal(fx.controller.showOnArrival(), false);

  // Replay resets in-memory state without throwing
  assert.equal(fx.controller.replay(), true);
  assert.equal(fx.controller.isDone(), false);
  assert.equal(fx.controller.isVisible(), true);

  fx.controller.destroy();
});

test('handles stepElements entries that omit status node without throwing', () => {
  setLocale('en');
  const element = createMockElement('section', { id: 'onboarding-checklist' });
  element.hidden = true;
  const moveItem = element.addChild(createMockElement('li', { id: 'onboarding-step-move' }));
  const controller = createOnboardingChecklistController({
    element,
    stepElements: {
      move: { item: moveItem },
    },
    t,
  });

  assert.equal(controller.showOnArrival(), true);
  assert.equal(controller.completeStep('move'), true);
  assert.equal(moveItem.dataset.done, 'true');
  controller.refreshLocale();
  controller.destroy();
});

test('EN and KO onboarding i18n keys have full parity, matching placeholders, and proper scripts', () => {
  const keys = Object.keys(MESSAGES.en).filter(
    (k) => k === 'hud.onboardingReplay' || k.startsWith('onboarding.'),
  );
  assert.ok(keys.length >= 20, `expected at least 20 onboarding i18n keys, got ${keys.length}`);

  for (const key of keys) {
    const en = MESSAGES.en[key];
    const ko = MESSAGES.ko[key];
    assert.equal(typeof en, 'string', `missing EN key ${key}`);
    assert.equal(typeof ko, 'string', `missing KO key ${key}`);
    assert.ok(en.trim().length > 0, `empty EN key ${key}`);
    assert.ok(ko.trim().length > 0, `empty KO key ${key}`);
    assert.ok(!HANGUL.test(en), `Hangul leaked in EN key ${key}: ${en}`);
    assert.ok(HANGUL.test(ko), `expected Hangul in KO key ${key}: ${ko}`);

    const enPlaceholders = [...en.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    const koPlaceholders = [...ko.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    assert.deepEqual(koPlaceholders, enPlaceholders, `placeholder mismatch for ${key}`);
  }
});

test('compact and touch viewports default to collapsed onboarding pill, toggle aria-expanded cleanly, and restore focus on collapse', () => {
  setLocale('en');
  const fx = createChecklistFixture({ coarse: true, compact: true });

  assert.equal(fx.controller.showOnArrival(), true);
  assert.equal(fx.controller.isCollapsed(), true);
  assert.equal(fx.controller.isCompact(), true);
  assert.equal(fx.element.dataset.collapsed, 'true');
  assert.equal(fx.toggleButton.getAttribute('aria-expanded'), 'false');
  assert.equal(fx.bodyEl.hidden, true);

  // Live step progress still updates while collapsed
  assert.equal(fx.controller.completeStep('move'), true);
  assert.equal(fx.progressEl.textContent, '1 / 4');
  assert.equal(fx.controller.isCollapsed(), true);

  // Expanding reveals the body and updates aria-expanded
  assert.equal(fx.controller.toggleCollapsed(), true);
  assert.equal(fx.controller.isCollapsed(), false);
  assert.equal(fx.element.dataset.collapsed, 'false');
  assert.equal(fx.toggleButton.getAttribute('aria-expanded'), 'true');
  assert.equal(fx.bodyEl.hidden, false);

  // Collapsing while focus is on helpButton restores focus to toggleButton
  fx.helpButton.focus();
  assert.equal(fx.doc.activeElement, fx.helpButton);
  assert.equal(fx.controller.toggleCollapsed(), false);
  assert.equal(fx.controller.isCollapsed(), true);
  assert.equal(fx.toggleButton.getAttribute('aria-expanded'), 'false');
  assert.equal(fx.bodyEl.hidden, true);
  assert.equal(fx.doc.activeElement, fx.toggleButton);

  // Switching to desktop viewport restores expanded 2x2 card layout
  fx.setCompact(false);
  fx.controller.setCompactLayout(false);
  assert.equal(fx.controller.isCollapsed(), false);
  assert.equal(fx.toggleButton.getAttribute('aria-expanded'), 'true');
  assert.equal(fx.bodyEl.hidden, false);

  fx.controller.destroy();
});

test('hoists #event-toast into dedicated non-clipping #hud-toast-slot outside #hud-stack', () => {
  const hudStackSection = hudShellJs.match(
    /<div id="hud-stack"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*\n\s*<div class="hud-bottom-center"/,
  );
  assert.ok(
    hudStackSection,
    'expected #hud-stack inside .hud-top before .hud-bottom-center in hud-shell.js',
  );
  assert.doesNotMatch(
    hudStackSection[1],
    /id="(event|interactive)-toast"/,
    '#event-toast and #interactive-toast must not remain inside scrollable #hud-stack',
  );
  const hudToastsJs = fs.readFileSync(new URL('../src/hud-toasts.js', import.meta.url), 'utf8');
  const hudToastsCss = fs.readFileSync(new URL('../src/hud-toasts.css', import.meta.url), 'utf8');
  assert.match(
    hudToastsJs,
    /<div id="hud-toast-slot" class="hud-toast-slot">\s*<div id="interactive-toast" class="event-toast event-toast-interactive plaque" hidden><\/div>\s*<div id="event-toast" class="event-toast plaque" hidden><\/div>\s*<\/div>/,
    'expected #interactive-toast and #event-toast inside #hud-toast-slot',
  );
  assert.match(
    hudToastsCss,
    /\.hud-toast-slot\s*\{[\s\S]*?flex-shrink:\s*0;[\s\S]*?pointer-events:\s*none;/,
    'expected .hud-toast-slot to set flex-shrink: 0 and pointer-events: none',
  );
  assert.match(
    hudOnboardingJs,
    /<button id="onboarding-toggle-btn"[^>]*aria-expanded="true"[^>]*aria-controls="onboarding-checklist-body"/,
    'expected #onboarding-toggle-btn with aria-expanded and aria-controls',
  );
});

test('completeOnboardingStep is a safe no-op when deferred loader is idle and buffers steps only while load is in flight', async () => {
  setLocale('en');
  const fx = createChecklistFixture();
  const pendingOnboardingSteps = new Set();
  let onboardingChecklist = null;

  let resolveLoad;
  const loadPromise = new Promise((resolve) => {
    resolveLoad = resolve;
  });

  const ensureOnboardingChecklist = createDeferredLoader(
    () =>
      loadPromise.then(() => {
        onboardingChecklist = fx.controller;
        return onboardingChecklist;
      }),
    {
      fallback: null,
      onError() {
        pendingOnboardingSteps.clear();
      },
    },
  );

  function completeOnboardingStep(stepId) {
    if (onboardingChecklist) {
      onboardingChecklist.completeStep(stepId);
    } else if (ensureOnboardingChecklist.isPending()) {
      pendingOnboardingSteps.add(stepId);
    }
  }

  function flushPendingOnboardingSteps() {
    if (!onboardingChecklist || pendingOnboardingSteps.size === 0) return;
    for (const stepId of pendingOnboardingSteps) {
      onboardingChecklist.completeStep(stepId);
    }
    pendingOnboardingSteps.clear();
  }

  // Returning visitor / idle loader: no TypeError and no buffering
  assert.equal(ensureOnboardingChecklist.isPending(), false);
  assert.doesNotThrow(() => {
    completeOnboardingStep('map');
    completeOnboardingStep('move');
    completeOnboardingStep('emote');
    completeOnboardingStep('communicate');
  });
  assert.equal(pendingOnboardingSteps.size, 0);

  // In-flight load: steps buffer until checklist loads and shows on arrival
  const loading = ensureOnboardingChecklist();
  assert.equal(ensureOnboardingChecklist.isPending(), true);
  completeOnboardingStep('map');
  completeOnboardingStep('move');
  assert.deepEqual([...pendingOnboardingSteps], ['map', 'move']);

  resolveLoad();
  const ctrl = await loading;
  assert.equal(ensureOnboardingChecklist.isPending(), false);
  assert.equal(ctrl, fx.controller);

  const shown = ctrl.showOnArrival({ isReconnect: false, isRoomSwitch: false });
  assert.equal(shown, true);
  flushPendingOnboardingSteps();
  assert.equal(pendingOnboardingSteps.size, 0);
  assert.deepEqual(ctrl.getCompletedSteps().sort(), ['map', 'move']);

  // Source wiring clears pendingOnboardingSteps when showOnArrival returns false
  assert.match(
    hudSessionJs,
    /if\s*\(shownOnboarding\)\s*\{\s*flushPendingOnboardingSteps\(\);\s*\}\s*else\s*\{\s*pendingOnboardingSteps\.clear\(\);/,
    'expected hud-session.js to clear pendingOnboardingSteps when showOnArrival returns false',
  );

  fx.controller.destroy();
});

test('defers onboarding checklist inside a private meeting zone, buffers steps, and reveals on zone exit', async () => {
  setLocale('en');
  const storage = new Map();
  const soloEl = createMockElement('div', { id: 'solo-welcome-banner' });
  soloEl.hidden = true;
  const soloBanner = createSoloBannerController({ element: soloEl, autoDismissMs: 0 });
  const fx = createChecklistFixture({ storage });

  const { createVoiceZoneShellController } = await import('../src/voice-zone-shell.js');
  const { DEFAULT_PRIVATE_VOICE_ZONES } = await import('../src/voice-range.js');
  const meetingZone = DEFAULT_PRIVATE_VOICE_ZONES.find((z) => z.id === 'meeting-consejo');
  assert.ok(meetingZone, 'expected meeting-consejo private voice zone');

  let onboardingChecklist = null;
  const pendingOnboardingSteps = new Set();
  let onboardingDeferredInMeetingZone = false;
  let onboardingArrivalGeneration = 0;
  let self = { id: 'self-1', x: meetingZone.x, north: meetingZone.north, floor: meetingZone.floor };

  const ensureOnboardingChecklist = createDeferredLoader(
    () =>
      Promise.resolve().then(() => {
        onboardingChecklist = fx.controller;
        return onboardingChecklist;
      }),
    { fallback: null },
  );

  function clearDeferredOnboarding() {
    onboardingDeferredInMeetingZone = false;
    onboardingArrivalGeneration += 1;
    pendingOnboardingSteps.clear();
  }

  function completeOnboardingStep(stepId) {
    if (onboardingDeferredInMeetingZone) {
      pendingOnboardingSteps.add(stepId);
    } else if (onboardingChecklist) {
      onboardingChecklist.completeStep(stepId);
    } else if (ensureOnboardingChecklist.isPending()) {
      pendingOnboardingSteps.add(stepId);
    }
  }

  function flushPendingOnboardingSteps() {
    if (!onboardingChecklist || pendingOnboardingSteps.size === 0) return;
    for (const stepId of pendingOnboardingSteps) {
      onboardingChecklist.completeStep(stepId);
    }
    pendingOnboardingSteps.clear();
  }

  let arrivalPromise = null;
  function showArrivalOnboardingChecklist() {
    const gen = onboardingArrivalGeneration;
    arrivalPromise = ensureOnboardingChecklist().then((ctrl) => {
      if (!ctrl || !self || gen !== onboardingArrivalGeneration) return;
      const shownOnboarding = ctrl.showOnArrival({ isReconnect: false, isRoomSwitch: false });
      if (shownOnboarding) {
        flushPendingOnboardingSteps();
      } else {
        pendingOnboardingSteps.clear();
        soloBanner.show({ hasOthers: false, isReconnect: false });
      }
    });
  }

  const privateZoneHud = createVoiceZoneShellController({
    getZones: () => [meetingZone],
    getSpotlightZones: () => [],
    onZoneChange: (nextZone) => {
      if (!nextZone && onboardingDeferredInMeetingZone && self) {
        onboardingDeferredInMeetingZone = false;
        showArrivalOnboardingChecklist();
      }
    },
  });

  // 1. Arrive inside meeting-consejo with empty localStorage
  privateZoneHud.sync(self, { announce: false });
  assert.equal(privateZoneHud.getActiveZone()?.id, 'meeting-consejo');
  soloBanner.reset();
  if (privateZoneHud.getActiveZone()) {
    onboardingDeferredInMeetingZone = true;
  } else {
    onboardingDeferredInMeetingZone = false;
    showArrivalOnboardingChecklist();
  }

  assert.equal(onboardingDeferredInMeetingZone, true);
  assert.equal(onboardingChecklist, null);
  assert.equal(fx.controller.isVisible(), false);
  assert.equal(soloBanner.isVisible(), false);
  assert.equal(storage.has(ONBOARDING_STORAGE_KEY), false);

  // 2. Complete steps during the meeting -> buffered without revealing checklist
  completeOnboardingStep('communicate');
  completeOnboardingStep('emote');
  assert.deepEqual([...pendingOnboardingSteps].sort(), ['communicate', 'emote']);
  assert.equal(fx.controller.isVisible(), false);

  // 3. Walk out of meeting-consejo -> reveals checklist once and flushes buffered steps
  self = { id: 'self-1', x: 0, north: 0, floor: 0 };
  privateZoneHud.sync(self, { announce: false });
  assert.equal(privateZoneHud.getActiveZone(), null);
  assert.equal(onboardingDeferredInMeetingZone, false);
  await arrivalPromise;

  assert.equal(fx.controller.isVisible(), true);
  assert.equal(soloBanner.isVisible(), false);
  assert.equal(pendingOnboardingSteps.size, 0);
  assert.deepEqual(fx.controller.getCompletedSteps().sort(), ['communicate', 'emote']);
  assert.equal(fx.progressEl.textContent, '2 / 4');

  // 4. Re-entering and leaving the meeting zone does not re-trigger showOnArrival or reset progress
  self = { id: 'self-1', x: meetingZone.x, north: meetingZone.north, floor: meetingZone.floor };
  privateZoneHud.sync(self, { announce: false });
  self = { id: 'self-1', x: 0, north: 0, floor: 0 };
  privateZoneHud.sync(self, { announce: false });
  assert.deepEqual(fx.controller.getCompletedSteps().sort(), ['communicate', 'emote']);

  // 5. Explicit replay inside meeting zone cancels deferral and room switch/teardown clears state
  fx.controller.hide();
  self = { id: 'self-1', x: meetingZone.x, north: meetingZone.north, floor: meetingZone.floor };
  privateZoneHud.sync(self, { announce: false });
  onboardingDeferredInMeetingZone = true;
  completeOnboardingStep('move');
  assert.equal(pendingOnboardingSteps.has('move'), true);

  // Replay cancels deferral and clears buffered steps
  clearDeferredOnboarding();
  assert.equal(onboardingDeferredInMeetingZone, false);
  assert.equal(pendingOnboardingSteps.size, 0);
  const replayedCtrl = await ensureOnboardingChecklist();
  assert.equal(replayedCtrl.replay(), true);
  assert.equal(fx.controller.isVisible(), true);

  // Leaving the meeting zone after replay + dismiss does not re-trigger deferred onboarding
  fx.controller.dismiss();
  self = { id: 'self-1', x: 0, north: 0, floor: 0 };
  privateZoneHud.sync(self, { announce: false });
  assert.equal(fx.controller.isVisible(), false);

  fx.controller.destroy();
  soloBanner.destroy();
});

test('hud-session.js wires meeting-zone onboarding deferral, zone-exit reveal, replay cancel, and teardown cleanup', () => {
  assert.match(
    hudSessionJs,
    /let onboardingDeferredInMeetingZone = false;/,
    'expected onboardingDeferredInMeetingZone flag in hud-session.js',
  );
  assert.match(
    hudSessionJs,
    /if\s*\(privateZoneHud\.getActiveZone\(\)\)\s*\{\s*onboardingDeferredInMeetingZone = true;/,
    'expected first-join arrival flow to check privateZoneHud.getActiveZone() and defer onboarding',
  );
  assert.match(
    hudSessionJs,
    /onZoneChange:\s*\(nextZone\)\s*=>\s*\{[\s\S]*?else if\s*\(onboardingDeferredInMeetingZone && self\)\s*\{\s*onboardingDeferredInMeetingZone = false;\s*showArrivalOnboardingChecklist\(\);/,
    'expected privateZoneHud.onZoneChange to reveal deferred onboarding when leaving a meeting zone',
  );
  assert.match(
    hudSessionJs,
    /function completeOnboardingStep\(stepId\)\s*\{\s*if\s*\(onboardingDeferredInMeetingZone\)\s*\{\s*pendingOnboardingSteps\.add\(stepId\);/,
    'expected completeOnboardingStep to buffer steps while deferred in a meeting zone',
  );
  const hudSettingsPopoverJs = fs.readFileSync(
    new URL('../src/hud-settings-popover.js', import.meta.url),
    'utf8',
  );
  assert.match(
    hudSettingsPopoverJs,
    /onboardingReplayToggle\?\.addEventListener\('click',[\s\S]*?clearDeferredOnboarding\(\);[\s\S]*?ensureOnboardingChecklist\(/,
    'expected Settings replay button to cancel deferred onboarding before replaying',
  );
  assert.match(
    hudSessionJs,
    /if\s*\(isRoomSwitch\)\s*\{\s*clearDeferredOnboarding\(\);/,
    'expected room switch to clear deferred onboarding state',
  );
  assert.match(
    hudSessionJs,
    /onboardingChecklist\?\.hide\(\);\s*clearDeferredOnboarding\(\);/,
    'expected returnToLanding teardown to clear deferred onboarding state',
  );
});

test('keeps #onboarding-checklist as the sole region landmark and omits static tabindex on #onboarding-checklist-body while retaining :focus-visible', () => {
  const sectionTag = hudOnboardingJs.match(/<section\b[^>]*id="onboarding-checklist"[^>]*>/);
  assert.ok(sectionTag, 'expected <section id="onboarding-checklist"> in src/hud-onboarding.js');
  assert.match(sectionTag[0], /\baria-labelledby="onboarding-checklist-title"/);

  const bodyTag = hudOnboardingJs.match(/<div\b[^>]*id="onboarding-checklist-body"[^>]*>/);
  assert.ok(bodyTag, 'expected #onboarding-checklist-body in src/hud-onboarding.js');
  assert.doesNotMatch(bodyTag[0], /\brole="region"/);
  assert.doesNotMatch(bodyTag[0], /\baria-labelledby=/);
  assert.doesNotMatch(bodyTag[0], /\btabindex=/);

  assert.match(
    hudShellCss,
    /#onboarding-checklist-body:focus-visible\s*\{[^}]*outline:\s*2px solid #ffcf87;[^}]*outline-offset:\s*-2px;[^}]*border-radius:\s*10px;/,
    'expected :focus-visible outline rule for #onboarding-checklist-body in src/hud-onboarding.css',
  );
});

test('hud-session.js wires observeScrollableFocusability for #onboarding-checklist-body with sync calls and pagehide/dispose cleanup', () => {
  assert.match(
    hudSessionJs,
    /onboardingBodyScrollObserver = observeScrollableFocusability\(onboardingBodyEl\);/,
    'expected ensureOnboardingChecklist to attach observeScrollableFocusability to onboardingBodyEl',
  );
  assert.match(
    hudSessionJs,
    /window\.addEventListener\('pagehide',\s*cleanupOnboardingBodyScrollObserver\);/,
    'expected pagehide cleanup listener for onboardingBodyScrollObserver',
  );
  assert.match(
    hudSessionJs,
    /onboardingToggleBtn\?\.addEventListener\('click',[\s\S]*?onboardingChecklist\?\.toggleCollapsed\(\);\s*onboardingBodyScrollObserver\?\.sync\(\);/,
    'expected toggleCollapsed click handler to sync onboardingBodyScrollObserver',
  );
  assert.match(
    hudSessionJs,
    /compactOnboardingMedia\?\.addEventListener\?\.\('change',[\s\S]*?onboardingChecklist\?\.setCompactLayout\(isCompactOnboardingViewport\(\)\);\s*onboardingBodyScrollObserver\?\.sync\(\);/,
    'expected compact layout change handler to sync onboardingBodyScrollObserver',
  );
  assert.match(
    hudSessionJs,
    /dispose\(\)\s*\{[^}]*cleanupOnboardingBodyScrollObserver\(\);[^}]*\}/,
    'expected hud-session dispose() to clean up onboardingBodyScrollObserver',
  );
});

test('observeScrollableFocusability toggles tabindex="0" on #onboarding-checklist-body only on vertical overflow and preserves focus until blur (WCAG F55)', async () => {
  const { observeScrollableFocusability } = await import('../src/hud-session.js');

  const attrs = new Map();
  const listeners = new Map();
  const fakeDoc = { activeElement: null };
  let scrollHeight = 101;
  let clientHeight = 101;
  const fakeBody = {
    id: 'onboarding-checklist-body',
    children: [{ className: 'onboarding-steps' }],
    get scrollHeight() {
      return scrollHeight;
    },
    get clientHeight() {
      return clientHeight;
    },
    ownerDocument: fakeDoc,
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
    removeEventListener(type, fn) {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };

  let resizeDisconnected = false;
  class FakeResizeObserver {
    observe() {}
    disconnect() {
      resizeDisconnected = true;
    }
  }

  const observer = observeScrollableFocusability(fakeBody, {
    doc: fakeDoc,
    ResizeObserverCtor: FakeResizeObserver,
    requestAnimationFrameFn: null,
    cancelAnimationFrameFn: null,
  });

  // Desktop / non-overflowing state: no tabindex
  assert.equal(fakeBody.hasAttribute('tabindex'), false);
  assert.equal(observer.isScrollable(), false);

  // Short touch viewport overflow: gains tabindex="0"
  scrollHeight = 220;
  clientHeight = 80;
  assert.equal(observer.sync(), true);
  assert.equal(fakeBody.getAttribute('tabindex'), '0');

  // Overflow disappears while focused: retains tabindex="0" until blur (WCAG F55)
  fakeDoc.activeElement = fakeBody;
  scrollHeight = 80;
  clientHeight = 80;
  assert.equal(observer.sync(), false);
  assert.equal(fakeBody.getAttribute('tabindex'), '0');

  // On blur, tabindex is removed
  fakeDoc.activeElement = null;
  listeners.get('blur')();
  assert.equal(fakeBody.hasAttribute('tabindex'), false);

  // Collapsed/hidden state reports scrollHeight === 0 and omits tabindex
  scrollHeight = 0;
  clientHeight = 0;
  assert.equal(observer.sync(), false);
  assert.equal(fakeBody.hasAttribute('tabindex'), false);

  // Cleanup disconnects ResizeObserver and removes blur listener
  observer.disconnect();
  assert.equal(resizeDisconnected, true);
  assert.equal(listeners.has('blur'), false);
});

test('collapsing onboarding checklist while #onboarding-checklist-body is focused restores focus to #onboarding-toggle-btn', () => {
  setLocale('en');
  const fx = createChecklistFixture({ coarse: true, compact: true });

  assert.equal(fx.controller.showOnArrival(), true);
  assert.equal(fx.controller.toggleCollapsed(), true);
  assert.equal(fx.bodyEl.hidden, false);

  fx.bodyEl.focus();
  assert.equal(fx.doc.activeElement, fx.bodyEl);

  assert.equal(fx.controller.toggleCollapsed(), false);
  assert.equal(fx.controller.isCollapsed(), true);
  assert.equal(fx.bodyEl.hidden, true);
  assert.equal(fx.doc.activeElement, fx.toggleButton);

  fx.controller.destroy();
});
