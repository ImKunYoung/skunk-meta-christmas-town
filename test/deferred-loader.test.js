import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { createDeferredLoader, showDeferredLoadError } from '../src/deferred-loader.js';
import { MESSAGES } from '../src/i18n.js';

const rootDir = path.resolve(import.meta.dirname, '..');

function makeTrigger() {
  const attrs = new Map();
  let setCalls = 0;
  let removeCalls = 0;
  return {
    attrs,
    get setCalls() {
      return setCalls;
    },
    get removeCalls() {
      return removeCalls;
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    setAttribute(name, value) {
      setCalls += 1;
      attrs.set(name, String(value));
    },
    removeAttribute(name) {
      removeCalls += 1;
      attrs.delete(name);
    },
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('createDeferredLoader deduplicates in-flight loads, manages aria-busy on multiple triggers, and skips DOM writes once cached', async () => {
  const triggerA = makeTrigger();
  const triggerB = makeTrigger();
  const triggerC = makeTrigger();
  const gate = deferred();
  let calls = 0;

  const load = createDeferredLoader(
    () => {
      calls += 1;
      return gate.promise;
    },
    { triggers: () => [triggerA, triggerB] },
  );

  const p1 = load();
  assert.equal(calls, 1);
  assert.equal(load.isLoaded(), false);
  assert.equal(triggerA.getAttribute('aria-busy'), 'true');
  assert.equal(triggerB.getAttribute('aria-busy'), 'true');

  // Second concurrent call deduplicates and marks extra per-call trigger busy
  const p2 = load({ trigger: triggerC });
  assert.equal(p1, p2);
  assert.equal(calls, 1);
  assert.equal(triggerC.getAttribute('aria-busy'), 'true');

  gate.resolve({ ready: true });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { ready: true });
  assert.equal(r1, r2);
  assert.equal(load.isLoaded(), true);
  assert.equal(triggerA.getAttribute('aria-busy'), null);
  assert.equal(triggerB.getAttribute('aria-busy'), null);
  assert.equal(triggerC.getAttribute('aria-busy'), null);

  // Subsequent calls hit cached fast path with zero DOM mutations
  const setBefore = triggerA.setCalls;
  const removeBefore = triggerA.removeCalls;
  const r3 = await load({ trigger: triggerC });
  assert.equal(r3, r1);
  assert.equal(calls, 1);
  assert.equal(triggerA.setCalls, setBefore);
  assert.equal(triggerA.removeCalls, removeBefore);
});

test('createDeferredLoader clears aria-busy before onError, resets promise on failure, and executes retry callback', async () => {
  const trigger = makeTrigger();
  let attempts = 0;
  const logged = [];
  const errors = [];

  const load = createDeferredLoader(
    async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('chunk 404');
      return { ok: true, attempts };
    },
    {
      triggers: [trigger],
      logLabel: 'demo chunk',
      logger: {
        error: (...args) => logged.push(args),
      },
      onError(error, { retry }) {
        // aria-busy must already be cleared when onError runs
        errors.push({
          message: error.message,
          busyAtError: trigger.getAttribute('aria-busy'),
          retry,
        });
      },
    },
  );

  const first = await load();
  assert.equal(first, null);
  assert.equal(load.isLoaded(), false);
  assert.equal(load.peek(), null);
  assert.equal(trigger.getAttribute('aria-busy'), null);
  assert.equal(logged.length, 1);
  assert.equal(logged[0][0], 'Could not load demo chunk:');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].message, 'chunk 404');
  assert.equal(errors[0].busyAtError, null);

  // Calling retry() triggers a fresh load and succeeds
  const second = await errors[0].retry();
  assert.deepEqual(second, { ok: true, attempts: 2 });
  assert.equal(load.isLoaded(), true);
  assert.equal(trigger.getAttribute('aria-busy'), null);
});

