import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_MAX_ZOOM,
  MEETING_WHITEBOARD_MIN_ZOOM,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { createPrivateMeetingRuntime } from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import * as whiteboardToolModule from '../src/meeting-whiteboard-tool.js';
import { renderWhiteboardMinimap } from '../src/meeting-whiteboard-tool.js';
import { createFakeMeetingDom, createFakeMeetingElement } from './helpers/meeting-dom-harness.js';

function createCameraPerfHarness({ withRaf = true } = {}) {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  const otro = spots.find((s) => s.id !== 'meeting-consejo' && s.id.startsWith('meeting-'));
  assert.ok(consejo);
  assert.ok(otro);

  const dom = createFakeMeetingDom({ preset: 'whiteboard-canvas' });
  const { byId, swatches, getElementById } = dom;
  const stageEl = byId.get('meeting-board-stage');
  const canvasEl = byId.get('meeting-board-canvas');
  const minimapEl = byId.get('meeting-board-minimap-canvas');
  const pagesTabsEl = byId.get('meeting-board-pages-tabs');
  minimapEl.width = 160;
  minimapEl.height = 96;

  const counters = {
    chromeDomWrites: 0,
    pageTabWrites: 0,
    stageRectCalls: 0,
    canvasRectCalls: 0,
    zoomLabelWrites: 0,
    zoomOutDisabledWrites: 0,
    zoomInDisabledWrites: 0,
  };

  function instrumentChromeEl(el, bucket = 'chromeDomWrites') {
    if (!el) return;
    let textContent = el.textContent;
    let hidden = el.hidden;
    let disabled = el.disabled;
    const origSetAttr = el.setAttribute.bind(el);
    el.setAttribute = (name, value) => {
      counters[bucket] += 1;
      return origSetAttr(name, value);
    };
    el.dataset = new Proxy(el.dataset, {
      set(target, prop, value) {
        counters[bucket] += 1;
        target[prop] = value;
        return true;
      },
    });
    Object.defineProperties(el, {
      textContent: {
        get: () => textContent,
        set: (value) => {
          counters[bucket] += 1;
          textContent = value;
        },
        configurable: true,
      },
      hidden: {
        get: () => hidden,
        set: (value) => {
          counters[bucket] += 1;
          hidden = value;
        },
        configurable: true,
      },
      disabled: {
        get: () => disabled,
        set: (value) => {
          counters[bucket] += 1;
          disabled = value;
        },
        configurable: true,
      },
    });
  }

  for (const id of [
    'meeting-board-toggle',
    'meeting-board-summary',
    'meeting-board-lock-notice',
    'meeting-board-tool-select',
    'meeting-board-tool-hand',
    'meeting-board-tool-pen',
    'meeting-board-tool-eraser',
    'meeting-board-tool-sticky',
    'meeting-board-tool-text',
    'meeting-board-tool-rect',
    'meeting-board-tool-circle',
    'meeting-board-tool-arrow',
    'meeting-board-add-center',
    'meeting-board-undo',
    'meeting-board-redo',
    'meeting-board-clear',
    'meeting-board-export',
    'meeting-board-status',
    'meeting-board-fit',
  ]) {
    instrumentChromeEl(byId.get(id));
  }
  for (const swatch of swatches) instrumentChromeEl(swatch);

  const origReplaceChildren = pagesTabsEl.replaceChildren.bind(pagesTabsEl);
  pagesTabsEl.replaceChildren = (...nodes) => {
    counters.pageTabWrites += 1;
    return origReplaceChildren(...nodes);
  };
  const origAppendChild = pagesTabsEl.appendChild.bind(pagesTabsEl);
  pagesTabsEl.appendChild = (child) => {
    counters.pageTabWrites += 1;
    return origAppendChild(child);
  };

  const zoomLabelEl = byId.get('meeting-board-zoom-label');
  let zoomLabelText = zoomLabelEl.textContent;
  Object.defineProperty(zoomLabelEl, 'textContent', {
    get: () => zoomLabelText,
    set: (value) => {
      counters.zoomLabelWrites += 1;
      zoomLabelText = value;
    },
    configurable: true,
  });

  const zoomOutEl = byId.get('meeting-board-zoom-out');
  let zoomOutDisabled = zoomOutEl.disabled;
  Object.defineProperty(zoomOutEl, 'disabled', {
    get: () => zoomOutDisabled,
    set: (value) => {
      counters.zoomOutDisabledWrites += 1;
      zoomOutDisabled = value;
    },
    configurable: true,
  });

  const zoomInEl = byId.get('meeting-board-zoom-in');
  let zoomInDisabled = zoomInEl.disabled;
  Object.defineProperty(zoomInEl, 'disabled', {
    get: () => zoomInDisabled,
    set: (value) => {
      counters.zoomInDisabledWrites += 1;
      zoomInDisabled = value;
    },
    configurable: true,
  });

  const origStageRect = stageEl.getBoundingClientRect.bind(stageEl);
  stageEl.getBoundingClientRect = () => {
    counters.stageRectCalls += 1;
    return origStageRect();
  };
  const origCanvasRect = canvasEl.getBoundingClientRect.bind(canvasEl);
  canvasEl.getBoundingClientRect = () => {
    counters.canvasRectCalls += 1;
    return origCanvasRect();
  };

  let nextRafId = 1;
  const pendingFrames = new Map();
  const cancelledFrames = [];
  let rafScheduledCount = 0;
  let activeZone = consejo;

  const runtime = createPrivateMeetingRuntime({
    whiteboardToolModule,
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => activeZone,
    getSelf: () => ({
      id: 'self-1',
      name: 'Ada',
      x: activeZone.x,
      north: activeZone.north,
      floor: activeZone.floor,
    }),
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: () => true,
    announcer: { announcePolite: () => {}, resetKey: () => {} },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
    requestAnimationFrameFn: withRaf
      ? (fn) => {
          rafScheduledCount += 1;
          const id = nextRafId++;
          pendingFrames.set(id, fn);
          return id;
        }
      : null,
    cancelAnimationFrameFn: withRaf
      ? (id) => {
          cancelledFrames.push(id);
          pendingFrames.delete(id);
        }
      : null,
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  const strokes = Array.from({ length: 40 }, (_, i) => ({
    id: `s-${i}`,
    tool: 'pen',
    color: MEETING_WHITEBOARD_COLORS[i % MEETING_WHITEBOARD_COLORS.length],
    width: 2.5,
    authorId: 'other-1',
    authorName: 'Carlos',
    createdAt: 1000 + i,
    points: [
      [0.05 + (i % 8) * 0.1, 0.1],
      [0.15 + (i % 8) * 0.1, 0.8],
    ],
  }));
  const items = [
    {
      id: 'item-1',
      type: 'sticky',
      x: 0.2,
      y: 0.2,
      w: 0.2,
      h: 0.2,
      color: '#fabc45',
      text: 'Board note',
      authorId: 'other-1',
      authorName: 'Carlos',
      createdAt: 2000,
    },
  ];

  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: consejo.id,
    action: 'sync',
    revision: 1,
    board: { revision: 1, strokes, items },
  });

  const flushOneFrame = () => {
    const entries = [...pendingFrames.entries()];
    pendingFrames.clear();
    for (const [, fn] of entries) fn();
    return entries.length;
  };

  const resetCounters = () => {
    counters.chromeDomWrites = 0;
    counters.pageTabWrites = 0;
    counters.stageRectCalls = 0;
    counters.canvasRectCalls = 0;
    counters.zoomLabelWrites = 0;
    counters.zoomOutDisabledWrites = 0;
    counters.zoomInDisabledWrites = 0;
    rafScheduledCount = 0;
    cancelledFrames.length = 0;
    canvasEl._ctx.calls.length = 0;
    minimapEl._ctx.calls.length = 0;
  };

  return {
    consejo,
    otro,
    dom,
    byId,
    stageEl,
    canvasEl,
    minimapEl,
    runtime,
    strokes,
    items,
    counters,
    pendingFrames,
    cancelledFrames,
    getRafScheduledCount: () => rafScheduledCount,
    setActiveZoneRef: (zone) => {
      activeZone = zone;
    },
    flushOneFrame,
    resetCounters,
  };
}

