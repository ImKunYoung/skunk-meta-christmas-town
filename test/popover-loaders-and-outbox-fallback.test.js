import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  createOfflineOutboxBridge,
  createPopoverStatusController,
} from '../src/hud-deferred-ui.js';
import { HUD_SHELL_HTML } from '../src/hud-shell.js';
import { MESSAGES_EN_HUD } from '../src/i18n-en-hud.js';
import { MESSAGES_KO_HUD } from '../src/i18n-ko-hud.js';

const root = new URL('../', import.meta.url);
const HANGUL = /[가-힣]/;

function makeTranslator(dict = MESSAGES_EN_HUD) {
  return (key, vars = {}) => {
    const template = dict[key] ?? key;
    return template.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? `{${k}}`));
  };
}

function createFakeElement(tagName, doc) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: tagName.toUpperCase(),
    id: '',
    type: '',
    className: '',
    hidden: false,
    disabled: false,
    textContent: '',
    dataset: {},
    children: [],
    parentNode: null,
    append(...nodes) {
      for (const node of nodes) {
        node.parentNode = el;
        el.children.push(node);
      }
    },
    replaceChildren(...nodes) {
      for (const child of el.children) child.parentNode = null;
      el.children = [];
      el.append(...nodes);
    },
    remove() {
      if (!el.parentNode) return;
      const idx = el.parentNode.children.indexOf(el);
      if (idx >= 0) el.parentNode.children.splice(idx, 1);
      el.parentNode = null;
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.has(name) ? attrs.get(name) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      let stopped = false;
      for (const fn of listeners.get('click') ?? []) {
        fn({
          target: el,
          currentTarget: el,
          stopPropagation() {
            stopped = true;
          },
        });
      }
      return stopped;
    },
    focus() {
      doc.activeElement = el;
    },
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    querySelector(selector) {
      if (selector.startsWith('.')) {
        const cls = selector.slice(1);
        for (const child of el.children) {
          if (String(child.className).split(/\s+/).includes(cls)) return child;
          const nested = child.querySelector(selector);
          if (nested) return nested;
        }
        return null;
      }
      // Fallback for focus selector used in remove()
      for (const child of el.children) {
        if (
          !child.hidden &&
          !child.disabled &&
          (child.tagName === 'BUTTON' || child.tagName === 'INPUT' || child.tagName === 'SUMMARY')
        ) {
          return child;
        }
        const nested = child.querySelector(selector);
        if (nested) return nested;
      }
      return null;
    },
  };
  return el;
}

function createFakeDoc() {
  const doc = {
    activeElement: null,
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
  };
  return doc;
}

test('HUD EN and KO catalogs define popover loading and retry labels with parity', () => {
  const keys = ['room.loadingPopover', 'settings.loadingPopover', 'hud.popoverRetry'];
  for (const key of keys) {
    assert.ok(MESSAGES_EN_HUD[key], `Missing EN HUD key: ${key}`);
    assert.ok(MESSAGES_KO_HUD[key], `Missing KO HUD key: ${key}`);
    assert.equal(HANGUL.test(MESSAGES_EN_HUD[key]), false, `Hangul leaked in EN key ${key}`);
    assert.equal(HANGUL.test(MESSAGES_KO_HUD[key]), true, `Expected Hangul in KO key ${key}`);
  }
});

test('HUD_SHELL_HTML includes inline loading/retry status placeholders inside #hud-room-switcher and #audio-settings', () => {
  const roomDetailsMatch = HUD_SHELL_HTML.match(
    /<details\s+id="hud-room-switcher"[\s\S]*?<\/details>/,
  );
  assert.ok(roomDetailsMatch, 'Expected #hud-room-switcher <details> in HUD_SHELL_HTML');
  assert.match(
    roomDetailsMatch[0],
    /id="hud-room-switcher-status"[^>]*class="hud-popover-status hud-popover-status-room"[^>]*role="status"[^>]*data-state="loading"/,
  );
  assert.match(roomDetailsMatch[0], /class="hud-popover-spinner"/);
  assert.match(roomDetailsMatch[0], /data-i18n="room\.loadingPopover"/);
  assert.match(
    roomDetailsMatch[0],
    /<button[^>]*id="hud-room-switcher-retry"[^>]*data-i18n="hud\.popoverRetry"[^>]*data-i18n-aria-label="room\.retryLoadAria"[^>]*hidden/,
  );

  const settingsDetailsMatch = HUD_SHELL_HTML.match(
    /<details\s+id="audio-settings"[\s\S]*?<\/details>/,
  );
  assert.ok(settingsDetailsMatch, 'Expected #audio-settings <details> in HUD_SHELL_HTML');
  assert.match(
    settingsDetailsMatch[0],
    /id="audio-settings-status"[^>]*class="hud-popover-status hud-popover-status-settings"[^>]*role="status"[^>]*data-state="loading"/,
  );
  assert.match(settingsDetailsMatch[0], /class="hud-popover-spinner"/);
  assert.match(settingsDetailsMatch[0], /data-i18n="settings\.loadingPopover"/);
  assert.match(
    settingsDetailsMatch[0],
    /<button[^>]*id="audio-settings-retry"[^>]*data-i18n="hud\.popoverRetry"[^>]*data-i18n-aria-label="settings\.retryLoadAria"[^>]*hidden/,
  );
});