test('createDeferredLoader respects rethrow, callOptions.onRetry, options.onRetry, and silent prewarm', async () => {
  const trigger = makeTrigger();
  let syncThrows = true;
  let customRetries = 0;
  let errorCount = 0;

  const load = createDeferredLoader(
    () => {
      if (syncThrows) throw new Error('sync boom');
      return 'loaded';
    },
    {
      rethrow: true,
      triggers: [trigger],
      onError(_error, { retry }) {
        errorCount += 1;
        retry();
      },
      onRetry() {
        customRetries += 1;
      },
    },
  );

  // Silent call suppresses onError and aria-busy
  await assert.rejects(() => load({ silent: true }), /sync boom/);
  assert.equal(errorCount, 0);
  assert.equal(customRetries, 0);
  assert.equal(trigger.setCalls, 0);

  // Non-silent call runs options.onRetry
  await assert.rejects(() => load(), /sync boom/);
  assert.equal(errorCount, 1);
  assert.equal(customRetries, 1);
  assert.equal(trigger.getAttribute('aria-busy'), null);

  // callOptions.onRetry overrides options.onRetry
  let callLevelRetries = 0;
  await assert.rejects(
    () =>
      load({
        onRetry() {
          callLevelRetries += 1;
        },
      }),
    /sync boom/,
  );
  assert.equal(callLevelRetries, 1);
  assert.equal(customRetries, 1);

  // Recovery succeeds after transient failure clears
  syncThrows = false;
  assert.equal(await load(), 'loaded');
  assert.equal(load.isLoaded(), true);
});

test('createDeferredLoader exposes isPending() across idle, in-flight, resolved, failed, and retried states', async () => {
  const firstAttempt = deferred();
  const secondAttempt = deferred();
  let attempts = 0;
  let pendingDuringError = null;

  const load = createDeferredLoader(
    () => {
      attempts += 1;
      return attempts === 1 ? firstAttempt.promise : secondAttempt.promise;
    },
    {
      onError() {
        pendingDuringError = load.isPending();
      },
    },
  );

  // Idle before first call
  assert.equal(load.isPending(), false);
  assert.equal(load.isLoaded(), false);

  // In-flight during first attempt (including deduplicated concurrent call)
  const p1 = load();
  assert.equal(load.isPending(), true);
  const p2 = load();
  assert.equal(p1, p2);
  assert.equal(load.isPending(), true);

  // Failed attempt clears pending immediately (before onError runs)
  firstAttempt.reject(new Error('network error'));
  assert.equal(await p1, null);
  assert.equal(pendingDuringError, false);
  assert.equal(load.isPending(), false);
  assert.equal(load.isLoaded(), false);

  // Retry transitions back to pending, then false on resolution
  const p3 = load();
  assert.equal(load.isPending(), true);
  secondAttempt.resolve({ ok: true });
  assert.deepEqual(await p3, { ok: true });
  assert.equal(load.isPending(), false);
  assert.equal(load.isLoaded(), true);

  // Cached fast path remains non-pending
  assert.deepEqual(await load(), { ok: true });
  assert.equal(load.isPending(), false);
});

test('showDeferredLoadError forwards localized title, detail, retry action, and callback to showToast', () => {
  const calls = [];
  let retried = 0;
  const shown = showDeferredLoadError({
    showToast(title, detail, opts) {
      calls.push({ title, detail, opts });
      return true;
    },
    title: 'Could not open district map',
    detail: 'The district map failed to load. Try again in a moment.',
    retryLabel: 'Retry',
    retryAriaLabel: 'Retry opening district map',
    onRetry: () => {
      retried += 1;
    },
  });

  assert.equal(shown, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].title, 'Could not open district map');
  assert.equal(calls[0].opts.actionLabel, 'Retry');
  assert.equal(calls[0].opts.actionAriaLabel, 'Retry opening district map');
  calls[0].opts.onAction();
  assert.equal(retried, 1);
});

