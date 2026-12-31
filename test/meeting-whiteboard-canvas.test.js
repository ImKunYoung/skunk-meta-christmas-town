import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  MEETING_WHITEBOARD_COLORS,
  MEETING_WHITEBOARD_DEFAULT_CAMERA,
  MEETING_WHITEBOARD_INTERACTION_TOOLS,
  MEETING_WHITEBOARD_MAX_ITEMS,
  MEETING_WHITEBOARD_MAX_STROKES,
  MEETING_WHITEBOARD_MAX_ZOOM,
  MEETING_WHITEBOARD_MIN_ZOOM,
  MEETING_WHITEBOARD_WORLD_MAX,
  MEETING_WHITEBOARD_WORLD_MIN,
  validateMeetingWhiteboardItem,
  validateMeetingWhiteboardStroke,
  validateMeetingWhiteboardViewport,
} from '../shared/meeting.js';
import { spots } from '../shared/navigation.js';
import { MEETING_SLIDE_READER_HTML } from '../src/hud-meeting-reader.js';
import {
  clampWhiteboardCamera,
  computeFitWhiteboardCamera,
  computeWhiteboardContentBounds,
  createPrivateMeetingRuntime,
  exportWhiteboardToPngDataUrl,
  renderWhiteboardMinimap,
  screenToWorld,
  worldToScreen,
} from '../src/hud-meeting-runtime.js';
import { localizeSpot, setLocale, t } from '../src/i18n.js';
import { joinRoomClient, startRoomServer } from './helpers/room-ws-harness.js';

async function teleportToSpot(client, spotId) {
  client.send({ type: 'teleport', targetType: 'spot', spotId });
  return client.nextPacket('teleport');
}

function createFakeCtx() {
  const calls = [];
  return {
    calls,
    lineCap: '',
    lineJoin: '',
    lineWidth: 1,
    font: '',
    textAlign: '',
    textBaseline: '',
    globalCompositeOperation: 'source-over',
    strokeStyle: '',
    fillStyle: '',
    save() {
      calls.push(['save']);
    },
    restore() {
      calls.push(['restore']);
    },
    clearRect(x, y, w, h) {
      calls.push(['clearRect', x, y, w, h]);
    },
    fillRect(x, y, w, h) {
      calls.push(['fillRect', x, y, w, h]);
    },
    strokeRect(x, y, w, h) {
      calls.push(['strokeRect', x, y, w, h]);
    },
    beginPath() {
      calls.push(['beginPath']);
    },
    closePath() {
      calls.push(['closePath']);
    },
    moveTo(x, y) {
      calls.push(['moveTo', x, y]);
    },
    lineTo(x, y) {
      calls.push(['lineTo', x, y]);
    },
    quadraticCurveTo(cpx, cpy, x, y) {
      calls.push(['quadraticCurveTo', cpx, cpy, x, y]);
    },
    arc(x, y, r) {
      calls.push(['arc', x, y, r]);
    },
    ellipse(x, y, rx, ry) {
      calls.push(['ellipse', x, y, rx, ry]);
    },
    stroke() {
      calls.push(['stroke', this.strokeStyle, this.lineWidth]);
    },
    fill() {
      calls.push(['fill', this.fillStyle]);
    },
    fillText(text, x, y) {
      calls.push(['fillText', text, x, y]);
    },
    measureText(text) {
      return { width: String(text).length * 8 };
    },
    drawImage() {
      calls.push(['drawImage']);
    },
  };
}

