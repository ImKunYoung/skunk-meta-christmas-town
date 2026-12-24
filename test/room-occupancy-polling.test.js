import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const mainSrc = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
const hudSrc = fs.readFileSync(new URL('../src/hud-session.js', import.meta.url), 'utf8');

function extractSlice(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.notEqual(start, -1, `Could not find start marker: ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `Could not find end marker: ${endMarker}`);
  return source.slice(start, end);
}

function extractVisibilityListener(source, label) {
  const start = source.indexOf("document.addEventListener('visibilitychange'");
  assert.notEqual(start, -1, `Could not find visibilitychange listener in ${label}`);
  const tail = source.slice(start);
  const endMatch = tail.match(/\n[ \t]*\}\);/);
  assert.ok(
    endMatch && endMatch.index !== undefined,
    `Could not find end of visibilitychange listener in ${label}`,
  );
  return tail.slice(0, endMatch.index + endMatch[0].length);
}

function createPollingHarness({
  hidden = false,
  self = null,
  arrivalHidden = false,
  hudHidden = true,
  hudRoomSwitcherOpen = false,
  fetchImpl,
} = {}) {
  const stateSection = extractSlice(mainSrc, 'let roomSummary = null;', 'let entryStatusKey =');
  const pollingSection = extractSlice(
    mainSrc,
    'function shouldPollRoomOccupancy()',
    'function resolveInvitePreview(',
  );
  const mainVisibilitySection = extractVisibilityListener(mainSrc, 'src/main.js');
  const hudVisibilitySection = extractVisibilityListener(hudSrc, 'src/hud-session.js');

  const listeners = new Map();
  let nextTimerId = 1;
  const timers = new Map();
  let clearInputCalls = 0;
  let renderCalls = 0;
  const afkVisibilityCalls = [];

  const doc = {
    hidden,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchVisibilityChange(nextHidden) {
      doc.hidden = nextHidden;
      for (const fn of listeners.get('visibilitychange') ?? []) {
        fn();
      }
    },
  };

  const hudRoomSwitcher = { open: hudRoomSwitcherOpen };
  const hudSession = {
    hasSelf: () => Boolean(self),
    isHudRoomSwitcherOpen: () => Boolean(hudRoomSwitcher.open),
  };

  const sandbox = {
    document: doc,
    self,
    arrival: { hidden: arrivalHidden },
    hud: { hidden: hudHidden },
    hudRoomSwitcher,
    hudSession,
    roomChipReconciler: { render() {} },
    ensureRoomChipReconciler: async () => null,
    renderRoomOccupancy: () => {
      renderCalls += 1;
    },
    clearInput: () => {
      clearInputCalls += 1;
    },
    afkTracker: {
      handleVisibilityChange: (isHidden) => {
        afkVisibilityCalls.push(isHidden);
      },
    },
    fetch: fetchImpl,
    setTimeout: (fn, delayMs) => {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, { id, fn, delayMs });
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
    },
  };

  const script = `
    ${stateSection}
    ${pollingSection}
    ${mainVisibilitySection}
    ${hudVisibilitySection}
    globalThis.__api = {
      shouldPollRoomOccupancy,
      fetchRoomOccupancy,
      stopOccupancyPolling,
      scheduleOccupancyPoll,
      pollRoomOccupancy,
      startOccupancyPolling,
      getState: () => ({
        roomSummary,
        roomFetchFailed,
        roomPollTimer,
        roomPollToken,
        roomFetchPromise,
        ROOM_POLL_INTERVAL_MS,
        ROOM_POLL_RETRY_MS,
      }),
    };
  `;

  vm.runInNewContext(script, sandbox);

  const activeTimers = () => Array.from(timers.values());
  const runNextTimer = () => {
    const first = activeTimers()[0];
    assert.ok(first, 'Expected a scheduled timer to run');
    timers.delete(first.id);
    first.fn();
    return first;
  };

  return {
    api: sandbox.__api,
    doc,
    sandbox,
    activeTimers,
    runNextTimer,
    getCounts: () => ({ clearInputCalls, renderCalls, afkVisibilityCalls }),
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function okRoomsResponse(players = 3) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      rooms: [{ id: 'main', players, capacity: 24, isOverflow: false }],
      totalPlayers: players,
      capacityPerRoom: 24,
      maxRooms: 8,
    }),
  };
}

test('hidden tab blocks startup polling, scheduled polls, and manual refreshes (0 req/hr)', async () => {
  let fetchCalls = 0;
  const { api, activeTimers } = createPollingHarness({
    hidden: true,
    fetchImpl: async () => {
      fetchCalls += 1;
      return okRoomsResponse();
    },
  });

  assert.equal(api.shouldPollRoomOccupancy(), false);

  api.startOccupancyPolling();
  await Promise.resolve();
  assert.equal(fetchCalls, 0);
  assert.equal(activeTimers().length, 0);

  await api.fetchRoomOccupancy();
  assert.equal(fetchCalls, 0);
  assert.equal(activeTimers().length, 0);
});

test('visibilitychange pauses polling when tab hides and refreshes immediately when visible again', async () => {
  let fetchCalls = 0;
  const { api, doc, activeTimers, runNextTimer, getCounts } = createPollingHarness({
    hidden: false,
    fetchImpl: async () => {
      fetchCalls += 1;
      return okRoomsResponse(fetchCalls);
    },
  });

  api.startOccupancyPolling();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls, 1);
  assert.equal(activeTimers().length, 1);
  assert.equal(activeTimers()[0].delayMs, 5_000);

  // Hiding the tab clears input, stops polling, and cancels the pending timer
  doc.dispatchVisibilityChange(true);
  assert.equal(activeTimers().length, 0);
  assert.equal(api.getState().roomPollTimer, null);
  assert.equal(getCounts().clearInputCalls, 1);
  assert.deepEqual(getCounts().afkVisibilityCalls, [true]);

  // Returning to the visible tab triggers an immediate refresh and resumes 5s polling
  doc.dispatchVisibilityChange(false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls, 2);
  assert.equal(activeTimers().length, 1);
  assert.equal(activeTimers()[0].delayMs, 5_000);
  assert.deepEqual(getCounts().afkVisibilityCalls, [true, false]);

  // Timer tick polls again while visible
  runNextTimer();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls, 3);
  assert.equal(activeTimers().length, 1);
});

test('visibilitychange does not resume polling when in-world with HUD room switcher closed', async () => {
  let fetchCalls = 0;
  const { api, doc, sandbox, activeTimers } = createPollingHarness({
    hidden: true,
    self: { id: 'p1' },
    arrivalHidden: true,
    hudHidden: false,
    hudRoomSwitcherOpen: false,
    fetchImpl: async () => {
      fetchCalls += 1;
      return okRoomsResponse();
    },
  });

  doc.dispatchVisibilityChange(false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.shouldPollRoomOccupancy(), false);
  assert.equal(fetchCalls, 0);
  assert.equal(activeTimers().length, 0);

  // Opening the HUD room switcher enables polling on visible tab
  sandbox.hudRoomSwitcher.open = true;
  doc.dispatchVisibilityChange(true);
  doc.dispatchVisibilityChange(false);
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.shouldPollRoomOccupancy(), true);
  assert.equal(fetchCalls, 1);
  assert.equal(activeTimers().length, 1);
});

test('concurrent fetchRoomOccupancy calls deduplicate to a single /api/rooms request', async () => {
  let fetchCalls = 0;
  const deferred = createDeferred();
  const { api } = createPollingHarness({
    hidden: false,
    self: { id: 'p1' },
    arrivalHidden: true,
    hudHidden: false,
    hudRoomSwitcherOpen: true,
    fetchImpl: () => {
      fetchCalls += 1;
      return deferred.promise;
    },
  });

  // Simulate timer poll overlapping with manual refresh from hud-room-switcher onFetchRoomOccupancy
  const p1 = api.fetchRoomOccupancy();
  const p2 = api.fetchRoomOccupancy();
  assert.equal(p1, p2, 'concurrent calls must share the in-flight roomFetchPromise');
  assert.equal(fetchCalls, 1);
  assert.notEqual(api.getState().roomFetchPromise, null);

  deferred.resolve(okRoomsResponse(7));
  await Promise.all([p1, p2]);

  assert.equal(api.getState().roomFetchPromise, null);
  assert.equal(api.getState().roomSummary.totalPlayers, 7);
  assert.equal(api.getState().roomFetchFailed, false);
});

test('hiding during an in-flight fetch skips timer scheduling; returning before settlement reuses the in-flight fetch', async () => {
  let fetchCalls = 0;
  const firstDeferred = createDeferred();
  const secondDeferred = createDeferred();
  const deferreds = [firstDeferred, secondDeferred];

  const { api, doc, activeTimers } = createPollingHarness({
    hidden: false,
    fetchImpl: () => {
      const next = deferreds[fetchCalls];
      fetchCalls += 1;
      return next.promise;
    },
  });

  // 1. Start polling, then hide before the fetch settles -> no timer scheduled after settlement
  api.startOccupancyPolling();
  assert.equal(fetchCalls, 1);
  doc.dispatchVisibilityChange(true);
  firstDeferred.resolve(okRoomsResponse(2));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(activeTimers().length, 0);
  assert.equal(api.getState().roomFetchPromise, null);

  // 2. Become visible -> starts second fetch; hide and immediately return before settlement -> reuses second fetch
  doc.dispatchVisibilityChange(false);
  assert.equal(fetchCalls, 2);
  doc.dispatchVisibilityChange(true);
  doc.dispatchVisibilityChange(false);
  assert.equal(
    fetchCalls,
    2,
    'returning while fetch is still in flight must reuse roomFetchPromise',
  );

  secondDeferred.resolve(okRoomsResponse(5));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(api.getState().roomFetchPromise, null);
  assert.equal(api.getState().roomSummary.totalPlayers, 5);
  assert.equal(activeTimers().length, 1);
  assert.equal(activeTimers()[0].delayMs, 5_000);
});

test('failed fetch clears roomFetchPromise in finally and schedules 15s retry', async () => {
  let fetchCalls = 0;
  const { api, activeTimers, runNextTimer } = createPollingHarness({
    hidden: false,
    fetchImpl: async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return { ok: false, status: 503, json: async () => ({}) };
      }
      if (fetchCalls === 2) {
        throw new Error('network down');
      }
      return okRoomsResponse(4);
    },
  });

  // Non-OK status clears roomFetchPromise and schedules 15s retry
  api.startOccupancyPolling();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls, 1);
  assert.equal(api.getState().roomFetchPromise, null);
  assert.equal(api.getState().roomFetchFailed, true);
  assert.equal(activeTimers().length, 1);
  assert.equal(activeTimers()[0].delayMs, 15_000);

  // Thrown network error also clears roomFetchPromise and schedules 15s retry
  runNextTimer();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls, 2);
  assert.equal(api.getState().roomFetchPromise, null);
  assert.equal(api.getState().roomFetchFailed, true);
  assert.equal(activeTimers().length, 1);
  assert.equal(activeTimers()[0].delayMs, 15_000);

  // Next retry succeeds and returns to 5s interval
  runNextTimer();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fetchCalls, 3);
  assert.equal(api.getState().roomFetchPromise, null);
  assert.equal(api.getState().roomFetchFailed, false);
  assert.equal(activeTimers().length, 1);
  assert.equal(activeTimers()[0].delayMs, 5_000);
});
