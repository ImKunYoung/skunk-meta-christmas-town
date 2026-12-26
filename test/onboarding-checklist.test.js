import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import { createSoloBannerController } from '../src/hud-controls.js';
import { MESSAGES, setLocale, t } from '../src/i18n.js';
import {
  createOnboardingChecklistController,
  ONBOARDING_STEPS,
  ONBOARDING_STORAGE_KEY,
} from '../src/onboarding-checklist.js';

const hudShellJs = fs.readFileSync(new URL('../src/hud-shell.js', import.meta.url), 'utf8');
const hudShellCss = fs.readFileSync(new URL('../src/hud-shell.css', import.meta.url), 'utf8');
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

  const titleEl = element.addChild(createMockElement('h2', { id: 'onboarding-checklist-title' }));
  const progressEl = element.addChild(
    createMockElement('span', { id: 'onboarding-checklist-progress' }),
  );
  const completeEl = element.addChild(createMockElement('p', { id: 'onboarding-complete-msg' }));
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
    const item = element.addChild(createMockElement('li', { id: `onboarding-step-${stepId}` }));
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
    stepElements,
    helpButton,
    dismissButton,
    readStorage,
    writeStorage,
    t,
    announcer,
    isCoarsePointer: () => isCoarse,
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
    hudShellJs,
    /<section id="onboarding-checklist" class="onboarding-checklist plaque"[^>]*hidden>[\s\S]*?id="onboarding-help-btn"[\s\S]*?id="onboarding-dismiss-btn"[\s\S]*?id="onboarding-step-move"[\s\S]*?id="onboarding-step-map"[\s\S]*?id="onboarding-step-communicate"[\s\S]*?id="onboarding-step-emote"[\s\S]*?id="onboarding-complete-msg"/,
  );
  for (const stepId of ONBOARDING_STEPS) {
    assert.match(
      hudShellJs,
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
    hudShellJs,
    /<button id="controls-help-toggle"[\s\S]*?<button id="onboarding-replay-toggle"[^>]*class="button-quiet settings-item reflow-btn"[^>]*>[\s\S]*?data-i18n="hud\.onboardingReplay"/,
  );
  assert.match(hudShellJs, /<button id="onboarding-help-btn"[^>]*target-min/);
  assert.match(hudShellJs, /<button id="onboarding-dismiss-btn"[^>]*target-min/);
  assert.match(hudShellCss, /#hud \.onboarding-checklist/);
  assert.match(
    hudShellCss,
    /\.onboarding-help-btn,\s*\.onboarding-dismiss-btn\s*\{[\s\S]*?min-width:\s*var\(--target-min\);[\s\S]*?min-height:\s*var\(--target-min\);/,
  );

  // Verify live action hooks in hud-session.js
  assert.match(hudSessionJs, /onboardingChecklist\.showOnArrival\(/);
  assert.match(hudSessionJs, /onboardingChecklist\.completeStep\('move'\)/);
  assert.match(hudSessionJs, /onboardingChecklist\.completeStep\('map'\)/);
  assert.match(hudSessionJs, /onboardingChecklist\.completeStep\('communicate'\)/);
  assert.match(hudSessionJs, /onboardingChecklist\.completeStep\('emote'\)/);
  assert.match(hudSessionJs, /onboardingChecklist\.setInputMode\(coarsePointer\.matches\)/);
  assert.match(hudSessionJs, /onboardingChecklist\.refreshLocale\(\)/);
  assert.match(hudSessionJs, /onboardingChecklist\.replay\(\)/);
  assert.match(hudSessionJs, /onboardingChecklist\.hide\(\)/);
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