function createFakeEl(id = '', tag = 'div') {
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const ctx = tag === 'canvas' ? createFakeCtx() : null;
  const el = {
    id,
    tagName: tag.toUpperCase(),
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    className: '',
    dataset: {},
    style: {},
    width: 0,
    height: 0,
    children,
    ownerDocument: null,
    focused: false,
    _ctx: ctx,
    _rect: { left: 0, top: 0, width: 480, height: 270 },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    appendChild(child) {
      children.push(child);
      return child;
    },
    replaceChildren(...nodes) {
      children.splice(0, children.length, ...nodes);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(listeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
    dispatch(type, event = {}) {
      const evt = {
        type,
        target: el,
        currentTarget: el,
        preventDefault() {
          this.defaultPrevented = true;
        },
        stopPropagation() {},
        ...event,
      };
      el.dispatchEvent(evt);
      return evt;
    },
    getBoundingClientRect() {
      return el._rect;
    },
    getContext() {
      return ctx;
    },
    toDataURL(type) {
      return `data:${type || 'image/png'};base64,FAKE`;
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    focus() {
      el.focused = true;
    },
    select() {},
    click() {
      el.dispatch('click');
    },
    closest(selector) {
      if (selector === '[data-item-id]' && el.dataset?.itemId) return el;
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function createFakeBoardDom() {
  const byId = new Map();
  const createdCanvases = [];
  const winListeners = new Map();
  const docListeners = new Map();
  const fakeWin = {
    devicePixelRatio: 1,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(winListeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
    requestAnimationFrame(cb) {
      return setTimeout(() => cb(Date.now()), 0);
    },
    cancelAnimationFrame(id) {
      clearTimeout(id);
    },
  };
  const doc = {
    defaultView: fakeWin,
    activeElement: null,
    createdCanvases,
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = [...(docListeners.get(event.type) ?? [])];
      for (const fn of list) fn(event);
    },
    createElement(tag) {
      const el = createFakeEl('', tag);
      el.ownerDocument = doc;
      if (tag === 'canvas') createdCanvases.push(el);
      return el;
    },
    createElementNS(_ns, tag) {
      const el = createFakeEl('', tag);
      el.ownerDocument = doc;
      return el;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
  };
  const register = (id, tag = 'div') => {
    const el = createFakeEl(id, tag);
    el.ownerDocument = doc;
    byId.set(id, el);
    return el;
  };
  const ids = [
    'meeting-slide-reader',
    'meeting-board-toggle',
    'meeting-board-body',
    'meeting-board-summary',
    'meeting-board-lock-notice',
    'meeting-board-stage',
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
    'meeting-board-items-layer',
    'meeting-board-pages-tabs',
    'meeting-board-pages-count',
    'meeting-board-status',
    'meeting-board-viewport-controls',
    'meeting-board-zoom-out',
    'meeting-board-zoom-label',
    'meeting-board-zoom-in',
    'meeting-board-fit',
    'meeting-board-follow',
    'meeting-board-minimap',
    'meeting-board-hint',
  ];
  for (const id of ids) register(id);
  register('meeting-board-canvas', 'canvas');
  const miniCanvas = register('meeting-board-minimap-canvas', 'canvas');
  miniCanvas._rect = { left: 340, top: 170, width: 132, height: 82 };

  const swatches = MEETING_WHITEBOARD_COLORS.map((color) => {
    const btn = createFakeEl('', 'button');
    btn.ownerDocument = doc;
    btn.dataset.boardColor = color;
    return btn;
  });
  byId.get('meeting-board-body').querySelectorAll = (selector) =>
    selector === '[data-board-color]' ? swatches : [];

  byId.get('meeting-slide-reader').hidden = true;
  byId.get('meeting-board-body').hidden = true;

  return { doc, win: fakeWin, byId, swatches, getElementById: (id) => byId.get(id) ?? null };
}

test('shared/meeting.js exports infinite world constants, hand tool, and validates world-space coordinates and viewport', () => {
  assert.equal(MEETING_WHITEBOARD_WORLD_MIN, -4);
  assert.equal(MEETING_WHITEBOARD_WORLD_MAX, 5);
  assert.equal(MEETING_WHITEBOARD_MIN_ZOOM, 0.25);
  assert.equal(MEETING_WHITEBOARD_MAX_ZOOM, 4);
  assert.equal(MEETING_WHITEBOARD_MAX_STROKES, 600);
  assert.equal(MEETING_WHITEBOARD_MAX_ITEMS, 250);
  assert.ok(MEETING_WHITEBOARD_INTERACTION_TOOLS.includes('hand'));

  const strokeRes = validateMeetingWhiteboardStroke({
    tool: 'pen',
    color: '#3ce8c9',
    width: 2.5,
    points: [
      [-3.5, 4.25],
      [4.75, -2.5],
    ],
  });
  assert.equal(strokeRes.ok, true);
  assert.deepEqual(strokeRes.stroke.points[0], [-3.5, 4.25]);
  assert.deepEqual(strokeRes.stroke.points[1], [4.75, -2.5]);

  const itemRes = validateMeetingWhiteboardItem({
    type: 'sticky',
    x: -3.2,
    y: 3.4,
    w: 0.24,
    h: 0.24,
    color: '#3ce8c9',
    text: 'Far quadrant note',
  });
  assert.equal(itemRes.ok, true);
  assert.equal(itemRes.item.x, -3.2);
  assert.equal(itemRes.item.y, 3.4);

  const vp = validateMeetingWhiteboardViewport({
    centerX: 2.5,
    centerY: -1.5,
    zoom: 2.25,
  });
  assert.deepEqual(vp, { ok: true, viewport: { centerX: 2.5, centerY: -1.5, zoom: 2.25 } });
  assert.equal(validateMeetingWhiteboardViewport({ centerX: 12, centerY: -10, zoom: 1 }).ok, false);
  assert.equal(validateMeetingWhiteboardViewport({ centerX: 0, centerY: 0, zoom: 9 }).ok, false);
  assert.equal(
    validateMeetingWhiteboardViewport({ centerX: Number.NaN, centerY: 0, zoom: 1 }).ok,
    false,
  );
  assert.equal(validateMeetingWhiteboardViewport(null).ok, false);
});

test('camera math: worldToScreen / screenToWorld identity at default camera and round-trip under pan/zoom', () => {
  const w = 960;
  const h = 540;
  const def = MEETING_WHITEBOARD_DEFAULT_CAMERA;
  const [ox, oy] = worldToScreen(0, 0, def, w, h);
  assert.equal(ox, 0);
  assert.equal(oy, 0);
  const [cx, cy] = worldToScreen(1, 1, def, w, h);
  assert.equal(cx, w);
  assert.equal(cy, h);

  for (const cam of [
    { centerX: 0.5, centerY: 0.5, zoom: 1 },
    { centerX: -2.4, centerY: 3.1, zoom: 0.25 },
    { centerX: 3.7, centerY: -1.8, zoom: 2.5 },
    { centerX: 0.1, centerY: 0.9, zoom: 4.0 },
  ]) {
    const clamped = clampWhiteboardCamera(cam);
    const sx = 317;
    const sy = 189;
    const [wx, wy] = screenToWorld(sx, sy, clamped, w, h);
    const [bx, by] = worldToScreen(wx, wy, clamped, w, h);
    assert.ok(Math.abs(bx - sx) < 0.5);
    assert.ok(Math.abs(by - sy) < 0.5);
  }
});

test('content bounds, Fit camera, minimap rendering, and bounding-box PNG export cap at 2560x1440', () => {
  const emptyBounds = computeWhiteboardContentBounds([], []);
  assert.equal(emptyBounds, null);
  assert.deepEqual(computeFitWhiteboardCamera([], []), MEETING_WHITEBOARD_DEFAULT_CAMERA);

  const board = {
    strokes: [
      {
        id: 's1',
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: [
          [-1.5, -0.5],
          [-1.0, 0.2],
        ],
      },
    ],
    items: [
      {
        id: 'i1',
        type: 'sticky',
        x: 2.2,
        y: 1.8,
        w: 0.3,
        h: 0.25,
        color: '#fabc45',
        text: 'Far note',
      },
    ],
  };

  const bounds = computeWhiteboardContentBounds(board.strokes, board.items);
  assert.ok(bounds);
  assert.equal(bounds.minX, -1.5);
  assert.equal(bounds.maxX, 2.5);
  assert.equal(bounds.minY, -0.5);
  assert.equal(bounds.maxY, 2.05);

  const fitCam = computeFitWhiteboardCamera(board.strokes, board.items);
  assert.ok(Math.abs(fitCam.centerX - 0.5) < 1e-3);
  assert.ok(Math.abs(fitCam.centerY - 0.775) < 1e-3);
  assert.ok(fitCam.zoom >= 0.25 && fitCam.zoom < 1);

  // Minimap renders background, items, strokes, and viewport rectangle
  const miniCanvas = createFakeEl('mini', 'canvas');
  renderWhiteboardMinimap(miniCanvas, board.strokes, board.items, fitCam);
  assert.ok(miniCanvas._ctx.calls.some((c) => c[0] === 'fillRect'));
  assert.ok(miniCanvas._ctx.calls.some((c) => c[0] === 'strokeRect'));

  // Origin-only export stays 960x540
  let lastCreatedCanvas = null;
  const fakeDoc = {
    createElement(tag) {
      const c = createFakeEl('', tag);
      lastCreatedCanvas = c;
      return c;
    },
  };
  const originBoard = {
    strokes: [
      {
        id: 's0',
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: [
          [0.2, 0.2],
          [0.8, 0.8],
        ],
      },
    ],
    items: [],
  };
  const urlOrigin = exportWhiteboardToPngDataUrl(originBoard, fakeDoc);
  assert.ok(urlOrigin.startsWith('data:image/png'));
  assert.equal(lastCreatedCanvas.width, 960);
  assert.equal(lastCreatedCanvas.height, 540);

  // Huge multi-region board expands up to 2560x1440 cap
  const hugeBoard = {
    strokes: [
      {
        id: 's-huge',
        tool: 'pen',
        color: '#3ce8c9',
        width: 2.5,
        points: [
          [-3.5, -3.5],
          [4.5, 4.5],
        ],
      },
    ],
    items: [],
  };
  const urlHuge = exportWhiteboardToPngDataUrl(hugeBoard, fakeDoc);
  assert.ok(urlHuge.startsWith('data:image/png'));
  assert.ok(lastCreatedCanvas.width <= 2560);
  assert.ok(lastCreatedCanvas.height <= 1440);
  assert.ok(lastCreatedCanvas.width > 960 || lastCreatedCanvas.height > 540);
});

test('server syncs world-space strokes/items outside [0,1] and broadcasts throttled viewport_sync without bumping revision', async (tCtx) => {
  const { origin } = await startRoomServer(tCtx);
  const roomId = `canvas-sync-${Date.now()}`;
  const presenter = await joinRoomClient(tCtx, origin, 'Presenter', { roomId });
  const viewer = await joinRoomClient(tCtx, origin, 'Viewer', { roomId });
  tCtx.after(() => {
    presenter.ws.close();
    viewer.ws.close();
  });

  const spotId = 'meeting-consejo';
  await teleportToSpot(presenter, spotId);
  await teleportToSpot(viewer, spotId);

  // Add a world-space sticky note outside [0, 1]
  const itemP = viewer.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'item_add',
  );
  presenter.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'item_add',
    item: {
      type: 'sticky',
      x: 2.4,
      y: -1.6,
      w: 0.24,
      h: 0.24,
      color: '#fabc45',
      text: 'Quadrant II',
    },
  });
  const receivedItem = await itemP;
  assert.equal(receivedItem.item.x, 2.4);
  assert.equal(receivedItem.item.y, -1.6);
  const revBeforeViewport = receivedItem.revision;

  // Unlocked meeting (no presenter): viewport_sync is dropped
  let unlockedReceived = false;
  const unlockedWatch = viewer
    .nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'viewport_sync', 120)
    .then(() => {
      unlockedReceived = true;
    })
    .catch(() => {});
  presenter.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'viewport_sync',
    viewport: { centerX: 2.4, centerY: -1.6, zoom: 1.5, pageId: 'page-1' },
  });
  await unlockedWatch;
  assert.equal(unlockedReceived, false, 'unlocked peer must not relay viewport_sync');

  // Claim presenter lock for presenter
  presenter.send({ type: 'meeting_slide', spotId, action: 'claim' });
  await viewer.nextPacket((p) => p.type === 'meeting_presenter' && p.presenterId === presenter.id);

  // Non-presenter viewer cannot relay viewport_sync while presenter lock is active
  let nonPresenterReceived = false;
  const nonPresenterWatch = presenter
    .nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'viewport_sync', 120)
    .then(() => {
      nonPresenterReceived = true;
    })
    .catch(() => {});
  viewer.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'viewport_sync',
    viewport: { centerX: 1.0, centerY: 1.0, zoom: 1.25, pageId: 'page-1' },
  });
  await nonPresenterWatch;
  assert.equal(nonPresenterReceived, false, 'non-presenter viewport_sync must be dropped');

  // Presenter viewport_sync with unknown pageId is dropped
  let unknownPageReceived = false;
  const unknownPageWatch = viewer
    .nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'viewport_sync', 120)
    .then(() => {
      unknownPageReceived = true;
    })
    .catch(() => {});
  presenter.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'viewport_sync',
    viewport: { centerX: 2.4, centerY: -1.6, zoom: 1.5, pageId: 'page-missing' },
  });
  await unknownPageWatch;
  assert.equal(unknownPageReceived, false, 'viewport_sync with unknown pageId must be dropped');

  // Send viewport_sync from active presenter with valid pageId -> viewer receives it without revision bump
  const vpP = viewer.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'viewport_sync',
  );
  presenter.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'viewport_sync',
    viewport: { centerX: 2.4, centerY: -1.6, zoom: 1.5, pageId: 'page-1' },
  });
  const vpPacket = await vpP;
  assert.equal(vpPacket.action, 'viewport_sync');
  assert.equal(vpPacket.actorName, 'Presenter');
  assert.deepEqual(vpPacket.viewport, {
    centerX: 2.4,
    centerY: -1.6,
    zoom: 1.5,
    pageId: 'page-1',
  });
  assert.equal(vpPacket.revision, undefined);

  // Second immediate viewport_sync within 250ms should be throttled (dropped)
  let secondReceived = false;
  const secondWatch = viewer
    .nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'viewport_sync', 150)
    .then(() => {
      secondReceived = true;
    })
    .catch(() => {});
  presenter.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'viewport_sync',
    viewport: { centerX: -2.0, centerY: 1.0, zoom: 0.75 },
  });
  await secondWatch;
  assert.equal(secondReceived, false);

  // After >250ms, backward-compatible viewport_sync without pageId succeeds again
  await delay(270);
  const vpP2 = viewer.nextPacket(
    (p) => p.type === 'meeting_whiteboard' && p.action === 'viewport_sync',
  );
  presenter.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'viewport_sync',
    viewport: { centerX: -2.0, centerY: 1.0, zoom: 0.75 },
  });
  const vpPacket2 = await vpP2;
  assert.deepEqual(vpPacket2.viewport, {
    centerX: -2.0,
    centerY: 1.0,
    zoom: 0.75,
  });

  // Undo still sees the exact previous revision + 1 (viewport_sync did not bump revision)
  const undoP = viewer.nextPacket((p) => p.type === 'meeting_whiteboard' && p.action === 'undo');
  presenter.send({
    type: 'meeting_whiteboard',
    spotId,
    action: 'undo',
  });
  const undoPacket = await undoP;
  assert.equal(undoPacket.revision, revBeforeViewport + 1);
});

