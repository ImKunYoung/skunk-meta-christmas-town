import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHudPrewarmer } from '../src/hud-prewarm.js';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

function makeEventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type) {
      for (const fn of [...(listeners.get(type) ?? [])]) {
        fn();
      }
    },
    listenerCount(type) {
      return listeners.get(type)?.size ?? 0;
    },
  };
}

test('scheduleIdle uses requestIdleCallback with bounded timeout after worldLoaded and deduplicates', () => {
  let ready = false;
  let prewarmCalls = 0;
  const idleQueue = [];
  const cancelledIdle = [];

  const prewarmer = createHudPrewarmer(
    () => ready,
    () => {
      prewarmCalls += 1;
      return Promise.resolve({ id: 'session' });
    },
    {
      navigator: { connection: { saveData: false } },
      requestIdleCallback: (cb, opts) => {
        const id = idleQueue.length + 1;
        idleQueue.push({ id, cb, opts });
        return id;
      },
      cancelIdleCallback: (id) => cancelledIdle.push(id),
    },
  );

  // Must not schedule before worldLoaded is true
  assert.equal(prewarmer.scheduleIdle(), false);
  assert.equal(idleQueue.length, 0);

  ready = true;
  assert.equal(prewarmer.scheduleIdle(), true);
  assert.equal(idleQueue.length, 1);
  assert.deepEqual(idleQueue[0].opts, { timeout: 1500 });

  // Duplicate scheduleIdle calls while pending are ignored
  assert.equal(prewarmer.scheduleIdle(), false);
  assert.equal(idleQueue.length, 1);
  assert.equal(prewarmCalls, 0);

  // Executing the idle callback invokes prewarm once
  idleQueue[0].cb();
  assert.equal(prewarmCalls, 1);
  assert.equal(prewarmer.scheduleIdle(), false);
  assert.equal(cancelledIdle.length, 0);
});

test('scheduleIdle falls back to setTimeout when requestIdleCallback is unavailable', () => {
  let prewarmCalls = 0;
  const timers = [];
  const clearedTimers = [];

  const prewarmer = createHudPrewarmer(
    () => true,
    () => {
      prewarmCalls += 1;
      return Promise.resolve();
    },
    {
      navigator: {},
      setTimeout: (cb, delay) => {
        const id = timers.length + 1;
        timers.push({ id, cb, delay });
        return id;
      },
      clearTimeout: (id) => clearedTimers.push(id),
    },
  );

  assert.equal(prewarmer.scheduleIdle(), true);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].delay, 200);
  assert.equal(prewarmCalls, 0);

  timers[0].cb();
  assert.equal(prewarmCalls, 1);
  assert.equal(clearedTimers.length, 0);
});

test('saveData skips automatic idle prewarm while explicit join intent still triggers once after worldLoaded', () => {
  for (const intent of [
    { target: 'name', event: 'focus' },
    { target: 'name', event: 'input' },
    { target: 'button', event: 'pointerenter' },
    { target: 'button', event: 'mouseenter' },
    { target: 'button', event: 'focus' },
  ]) {
    let ready = false;
    let prewarmCalls = 0;
    const idleQueue = [];
    const nameInput = makeEventTarget();
    const submitButton = makeEventTarget();

    const prewarmer = createHudPrewarmer(
      () => ready,
      () => {
        prewarmCalls += 1;
        return Promise.resolve();
      },
      {
        navigator: { connection: { saveData: true } },
        requestIdleCallback: (cb, opts) => {
          idleQueue.push({ cb, opts });
          return idleQueue.length;
        },
      },
    );
    prewarmer.bind(nameInput, submitButton);

    const el = intent.target === 'name' ? nameInput : submitButton;

    // Intent before worldLoaded does not prewarm and does not consume the one-shot trigger
    el.dispatch(intent.event);
    assert.equal(prewarmCalls, 0, `${intent.target}:${intent.event} must wait for worldLoaded`);

    ready = true;
    assert.equal(prewarmer.scheduleIdle(), false, 'saveData must skip automatic idle prewarm');
    assert.equal(idleQueue.length, 0);

    // Explicit intent after worldLoaded starts prewarm once and detaches listeners
    el.dispatch(intent.event);
    assert.equal(prewarmCalls, 1, `${intent.target}:${intent.event} must trigger prewarm`);

    // Subsequent intent events do not trigger duplicate prewarms
    nameInput.dispatch('focus');
    nameInput.dispatch('input');
    submitButton.dispatch('pointerenter');
    submitButton.dispatch('focus');
    assert.equal(prewarmCalls, 1);
    assert.equal(nameInput.listenerCount('input'), 0);
    assert.equal(submitButton.listenerCount('pointerenter'), 0);
  }
});