test('coalesces 10 same-frame wheel, drag-pan, touch-pinch, and minimap-drag events into 1 camera render with zero reflows, zero chrome DOM writes, and O(1) minimap blits', () => {
  const h = createCameraPerfHarness({ withRaf: true });

  // Warmup ensures cached rects & minimap bitmap are populated
  h.flushOneFrame();
  h.resetCounters();

  // 1. 10 same-frame wheel-pan events
  for (let i = 0; i < 10; i += 1) {
    h.stageEl.dispatch('wheel', { deltaX: 10, deltaY: 6, preventDefault() {} });
  }
  assert.equal(h.getRafScheduledCount(), 1, '10 same-frame wheel events must schedule 1 rAF');
  assert.equal(
    h.canvasEl._ctx.calls.filter((c) => c[0] === 'drawImage').length,
    0,
    'wheel burst must not draw synchronously before rAF fires',
  );
  h.flushOneFrame();
  assert.equal(
    h.canvasEl._ctx.calls.filter((c) => c[0] === 'drawImage').length,
    1,
    '10 wheel events must coalesce into 1 canvas render',
  );
  assert.equal(h.counters.stageRectCalls, 0, 'steady-state wheel pan must do 0 stage rect reads');
  assert.equal(h.counters.canvasRectCalls, 0, 'steady-state wheel pan must do 0 canvas rect reads');
  assert.equal(h.counters.chromeDomWrites, 0, 'camera-only wheel pan must do 0 chrome DOM writes');
  assert.equal(h.counters.pageTabWrites, 0, 'camera-only wheel pan must not rebuild page tabs');
  assert.equal(h.counters.zoomLabelWrites, 0, 'unchanged zoom label must not be rewritten on pan');
  assert.equal(h.counters.zoomOutDisabledWrites, 0);
  assert.equal(h.counters.zoomInDisabledWrites, 0);
  assert.equal(
    h.minimapEl._ctx.calls.filter((c) => c[0] === 'drawImage').length,
    1,
    'minimap must blit cached static bitmap once',
  );
  assert.equal(
    h.minimapEl._ctx.calls.filter((c) => c[0] === 'fillRect').length,
    1,
    'minimap must draw only the 1 viewport fillRect (0 per-stroke fillRects)',
  );

  // 2. 10 same-frame hand-drag pointermove events
  h.byId.get('meeting-board-tool-hand').click();
  h.canvasEl.dispatch('pointerdown', {
    button: 0,
    pointerId: 1,
    clientX: 100,
    clientY: 100,
    preventDefault() {},
  });
  h.flushOneFrame();
  h.resetCounters();
  for (let i = 1; i <= 10; i += 1) {
    h.canvasEl.dispatch('pointermove', {
      pointerId: 1,
      clientX: 100 + i * 5,
      clientY: 100 + i * 3,
    });
  }
  assert.equal(h.getRafScheduledCount(), 1, '10 same-frame drag-pan moves must schedule 1 rAF');
  h.flushOneFrame();
  assert.equal(h.canvasEl._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
  assert.equal(h.counters.stageRectCalls, 0);
  assert.equal(h.counters.canvasRectCalls, 0);
  assert.equal(h.counters.chromeDomWrites, 0);
  assert.equal(h.counters.pageTabWrites, 0);
  assert.equal(h.minimapEl._ctx.calls.filter((c) => c[0] === 'fillRect').length, 1);
  assert.equal(h.minimapEl._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
  h.canvasEl.dispatch('pointerup', { pointerId: 1 });

  // 3. 10 same-frame touch-pinch pointermove events
  h.canvasEl.dispatch('pointerdown', {
    pointerType: 'touch',
    pointerId: 10,
    clientX: 120,
    clientY: 120,
    preventDefault() {},
  });
  h.canvasEl.dispatch('pointerdown', {
    pointerType: 'touch',
    pointerId: 11,
    clientX: 220,
    clientY: 120,
    preventDefault() {},
  });
  h.flushOneFrame();
  h.resetCounters();
  for (let i = 1; i <= 10; i += 1) {
    h.canvasEl.dispatch('pointermove', {
      pointerType: 'touch',
      pointerId: 11,
      clientX: 220 + i * 4,
      clientY: 120 + i * 2,
    });
  }
  assert.equal(h.getRafScheduledCount(), 1, '10 same-frame touch-pinch moves must schedule 1 rAF');
  h.flushOneFrame();
  assert.equal(h.canvasEl._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
  assert.equal(h.counters.stageRectCalls, 0);
  assert.equal(h.counters.canvasRectCalls, 0);
  assert.equal(h.counters.chromeDomWrites, 0);
  assert.equal(h.counters.pageTabWrites, 0);
  assert.equal(h.counters.zoomLabelWrites, 1, 'pinch zoom must update zoom label once');
  assert.equal(h.minimapEl._ctx.calls.filter((c) => c[0] === 'fillRect').length, 1);
  h.canvasEl.dispatch('pointerup', { pointerType: 'touch', pointerId: 10 });
  h.canvasEl.dispatch('pointerup', { pointerType: 'touch', pointerId: 11 });

  // 4. 10 same-frame minimap-drag pointermove events
  h.minimapEl.dispatch('pointerdown', {
    button: 0,
    pointerId: 20,
    clientX: 80,
    clientY: 48,
    preventDefault() {},
    stopPropagation() {},
  });
  h.flushOneFrame();
  h.resetCounters();
  for (let i = 1; i <= 10; i += 1) {
    h.minimapEl.dispatch('pointermove', {
      pointerId: 20,
      clientX: 80 + i * 2,
      clientY: 48 + i,
    });
  }
  assert.equal(h.getRafScheduledCount(), 1, '10 same-frame minimap drags must schedule 1 rAF');
  h.flushOneFrame();
  assert.equal(h.canvasEl._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
  assert.equal(h.counters.stageRectCalls, 0);
  assert.equal(h.counters.canvasRectCalls, 0);
  assert.equal(h.counters.chromeDomWrites, 0);
  assert.equal(h.counters.pageTabWrites, 0);
  assert.equal(h.minimapEl._ctx.calls.filter((c) => c[0] === 'fillRect').length, 1);
  assert.equal(h.minimapEl._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
  h.minimapEl.dispatch('pointerup', { pointerId: 20 });

  // Zoom limits update zoom-in/out disabled states when crossed
  h.resetCounters();
  h.runtime.setWhiteboardCamera(
    h.consejo.id,
    { centerX: 0.5, centerY: 0.5, zoom: MEETING_WHITEBOARD_MAX_ZOOM },
    { userInitiated: true, broadcast: false },
  );
  h.flushOneFrame();
  assert.equal(h.byId.get('meeting-board-zoom-in').disabled, true);
  assert.equal(h.counters.zoomInDisabledWrites, 1);
  assert.equal(h.counters.zoomOutDisabledWrites, 0);

  h.resetCounters();
  h.runtime.setWhiteboardCamera(
    h.consejo.id,
    { centerX: 0.5, centerY: 0.5, zoom: MEETING_WHITEBOARD_MIN_ZOOM },
    { userInitiated: true, broadcast: false },
  );
  h.flushOneFrame();
  assert.equal(h.byId.get('meeting-board-zoom-in').disabled, false);
  assert.equal(h.byId.get('meeting-board-zoom-out').disabled, true);
  assert.equal(h.counters.zoomInDisabledWrites, 1);
  assert.equal(h.counters.zoomOutDisabledWrites, 1);
});

test('presenter-follow animation uses lightweight camera path with zero reflows/chrome writes, and user camera input cancelling follow updates follow UI on that frame', () => {
  const h = createCameraPerfHarness({ withRaf: true });

  // Another user is presenter and broadcasts a viewport
  h.runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: h.consejo.id,
    presenterId: 'presenter-1',
    presenterName: 'Mateo',
  });
  h.byId.get('meeting-board-follow').click();
  assert.equal(h.byId.get('meeting-board-follow').getAttribute('aria-pressed'), 'true');
  assert.match(h.byId.get('meeting-board-status').textContent, /Synced to Mateo/);

  h.runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: h.consejo.id,
    action: 'viewport_sync',
    actorId: 'presenter-1',
    viewport: { centerX: 1.5, centerY: 1.2, zoom: 1.75 },
  });

  h.resetCounters();
  // Step 1 of presenter-follow rAF animation
  h.flushOneFrame();
  assert.equal(h.counters.stageRectCalls, 0, 'presenter-follow tick must do 0 stage rect reads');
  assert.equal(h.counters.canvasRectCalls, 0, 'presenter-follow tick must do 0 canvas rect reads');
  assert.equal(h.counters.chromeDomWrites, 0, 'presenter-follow tick must do 0 chrome DOM writes');
  assert.equal(h.counters.pageTabWrites, 0, 'presenter-follow tick must not rebuild page tabs');
  assert.equal(h.minimapEl._ctx.calls.filter((c) => c[0] === 'fillRect').length, 1);
  assert.equal(h.minimapEl._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);

  // User-initiated wheel burst cancels presenter follow and must update follow button & status on that frame
  h.resetCounters();
  for (let i = 0; i < 5; i += 1) {
    h.stageEl.dispatch('wheel', { deltaX: 20, deltaY: 0, preventDefault() {} });
  }
  assert.equal(h.getRafScheduledCount(), 1, 'burst cancelling follow still coalesces into 1 rAF');
  h.flushOneFrame();
  assert.equal(
    h.byId.get('meeting-board-follow').getAttribute('aria-pressed'),
    'false',
    'follow button aria-pressed must update to false when user pan cancels follow',
  );
  assert.doesNotMatch(
    h.byId.get('meeting-board-status').textContent,
    /Synced to Mateo/,
    'status text must drop Following indicator when user pan cancels follow',
  );
});

test('board rect caches invalidate on ResizeObserver, window resize, panel collapse/expand, and bindMeetingElements', () => {
  const observedTargets = [];
  const resizeCallbacks = [];
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevWindow = globalThis.window;
  const windowListeners = new Map();

  globalThis.ResizeObserver = class FakeResizeObserver {
    constructor(cb) {
      this.cb = cb;
      resizeCallbacks.push(cb);
    }
    observe(target) {
      observedTargets.push(target);
    }
    disconnect() {}
  };
  globalThis.window = {
    devicePixelRatio: 1,
    addEventListener(type, fn) {
      const list = windowListeners.get(type) ?? [];
      list.push(fn);
      windowListeners.set(type, list);
    },
    removeEventListener() {},
  };

  try {
    const h = createCameraPerfHarness({ withRaf: true });
    assert.ok(observedTargets.includes(h.stageEl), 'ResizeObserver must observe boardStageEl');
    assert.ok(observedTargets.includes(h.canvasEl), 'ResizeObserver must observe boardCanvasEl');

    // Warmup already populated both caches; verify steady-state is 0
    h.resetCounters();
    h.stageEl.dispatch('wheel', { deltaX: 8, deltaY: 0, preventDefault() {} });
    h.flushOneFrame();
    assert.equal(h.counters.stageRectCalls, 0);
    assert.equal(h.counters.canvasRectCalls, 0);

    // 1. ResizeObserver callback invalidates both caches
    h.stageEl._rect = { left: 0, top: 0, width: 640, height: 360 };
    h.canvasEl._rect = { left: 0, top: 0, width: 640, height: 360 };
    for (const cb of resizeCallbacks) cb();
    h.stageEl.dispatch('wheel', { deltaX: 8, deltaY: 0, preventDefault() {} });
    h.flushOneFrame();
    assert.equal(h.counters.stageRectCalls, 1, 'ResizeObserver must refresh stage rect once');
    assert.equal(h.counters.canvasRectCalls, 1, 'ResizeObserver must refresh canvas rect once');
    assert.equal(h.canvasEl.width, 640);
    assert.equal(h.canvasEl.height, 360);

    // 2. window resize invalidates both caches
    h.resetCounters();
    for (const fn of windowListeners.get('resize') ?? []) fn();
    h.stageEl.dispatch('wheel', { deltaX: 8, deltaY: 0, preventDefault() {} });
    h.flushOneFrame();
    assert.equal(h.counters.stageRectCalls, 1, 'window resize must refresh stage rect once');
    assert.equal(h.counters.canvasRectCalls, 1, 'window resize must refresh canvas rect once');

    // 3. Panel collapse + expand invalidates both caches
    h.resetCounters();
    h.byId.get('meeting-board-toggle').click(); // collapse
    h.byId.get('meeting-board-toggle').click(); // expand (runs renderBoard -> refreshes once)
    assert.equal(h.counters.stageRectCalls, 1);
    assert.equal(h.counters.canvasRectCalls, 1);

    // 4. bindMeetingElements invalidates both caches
    h.resetCounters();
    h.runtime.controller.bindMeetingElements({
      boardStageEl: h.stageEl,
      boardCanvasEl: h.canvasEl,
    });
    assert.equal(h.counters.stageRectCalls, 1);
    assert.equal(h.counters.canvasRectCalls, 1);
  } finally {
    globalThis.ResizeObserver = prevResizeObserver;
    globalThis.window = prevWindow;
  }
});

test('cancels pending camera rAF on full syncBoard, active spot change, and runtime reset, and supports synchronous fallback when requestAnimationFrameFn is null', () => {
  const h = createCameraPerfHarness({ withRaf: true });

  // 1. Pending camera rAF is cancelled when full syncBoard runs
  h.resetCounters();
  h.stageEl.dispatch('wheel', { deltaX: 12, deltaY: 0, preventDefault() {} });
  assert.equal(h.pendingFrames.size, 1);
  h.runtime.controller.syncBoard(h.consejo.id);
  assert.equal(h.pendingFrames.size, 0, 'full syncBoard must cancel pending camera rAF');
  assert.equal(h.cancelledFrames.length, 1);

  // 2. Pending camera rAF is cancelled when active spot changes
  h.resetCounters();
  h.stageEl.dispatch('wheel', { deltaX: 12, deltaY: 0, preventDefault() {} });
  assert.equal(h.pendingFrames.size, 1);
  h.setActiveZoneRef(h.otro);
  h.runtime.setActiveZone(h.otro);
  assert.equal(h.pendingFrames.size, 0, 'active spot change must cancel pending camera rAF');
  assert.equal(h.cancelledFrames.length, 1);

  // Switch back and test reset()
  h.setActiveZoneRef(h.consejo);
  h.runtime.setActiveZone(h.consejo);
  h.resetCounters();
  h.stageEl.dispatch('wheel', { deltaX: 12, deltaY: 0, preventDefault() {} });
  assert.equal(h.pendingFrames.size, 1);
  h.runtime.reset();
  assert.equal(h.pendingFrames.size, 0, 'runtime.reset() must cancel pending camera rAF');
  assert.equal(h.cancelledFrames.length, 1);

  // 3. Synchronous fallback when requestAnimationFrameFn is null
  const syncH = createCameraPerfHarness({ withRaf: false });
  syncH.resetCounters();
  syncH.stageEl.dispatch('wheel', { deltaX: 24, deltaY: 0, preventDefault() {} });
  assert.equal(
    syncH.canvasEl._ctx.calls.filter((c) => c[0] === 'drawImage').length,
    1,
    'wheel pan must render synchronously when requestAnimationFrameFn is null',
  );
  assert.equal(syncH.counters.chromeDomWrites, 0);
  assert.equal(syncH.counters.stageRectCalls, 0);
  assert.equal(syncH.counters.canvasRectCalls, 0);
});

test('renderWhiteboardMinimap caches static bitmap across camera updates, invalidates on content/size change, and falls back without drawImage or offscreen canvas', () => {
  const createdOffscreens = [];
  const fakeDoc = {
    createElement(tag) {
      const el = createFakeMeetingElement('', tag);
      if (tag === 'canvas') createdOffscreens.push(el);
      return el;
    },
  };
  const miniCanvas = createFakeMeetingElement('mini', 'canvas', { doc: fakeDoc });
  miniCanvas.width = 160;
  miniCanvas.height = 96;

  const strokes = Array.from({ length: 20 }, (_, i) => ({
    id: `ms-${i}`,
    tool: 'pen',
    color: '#3ce8c9',
    points: [
      [0.1 + i * 0.02, 0.2],
      [0.2 + i * 0.02, 0.6],
    ],
  }));
  const items = [
    { id: 'mi-1', type: 'sticky', x: 0.3, y: 0.3, w: 0.2, h: 0.2, color: '#fabc45', text: 'A' },
  ];

  // Initial render builds offscreen bitmap and blits it
  assert.equal(
    renderWhiteboardMinimap(miniCanvas, strokes, items, { centerX: 0.5, centerY: 0.5, zoom: 1 }),
    true,
  );
  assert.equal(createdOffscreens.length, 1);
  const offscreen = createdOffscreens[0];
  const initialOffscreenFillRects = offscreen._ctx.calls.filter((c) => c[0] === 'fillRect').length;
  assert.equal(initialOffscreenFillRects, 22, '1 background + 20 strokes + 1 item on offscreen');
  assert.equal(miniCanvas._ctx.calls.filter((c) => c[0] === 'drawImage').length, 1);
  assert.equal(miniCanvas._ctx.calls.filter((c) => c[0] === 'fillRect').length, 1);

  // Camera-only render does zero offscreen redraws and blits cached bitmap before viewport rect
  offscreen._ctx.calls.length = 0;
  miniCanvas._ctx.calls.length = 0;
  renderWhiteboardMinimap(miniCanvas, strokes, items, { centerX: 1.2, centerY: -0.4, zoom: 2 });
  assert.equal(offscreen._ctx.calls.length, 0, 'camera-only update must not redraw static bitmap');
  const drawImageIdx = miniCanvas._ctx.calls.findIndex((c) => c[0] === 'drawImage');
  const fillRectIdx = miniCanvas._ctx.calls.findIndex((c) => c[0] === 'fillRect');
  assert.ok(
    drawImageIdx >= 0 && fillRectIdx > drawImageIdx,
    'drawImage must precede viewport rect',
  );
  assert.equal(miniCanvas._ctx.calls.filter((c) => c[0] === 'fillRect').length, 1);

  // Content or canvas dimension change invalidates static bitmap
  const nextStrokes = strokes.concat([
    {
      id: 'ms-extra',
      tool: 'pen',
      color: '#ff6b6b',
      points: [
        [0.4, 0.4],
        [0.7, 0.7],
      ],
    },
  ]);
  renderWhiteboardMinimap(miniCanvas, nextStrokes, items, { centerX: 1.2, centerY: -0.4, zoom: 2 });
  assert.equal(
    offscreen._ctx.calls.filter((c) => c[0] === 'fillRect').length,
    23,
    'new stroke must trigger static bitmap redraw',
  );

  offscreen._ctx.calls.length = 0;
  miniCanvas.width = 200;
  renderWhiteboardMinimap(miniCanvas, nextStrokes, items, { centerX: 1.2, centerY: -0.4, zoom: 2 });
  assert.equal(offscreen.width, 200);
  assert.equal(
    offscreen._ctx.calls.filter((c) => c[0] === 'fillRect').length,
    23,
    'canvas resize must trigger static bitmap redraw',
  );

  // Graceful fallback when drawImage is unavailable
  const noBlitCanvas = createFakeMeetingElement('no-blit', 'canvas', { doc: fakeDoc });
  noBlitCanvas.width = 160;
  noBlitCanvas.height = 96;
  noBlitCanvas._ctx.drawImage = undefined;
  assert.equal(
    renderWhiteboardMinimap(noBlitCanvas, strokes, items, { centerX: 0.5, centerY: 0.5, zoom: 1 }),
    true,
  );
  assert.equal(
    noBlitCanvas._ctx.calls.filter((c) => c[0] === 'fillRect').length,
    23,
    'fallback without drawImage draws background + 20 strokes + 1 item + 1 viewport directly',
  );
});