test('client runtime supports Hand pan, Spacebar pan, wheel zoom, Fit, minimap drag, DOM culling, and Follow presenter auto-disengage', () => {
  setLocale('en');
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-board-tool-hand"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-board-viewport-controls"'));
  assert.ok(MEETING_SLIDE_READER_HTML.includes('id="meeting-board-minimap"'));

  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeBoardDom();

  const sent = [];
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({
      id: 'self-1',
      name: 'Ada',
      x: consejo.x,
      north: consejo.north,
      floor: consejo.floor,
    }),
    getIsRoomHost: () => false,
    triggerMeetingWhiteboardAction: (spotId, payload) => {
      sent.push({ spotId, ...payload });
      return true;
    },
    announcer: {
      announcePolite: () => {},
      resetKey: () => {},
    },
    spots,
    t,
    localizeSpot,
    getLocaleFn: () => 'en',
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();

  // Populate two items: one in-view near (0.2, 0.2), one far off-screen at (3.5, 3.5)
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: consejo.id,
    action: 'sync',
    revision: 1,
    board: {
      revision: 1,
      strokes: [],
      items: [
        {
          id: 'near-1',
          type: 'sticky',
          x: 0.2,
          y: 0.2,
          w: 0.2,
          h: 0.2,
          color: '#fabc45',
          text: 'Near',
        },
        {
          id: 'far-1',
          type: 'sticky',
          x: 3.5,
          y: 3.5,
          w: 0.2,
          h: 0.2,
          color: '#3ce8c9',
          text: 'Far',
        },
      ],
    },
  });

  // Off-screen item is culled from DOM at default camera
  const itemsEl = byId.get('meeting-board-items-layer');
  assert.equal(itemsEl.children.length, 1);
  assert.equal(itemsEl.children[0].dataset.itemId, 'near-1');

  // Zoom in button updates zoom label
  byId.get('meeting-board-zoom-in').click();
  assert.equal(byId.get('meeting-board-zoom-label').textContent, '125%');

  // Zoom out returns to 100%
  byId.get('meeting-board-zoom-out').click();
  assert.equal(byId.get('meeting-board-zoom-label').textContent, '100%');

  // Fit button frames both near-1 and far-1 so both appear in DOM
  byId.get('meeting-board-fit').click();
  const fitCam = runtime.getWhiteboardCamera(consejo.id);
  assert.ok(fitCam.zoom < 1);
  assert.equal(itemsEl.children.length, 2);

  // Hand tool drag pans the camera
  byId.get('meeting-board-tool-hand').click();
  const canvasEl = byId.get('meeting-board-canvas');
  assert.equal(canvasEl.dataset.tool, 'hand');
  const beforePan = runtime.getWhiteboardCamera(consejo.id);
  canvasEl.dispatch('pointerdown', {
    pointerId: 1,
    button: 0,
    clientX: 200,
    clientY: 120,
  });
  canvasEl.dispatch('pointermove', {
    pointerId: 1,
    button: 0,
    clientX: 104,
    clientY: 66,
  });
  canvasEl.dispatch('pointerup', {
    pointerId: 1,
    button: 0,
    clientX: 104,
    clientY: 66,
  });
  const afterPan = runtime.getWhiteboardCamera(consejo.id);
  assert.ok(afterPan.centerX > beforePan.centerX);
  assert.ok(afterPan.centerY > beforePan.centerY);

  // Spacebar pan works even when Pen tool is active
  byId.get('meeting-board-tool-pen').click();
  const boardBodyEl = byId.get('meeting-board-body');
  boardBodyEl.dispatch('keydown', {
    key: ' ',
    code: 'Space',
    target: canvasEl,
  });
  assert.equal(canvasEl.dataset.panning, 'ready');
  const beforeSpacePan = runtime.getWhiteboardCamera(consejo.id);
  canvasEl.dispatch('pointerdown', {
    pointerId: 2,
    button: 0,
    clientX: 200,
    clientY: 120,
  });
  canvasEl.dispatch('pointermove', {
    pointerId: 2,
    button: 0,
    clientX: 248,
    clientY: 147,
  });
  canvasEl.dispatch('pointerup', {
    pointerId: 2,
    button: 0,
    clientX: 248,
    clientY: 147,
  });
  boardBodyEl.dispatch('keyup', {
    key: ' ',
    code: 'Space',
    target: canvasEl,
  });
  const afterSpacePan = runtime.getWhiteboardCamera(consejo.id);
  assert.ok(afterSpacePan.centerX < beforeSpacePan.centerX);

  // Wheel zoom changes camera zoom
  const beforeWheel = runtime.getWhiteboardCamera(consejo.id);
  byId.get('meeting-board-stage').dispatch('wheel', {
    clientX: 240,
    clientY: 135,
    deltaY: -120,
    deltaX: 0,
    ctrlKey: true,
  });
  assert.ok(runtime.getWhiteboardCamera(consejo.id).zoom > beforeWheel.zoom);

  // Minimap click jumps camera to clicked world location
  const miniCanvas = byId.get('meeting-board-minimap-canvas');
  miniCanvas.dispatch('pointerdown', {
    pointerId: 3,
    button: 0,
    clientX: 340 + 10,
    clientY: 170 + 10,
  });
  miniCanvas.dispatch('pointerup', {
    pointerId: 3,
    button: 0,
    clientX: 340 + 10,
    clientY: 170 + 10,
  });
  const afterMini = runtime.getWhiteboardCamera(consejo.id);
  assert.ok(afterMini.centerX < -2);
  assert.ok(afterMini.centerY < -2);

  // Non-presenter in an unlocked meeting sends zero viewport_sync packets
  assert.equal(
    sent.filter((p) => p.action === 'viewport_sync').length,
    0,
    'non-presenter panning/zooming in unlocked meeting must not emit viewport_sync',
  );

  // With no presenter active, Follow is disabled with No presenter and aria-pressed="false"
  const followBtn = byId.get('meeting-board-follow');
  assert.equal(followBtn.disabled, true);
  assert.equal(followBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(followBtn.textContent, 'No presenter');
  followBtn.click();
  assert.equal(followBtn.getAttribute('aria-pressed'), 'false');

  // Activate presenter lock by another peer (Sora)
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Sora',
  });
  assert.equal(byId.get('meeting-board-tool-hand').disabled, false);
  assert.equal(byId.get('meeting-board-tool-pen').disabled, true);
  assert.equal(followBtn.disabled, false);
  assert.equal(followBtn.textContent, 'Follow Sora');

  // Follow toggle tracks active presenter viewport_sync, ignores non-presenters, and manual zoom disengages Follow
  followBtn.click();
  assert.equal(followBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(followBtn.textContent, 'Following Sora');

  // Non-presenter viewport_sync is ignored
  const camBeforeHijack = runtime.getWhiteboardCamera(consejo.id);
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: consejo.id,
    action: 'viewport_sync',
    actorId: 'other-3',
    actorName: 'Intruder',
    viewport: { centerX: 4.0, centerY: 4.0, zoom: 2.0 },
  });
  assert.deepEqual(runtime.getWhiteboardCamera(consejo.id), camBeforeHijack);

  // Active presenter viewport_sync updates follower camera
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: consejo.id,
    action: 'viewport_sync',
    actorId: 'other-2',
    actorName: 'Sora',
    viewport: { centerX: 1.5, centerY: -0.5, zoom: 1.25 },
  });
  assert.ok(followBtn.textContent.includes('Sora'), 'Follow button displays presenter name');
  assert.equal(runtime.getWhiteboardCamera(consejo.id).centerX, 1.5);
  assert.equal(runtime.getWhiteboardCamera(consejo.id).centerY, -0.5);
  assert.equal(runtime.getWhiteboardCamera(consejo.id).zoom, 1.25);

  // Manual wheel zoom disengages Follow mode
  byId.get('meeting-board-stage').dispatch('wheel', {
    clientX: 240,
    clientY: 135,
    deltaY: 120,
    deltaX: 0,
    ctrlKey: true,
  });
  assert.equal(followBtn.getAttribute('aria-pressed'), 'false');

  // Cleanup
  runtime.reset();
});