test('intent trigger and onSubmit cancel pending idle prewarm and share one in-flight load', () => {
  let prewarmCalls = 0;
  const cancelledIdle = [];
  const nameInput = makeEventTarget();
  const submitButton = makeEventTarget();

  const prewarmer = createHudPrewarmer(
    () => true,
    () => {
      prewarmCalls += 1;
      return Promise.resolve();
    },
    {
      navigator: { connection: { saveData: false } },
      requestIdleCallback: () => 42,
      cancelIdleCallback: (id) => cancelledIdle.push(id),
    },
  );
  prewarmer.bind(nameInput, submitButton);

  assert.equal(prewarmer.scheduleIdle(), true);
  nameInput.dispatch('focus');
  assert.equal(prewarmCalls, 1);
  assert.deepEqual(cancelledIdle, [42]);

  // Test onSubmit cancelling a pending fallback timer
  const clearedTimers = [];
  let submitPrewarmCalls = 0;
  const submitPrewarmer = createHudPrewarmer(
    () => true,
    () => {
      submitPrewarmCalls += 1;
      return Promise.resolve();
    },
    {
      navigator: {},
      setTimeout: () => 99,
      clearTimeout: (id) => clearedTimers.push(id),
    },
  );
  assert.equal(submitPrewarmer.scheduleIdle(), true);
  submitPrewarmer.onSubmit();
  assert.deepEqual(clearedTimers, [99]);
  assert.equal(submitPrewarmCalls, 0);
  assert.equal(submitPrewarmer.scheduleIdle(), false);
});

test('failed background prewarm is suppressed, resets shared promise, leaves status clean, and lets Join retry succeed', async () => {
  let hudSession = null;
  let hudSessionPromise = null;
  let loadAttempts = 0;
  let entryStatusError = false;
  let unhandledRejections = 0;

  const onUnhandled = () => {
    unhandledRejections += 1;
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    function ensureHudSession() {
      if (hudSession) return Promise.resolve(hudSession);
      if (hudSessionPromise) return hudSessionPromise;
      loadAttempts += 1;
      const attempt = loadAttempts;
      hudSessionPromise = Promise.resolve()
        .then(() => {
          if (attempt === 1) {
            throw new Error('simulated transient chunk failure');
          }
          hudSession = {
            joinedNames: [],
            join(name) {
              this.joinedNames.push(name);
            },
          };
          return hudSession;
        })
        .catch((error) => {
          hudSessionPromise = null;
          throw error;
        });
      return hudSessionPromise;
    }

    const prewarmer = createHudPrewarmer(() => true, ensureHudSession);

    assert.equal(prewarmer.trigger(), true);
    assert.equal(loadAttempts, 1);

    // Wait for rejection microtasks to settle
    await new Promise((resolve) => setTimeout(resolve, 10));

    assert.equal(unhandledRejections, 0, 'background prewarm rejection must be suppressed');
    assert.equal(hudSession, null);
    assert.equal(hudSessionPromise, null, 'failed prewarm must clear hudSessionPromise');
    assert.equal(entryStatusError, false, 'failed prewarm must leave arrival status clean');

    // Join submit retries cleanly and succeeds
    async function submitJoin(name) {
      prewarmer.onSubmit();
      try {
        const session = await ensureHudSession();
        session.join(name);
        return session;
      } catch {
        entryStatusError = true;
        return null;
      }
    }
    const session = await submitJoin('Miguel');
    assert.ok(session);
    assert.equal(entryStatusError, false);
    assert.equal(loadAttempts, 2);
    assert.deepEqual(session.joinedNames, ['Miguel']);

    // Subsequent call resolves from cached hudSession without re-importing
    const cached = await ensureHudSession();
    assert.equal(cached, session);
    assert.equal(loadAttempts, 2);
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});

test('src/main.js wires hudPrewarmer after worldLoaded and entryButton enablement while keeping hud-session dynamic', async () => {
  const mainJs = await readFile(path.join(rootDir, 'src/main.js'), 'utf8');

  assert.ok(
    mainJs.includes("import { createHudPrewarmer } from './hud-prewarm.js';"),
    'src/main.js must import createHudPrewarmer',
  );
  assert.ok(
    mainJs.includes(
      'const hudPrewarmer = createHudPrewarmer(() => worldLoaded, ensureHudSession);',
    ),
    'src/main.js must gate prewarm on worldLoaded and reuse ensureHudSession',
  );
  assert.ok(
    mainJs.includes('hudPrewarmer.bind(visitorName, entryButton);'),
    'src/main.js must bind join-intent prewarm listeners to visitorName and entryButton',
  );

  const openDistrictMatch = mainJs.match(/async function openDistrict\(\)[\s\S]*?\n\}/);
  assert.ok(openDistrictMatch, 'expected openDistrict() in src/main.js');
  const openDistrictBody = openDistrictMatch[0];
  const worldLoadedIdx = openDistrictBody.indexOf('worldLoaded = true;');
  const enableEntryIdx = openDistrictBody.indexOf('entryButton.disabled = false;');
  const scheduleIdleIdx = openDistrictBody.indexOf('hudPrewarmer.scheduleIdle();');
  assert.ok(worldLoadedIdx >= 0, 'openDistrict must set worldLoaded = true');
  assert.ok(enableEntryIdx > worldLoadedIdx, 'entryButton must enable after worldLoaded');
  assert.ok(
    scheduleIdleIdx > enableEntryIdx,
    'openDistrict must schedule idle prewarm after worldLoaded and entryButton.disabled = false',
  );
});