test('hud-shell.css styles inline fallback outbox bar and popover loaders with reduced-motion support', () => {
  const hudShellCss = readFileSync(new URL('src/hud-shell.css', root), 'utf8');

  assert.match(hudShellCss, /#chat-outbox\[data-fallback="true"\]\s*\{/);
  assert.match(hudShellCss, /\.outbox-fallback-info\s*\{/);
  assert.match(hudShellCss, /\.outbox-fallback-count\s*\{/);
  assert.match(hudShellCss, /\.outbox-fallback-preview\s*\{/);
  assert.match(hudShellCss, /\.outbox-fallback-clear,/);
  assert.match(hudShellCss, /\.hud-popover-status\s*\{/);
  assert.match(hudShellCss, /\.hud-popover-spinner\s*\{/);
  assert.match(
    hudShellCss,
    /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.hud-popover-spinner\s*\{[\s\S]*?animation:\s*none;/,
  );
  assert.match(
    hudShellCss,
    /html\[data-motion="paused"\]\s+\.hud-popover-spinner\s*\{[\s\S]*?animation:\s*none;/,
  );
});

test('createPopoverStatusController switches loading <-> error, invokes retry, and restores focus on remove', () => {
  const doc = createFakeDoc();
  const detailsEl = doc.createElement('details');
  const summaryEl = doc.createElement('summary');
  const statusEl = doc.createElement('div');
  const textEl = doc.createElement('span');
  textEl.className = 'hud-popover-status-text';
  const retryBtn = doc.createElement('button');
  retryBtn.hidden = true;
  statusEl.append(textEl, retryBtn);
  detailsEl.append(summaryEl, statusEl);

  let retryCalls = 0;
  let dict = MESSAGES_EN_HUD;
  const ctrl = createPopoverStatusController({
    detailsEl,
    statusEl,
    retryBtn,
    summaryEl,
    loadingKey: 'settings.loadingPopover',
    errorKey: 'settings.errorLoadDetail',
    retryAriaKey: 'settings.retryLoadAria',
    t: (key, vars) => makeTranslator(dict)(key, vars),
    doc,
    onRetry: () => {
      retryCalls += 1;
    },
  });

  ctrl.setLoading();
  assert.equal(statusEl.dataset.state, 'loading');
  assert.equal(textEl.textContent, MESSAGES_EN_HUD['settings.loadingPopover']);
  assert.equal(retryBtn.hidden, true);

  ctrl.setError();
  assert.equal(statusEl.dataset.state, 'error');
  assert.equal(textEl.textContent, MESSAGES_EN_HUD['settings.errorLoadDetail']);
  assert.equal(retryBtn.hidden, false);
  assert.equal(retryBtn.textContent, MESSAGES_EN_HUD['hud.popoverRetry']);

  // Locale switch updates visible error text and retry label
  dict = MESSAGES_KO_HUD;
  ctrl.refreshLocale();
  assert.equal(textEl.textContent, MESSAGES_KO_HUD['settings.errorLoadDetail']);
  assert.equal(retryBtn.textContent, MESSAGES_KO_HUD['hud.popoverRetry']);

  // Clicking retry stops propagation, switches back to loading, and fires onRetry
  retryBtn.focus();
  const stopped = retryBtn.click();
  assert.equal(stopped, true);
  assert.equal(retryCalls, 1);
  assert.equal(statusEl.dataset.state, 'loading');
  assert.equal(retryBtn.hidden, true);

  // Removing while focus is inside statusEl restores focus to mounted content
  retryBtn.hidden = false;
  retryBtn.focus();
  const mountedTab = doc.createElement('button');
  detailsEl.append(mountedTab);
  ctrl.remove();
  assert.equal(ctrl.isRemoved, true);
  assert.equal(statusEl.parentNode, null);
  assert.equal(doc.activeElement, summaryEl);
});

test('createOfflineOutboxBridge schedules silent idle warmup, renders/clears fallback, and hands off without duplicates', () => {
  const doc = createFakeDoc();
  const outboxEl = doc.createElement('div');
  outboxEl.hidden = true;
  const chatInput = doc.createElement('input');
  const statusNotices = [];
  const announcements = [];
  const loaderCalls = [];
  const idleCallbacks = [];
  const cancelledIdle = [];

  const ensureLoader = (opts = {}) => {
    loaderCalls.push(opts);
    return Promise.resolve(null);
  };
  ensureLoader.isLoaded = () => false;
  ensureLoader.isPending = () => false;

  const bridge = createOfflineOutboxBridge({
    outboxEl,
    chatInput,
    maxOutbox: 5,
    t: makeTranslator(MESSAGES_EN_HUD),
    showChatStatus: (msg) => statusNotices.push(msg),
    announcer: { announcePolite: (msg) => announcements.push(msg) },
    canWarmup: () => true,
    ensureLoader,
    doc,
    win: {
      requestIdleCallback(cb, opts) {
        idleCallbacks.push({ cb, opts });
        return idleCallbacks.length;
      },
      cancelIdleCallback(id) {
        cancelledIdle.push(id);
      },
    },
  });

  // 1. Idle warmup schedules once and invokes silent loader
  assert.equal(bridge.scheduleWarmup(), true);
  assert.equal(bridge.scheduleWarmup(), false);
  assert.equal(idleCallbacks.length, 1);
  idleCallbacks[0].cb();
  assert.deepEqual(loaderCalls, [{ silent: true }]);

  // 2. Offline enqueue + chunk failure activates inline fallback bar
  const q1 = bridge.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { text: 'Hello offline' },
  });
  assert.deepEqual(q1, { queued: true, count: 1 });
  bridge.onLoadError();
  assert.equal(bridge.isFallbackActive, true);
  assert.equal(outboxEl.hidden, false);
  assert.equal(outboxEl.dataset.fallback, 'true');
  assert.equal(outboxEl.querySelector('.outbox-fallback-count').textContent, 'Queued (1/5)');
  assert.equal(outboxEl.querySelector('.outbox-fallback-preview').textContent, 'Hello offline');

  // 3. Second offline message immediately updates fallback count
  bridge.enqueue({ roomId: 'main', to: 'p2', targetLabel: 'Ada', payload: { text: 'Second' } });
  assert.equal(outboxEl.querySelector('.outbox-fallback-count').textContent, 'Queued (2/5)');

  // 4. Clicking Clear empties queue, hides bar, restores focus to chatInput, and announces chat.outboxCleared
  const clearBtn = outboxEl.querySelector('.outbox-fallback-clear');
  clearBtn.focus();
  clearBtn.click();
  assert.equal(bridge.pendingCount, 0);
  assert.equal(outboxEl.hidden, true);
  assert.equal(outboxEl.dataset.fallback, undefined);
  assert.equal(doc.activeElement, chatInput);
  assert.deepEqual(statusNotices, [MESSAGES_EN_HUD['chat.outboxCleared']]);
  assert.deepEqual(announcements, [MESSAGES_EN_HUD['chat.outboxCleared']]);

  // 5. Fallback usage followed by reconnect handoff drains once without duplicates and removes fallback DOM
  bridge.enqueue({
    roomId: 'main',
    to: null,
    targetLabel: 'Room',
    payload: { text: 'After drop' },
  });
  bridge.onLoadError();
  assert.equal(outboxEl.dataset.fallback, 'true');
  bridge.handleReconnect({ previousRoomId: 'main', assignedRoomId: 'main' });

  const enqueuedByReal = [];
  const reconnectCalls = [];
  bridge.onLoaded({
    enqueue(entry) {
      enqueuedByReal.push(entry);
      return { queued: true, count: enqueuedByReal.length };
    },
    handleReconnect(opts) {
      reconnectCalls.push(opts);
    },
    clear() {},
    stopFlush() {},
    render() {},
  });

  assert.equal(outboxEl.dataset.fallback, undefined);
  assert.equal(bridge.pendingCount, 0);
  assert.equal(enqueuedByReal.length, 1);
  assert.equal(enqueuedByReal[0].payload.text, 'After drop');
  assert.equal(reconnectCalls.length, 1);
});

test('hud-session.js wires idle outbox warmup, inline outbox fallback, and popover status/retry controllers', () => {
  const hudSessionSrc = readFileSync(new URL('src/hud-session.js', root), 'utf8');

  // Offline outbox remains dynamically imported
  assert.doesNotMatch(
    hudSessionSrc,
    /import\s+.*from\s+['"]\.\/offline-chat-outbox\.(?:js|css)['"]/,
  );

  // Silent idle warmup scheduled after world entry and cancelled on landing return
  assert.match(
    hudSessionSrc,
    /void ensureConnectionBanner\(\{\s*silent:\s*true\s*\}\);\s*outbox\.scheduleWarmup\(\);/,
  );
  assert.match(hudSessionSrc, /outbox\.cancelWarmup\(\);\s*outbox\.clear\(\);/);

  // ensureOfflineChatOutbox wires onLoaded and onLoadError
  assert.match(
    hudSessionSrc,
    /const ensureOfflineChatOutbox = createDeferredLoader\([\s\S]*?return outbox\.onLoaded\(offlineChatOutbox\);[\s\S]*?onError:\s*outbox\.onLoadError/,
  );

  // Popover status controllers remove placeholder on resolve and show inline error without closing open details
  assert.match(hudSessionSrc, /roomStatus\.remove\(\);/);
  assert.match(hudSessionSrc, /settingsStatus\.remove\(\);/);
  assert.match(hudSessionSrc, /onError:\s*roomStatus\.handleLoadError/);
  assert.match(hudSessionSrc, /onError:\s*settingsStatus\.handleLoadError/);
});