test('validateMeetingWhiteboardViewport validates optional pageId while staying backward-compatible', () => {
  const pages = [
    { id: 'page-1', title: 'Page 1' },
    { id: 'page-2', title: 'Page 2' },
  ];
  const withoutPage = validateMeetingWhiteboardViewport(
    { centerX: 0.5, centerY: 0.5, zoom: 1 },
    { pages },
  );
  assert.equal(withoutPage.ok, true);
  assert.deepEqual(withoutPage.viewport, { centerX: 0.5, centerY: 0.5, zoom: 1 });

  const withValidPage = validateMeetingWhiteboardViewport(
    { centerX: 1.25, centerY: -0.5, zoom: 1.5, pageId: 'page-2' },
    { pages },
  );
  assert.equal(withValidPage.ok, true);
  assert.deepEqual(withValidPage.viewport, {
    centerX: 1.25,
    centerY: -0.5,
    zoom: 1.5,
    pageId: 'page-2',
  });

  assert.equal(
    validateMeetingWhiteboardViewport(
      { centerX: 0.5, centerY: 0.5, zoom: 1, pageId: 'page-99' },
      { pages },
    ).ok,
    false,
  );
  assert.equal(
    validateMeetingWhiteboardViewport(
      { centerX: 0.5, centerY: 0.5, zoom: 1, pageId: '   ' },
      { pages },
    ).ok,
    false,
  );
  assert.equal(
    validateMeetingWhiteboardViewport(
      { centerX: 0.5, centerY: 0.5, zoom: 1, pageId: 42 },
      { pages },
    ).ok,
    false,
  );
});