test('all deferred chunk error and retry i18n keys exist in EN and KO with proper script separation', () => {
  const HANGUL = /[가-힣]/;
  const keys = [
    'toast.retryAction',
    'voice.loadError',
    'voice.errorLoadTitle',
    'voice.errorLoadDetail',
    'voice.retryLoadAria',
    'photo.errorLoadTitle',
    'photo.errorLoadDetail',
    'photo.retryLoadAria',
    'map.errorLoadTitle',
    'map.errorLoadDetail',
    'map.retryLoadAria',
    'help.errorLoadTitle',
    'help.errorLoadDetail',
    'help.retryLoadAria',
    'wayfinding.errorLoadTitle',
    'wayfinding.errorLoadDetail',
    'wayfinding.retryLoadAria',
    'room.errorLoadTitle',
    'room.errorLoadDetail',
    'room.retryLoadAria',
    'settings.errorLoadTitle',
    'settings.errorLoadDetail',
    'settings.retryLoadAria',
    'onboarding.errorLoadTitle',
    'onboarding.errorLoadDetail',
    'onboarding.retryLoadAria',
    'navPad.errorLoadTitle',
    'navPad.errorLoadDetail',
    'navPad.retryLoadAria',
    'touch.errorLoadTitle',
    'touch.errorLoadDetail',
    'touch.retryLoadAria',
    'meeting.errorLoadTitle',
    'meeting.errorLoadDetail',
    'meeting.retryLoadAria',
    'npc.errorLoadTitle',
    'npc.errorLoadDetail',
    'npc.retryLoadAria',
  ];

  for (const key of keys) {
    assert.ok(MESSAGES.en[key], `Missing EN key ${key}`);
    assert.ok(MESSAGES.ko[key], `Missing KO key ${key}`);
    assert.equal(HANGUL.test(MESSAGES.en[key]), false, `Hangul leaked in EN key ${key}`);
    assert.equal(HANGUL.test(MESSAGES.ko[key]), true, `Expected Korean Hangul in KO key ${key}`);
  }
});

test('all six deferred HUD loaders use createDeferredLoader with room form guard, photo CSS rejection, and voice retry paths', async () => {
  const [hudSrc, mainSrc] = await Promise.all([
    readFile(path.join(rootDir, 'src/hud-session.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/main.js'), 'utf8'),
  ]);

  // All deferred HUD loaders use createDeferredLoader
  assert.match(hudSrc, /const loadPhotoModule = createDeferredLoader\(/);
  assert.match(hudSrc, /const loadPhotoStyle = createDeferredLoader\([\s\S]*?rethrow:\s*true/);
  assert.match(hudSrc, /const ensureHudRoomSwitcher = createDeferredLoader\(/);
  assert.match(hudSrc, /const loadDistrictMap = createDeferredLoader\(/);
  assert.match(
    hudSrc,
    /function registerLazyModalOverlay\([\s\S]*?const ensure = createDeferredLoader\(/,
  );
  assert.match(
    hudSrc,
    /const controlsHelpModal = registerLazyModalOverlay\(\{\s*id:\s*'controls-help',/,
  );
  assert.match(hudSrc, /const ensureWayfinding = createDeferredLoader\(/);
  assert.match(hudSrc, /const ensureVisitorCard = createDeferredLoader\(/);
  assert.match(hudSrc, /const ensureOfflineChatOutbox = createDeferredLoader\(/);
  assert.match(hudSrc, /const ensureBackgroundAlerts = createDeferredLoader\(/);
  assert.match(mainSrc, /const loadVoiceModule = createDeferredLoader\(/);

  // Room switcher popover (and custom room form) is mounted lazily inside ensureHudRoomSwitcher
  const [roomSwitcherSrc, touchControlsSrc, settingsPopoverSrc] = await Promise.all([
    readFile(path.join(rootDir, 'src/hud-room-switcher.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/hud-touch-controls.js'), 'utf8'),
    readFile(path.join(rootDir, 'src/hud-settings-popover.js'), 'utf8'),
  ]);
  assert.match(
    hudSrc,
    /const ensureHudRoomSwitcher = createDeferredLoader\([\s\S]*?createHudRoomPopoverController\(/,
  );
  assert.match(
    roomSwitcherSrc,
    /mountRoomSwitcherPopover\(hudRoomSwitcher\)[\s\S]*?createHudRoomSwitcherController\(/,
  );

  // In-world voice retry paths re-invoke initVoiceForConnection when voice & voiceInitPromise are null
  assert.match(
    mainSrc,
    /function requestMicToggle\([\s\S]*?if \(voiceInitPromise\)[\s\S]*?initVoiceForConnection\(/,
  );
  assert.match(
    touchControlsSrc,
    /function activateTouchPtt\([\s\S]*?getVoiceInitPromise\(\) \?\?[\s\S]*?initVoiceForConnection\(/,
  );
  assert.match(
    settingsPopoverSrc,
    /micTestToggle\??\.addEventListener\('click',\s*async\s*\(\)\s*=>\s*\{[\s\S]*?getVoiceInitPromise\(\) \?\?[\s\S]*?initVoiceForConnection\(/,
  );

  // Pre-join voice failure renders localized error via renderMicTestUI
  assert.match(mainSrc, /micTestMessageKey = 'voice\.loadError';\s*renderMicTestUI\(\);/);
});
