import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { createAnnouncer } from '../src/announcer.js';
import { MESSAGES_EN_STARTUP } from '../src/i18n-core.js';
import { MESSAGES_KO_STARTUP } from '../src/i18n-ko-startup.js';
import { createWebglNoticeController, DEFAULT_WEBGL_STUCK_MS } from '../src/webgl-notice.js';

function createMockElement(id, docState) {
  const attrs = new Map();
  const children = new Set();
  const listeners = new Map();
  const el = {
    id,
    hidden: false,
    textContent: '',
    dataset: {},
    focusCalls: [],
    addChild(child) {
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
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    click() {
      for (const fn of listeners.get('click') ?? []) {
        fn();
      }
    },
    focus(opts) {
      el.focusCalls.push(opts ?? null);
      docState.activeElement = el;
    },
  };
  return el;
}

function createHarness({ stuckTimeoutMs = DEFAULT_WEBGL_STUCK_MS } = {}) {
  const docState = { activeElement: null };
  const noticeEl = createMockElement('webgl-notice', docState);
  noticeEl.hidden = true;
  const messageEl = noticeEl.addChild(createMockElement('webgl-notice-message', docState));
  const reloadButtonEl = noticeEl.addChild(createMockElement('webgl-reload', docState));
  const fallbackEl = createMockElement('hud-title', docState);
  const worldEl = createMockElement('world', docState);
  const politeEl = { textContent: '' };
  const assertiveEl = { textContent: '' };

  let locale = 'en';
  const t = (key) => {
    const dict = locale === 'ko' ? MESSAGES_KO_STARTUP : MESSAGES_EN_STARTUP;
    return dict[key] ?? key;
  };

  const frames = [];
  const announcer = createAnnouncer({
    politeEl,
    assertiveEl,
    scheduleFrame: (fn) => {
      frames.push(fn);
      return frames.length;
    },
    cancelFrame: () => {},
  });

  let reloadCalls = 0;
  let nextTimerId = 1;
  const timers = new Map();
  const controller = createWebglNoticeController({
    noticeEl,
    messageEl,
    reloadButtonEl,
    t,
    doc: docState,
    focusFallback: () => fallbackEl.focus({ preventScroll: true }),
    announcer,
    reload: () => {
      reloadCalls += 1;
    },
    schedule: (fn, ms) => {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    unschedule: (id) => {
      timers.delete(id);
    },
    stuckTimeoutMs,
  });

  function flushFrames() {
    while (frames.length > 0) {
      const fn = frames.shift();
      fn();
    }
  }

  function flushTimers() {
    for (const [id, { fn }] of [...timers.entries()]) {
      timers.delete(id);
      fn();
    }
  }

  return {
    docState,
    noticeEl,
    messageEl,
    reloadButtonEl,
    fallbackEl,
    worldEl,
    politeEl,
    assertiveEl,
    timers,
    controller,
    setLocale: (next) => {
      locale = next;
    },
    getReloadCalls: () => reloadCalls,
    flushFrames,
    flushTimers,
  };
}

test('showPaused reveals #webgl-notice in paused state, announces assertively, and escalates to stuck on timeout', () => {
  const h = createHarness();

  h.controller.showPaused();
  assert.equal(h.noticeEl.hidden, false);
  assert.equal(h.noticeEl.dataset.state, 'paused');
  assert.equal(h.controller.getState(), 'paused');
  assert.equal(h.messageEl.textContent, MESSAGES_EN_STARTUP['status.webglPaused']);
  assert.equal(h.timers.size, 1);
  const scheduled = [...h.timers.values()][0];
  assert.equal(scheduled.ms, DEFAULT_WEBGL_STUCK_MS);

  h.flushFrames();
  assert.equal(h.assertiveEl.textContent, MESSAGES_EN_STARTUP['status.webglPaused']);

  // Timeout fires before webglcontextrestored
  h.flushTimers();
  assert.equal(h.noticeEl.hidden, false);
  assert.equal(h.noticeEl.dataset.state, 'stuck');
  assert.equal(h.controller.getState(), 'stuck');
  assert.equal(h.messageEl.textContent, MESSAGES_EN_STARTUP['status.webglStuck']);

  h.flushFrames();
  assert.equal(h.assertiveEl.textContent, MESSAGES_EN_STARTUP['status.webglStuck']);
});

test('hide cancels escalation timer, moves focus safely from #webgl-reload, and resets paused state', () => {
  const h = createHarness();

  // Case 1: hide() before timeout cancels timer and moves focus from #webgl-reload
  h.controller.showPaused();
  h.reloadButtonEl.focus();
  assert.equal(h.docState.activeElement, h.reloadButtonEl);

  h.controller.hide();
  assert.equal(h.noticeEl.hidden, true);
  assert.equal(h.noticeEl.dataset.state, undefined);
  assert.equal(h.controller.getState(), 'hidden');
  assert.equal(h.timers.size, 0, 'pending stuck timer must be cleared on hide');
  assert.equal(h.docState.activeElement, h.fallbackEl);
  assert.deepEqual(h.fallbackEl.focusCalls.at(-1), { preventScroll: true });

  // Stale timer flush must not re-open or flip to stuck
  h.flushTimers();
  assert.equal(h.noticeEl.hidden, true);
  assert.equal(h.noticeEl.dataset.state, undefined);

  // Case 2: hide() after stuck state resets message back to paused copy and preserves external focus
  h.controller.showPaused();
  h.flushTimers();
  assert.equal(h.noticeEl.dataset.state, 'stuck');
  h.worldEl.focus();
  const prevFallbackFocusCalls = h.fallbackEl.focusCalls.length;

  h.controller.hide();
  assert.equal(h.noticeEl.hidden, true);
  assert.equal(h.noticeEl.dataset.state, undefined);
  assert.equal(h.messageEl.textContent, MESSAGES_EN_STARTUP['status.webglPaused']);
  assert.equal(h.docState.activeElement, h.worldEl);
  assert.equal(h.fallbackEl.focusCalls.length, prevFallbackFocusCalls);
});

test('repeated showPaused clears stale timers before scheduling a fresh escalation timer', () => {
  const h = createHarness();

  h.controller.showPaused();
  assert.equal(h.timers.size, 1);
  const firstTimerId = [...h.timers.keys()][0];

  h.controller.showPaused();
  assert.equal(h.timers.size, 1);
  assert.equal(h.timers.has(firstTimerId), false, 'first timer must be cleared');
});

test('clicking #webgl-reload invokes reload hook and destroy unbinds listener', () => {
  const h = createHarness();

  h.controller.showPaused();
  h.reloadButtonEl.click();
  assert.equal(h.getReloadCalls(), 1);

  h.controller.destroy();
  assert.equal(h.timers.size, 0);
  h.reloadButtonEl.click();
  assert.equal(h.getReloadCalls(), 1);
});

test('refreshLocale re-renders active notice message in both paused and stuck states', () => {
  const h = createHarness();

  // Paused state locale switch
  h.controller.showPaused();
  assert.equal(h.messageEl.textContent, MESSAGES_EN_STARTUP['status.webglPaused']);
  h.setLocale('ko');
  h.controller.refreshLocale();
  assert.equal(h.messageEl.textContent, MESSAGES_KO_STARTUP['status.webglPaused']);

  // Stuck state locale switch
  h.flushTimers();
  assert.equal(h.messageEl.textContent, MESSAGES_KO_STARTUP['status.webglStuck']);
  h.setLocale('en');
  h.controller.refreshLocale();
  assert.equal(h.messageEl.textContent, MESSAGES_EN_STARTUP['status.webglStuck']);
});

test('index.html #webgl-notice uses region landmark with child message span and reload button', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const noticeMatch = html.match(/<div\b[^>]*id="webgl-notice"[^>]*>/);
  assert.ok(noticeMatch, 'Expected <div id="webgl-notice"> in index.html');
  assert.match(noticeMatch[0], /\brole="region"/);
  assert.match(noticeMatch[0], /\bdata-i18n-aria-label="status\.webglRegionAria"/);
  assert.doesNotMatch(noticeMatch[0], /\bdata-i18n=/);
  assert.match(
    html,
    /<span\b[^>]*id="webgl-notice-message"[^>]*data-i18n="status\.webglPaused"[^>]*>/,
  );
  assert.match(
    html,
    /<button\b[^>]*id="webgl-reload"[^>]*type="button"[^>]*data-i18n="status\.webglReload"[^>]*>/,
  );
});

test('classifyStartupError marks all startup error classes with diagnostics copy and appropriate recovery actions', async () => {
  const { classifyStartupError } = await import('../src/diagnostics.js');

  const webglByPhase = classifyStartupError(new Error('Context creation failed'), 'webgl');
  assert.equal(webglByPhase.retryable, true);
  assert.equal(webglByPhase.action, 'reload');
  assert.equal(webglByPhase.statusKey, 'status.webglError');
  assert.equal(webglByPhase.guideKey, 'status.webglGuide');
  assert.equal(webglByPhase.showDiagnostics, true);

  const webglByMessage = classifyStartupError(new Error('Error creating WebGL context'), 'load');
  assert.equal(webglByMessage.retryable, true);
  assert.equal(webglByMessage.action, 'reload');
  assert.equal(webglByMessage.showDiagnostics, true);

  const networkErr = classifyStartupError(new TypeError('Failed to fetch'), 'load');
  assert.equal(networkErr.retryable, true);
  assert.equal(networkErr.action, 'retry');
  assert.equal(networkErr.statusKey, 'status.networkError');
  assert.equal(networkErr.guideKey, null);
  assert.equal(networkErr.showDiagnostics, true);

  const decodeErr = classifyStartupError(new Error('DRACO wasm decode failed'), 'load');
  assert.equal(decodeErr.retryable, true);
  assert.equal(decodeErr.action, 'retry');
  assert.equal(decodeErr.statusKey, 'status.decodeError');
  assert.equal(decodeErr.showDiagnostics, true);

  const loadErr = classifyStartupError(new Error('Unexpected scene state'), 'load');
  assert.equal(loadErr.retryable, true);
  assert.equal(loadErr.action, 'retry');
  assert.equal(loadErr.statusKey, 'status.loadError');
  assert.equal(loadErr.guideKey, null);
  assert.equal(loadErr.showDiagnostics, true);
});

test('index.html exposes #entry-copy-diagnostics, #entry-support-link, and #entry-webgl-guide for startup recovery', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<div\b[^>]*id="entry-actions"[^>]*class="entry-actions"[^>]*>/);
  assert.match(
    html,
    /<button\b[^>]*id="entry-copy-diagnostics"[^>]*type="button"[^>]*data-i18n="arrival\.copyDiagnostics"[^>]*hidden[^>]*>/,
  );
  assert.match(
    html,
    /<a\b[^>]*id="entry-support-link"[^>]*target="_blank"[^>]*rel="noopener noreferrer"[^>]*data-i18n="arrival\.reportIssue"[^>]*hidden[^>]*>/,
  );
  assert.match(
    html,
    /<p\b[^>]*id="entry-webgl-guide"[^>]*data-i18n="status\.webglGuide"[^>]*hidden[^>]*>/,
  );
  assert.match(html, /<p\b[^>]*id="entry-diag-status"[^>]*hidden[^>]*>/);
});