test('presenter follow syncs active page, breaks out on page click, clears on presenter release, and presenter emits pageId', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeBoardDom();
  const sent = [];
  const announced = [];
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'self-1', name: 'Alex' }),
    getOthers: () => new Map([['other-2', { id: 'other-2', name: 'Mia' }]]),
    triggerMeetingWhiteboardAction: (_spotId, payload) => {
      sent.push(payload);
      return true;
    },
    announcer: {
      announcePolite: (msg) => announced.push(msg),
    },
    nowFn: () => 5000,
    requestAnimationFrameFn: null,
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();
  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: consejo.id,
    action: 'sync',
    revision: 2,
    board: {
      activePageId: 'page-1',
      pages: [
        { id: 'page-1', title: 'Page 1', strokes: [], items: [] },
        { id: 'page-2', title: 'Page 2', strokes: [], items: [] },
      ],
      revision: 2,
    },
  });

  // Presenter lock activates for Mia
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'other-2',
    presenterName: 'Mia',
  });
  const followBtn = byId.get('meeting-board-follow');
  const pagesTabs = byId.get('meeting-board-pages-tabs');
  assert.equal(followBtn.disabled, false);
  assert.equal(followBtn.textContent, 'Follow Mia');

  // Enable follow -> presenter viewport_sync with page-2 switches follower page & animates camera
  followBtn.click();
  assert.equal(followBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(followBtn.textContent, 'Following Mia');

  runtime.applyPacket({
    type: 'meeting_whiteboard',
    spotId: consejo.id,
    action: 'viewport_sync',
    actorId: 'other-2',
    actorName: 'Mia',
    viewport: { centerX: 2.0, centerY: -1.0, zoom: 1.75, pageId: 'page-2' },
  });
  assert.equal(pagesTabs.children[1].children[0].getAttribute('aria-selected'), 'true');
  assert.equal(runtime.getWhiteboardCamera(consejo.id).centerX, 2.0);
  assert.equal(runtime.getWhiteboardCamera(consejo.id).zoom, 1.75);
  assert.ok(byId.get('meeting-board-status').textContent.includes('Synced to Mia on Page 2.'));

  // Clicking Page 1 tab breaks out of follow immediately and switches local page without sending page_select
  const beforeClickSent = sent.length;
  pagesTabs.children[0].children[0].click();
  assert.equal(followBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(pagesTabs.children[0].children[0].getAttribute('aria-selected'), 'true');
  assert.equal(sent.length, beforeClickSent);

  // Re-enable follow -> snaps back to stored presenter page (page-2) and camera
  followBtn.click();
  assert.equal(followBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(pagesTabs.children[1].children[0].getAttribute('aria-selected'), 'true');

  // Releasing presenter lock turns off follow, disables Follow button, and announces free view
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: null,
    presenterName: '',
  });
  assert.equal(followBtn.disabled, true);
  assert.equal(followBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(followBtn.textContent, 'No presenter');
  assert.ok(
    announced.some((msg) => msg.includes('Free view')),
    'expected free view announcement on presenter release',
  );

  // When self becomes presenter, panning/zooming emits viewport_sync with active pageId
  runtime.applyPacket({
    type: 'meeting_presenter',
    spotId: consejo.id,
    presenterId: 'self-1',
    presenterName: 'Alex',
  });
  assert.equal(followBtn.disabled, true);
  assert.equal(followBtn.textContent, 'Presenting');
  pagesTabs.children[1].children[0].click();
  byId.get('meeting-board-stage').dispatch('wheel', {
    clientX: 240,
    clientY: 135,
    deltaX: 0,
    deltaY: 90,
  });
  const vpSent = sent.filter((p) => p.action === 'viewport_sync');
  assert.equal(vpSent.length, 1);
  assert.equal(vpSent[0].viewport.pageId, 'page-2');

  runtime.reset();
});

test('stage wheel pans on vertical/diagonal scroll, zooms only on Ctrl/Cmd+scroll, and skips preventDefault in scrollable sticky-note editors', () => {
  setLocale('en');
  const consejo = spots.find((s) => s.id === 'meeting-consejo');
  assert.ok(consejo);
  const { byId, getElementById } = createFakeBoardDom();
  const runtime = createPrivateMeetingRuntime({
    mountSlideReader: () => byId.get('meeting-slide-reader'),
    getElementById,
    getActiveZone: () => consejo,
    getSelf: () => ({ id: 'self-1', name: 'Alex' }),
    nowFn: () => 5000,
    requestAnimationFrameFn: null,
  });

  runtime.setActiveZone(consejo);
  byId.get('meeting-board-toggle').click();
  const stage = byId.get('meeting-board-stage');

  // 1. Vertical unmodified wheel (deltaX === 0) pans Y without changing zoom
  const cam0 = runtime.getWhiteboardCamera(consejo.id);
  let prevented = false;
  stage.dispatch('wheel', {
    clientX: 240,
    clientY: 135,
    deltaX: 0,
    deltaY: 135,
    preventDefault() {
      prevented = true;
    },
  });
  const cam1 = runtime.getWhiteboardCamera(consejo.id);
  assert.equal(prevented, true);
  assert.equal(cam1.zoom, cam0.zoom, 'vertical unmodified scroll must not zoom');
  assert.ok(cam1.centerY > cam0.centerY, 'vertical unmodified scroll must pan Y');

  // 2. Diagonal unmodified wheel pans both X and Y without changing zoom
  stage.dispatch('wheel', {
    clientX: 240,
    clientY: 135,
    deltaX: 96,
    deltaY: -54,
  });
  const cam2 = runtime.getWhiteboardCamera(consejo.id);
  assert.equal(cam2.zoom, cam1.zoom, 'diagonal unmodified scroll must not zoom');
  assert.ok(cam2.centerX > cam1.centerX);
  assert.ok(cam2.centerY < cam1.centerY);

  // 3. Ctrl+scroll and Meta+scroll zoom around pointer
  stage.dispatch('wheel', {
    clientX: 240,
    clientY: 135,
    deltaX: 0,
    deltaY: -120,
    ctrlKey: true,
  });
  const cam3 = runtime.getWhiteboardCamera(consejo.id);
  assert.ok(cam3.zoom > cam2.zoom, 'Ctrl+wheel must zoom in');

  stage.dispatch('wheel', {
    clientX: 240,
    clientY: 135,
    deltaX: 0,
    deltaY: 120,
    metaKey: true,
  });
  const cam4 = runtime.getWhiteboardCamera(consejo.id);
  assert.ok(cam4.zoom < cam3.zoom, 'Cmd/Meta+wheel must zoom out');

  // 4. Wheel event inside an overflowing .meeting-board-item-editor skips preventDefault and does not move camera
  const fakeScrollableEditor = {
    className: 'meeting-board-item-editor',
    scrollHeight: 260,
    clientHeight: 110,
    closest(selector) {
      return selector === '.meeting-board-item-editor' ? this : null;
    },
  };
  let editorPrevented = false;
  stage.dispatch('wheel', {
    target: fakeScrollableEditor,
    clientX: 240,
    clientY: 135,
    deltaX: 0,
    deltaY: 80,
    preventDefault() {
      editorPrevented = true;
    },
  });
  assert.equal(
    editorPrevented,
    false,
    'wheel inside overflowing sticky-note editor must not call preventDefault()',
  );
  assert.deepEqual(
    runtime.getWhiteboardCamera(consejo.id),
    cam4,
    'wheel inside overflowing sticky-note editor must not pan or zoom stage',
  );

  runtime.reset();
});
